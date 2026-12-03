-- Prüfungen für migration-18.sql (Sicherheits-Fixes, Zustimmung, Melden, Export, Konto löschen).
-- Läuft nach den anderen Prüfungen (nutzt die Hilfen test.ok/test.fails aus 10-admin-tests.sql). Eigene IDs 18…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('18000000-0000-0000-0000-000000000001', 'r1@legal', '{"username":"lg_rita","legal_version":"2026-12-03","age_group":"16+"}'),
  ('18000000-0000-0000-0000-000000000002', 'r2@legal', '{"username":"lg_sam","legal_version":"2026-12-03","age_group":"13-15","parent_consent":true}'),
  ('18000000-0000-0000-0000-000000000003', 'r3@legal', '{"username":"lg_tom"}'),
  ('18000000-0000-0000-0000-000000000004', 'r4@legal', '{"username":"lg_uma","legal_version":"2026-12-03","age_group":"13-15"}'),
  ('18000000-0000-0000-0000-00000000000a', 'ra@legal', '{"username":"lg_admin"}');
insert into public.site_admins (user_id) values ('18000000-0000-0000-0000-00000000000a');
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('18a00000-0000-0000-0000-00000000000a', 'Legal-Gruppe', 'group', false, '18000000-0000-0000-0000-000000000001'),
  ('18d00000-0000-0000-0000-00000000000d', null, 'dm', false, '18000000-0000-0000-0000-000000000001'),
  ('18e00000-0000-0000-0000-00000000000e', null, 'dm', false, '18000000-0000-0000-0000-000000000002');
insert into public.room_members (room_id, user_id, role) values
  ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000001', 'admin'),
  ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000002', 'member'),
  ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000003', 'member'),
  ('18d00000-0000-0000-0000-00000000000d', '18000000-0000-0000-0000-000000000001', 'member'),
  ('18d00000-0000-0000-0000-00000000000d', '18000000-0000-0000-0000-000000000002', 'member'),
  ('18e00000-0000-0000-0000-00000000000e', '18000000-0000-0000-0000-000000000002', 'member'),
  ('18e00000-0000-0000-0000-00000000000e', '18000000-0000-0000-0000-000000000004', 'member');
insert into public.messages (id, room_id, user_id, body, media_path, media_type) overriding system value values
  (18001, '18d00000-0000-0000-0000-00000000000d', '18000000-0000-0000-0000-000000000002', 'LG-DM-BELEIDIGUNG', null, null),
  (18002, '18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000003', 'LG-Gruppe hallo', null, null),
  (18003, '18e00000-0000-0000-0000-00000000000e', '18000000-0000-0000-0000-000000000004', 'LG-ANDERER-DM', null, null),
  (18004, '18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000001', 'LG-von-rita', null, null);
insert into public.sounds (id, name, emoji, category, path, mime, size_bytes, duration_ms, created_by) values
  ('18500000-0000-0000-0000-000000000001', 'LG Tröte', '📯', 'lustig', '18000000-0000-0000-0000-000000000002/t.m4a', 'audio/mp4', 1000, 1000, '18000000-0000-0000-0000-000000000002');
insert into storage.objects (bucket_id, name, owner, owner_id) values
  ('chat-media', '18d00000-0000-0000-0000-00000000000d/sam-foto.jpg', '18000000-0000-0000-0000-000000000002', '18000000-0000-0000-0000-000000000002'),
  ('sounds', '18000000-0000-0000-0000-000000000002/t.m4a', '18000000-0000-0000-0000-000000000002', '18000000-0000-0000-0000-000000000002'),
  ('avatars', '18000000-0000-0000-0000-000000000002/a.jpg', null, null),
  ('avatars', 'groups/18a00000-0000-0000-0000-00000000000a/g.jpg', '18000000-0000-0000-0000-000000000002', '18000000-0000-0000-0000-000000000002'),
  ('chat-media', '18d00000-0000-0000-0000-00000000000d/rita-foto.jpg', '18000000-0000-0000-0000-000000000001', '18000000-0000-0000-0000-000000000001');

-- ---------- 1. Mitgliedschaft: keine Selbstbeförderung, kein Umzug in fremde Chats ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000003', false);
select test.fails($$update public.room_members set role = 'admin' where user_id = auth.uid() and room_id = '18a00000-0000-0000-0000-00000000000a'$$,
  'permission denied', 'Mitglied kann sich nicht selbst zum Gruppen-Admin machen');
select test.fails($$update public.room_members set room_id = '18d00000-0000-0000-0000-00000000000d' where user_id = auth.uid()$$,
  'permission denied', 'Mitgliedszeile lässt sich nicht in einen fremden Privatchat verschieben');
