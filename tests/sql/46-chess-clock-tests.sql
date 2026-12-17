-- Prüfungen für migration-15.sql (Schachuhr und Elo). Läuft nach 45-chess-tests.sql (nutzt test.ok / test.fails / test.cids / test.chess).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
-- frühere Tests legen Nachrichten mit festen ids an (z. B. 101): Zähler dahinter setzen
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

-- ---------- Testdaten (als postgres): pia, tom, ute ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('ae100000-0000-0000-0000-000000000001', 'pia@test', '{"username":"piaa"}'),
  ('ae200000-0000-0000-0000-000000000002', 'tom@test', '{"username":"tomm"}'),
  ('ae300000-0000-0000-0000-000000000003', 'ute@test', '{"username":"utee"}');
insert into public.rooms (id, kind, name) values
  ('af100000-0000-0000-0000-000000000001', 'dm', null),
  ('af200000-0000-0000-0000-000000000002', 'group', 'Blitzrunde');
insert into public.room_members (room_id, user_id) values
  ('af100000-0000-0000-0000-000000000001', 'ae100000-0000-0000-0000-000000000001'),
  ('af100000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000002'),
  ('af200000-0000-0000-0000-000000000002', 'ae100000-0000-0000-0000-000000000001'),
  ('af200000-0000-0000-0000-000000000002', 'ae200000-0000-0000-0000-000000000002'),
  ('af200000-0000-0000-0000-000000000002', 'ae300000-0000-0000-0000-000000000003');

-- neue Partie pia (Weiß) gegen tom im Privatchat, mit Zeitlimit (oder ohne: base = null)
create function test.blitz(base int, inc int default 0) returns uuid language plpgsql as $$
declare g uuid;
begin
  perform set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('af100000-0000-0000-0000-000000000001', base, inc);
  reset role;
  -- seit migration-40 erst eine Einladung: tom nimmt an
  perform set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  perform public.game_join(g);
  reset role;
  return g;
end $$;
-- Uhr der Person am Zug um sek Sekunden zurückdrehen (als ob sie so lange nachgedacht hätte)
create function test.wait(g uuid, sek numeric) returns void language sql as $$
  update public.games set turn_started = turn_started - make_interval(secs => sek) where id = g;
$$;
create function test.cid(key text) returns uuid language sql as $$ select id from test.cids where k = key; $$;
create function test.elo(u uuid) returns int language sql as $$ select rating from public.chess_ratings where user_id = u; $$;
grant execute on all functions in schema test to authenticated;

-- ---------- Zeitlimit beim Start ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.chess_create('af100000-0000-0000-0000-000000000001', 30, 0)$q$, 'Ungültiges Zeitlimit', 'Zeitlimit unter 1 Minute');
select test.fails($q$select public.chess_create('af100000-0000-0000-0000-000000000001', 300, 99)$q$, 'Ungültiges Zeitlimit', 'Zuschlag über 60 Sekunden');
select test.fails($q$select public.chess_create('af100000-0000-0000-0000-000000000001', 7200, 0)$q$, 'Ungültiges Zeitlimit', 'Zeitlimit über 60 Minuten');
select test.fails($q$select public.chess_create('ad200000-0000-0000-0000-000000000002', 300, 0)$q$, 'nicht gefunden', 'Zeitlimit-Partie nur in eigenen Chats');
reset role;

insert into test.cids values ('t1', test.blitz(300, 2));
select test.ok((select kind = 'chess' and status = 'active' and tc_base = 300 and tc_inc = 2 and clock_x = 300000 and clock_o = 300000
  and turn_started is null and player_x = 'ae100000-0000-0000-0000-000000000001'
  from public.games where id = test.cid('t1')), 'Blitz 5 + 2: beide 5:00, Uhr läuft noch nicht');
select test.ok((select body = '🎮 Schach' from public.messages where game_id = test.cid('t1')), 'Zeitlimit-Partie: Karte im Chat');

