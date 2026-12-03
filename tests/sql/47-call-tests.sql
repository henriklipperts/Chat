-- Prüfungen für migration-16.sql (Videoanrufe). Läuft nach 10-admin-tests.sql (nutzt test.ok / test.fails).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

-- ---------- Testdaten (als postgres) ----------
-- Privatchat kai/lea, Gruppe kai, lea, max, nina, ole, pit (6 Personen), rex ist nirgends Mitglied
insert into auth.users (id, email, raw_user_meta_data) values
  ('91000000-0000-0000-0000-000000000001', 'kai@calltest',  '{"username":"vc_kaii"}'),
  ('92000000-0000-0000-0000-000000000002', 'lea@calltest',  '{"username":"vc_leaa"}'),
  ('93000000-0000-0000-0000-000000000003', 'max@calltest',  '{"username":"vc_maxx"}'),
  ('94000000-0000-0000-0000-000000000004', 'nina@calltest', '{"username":"vc_nina"}'),
  ('95000000-0000-0000-0000-000000000005', 'ole@calltest',  '{"username":"vc_olee"}'),
  ('96000000-0000-0000-0000-000000000006', 'pit@calltest',  '{"username":"vc_pitt"}'),
  ('97000000-0000-0000-0000-000000000007', 'rex@calltest',  '{"username":"vc_rexx"}');
insert into public.rooms (id, kind, name) values
  ('9d100000-0000-0000-0000-000000000001', 'dm', null),
  ('9d200000-0000-0000-0000-000000000002', 'group', 'Anrufgruppe');
insert into public.room_members (room_id, user_id) values
  ('9d100000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001'),
  ('9d100000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000002');
insert into public.room_members (room_id, user_id)
  select '9d200000-0000-0000-0000-000000000002', ('9' || n || '000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 6) n;

create table test.calls_k (k text primary key, id uuid);
grant select, insert, update on test.calls_k to authenticated;
create function test.callk(k text) returns uuid language sql as $$ select id from test.calls_k where calls_k.k = callk.k $$;
grant execute on function test.callk(text) to authenticated;

-- ---------- anon ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select * from public.calls', 'permission denied', 'anon: calls nicht lesbar');
select test.fails('select * from public.call_signals', 'permission denied', 'anon: call_signals nicht lesbar');
select test.fails($q$select public.call_start('9d100000-0000-0000-0000-000000000001')$q$, 'permission denied', 'anon: call_start');
reset role;

-- ---------- kai ruft lea im Privatchat an ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
insert into test.calls_k values ('dm1', public.call_start('9d100000-0000-0000-0000-000000000001'));
select test.ok((select status = 'active' and started_by = '91000000-0000-0000-0000-000000000001' and message_id is not null
  from public.calls where id = test.callk('dm1')), 'Privatchat: Anruf läuft, Karte angelegt');
select test.ok((select body = '📹 Videoanruf' from public.messages where call_id = test.callk('dm1')), 'Karte im Chat');
select test.ok((select array_agg(user_id::text || ':' || state order by user_id) from public.call_participants where call_id = test.callk('dm1'))
  = array['91000000-0000-0000-0000-000000000001:joined', '92000000-0000-0000-0000-000000000002:invited'], 'kai drin, lea klingelt');
select test.ok(public.call_start('9d100000-0000-0000-0000-000000000001') = test.callk('dm1'), 'zweites Starten liefert den laufenden Anruf');
select test.ok((select count(*) = 1 from public.calls where room_id = '9d100000-0000-0000-0000-000000000001'), 'nur ein Anruf pro Chat');

-- Schummelversuche
select test.fails($q$insert into public.calls (room_id) values ('9d100000-0000-0000-0000-000000000001')$q$, 'permission denied', 'kein direktes Anlegen');
select test.fails($q$update public.call_participants set state = 'joined'$q$, 'permission denied', 'kein direktes Ändern');
select test.fails($q$insert into public.call_signals (call_id, from_user, to_user, kind) values (test.callk('dm1'), '91000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000002', 'offer')$q$,
  'permission denied', 'keine direkten Signale');
select test.fails($q$insert into public.messages (room_id, user_id, body, call_id) values ('9d100000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', 'x', test.callk('dm1'))$q$,
  'Anruf-Knopf', 'keine gefälschte Anruf-Karte');
update public.messages set body = 'manipuliert' where call_id = test.callk('dm1');
select test.ok((select body = '📹 Videoanruf' from public.messages where call_id = test.callk('dm1')), 'Karten-Text nicht änderbar');
select test.fails($q$select public.call_reap(test.callk('dm1'))$q$, 'permission denied', 'Hilfsfunktion call_reap nicht aufrufbar');
-- Signal an jemanden, der noch nicht drin ist
select test.fails($q$select public.call_signal(test.callk('dm1'), '92000000-0000-0000-0000-000000000002', 'offer', '{"sdp":"x"}')$q$, 'nicht im Anruf', 'Signal nur an Leute im Anruf');

-- rex (kein Mitglied) sieht nichts und kann nichts
select set_config('request.jwt.claim.sub', '97000000-0000-0000-0000-000000000007', false);
select test.ok((select count(*) = 0 from public.calls), 'Nicht-Mitglied sieht keine Anrufe');
select test.ok((select count(*) = 0 from public.call_participants), 'Nicht-Mitglied sieht keine Teilnehmer');
select test.fails($q$select public.call_join(test.callk('dm1'))$q$, 'nicht gefunden', 'Nicht-Mitglied kann nicht beitreten');
select test.fails($q$select public.call_start('9d100000-0000-0000-0000-000000000001')$q$, 'nicht gefunden', 'Nicht-Mitglied kann nicht anrufen');
select test.fails($q$select public.call_signal(test.callk('dm1'), '91000000-0000-0000-0000-000000000001', 'offer', '{}')$q$, 'nicht gefunden', 'Nicht-Mitglied kann keine Signale schicken');

-- lea nimmt an
select set_config('request.jwt.claim.sub', '92000000-0000-0000-0000-000000000002', false);
select test.ok(public.call_join(test.callk('dm1')) = array['91000000-0000-0000-0000-000000000001'::uuid], 'lea tritt bei und bekommt kai als Gegenüber');
select test.ok((select answered_at is not null from public.calls where id = test.callk('dm1')), 'Anruf gilt als angenommen');
select public.call_signal(test.callk('dm1'), '91000000-0000-0000-0000-000000000001', 'offer', '{"sdp":"v=0"}');
select test.fails($q$select public.call_signal(test.callk('dm1'), '91000000-0000-0000-0000-000000000001', 'hack', '{}')$q$, 'Ungültige', 'unbekannte Signalart');
select test.fails($q$select public.call_signal(test.callk('dm1'), '91000000-0000-0000-0000-000000000001', 'ice', jsonb_build_object('x', repeat('a', 30000)))$q$, 'zu groß', 'Signal zu groß');
select test.ok((select count(*) = 0 from public.call_signals), 'lea sieht ihr eigenes Signal an kai nicht');

select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 1 and min(kind) = 'offer' from public.call_signals), 'kai sieht das Signal an ihn');
select public.call_signal(test.callk('dm1'), '92000000-0000-0000-0000-000000000002', 'answer', '{"sdp":"v=0"}');
select test.ok(public.call_heartbeat(test.callk('dm1')), 'Lebenszeichen: Anruf läuft');

