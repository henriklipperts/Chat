-- Prüfungen für migration-11.sql (Umfragen, Sprachnachrichten-Spalten, Weiterleiten).
-- Läuft nach 10-admin-tests.sql (nutzt dessen Hilfen im Schema test).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('c1000000-0000-0000-0000-000000000001', 'paula@test', '{"username":"paula"}'),
  ('c2000000-0000-0000-0000-000000000002', 'quirin@test', '{"username":"quirin"}'),
  ('c3000000-0000-0000-0000-000000000003', 'rita@test', '{"username":"rita"}'),
  ('c4000000-0000-0000-0000-000000000004', 'sven@test', '{"username":"sven"}');
-- Gruppe PG: paula (Admin), quirin, rita. Privatchat PD: paula, quirin. sven ist nirgends Mitglied.
insert into public.rooms (id, name, kind, is_public) values
  ('9a000000-0000-0000-0000-0000000000a1', 'Umfragegruppe', 'group', false),
  ('9d000000-0000-0000-0000-0000000000d1', null, 'dm', false);
insert into public.room_members (room_id, user_id, role) values
  ('9a000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', 'admin'),
  ('9a000000-0000-0000-0000-0000000000a1', 'c2000000-0000-0000-0000-000000000002', 'member'),
  ('9a000000-0000-0000-0000-0000000000a1', 'c3000000-0000-0000-0000-000000000003', 'member'),
  ('9d000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'member'),
  ('9d000000-0000-0000-0000-0000000000d1', 'c2000000-0000-0000-0000-000000000002', 'member');

-- ---------- anon ----------
set role anon;
select test.fails('select * from public.polls', 'permission denied', 'anon: polls nicht lesbar');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'x', '{a,b}', false)$q$, 'permission denied', 'anon: create_poll');
reset role;

-- ---------- quirin erstellt Umfragen ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'c2000000-0000-0000-0000-000000000002', false);
create temp table t_poll (k text primary key, id uuid, msg bigint);
do $$ declare r jsonb; begin
  r := public.create_poll('9a000000-0000-0000-0000-0000000000a1', '  Wann treffen wir uns?  ', array[' Montag ', '', 'Dienstag', 'Mittwoch'], false);
  insert into t_poll values ('single', (r->'poll'->>'id')::uuid, (r->'message'->>'id')::bigint);
  perform test.ok(r->'poll'->>'question' = 'Wann treffen wir uns?' and r->'poll'->'options' = '["Montag","Dienstag","Mittwoch"]'::jsonb
                  and (r->'poll'->>'multi')::boolean = false, 'Umfrage: Frage und Antworten getrimmt, leere entfernt');
  perform test.ok(r->'message'->>'body' = '📊 Wann treffen wir uns?' and r->'message'->>'user_id' = 'c2000000-0000-0000-0000-000000000002', 'Umfrage: Nachricht „📊 Frage“ vom Ersteller');
  r := public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Was bringt ihr mit?', array['Kuchen', 'Saft', 'Chips'], true);
  insert into t_poll values ('multi', (r->'poll'->>'id')::uuid, (r->'message'->>'id')::bigint);
end $$;
grant select on t_poll to authenticated;
select test.fails($q$select public.create_poll('9d000000-0000-0000-0000-0000000000d1', 'Privat?', '{ja,nein}', false)$q$, 'nur in Gruppen', 'keine Umfrage im Privatchat');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Eine?', '{ja}', false)$q$, 'Mindestens 2', 'mindestens 2 Antworten');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Gleich?', '{Ja, ja}', false)$q$, 'nur einmal', 'keine doppelten Antworten');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Viele?', '{1,2,3,4,5,6,7,8,9,10,11}', false)$q$, 'Höchstens 10', 'höchstens 10 Antworten');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', '   ', '{a,b}', false)$q$, 'Frage', 'Frage nicht leer');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', repeat('x', 201), '{a,b}', false)$q$, 'Frage', 'Frage höchstens 200 Zeichen');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Lang?', array['a', repeat('b', 81)], false)$q$, '80 Zeichen', 'Antwort höchstens 80 Zeichen');
select test.fails($q$insert into public.polls (message_id, room_id, question, options) values (1, '9a000000-0000-0000-0000-0000000000a1', 'x', '{a,b}')$q$, 'permission denied', 'polls nicht direkt beschreibbar');
select test.fails($q$insert into public.poll_votes (poll_id, user_id, option_idx) select id, 'c2000000-0000-0000-0000-000000000002', 0 from t_poll limit 1$q$, 'permission denied', 'poll_votes nicht direkt beschreibbar');