-- erster Zug von Weiß ist frei (auch nach langem Warten), danach läuft die Uhr von Schwarz
update public.games set created_at = now() - interval '1 hour' where id = test.cid('t1');
do $$ declare r public.games; begin
  r := test.chess(test.cid('t1'), 'ae100000-0000-0000-0000-000000000001', 'e2e4');
  perform test.ok(r.clock_x = 302000 and r.clock_o = 300000 and r.turn_started is not null, 'erster Zug kostet nichts, +2 s Zuschlag');
end $$;
select test.wait(test.cid('t1'), 10);
do $$ declare r public.games; begin
  r := test.chess(test.cid('t1'), 'ae200000-0000-0000-0000-000000000002', 'e7e5');
  perform test.ok(r.clock_o between 291500 and 292000 and r.clock_x = 302000, 'Schwarz: 10 s abgezogen, 2 s dazu (' || r.clock_o || ')');
end $$;
-- Schummeln geht nicht: die Uhr ist nur über die Funktionen änderbar
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
select test.fails($q$update public.games set clock_x = 999999 where id = test.cid('t1')$q$, 'permission denied', 'Uhr nicht direkt änderbar');
select test.fails($q$select public.chess_flag(test.cid('t1'))$q$, 'noch nicht abgelaufen', 'zu früh gemeldet');
select test.fails($q$select public.chess_timeout(test.cid('t1'))$q$, 'permission denied', 'chess_timeout nicht direkt aufrufbar');
select test.fails($q$select public.chess_sweep()$q$, 'permission denied', 'chess_sweep nicht direkt aufrufbar');
select test.fails($q$select public.chess_elo('ae100000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000002', 1)$q$, 'permission denied', 'chess_elo nicht direkt aufrufbar');
select test.fails($q$insert into public.chess_ratings (user_id, rating) values ('ae100000-0000-0000-0000-000000000001', 3000)$q$, 'permission denied', 'Elo nicht direkt schreibbar');
select test.fails($q$update public.chess_ratings set rating = 3000$q$, 'permission denied', 'Elo nicht direkt änderbar');
reset role;
set role anon;
select test.fails($q$select public.chess_flag('00000000-0000-0000-0000-000000000000')$q$, 'permission denied', 'anon: chess_flag');
select test.fails($q$select public.chess_create('00000000-0000-0000-0000-000000000000', 300, 0)$q$, 'permission denied', 'anon: chess_create');
select test.fails($q$select public.chess_leaderboard()$q$, 'permission denied', 'anon: chess_leaderboard');
select test.fails($q$select * from public.chess_ratings$q$, 'permission denied', 'anon: chess_ratings');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae300000-0000-0000-0000-000000000003', false);
select test.fails($q$select public.chess_flag(test.cid('t1'))$q$, 'nicht gefunden', 'Fremde können nicht melden');
reset role;

-- ---------- Zeit abgelaufen: melden (Weiß ist dran und hat 302 s) ----------
select test.wait(test.cid('t1'), 301);
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.chess_flag(test.cid('t1'))$q$, 'noch nicht abgelaufen', 'eine Sekunde vorher: noch nicht');
reset role;
select test.wait(test.cid('t1'), 2);
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
select test.ok((select status = 'won' and reason = 'timeout' and winner = 'ae200000-0000-0000-0000-000000000002' and clock_x = 0 and finished_at is not null
  from public.chess_flag(test.cid('t1'))), 'Zeit abgelaufen gemeldet: Schwarz gewinnt');
select test.ok((select status = 'won' from public.chess_flag(test.cid('t1'))), 'nochmal melden: keine Änderung, kein Fehler');
select test.ok((select count(*) = 2 from public.chess_ratings where user_id in ('ae100000-0000-0000-0000-000000000001', 'ae200000-0000-0000-0000-000000000002')),
  'Elo für beide sichtbar');
