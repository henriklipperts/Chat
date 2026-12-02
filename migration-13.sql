-- ============================================================
-- Chat · Migration 13
-- Spiele: Tic Tac Toe und Vier gewinnt im Chat, mit Bestenliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-7.sql wurden schon ausgeführt
-- (migration-7.sql wird für is_banned() gebraucht).
--
-- Regeln:
--   * Ein Spiel gehört zu einem Chat und erscheint dort als Karte (Nachricht mit game_id).
--   * Privatchat: die beiden spielen sofort gegeneinander. Gruppe: die erste Person, die
--     „Mitspielen“ tippt, wird Gegner.
--   * Jeder Zug läuft über game_move(). Die Datenbank prüft, wer dran ist, ob der Zug erlaubt
--     ist, und erkennt Sieg und Unentschieden. Direktes Schreiben in games ist nicht erlaubt.
--   * Gesperrte Konten können keine Spiele starten, beitreten oder ziehen.
--   * Die Bestenliste zählt nur fertige Spiele zwischen zwei Personen
--     (Sieg 3 Punkte, Unentschieden 1 Punkt; Aufgeben zählt als Niederlage).
--   * Neue Spiele mit „n in einer Reihe“ (z. B. Gomoku) brauchen nur einen Eintrag in game_spec()
--     und eine Regel in games.js / game-rules.js.
-- ============================================================

-- ---------- Spielregeln ----------
-- rows × cols Felder, need in einer Reihe gewinnt, gravity = Steine fallen nach unten (Zug = Spalte)
create or replace function public.game_spec(p_kind text)
returns table (rows int, cols int, need int, gravity boolean, title text)
language sql immutable set search_path = public as $$
  select s.rows, s.cols, s.need, s.gravity, s.title from (values
    ('ttt', 3, 3, 3, false, 'Tic Tac Toe'),
    ('c4',  6, 7, 4, true,  'Vier gewinnt')
  ) as s(kind, rows, cols, need, gravity, title)
  where s.kind = p_kind;
$$;
grant execute on function public.game_spec(text) to authenticated;

