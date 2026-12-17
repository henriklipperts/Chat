-- Prüfungen für migration-13.sql (Spiele). Läuft nach 10-admin-tests.sql (nutzt dessen Hilfen im Schema test).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('aa100000-0000-0000-0000-000000000001', 'gina@test', '{"username":"gina"}'),
  ('aa200000-0000-0000-0000-000000000002', 'hans@test', '{"username":"hans"}'),
  ('aa300000-0000-0000-0000-000000000003', 'ida@test',  '{"username":"idaa"}'),
  ('aa400000-0000-0000-0000-000000000004', 'jo@test',   '{"username":"jojo"}');
-- Privatchat gina/hans, Gruppe gina/hans/ida (jo ist nirgends Mitglied außer Allgemein)
insert into public.rooms (id, kind, name) values
  ('ab100000-0000-0000-0000-000000000001', 'dm', null),
  ('ab200000-0000-0000-0000-000000000002', 'group', 'Spielegruppe');
insert into public.room_members (room_id, user_id) values
  ('ab100000-0000-0000-0000-000000000001', 'aa100000-0000-0000-0000-000000000001'),
  ('ab100000-0000-0000-0000-000000000001', 'aa200000-0000-0000-0000-000000000002'),
  ('ab200000-0000-0000-0000-000000000002', 'aa100000-0000-0000-0000-000000000001'),
  ('ab200000-0000-0000-0000-000000000002', 'aa200000-0000-0000-0000-000000000002'),
  ('ab200000-0000-0000-0000-000000000002', 'aa300000-0000-0000-0000-000000000003');

create table test.ids (k text primary key, id uuid);
grant select, insert, update on test.ids to authenticated;

-- ---------- anon ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select * from public.games', 'permission denied', 'anon: games nicht lesbar');
select test.fails($q$select public.game_create('ab100000-0000-0000-0000-000000000001', 'ttt')$q$, 'permission denied', 'anon: game_create');
reset role;

-- ---------- gina startet Tic Tac Toe im Privatchat ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
insert into test.ids values ('t1', public.game_create('ab100000-0000-0000-0000-000000000001', 'ttt'));
select test.ok((select status = 'active' and player_x = 'aa100000-0000-0000-0000-000000000001' and player_o = 'aa200000-0000-0000-0000-000000000002'
  and array_length(board, 1) = 9 and turn = 1 from public.games where id = (select id from test.ids where k = 't1')), 'Privatchat: Spiel sofort aktiv, gina beginnt');
select test.ok((select body = '🎮 Tic Tac Toe' and user_id = 'aa100000-0000-0000-0000-000000000001' from public.messages
  where game_id = (select id from test.ids where k = 't1')), 'Karte im Chat angelegt');
select test.ok((select message_id is not null from public.games where id = (select id from test.ids where k = 't1')), 'Spiel kennt seine Nachricht');
select test.fails($q$select public.game_create('ab100000-0000-0000-0000-000000000001', 'schach')$q$, 'Unbekanntes Spiel', 'unbekannte Spielart');

-- Schummelversuche
select test.fails($q$insert into public.games (room_id, kind, board) values ('ab100000-0000-0000-0000-000000000001', 'ttt', '{0,0,0,0,0,0,0,0,0}')$q$, 'permission denied', 'kein direktes Anlegen');
select test.fails($q$update public.games set status = 'won', winner = 'aa100000-0000-0000-0000-000000000001'$q$, 'permission denied', 'kein direktes Ändern (Sieg eintragen)');
select test.fails($q$delete from public.games$q$, 'permission denied', 'kein direktes Löschen');
select test.fails($q$insert into public.messages (room_id, user_id, body, game_id) values ('ab100000-0000-0000-0000-000000000001', 'aa100000-0000-0000-0000-000000000001', 'x', (select id from test.ids where k = 't1'))$q$,
  'Spiel starten', 'keine gefälschte Spiel-Karte');
do $$ begin
  perform set_config('app.game_msg', (select id::text from test.ids where k = 't1'), true);
  insert into public.messages (room_id, user_id, body, game_id) values ('ab100000-0000-0000-0000-000000000001', 'aa100000-0000-0000-0000-000000000001', 'x', (select id from test.ids where k = 't1'));
  raise exception 'kein Fehler';
exception when others then
  perform test.ok(sqlerrm like '%Spiel starten%', 'auch mit gesetzter Variable keine zweite Karte für ein Spiel (' || sqlerrm || ')');
