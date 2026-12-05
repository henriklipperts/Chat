-- ============================================================
-- Chat · Migration 30
-- Schere, Stein, Papier im Chat (zu zweit), mit Bestenliste und Rangliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-13.sql bis migration-15.sql (Spiele, Schach, Elo) und migration-26.sql (Rangliste).
-- migration-28.sql (Imposter) ist nicht nötig, wird aber mitbenutzt, wenn es sie gibt.
-- Wird migration-13.sql, migration-14.sql, migration-26.sql oder migration-28.sql später noch einmal ausgeführt,
-- danach auch diese Datei noch einmal ausführen.
--
-- Regeln:
--   * Eine weitere Spielart in public.games (kind = 'rps'). Karte im Chat, Mitspielen in Gruppen, Aufgeben,
--     Revanche und Bestenliste funktionieren wie bei Tic Tac Toe.
--   * Beide wählen geheim (rps_pick). Die Wahl liegt in public.rps_picks, die niemand lesen kann.
--     Öffentlich ist nur, WER schon gewählt hat (rps_ready). Erst wenn beide gewählt haben, deckt die Datenbank
--     die Runde auf (rps_rounds). So kann niemand schummeln, auch nicht mit direkten Abfragen.
--   * Gleiche Wahl = Runde wird wiederholt. rps_best = 1 (eine Runde) oder 3 (wer zuerst 2 Runden gewinnt).
--     Nach 15 Runden ohne Entscheidung endet das Spiel unentschieden.
--   * Bestenliste: Sieg 3 Punkte (wie die anderen Spiele). Rangliste: zählt bei „Alle Spiele“ und als eigene Kategorie.
--
-- Rangliste: rank_board() ruft nach rank_compute() (und imp_rank_merge, falls vorhanden) jede Funktion
-- public.rank_merge_<name>(res jsonb) returns jsonb auf, alphabetisch. Neue Spiele hängen sich so ein,
-- ohne rank_board() noch einmal zu ändern.
-- ============================================================

-- ---------- Tabelle erweitern ----------
alter table public.games drop constraint if exists games_kind_check;
alter table public.games add constraint games_kind_check check (kind in ('ttt', 'c4', 'chess', 'rps'));
alter table public.games add column if not exists rps_best smallint;                         -- 1 oder 3
alter table public.games add column if not exists rps_rounds text[];                        -- aufgedeckte Runden, z. B. {rs,pp,sp} (x-Wahl, o-Wahl)
alter table public.games add column if not exists rps_ready smallint not null default 0;    -- 1 = x hat gewählt, 2 = o, 3 = beide (nur kurz)
alter table public.games drop constraint if exists games_rps_best_check;
alter table public.games add constraint games_rps_best_check check (rps_best is null or rps_best in (1, 3));

revoke all on public.games from anon, authenticated;
grant select on public.games to authenticated;

-- Geheime Wahl der laufenden Runde: keine Rechte für niemanden, nur rps_pick() schreibt und liest
create table if not exists public.rps_picks (
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  pick    text not null check (pick in ('r', 'p', 's')),
  at      timestamptz not null default now(),
  primary key (game_id, user_id)
);
alter table public.rps_picks enable row level security;
revoke all on public.rps_picks from public, anon, authenticated;

-- ---------- Spielregeln-Tabelle (wie migration-14, plus Schere, Stein, Papier) ----------
create or replace function public.game_spec(p_kind text)
returns table (rows int, cols int, need int, gravity boolean, title text)
language sql immutable set search_path = public as $$
  select s.rows, s.cols, s.need, s.gravity, s.title from (values
    ('ttt',   3, 3, 3, false, 'Tic Tac Toe'),
    ('c4',    6, 7, 4, true,  'Vier gewinnt'),
    ('chess', 8, 8, 0, false, 'Schach'),
    ('rps',   1, 1, 0, false, 'Schere, Stein, Papier')
  ) as s(kind, rows, cols, need, gravity, title)
  where s.kind = p_kind;
$$;
revoke all on function public.game_spec(text) from public, anon;
grant execute on function public.game_spec(text) to authenticated;

-- Neues Spiel: „Best of“ aus rps_create (app.rps_best), bei einer Revanche vom alten Spiel, sonst 3
create or replace function public.games_rps_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare b int;
begin
  if new.kind <> 'rps' then new.rps_best := null; new.rps_rounds := null; new.rps_ready := 0; return new; end if;
  b := nullif(current_setting('app.rps_best', true), '')::int;
  if b is null and new.rematch_of is not null then select rps_best into b from public.games where id = new.rematch_of; end if;
  new.rps_best := case when b in (1, 3) then b else 3 end;
  new.rps_rounds := '{}';
  new.rps_ready := 0;
  return new;
end $$;
revoke all on function public.games_rps_before() from public, anon, authenticated;
drop trigger if exists games_rps_before on public.games;
create trigger games_rps_before before insert on public.games
  for each row execute function public.games_rps_before();

-- Spiel vorbei (Sieg, Aufgeben, Zurückziehen): übrige geheime Wahl löschen
create or replace function public.games_rps_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.rps_picks where game_id = new.id;
  return null;
