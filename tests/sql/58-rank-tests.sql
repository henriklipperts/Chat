-- Prüfungen für migration-26.sql (Rangliste). Läuft nach 10-admin-tests.sql (nutzt test.ok / test.fails).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

-- Wert aus dem Ergebnis: Kategorie k, Person u, Spalte i (1 = heute, 2 = Woche, 3 = gesamt, 4-6 = Zusatz)
create function test.rv(j jsonb, k text, u uuid, i int) returns numeric language sql as $$
  select (r ->> i)::numeric from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = k)) r
   where r ->> 0 = u::text
$$;
create function test.hascat(j jsonb, k text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = k)
$$;
grant execute on function test.rv(jsonb, text, uuid, int), test.hascat(jsonb, text) to authenticated;
create table test.rank (k text primary key, j jsonb);
grant select on test.rank to authenticated;

-- ---------- Testdaten (als postgres) ----------
-- ada, bob, cem; dan ist gesperrt
insert into auth.users (id, email, raw_user_meta_data) values
  ('5b000000-0000-0000-0000-000000000001', 'ada@ranktest', '{"username":"rk_ada"}'),
  ('5b000000-0000-0000-0000-000000000002', 'bob@ranktest', '{"username":"rk_bob"}'),
  ('5b000000-0000-0000-0000-000000000003', 'cem@ranktest', '{"username":"rk_cem"}'),
  ('5b000000-0000-0000-0000-000000000004', 'dan@ranktest', '{"username":"rk_dan"}');
insert into public.rooms (id, kind, name) values ('5b100000-0000-0000-0000-000000000001', 'group', 'Ranggruppe');
insert into public.room_members (room_id, user_id)
  select '5b100000-0000-0000-0000-000000000001', ('5b000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 4) n;

-- Zeitpunkte: heute (vor 1 Minute), diese Woche aber nicht heute (falls möglich), vor 20 Tagen
create table test.rt as select
  now() - interval '1 minute' as t_today,
  -- Montag dieser Woche 0:30 Berlin; ist heute Montag, liegt das auch heute – dann nicht in den Wochen-Prüfungen trennen
  (date_trunc('week', now() at time zone 'Europe/Berlin') + interval '30 minutes') at time zone 'Europe/Berlin' as t_week,
  now() - interval '20 days' as t_old;
create function test.t(k text) returns timestamptz language sql as $$
  select case k when 'today' then t_today when 'week' then t_week else t_old end from test.rt
$$;

-- Nachrichten: ada 3 heute + 2 alt, bob 1 heute, dan (gesperrt) 5 heute
insert into public.messages (room_id, user_id, body, created_at)
  select '5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001', 'hi ' || n, test.t(case when n <= 3 then 'today' else 'old' end)
    from generate_series(1, 5) n;
insert into public.messages (room_id, user_id, body, created_at) values
  ('5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', 'hallo', test.t('today'));
insert into public.messages (room_id, user_id, body, created_at)
  select '5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000004', 'spam', test.t('today') from generate_series(1, 5);

-- Spiele: ada schlägt bob in Tic Tac Toe (heute), Remis in Vier gewinnt (vor 20 Tagen), bob schlägt ada in Schach (heute)
insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, winner, finished_at) values
  ('5b200000-0000-0000-0000-000000000001', '5b100000-0000-0000-0000-000000000001', 'ttt', '5b000000-0000-0000-0000-000000000001',
   '5b000000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', array_fill(0::smallint, array[9]), 'won',
   '5b000000-0000-0000-0000-000000000001', test.t('today')),
  ('5b200000-0000-0000-0000-000000000002', '5b100000-0000-0000-0000-000000000001', 'c4', '5b000000-0000-0000-0000-000000000001',
   '5b000000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', array_fill(0::smallint, array[42]), 'draw',
   null, test.t('old'));
-- Schach über den Elo-Auslöser beenden (active -> won), damit elo_dx gesetzt wird
insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, moves)
values ('5b200000-0000-0000-0000-000000000003', '5b100000-0000-0000-0000-000000000001', 'chess', '5b000000-0000-0000-0000-000000000002',
        '5b000000-0000-0000-0000-000000000002', '5b000000-0000-0000-0000-000000000001', public.chess_start(), 'active', 20);
update public.games set status = 'won', winner = '5b000000-0000-0000-0000-000000000002', finished_at = now()
 where id = '5b200000-0000-0000-0000-000000000003';
-- wartendes Spiel zählt nicht
insert into public.games (id, room_id, kind, created_by, player_x, board, status) values
  ('5b200000-0000-0000-0000-000000000004', '5b100000-0000-0000-0000-000000000001', 'ttt', '5b000000-0000-0000-0000-000000000003',
   '5b000000-0000-0000-0000-000000000003', array_fill(0::smallint, array[9]), 'waiting');

