-- Prüfungen für migration-14.sql (Schach). Läuft nach 40-game-tests.sql (nutzt test.ok / test.fails aus 10-admin-tests.sql).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('ac100000-0000-0000-0000-000000000001', 'kai@test',  '{"username":"kaii"}'),
  ('ac200000-0000-0000-0000-000000000002', 'lena@test', '{"username":"lena"}'),
  ('ac300000-0000-0000-0000-000000000003', 'mia@test',  '{"username":"miaa"}');
insert into public.rooms (id, kind, name) values
  ('ad100000-0000-0000-0000-000000000001', 'dm', null),
  ('ad200000-0000-0000-0000-000000000002', 'group', 'Schachclub');
insert into public.room_members (room_id, user_id) values
  ('ad100000-0000-0000-0000-000000000001', 'ac100000-0000-0000-0000-000000000001'),
  ('ad100000-0000-0000-0000-000000000001', 'ac200000-0000-0000-0000-000000000002'),
  ('ad200000-0000-0000-0000-000000000002', 'ac100000-0000-0000-0000-000000000001'),
  ('ad200000-0000-0000-0000-000000000002', 'ac200000-0000-0000-0000-000000000002'),
  ('ad200000-0000-0000-0000-000000000002', 'ac300000-0000-0000-0000-000000000003');

-- Zug als Person u (UCI, z. B. e2e4 oder e7e8n)
create function test.chess(g uuid, u uuid, mv text) returns public.games language plpgsql as $$
declare r public.games;
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  set local role authenticated;
  r := public.chess_move(g, (8 - substr(mv, 2, 1)::int) * 8 + ascii(substr(mv, 1, 1)) - 97,
                            (8 - substr(mv, 4, 1)::int) * 8 + ascii(substr(mv, 3, 1)) - 97, nullif(substr(mv, 5, 1), ''));
  reset role;
  return r;
end $$;
-- Zugfolge (durch Leerzeichen getrennt); es zieht jeweils, wer dran ist
create function test.chess_seq(g uuid, moves text) returns public.games language plpgsql as $$
declare r public.games; mv text;
begin
  foreach mv in array regexp_split_to_array(trim(moves), '\s+') loop
    select * into r from public.games where id = g;
    r := test.chess(g, case when r.turn = 1 then r.player_x else r.player_o end, mv);
  end loop;
  return r;
end $$;
-- neues Schachspiel im Privatchat kai/lena (kai = Weiß)
create function test.chess_new(u uuid default 'ac100000-0000-0000-0000-000000000001') returns uuid language plpgsql as $$
declare g uuid;
begin
  perform set_config('request.jwt.claim.sub', u::text, true);
  set local role authenticated;
  g := public.game_create('ad100000-0000-0000-0000-000000000001', 'chess');
  reset role;
  -- seit migration-41 erst eine Einladung: die andere Person nimmt an
  perform set_config('request.jwt.claim.sub', (select player_o::text from public.games where id = g), true);
  set local role authenticated;
  perform public.game_join(g);
  reset role;
  return g;
end $$;
create table test.cids (k text primary key, id uuid);
grant select, insert on test.cids to authenticated;

-- ---------- Spiel anlegen ----------
insert into test.cids values ('s1', test.chess_new());
select test.ok((select status = 'active' and kind = 'chess' and player_x = 'ac100000-0000-0000-0000-000000000001'
  and player_o = 'ac200000-0000-0000-0000-000000000002' and array_length(board, 1) = 64 and board[61] = 6 and board[5] = 12
  and castling = 'KQkq' and turn = 1 and history = '{}' and cardinality(positions) = 1
  from public.games where id = (select id from test.cids where k = 's1')), 'Schach: Grundstellung, Weiß beginnt');
select test.ok((select body = '🎮 Schach' from public.messages where game_id = (select id from test.cids where k = 's1')), 'Schach-Karte im Chat');