select test.ok((select count(*) = 0 from public.messages where room_id = '18d00000-0000-0000-0000-00000000000d'), 'fremder Privatchat bleibt unlesbar');
select test.ok(test.del($$update public.room_members set last_read = now() where user_id = auth.uid() and room_id = '18a00000-0000-0000-0000-00000000000a'$$) = 1,
  '„zuletzt gelesen“ bleibt änderbar');
select test.fails($$insert into public.room_members (room_id, user_id) values ('18e00000-0000-0000-0000-00000000000e', auth.uid())$$,
  'permission denied', 'kein direktes Eintragen in Chats');

-- ---------- 2. Nachrichten: nur Text änderbar, Zeit vom Server, Spam-Bremse ----------
select test.fails($$update public.messages set created_at = now() + interval '10 years' where id = 18002$$, 'permission denied', 'Zeitstempel nicht änderbar');
select test.fails($$update public.messages set room_id = '18e00000-0000-0000-0000-00000000000e' where id = 18002$$, 'permission denied', 'Raum nicht änderbar');
select test.fails($$update public.messages set media_path = '18e00000-0000-0000-0000-00000000000e/x.jpg' where id = 18002$$, 'permission denied', 'Medienpfad nicht änderbar');
select test.ok(test.del($$update public.messages set body = 'LG-Gruppe hallo (bearbeitet)', edited_at = now() where id = 18002$$) = 1, 'Text bleibt bearbeitbar');
insert into public.messages (room_id, user_id, body, created_at) values
  ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000003', 'LG-Zukunft', now() + interval '5 years');
select test.ok((select created_at < now() + interval '1 minute' from public.messages where body = 'LG-Zukunft'), 'Zeitstempel beim Senden setzt der Server');
do $$
begin
  for i in 1..58 loop
    insert into public.messages (room_id, user_id, body) values ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000003', 'LG-Spam ' || i);
  end loop;
end $$;
select test.fails($$insert into public.messages (room_id, user_id, body) values ('18a00000-0000-0000-0000-00000000000a', '18000000-0000-0000-0000-000000000003', 'LG-Spam zu viel')$$,
  'Zu viele Nachrichten', 'Spam-Bremse: höchstens 60 Nachrichten pro Minute');
reset role;
delete from public.messages where body like 'LG-Spam%' or body = 'LG-Zukunft';

-- ---------- 3. Rechte für nicht Angemeldete und Funktionen ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails($$select count(*) from public.messages$$, 'permission denied', 'anon: keine Tabelle lesbar');
select test.fails($$select count(*) from public.profiles$$, 'permission denied', 'anon: keine Profile');
select test.fails($$select public.create_group('x', true, array[]::text[])$$, 'permission denied', 'anon: create_group gesperrt');
select test.fails($$select public.start_dm('lg_rita')$$, 'permission denied', 'anon: start_dm gesperrt');
select test.fails($$select public.join_room('00000000-0000-0000-0000-000000000001')$$, 'permission denied', 'anon: join_room gesperrt');
select test.ok(public.username_free('lg_neu_frei'), 'anon: Benutzername-Prüfung geht weiter');
reset role;
select test.ok((select bool_and(has_function_privilege('authenticated', f, 'execute')) from unnest(array[
  'public.is_member(uuid)', 'public.create_group(text,boolean,text[])', 'public.start_dm(text)', 'public.join_by_code(text)',
  'public.vote_poll(uuid,integer[])', 'public.call_start(uuid)', 'public.chess_move(uuid,integer,integer,text)', 'public.game_move(uuid,integer)',
  'public.admin_stats()', 'public.save_push_subscription(text,text,text)', 'public.set_username(text)', 'public.update_group(uuid,text,text,boolean)',
  'public.report_content(text,text,text)', 'public.accept_terms(text,text,boolean)', 'public.export_my_data()', 'public.delete_my_account(text)']::regprocedure[]) f),
  'angemeldete Nutzer behalten alle App-Funktionen');
select test.ok(not has_function_privilege('authenticated', 'public.admin_log(text,text,text,jsonb)', 'execute'), 'interne Funktionen bleiben gesperrt');
select test.ok(not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')),
  'kein TRUNCATE/TRIGGER/REFERENCES für App-Rollen');
select test.ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  'RLS auf jeder Tabelle');
select test.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
  and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'jede SECURITY DEFINER-Funktion hat einen festen search_path');