reset role;
select test.ok(test.elo('ae100000-0000-0000-0000-000000000001') = 1180 and test.elo('ae200000-0000-0000-0000-000000000002') = 1220,
  'Elo: 1200 gegen 1200, Neulinge K = 40 → ±20');
select test.ok((select elo_x = 1200 and elo_o = 1200 and elo_dx = -20 and elo_do = 20 from public.games where id = test.cid('t1')), 'Elo-Änderung in der Partie gespeichert');
select test.ok((select games = 1 and losses = 1 and wins = 0 and peak = 1200 from public.chess_ratings where user_id = 'ae100000-0000-0000-0000-000000000001')
  and (select games = 1 and wins = 1 and peak = 1220 from public.chess_ratings where user_id = 'ae200000-0000-0000-0000-000000000002'), 'Elo: Partien, Siege, Höchstwert');

-- ---------- Zeit abgelaufen: beim nächsten Zugversuch ----------
insert into test.cids values ('t2', test.blitz(180));
do $$ declare r public.games; begin
  r := test.chess_seq(test.cid('t2'), 'd2d4 d7d5 c2c4');   -- beide haben gezogen (sonst Abbruch, migration-40)
  perform test.wait(test.cid('t2'), 200);
  r := test.chess(test.cid('t2'), 'ae200000-0000-0000-0000-000000000002', 'e7e6');
  perform test.ok(r.status = 'won' and r.reason = 'timeout' and r.winner = 'ae100000-0000-0000-0000-000000000001' and r.history = '{d2d4,d7d5,c2c4}' and r.clock_o = 0,
    'zu spät gezogen: Zug zählt nicht, Weiß gewinnt auf Zeit');
end $$;
select test.ok(test.elo('ae100000-0000-0000-0000-000000000001') = 1202 and test.elo('ae200000-0000-0000-0000-000000000002') = 1198,
  'Elo: Außenseiter (1180) schlägt 1220 → je 22 Punkte');

-- ---------- Zeit abgelaufen geht vor Aufgeben und Remis ----------
insert into test.cids values ('t3', test.blitz(60));
do $$ declare r public.games; begin
  r := test.chess_seq(test.cid('t3'), 'e2e4 e7e5 g1f3');
  perform test.wait(test.cid('t3'), 61);
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
select test.ok((select status = 'won' and reason = 'timeout' and not resigned and winner = 'ae100000-0000-0000-0000-000000000001'
  from public.game_resign(test.cid('t3'))), 'Aufgeben nach Zeitablauf des Gegners: Sieg auf Zeit statt Aufgabe');
reset role;
insert into test.cids values ('t4', test.blitz(60));
do $$ declare r public.games; begin
  r := test.chess_seq(test.cid('t4'), 'e2e4 e7e5 g1f3');
  perform test.wait(test.cid('t4'), 70);
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
select test.ok((select status = 'won' and reason = 'timeout' and winner = 'ae100000-0000-0000-0000-000000000001'
  from public.chess_draw(test.cid('t4'), 'offer')), 'Remis-Angebot nach eigenem Zeitablauf: verloren');
reset role;

-- ---------- Zeit abgelaufen, aber Gegner kann nicht mehr matt setzen → Remis ----------
insert into test.cids values ('t5', test.blitz(60));
-- Weiß: nur König + Springer, Schwarz: König + Turm, Schwarz ist dran und hat keine Zeit mehr
update public.games set moves = 10, turn = 2, castling = '-', turn_started = now() - interval '2 minutes', board =
  array[12,0,0,0,0,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,2,0,0,6,0,0,0]::smallint[]
  where id = test.cid('t5');
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
select test.ok((select status = 'draw' and reason = 'timeout' and winner is null and clock_o = 0 from public.chess_flag(test.cid('t5'))),
  'Zeit abgelaufen, Gegner hat nur König + Springer: Remis');