-- ---------- Schummelversuche ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 52, 28, null)$q$, 'nicht erlaubt', 'Bauer drei Felder');
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 12, 28, null)$q$, 'nicht erlaubt', 'fremde Figur ziehen');
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 59, 35, null)$q$, 'nicht erlaubt', 'Dame durch eigene Bauern');
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 40, 32, null)$q$, 'nicht erlaubt', 'leeres Feld ziehen');
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 52, 64, null)$q$, 'Ungültiger Zug', 'Feld außerhalb');
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), null, 36, null)$q$, 'Ungültiger Zug', 'kein Feld');
select test.fails($q$select public.game_move((select id from test.cids where k = 's1'), 36)$q$, 'Ungültiger Zug', 'game_move setzt keine Steine aufs Schachbrett');
select test.fails($q$update public.games set board = public.chess_start() where kind = 'chess'$q$, 'permission denied', 'kein direktes Ändern');
select test.fails($q$select public.chess_legal(public.chess_start(), 1, 'KQkq', null)$q$, 'permission denied', 'Hilfsfunktion chess_legal nicht aufrufbar');
select test.fails($q$select public.chess_apply(public.chess_start(), 52, 36, 0, null)$q$, 'permission denied', 'Hilfsfunktion chess_apply nicht aufrufbar');
select public.chess_move((select id from test.cids where k = 's1'), 52, 36, null);   -- e2e4
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 51, 35, null)$q$, 'nicht am Zug', 'zweimal hintereinander');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac300000-0000-0000-0000-000000000003', false);
select test.fails($q$select public.chess_move((select id from test.cids where k = 's1'), 12, 28, null)$q$, 'nicht gefunden', 'Fremde können nicht ziehen');
select test.fails($q$select public.chess_draw((select id from test.cids where k = 's1'), 'offer')$q$, 'nicht gefunden', 'Fremde können kein Remis anbieten');
reset role;
set role anon;
select test.fails($q$select public.chess_move('00000000-0000-0000-0000-000000000000', 52, 36, null)$q$, 'permission denied', 'anon: chess_move');
reset role;

-- ---------- Schäfermatt ----------
do $$ declare r public.games; begin
  r := test.chess_seq((select id from test.cids where k = 's1'), 'e7e5 f1c4 b8c6 d1h5 g8f6 h5f7');
  perform test.ok(r.status = 'won' and r.reason = 'checkmate' and r.winner = 'ac100000-0000-0000-0000-000000000001'
    and r.finished_at is not null and r.moves = 7 and r.last_from = 31 and r.last_move = 13
    and r.history = '{e2e4,e7e5,f1c4,b8c6,d1h5,g8f6,h5f7}', 'Schäfermatt erkannt, Zugliste gespeichert');
end $$;
select test.fails($q$select test.chess((select id from test.cids where k = 's1'), 'ac200000-0000-0000-0000-000000000002', 'e8f7')$q$, 'vorbei', 'nach Matt kein Zug');

-- ---------- Rochade ----------
insert into test.cids values ('s2', test.chess_new());
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's2'); begin
  r := test.chess_seq(g, 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1');
  perform test.ok(r.board[63] = 6 and r.board[62] = 4 and r.board[64] = 0 and r.board[61] = 0 and r.castling = 'kq', 'kurze Rochade, Rechte weg');
  r := test.chess_seq(g, 'd7d6 d2d3 c8g4 b1c3 d8d7 c1e3');
  -- Schwarz: lange Rochade erlaubt (b8, c8, d8 frei; c8/d8 nicht bedroht)
  r := test.chess_seq(g, 'e8c8');
  perform test.ok(r.board[3] = 12 and r.board[4] = 10 and r.board[1] = 0 and r.castling = '-', 'lange Rochade');
end $$;
-- Rochade: bedrohte Felder, Schach, fehlendes Recht (direkt auf Stellungen)
select test.ok(not (60 * 64 + 62 = any(public.chess_legal(
  array[10,0,0,0,12,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,10,0,0, 4,0,0,0,6,0,0,4]::smallint[], 1, 'KQkq', null))),
  'keine Rochade über ein bedrohtes Feld');
select test.ok(not (60 * 64 + 62 = any(public.chess_legal(
  array[10,0,0,0,12,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,10,0,0,0, 4,0,0,0,6,0,0,4]::smallint[], 1, 'KQkq', null)))
  and cardinality(public.chess_legal(
  array[10,0,0,0,12,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,10,0,0,0, 4,0,0,0,6,0,0,4]::smallint[], 1, 'KQkq', null)) > 0,
  'keine Rochade aus dem Schach');
select test.ok(60 * 64 + 58 = any(public.chess_legal(
  array[10,0,0,0,12,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 4,0,0,0,6,0,0,4]::smallint[], 1, 'KQkq', null))
  and not (60 * 64 + 58 = any(public.chess_legal(
  array[10,0,0,0,12,0,0,10, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 4,0,0,0,6,0,0,4]::smallint[], 1, 'Kkq', null))),
  'lange Rochade nur mit Recht');

-- ---------- en passant ----------
insert into test.cids values ('s4', test.chess_new());
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's4'); begin
  r := test.chess_seq(g, 'e2e4 a7a6 e4e5 d7d5');
  perform test.ok(r.ep = 19, 'en-passant-Feld d6 gesetzt');
  r := test.chess_seq(g, 'e5d6');
  perform test.ok(r.board[28] = 0 and r.board[20] = 1 and r.halfmove = 0, 'en passant schlägt den Bauern auf d5');
  r := test.chess_seq(g, 'f7f5');
  perform test.ok(r.ep is null, 'kein en-passant-Feld ohne Bauern daneben');