select test.ok((select 'image/svg+xml' <> all(allowed_mime_types) and 'image/jpeg' = any(allowed_mime_types) from storage.buckets where id = 'chat-media'), 'Medien: nur Bilder und Audio');
select test.ok((select allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif'] from storage.buckets where id = 'avatars'), 'Profilbilder: nur Bildformate');

-- ---------- 4. Zustimmung ----------
select test.ok((select count(*) = 1 and bool_and(version = '2026-12-03' and age_group = '16+') from public.legal_consents where user_id = '18000000-0000-0000-0000-000000000001'), 'Registrierung speichert Zustimmung');
select test.ok((select parent_consent from public.legal_consents where user_id = '18000000-0000-0000-0000-000000000002'), 'Registrierung 13–15 mit Eltern-Zustimmung');
select test.ok(not exists (select 1 from public.legal_consents where user_id in ('18000000-0000-0000-0000-000000000003', '18000000-0000-0000-0000-000000000004')),
  'ohne (gültige) Angaben keine Zustimmung gespeichert');
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000003', false);
select test.ok(public.legal_status() is null, 'legal_status: noch keine Zustimmung');
select test.fails($$select public.accept_terms('2026-12-03', '13-15', false)$$, 'Eltern', 'unter 16 ohne Eltern-Zustimmung abgelehnt');
select test.fails($$select public.accept_terms('2026-12-03', '12', true)$$, 'Alter', 'ungültige Altersangabe abgelehnt');
select test.ok(public.accept_terms('2026-12-03', '16+', false) is not null, 'Zustimmung nachträglich');
select test.ok(public.legal_status()->>'version' = '2026-12-03', 'legal_status liefert die Version');
select test.ok((select count(*) = 1 from public.legal_consents), 'nur eigene Zustimmungen sichtbar');
select test.fails($$insert into public.legal_consents (user_id, version, age_group) values (auth.uid(), 'x', '16+')$$, 'permission denied', 'kein direktes Schreiben');

-- ---------- 5. Melden ----------
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000001', false);
select test.ok(public.report_content('message', '18001', 'Beleidigung') = 'ok', 'Nachricht aus Privatchat melden');
select test.ok(public.report_content('message', '18001', 'nochmal') = 'schon', 'doppelte Meldung wird erkannt');
select test.fails($$select public.report_content('message', '18003', null)$$, 'nicht gefunden', 'fremden Chat kann man nicht melden (kein Mitglied)');
select test.fails($$select public.report_content('message', '18004', null)$$, 'Eigene', 'eigene Nachricht nicht meldbar');
select test.ok(public.report_content('message', '18002', 'Spam') = 'ok', 'Gruppennachricht melden');
select test.ok(public.report_content('sound', '18500000-0000-0000-0000-000000000001', 'Unangemessen') = 'ok', 'Sound melden');
select test.ok(public.report_content('user', '18000000-0000-0000-0000-000000000002', 'Mobbing') = 'ok', 'Nutzer melden');
select test.fails($$select public.report_content('user', '18000000-0000-0000-0000-000000000001', null)$$, 'selbst', 'sich selbst nicht meldbar');
select test.fails($$select public.report_content('message', '1; drop table x', null)$$, 'nicht gefunden', 'ungültige ID');
select test.fails($$select count(*) from public.reports$$, 'permission denied', 'Meldungen nicht direkt lesbar');
select test.fails($$select public.admin_list_reports(true, 50, 0)$$, 'Nicht erlaubt', 'Nicht-Admin sieht keine Meldungen');
reset role;
select test.ok((select snapshot = 'LG-DM-BELEIDIGUNG' and room_kind = 'dm' from public.reports where kind = 'message' and target = '18001'), 'Meldung enthält den gemeldeten Text');
-- Grenze: 20 Meldungen pro Stunde
insert into public.reports (reporter_id, kind, target, snapshot)
  select '18000000-0000-0000-0000-000000000003', 'user', 'dummy-' || g, 'x' from generate_series(1, 20) g;
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000003', false);
select test.fails($$select public.report_content('user', '18000000-0000-0000-0000-000000000002', null)$$, 'Zu viele Meldungen', 'höchstens 20 Meldungen pro Stunde');
reset role;
delete from public.reports where target like 'dummy-%';

-- Admin-Ansicht
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-00000000000a', false);
select test.ok((select (r->>'total')::int >= 4 from (select public.admin_list_reports(true, 100, 0) r) x), 'Admin sieht offene Meldungen');
select test.ok((select bool_and(i->>'room_name' is null) from jsonb_array_elements(public.admin_list_reports(true, 100, 0)->'items') i where i->>'room_kind' = 'dm'),
  'Privatchat-Meldung ohne Chatnamen');
select test.ok((select count(*) = 1 from jsonb_array_elements(public.admin_list_reports(true, 100, 0)->'items') i where i->>'snapshot' = 'LG-DM-BELEIDIGUNG'), 'Admin sieht nur den gemeldeten Text');
select test.fails($$select public.admin_get_messages('18d00000-0000-0000-0000-00000000000d', null, 50)$$, 'Privatchat', 'Privatchat bleibt für Admin unlesbar');
select test.ok((select public.admin_resolve_report((i->>'id')::bigint, true)->>'kind' = 'message' from jsonb_array_elements(public.admin_list_reports(true, 100, 0)->'items') i
  where i->>'kind' = 'message' and i->>'target' = '18001'), 'gemeldete DM-Nachricht löschen');
reset role;
select test.ok(not exists (select 1 from public.messages where id = 18001), 'gemeldete Nachricht ist gelöscht');
select test.ok(exists (select 1 from public.messages where id = 18003), 'andere Privatchats unberührt');
select test.ok((select resolved_at is not null and action = 'delete' from public.reports where kind = 'message' and target = '18001'), 'Meldung erledigt');
select test.ok((select action = 'delete_reported' from public.admin_audit_log order by id desc limit 1), 'im Admin-Protokoll');
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.admin_resolve_report((select (i->>'id')::bigint from jsonb_array_elements(public.admin_list_reports(true, 100, 0)->'items') i where i->>'kind' = 'user' and i->>'src' = 'r' limit 1), true)$$,
  'Reiter', 'Nutzer-Meldung: Löschen nicht möglich');
reset role;

-- ---------- 6. Export ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000001', false);
select test.ok((select x->'konto'->>'email' = 'r1@legal' and jsonb_array_length(x->'nachrichten') = 1 and x->'nachrichten'->0->>'text' = 'LG-von-rita'
  and jsonb_array_length(x->'zustimmungen') = 1 from (select public.export_my_data() x) s), 'Export: eigene Daten, keine fremden Nachrichten');
select test.ok((select jsonb_array_length(public.my_storage_files()) = 1), 'eigene Dateien: nur die eigenen');

-- ---------- 7. Konto löschen ----------
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.delete_my_account('lg_admin')$$, 'Site-Admins', 'Site-Admin löscht sich nicht versehentlich');
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000002', false);
select test.ok((select count(*) = 3 from jsonb_array_elements(public.my_storage_files()) f where f->>'name' not like 'groups/%'), 'Dateien vor dem Löschen: Foto, Sound, Profilbild (ohne Gruppenbild)');
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.delete_my_account('falsch')$$, 'stimmt nicht', 'Bestätigung mit falschem Namen abgelehnt');
select public.delete_my_account('LG_RITA');   -- Name ohne Groß-/Kleinschreibung
reset role;
select test.ok(not exists (select 1 from auth.users where id = '18000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.profiles where id = '18000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.messages where user_id = '18000000-0000-0000-0000-000000000001')
  and not exists (select 1 from public.legal_consents where user_id = '18000000-0000-0000-0000-000000000001'), 'Anmeldung, Profil, Nachrichten und Zustimmung weg');