end $$;
update public.messages set body = 'manipuliert' where game_id = (select id from test.ids where k = 't1');
select test.ok((select body = '🎮 Tic Tac Toe' from public.messages where game_id = (select id from test.ids where k = 't1')), 'Karten-Text nicht änderbar');
select test.fails('select public.game_line(''{1,1,1,0,0,0,0,0,0}'', 3, 3, 3, 1::smallint)', 'permission denied', 'Hilfsfunktion game_line nicht aufrufbar');
select test.fails($q$select public.game_insert('ab100000-0000-0000-0000-000000000001', 'ttt', 'aa100000-0000-0000-0000-000000000001', 'aa200000-0000-0000-0000-000000000002', null)$q$, 'permission denied', 'Hilfsfunktion game_insert nicht aufrufbar');

-- Züge: gina X auf 0
select public.game_move((select id from test.ids where k = 't1'), 0);
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), 1)$q$, 'nicht am Zug', 'zweimal hintereinander ziehen');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), 0)$q$, 'schon belegt', 'belegtes Feld');
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), 9)$q$, 'Ungültiger Zug', 'Feld außerhalb');
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), -1)$q$, 'Ungültiger Zug', 'negatives Feld');
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), null)$q$, 'Ungültiger Zug', 'kein Feld');
select public.game_move((select id from test.ids where k = 't1'), 3);
reset role;

-- ida ist nicht im Privatchat
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa300000-0000-0000-0000-000000000003', false);
select test.ok(test.n('select * from public.games') = 0, 'ida sieht keine fremden Spiele');
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), 1)$q$, 'nicht gefunden', 'Fremde können nicht ziehen');
select test.fails($q$select public.game_resign((select id from test.ids where k = 't1'))$q$, 'nicht gefunden', 'Fremde können nicht aufgeben lassen');
select test.fails($q$select public.game_create('ab100000-0000-0000-0000-000000000001', 'ttt')$q$, 'nicht gefunden', 'kein Spiel in fremdem Chat');
reset role;

-- gina 1, hans 4, gina 2 → gina gewinnt (0,1,2)
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
select public.game_move((select id from test.ids where k = 't1'), 1);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select public.game_move((select id from test.ids where k = 't1'), 4);
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
do $$ declare g public.games; begin
  g := public.game_move((select id from test.ids where k = 't1'), 2);
  perform test.ok(g.status = 'won' and g.winner = 'aa100000-0000-0000-0000-000000000001' and g.win_line = array[0, 1, 2]
    and g.finished_at is not null and g.moves = 5 and g.last_move = 2, 'Sieg erkannt mit Gewinnreihe');
end $$;
select test.fails($q$select public.game_move((select id from test.ids where k = 't1'), 5)$q$, 'vorbei', 'nach dem Ende kein Zug');
select test.fails($q$select public.game_resign((select id from test.ids where k = 't1'))$q$, 'geht bei diesem Spiel nicht', 'fertiges Spiel nicht aufgebbar');

-- Revanche: Farben getauscht, nur einmal
insert into test.ids values ('t2', public.game_rematch((select id from test.ids where k = 't1')));
select test.ok((select player_x = 'aa200000-0000-0000-0000-000000000002' and player_o = 'aa100000-0000-0000-0000-000000000001'
  and status = 'active' and rematch_of = (select id from test.ids where k = 't1') from public.games where id = (select id from test.ids where k = 't2')), 'Revanche: hans beginnt jetzt');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select test.ok(public.game_rematch((select id from test.ids where k = 't1')) = (select id from test.ids where k = 't2'), 'Revanche gibt es nur einmal');
-- Unentschieden: X 0, O 1, X 2, O 4, X 3, O 5, X 7, O 6, X 8  (X=hans, O=gina)
select public.game_move((select id from test.ids where k = 't2'), 0);
reset role;
do $$
declare seq int[] := array[1, 2, 4, 3, 5, 7, 6, 8]; i int; g public.games;
begin
  for i in 1 .. array_length(seq, 1) loop
    perform set_config('request.jwt.claim.sub', case when i % 2 = 1 then 'aa100000-0000-0000-0000-000000000001' else 'aa200000-0000-0000-0000-000000000002' end, false);
    set local role authenticated;
    g := public.game_move((select id from test.ids where k = 't2'), seq[i]);
    reset role;
  end loop;
  perform test.ok(g.status = 'draw' and g.winner is null and g.finished_at is not null, 'Unentschieden erkannt');
end $$;