reset role;
select test.ok(public.chess_cannot_mate(array[12,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 1,0,0,0,0,0,0,0, 0,0,0,0,6,0,0,0]::smallint[], 1) = false
  and public.chess_cannot_mate(public.chess_start(), 2) = false
  and public.chess_cannot_mate(array[12,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,6,0,0,0]::smallint[], 1),
  'Mattmaterial: Bauer reicht, nur König nicht');

-- ---------- Beim Laden der Bestenliste werden abgelaufene Partien beendet ----------
insert into test.cids values ('t6', test.blitz(60));
do $$ declare r public.games; begin
  r := test.chess_seq(test.cid('t6'), 'g1f3 g8f6 b1c3');
  perform test.wait(test.cid('t6'), 90);
end $$;
insert into test.cids values ('t7', test.blitz(600));   -- läuft weiter
do $$ declare r public.games; begin
  r := test.chess_seq(test.cid('t7'), 'g1f3 g8f6 b1c3');
  perform test.wait(test.cid('t7'), 90);
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae300000-0000-0000-0000-000000000003', false);
select count(*) from public.chess_leaderboard();
reset role;
select test.ok((select status = 'won' and reason = 'timeout' from public.games where id = test.cid('t6'))
  and (select status = 'active' from public.games where id = test.cid('t7')), 'Bestenliste beendet nur abgelaufene Partien (auch für Unbeteiligte)');

-- ---------- Ohne Zeitlimit: alles wie bisher ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
insert into test.cids values ('t8', public.game_create('af100000-0000-0000-0000-000000000001', 'chess'));
insert into test.cids values ('t9', public.chess_create('af100000-0000-0000-0000-000000000001', null, 0));
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
select public.game_join(test.cid('t8'));   -- seit migration-40: erst annehmen
reset role;
select test.ok((select tc_base is null and clock_x is null and turn_started is null from public.games where id = test.cid('t8'))
  and (select tc_base is null and tc_inc = 0 from public.games where id = test.cid('t9')), 'ohne Zeitlimit: keine Uhr');
do $$ declare r public.games; begin
  r := test.chess(test.cid('t8'), 'ae100000-0000-0000-0000-000000000001', 'e2e4');
  update public.games set updated_at = now() - interval '30 days' where id = test.cid('t8');
  r := test.chess(test.cid('t8'), 'ae200000-0000-0000-0000-000000000002', 'e7e5');
  perform test.ok(r.status = 'active' and r.clock_x is null and r.turn_started is null, 'ohne Zeitlimit: Züge ohne Uhr');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.chess_flag(test.cid('t8'))$q$, 'kein Zeitlimit', 'ohne Zeitlimit: nichts zu melden');
select test.fails($q$select public.game_new('af100000-0000-0000-0000-000000000001', 'ttt', 300, 0)$q$, 'permission denied', 'game_new nicht direkt aufrufbar');
reset role;

-- ---------- Revanche behält das Zeitlimit ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', false);
insert into test.cids values ('r1', public.game_rematch(test.cid('t1')));
select set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', false);
select public.game_join(test.cid('r1'));   -- seit migration-40: Revanche ist eine Einladung
reset role;
select test.ok((select tc_base = 300 and tc_inc = 2 and clock_x = 300000 and clock_o = 300000 and turn_started is null and status = 'active'
  and player_x = 'ae200000-0000-0000-0000-000000000002' from public.games where id = test.cid('r1')), 'Revanche: gleiches Zeitlimit, Farben getauscht');

-- ---------- Elo: Remis, Aufgeben, Matt; nicht gewertet: zurückgezogen, andere Spiele ----------
do $$ declare a int := test.elo('ae100000-0000-0000-0000-000000000001'); b int := test.elo('ae200000-0000-0000-0000-000000000002'); r public.games; begin
  -- Remis vereinbart (Partie t7, pia hat Weiß)
  perform set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  r := public.chess_draw(test.cid('t7'), 'offer');
  reset role;
  perform set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  r := public.chess_draw(test.cid('t7'), 'accept');
  reset role;
  perform test.ok(r.status = 'draw' and r.elo_dx is not null and r.elo_dx + r.elo_do = 0
    and test.elo('ae100000-0000-0000-0000-000000000001') = a + r.elo_dx, 'Elo: Remis gewertet (' || r.elo_dx || ')');
