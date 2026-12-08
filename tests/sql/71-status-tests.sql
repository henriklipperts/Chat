-- Prüfungen für migration-37.sql (Status wie bei WhatsApp). Eigene IDs 37a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('37a00000-0000-0000-0000-000000000001', 'a@status', '{"username":"sp_ada"}'),
  ('37a00000-0000-0000-0000-000000000002', 'b@status', '{"username":"sp_ben"}'),
  ('37a00000-0000-0000-0000-000000000003', 'c@status', '{"username":"sp_cem"}'),
  ('37a00000-0000-0000-0000-000000000004', 'd@status', '{"username":"sp_dan"}'),
  ('37a00000-0000-0000-0000-000000000005', 'e@status', '{"username":"sp_eva"}'),
  ('37a00000-0000-0000-0000-00000000000a', 'adm@status', '{"username":"sp_adm"}');
insert into public.site_admins (user_id) values ('37a00000-0000-0000-0000-00000000000a') on conflict do nothing;
-- private Gruppe ada + ben = Kontakte; cem, dan, eva sind keine Kontakte von ada
insert into public.rooms (id, name, kind, is_public) values ('37a10000-0000-0000-0000-000000000001', 'Status AB', 'group', false);
insert into public.room_members (room_id, user_id) values
  ('37a10000-0000-0000-0000-000000000001', '37a00000-0000-0000-0000-000000000001'),
  ('37a10000-0000-0000-0000-000000000001', '37a00000-0000-0000-0000-000000000002');

create temp table st (k text primary key, v text);
grant all on st to authenticated;
create function test.st(text) returns text language sql as $$ select v from st where k = $1 $$;
grant execute on function test.st(text) to authenticated;
create function test.feed_has(p_id text) returns boolean language sql as $$
  select exists (select 1 from jsonb_array_elements(public.status_feed()->'items') i where i->>'id' = p_id) $$;
grant execute on function test.feed_has(text) to authenticated;