end $$;
revoke all on function public.games_rps_after() from public, anon, authenticated;
drop trigger if exists games_rps_after on public.games;
create trigger games_rps_after after update of status on public.games
  for each row when (new.kind = 'rps' and new.status <> 'active')
  execute function public.games_rps_after();

-- ---------- game_move (nur Tic Tac Toe / Vier gewinnt) ----------
-- wie migration-14, aber nur noch für Spiele mit Brett: Schere, Stein, Papier läuft über rps_pick
create or replace function public.game_move(p_game uuid, p_cell int)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; sp record; pc smallint; idx int; r int; line int[];
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind = 'chess' then raise exception 'Ungültiger Zug (Schach über chess_move)'; end if;
  if g.kind not in ('ttt', 'c4') then raise exception 'Ungültiger Zug'; end if;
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

-- ---------- Schere, Stein, Papier ----------
-- Gewinner einer Runde: 1 = erste Wahl gewinnt, 2 = zweite, 0 = gleich
create or replace function public.rps_beats(a text, b text)
returns int language sql immutable set search_path = public as $$
  select case when a = b then 0
              when (a, b) in (('r', 's'), ('s', 'p'), ('p', 'r')) then 1
              else 2 end;
$$;
revoke all on function public.rps_beats(text, text) from public, anon, authenticated;

-- Neues Spiel. p_best: 1 = eine Runde, 3 = Best of 3. Privatchat: sofort los. Gruppe: wartet auf Mitspieler.
create or replace function public.rps_create(p_room uuid, p_best int default 3)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if p_best is null or p_best not in (1, 3) then raise exception 'Ungültige Rundenzahl'; end if;
  perform set_config('app.rps_best', p_best::text, true);
  gid := public.game_new(p_room, 'rps', null, 0);
  perform set_config('app.rps_best', '', true);
  return gid;
end $$;

-- Geheim wählen: p_pick = 'r' (Stein), 'p' (Papier) oder 's' (Schere).
-- Haben beide gewählt, wird die Runde aufgedeckt und gewertet.
create or replace function public.rps_pick(p_game uuid, p_pick text)
returns public.games language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.game_check_actor(); g public.games; pc int; other uuid; op text;
  px text; po text; rounds text[]; wx int := 0; wo int := 0; need int; rd text;
  st text := 'active'; win uuid;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'rps' then raise exception 'Das ist kein Schere-Stein-Papier-Spiel'; end if;
  if g.status = 'waiting' then raise exception 'Das Spiel hat noch keinen Gegner'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel ist schon vorbei'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if p_pick is null or p_pick not in ('r', 'p', 's') then raise exception 'Ungültige Wahl'; end if;
  if (g.rps_ready & pc) <> 0 or exists (select 1 from public.rps_picks where game_id = p_game and user_id = me) then
    raise exception 'Du hast in dieser Runde schon gewählt';
  end if;
  other := case when pc = 1 then g.player_o else g.player_x end;
  select pick into op from public.rps_picks where game_id = p_game and user_id = other;

  if op is null then
    -- Gegner hat noch nicht gewählt: Wahl geheim merken, öffentlich nur „hat gewählt“
    insert into public.rps_picks (game_id, user_id, pick) values (p_game, me, p_pick);
    update public.games set rps_ready = (g.rps_ready | pc)::smallint, updated_at = now()
     where id = p_game returning * into g;
    return g;
  end if;

  -- beide haben gewählt: aufdecken
  delete from public.rps_picks where game_id = p_game;
  px := case when pc = 1 then p_pick else op end;
  po := case when pc = 2 then p_pick else op end;
  rounds := coalesce(g.rps_rounds, '{}') || (px || po);
  foreach rd in array rounds loop
    case public.rps_beats(substr(rd, 1, 1), substr(rd, 2, 1))
      when 1 then wx := wx + 1;
      when 2 then wo := wo + 1;
      else null;
    end case;
  end loop;
  need := case when coalesce(g.rps_best, 3) = 3 then 2 else 1 end;
  if wx >= need then st := 'won'; win := g.player_x;
  elsif wo >= need then st := 'won'; win := g.player_o;
  elsif cardinality(rounds) >= 15 then st := 'draw';
  end if;
  update public.games set
    rps_rounds = rounds, rps_ready = 0, moves = g.moves + 1, updated_at = now(),
    status = st, winner = win, finished_at = case when st <> 'active' then now() end
  where id = p_game returning * into g;
  return g;
end $$;