end $$;
-- Matt in t8 (ohne Zeitlimit): pia setzt tom matt
do $$ declare a int := test.elo('ae100000-0000-0000-0000-000000000001'); r public.games; begin
  r := test.chess_seq(test.cid('t8'), 'f1c4 b8c6 d1h5 g8f6 h5f7');
  perform test.ok(r.status = 'won' and r.reason = 'checkmate' and r.elo_dx > 0 and test.elo('ae100000-0000-0000-0000-000000000001') = a + r.elo_dx,
    'Elo: Matt ohne Zeitlimit wird auch gewertet (+' || r.elo_dx || ')');
end $$;
-- Aufgeben in der Revanche
do $$ declare b int := test.elo('ae200000-0000-0000-0000-000000000002'); r public.games; begin
  perform set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  reset role;
  perform test.chess_seq(test.cid('r1'), 'e2e4 e7e5');
  perform set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  r := public.game_resign(test.cid('r1'));
  reset role;
  perform test.ok(r.resigned and r.elo_dx < 0 and test.elo('ae200000-0000-0000-0000-000000000002') = b + r.elo_dx, 'Elo: Aufgeben zählt als Niederlage');
end $$;
-- Gruppe: zurückgezogenes Schach und Tic Tac Toe ändern nichts
do $$ declare n int := (select sum(games) from public.chess_ratings); g uuid; r public.games; begin
  perform set_config('request.jwt.claim.sub', 'ae300000-0000-0000-0000-000000000003', true);
  set local role authenticated;
  g := public.chess_create('af200000-0000-0000-0000-000000000002', 300, 0);
  r := public.game_resign(g);
  perform test.ok(r.status = 'cancelled' and r.elo_dx is null, 'zurückgezogen: keine Wertung');
  g := public.game_create('af200000-0000-0000-0000-000000000002', 'ttt');
  reset role;
  perform set_config('request.jwt.claim.sub', 'ae100000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  r := public.game_join(g);
  r := public.game_resign(g);
  reset role;
  perform test.ok(r.status = 'cancelled' and r.reason = 'aborted' and r.elo_dx is null and (select sum(games) from public.chess_ratings) = n, 'Tic Tac Toe: keine Elo');
end $$;
-- Gruppe mit Zeitlimit: Uhr startet erst mit dem ersten Zug, auch nach „Mitspielen“
do $$ declare g uuid; r public.games; begin
  perform set_config('request.jwt.claim.sub', 'ae300000-0000-0000-0000-000000000003', true);
  set local role authenticated;
  g := public.chess_create('af200000-0000-0000-0000-000000000002', 180, 0);
  reset role;
  perform set_config('request.jwt.claim.sub', 'ae200000-0000-0000-0000-000000000002', true);
  set local role authenticated;
  r := public.game_join(g);
  reset role;
  perform test.ok(r.status = 'active' and r.tc_base = 180 and r.turn_started is null, 'Gruppe: Mitspielen startet die Uhr noch nicht');
  insert into test.cids values ('g9', g);
end $$;

-- K-Faktor und Untergrenze
select test.ok(public.chess_k(0) = 40 and public.chess_k(9) = 40 and public.chess_k(10) = 32 and public.chess_k(500) = 32, 'K-Faktor: 40 für Neulinge, dann 32');
do $$ declare r int[]; tom public.chess_ratings; begin
  select * into tom from public.chess_ratings where user_id = 'ae200000-0000-0000-0000-000000000002';
  insert into public.chess_ratings (user_id, rating, games) values ('ae300000-0000-0000-0000-000000000003', 110, 50);
  update public.chess_ratings set rating = 110, games = 50 where user_id = 'ae200000-0000-0000-0000-000000000002';
  r := public.chess_elo('ae300000-0000-0000-0000-000000000003', 'ae200000-0000-0000-0000-000000000002', 0);
  perform test.ok(test.elo('ae300000-0000-0000-0000-000000000003') = 100 and r[3] = -10 and r[4] = 16, 'Elo fällt nie unter 100');
  -- wieder zurück (für die Prüfungen unten)
  delete from public.chess_ratings where user_id = 'ae300000-0000-0000-0000-000000000003';
  update public.chess_ratings set rating = tom.rating, games = tom.games, wins = tom.wins, draws = tom.draws, losses = tom.losses, peak = tom.peak
   where user_id = 'ae200000-0000-0000-0000-000000000002';
end $$;

-- ---------- Elo-Rangliste ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ae300000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 2 and bool_and(games > 0) from public.chess_leaderboard('af200000-0000-0000-0000-000000000002')),
  'Rangliste im Gruppenchat: nur Mitglieder mit Partien');