-- ---------- Vier gewinnt in der Gruppe ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa300000-0000-0000-0000-000000000003', false);
insert into test.ids values ('c1', public.game_create('ab200000-0000-0000-0000-000000000002', 'c4'));
select test.ok((select status = 'waiting' and player_o is null and array_length(board, 1) = 42 from public.games where id = (select id from test.ids where k = 'c1')), 'Gruppe: wartet auf Mitspieler');
select test.fails($q$select public.game_move((select id from test.ids where k = 'c1'), 3)$q$, 'keinen Gegner', 'ohne Gegner kein Zug');
select test.fails($q$select public.game_join((select id from test.ids where k = 'c1'))$q$, 'gegen dich selbst', 'nicht gegen sich selbst');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select public.game_join((select id from test.ids where k = 'c1'));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.game_join((select id from test.ids where k = 'c1'))$q$, 'schon jemand', 'zweiter Mitspieler kommt nicht rein');
select test.fails($q$select public.game_move((select id from test.ids where k = 'c1'), 3)$q$, 'spielst hier nicht mit', 'Zuschauer kann nicht ziehen');
reset role;
-- Spalte 0 vollmachen (abwechselnd ida/hans), dann ist sie voll
do $$
declare i int; g public.games;
begin
  for i in 1 .. 6 loop
    perform set_config('request.jwt.claim.sub', case when i % 2 = 1 then 'aa300000-0000-0000-0000-000000000003' else 'aa200000-0000-0000-0000-000000000002' end, false);
    set local role authenticated;
    g := public.game_move((select id from test.ids where k = 'c1'), 0);
    reset role;
  end loop;
  perform test.ok(g.board[1] = 2 and g.board[36] = 1 and g.last_move = 0, 'Steine fallen nach unten, Spalte 0 gefüllt');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa300000-0000-0000-0000-000000000003', false);
select test.fails($q$select public.game_move((select id from test.ids where k = 'c1'), 0)$q$, 'Spalte ist voll', 'volle Spalte');
select test.fails($q$select public.game_move((select id from test.ids where k = 'c1'), 7)$q$, 'Ungültiger Zug', 'Spalte 7 gibt es nicht');
reset role;
-- ida hat unten in Spalte 0 schon einen Stein; dazu Spalten 1,2,3 unten (Reihe 5), hans legt in Spalte 6
do $$
declare mv int[] := array[1, 6, 2, 6, 3]; i int; g public.games;
begin
  for i in 1 .. array_length(mv, 1) loop
    perform set_config('request.jwt.claim.sub', case when i % 2 = 1 then 'aa300000-0000-0000-0000-000000000003' else 'aa200000-0000-0000-0000-000000000002' end, false);
    set local role authenticated;
    g := public.game_move((select id from test.ids where k = 'c1'), mv[i]);
    reset role;
  end loop;
  perform test.ok(g.status = 'won' and g.winner = 'aa300000-0000-0000-0000-000000000003' and g.win_line = array[35, 36, 37, 38], 'Vier gewinnt: waagerechte Reihe erkannt');
end $$;

-- Diagonale prüfen (direkt über game_line, als postgres)
select test.ok(public.game_line(array[
  0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,
  0,0,0,2,0,0,0,
  0,0,2,1,0,0,0,
  0,2,1,1,0,0,0,
  2,1,1,1,0,0,0]::smallint[], 6, 7, 4, 2::smallint) = array[17, 23, 29, 35], 'Diagonale (nach links unten) erkannt');
select test.ok(public.game_line(array[
  1,0,0,0,0,0,0,
  0,1,0,0,0,0,0,
  0,0,1,0,0,0,0,
  0,0,0,1,0,0,0,
  0,0,0,0,0,0,0,
  0,0,0,0,0,0,0]::smallint[], 6, 7, 4, 1::smallint) = array[0, 8, 16, 24], 'Diagonale (nach rechts unten) erkannt');
select test.ok(public.game_line(array[
  0,0,0,0,0,0,1,
  1,0,0,0,0,0,0,
  0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,
  0,0,0,0,0,0,0,
  0,0,0,0,0,0,0]::smallint[], 6, 7, 4, 1::smallint) is null, 'kein Sieg über den Rand hinweg');

