-- Prüfungen für migration-40.sql (faire Spiele: Schach erst nach Annahme, Abbruch statt Wertung).
-- Läuft nach den anderen Spiel-Tests (nutzt test.ok / test.fails aus 10-admin-tests.sql und test.chess / test.chess_seq aus 45-chess-tests.sql).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

-- ---------- Testdaten: ole, pit, rex ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('74a00000-0000-0000-0000-000000000001', 'ole@test', '{"username":"olee"}'),
  ('74a00000-0000-0000-0000-000000000002', 'pit@test', '{"username":"pitt"}'),
  ('74a00000-0000-0000-0000-000000000003', 'rex@test', '{"username":"rexx"}');
insert into public.rooms (id, kind, name) values
  ('74b00000-0000-0000-0000-000000000001', 'dm', null),
  ('74b00000-0000-0000-0000-000000000002', 'group', 'Fairplay');
insert into public.room_members (room_id, user_id) values
  ('74b00000-0000-0000-0000-000000000001', '74a00000-0000-0000-0000-000000000001'),
  ('74b00000-0000-0000-0000-000000000001', '74a00000-0000-0000-0000-000000000002'),
  ('74b00000-0000-0000-0000-000000000002', '74a00000-0000-0000-0000-000000000001'),
  ('74b00000-0000-0000-0000-000000000002', '74a00000-0000-0000-0000-000000000002'),
  ('74b00000-0000-0000-0000-000000000002', '74a00000-0000-0000-0000-000000000003');

create table test.fg (k text primary key, id uuid);
grant select, insert on test.fg to authenticated;
create function test.fg(key text) returns uuid language sql as $$ select id from test.fg where k = key; $$;
-- als Person u eine Funktion ausführen: test.as74(u, 'select …')
create function test.as74(u uuid, q text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  set local role authenticated;
  execute q;
  reset role;
end $$;
create function test.rating74(u uuid) returns int language sql as $$ select coalesce((select rating from public.chess_ratings where user_id = u), 0); $$;
create function test.games74(u uuid) returns int language sql as $$ select coalesce((select games from public.chess_ratings where user_id = u), 0); $$;
grant execute on all functions in schema test to authenticated;

-- ---------- Einladung im Privatchat ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
insert into test.fg values ('e1', public.chess_create('74b00000-0000-0000-0000-000000000001', 60, 0));
reset role;
select test.ok((select status = 'waiting' and player_x = '74a00000-0000-0000-0000-000000000001' and player_o = '74a00000-0000-0000-0000-000000000002'
  and turn_started is null from public.games where id = test.fg('e1')), 'Privatchat: Schach ist zuerst eine Einladung an die andere Person');
select test.ok((select body = '🎮 Schach' from public.messages where game_id = test.fg('e1')), 'Einladung steht als Karte im Chat');
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.chess_move(test.fg('e1'), 52, 36, null)$q$, 'keinen Gegner', 'vor der Annahme kein Zug');
select test.ok((select status = 'waiting' from public.chess_flag(test.fg('e1'))), 'vor der Annahme: Zeit melden ändert nichts');
select test.fails($q$select public.game_join(test.fg('e1'))$q$, 'gegen dich selbst', 'nicht selbst annehmen');
reset role;
-- auch nach langer Zeit passiert nichts: keine Uhr, kein Sieg
update public.games set created_at = now() - interval '3 days', updated_at = now() - interval '3 days' where id = test.fg('e1');
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000003', false);
select count(*) from public.chess_leaderboard();
reset role;
select test.ok((select status = 'waiting' and winner is null from public.games where id = test.fg('e1')), 'Einladung läuft nie auf Zeit ab');

-- ablehnen
select test.as74('74a00000-0000-0000-0000-000000000002', $q$select public.game_resign(test.fg('e1'))$q$);
select test.ok((select status = 'cancelled' and reason = 'declined' and winner is null and elo_dx is null from public.games where id = test.fg('e1')),
  'abgelehnt: keine Wertung');
select test.ok(test.games74('74a00000-0000-0000-0000-000000000001') = 0, 'abgelehnt: keine Elo-Partie');