end $$;
select test.fails($q$select test.chess((select id from test.cids where k = 's4'), 'ac100000-0000-0000-0000-000000000001', 'e5f6')$q$, 'nicht erlaubt', 'kein en passant ohne passenden Bauern');

-- ---------- Umwandlung ----------
insert into test.cids values ('s5', test.chess_new());
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's5'); begin
  r := test.chess_seq(g, 'h2h4 g7g5 h4g5 h7h6 g5h6 f8g7 h6g7 g8f6 g7h8n');
  perform test.ok(r.board[8] = 2 and r.history[9] = 'g7h8n' and r.halfmove = 0 and r.castling = 'KQq', 'Umwandlung in Springer mit Schlagen, Rechte k weg');
end $$;
insert into test.cids values ('s6', test.chess_new());
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's6'); begin
  r := test.chess_seq(g, 'a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 b8c6');
  r := test.chess_seq(g, 'b7a8');
  perform test.ok(r.board[1] = 5 and r.history[9] = 'b7a8q' and r.castling = 'KQk', 'ohne Angabe Umwandlung in Dame, Turm a8 geschlagen: Rechte q weg');
end $$;
select test.fails($q$select public.chess_move((select id from test.cids where k = 's6'), 0, 0, 'x')$q$, 'nicht', 'Unsinn abgelehnt');

-- ---------- Remis ----------
insert into test.cids values ('s7', test.chess_new());
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's7'); begin
  -- dreifache Wiederholung mit Springerzügen
  r := test.chess_seq(g, 'g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1');
  perform test.ok(r.status = 'active', 'zweimal ist noch keine Wiederholung');
  r := test.chess_seq(g, 'f6g8');
  perform test.ok(r.status = 'draw' and r.reason = 'repetition' and r.winner is null and r.finished_at is not null, 'dreifache Wiederholung = Remis');
end $$;
insert into test.cids values ('s8', test.chess_new());
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.chess_draw((select id from test.cids where k = 's8'), 'accept')$q$, 'kein Remis-Angebot', 'ohne Angebot nicht annehmen');
select test.ok((select draw_offer = 1 from public.chess_draw((select id from test.cids where k = 's8'), 'offer')), 'Weiß bietet Remis an');
select test.fails($q$select public.chess_draw((select id from test.cids where k = 's8'), 'accept')$q$, 'kein Remis-Angebot', 'eigenes Angebot nicht selbst annehmen');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select test.ok((select draw_offer is null and status = 'active' from public.chess_draw((select id from test.cids where k = 's8'), 'decline')), 'Remis abgelehnt');
reset role;
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's8'); begin
  r := test.chess_seq(g, 'e2e4');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select public.chess_draw((select id from test.cids where k = 's8'), 'offer');
reset role;
do $$ declare r public.games; g uuid := (select id from test.cids where k = 's8'); begin
  r := test.chess_seq(g, 'e7e5');
  perform test.ok(r.draw_offer is null, 'Angebot verfällt mit dem nächsten Zug');
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac100000-0000-0000-0000-000000000001', false);
select public.chess_draw((select id from test.cids where k = 's8'), 'offer');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select test.ok((select status = 'draw' and reason = 'agreed' from public.chess_draw((select id from test.cids where k = 's8'), 'accept')), 'Remis vereinbart');
reset role;

-- Patt, Material, 50 Züge: direkt auf Stellungen (als postgres in die Tabelle geschrieben, dann ein Zug über chess_move)
insert into test.cids values ('s9', test.chess_new());
update public.games set moves = 10, turn = 1, castling = '-', positions = '{}', halfmove = 0, board =
  array[0,0,0,0,0,0,0,12, 0,0,0,0,0,0,0,0, 0,0,0,0,5,0,6,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0]::smallint[]
  where id = (select id from test.cids where k = 's9');
do $$ declare r public.games; begin
  r := test.chess_seq((select id from test.cids where k = 's9'), 'e6f7');
  perform test.ok(r.status = 'draw' and r.reason = 'stalemate', 'Patt erkannt');
