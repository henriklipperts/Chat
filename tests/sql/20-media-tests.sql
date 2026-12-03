-- Prüfungen für migration-12.sql (mehrere Fotos, client_id, eigene Uploads löschen, Ungelesen-Zähler).
-- Läuft nach 10-admin-tests.sql (nutzt dessen Hilfsfunktionen test.* und Nutzer).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- Frische Gruppe H mit alice und bob
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('7b000000-0000-0000-0000-00000000000b', 'Fotogruppe', 'group', false, '10000000-0000-0000-0000-000000000001');
insert into public.room_members (room_id, user_id, role, last_read) values
  ('7b000000-0000-0000-0000-00000000000b', '10000000-0000-0000-0000-000000000001', 'admin', now() - interval '1 day'),
  ('7b000000-0000-0000-0000-00000000000b', '20000000-0000-0000-0000-000000000002', 'member', now() - interval '1 day');
insert into storage.objects (bucket_id, name, owner, owner_id) values
  ('chat-media', '7b000000-0000-0000-0000-00000000000b/a.jpg', '10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('chat-media', '7b000000-0000-0000-0000-00000000000b/b.jpg', '20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002');

set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
-- Nachricht mit drei Fotos und Text
insert into public.messages (room_id, user_id, body, media_path, media_type, media, client_id) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'Ausflug', '7b000000-0000-0000-0000-00000000000b/a.jpg', 'image',
   '[{"p":"7b000000-0000-0000-0000-00000000000b/a.jpg","w":1600,"h":1200},{"p":"7b000000-0000-0000-0000-00000000000b/c.jpg","w":900,"h":1600},{"p":"7b000000-0000-0000-0000-00000000000b/d.jpg","w":1600,"h":900}]',
   'c0000000-0000-0000-0000-000000000001');
select test.ok((select jsonb_array_length(media) from public.messages where client_id = 'c0000000-0000-0000-0000-000000000001') = 3, 'Nachricht mit 3 Fotos und Text');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_path, media_type, client_id) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'nochmal', null, null, 'c0000000-0000-0000-0000-000000000001')$q$, 'duplicate key', 'gleiche client_id: kein Duplikat');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'x', 'image', (select jsonb_agg(jsonb_build_object('p', '7b000000-0000-0000-0000-00000000000b/' || i || '.jpg')) from generate_series(1, 11) i))$q$,
  'messages_media_check', 'mehr als 10 Fotos abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'x', 'image', '[]')$q$, 'messages_media_check', 'leere Fotoliste abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'x', 'image', '[{"p":"d0000000-0000-0000-0000-00000000000d/geheim-dm-datei.jpg"}]')$q$, 'Ungültige Fotoliste', 'Foto aus fremdem Raum abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'x', 'image', '[{"p":"7b000000-0000-0000-0000-00000000000b/../d0000000/x.jpg"}]')$q$, 'Ungültige Fotoliste', 'Pfad mit .. abgelehnt');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, media) values
  ('7b000000-0000-0000-0000-00000000000b', auth.uid(), 'x', 'image', '["7b000000-0000-0000-0000-00000000000b/a.jpg"]')$q$, 'Ungültige Fotoliste', 'Eintrag ohne Objekt abgelehnt');
select test.fails($q$update public.messages set media = '[{"p":"d0000000-0000-0000-0000-00000000000d/x.jpg"}]' where client_id = 'c0000000-0000-0000-0000-000000000001'$q$, 'permission denied', 'Fotoliste nicht änderbar (seit migration-18 nur Text änderbar)');

-- Eigene Uploads löschen: nur die eigenen
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'chat-media' and name = '7b000000-0000-0000-0000-00000000000b/b.jpg'$q$) = 0, 'fremden Upload nicht löschbar');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'chat-media' and name = '7b000000-0000-0000-0000-00000000000b/a.jpg'$q$) = 1, 'eigenen Upload löschbar');

-- Ungelesen-Zähler: bob hat 1 ungelesene Nachricht in H, alice 0
select test.ok((select n from public.my_unread_counts() where room_id = '7b000000-0000-0000-0000-00000000000b') = 0, 'alice: eigene Nachricht zählt nicht');
select set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000002', false);
select test.ok((select n from public.my_unread_counts() where room_id = '7b000000-0000-0000-0000-00000000000b') = 1, 'bob: 1 ungelesen');
select test.ok(not exists (select 1 from public.my_unread_counts() where room_id = '6a000000-0000-0000-0000-00000000000a'), 'nur eigene Räume');
reset role;
set role anon;
select test.fails('select * from public.my_unread_counts()', 'permission denied', 'anon: my_unread_counts');
reset role;

-- Admin: sieht alle Fotos, Löschen liefert alle Pfade
select id as multi_id from public.messages where client_id = 'c0000000-0000-0000-0000-000000000001' \gset
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
do $$ declare r jsonb := public.admin_get_messages('7b000000-0000-0000-0000-00000000000b'); begin
  perform test.ok(jsonb_array_length(r->'messages'->0->'media') = 3, 'Admin: alle 3 Fotos sichtbar');
end $$;
select public.admin_delete_message(:multi_id) as r \gset del_
select test.ok(jsonb_array_length((:'del_r')::jsonb->'media_paths') = 3 and (:'del_r')::jsonb->>'media_path' like '%/a.jpg', 'Admin: Löschen liefert alle 3 Pfade');
reset role;

\echo 'ALLE FOTO-PRÜFUNGEN BESTANDEN'