select test.ok((select role = 'admin' from public.room_members where room_id = '18a00000-0000-0000-0000-00000000000a' and user_id = '18000000-0000-0000-0000-000000000002'),
  'Gruppe bekommt neuen Admin');
select test.ok((select reporter_id is null from public.reports where kind = 'sound' limit 1), 'Meldungen bleiben (ohne Meldenden)');
-- Sounds werden mitgelöscht
set role authenticated;
select set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-000000000002', false);
select public.delete_my_account('lg_sam');
reset role;
select test.ok(not exists (select 1 from public.sounds where id = '18500000-0000-0000-0000-000000000001'), 'eigene Sounds gelöscht');

-- ---------- Regression: Nach migration-18 müssen Mitglieder ihre Gruppen, Mitglieder und Nachrichten noch sehen ----------
insert into auth.users (id, email, raw_user_meta_data) values ('18000000-0000-0000-0000-0000000000f1', 'rf@legal', '{"username":"lg_vis"}');
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('18f00000-0000-0000-0000-0000000000f1', 'Sichtbar', 'group', false, '18000000-0000-0000-0000-0000000000f1');
insert into public.room_members (room_id, user_id, role) values ('18f00000-0000-0000-0000-0000000000f1', '18000000-0000-0000-0000-0000000000f1', 'admin');
insert into public.messages (room_id, user_id, body) values ('18f00000-0000-0000-0000-0000000000f1', '18000000-0000-0000-0000-0000000000f1', 'sichtbar?');
do $$
declare r int; m int; n int;
begin
  perform set_config('request.jwt.claim.sub', '18000000-0000-0000-0000-0000000000f1', true);
  set local role authenticated;
  select count(*) into r from public.rooms where id = '18f00000-0000-0000-0000-0000000000f1';
  select count(*) into m from public.room_members where room_id = '18f00000-0000-0000-0000-0000000000f1';
  select count(*) into n from public.messages where room_id = '18f00000-0000-0000-0000-0000000000f1';
  reset role;
  if r <> 1 or m <> 1 or n <> 1 then
    raise exception 'Mitglied sieht eigene Gruppe nicht mehr (rooms %, members %, messages %)', r, m, n;
  end if;
  raise notice 'ok: Mitglied sieht Gruppe, Mitglieder und Nachrichten';
end $$;