-- Anrufe: angenommen vor 10 Minuten, ada seit 11 Minuten drin (Klingeln zählt nicht), bob ab Annehmen, beide aufgelegt vor 1 Minute.
-- Ein nie angenommener Anruf von cem zählt nicht. Ein laufender Anruf zählt bis zum letzten Lebenszeichen.
insert into public.calls (id, room_id, started_by, status, created_at, answered_at, ended_at) values
  ('5b300000-0000-0000-0000-000000000001', '5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001', 'ended',
   now() - interval '11 minutes', now() - interval '10 minutes', now() - interval '1 minute'),
  ('5b300000-0000-0000-0000-000000000002', '5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000003', 'ended',
   now() - interval '5 minutes', null, now() - interval '4 minutes');
insert into public.call_participants (call_id, user_id, state, joined_at, left_at, seen_at) values
  ('5b300000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001', 'left', now() - interval '11 minutes', now() - interval '1 minute', now() - interval '1 minute'),
  ('5b300000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', 'left', now() - interval '10 minutes', now() - interval '1 minute', now() - interval '1 minute'),
  ('5b300000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000003', 'declined', null, now() - interval '10 minutes', now()),
  ('5b300000-0000-0000-0000-000000000002', '5b000000-0000-0000-0000-000000000003', 'left', now() - interval '5 minutes', now() - interval '4 minutes', now());

-- Videos: bob hat ein Video mit Likes von ada und cem (heute) und von dan (gesperrt, zählt trotzdem als Like) vor 20 Tagen;
-- ada liked ihr eigenes Video (zählt bei „Likes erhalten“ nicht)
alter table public.videos disable trigger videos_check;
insert into public.videos (id, user_id, path, description, duration, created_at) values
  ('5b400000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', '5b000000-0000-0000-0000-000000000002/a.mp4', 'Bobs Clip', 5, test.t('old')),
  ('5b400000-0000-0000-0000-000000000002', '5b000000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001/b.mp4', 'Adas Clip', 5, test.t('old'));
alter table public.videos enable trigger videos_check;
insert into public.video_likes (video_id, user_id, created_at) values
  ('5b400000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001', test.t('today')),
  ('5b400000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000003', test.t('today')),
  ('5b400000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000004', test.t('old')),
  ('5b400000-0000-0000-0000-000000000002', '5b000000-0000-0000-0000-000000000001', test.t('today'));

-- ---------- Berechnung ----------
update public.profiles set banned_at = now() where id = '5b000000-0000-0000-0000-000000000004';
insert into test.rank select 'eins', public.rank_compute();

select test.ok(test.rv(j, 'msgs', '5b000000-0000-0000-0000-000000000001', 1) = 3, 'Nachrichten heute: ada 3') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'msgs', '5b000000-0000-0000-0000-000000000001', 3) = 5, 'Nachrichten gesamt: ada 5') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'msgs', '5b000000-0000-0000-0000-000000000002', 1) = 1, 'Nachrichten heute: bob 1') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'msgs', '5b000000-0000-0000-0000-000000000004', 3) is null, 'gesperrte Person fehlt') from test.rank where k = 'eins';

select test.ok(test.rv(j, 'call', '5b000000-0000-0000-0000-000000000001', 1) between 535 and 545, 'Anruf: ada 9 Minuten (ohne Klingeln)') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'call', '5b000000-0000-0000-0000-000000000002', 3) between 535 and 545, 'Anruf: bob 9 Minuten') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'call', '5b000000-0000-0000-0000-000000000003', 3) is null, 'nicht angenommener Anruf zählt nicht') from test.rank where k = 'eins';

select test.ok(test.rv(j, 'likes', '5b000000-0000-0000-0000-000000000002', 1) = 2, 'Likes heute: bob 2') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'likes', '5b000000-0000-0000-0000-000000000002', 3) = 3, 'Likes gesamt: bob 3') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'likes', '5b000000-0000-0000-0000-000000000001', 3) is null, 'eigene Likes zählen nicht') from test.rank where k = 'eins';

select test.ok(test.rv(j, 'g_ttt', '5b000000-0000-0000-0000-000000000001', 1) = 3 and test.rv(j, 'g_ttt', '5b000000-0000-0000-0000-000000000001', 4) = 1,
  'Tic Tac Toe heute: ada 3 Punkte, 1 Sieg') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'g_ttt', '5b000000-0000-0000-0000-000000000002', 3) = 0, 'Tic Tac Toe: bob 0 Punkte') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'g_c4', '5b000000-0000-0000-0000-000000000001', 1) = 0 and test.rv(j, 'g_c4', '5b000000-0000-0000-0000-000000000001', 3) = 1,
  'Vier gewinnt: Remis zählt nur gesamt') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'games', '5b000000-0000-0000-0000-000000000001', 3) = 4 and test.rv(j, 'games', '5b000000-0000-0000-0000-000000000002', 3) = 4,
  'Alle Spiele gesamt: ada 4, bob 4') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'games', '5b000000-0000-0000-0000-000000000003', 3) is null, 'wartendes Spiel zählt nicht') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'elo', '5b000000-0000-0000-0000-000000000002', 1) > 0 and test.rv(j, 'elo', '5b000000-0000-0000-0000-000000000001', 1) < 0,
  'Schach-Elo heute: bob plus, ada minus') from test.rank where k = 'eins';