-- kai legt auf: im Privatchat endet der Anruf für beide
select public.call_leave(test.callk('dm1'));
select test.ok((select status = 'ended' and ended_at is not null from public.calls where id = test.callk('dm1')), 'Auflegen beendet den Privat-Anruf');
select test.ok((select count(*) = 0 from public.call_participants where call_id = test.callk('dm1') and state = 'joined'), 'niemand mehr drin');
reset role;
select test.ok((select count(*) = 0 from public.call_signals where call_id = test.callk('dm1')), 'Signale nach Ende gelöscht');
set role authenticated;
select set_config('request.jwt.claim.sub', '92000000-0000-0000-0000-000000000002', false);
select test.ok(not public.call_heartbeat(test.callk('dm1')), 'Lebenszeichen nach Ende: false');
select test.ok(public.call_join(test.callk('dm1')) is null, 'beendeten Anruf kann man nicht betreten (null)');

-- ---------- lea ruft an, kai lehnt ab ----------
insert into test.calls_k values ('dm2', public.call_start('9d100000-0000-0000-0000-000000000001'));
select test.ok(test.callk('dm2') <> test.callk('dm1'), 'neuer Anruf nach dem Ende');
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select public.call_decline(test.callk('dm2'));
select test.ok((select status = 'ended' and answered_at is null from public.calls where id = test.callk('dm2')), 'Ablehnen beendet den Privat-Anruf');
select test.ok((select state = 'declined' from public.call_participants where call_id = test.callk('dm2') and user_id = '91000000-0000-0000-0000-000000000001'), 'kai als abgelehnt vermerkt');