-- ---------- Gruppe: Revanche ist eine Einladung nur an den Gegner ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
insert into test.fg values ('g1', public.game_create('74b00000-0000-0000-0000-000000000002', 'chess'));
reset role;
select test.ok((select status = 'waiting' and player_o is null from public.games where id = test.fg('g1')), 'Gruppe: offene Einladung');
select test.as74('74a00000-0000-0000-0000-000000000002', $q$select public.game_join(test.fg('g1'))$q$);
select test.chess_seq(test.fg('g1'), 'f2f3 e7e5 g2g4 d8h4');
select test.ok((select status = 'won' and reason = 'checkmate' and winner = '74a00000-0000-0000-0000-000000000002' and elo_dx < 0
  from public.games where id = test.fg('g1')), 'normale Partie: Matt wird gewertet');
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
insert into test.fg values ('g2', public.game_rematch(test.fg('g1')));
reset role;
select test.ok((select status = 'waiting' and player_x = '74a00000-0000-0000-0000-000000000002' and player_o = '74a00000-0000-0000-0000-000000000001'
  from public.games where id = test.fg('g2')), 'Revanche: Einladung an den Gegner, Farben getauscht');
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000003', false);
select test.fails($q$select public.game_join(test.fg('g2'))$q$, 'jemand anderen', 'Dritte können eine Revanche nicht annehmen');
select test.fails($q$select public.game_resign(test.fg('g2'))$q$, 'geht bei diesem Spiel nicht', 'Dritte können sie nicht ablehnen');
reset role;
select test.as74('74a00000-0000-0000-0000-000000000001', $q$select public.game_join(test.fg('g2'))$q$);
select test.ok((select status = 'active' and turn_started is null from public.games where id = test.fg('g2')), 'Revanche angenommen: läuft');

-- ---------- Elo farmen geht nicht mehr ----------
do $$ declare a int := test.rating74('74a00000-0000-0000-0000-000000000001'); b int := test.rating74('74a00000-0000-0000-0000-000000000002');
              na int := test.games74('74a00000-0000-0000-0000-000000000001'); g uuid; r public.games; begin
  -- 1) angenommen, Weiß zieht, Schwarz zieht nie: Zeit läuft ab → Abbruch
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('74b00000-0000-0000-0000-000000000001', 60, 0);
  reset role;
  insert into test.fg values ('f1', g);
  perform test.as74('74a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', g));
  r := test.chess(g, '74a00000-0000-0000-0000-000000000001', 'e2e4');
  update public.games set turn_started = turn_started - interval '2 minutes' where id = g;
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  r := public.chess_flag(g);
  reset role;
  perform test.ok(r.status = 'cancelled' and r.reason = 'aborted' and r.winner is null and r.elo_dx is null,
    'Gegner zieht nie und die Zeit läuft ab: abgebrochen, kein Sieg');
  -- 2) Aufgeben vor dem ersten Zug von Schwarz → Abbruch
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('74b00000-0000-0000-0000-000000000001', null, 0);
  reset role;
  perform test.as74('74a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', g));
  r := test.chess(g, '74a00000-0000-0000-0000-000000000001', 'd2d4');
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  r := public.game_resign(g);
  reset role;
  perform test.ok(r.status = 'cancelled' and r.reason = 'aborted' and not r.resigned and r.elo_dx is null, 'Aufgeben vor dem ersten eigenen Zug: abgebrochen');
  -- 3) Remis vor dem ersten Zug → Abbruch
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('74b00000-0000-0000-0000-000000000001', null, 0);
  reset role;
  perform test.as74('74a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', g));
  perform test.as74('74a00000-0000-0000-0000-000000000001', format('select public.chess_draw(%L, %L)', g, 'offer'));
  perform test.as74('74a00000-0000-0000-0000-000000000002', format('select public.chess_draw(%L, %L)', g, 'accept'));
  perform test.ok((select status = 'cancelled' and reason = 'aborted' and elo_dx is null from public.games where id = g), 'Remis ohne Zug: abgebrochen');

  perform test.ok(test.rating74('74a00000-0000-0000-0000-000000000001') = a and test.rating74('74a00000-0000-0000-0000-000000000002') = b
    and test.games74('74a00000-0000-0000-0000-000000000001') = na, 'abgebrochene Partien ändern keine Elo');
end $$;

-- 4) beide haben gezogen, dann läuft die Zeit ab: das ist eine echte Partie und zählt
do $$ declare a int := test.rating74('74a00000-0000-0000-0000-000000000001'); g uuid; r public.games; begin
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('74b00000-0000-0000-0000-000000000001', 60, 0);
  reset role;
  perform test.as74('74a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', g));
  r := test.chess_seq(g, 'e2e4 e7e5 g1f3');
  update public.games set turn_started = turn_started - interval '2 minutes' where id = g;
  perform set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  r := public.chess_flag(g);
  reset role;
  perform test.ok(r.status = 'won' and r.reason = 'timeout' and r.winner = '74a00000-0000-0000-0000-000000000001' and r.elo_dx > 0
    and test.rating74('74a00000-0000-0000-0000-000000000001') = a + r.elo_dx, 'nach je einem Zug: Zeitablauf zählt normal');
