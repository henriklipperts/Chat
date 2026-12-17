-- Prüfungen für migration-43.sql (Dateien und Videos im Chat, Kontingent, Status-Reste). Läuft nach 76-game-push-tests.sql.
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

insert into auth.users (id, email, raw_user_meta_data) values
  ('43a00000-0000-0000-0000-000000000001', 'fia@files', '{"username":"fiaa"}'),
  ('43a00000-0000-0000-0000-000000000002', 'gus@files', '{"username":"guss"}');
insert into public.rooms (id, kind, name) values ('43b00000-0000-0000-0000-000000000001', 'dm', null);
insert into public.room_members (room_id, user_id) values
  ('43b00000-0000-0000-0000-000000000001', '43a00000-0000-0000-0000-000000000001'),
  ('43b00000-0000-0000-0000-000000000001', '43a00000-0000-0000-0000-000000000002');

-- ---------- Status-Reste geleert (71-status-tests.sql hat inzwischen Status angelegt) ----------
select test.ok((select count(*) from public.status_posts) > 0, 'vorher: Status aus 71-status-tests vorhanden');
\i migration-43.sql
select test.ok((select count(*) from public.status_posts) = 0 and (select count(*) from public.status_views) = 0, 'Status-Tabellen leer (Tabellen bleiben)');
select test.ok(to_regprocedure('public.status_feed()') is not null or to_regclass('public.status_posts') is not null, 'Status-Datenbank bleibt stehen');

-- ---------- Speicher ----------
select test.ok((select file_size_limit from storage.buckets where id = 'chat-media') = 26214400, 'chat-media: 25 MB je Datei');
select test.ok((select allowed_mime_types @> array['video/mp4', 'application/pdf', 'application/octet-stream', 'image/jpeg', 'audio/*'] from storage.buckets where id = 'chat-media'), 'chat-media: Videos, PDF, sonstige Dateien, Fotos, Audio erlaubt');
select test.ok(not (select allowed_mime_types && array['text/html', 'image/svg+xml'] from storage.buckets where id = 'chat-media'), 'chat-media: kein HTML/SVG');

set role authenticated;
select set_config('request.jwt.claim.sub', '43a00000-0000-0000-0000-000000000001', false);

-- ---------- Nachrichten ----------
insert into public.messages (room_id, user_id, body, media_type, media_path, media, client_id) values
  ('43b00000-0000-0000-0000-000000000001', auth.uid(), 'Mein Video', 'video', '43b00000-0000-0000-0000-000000000001/v-1.mp4',
   '[{"p":"43b00000-0000-0000-0000-000000000001/v-1.mp4","w":960,"h":540,"d":12.5,"s":4000000},{"p":"43b00000-0000-0000-0000-000000000001/v-1-poster.jpg","k":"poster"}]',
   '43c00000-0000-0000-0000-000000000001');
select test.ok((select media_type from public.messages where client_id = '43c00000-0000-0000-0000-000000000001') = 'video', 'Video-Nachricht gespeichert');
insert into public.messages (room_id, user_id, body, media_type, media_path, media, client_id) values
  ('43b00000-0000-0000-0000-000000000001', auth.uid(), '', 'file', '43b00000-0000-0000-0000-000000000001/f-1.pdf',
   '[{"p":"43b00000-0000-0000-0000-000000000001/f-1.pdf","n":"Arbeitsblatt.pdf","s":120000,"m":"application/pdf"}]',
   '43c00000-0000-0000-0000-000000000002');
select test.ok((select media->0->>'n' from public.messages where client_id = '43c00000-0000-0000-0000-000000000002') = 'Arbeitsblatt.pdf', 'Datei-Nachricht mit Namen gespeichert');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media_path) values
  ('43b00000-0000-0000-0000-000000000001', auth.uid(), 'x', 'file', '43b00000-0000-0000-0000-000000000001/f-2.pdf')$q$, 'messages_att_media_check', 'Datei ohne media abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('43b00000-0000-0000-0000-000000000001', auth.uid(), 'x', 'exe', '[{"p":"43b00000-0000-0000-0000-000000000001/f-3.exe"}]')$q$, 'messages_media_type_check', 'unbekannte Art abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('43b00000-0000-0000-0000-000000000001', auth.uid(), 'x', 'video', '[{"p":"d0000000-0000-0000-0000-00000000000d/v-x.mp4"}]')$q$, 'Ungültige Fotoliste', 'Video aus fremdem Raum abgelehnt');

-- ---------- Kontingent ----------
select test.ok((public.chat_media_usage()->>'mine_max')::bigint = 157286400, 'chat_media_usage liefert Grenzen');
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/v-gross.mp4', auth.uid(), auth.uid()::text, '{"size": 150000000}');
select test.ok((public.chat_media_usage()->>'mine')::bigint = 150000000, 'eigene Videos/Dateien gezählt');
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/f-noch.pdf', auth.uid(), auth.uid()::text, '{"size": 8000000}');
select test.ok((public.chat_media_usage()->>'mine')::bigint = 158000000, 'unter 150 MB: noch eine Datei erlaubt');
select test.fails($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/f-zuviel.pdf', auth.uid(), auth.uid()::text, '{"size": 1000}')$q$, 'row-level security', 'über 150 MB: keine weitere Datei');
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/foto.jpg', auth.uid(), auth.uid()::text, '{"size": 300000}');
select test.ok(true, 'Fotos zählen nicht zum Kontingent');
-- Andere Person: eigenes Kontingent frei, aber gesamter Speicher fast voll
select set_config('request.jwt.claim.sub', '43a00000-0000-0000-0000-000000000002', false);
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/v-gus.mp4', auth.uid(), auth.uid()::text, '{"size": 1000}');
select test.ok(true, 'andere Person: eigenes Kontingent frei');
reset role;
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values ('chat-media', '43b00000-0000-0000-0000-000000000001/riesig.bin', null, null, '{"size": 900000000}');
set role authenticated;
select test.fails($q$insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/v-gus2.mp4', auth.uid(), auth.uid()::text, '{"size": 1000}')$q$, 'row-level security', 'Speicher fast voll: kein neues Video');
insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values
  ('chat-media', '43b00000-0000-0000-0000-000000000001/foto2.jpg', auth.uid(), auth.uid()::text, '{"size": 1000}');
select test.ok(true, 'Speicher fast voll: Fotos gehen weiter');
reset role;
delete from storage.objects where name like '43b00000-0000-0000-0000-000000000001/%';
set role anon;
select test.fails('select public.chat_media_usage()', 'permission denied', 'anon: chat_media_usage');
reset role;
