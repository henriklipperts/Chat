-- Prüfungen für migration-45.sql (Shooter mit Freunden). Läuft nach 10-admin-tests.sql (nutzt test.ok / test.fails).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

-- ---------- Testdaten (als postgres): Gruppe mit 9 Personen (1 bis 9), Privatchat 1/2, Person 10 ist nirgends ----------
insert into auth.users (id, email, raw_user_meta_data)
  select ('45a00000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'sh' || n || '@ffatest', jsonb_build_object('username', 'shooter_' || n) from generate_series(1, 10) n;
create function test.fu(n int) returns uuid language sql immutable as $$ select ('45a00000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
create function test.fas(n int) returns void language sql as $$ select set_config('request.jwt.claim.sub', test.fu(n)::text, false) $$;
grant execute on function test.fu(int), test.fas(int) to anon, authenticated;
insert into public.rooms (id, kind, name) values ('45b00000-0000-0000-0000-000000000001', 'group', 'Shootergruppe'), ('45b00000-0000-0000-0000-000000000002', 'dm', null), ('45b00000-0000-0000-0000-000000000003', 'group', 'Allein');
insert into public.room_members (room_id, user_id) select '45b00000-0000-0000-0000-000000000001', test.fu(n) from generate_series(1, 9) n;
insert into public.room_members (room_id, user_id) values ('45b00000-0000-0000-0000-000000000002', test.fu(1)), ('45b00000-0000-0000-0000-000000000002', test.fu(2)), ('45b00000-0000-0000-0000-000000000003', test.fu(1));
create table test.ffa_k (k text primary key, id uuid); grant select, insert on test.ffa_k to authenticated;
create function test.fk(k text) returns uuid language sql as $$ select id from test.ffa_k where ffa_k.k = fk.k $$; grant execute on function test.fk(text) to authenticated;

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select * from public.ffa_games', 'permission denied', 'anon: ffa_games nicht lesbar');
select test.fails('select * from public.ffa_signals', 'permission denied', 'anon: ffa_signals nicht lesbar');
select test.fails($q$select public.ffa_create('45b00000-0000-0000-0000-000000000001')$q$, 'permission denied', 'anon: ffa_create');
reset role;

-- ---------- Eröffnen ----------
set role authenticated;
select test.fas(1);
select test.fails($q$select public.ffa_create('45b00000-0000-0000-0000-000000000003')$q$, 'noch niemand', 'allein im Chat: keine Runde');
insert into test.ffa_k values ('g', public.ffa_create('45b00000-0000-0000-0000-000000000001'));
select test.ok((select status = 'lobby' and players = array[test.fu(1)] and message_id is not null from public.ffa_games where id = test.fk('g')), 'Warteraum mit Karte');
select test.ok((select count(*) = 1 from public.messages where ffa_id = test.fk('g') and body like '🎯 Shooter%'), 'Karte im Chat');
select test.fas(2);
select test.ok(public.ffa_create('45b00000-0000-0000-0000-000000000001') = test.fk('g'), 'zweites Eröffnen liefert dieselbe Runde');
insert into test.ffa_k values ('dm', public.ffa_create('45b00000-0000-0000-0000-000000000002'));
select test.ok(test.fk('dm') <> test.fk('g'), 'Privatchat hat eine eigene Runde');

-- Schummelversuche
select test.fails($q$insert into public.ffa_games (room_id) values ('45b00000-0000-0000-0000-000000000001')$q$, 'permission denied', 'kein direktes Anlegen');
select test.fails($q$update public.ffa_games set round = 9$q$, 'permission denied', 'kein direktes Ändern');
select test.fails($q$insert into public.ffa_signals (game_id, from_user, to_user, kind) values (test.fk('g'), test.fu(2), test.fu(1), 'offer')$q$, 'permission denied', 'keine direkten Signale');
select test.fails($q$insert into public.messages (room_id, user_id, body, ffa_id) values ('45b00000-0000-0000-0000-000000000001', test.fu(2), 'x', test.fk('g'))$q$, 'Runde eröffnen', 'keine gefälschte Karte');
select test.fails($q$select public.ffa_close(test.fk('g'))$q$, 'permission denied', 'ffa_close nicht aufrufbar');
select test.fails($q$select public.ffa_start(test.fk('g'))$q$, 'nicht in dieser Runde', 'starten nur, wer dabei ist');
select test.fails($q$select public.ffa_signal(test.fk('g'), test.fu(1), 'offer', '{}')$q$, 'nicht in der Runde', 'Signal nur, wer dabei ist');

-- ---------- Beitreten ----------
select test.ok((select players = array[test.fu(1), test.fu(2)] from public.ffa_join(test.fk('g'))), '2 tritt bei');
select public.ffa_signal(test.fk('g'), test.fu(1), 'offer', '{"sdp":"x"}');
select test.ok((select count(*) = 0 from public.ffa_signals), 'Absender sieht das Signal nicht');
select test.fails($q$select public.ffa_signal(test.fk('g'), test.fu(3), 'offer', '{}')$q$, 'nicht in der Runde', 'Signal nur an Mitspieler');
select test.fails($q$select public.ffa_signal(test.fk('g'), test.fu(1), 'state', '{}')$q$, 'Ungültige', 'unbekannte Art');
select test.fails($q$select public.ffa_signal(test.fk('g'), test.fu(1), 'ice', jsonb_build_object('a', repeat('x', 20001)))$q$, 'zu groß', 'zu große Nachricht');
select test.fas(1);
select test.ok((select count(*) = 1 from public.ffa_signals where from_user = test.fu(2)), 'Empfänger sieht das Signal');
select test.ok((select players = array[test.fu(2), test.fu(1)] from public.ffa_join(test.fk('g'))), 'erneutes Beitreten: ans Ende');
select test.ok((select count(*) = 0 from public.ffa_signals), 'alte Verbindungsdaten weg');
do $$ begin for n in 3..8 loop perform test.fas(n); perform public.ffa_join(test.fk('g')); end loop; end $$;
select test.fas(9);
select test.fails($q$select public.ffa_join(test.fk('g'))$q$, 'voll', 'höchstens 8');
select test.fas(10);
select test.ok((select count(*) = 0 from public.ffa_games), 'Fremde sehen keine Runde');
select test.fails($q$select public.ffa_join(test.fk('g'))$q$, 'nicht gefunden', 'Fremde können nicht beitreten');
select test.fails($q$select public.ffa_create('45b00000-0000-0000-0000-000000000001')$q$, 'nicht gefunden', 'Fremde können nicht eröffnen');

-- ---------- Platz freigeben, verlassen ----------
select test.fas(3);
select test.fails($q$select public.ffa_drop(test.fk('g'), test.fu(8))$q$, 'Nicht erlaubt', 'nur die erste Person gibt Plätze frei');
select test.ok((select players[1] = test.fu(1) from public.ffa_drop(test.fk('g'), test.fu(2))), 'erste Person weg: jeder darf sie ersetzen');
select test.fas(1);
select test.ok((select cardinality(players) = 6 from public.ffa_drop(test.fk('g'), test.fu(8))), 'erste Person gibt Platz frei');
select test.fas(4);
select test.ok((select not (test.fu(4) = any(players)) and status = 'lobby' from public.ffa_leave(test.fk('g'))), 'verlassen');

-- ---------- Runde und Ergebnis ----------
select test.fas(1);
select test.ok((select status = 'playing' and round = 1 and started_at is not null from public.ffa_start(test.fk('g'))), 'Runde läuft');
select test.fails($q$select public.ffa_start(test.fk('g'))$q$, 'läuft schon', 'nicht doppelt starten');
select test.fas(4);
select test.ok((select test.fu(4) = any(players) from public.ffa_join(test.fk('g'))), 'mitten in der Runde beitreten');
select test.fas(9);
select test.fails($q$select public.ffa_finish(test.fk('g'), 1, '[{"n":"x"}]')$q$, 'nicht in dieser Runde', 'Ergebnis nur von Mitspielern');
select test.fas(3);
select test.fails($q$select public.ffa_finish(test.fk('g'), 1, '{}')$q$, 'Ungültiges', 'Ergebnis muss eine Liste sein');
select test.ok((select status = 'playing' from public.ffa_finish(test.fk('g'), 2, '[{"n":"x"}]')), 'falsche Runde zählt nicht');
select test.ok((select status = 'lobby' and jsonb_array_length(results) = 1 and results->0->'rows' = jsonb_build_array(
    jsonb_build_object('u', test.fu(3), 'n', 'Drei', 'k', 12, 'd', 2), jsonb_build_object('u', null, 'n', 'Klotzi', 'k', 0, 'd', 0))
  from public.ffa_finish(test.fk('g'), 1, jsonb_build_array(jsonb_build_object('u', test.fu(3), 'n', 'Drei', 'k', 12, 'd', 2, 'extra', 'weg'), jsonb_build_object('u', test.fu(10), 'n', 'Klotzi', 'k', -5, 'd', 'abc')))),
  'Ergebnis gespeichert und bereinigt, zurück im Warteraum');
select test.ok((select jsonb_array_length(results) = 1 from public.ffa_finish(test.fk('g'), 1, '[{"n":"x"}]')), 'zweite Meldung zählt nicht');

-- ---------- Gesperrt, blockiert, offene Anfrage ----------
reset role; update public.profiles set banned_at = now() where id = test.fu(5); set role authenticated;
select test.fas(5);
select test.fails($q$select public.ffa_join(test.fk('g'))$q$, 'gesperrt', 'gesperrt: nicht beitreten');
select test.fails($q$select public.ffa_create('45b00000-0000-0000-0000-000000000001')$q$, 'gesperrt', 'gesperrt: nicht eröffnen');
select test.ok((select not (test.fu(5) = any(players)) from public.ffa_leave(test.fk('g'))), 'gesperrt: verlassen geht');

-- ---------- Liegengeblieben ----------
reset role; update public.ffa_games set updated_at = now() - interval '31 minutes' where id in (test.fk('g'), test.fk('dm')); set role authenticated;
select test.fas(2);
select test.ok((select status = 'done' from public.ffa_join(test.fk('g'))), 'alter Warteraum mit Ergebnis: beendet');
select test.ok(public.ffa_create('45b00000-0000-0000-0000-000000000002') <> test.fk('dm'), 'Privatchat: neue Runde statt der alten');
select test.ok((select status = 'cancelled' from public.ffa_games where id = test.fk('dm')), 'alte Runde ohne Ergebnis: abgebrochen');
select test.ok((select status = 'cancelled' from public.ffa_leave((select id from public.ffa_games where room_id = '45b00000-0000-0000-0000-000000000002' and status = 'lobby'))), 'letzte Person geht: geschlossen');
reset role; insert into public.user_blocks (blocker, blocked) values (test.fu(1), test.fu(2)); set role authenticated;
select test.fails($q$select public.ffa_create('45b00000-0000-0000-0000-000000000002')$q$, 'keine Nachrichten', 'blockiert: keine Runde im Privatchat');
reset role;