end $$;

-- ---------- Bestenlisten und Rangliste zählen abgebrochene Spiele nicht ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
select test.ok((select played = 1 and wins = 1 and losses = 0 from public.game_leaderboard('74b00000-0000-0000-0000-000000000001')
  where user_id = '74a00000-0000-0000-0000-000000000001' and kind = 'chess'), 'Privatchat-Bestenliste: nur die eine echte Partie');
reset role;
delete from public.rank_cache;
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
do $$ declare j jsonb := public.rank_board(); v numeric; begin
  select (r ->> 3)::numeric into v from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'g_chess')) r
   where r ->> 0 = '74a00000-0000-0000-0000-000000000001';
  -- ole: Niederlage durch Matt (0) + Sieg auf Zeit (3); die drei abgebrochenen zählen nicht
  perform test.ok(v = 3, 'Rangliste Schach: ole 3 Punkte (' || coalesce(v::text, 'null') || ')');
end $$;
reset role;

-- ---------- Andere Spiele: Privatchat startet weiter sofort, Aufgeben ohne Zug ist ein Abbruch ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
insert into test.fg values ('t1', public.game_create('74b00000-0000-0000-0000-000000000001', 'ttt'));
select test.ok((select status = 'active' from public.games where id = test.fg('t1')), 'Tic Tac Toe im Privatchat startet sofort');
select public.game_move(test.fg('t1'), 4);
select public.game_resign(test.fg('t1'));
select test.ok((select status = 'cancelled' and reason = 'aborted' and winner is null from public.games where id = test.fg('t1')),
  'Tic Tac Toe: Aufgeben, bevor der Gegner gezogen hat = Abbruch');
reset role;

-- ---------- Alte, schon gewertete Farm-Partien werden einmal bereinigt ----------
-- Partie wie vor migration-40: ole zieht einmal, pit „verliert auf Zeit“, Elo wurde vergeben
do $$ declare a int := test.rating74('74a00000-0000-0000-0000-000000000001'); n int := test.games74('74a00000-0000-0000-0000-000000000001'); begin
  insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, reason, winner, moves, finished_at,
                            elo_x, elo_o, elo_dx, elo_do)
  values ('74c00000-0000-0000-0000-000000000001', '74b00000-0000-0000-0000-000000000001', 'chess', '74a00000-0000-0000-0000-000000000001',
          '74a00000-0000-0000-0000-000000000001', '74a00000-0000-0000-0000-000000000002', public.chess_start(), 'won', 'timeout',
          '74a00000-0000-0000-0000-000000000001', 1, now(), a, 1200, 20, -20);
  update public.chess_ratings set rating = rating + 20, games = games + 1, wins = wins + 1 where user_id = '74a00000-0000-0000-0000-000000000001';
  update public.chess_ratings set rating = rating - 20, games = games + 1, losses = losses + 1 where user_id = '74a00000-0000-0000-0000-000000000002';
  perform test.ok(test.games74('74a00000-0000-0000-0000-000000000001') = n + 1, 'vorher: Farm-Partie gewertet');
end $$;
create temp table fg_before as select sum(games) as g from public.chess_ratings;
\ir ../../migration-40.sql
select test.ok((select status = 'cancelled' and reason = 'aborted' and winner is null and elo_dx is null
  from public.games where id = '74c00000-0000-0000-0000-000000000001'), 'Bereinigung: alte Farm-Partie abgebrochen');
select test.ok((select sum(games) from public.chess_ratings) = (select g from fg_before) - 2, 'Bereinigung: Elo ohne diese Partie neu gerechnet');
select test.ok((select sum(games) from public.chess_ratings) = 2 * (select count(*) from public.games where kind = 'chess' and elo_dx is not null),
  'Bereinigung: jede gewertete Partie genau einmal');
select test.ok((select bool_and(rating >= 100 and peak >= rating and wins + draws + losses = games) from public.chess_ratings), 'Bereinigung: Zahlen stimmig');
create temp table fg_after as select user_id, rating, games from public.chess_ratings;
\ir ../../migration-40.sql
select test.ok((select count(*) from public.chess_ratings c join fg_after a using (user_id) where (c.rating, c.games) = (a.rating, a.games))
  = (select count(*) from fg_after), 'Migration nochmal: Elo bleibt gleich');

-- ---------- Rechte ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '74a00000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.game_min_moves('chess')$q$, 'permission denied', 'game_min_moves nicht direkt aufrufbar');
select test.fails($q$select public.games_abort_before()$q$, 'permission denied', 'Auslöser nicht direkt aufrufbar');
reset role;
select set_config('request.jwt.claim.sub', '', false);