-- ---------- Tabelle ----------
-- board: Felder zeilenweise von oben links, 0 = leer, 1 = player_x (beginnt), 2 = player_o
create table if not exists public.games (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  kind       text not null check (kind in ('ttt', 'c4')),
  created_by uuid references public.profiles(id) on delete set null,
  player_x   uuid references public.profiles(id) on delete set null,
  player_o   uuid references public.profiles(id) on delete set null,
  board      smallint[] not null,
  turn       smallint not null default 1 check (turn in (1, 2)),
  status     text not null default 'waiting' check (status in ('waiting', 'active', 'won', 'draw', 'cancelled')),
  winner     uuid references public.profiles(id) on delete set null,
  win_line   int[],
  resigned   boolean not null default false,
  moves      int not null default 0,
  last_move  int,
  rematch_of uuid references public.games(id) on delete set null,
  message_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists games_room on public.games(room_id, created_at desc);
create index if not exists games_px on public.games(player_x, status);
create index if not exists games_po on public.games(player_o, status);
create index if not exists games_finished on public.games(finished_at) where status in ('won', 'draw');
create unique index if not exists games_rematch_once on public.games(rematch_of) where rematch_of is not null;

alter table public.games enable row level security;
drop policy if exists games_select on public.games;
create policy games_select on public.games for select to authenticated using (public.is_member(room_id));
revoke all on public.games from anon, authenticated;
grant select on public.games to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.games; exception when others then null; end;
end $$;

-- ---------- Spiel-Karte im Chat ----------
-- Die Nachricht mit game_id legt nur game_create() / game_rematch() an. Der Text ist fest.
alter table public.messages add column if not exists game_id uuid references public.games(id) on delete set null;
create index if not exists messages_game on public.messages(game_id) where game_id is not null;

create or replace function public.messages_game_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.game_id is not null and (
         coalesce(current_setting('app.game_msg', true), '') <> new.game_id::text
         or not exists (select 1 from public.games g where g.id = new.game_id and g.room_id = new.room_id
                          and g.message_id is null and g.created_by = new.user_id)) then
      raise exception 'Spiele nur über „Spiel starten“';
    end if;
  elsif old.game_id is not null or new.game_id is distinct from old.game_id then
    new.game_id := old.game_id;     -- Spiel-Karten kann man nicht bearbeiten
    new.body := old.body;
    new.edited_at := old.edited_at;
  end if;
  return new;
end $$;
revoke all on function public.messages_game_before() from public, anon, authenticated;
drop trigger if exists messages_game_before on public.messages;
create trigger messages_game_before before insert or update on public.messages
  for each row execute function public.messages_game_before();

-- ---------- Hilfen (nicht direkt aufrufbar) ----------
-- Gewinnreihe für Stein pc suchen; gibt die Feldnummern (ab 0) zurück oder null
create or replace function public.game_line(b smallint[], nr int, nc int, need int, pc smallint)
returns int[] language plpgsql immutable set search_path = public as $$
declare
  dr int[] := array[0, 1, 1, 1];
  dc int[] := array[1, 0, 1, -1];
  r int; c int; d int; k int; rr int; cc int; line int[];
begin
  for r in 0 .. nr - 1 loop
    for c in 0 .. nc - 1 loop
      continue when b[r * nc + c + 1] is distinct from pc;
      for d in 1 .. 4 loop
        line := array[r * nc + c];
        for k in 1 .. need - 1 loop
          rr := r + dr[d] * k; cc := c + dc[d] * k;
          exit when rr < 0 or rr >= nr or cc < 0 or cc >= nc;
          exit when b[rr * nc + cc + 1] is distinct from pc;
          line := line || (rr * nc + cc);
        end loop;
        if array_length(line, 1) = need then return line; end if;
      end loop;
    end loop;
  end loop;
  return null;
end $$;
revoke all on function public.game_line(smallint[], int, int, int, smallint) from public, anon, authenticated;

-- Spiel samt Karte im Chat anlegen (wird von game_create und game_rematch benutzt)
create or replace function public.game_insert(p_room uuid, p_kind text, p_x uuid, p_o uuid, p_rematch uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sp record; gid uuid := gen_random_uuid(); mid bigint;
begin
  select * into sp from public.game_spec(p_kind);
  insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, rematch_of)
  values (gid, p_room, p_kind, auth.uid(), p_x, p_o, array_fill(0::smallint, array[sp.rows * sp.cols]),
          case when p_o is null then 'waiting' else 'active' end, p_rematch);
  perform set_config('app.game_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, game_id)
  values (p_room, auth.uid(), '🎮 ' || sp.title, gid) returning id into mid;
  perform set_config('app.game_msg', '', true);
  update public.games set message_id = mid where id = gid;
  return gid;
end $$;
revoke all on function public.game_insert(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.game_check_actor()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  return auth.uid();
end $$;
revoke all on function public.game_check_actor() from public, anon, authenticated;

-- ---------- Aktionen ----------
-- Neues Spiel im Chat. Privatchat: sofort gegen die andere Person. Gruppe: wartet auf Mitspieler.
create or replace function public.game_create(p_room uuid, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); rk text; other uuid; n int;
begin
  if not exists (select 1 from public.game_spec(p_kind)) then raise exception 'Unbekanntes Spiel'; end if;
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  select count(*) into n from public.games
   where created_by = me and status in ('waiting', 'active') and created_at > now() - interval '1 day';
  if n >= 10 then raise exception 'Du hast schon 10 offene Spiele. Beende erst ein paar.'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk = 'dm' then
    select user_id into other from public.room_members where room_id = p_room and user_id <> me limit 1;
    if other is null then raise exception 'Niemand zum Mitspielen in diesem Chat'; end if;
    if public.is_banned(other) then raise exception 'Diese Person ist gesperrt'; end if;
  end if;
  return public.game_insert(p_room, p_kind, me, other, null);
end $$;

-- In einer Gruppe als Gegner einsteigen
create or replace function public.game_join(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status <> 'waiting' then raise exception 'Hier spielt schon jemand mit'; end if;
  if g.player_x = me then raise exception 'Du kannst nicht gegen dich selbst spielen'; end if;
  update public.games set player_o = me, status = 'active', updated_at = now() where id = p_game returning * into g;
  return g;
end $$;

-- Ein Zug. Tic Tac Toe: p_cell = Feld 0–8. Vier gewinnt: p_cell = Spalte 0–6 (der Stein fällt nach unten).
create or replace function public.game_move(p_game uuid, p_cell int)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; sp record; pc smallint; idx int; r int; line int[];
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status = 'waiting' then raise exception 'Das Spiel hat noch keinen Gegner'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel ist schon vorbei'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if pc <> g.turn then raise exception 'Du bist nicht am Zug'; end if;
  select * into sp from public.game_spec(g.kind);
  if p_cell is null then raise exception 'Ungültiger Zug'; end if;
  if sp.gravity then
    if p_cell < 0 or p_cell >= sp.cols then raise exception 'Ungültiger Zug'; end if;
    for r in reverse sp.rows - 1 .. 0 loop
      if g.board[r * sp.cols + p_cell + 1] = 0 then idx := r * sp.cols + p_cell; exit; end if;
    end loop;
    if idx is null then raise exception 'Diese Spalte ist voll'; end if;
  else
    if p_cell < 0 or p_cell >= sp.rows * sp.cols then raise exception 'Ungültiger Zug'; end if;
    if g.board[p_cell + 1] <> 0 then raise exception 'Das Feld ist schon belegt'; end if;
    idx := p_cell;
  end if;
  g.board[idx + 1] := pc;
  line := public.game_line(g.board, sp.rows, sp.cols, sp.need, pc);
  update public.games set
    board = g.board, moves = g.moves + 1, last_move = idx, updated_at = now(),
    status = case when line is not null then 'won' when 0 = any(g.board) then 'active' else 'draw' end,
    winner = case when line is not null then me end,
    win_line = line,
    turn = case when line is null and 0 = any(g.board) then 3 - pc else g.turn end,
    finished_at = case when line is not null or not (0 = any(g.board)) then now() end
  where id = p_game returning * into g;
  return g;
end $$;

-- Aufgeben (laufendes Spiel: der andere gewinnt) oder ein wartendes Spiel zurückziehen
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
    update public.games set status = 'won', resigned = true, updated_at = now(), finished_at = now(),
      winner = case when me = g.player_x then g.player_o else g.player_x end
    where id = p_game returning * into g;
  else
    raise exception 'Das geht bei diesem Spiel nicht';
  end if;
  return g;
end $$;

-- Revanche: neues Spiel im selben Chat, die Farben werden getauscht (wer vorher Zweiter war, beginnt).
-- Gibt es für dieses Spiel schon eine Revanche, kommt deren id zurück.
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
  return public.game_insert(g.room_id, g.kind, g.player_o, g.player_x, p_game);
end $$;

-- ---------- Bestenliste ----------
-- p_room = null: alle Spiele überall (nur Zahlen und Namen). Sonst nur dieser Chat (nur für Mitglieder).
-- Eine Zeile pro Person und Spiel.
create or replace function public.game_leaderboard(p_room uuid default null)
returns table (user_id uuid, kind text, played int, wins int, losses int, draws int, points int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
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

-- ---------- Rechte ----------
revoke all on function public.game_create(uuid, text) from public, anon;
revoke all on function public.game_join(uuid) from public, anon;
revoke all on function public.game_move(uuid, int) from public, anon;
revoke all on function public.game_resign(uuid) from public, anon;
revoke all on function public.game_rematch(uuid) from public, anon;
revoke all on function public.game_leaderboard(uuid) from public, anon;
grant execute on function public.game_create(uuid, text) to authenticated;
grant execute on function public.game_join(uuid) to authenticated;
grant execute on function public.game_move(uuid, int) to authenticated;
grant execute on function public.game_resign(uuid) to authenticated;
grant execute on function public.game_rematch(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid) to authenticated;