-- Eigene geheime Wahl der laufenden Runde (nach Neuladen der App). Nur die eigene, nie die des Gegners.
create or replace function public.rps_my_pick(p_game uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  return (select pick from public.rps_picks where game_id = p_game and user_id = auth.uid());
end $$;

revoke all on function public.rps_create(uuid, int) from public, anon;
revoke all on function public.rps_pick(uuid, text) from public, anon;
revoke all on function public.rps_my_pick(uuid) from public, anon;
grant execute on function public.rps_create(uuid, int) to authenticated;
grant execute on function public.rps_pick(uuid, text) to authenticated;
grant execute on function public.rps_my_pick(uuid) to authenticated;

-- ---------- Rangliste ----------
-- Kategorie „Schere, Stein, Papier“ (Punkte wie die anderen Spiele). „Alle Spiele“ zählt sie schon über rank_compute().
create or replace function public.rank_merge_rps(res jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d0 timestamptz := (res ->> 'd0')::timestamptz;
  w0 timestamptz := (res ->> 'w0')::timestamptz;
  rows_ jsonb; cat jsonb; cats jsonb := '[]'::jsonb; c jsonb; added boolean := false; after text;
begin
  if res is null or res -> 'cats' is null or d0 is null then return res; end if;
  select coalesce(jsonb_agg(jsonb_build_array(r.u, r.pd, r.pw, r.pa, r.wd, r.ww, r.wa)), '[]'::jsonb) into rows_ from (
    select x.u,
           coalesce(sum(x.pts) filter (where x.t >= d0), 0) pd, coalesce(sum(x.pts) filter (where x.t >= w0), 0) pw, sum(x.pts) pa,
           coalesce(sum(x.win) filter (where x.t >= d0), 0) wd, coalesce(sum(x.win) filter (where x.t >= w0), 0) ww, sum(x.win) wa
      from (
        select p.u, g.finished_at as t,
               case when g.status = 'won' and g.winner = p.u then 3 when g.status = 'draw' then 1 else 0 end as pts,
               (g.status = 'won' and g.winner = p.u)::int as win
          from public.games g
          cross join lateral (values (g.player_x), (g.player_o)) as p(u)
         where g.kind = 'rps' and g.status in ('won', 'draw') and g.player_x is not null and g.player_o is not null
           and g.player_x <> g.player_o and g.finished_at is not null
      ) x
     where x.u is not null and not public.is_banned(x.u)
     group by x.u) r;
  cat := jsonb_build_object('k', 'g_rps', 't', 'Schere, Stein, Papier', 'e', '✌️', 'unit', 'Pkt.', 'sub', 'Siege', 'f', 'n', 'rows', rows_);
  -- nach Imposter einfügen, sonst nach Schach, sonst ans Ende
  after := case when res -> 'cats' @> '[{"k":"g_imp"}]' then 'g_imp' when res -> 'cats' @> '[{"k":"g_chess"}]' then 'g_chess' end;
  for c in select value from jsonb_array_elements(res -> 'cats') loop
    if c ->> 'k' = 'g_rps' then continue; end if;
    cats := cats || jsonb_build_array(c);
    if c ->> 'k' = after then cats := cats || jsonb_build_array(cat); added := true; end if;
  end loop;
  if not added then cats := cats || jsonb_build_array(cat); end if;
  return jsonb_set(res, '{cats}', cats);
end $$;
revoke all on function public.rank_merge_rps(jsonb) from public, anon, authenticated;

-- Liste der Ergänzungs-Funktionen rank_merge_*(jsonb) (alphabetisch)
create or replace function public.rank_merges()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(p.proname::text order by p.proname), '{}')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname like 'rank\_merge\_%'
     and p.pronargs = 1 and p.proargtypes[0] = 'jsonb'::regtype and p.prorettype = 'jsonb'::regtype;
$$;
revoke all on function public.rank_merges() from public, anon, authenticated;

-- rank_board aus migration-26/28, ergänzt um die rank_merge_*-Funktionen (sonst unverändert)
create or replace function public.rank_board()
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.rank_cache; res jsonb; ms text[] := public.rank_merges(); f text;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.rank_cache where id = 1;
  if found and c.at > now() - interval '60 seconds'
     and date_trunc('day', c.at at time zone 'Europe/Berlin') = date_trunc('day', now() at time zone 'Europe/Berlin')
     and c.data -> 'merges' = to_jsonb(ms) then
    return c.data;
  end if;
  -- rechnet gerade schon jemand? Dann den letzten Stand nehmen
  if not pg_try_advisory_xact_lock(hashtext('rank_board')) and c.data is not null then
    return c.data;
  end if;
  -- Schachpartien mit abgelaufener Zeit vorher beenden (wie bei der Bestenliste)
  begin perform public.chess_sweep(); exception when others then null; end;
  res := public.rank_compute();
  if to_regprocedure('public.imp_rank_merge(jsonb)') is not null then
    begin execute 'select public.imp_rank_merge($1)' into res using res; exception when others then null; end;
  end if;
  foreach f in array ms loop
    begin execute format('select public.%I($1)', f) into res using res; exception when others then null; end;
  end loop;
  res := res || jsonb_build_object('merges', to_jsonb(ms));
  insert into public.rank_cache (id, data, at) values (1, res, now())
  on conflict (id) do update set data = excluded.data, at = excluded.at;
  return res;
end $$;
revoke all on function public.rank_board() from public, anon;
grant execute on function public.rank_board() to authenticated;

-- Supabase/PostgREST: neue Funktionen sofort bekannt machen
notify pgrst, 'reload schema';