select test.ok((select count(*) >= 5 from public.chess_leaderboard()), 'Rangliste überall (auch kai, lena, mia aus den Schach-Tests)');
select test.ok((select array_agg(rating order by ord) = (select array_agg(rating order by rating desc) from public.chess_ratings where games > 0)
  from (select rating, row_number() over () as ord from public.chess_leaderboard()) x), 'Rangliste nach Elo sortiert');
select test.ok((select rating from public.chess_ratings where user_id = 'ae100000-0000-0000-0000-000000000001') is not null, 'Elo für alle lesbar');
select test.fails($q$select * from public.chess_leaderboard('af100000-0000-0000-0000-000000000001')$q$, 'nicht gefunden', 'Rangliste fremder Chats nicht abrufbar');
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- ---------- Nachrechnen alter Partien (Migration mehrfach ausführen) ----------
create temp table elo_before as select user_id, rating, games, wins, draws, losses from public.chess_ratings;
\ir ../../migration-15.sql
select test.ok((select count(*) from public.chess_ratings c join elo_before b using (user_id)
  where (c.rating, c.games, c.wins, c.draws, c.losses) = (b.rating, b.games, b.wins, b.draws, b.losses)) = (select count(*) from elo_before)
  and (select count(*) from public.chess_ratings) = (select count(*) from elo_before), 'Migration nochmal: Elo bleibt gleich');
-- so tun, als wären alle Partien vor migration-15 gespielt worden
truncate public.chess_ratings;
update public.games set elo_x = null, elo_o = null, elo_dx = null, elo_do = null where kind = 'chess';
\ir ../../migration-15.sql
select test.ok(not exists (select 1 from public.games where kind = 'chess' and status in ('won', 'draw') and player_x is not null and player_o is not null
  and player_x <> player_o and (status = 'draw' or winner is not null) and elo_dx is null), 'Nachrechnen: alle fertigen Partien gewertet');
select test.ok((select sum(games) from public.chess_ratings) = 2 * (select count(*) from public.games where kind = 'chess' and elo_dx is not null)
  and (select sum(games) from public.chess_ratings) = (select sum(games) from elo_before), 'Nachrechnen: gleiche Zahl an Partien wie vorher');
select test.ok((select bool_and(rating >= 100 and peak >= rating and wins + draws + losses = games) from public.chess_ratings), 'Nachrechnen: Zahlen stimmig');
select test.ok((select status = 'active' and turn_started is null from public.games where id = test.cid('g9')), 'laufende Partien bleiben unverändert');
-- migration-15 überschreibt game_insert/game_join/game_resign/chess_score: migration-40 danach wieder einspielen (steht so in migration-40)
\ir ../../migration-40.sql