-- Abstimmen
select public.vote_poll((select id from t_poll where k = 'single'), '{1}');
select test.ok(test.n('select 1 from public.poll_votes') = 1, 'quirin: Stimme für Dienstag');
select public.vote_poll((select id from t_poll where k = 'single'), '{2}');
select test.ok((select array_agg(option_idx) from public.poll_votes) = '{2}', 'quirin: Stimme geändert (ersetzt, nicht zusätzlich)');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{0,1}')$q$, 'Nur eine Antwort', 'Einfachauswahl: nur eine Stimme');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{3}')$q$, 'Ungültige Antwort', 'Index außerhalb');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{-1}')$q$, 'Ungültige Antwort', 'negativer Index');
select public.vote_poll((select id from t_poll where k = 'multi'), '{0,2,2}');
select test.ok(test.n($q$select 1 from public.poll_votes where poll_id = (select id from t_poll where k = 'multi')$q$) = 2, 'Mehrfachauswahl: zwei Stimmen, Dubletten zusammengefasst');
select public.vote_poll((select id from t_poll where k = 'multi'), '{}');
select test.ok(test.n($q$select 1 from public.poll_votes where poll_id = (select id from t_poll where k = 'multi')$q$) = 0, 'Stimme zurückziehen');
select public.vote_poll((select id from t_poll where k = 'multi'), '{1}');
reset role;

-- rita stimmt ab, sieht alle Stimmen
set role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-0000-0000-000000000003', false);
select public.vote_poll((select id from t_poll where k = 'single'), '{2}');
select test.ok(test.n('select 1 from public.polls') = 2 and test.n('select 1 from public.poll_votes') = 3, 'rita: sieht beide Umfragen und alle Stimmen');
select test.fails($q$select public.close_poll((select id from t_poll where k = 'single'))$q$, 'Nur wer', 'rita: fremde Umfrage nicht beenden');
select test.fails($q$select public.delete_poll((select id from t_poll where k = 'single'))$q$, 'Nur wer', 'rita: fremde Umfrage nicht löschen');
reset role;

-- sven ist kein Mitglied
set role authenticated;
select set_config('request.jwt.claim.sub', 'c4000000-0000-0000-0000-000000000004', false);
select test.ok(test.n('select 1 from public.polls') = 0 and test.n('select 1 from public.poll_votes') = 0, 'Nicht-Mitglied: sieht keine Umfragen und Stimmen');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{0}')$q$, 'Nicht erlaubt', 'Nicht-Mitglied: nicht abstimmen');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'x', '{a,b}', false)$q$, 'Nicht erlaubt', 'Nicht-Mitglied: keine Umfrage');
select test.fails($q$select public.close_poll((select id from t_poll where k = 'single'))$q$, 'Nicht erlaubt', 'Nicht-Mitglied: nicht beenden');
reset role;

-- quirin (Ersteller) beendet, danach keine Stimmen mehr; wieder öffnen geht
set role authenticated;
select set_config('request.jwt.claim.sub', 'c2000000-0000-0000-0000-000000000002', false);
select test.ok((public.close_poll((select id from t_poll where k = 'single'))->>'closed_at') is not null, 'Ersteller: Umfrage beendet');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{0}')$q$, 'beendet', 'beendet: keine Stimme mehr');
select test.ok((public.close_poll((select id from t_poll where k = 'single'), false)->>'closed_at') is null, 'Ersteller: wieder geöffnet');
reset role;

-- paula (Gruppen-Admin) beendet und löscht die fremde Umfrage
set role authenticated;
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);
select test.ok((public.close_poll((select id from t_poll where k = 'multi'))->>'closed_at') is not null, 'Gruppen-Admin: fremde Umfrage beendet');
select public.delete_poll((select id from t_poll where k = 'multi'));
select test.ok(test.n($q$select 1 from public.messages where id = (select msg from t_poll where k = 'multi')$q$) = 0
  and test.n($q$select 1 from public.polls where id = (select id from t_poll where k = 'multi')$q$) = 0
  and test.n($q$select 1 from public.poll_votes where poll_id = (select id from t_poll where k = 'multi')$q$) = 0, 'Gruppen-Admin: gelöscht mit Nachricht und Stimmen');