-- ---------- Gruppe: Beitreten, voll bei 4, Sperre, abgestürztes Gerät ----------
select set_config('request.jwt.claim.sub', '93000000-0000-0000-0000-000000000003', false);
insert into test.calls_k values ('g1', public.call_start('9d200000-0000-0000-0000-000000000002'));
select test.ok((select count(*) = 5 from public.call_participants where call_id = test.callk('g1') and state = 'invited'), 'Gruppe: 5 andere klingeln');
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select test.ok(cardinality(public.call_join(test.callk('g1'))) = 1, 'kai tritt bei (max ist drin)');
select set_config('request.jwt.claim.sub', '92000000-0000-0000-0000-000000000002', false);
select test.ok(cardinality(public.call_join(test.callk('g1'))) = 2, 'lea tritt bei');
select test.ok(public.call_join(test.callk('g1')) is not null, 'erneutes Beitreten derselben Person geht');
select set_config('request.jwt.claim.sub', '94000000-0000-0000-0000-000000000004', false);
select test.ok(cardinality(public.call_join(test.callk('g1'))) = 3, 'nina tritt bei (4 Personen)');
select set_config('request.jwt.claim.sub', '95000000-0000-0000-0000-000000000005', false);
select test.fails($q$select public.call_join(test.callk('g1'))$q$, 'voll', 'fünfte Person: Anruf ist voll');
-- Gesperrte Person (pit) kann nicht beitreten, anrufen oder Signale schicken
reset role;
update public.profiles set banned_at = now() where id = '96000000-0000-0000-0000-000000000006';
set role authenticated;
select set_config('request.jwt.claim.sub', '96000000-0000-0000-0000-000000000006', false);
select test.fails($q$select public.call_join(test.callk('g1'))$q$, 'gesperrt', 'gesperrt: nicht beitreten');
select test.fails($q$select public.call_start('9d200000-0000-0000-0000-000000000002')$q$, 'gesperrt', 'gesperrt: nicht anrufen');
select test.fails($q$select public.call_signal(test.callk('g1'), '93000000-0000-0000-0000-000000000003', 'offer', '{}')$q$, 'gesperrt', 'gesperrt: keine Signale');
-- nina wird während des Anrufs gesperrt: gilt beim nächsten Aufräumen als aufgelegt
reset role;
update public.profiles set banned_at = now() where id = '94000000-0000-0000-0000-000000000004';
set role authenticated;
select set_config('request.jwt.claim.sub', '93000000-0000-0000-0000-000000000003', false);
select test.ok(public.call_heartbeat(test.callk('g1')), 'max: Anruf läuft weiter');
select test.ok((select state = 'left' from public.call_participants where call_id = test.callk('g1') and user_id = '94000000-0000-0000-0000-000000000004'), 'gesperrte nina fliegt raus');
select test.fails($q$select public.call_signal(test.callk('g1'), '94000000-0000-0000-0000-000000000004', 'offer', '{}')$q$, 'nicht im Anruf', 'keine Signale an Gesperrte');
-- jetzt ist wieder Platz für ole
select set_config('request.jwt.claim.sub', '95000000-0000-0000-0000-000000000005', false);
select test.ok(cardinality(public.call_join(test.callk('g1'))) = 3, 'ole tritt bei, als wieder Platz ist');
-- lea verlässt die Gruppe: gilt als aufgelegt
reset role;
delete from public.room_members where room_id = '9d200000-0000-0000-0000-000000000002' and user_id = '92000000-0000-0000-0000-000000000002';
set role authenticated;
select set_config('request.jwt.claim.sub', '92000000-0000-0000-0000-000000000002', false);
select test.ok((select count(*) = 0 from public.calls where id = test.callk('g1')), 'ausgetretene lea sieht den Anruf nicht mehr');
select test.ok(not public.call_heartbeat(test.callk('g1')), 'ausgetretene lea: Lebenszeichen false');
select set_config('request.jwt.claim.sub', '93000000-0000-0000-0000-000000000003', false);
select public.call_heartbeat(test.callk('g1'));
select test.ok((select state = 'left' from public.call_participants where call_id = test.callk('g1') and user_id = '92000000-0000-0000-0000-000000000002'), 'ausgetretene lea gilt als aufgelegt');
-- kai legt auf, Gruppe läuft weiter
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select public.call_leave(test.callk('g1'));
select test.ok((select status = 'active' from public.calls where id = test.callk('g1')), 'Gruppenanruf läuft nach einem Auflegen weiter');
-- abgestürzte Geräte: max und ole melden sich 40 Sekunden nicht
reset role;
update public.call_participants set seen_at = now() - interval '40 seconds' where call_id = test.callk('g1');
set role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select test.ok(public.call_join(test.callk('g1')) is null, 'ohne Lebenszeichen ist der Anruf vorbei (null)');
select test.ok((select status = 'ended' from public.calls where id = test.callk('g1')), 'verwaister Anruf beendet');
select test.ok((select count(*) = 1 from public.call_participants where call_id = test.callk('g1') and state = 'invited'), 'Nicht-Beigetretene (pit) bleiben „invited“ (= verpasst)');

-- Klingeln ohne Antwort: nach 90 Sekunden beendet
insert into test.calls_k values ('g2', public.call_start('9d200000-0000-0000-0000-000000000002'));
reset role;
update public.calls set created_at = now() - interval '100 seconds' where id = test.callk('g2');
set role authenticated;
select test.ok(not public.call_heartbeat(test.callk('g2')), 'unbeantwortet nach 90 s: beendet');

reset role;
update public.profiles set banned_at = null where id in ('94000000-0000-0000-0000-000000000004', '96000000-0000-0000-0000-000000000006');
select test.ok(true, 'Anruf-Tests fertig');