-- Aufgeben und Zurückziehen
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
insert into test.ids values ('c2', public.game_create('ab200000-0000-0000-0000-000000000002', 'c4'));
select public.game_resign((select id from test.ids where k = 'c2'));
select test.ok((select status = 'cancelled' from public.games where id = (select id from test.ids where k = 'c2')), 'wartendes Spiel zurückgezogen');
insert into test.ids values ('c3', public.game_create('ab100000-0000-0000-0000-000000000001', 'c4'));
-- seit migration-40 zählt Aufgeben erst, wenn beide gezogen haben
select public.game_move((select id from test.ids where k = 'c3'), 0);
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select public.game_move((select id from test.ids where k = 'c3'), 1);
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
select public.game_resign((select id from test.ids where k = 'c3'));
select test.ok((select status = 'won' and resigned and winner = 'aa200000-0000-0000-0000-000000000002' from public.games where id = (select id from test.ids where k = 'c3')), 'Aufgeben: der andere gewinnt');
select test.fails($q$select public.game_rematch((select id from test.ids where k = 'c1'))$q$, 'Nur die beiden', 'Zuschauer kann keine Revanche starten');
reset role;

-- ---------- Bestenliste ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
do $$ declare r record; begin
  -- gina: TTT 1 Sieg + 1 Unentschieden (4 Punkte), C4 1 Niederlage (aufgegeben)
  select * into r from public.game_leaderboard() where user_id = 'aa100000-0000-0000-0000-000000000001' and kind = 'ttt';
  perform test.ok(r.played = 2 and r.wins = 1 and r.draws = 1 and r.losses = 0 and r.points = 4, 'Bestenliste gesamt: gina TTT');
  select * into r from public.game_leaderboard() where user_id = 'aa100000-0000-0000-0000-000000000001' and kind = 'c4';
  perform test.ok(r.played = 1 and r.losses = 1 and r.points = 0, 'Bestenliste gesamt: gina C4 (Aufgeben = Niederlage)');
  select * into r from public.game_leaderboard() where user_id = 'aa300000-0000-0000-0000-000000000003' and kind = 'c4';
  perform test.ok(r.wins = 1 and r.points = 3, 'Bestenliste gesamt: ida C4');
  perform test.ok((select count(*) from public.game_leaderboard('ab200000-0000-0000-0000-000000000002')) = 2, 'Bestenliste Gruppe: nur ida und hans (abgebrochene Spiele zählen nicht)');
  perform test.ok((select count(*) from public.game_leaderboard('ab100000-0000-0000-0000-000000000001') where kind = 'ttt') = 2, 'Bestenliste Privatchat');
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa400000-0000-0000-0000-000000000004', false);
select test.fails($q$select * from public.game_leaderboard('ab100000-0000-0000-0000-000000000001')$q$, 'nicht gefunden', 'fremde Chat-Bestenliste nicht lesbar');
select test.ok((select count(*) from public.game_leaderboard()) > 0, 'Gesamt-Bestenliste für alle lesbar');
reset role;

-- ---------- Spam-Grenze ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa400000-0000-0000-0000-000000000004', false);
do $$ declare i int; begin
  for i in 1 .. 10 loop perform public.game_create('00000000-0000-0000-0000-000000000001', 'ttt'); end loop;
end $$;
select test.fails($q$select public.game_create('00000000-0000-0000-0000-000000000001', 'ttt')$q$, '10 offene Spiele', 'höchstens 10 offene Spiele');
reset role;

-- ---------- Gesperrte Konten ----------
update public.profiles set banned_at = now() where id = 'aa200000-0000-0000-0000-000000000002';
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.game_create('ab200000-0000-0000-0000-000000000002', 'ttt')$q$, 'gesperrt', 'gesperrt: kein neues Spiel');
select test.fails($q$select public.game_move((select id from test.ids where k = 't2'), 0)$q$, 'gesperrt', 'gesperrt: kein Zug');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.game_create('ab100000-0000-0000-0000-000000000001', 'ttt')$q$, 'gesperrt', 'kein Spiel gegen Gesperrte im Privatchat');
select test.fails($q$select public.game_rematch((select id from test.ids where k = 't2'))$q$, 'gesperrt', 'keine Revanche gegen Gesperrte');
insert into test.ids values ('g3', public.game_create('ab200000-0000-0000-0000-000000000002', 'ttt'));
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aa200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.game_join((select id from test.ids where k = 'g3'))$q$, 'gesperrt', 'gesperrt: nicht beitreten');
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set banned_at = null where id = 'aa200000-0000-0000-0000-000000000002';

-- Raum löschen räumt Spiele mit auf
delete from public.rooms where id = 'ab200000-0000-0000-0000-000000000002';
select test.ok(not exists (select 1 from public.games where room_id = 'ab200000-0000-0000-0000-000000000002'), 'Spiele werden mit dem Chat gelöscht');
select test.ok(exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'games'), 'games in Echtzeit-Veröffentlichung');
