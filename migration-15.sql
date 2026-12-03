-- ============================================================
-- Chat · Migration 15
-- Schach mit Zeitlimit (Schachuhr) und Elo-Rangliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-13.sql (Spiele) und migration-14.sql (Schach) wurden schon ausgeführt.
-- Wird migration-13.sql oder migration-14.sql später noch einmal ausgeführt, danach auch diese Datei noch einmal ausführen.
--
-- Zeitlimit:
--   * Beim Start wählbar (chess_create): Grundzeit 1–60 Minuten pro Person, dazu 0–60 Sekunden pro Zug.
--     Ohne Zeitlimit geht weiter über game_create(raum, 'chess').
--   * Die Datenbank führt die Uhr selbst: clock_x / clock_o = Restzeit in Millisekunden, turn_started = seit wann
--     die Person am Zug nachdenkt (Zeit des Servers, nicht des Handys). Der erste Zug von Weiß kostet keine Zeit,
--     danach läuft immer die Uhr der Person, die am Zug ist.
--   * Ist die Zeit abgelaufen, endet die Partie beim nächsten Zugversuch, Remis-Angebot oder Aufgeben, über
--     chess_flag() („Zeit abgelaufen melden“, die Datenbank prüft selbst) oder beim Laden der Bestenliste.
--     Hat der Gegner nur noch König (oder König + Läufer/Springer), ist es Remis statt Sieg.
--
-- Elo:
--   * Jede beendete Schachpartie zwischen zwei Personen ändert die Elo-Zahl (Sieg, Remis, Aufgabe, Zeit).
--     Start 1200, K = 40 für die ersten 10 Partien, danach 32. Nie unter 100.
--     Spiele gegen den Computer laufen nur auf dem Gerät und zählen nicht.
--   * Partien, die vor dieser Migration schon fertig waren, werden einmal (in der richtigen Reihenfolge) nachgerechnet.
--   * Die Zahlen stehen in public.chess_ratings (nur lesbar), die Änderung pro Partie in games.elo_x/elo_o/elo_dx/elo_do.
-- ============================================================

-- ---------- Tabelle erweitern ----------
alter table public.games add column if not exists tc_base int;            -- Grundzeit in Sekunden (null = ohne Zeitlimit)
alter table public.games add column if not exists tc_inc int not null default 0;   -- Sekunden Zuschlag pro Zug
alter table public.games add column if not exists clock_x int;            -- Restzeit Weiß in ms
alter table public.games add column if not exists clock_o int;            -- Restzeit Schwarz in ms
alter table public.games add column if not exists turn_started timestamptz;  -- seit wann die Uhr der Person am Zug läuft
alter table public.games add column if not exists elo_x int;              -- Elo von Weiß vor der Partie
alter table public.games add column if not exists elo_o int;              -- Elo von Schwarz vor der Partie
alter table public.games add column if not exists elo_dx int;             -- Änderung für Weiß
alter table public.games add column if not exists elo_do int;             -- Änderung für Schwarz
alter table public.games drop constraint if exists games_tc_check;
alter table public.games add constraint games_tc_check check (
  (tc_base is null or tc_base between 60 and 3600) and tc_inc between 0 and 60);

-- Rechte ausdrücklich (dieses Projekt vergibt keine Rechte automatisch): lesen ja, schreiben nur über die Funktionen
revoke all on public.games from anon, authenticated;
grant select on public.games to authenticated;

-- ---------- Elo-Tabelle ----------
create table if not exists public.chess_ratings (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  rating     int not null default 1200,
  games      int not null default 0,
  wins       int not null default 0,
  draws      int not null default 0,
  losses     int not null default 0,
  peak       int not null default 1200,
  updated_at timestamptz not null default now()
);
create index if not exists chess_ratings_rating on public.chess_ratings(rating desc);
alter table public.chess_ratings enable row level security;
drop policy if exists chess_ratings_select on public.chess_ratings;
create policy chess_ratings_select on public.chess_ratings for select to authenticated using (true);
revoke all on public.chess_ratings from anon, authenticated;
grant select on public.chess_ratings to authenticated;

-- ---------- Uhr (Hilfen, nicht direkt aufrufbar) ----------
-- Restzeit (ms) der Person am Zug, jetzt. null = keine laufende Uhr.
create or replace function public.chess_left(g public.games)
returns bigint language sql stable set search_path = public as $$
  select case when g.kind = 'chess' and g.status = 'active' and g.tc_base is not null and g.turn_started is not null then
    (case when g.turn = 1 then g.clock_x else g.clock_o end)::bigint
      - floor(extract(epoch from (now() - g.turn_started)) * 1000)::bigint
  end;