reset role;

-- Ersteller löscht über die eigene Nachricht (normales Löschen): Umfrage verschwindet mit
set role authenticated;
select set_config('request.jwt.claim.sub', 'c2000000-0000-0000-0000-000000000002', false);
do $$ declare r jsonb := public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'Weg damit?', '{ja,nein}', false); begin
  delete from public.messages where id = (r->'message'->>'id')::bigint;
  perform test.ok(not exists (select 1 from public.polls where id = (r->'poll'->>'id')::uuid), 'Nachricht gelöscht: Umfrage weg');
end $$;
reset role;

-- ---------- Sperre ----------
update public.profiles set banned_at = now() where id = 'c3000000-0000-0000-0000-000000000003';
set role authenticated;
select set_config('request.jwt.claim.sub', 'c3000000-0000-0000-0000-000000000003', false);
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{0}')$q$, 'gesperrt', 'gesperrt: nicht abstimmen');
select test.fails($q$select public.vote_poll((select id from t_poll where k = 'single'), '{}')$q$, 'gesperrt', 'gesperrt: Stimme nicht ändern');
select test.fails($q$select public.create_poll('9a000000-0000-0000-0000-0000000000a1', 'x', '{a,b}', false)$q$, 'gesperrt', 'gesperrt: keine Umfrage');
select test.fails($q$insert into public.messages (room_id, user_id, body, forwarded) values ('9a000000-0000-0000-0000-0000000000a1', 'c3000000-0000-0000-0000-000000000003', 'weiter', true)$q$, 'gesperrt', 'gesperrt: nicht weiterleiten');
select test.ok(test.n('select 1 from public.polls') = 1, 'gesperrt: darf Umfragen weiter sehen');
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set banned_at = null where id = 'c3000000-0000-0000-0000-000000000003';

-- ---------- Sprachnachrichten und Weiterleiten ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'c1000000-0000-0000-0000-000000000001', false);
insert into public.messages (room_id, user_id, body, media_path, media_type, media_duration, waveform)
  values ('9a000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', '', '9a000000-0000-0000-0000-0000000000a1/a.m4a', 'audio', 12.4, '{0,10,55,100,40}');
select test.ok(test.n($q$select 1 from public.messages where media_duration = 12.4::real and waveform = '{0,10,55,100,40}'$q$) = 1, 'Sprachnachricht mit Dauer und Wellenform');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_path, media_type, waveform) values ('9a000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', '', 'x/b.m4a', 'audio', '{101}')$q$, 'waveform', 'Wellenform: Werte 0 bis 100');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_path, media_type, waveform) values ('9a000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', '', 'x/b.m4a', 'audio', array_fill(1::smallint, array[65]))$q$, 'waveform', 'Wellenform: höchstens 64 Werte');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_path, media_type, media_duration) values ('9a000000-0000-0000-0000-0000000000a1', 'c1000000-0000-0000-0000-000000000001', '', 'x/b.m4a', 'audio', 900)$q$, 'media_duration', 'Dauer höchstens 10 Minuten');
insert into public.messages (room_id, user_id, body, forwarded) values ('9d000000-0000-0000-0000-0000000000d1', 'c1000000-0000-0000-0000-000000000001', 'Weitergeleitet', true);
select test.ok(test.n('select 1 from public.messages where forwarded') = 1 and test.n('select 1 from public.messages where not forwarded') > 0, 'Weiterleiten: Spalte forwarded, Standard false');
select test.fails($q$insert into public.messages (room_id, user_id, body, forwarded) values ('9a000000-0000-0000-0000-0000000000a1', 'c2000000-0000-0000-0000-000000000002', 'x', true)$q$, 'row-level security', 'Weiterleiten nicht im Namen anderer');
reset role;

select test.ok((select count(*) from pg_indexes where indexname = 'messages_room_media') = 1, 'Index für geteilte Medien');

\echo 'ALLE UMFRAGE-PRÜFUNGEN BESTANDEN'