end $$;
insert into test.cids values ('s10', test.chess_new());
update public.games set moves = 10, turn = 1, castling = '-', positions = '{}', halfmove = 0, board =
  array[0,0,0,0,0,0,0,12, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,9,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,6,0,0,3]::smallint[]
  where id = (select id from test.cids where k = 's10');
do $$ declare r public.games; begin
  r := test.chess_seq((select id from test.cids where k = 's10'), 'h1d5');   -- Läufer auf verschiedenfarbigen Feldern: genug Material
  perform test.ok(r.status = 'active', 'Läufer auf verschiedenen Farben: weiter');
  r := test.chess_seq((select id from test.cids where k = 's10'), 'g5d2 e1d2');
  perform test.ok(r.status = 'draw' and r.reason = 'material', 'zu wenig Material');
end $$;
insert into test.cids values ('s11', test.chess_new());
update public.games set moves = 10, turn = 1, castling = '-', positions = '{}', halfmove = 99, board =
  array[0,0,0,0,0,0,0,12, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 4,0,0,0,0,0,0,6]::smallint[]
  where id = (select id from test.cids where k = 's11');
do $$ declare r public.games; begin
  r := test.chess_seq((select id from test.cids where k = 's11'), 'a1a2');
  perform test.ok(r.status = 'draw' and r.reason = 'fifty' and r.halfmove = 100, '50-Züge-Regel');
end $$;

-- ---------- Gruppe, Aufgeben, Revanche, Bestenliste ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac300000-0000-0000-0000-000000000003', false);
insert into test.cids values ('g1', public.game_create('ad200000-0000-0000-0000-000000000002', 'chess'));
select test.fails($q$select public.chess_move((select id from test.cids where k = 'g1'), 52, 36, null)$q$, 'keinen Gegner', 'ohne Gegner kein Zug');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select test.ok((select status = 'active' and player_o = 'ac200000-0000-0000-0000-000000000002' from public.game_join((select id from test.cids where k = 'g1'))), 'Gruppe: lena spielt mit (Schwarz)');
select test.fails($q$select public.chess_move((select id from test.cids where k = 'g1'), 12, 28, null)$q$, 'nicht am Zug', 'Schwarz wartet auf Weiß');
reset role;
-- seit migration-41 zählt Aufgeben erst, wenn beide gezogen haben
select test.chess_seq((select id from test.cids where k = 'g1'), 'e2e4 e7e5');
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select public.game_resign((select id from test.cids where k = 'g1'));
select test.ok((select status = 'won' and resigned and winner = 'ac300000-0000-0000-0000-000000000003' from public.games where id = (select id from test.cids where k = 'g1')), 'Aufgeben');
insert into test.cids values ('g2', public.game_rematch((select id from test.cids where k = 'g1')));
select test.ok((select kind = 'chess' and player_x = 'ac200000-0000-0000-0000-000000000002' and board[61] = 6 and board[1] = 10 and castling = 'KQkq'
  from public.games where id = (select id from test.cids where k = 'g2')), 'Revanche: Schach mit getauschten Farben');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac100000-0000-0000-0000-000000000001', false);
do $$ declare r record; begin
  -- kai: Schäfermatt-Sieg (3), Remis durch Wiederholung, vereinbart, Patt, Material, 50 Züge (je 1)
  select * into r from public.game_leaderboard() where user_id = 'ac100000-0000-0000-0000-000000000001' and kind = 'chess';
  perform test.ok(r.wins = 1 and r.draws = 5 and r.points = 8, 'Bestenliste: Schach mit 3/1 Punkten (' || r.points || ')');
end $$;
reset role;

-- ---------- Gesperrt ----------
update public.profiles set banned_at = now() where id = 'ac200000-0000-0000-0000-000000000002';
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac200000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.chess_move((select id from test.cids where k = 'g2'), 52, 36, null)$q$, 'gesperrt', 'gesperrt: kein Schachzug');
select test.fails($q$select public.chess_draw((select id from test.cids where k = 'g2'), 'offer')$q$, 'gesperrt', 'gesperrt: kein Remis-Angebot');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'ac100000-0000-0000-0000-000000000001', false);
select test.fails($q$select public.game_create('ad100000-0000-0000-0000-000000000001', 'chess')$q$, 'gesperrt', 'kein Schach gegen Gesperrte');
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set banned_at = null where id = 'ac200000-0000-0000-0000-000000000002';