$$;

-- Kann Farbe col (1 = Weiß, 2 = Schwarz) überhaupt noch matt setzen? (nur König oder König + eine Leichtfigur: nein)
create or replace function public.chess_cannot_mate(b smallint[], col int)
returns boolean language plpgsql immutable set search_path = public as $$
declare s int; v int; t int; n int := 0; minor boolean := true;
begin
  for s in 1 .. 64 loop
    v := b[s];
    continue when v = 0 or (v <= 6) <> (col = 1);
    t := case when v > 6 then v - 6 else v end;
    continue when t = 6;
    n := n + 1;
    if t not in (2, 3) then minor := false; end if;
  end loop;
  return n = 0 or (n = 1 and minor);
end $$;

-- Zeit abgelaufen: wer am Zug ist, verliert (oder Remis, wenn der Gegner nicht mehr matt setzen kann).
-- Erwartet eine gesperrte (for update) laufende Partie.
create or replace function public.chess_timeout(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare g public.games; draw boolean;
begin
  select * into g from public.games where id = p_game;
  draw := public.chess_cannot_mate(g.board, 3 - g.turn);
  update public.games set
    status = case when draw then 'draw' else 'won' end, reason = 'timeout',
    winner = case when draw then null when g.turn = 1 then g.player_o else g.player_x end,
    clock_x = case when g.turn = 1 then 0 else clock_x end,
    clock_o = case when g.turn = 2 then 0 else clock_o end,
    draw_offer = null, updated_at = now(), finished_at = now()
  where id = p_game returning * into g;
  return g;
end $$;

-- Alle Partien mit abgelaufener Zeit beenden (beim Laden der Bestenliste)
create or replace function public.chess_sweep()
returns int language plpgsql security definer set search_path = public as $$
declare g public.games; n int := 0;
begin
  for g in select * from public.games
            where kind = 'chess' and status = 'active' and tc_base is not null and turn_started is not null
              and turn_started + make_interval(secs => least(clock_x, clock_o) / 1000.0) < now()
            for update skip locked loop
    if public.chess_left(g) <= 0 then perform public.chess_timeout(g.id); n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.chess_left(public.games) from public, anon, authenticated;
revoke all on function public.chess_cannot_mate(smallint[], int) from public, anon, authenticated;
revoke all on function public.chess_timeout(uuid) from public, anon, authenticated;
revoke all on function public.chess_sweep() from public, anon, authenticated;

-- ---------- Elo (Hilfen, nicht direkt aufrufbar) ----------
-- K-Faktor: Neulinge (unter 10 gewerteten Partien) 40, danach 32
create or replace function public.chess_k(n int)
returns int language sql immutable set search_path = public as $$ select case when n < 10 then 40 else 32 end; $$;

-- Ergebnis eintragen. s = Punkte für Weiß (1, 0.5, 0). Gibt {Elo Weiß vorher, Elo Schwarz vorher, Änderung Weiß, Änderung Schwarz} zurück.
create or replace function public.chess_elo(p_x uuid, p_o uuid, s numeric)
returns int[] language plpgsql security definer set search_path = public as $$
declare rx int; ro int; nx int; no int; ex numeric; dx int; d_o int;
begin
  insert into public.chess_ratings (user_id) values (p_x), (p_o) on conflict (user_id) do nothing;
  select rating, games into rx, nx from public.chess_ratings where user_id = p_x for update;
  select rating, games into ro, no from public.chess_ratings where user_id = p_o for update;
  ex := 1 / (1 + power(10::numeric, (ro - rx) / 400.0));
  dx := round(public.chess_k(nx) * (s - ex));
  d_o := round(public.chess_k(no) * ((1 - s) - (1 - ex)));
  dx := greatest(dx, 100 - rx); d_o := greatest(d_o, 100 - ro);
  update public.chess_ratings set rating = rx + dx, games = games + 1,
    wins = wins + (s = 1)::int, draws = draws + (s = 0.5)::int, losses = losses + (s = 0)::int,
    peak = greatest(peak, rx + dx), updated_at = now()
  where user_id = p_x;
  update public.chess_ratings set rating = ro + d_o, games = games + 1,
    wins = wins + (s = 0)::int, draws = draws + (s = 0.5)::int, losses = losses + (s = 1)::int,
    peak = greatest(peak, ro + d_o), updated_at = now()
  where user_id = p_o;
  return array[rx, ro, dx, d_o];
end $$;

-- Punkte für Weiß aus einer fertigen Partie (null = nicht werten)
create or replace function public.chess_score(g public.games)
returns numeric language sql immutable set search_path = public as $$
  select case
    when g.kind <> 'chess' or g.player_x is null or g.player_o is null or g.player_x = g.player_o then null
    when g.status = 'draw' then 0.5
    when g.status = 'won' and g.winner = g.player_x then 1
    when g.status = 'won' and g.winner = g.player_o then 0
  end;
$$;

-- Bei Spielende (egal wie: Matt, Remis, Aufgeben, Zeit) einmal werten
create or replace function public.games_elo_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare s numeric; r int[];
begin
  if new.elo_dx is not null then return new; end if;
  s := public.chess_score(new);
  if s is null then return new; end if;
  r := public.chess_elo(new.player_x, new.player_o, s);
  new.elo_x := r[1]; new.elo_o := r[2]; new.elo_dx := r[3]; new.elo_do := r[4];
  return new;
end $$;
drop trigger if exists games_elo_before on public.games;
create trigger games_elo_before before update of status on public.games
  for each row when (new.kind = 'chess' and old.status = 'active' and new.status in ('won', 'draw'))
  execute function public.games_elo_before();

revoke all on function public.chess_k(int) from public, anon, authenticated;
revoke all on function public.chess_elo(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public.chess_score(public.games) from public, anon, authenticated;
revoke all on function public.games_elo_before() from public, anon, authenticated;

-- Schon fertige Partien einmal nachrechnen (ältere zuerst). Gewertete Partien haben elo_dx und werden übersprungen.
do $$
declare g public.games; s numeric; r int[];
begin
  for g in select * from public.games
            where kind = 'chess' and status in ('won', 'draw') and elo_dx is null
            order by finished_at nulls last, created_at, id loop
    s := public.chess_score(g);
    continue when s is null;
    r := public.chess_elo(g.player_x, g.player_o, s);
    update public.games set elo_x = r[1], elo_o = r[2], elo_dx = r[3], elo_do = r[4] where id = g.id;
  end loop;
end $$;

-- ---------- Spiel anlegen mit Zeitlimit ----------
create or replace function public.game_insert(p_room uuid, p_kind text, p_x uuid, p_o uuid, p_rematch uuid, p_base int, p_inc int)
returns uuid language plpgsql security definer set search_path = public as $$
declare sp record; gid uuid := gen_random_uuid(); mid bigint; chess boolean := p_kind = 'chess';
begin
  select * into sp from public.game_spec(p_kind);
  if not chess then p_base := null; end if;
  insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, rematch_of,
                            castling, ep, halfmove, positions, history, tc_base, tc_inc, clock_x, clock_o, turn_started)
  values (gid, p_room, p_kind, auth.uid(), p_x, p_o,
          case when chess then public.chess_start() else array_fill(0::smallint, array[sp.rows * sp.cols]) end,
          case when p_o is null then 'waiting' else 'active' end, p_rematch,
          case when chess then 'KQkq' end, null, 0,
          case when chess then array[public.chess_key(public.chess_start(), 1, 'KQkq', null)] end,
          case when chess then '{}'::text[] end,
          p_base, case when p_base is null then 0 else coalesce(p_inc, 0) end,
          p_base * 1000, p_base * 1000, null);
  perform set_config('app.game_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, game_id)
  values (p_room, auth.uid(), '🎮 ' || sp.title, gid) returning id into mid;
  perform set_config('app.game_msg', '', true);
  update public.games set message_id = mid where id = gid;
  return gid;
end $$;
-- alte Form (ohne Zeit) bleibt für ältere Aufrufe
create or replace function public.game_insert(p_room uuid, p_kind text, p_x uuid, p_o uuid, p_rematch uuid)
returns uuid language sql security definer set search_path = public as $$
  select public.game_insert(p_room, p_kind, p_x, p_o, p_rematch, null, 0);
$$;
revoke all on function public.game_insert(uuid, text, uuid, uuid, uuid, int, int) from public, anon, authenticated;
revoke all on function public.game_insert(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;

-- gemeinsame Prüfungen für game_create und chess_create
create or replace function public.game_new(p_room uuid, p_kind text, p_base int, p_inc int)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); rk text; other uuid; n int;
begin
  if not exists (select 1 from public.game_spec(p_kind)) then raise exception 'Unbekanntes Spiel'; end if;
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  if p_base is not null and (p_kind <> 'chess' or p_base not between 60 and 3600 or coalesce(p_inc, 0) not between 0 and 60) then
    raise exception 'Ungültiges Zeitlimit';
  end if;
  select count(*) into n from public.games
   where created_by = me and status in ('waiting', 'active') and created_at > now() - interval '1 day';
  if n >= 10 then raise exception 'Du hast schon 10 offene Spiele. Beende erst ein paar.'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk = 'dm' then
    select user_id into other from public.room_members where room_id = p_room and user_id <> me limit 1;
    if other is null then raise exception 'Niemand zum Mitspielen in diesem Chat'; end if;
    if public.is_banned(other) then raise exception 'Diese Person ist gesperrt'; end if;
  end if;
  return public.game_insert(p_room, p_kind, me, other, null, p_base, coalesce(p_inc, 0));
end $$;
revoke all on function public.game_new(uuid, text, int, int) from public, anon, authenticated;

create or replace function public.game_create(p_room uuid, p_kind text)
returns uuid language sql security definer set search_path = public as $$
  select public.game_new(p_room, p_kind, null, 0);
$$;

-- Schach mit Zeitlimit: p_base = Minuten × 60 (60–3600), p_inc = Sekunden pro Zug (0–60). p_base null = ohne Limit.
create or replace function public.chess_create(p_room uuid, p_base int, p_inc int default 0)
returns uuid language sql security definer set search_path = public as $$
  select public.game_new(p_room, 'chess', p_base, coalesce(p_inc, 0));
$$;

-- Revanche: gleiches Zeitlimit, Farben getauscht
create or replace function public.game_rematch(p_game uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; other uuid; rid uuid;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status not in ('won', 'draw') then raise exception 'Das Spiel läuft noch'; end if;
  if me not in (g.player_x, g.player_o) then raise exception 'Nur die beiden Mitspieler können eine Revanche starten'; end if;
  select id into rid from public.games where rematch_of = p_game;
  if rid is not null then return rid; end if;
  other := case when me = g.player_x then g.player_o else g.player_x end;
  if other is null or not exists (select 1 from public.room_members where room_id = g.room_id and user_id = other) then
    raise exception 'Dein Gegner ist nicht mehr in diesem Chat';
  end if;
  if public.is_banned(other) then raise exception 'Diese Person ist gesperrt'; end if;
  return public.game_insert(g.room_id, g.kind, g.player_o, g.player_x, p_game, g.tc_base, g.tc_inc);
end $$;

-- ---------- Schachzug mit Uhr ----------
create or replace function public.chess_move(p_game uuid, p_from int, p_to int, p_promo text default null)
returns public.games language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.game_check_actor(); g public.games; pc int; v int; typ int; promo int := 0;
  nb smallint[]; cap boolean; cs text; nep int; half int; k text; pos text[]; opp int[]; check_ boolean;
  st text := 'active'; rsn text; win uuid; opp_pawn int; left_ bigint;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'chess' then raise exception 'Das ist kein Schachspiel'; end if;
  if g.status = 'waiting' then raise exception 'Das Spiel hat noch keinen Gegner'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel ist schon vorbei'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  -- Zeit abgelaufen: Partie endet, der Zug zählt nicht mehr
  if public.chess_left(g) <= 0 then return public.chess_timeout(p_game); end if;
  if pc <> g.turn then raise exception 'Du bist nicht am Zug'; end if;
  if p_from is null or p_to is null or p_from not between 0 and 63 or p_to not between 0 and 63 then
    raise exception 'Ungültiger Zug';
  end if;
  if not ((p_from * 64 + p_to) = any(public.chess_legal(g.board, pc, g.castling, g.ep))) then
    raise exception 'Dieser Zug ist nicht erlaubt';
  end if;
  v := g.board[p_from + 1]; typ := case when v > 6 then v - 6 else v end;
  if typ = 1 and (p_to / 8 = 0 or p_to / 8 = 7) then
    promo := case lower(coalesce(p_promo, 'q')) when 'q' then 5 when 'r' then 4 when 'b' then 3 when 'n' then 2 end;
    if promo is null then raise exception 'Ungültige Umwandlung'; end if;
  end if;
  cap := g.board[p_to + 1] <> 0 or (typ = 1 and p_to = g.ep);
  nb := public.chess_apply(g.board, p_from, p_to, promo, g.ep);

  cs := coalesce(g.castling, '-');
  if 60 in (p_from, p_to) then cs := translate(cs, 'KQ', ''); end if;
  if 63 in (p_from, p_to) then cs := translate(cs, 'K', ''); end if;
  if 56 in (p_from, p_to) then cs := translate(cs, 'Q', ''); end if;
  if 4 in (p_from, p_to) then cs := translate(cs, 'kq', ''); end if;
  if 7 in (p_from, p_to) then cs := translate(cs, 'k', ''); end if;
  if 0 in (p_from, p_to) then cs := translate(cs, 'q', ''); end if;
  cs := translate(cs, '-', ''); if cs = '' then cs := '-'; end if;

  if typ = 1 and abs(p_to - p_from) = 16 then
    opp_pawn := case when pc = 1 then 7 else 1 end;
    if (p_to % 8 > 0 and nb[p_to] = opp_pawn) or (p_to % 8 < 7 and nb[p_to + 2] = opp_pawn) then nep := (p_from + p_to) / 2; end if;
  end if;

  half := case when typ = 1 or cap then 0 else g.halfmove + 1 end;
  k := public.chess_key(nb, 3 - pc, cs, nep);
  pos := case when half = 0 then array[k] else coalesce(g.positions, '{}') || k end;
  opp := public.chess_legal(nb, 3 - pc, cs, nep);
  check_ := public.chess_attacked(nb, array_position(nb, (case when pc = 1 then 12 else 6 end)::smallint) - 1, pc);
  if cardinality(opp) = 0 then
    if check_ then st := 'won'; rsn := 'checkmate'; win := me; else st := 'draw'; rsn := 'stalemate'; end if;
  elsif public.chess_insufficient(nb) then st := 'draw'; rsn := 'material';
  elsif (select count(*) from unnest(pos) x where x = k) >= 3 then st := 'draw'; rsn := 'repetition';
  elsif half >= 100 then st := 'draw'; rsn := 'fifty';
  end if;

  -- Uhr: verbrauchte Zeit abziehen (erster Zug von Weiß ist frei), Zuschlag dazu, Uhr des Gegners starten
  if g.tc_base is not null then
    left_ := coalesce(public.chess_left(g), case when pc = 1 then g.clock_x else g.clock_o end) + g.tc_inc * 1000;
    left_ := least(left_, 2000000000);
  end if;

  update public.games set
    board = nb, turn = 3 - pc, castling = cs, ep = nep, halfmove = half, positions = pos,
    history = coalesce(g.history, '{}') || (public.chess_sq(p_from) || public.chess_sq(p_to)
               || case promo when 5 then 'q' when 4 then 'r' when 3 then 'b' when 2 then 'n' else '' end),
    moves = g.moves + 1, last_from = p_from, last_move = p_to, draw_offer = null,
    clock_x = case when g.tc_base is not null and pc = 1 then left_::int else g.clock_x end,
    clock_o = case when g.tc_base is not null and pc = 2 then left_::int else g.clock_o end,
    turn_started = case when g.tc_base is not null and st = 'active' then now() else g.turn_started end,
    status = st, reason = rsn, winner = win, updated_at = now(),
    finished_at = case when st <> 'active' then now() end
  where id = p_game returning * into g;
  return g;
end $$;

-- ---------- Remis (wie migration-14, aber abgelaufene Zeit geht vor) ----------
create or replace function public.chess_draw(p_game uuid, p_action text)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; pc int;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'chess' then raise exception 'Das ist kein Schachspiel'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel läuft nicht'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if public.chess_left(g) <= 0 then return public.chess_timeout(p_game); end if;
  if p_action = 'offer' and g.draw_offer is distinct from 3 - pc then
    if g.draw_offer = pc then return g; end if;
    update public.games set draw_offer = pc, updated_at = now() where id = p_game returning * into g;
  elsif p_action in ('offer', 'accept') then
    if g.draw_offer is distinct from 3 - pc then raise exception 'Es gibt kein Remis-Angebot'; end if;
    update public.games set status = 'draw', reason = 'agreed', draw_offer = null, updated_at = now(), finished_at = now()
    where id = p_game returning * into g;
  elsif p_action = 'decline' then
    if g.draw_offer is distinct from 3 - pc then raise exception 'Es gibt kein Remis-Angebot'; end if;
    update public.games set draw_offer = null, updated_at = now() where id = p_game returning * into g;
  else
    raise exception 'Unbekannte Aktion';
  end if;
  return g;
end $$;

-- ---------- Aufgeben (wie migration-13, aber abgelaufene Zeit geht vor) ----------
create or replace function public.game_resign(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.games;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status = 'waiting' and g.player_x = me then
    update public.games set status = 'cancelled', updated_at = now(), finished_at = now() where id = p_game returning * into g;
  elsif g.status = 'active' and me in (g.player_x, g.player_o) then
    if public.chess_left(g) <= 0 then return public.chess_timeout(p_game); end if;
    update public.games set status = 'won', resigned = true, updated_at = now(), finished_at = now(),
      winner = case when me = g.player_x then g.player_o else g.player_x end
    where id = p_game returning * into g;
  else
    raise exception 'Das geht bei diesem Spiel nicht';
  end if;
  return g;
end $$;

-- ---------- Zeit abgelaufen melden ----------
-- Jedes Chat-Mitglied darf melden; die Datenbank prüft mit ihrer eigenen Uhr. Ist die Partie schon vorbei, kommt sie unverändert zurück.
create or replace function public.chess_flag(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare g public.games;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'chess' then raise exception 'Das ist kein Schachspiel'; end if;
  if g.status <> 'active' then return g; end if;
  if g.tc_base is null then raise exception 'Diese Partie hat kein Zeitlimit'; end if;
  if coalesce(public.chess_left(g), 1) > 0 then raise exception 'Die Zeit ist noch nicht abgelaufen'; end if;
  return public.chess_timeout(p_game);
end $$;

-- ---------- Bestenlisten ----------
-- Punkte-Bestenliste aus migration-13, beendet vorher abgelaufene Partien
create or replace function public.game_leaderboard(p_room uuid default null)
returns table (user_id uuid, kind text, played int, wins int, losses int, draws int, points int)
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  perform public.chess_sweep();
  return query
    with f as (
      select g.kind, g.player_x as u, g.status, g.winner from public.games g
       where g.status in ('won', 'draw') and g.player_x is not null and g.player_o is not null
         and (p_room is null or g.room_id = p_room)
      union all
      select g.kind, g.player_o, g.status, g.winner from public.games g
       where g.status in ('won', 'draw') and g.player_x is not null and g.player_o is not null
         and (p_room is null or g.room_id = p_room)
    )
    select f.u, f.kind,
           count(*)::int,
           count(*) filter (where f.status = 'won' and f.winner = f.u)::int,
           count(*) filter (where f.status = 'won' and f.winner is distinct from f.u)::int,
           count(*) filter (where f.status = 'draw')::int,
           (3 * count(*) filter (where f.status = 'won' and f.winner = f.u) + count(*) filter (where f.status = 'draw'))::int
      from f group by f.u, f.kind
      order by 7 desc, 4 desc, 3 asc;
end $$;

-- Elo-Rangliste. p_room = null: alle. Sonst nur Mitglieder dieses Chats (die Elo-Zahl gilt überall).
create or replace function public.chess_leaderboard(p_room uuid default null)
returns table (user_id uuid, rating int, games int, wins int, draws int, losses int, peak int)
language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  perform public.chess_sweep();
  return query
    select r.user_id, r.rating, r.games, r.wins, r.draws, r.losses, r.peak
      from public.chess_ratings r
     where r.games > 0
       and (p_room is null or exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = r.user_id))
     order by r.rating desc, r.games desc, r.user_id;
end $$;

-- ---------- Rechte ----------
revoke all on function public.chess_create(uuid, int, int) from public, anon;
revoke all on function public.chess_flag(uuid) from public, anon;
revoke all on function public.chess_leaderboard(uuid) from public, anon;
revoke all on function public.game_create(uuid, text) from public, anon;
revoke all on function public.game_rematch(uuid) from public, anon;
revoke all on function public.game_resign(uuid) from public, anon;
revoke all on function public.game_leaderboard(uuid) from public, anon;
revoke all on function public.chess_move(uuid, int, int, text) from public, anon;
revoke all on function public.chess_draw(uuid, text) from public, anon;
grant execute on function public.chess_create(uuid, int, int) to authenticated;
grant execute on function public.chess_flag(uuid) to authenticated;
grant execute on function public.chess_leaderboard(uuid) to authenticated;
grant execute on function public.game_create(uuid, text) to authenticated;
grant execute on function public.game_rematch(uuid) to authenticated;
grant execute on function public.game_resign(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid) to authenticated;
grant execute on function public.chess_move(uuid, int, int, text) to authenticated;
grant execute on function public.chess_draw(uuid, text) to authenticated;
grant execute on function public.game_join(uuid) to authenticated;
grant execute on function public.game_move(uuid, int) to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.games; exception when others then null; end;
end $$;