set role authenticated;
-- 1) ada postet einen Text-Status
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
insert into st values ('s1', public.status_post('{"kind":"text","body":"  Hallo Klasse!  ","bg":3,"font":1}')->>'id');
select test.ok((public.status_feed()->'items'->0->>'body') = 'Hallo Klasse!', 'eigener Status im Feed, Leerzeichen entfernt');
select test.ok((public.status_feed()->'items'->0->>'views')::int = 0, 'eigener Status: 0 Aufrufe');
select test.ok((public.status_feed()->>'policy') = 'all', 'Standard: Alle sehen meinen Status');
select test.fails($$select * from public.status_posts$$, 'permission denied', 'Tabelle nicht direkt lesbar');
select test.fails($$insert into public.status_posts (user_id, kind, body) values (auth.uid(), 'text', 'x')$$, 'permission denied', 'Tabelle nicht direkt beschreibbar');
select test.fails($$select public.status_post('{"kind":"text","body":"   "}')$$, 'Schreib etwas', 'leerer Text abgelehnt');
select test.fails($$select public.status_post(jsonb_build_object('kind', 'text', 'body', repeat('x', 701)))$$, '700', 'zu langer Text abgelehnt');
select test.fails($$select public.status_post('{"kind":"video"}')$$, 'Ungültiger Status', 'unbekannte Art abgelehnt');
select test.fails($$select public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000002/abcdefgh.jpg"}')$$, 'Ungültiges Foto', 'Foto aus fremdem Ordner abgelehnt');
select test.fails($$select public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000001/../x.jpg"}')$$, 'Ungültiges Foto', 'Pfad mit .. abgelehnt');
select test.fails($$select public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000001/fehltnoch.jpg"}')$$, 'nicht gefunden', 'Foto, das nicht hochgeladen ist, abgelehnt');

-- 2) Foto hochladen (Speicherregeln) und posten
insert into storage.objects (bucket_id, name, owner, owner_id) values ('status', '37a00000-0000-0000-0000-000000000001/foto0001.jpg', auth.uid(), auth.uid()::text);
select test.fails($$insert into storage.objects (bucket_id, name) values ('status', '37a00000-0000-0000-0000-000000000002/fremd001.jpg')$$, 'row-level security', 'kein Upload in fremden Ordner');
select test.fails($$insert into storage.objects (bucket_id, name) values ('status', '37a00000-0000-0000-0000-000000000001/x.png')$$, 'row-level security', 'nur .jpg mit passendem Namen');
insert into st values ('s2', public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000001/foto0001.jpg","w":720,"h":1280,"body":"Ausflug"}')->>'id');
select test.ok((select count(*) = 2 from jsonb_array_elements(public.status_feed()->'items')), 'zwei eigene Status');
select test.fails($$select public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000001/foto0001.jpg"}')$$, 'schon verwendet', 'dasselbe Foto nur einmal');

-- 3) ben (Kontakt) und cem (kein Kontakt) sehen beide alles; Fotos nur für Berechtigte
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
select test.ok(test.feed_has(test.st('s1')) and test.feed_has(test.st('s2')), 'ben sieht beide Status');
select test.ok((select (i->>'seen')::boolean = false from jsonb_array_elements(public.status_feed()->'items') i where i->>'id' = test.st('s1')), 'noch nicht gesehen');
select test.ok((select (i->'views') = 'null'::jsonb from jsonb_array_elements(public.status_feed()->'items') i where i->>'id' = test.st('s1')), 'fremde Aufrufzahl bleibt verborgen');
select test.ok(test.n($$select 1 from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/foto0001.jpg'$$) = 1, 'ben darf das Foto laden');
select test.ok(test.del($$delete from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/foto0001.jpg'$$) = 0, 'ben darf ein aktuelles Foto nicht löschen');
select public.status_seen(test.st('s1')::uuid);
select public.status_seen(test.st('s1')::uuid);
select test.ok((select (i->>'seen')::boolean from jsonb_array_elements(public.status_feed()->'items') i where i->>'id' = test.st('s1')), 'jetzt gesehen');
select test.ok(jsonb_array_length(public.status_viewers(test.st('s1')::uuid)) = 0, 'ben sieht keine Aufrufliste fremder Status');
select test.fails($$select public.status_delete(test.st('s1')::uuid)$$, 'Nicht erlaubt', 'ben kann adas Status nicht löschen');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000003', false);
select test.ok(test.feed_has(test.st('s1')), 'cem (kein Kontakt) sieht den Status bei „Alle“');
select public.status_seen(test.st('s1')::uuid);

select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
select public.status_seen(test.st('s1')::uuid);
select test.ok((select (i->>'views')::int = 2 from jsonb_array_elements(public.status_feed()->'items') i where i->>'id' = test.st('s1')), 'ada sieht 2 Aufrufe (eigene zählen nicht, doppelt zählt einmal)');
select test.ok((select array_agg(x->>'user_id' order by x->>'user_id') from jsonb_array_elements(public.status_viewers(test.st('s1')::uuid)) x)
               = array['37a00000-0000-0000-0000-000000000002', '37a00000-0000-0000-0000-000000000003'], 'Aufrufliste: ben und cem');

-- 4) Nur Kontakte
select public.status_set_policy('contacts');
select test.fails($$select public.status_set_policy('freunde')$$, 'Ungültige', 'nur gültige Werte');
select test.ok((public.status_feed()->>'policy') = 'contacts', 'Einstellung gespeichert');
select test.ok((public.my_privacy()->>'policy') = 'all', '„Wer darf mich anschreiben?“ bleibt unverändert');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000003', false);
select test.ok(not test.feed_has(test.st('s1')), 'Nur Kontakte: cem sieht ihn nicht mehr');
select test.ok(test.n($$select 1 from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/foto0001.jpg'$$) = 0, 'und bekommt das Foto nicht');
select public.status_seen(test.st('s2')::uuid);
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
select test.ok(test.feed_has(test.st('s1')), 'Nur Kontakte: ben sieht ihn weiter');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
select test.ok(jsonb_array_length(public.status_viewers(test.st('s2')::uuid)) = 0, 'unsichtbarer Status zählt keinen Aufruf');
select public.status_set_policy('all');

-- 5) Blockieren in beide Richtungen
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000004', false);
insert into st values ('s4', public.status_post('{"kind":"text","body":"dan hier"}')->>'id');
select public.block_user('37a00000-0000-0000-0000-000000000001');
select test.ok(not test.feed_has(test.st('s1')), 'dan hat ada blockiert: sieht adas Status nicht');
select test.ok(test.n($$select 1 from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/foto0001.jpg'$$) = 0, 'und adas Foto nicht');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
select test.ok(not test.feed_has(test.st('s4')), 'ada sieht dans Status nicht (blockiert)');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
select test.ok(test.feed_has(test.st('s4')), 'ben sieht dans Status');

-- 6) Gesperrte Konten
reset role;
update public.profiles set banned_at = now() where id = '37a00000-0000-0000-0000-000000000004';
set role authenticated;
select test.ok(not test.feed_has(test.st('s4')), 'Status gesperrter Konten unsichtbar');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000004', false);
select test.fails($$select public.status_post('{"kind":"text","body":"x"}')$$, 'gesperrt', 'gesperrt: kein neuer Status');
select set_config('request.jwt.claim.sub', '', false);
reset role;
update public.profiles set banned_at = null where id = '37a00000-0000-0000-0000-000000000004';
set role authenticated;

-- 7) Grenzen: 10 in 10 Minuten
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000005', false);
select public.status_post(jsonb_build_object('kind', 'text', 'body', 'eva ' || g)) from generate_series(1, 10) g;
select test.fails($$select public.status_post('{"kind":"text","body":"elf"}')$$, 'Zu viele', 'höchstens 10 in 10 Minuten');

-- 8) Admin entfernt einen Status, danach darf er die Datei löschen
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-00000000000a', false);
select test.ok(public.status_delete(test.st('s2')::uuid) = '37a00000-0000-0000-0000-000000000001/foto0001.jpg', 'Admin löscht Fotostatus, bekommt den Pfad');
select test.ok(test.del($$delete from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/foto0001.jpg'$$) = 1, 'Admin löscht die Datei');
reset role;
select test.ok((select count(*) = 1 from public.admin_audit_log where action = 'status_delete' and target_id = '37a00000-0000-0000-0000-000000000001'), 'im Protokoll');
set role authenticated;

-- 9) Ablauf und Aufräumen
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
insert into storage.objects (bucket_id, name, owner, owner_id) values ('status', '37a00000-0000-0000-0000-000000000001/foto0002.jpg', auth.uid(), auth.uid()::text);
insert into st values ('s5', public.status_post('{"kind":"photo","photo":"37a00000-0000-0000-0000-000000000001/foto0002.jpg"}')->>'id');
reset role;
-- 25 Stunden später: Status abgelaufen, Datei alt; dazu eine liegengebliebene Datei ohne Status
update public.status_posts set expires_at = now() - interval '1 hour', created_at = now() - interval '25 hours' where id = (select v from st where k = 's5')::uuid;
update storage.objects set created_at = now() - interval '25 hours' where name = '37a00000-0000-0000-0000-000000000001/foto0002.jpg';
insert into storage.objects (bucket_id, name, created_at) values ('status', '37a00000-0000-0000-0000-000000000001/halbfertig.jpg', now() - interval '30 hours');
insert into storage.objects (bucket_id, name, created_at) values ('status', '37a00000-0000-0000-0000-000000000001/frisch01.jpg', now() - interval '1 hour');
set role authenticated;
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
select test.ok(not test.feed_has(test.st('s5')), 'abgelaufener Status unsichtbar');
select test.ok(test.del($$delete from storage.objects where bucket_id = 'status' and name = '37a00000-0000-0000-0000-000000000001/frisch01.jpg'$$) = 0, 'frische fremde Datei nicht löschbar');
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000004', false);
select test.ok(cardinality(public.status_cleanup()) = 0, 'dan (blockiert) bekommt adas Dateien nicht zum Löschen');
reset role;
select test.ok((select count(*) = 0 from public.status_posts where id = (select v from st where k = 's5')::uuid), 'abgelaufener Status trotzdem aus der Datenbank gelöscht');
set role authenticated;
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
insert into st select 'clean', array_to_string(public.status_cleanup(), ',');
select test.ok(test.st('clean') like '%foto0002.jpg%' and test.st('clean') like '%halbfertig.jpg%' and test.st('clean') not like '%frisch01%', 'ben räumt alte Dateien auf: ' || test.st('clean'));
select test.ok(test.del($$delete from storage.objects where bucket_id = 'status' and name in ('37a00000-0000-0000-0000-000000000001/foto0002.jpg', '37a00000-0000-0000-0000-000000000001/halbfertig.jpg')$$) = 2, 'und darf sie löschen');

-- 10) Antwort als Privatnachricht mit Zitat
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000002', false);
insert into public.messages (room_id, user_id, body, status_ref) values ('37a10000-0000-0000-0000-000000000001', auth.uid(), 'Cool!',
  jsonb_build_object('o', '37a00000-0000-0000-0000-000000000001', 'k', 'text', 't', 'Hallo Klasse!', 'bg', 3));
select test.ok(true, 'Nachricht mit Status-Zitat');
select test.fails($$insert into public.messages (room_id, user_id, body, status_ref) values ('37a10000-0000-0000-0000-000000000001', auth.uid(), 'x', jsonb_build_object('t', repeat('x', 700)))$$, 'status_ref', 'zu großes Zitat abgelehnt');

-- 11) eigener Status löschen
select set_config('request.jwt.claim.sub', '37a00000-0000-0000-0000-000000000001', false);
select test.ok(public.status_delete(test.st('s1')::uuid) is null, 'eigenen Text-Status löschen');
select test.ok(not test.feed_has(test.st('s1')), 'weg');
reset role;
select test.ok((select count(*) = 0 from public.status_views where status_id = (select v from st where k = 's1')::uuid), 'Aufrufe mit gelöscht');