select test.ok(test.rv(j, 'elo', '5b000000-0000-0000-0000-000000000002', 3) = (select rating from public.chess_ratings where user_id = '5b000000-0000-0000-0000-000000000002'),
  'Schach-Elo gesamt = Elo-Zahl') from test.rank where k = 'eins';

select test.ok((j -> 'vids' -> 'd' -> 0 ->> 'id') = '5b400000-0000-0000-0000-000000000001' and (j -> 'vids' -> 'd' -> 0 ->> 'n')::int = 2,
  'Video des Tages: Bobs Clip mit 2 Likes') from test.rank where k = 'eins';
select test.ok((j -> 'vids' -> 'a' -> 0 ->> 'n')::int = 3 and (j -> 'vids' -> 'a' -> 0 ->> 'desc') = 'Bobs Clip', 'All-Time-Video: 3 Likes, mit Beschreibung') from test.rank where k = 'eins';
select test.ok(jsonb_array_length(j -> 'vids' -> 'd') = 2, 'Video des Tages: beide gelikten Videos in der Liste') from test.rank where k = 'eins';
select test.ok(not test.hascat(j, 'follow') or to_regclass('public.follows') is not null, 'ohne Folgen-Tabelle keine Follower-Kategorie') from test.rank where k = 'eins';
select test.ok((select string_agg(c ->> 'k', ',') from jsonb_array_elements(j -> 'cats') c) like 'msgs,call,likes,%games,g_ttt,g_c4,g_chess,elo',
  'Reihenfolge der Kategorien') from test.rank where k = 'eins';
select test.ok((j ->> 'w0')::timestamptz <= (j ->> 'd0')::timestamptz and extract(isodow from ((j ->> 'w0')::timestamptz at time zone 'Europe/Berlin')) = 1
  and ((j ->> 'd0')::timestamptz at time zone 'Europe/Berlin')::time = '00:00', 'Tag und Woche (Montag) nach deutscher Zeit') from test.rank where k = 'eins';

-- Follower, sobald es die Tabelle gibt (migration-25 legt sie an; hier nur eine Attrappe, falls sie fehlt)
create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id));
insert into public.follows (follower_id, followee_id, created_at) values
  ('5b000000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000002', test.t('today')),
  ('5b000000-0000-0000-0000-000000000003', '5b000000-0000-0000-0000-000000000002', test.t('old'));
insert into test.rank select 'zwei', public.rank_compute();
select test.ok(test.hascat(j, 'follow'), 'mit Folgen-Tabelle gibt es die Follower-Kategorie') from test.rank where k = 'zwei';
select test.ok(test.rv(j, 'follow', '5b000000-0000-0000-0000-000000000002', 1) = 1 and test.rv(j, 'follow', '5b000000-0000-0000-0000-000000000002', 3) = 2,
  'Follower: bob heute 1, gesamt 2') from test.rank where k = 'zwei';

-- ---------- Rechte ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select public.rank_board()', 'permission denied', 'anon: rank_board nicht aufrufbar');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '5b000000-0000-0000-0000-000000000003', false);
select test.fails('select public.rank_compute()', 'permission denied', 'rank_compute nicht direkt aufrufbar');
select test.fails('select * from public.rank_cache', 'permission denied', 'Merker nicht lesbar');
select test.ok(test.rv(public.rank_board(), 'msgs', '5b000000-0000-0000-0000-000000000001', 3) = 5, 'rank_board liefert die Ranglisten');
-- zweiter Aufruf innerhalb einer Minute kommt aus dem Merker (gleicher Zeitstempel)
reset role;
insert into test.rank select 'b1', data from public.rank_cache where id = 1;
insert into public.messages (room_id, user_id, body) values ('5b100000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-000000000001', 'noch eine');
set role authenticated;
select test.ok((select public.rank_board() ->> 'at') = (select j ->> 'at' from test.rank where k = 'b1'), 'zweiter Aufruf aus dem Merker');
reset role;
update public.rank_cache set at = now() - interval '2 minutes';
set role authenticated;
select test.ok(test.rv(public.rank_board(), 'msgs', '5b000000-0000-0000-0000-000000000001', 3) = 6, 'nach einer Minute neu gerechnet');
reset role;

-- aufräumen (Follower-Attrappe bleibt, falls sie von hier stammt, schadet aber nicht)
delete from public.follows where followee_id = '5b000000-0000-0000-0000-000000000002';
select 'migration-26 Prüfungen fertig' as ergebnis;
