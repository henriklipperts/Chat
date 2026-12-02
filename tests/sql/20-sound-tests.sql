-- Prüfungen für migration-8.sql (Soundboard). Läuft nach 10-admin-tests.sql (nutzt dessen Hilfen im Schema test).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
-- dora und emil: normale Nutzer, fritz: wird gesperrt. admin aus 10-admin-tests.sql ist Site-Admin.
insert into auth.users (id, email, raw_user_meta_data) values
  ('d1000000-0000-0000-0000-0000000000d1', 'dora@test', '{"username":"dora"}'),
  ('e1000000-0000-0000-0000-0000000000e1', 'emil@test', '{"username":"emil"}'),
  ('f1000000-0000-0000-0000-0000000000f1', 'fritz@test', '{"username":"fritz"}');
update public.profiles set banned_at = now() where id = 'f1000000-0000-0000-0000-0000000000f1';
-- Privatchat dora/emil
insert into public.rooms (id, kind) values ('dd000000-0000-0000-0000-0000000000ee', 'dm');
insert into public.room_members (room_id, user_id) values
  ('dd000000-0000-0000-0000-0000000000ee', 'd1000000-0000-0000-0000-0000000000d1'),
  ('dd000000-0000-0000-0000-0000000000ee', 'e1000000-0000-0000-0000-0000000000e1');

select test.ok((select public = false and file_size_limit = 2097152 and 'audio/mpeg' = any(allowed_mime_types) from storage.buckets where id = 'sounds'),
  'Bucket sounds: privat, 2 MB, nur Audio-Formate');

-- ---------- anon ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select * from public.sounds', 'permission denied', 'anon: sounds nicht lesbar');
select test.fails('select * from public.sound_favorites', 'permission denied', 'anon: Favoriten nicht lesbar');
reset role;

-- ---------- dora lädt hoch ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-0000000000d1', false);
-- Speicher: nur in den eigenen Ordner, nur erlaubte Endungen
insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/aaa-1.webm');
insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3');
select test.fails($q$insert into storage.objects (bucket_id, name) values ('sounds', 'e1000000-0000-0000-0000-0000000000e1/x.mp3')$q$, 'row-level security', 'dora: nicht in fremden Ordner hochladen');
select test.fails($q$insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/x.exe')$q$, 'row-level security', 'dora: keine fremden Endungen');
select test.fails($q$insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/a/b.mp3')$q$, 'row-level security', 'dora: keine Unterordner');

insert into public.sounds (id, name, emoji, category, path, mime, size_bytes, duration_ms)
values ('50000000-0000-0000-0000-000000000001', '  Trommelwirbel  ', '🥁', 'lustig', 'd1000000-0000-0000-0000-0000000000d1/aaa-1.webm', 'audio/webm', 40000, 2500);
select test.ok((select name = 'Trommelwirbel' and created_by = 'd1000000-0000-0000-0000-0000000000d1' from public.sounds where id = '50000000-0000-0000-0000-000000000001'),
  'dora: Sound angelegt, Name getrimmt, Ersteller gesetzt');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('X', 'd1000000-0000-0000-0000-0000000000d1/fehlt.mp3', 'audio/mpeg', 10, 1000)$q$, 'Datei fehlt', 'dora: Sound ohne hochgeladene Datei');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('X', 'e1000000-0000-0000-0000-0000000000e1/y.mp3', 'audio/mpeg', 10, 1000)$q$, 'Ungültiger Dateipfad', 'dora: fremder Pfad');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('X', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'audio/mpeg', 3000000, 1000)$q$, 'sounds_size_check', 'dora: über 2 MB');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('X', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'audio/mpeg', 10, 45000)$q$, 'sounds_duration_check', 'dora: über 30 s');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('X', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'video/mp4', 10, 1000)$q$, 'sounds_mime_check', 'dora: falsches Format');
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('   ', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'audio/mpeg', 10, 1000)$q$, 'sounds_name_len', 'dora: leerer Name');
select test.fails($q$insert into public.sounds (name, category, path, mime, size_bytes, duration_ms) values ('X', 'quatsch', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'audio/mpeg', 10, 1000)$q$, 'sounds_category_check', 'dora: unbekannte Kategorie');
-- created_by vortäuschen geht nicht (wird überschrieben)
insert into public.sounds (id, name, path, mime, size_bytes, duration_ms, created_by)
values ('50000000-0000-0000-0000-000000000002', 'Tusch', 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3', 'audio/mpeg', 20000, 1800, 'e1000000-0000-0000-0000-0000000000e1');
select test.ok((select created_by = 'd1000000-0000-0000-0000-0000000000d1' and emoji = '🔊' and category = 'sonstiges' from public.sounds where id = '50000000-0000-0000-0000-000000000002'),
  'dora: Ersteller nicht fälschbar, Standard-Emoji und -Kategorie');
-- eigenen Sound umbenennen, aber Datei/Größe nicht ändern
update public.sounds set name = 'Trommel', emoji = '🎉', category = 'meme' where id = '50000000-0000-0000-0000-000000000001';
select test.ok((select name = 'Trommel' and emoji = '🎉' and category = 'meme' from public.sounds where id = '50000000-0000-0000-0000-000000000001'), 'dora: eigenen Sound bearbeitet');
select test.fails($q$update public.sounds set path = 'x' where id = '50000000-0000-0000-0000-000000000001'$q$, 'permission denied', 'dora: Pfad nicht änderbar');
select test.fails($q$update public.sounds set created_by = 'e1000000-0000-0000-0000-0000000000e1' where id = '50000000-0000-0000-0000-000000000001'$q$, 'permission denied', 'dora: Ersteller nicht änderbar');
-- Favoriten
insert into public.sound_favorites (user_id, sound_id) values ('d1000000-0000-0000-0000-0000000000d1', '50000000-0000-0000-0000-000000000001');
select test.fails($q$insert into public.sound_favorites (user_id, sound_id) values ('e1000000-0000-0000-0000-0000000000e1', '50000000-0000-0000-0000-000000000001')$q$, 'row-level security', 'dora: keine Favoriten für andere');
-- Sound im Privatchat senden: body setzt die Datenbank
insert into public.messages (id, room_id, user_id, body, media_type, sound_id) overriding system value
values (901, 'dd000000-0000-0000-0000-0000000000ee', 'd1000000-0000-0000-0000-0000000000d1', 'gefälscht', 'sound', '50000000-0000-0000-0000-000000000002');
select test.ok((select body = 'Tusch' from public.messages where id = 901), 'Sound-Nachricht: Name kommt aus der Datenbank');
update public.messages set body = 'geändert', edited_at = now() where id = 901;
select test.ok((select body = 'Tusch' and edited_at is null from public.messages where id = 901), 'Sound-Nachricht: nicht bearbeitbar');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type) values ('dd000000-0000-0000-0000-0000000000ee', 'd1000000-0000-0000-0000-0000000000d1', 'x', 'sound')$q$, 'Ungültige Sound-Nachricht', 'Sound-Nachricht ohne Sound');
select test.fails($q$insert into public.messages (room_id, user_id, body, media_type, sound_id) values ('dd000000-0000-0000-0000-0000000000ee', 'd1000000-0000-0000-0000-0000000000d1', 'x', 'sound', '59999999-0000-0000-0000-000000000000')$q$, 'Sound nicht gefunden', 'Sound-Nachricht mit unbekanntem Sound');
select test.fails($q$insert into public.messages (room_id, user_id, body, sound_id) values ('dd000000-0000-0000-0000-0000000000ee', 'd1000000-0000-0000-0000-0000000000d1', 'x', '50000000-0000-0000-0000-000000000002')$q$, 'messages_sound_check', 'sound_id nur mit media_type sound');
-- Nicht-Mitglied kann nicht senden (bisherige Regeln greifen weiter)
reset role;

-- ---------- emil: sieht alles, darf aber fremde Sounds nicht ändern ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'e1000000-0000-0000-0000-0000000000e1', false);
select test.ok(test.n('select 1 from public.sounds') = 2, 'emil: sieht alle Sounds');
select test.ok(test.n($q$select 1 from storage.objects where bucket_id = 'sounds'$q$) = 2, 'emil: kann alle Sound-Dateien lesen');
select test.ok(test.n('select 1 from public.sound_favorites') = 0, 'emil: sieht keine fremden Favoriten');
select test.ok(test.del($q$update public.sounds set name = 'Hack' where id = '50000000-0000-0000-0000-000000000001'$q$) = 0, 'emil: fremden Sound nicht umbenennen');
select test.ok(test.del($q$delete from public.sounds where id = '50000000-0000-0000-0000-000000000001'$q$) = 0, 'emil: fremden Sound nicht löschen');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'sounds' and name like 'd1000000%'$q$) = 0, 'emil: fremde Datei nicht löschen');
select test.ok(test.del($q$update storage.objects set name = 'e1000000-0000-0000-0000-0000000000e1/z.mp3' where bucket_id = 'sounds'$q$) = 0, 'emil: Dateien nicht überschreiben/verschieben');
reset role;

-- ---------- Obergrenze 100 Sounds ----------
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  for i in 1..98 loop
    insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/n' || i || '.mp3');
    insert into public.sounds (name, path, mime, size_bytes, duration_ms, created_by)
    values ('Nr ' || i, 'd1000000-0000-0000-0000-0000000000d1/n' || i || '.mp3', 'audio/mpeg', 100, 1000, 'd1000000-0000-0000-0000-0000000000d1');
  end loop;
end $$;
insert into storage.objects (bucket_id, name) values ('sounds', 'd1000000-0000-0000-0000-0000000000d1/n999.mp3');
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-0000000000d1', false);
select test.fails($q$insert into public.sounds (name, path, mime, size_bytes, duration_ms) values ('Zu viel', 'd1000000-0000-0000-0000-0000000000d1/n999.mp3', 'audio/mpeg', 10, 1000)$q$, '100 Sounds', 'dora: höchstens 100 Sounds');
reset role;
delete from public.sounds where name like 'Nr %';

-- ---------- Gesperrt ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'f1000000-0000-0000-0000-0000000000f1', false);
select test.fails($q$insert into storage.objects (bucket_id, name) values ('sounds', 'f1000000-0000-0000-0000-0000000000f1/x.mp3')$q$, 'row-level security', 'gesperrt: kein Hochladen');
select test.ok(test.n('select 1 from public.sounds') = 2, 'gesperrt: kann trotzdem hören (lesen)');
reset role;

-- ---------- Site-Admin löscht fremden Sound; Nachricht bleibt ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
update public.sounds set name = 'Tusch!' where id = '50000000-0000-0000-0000-000000000002';
select test.ok((select name = 'Tusch!' from public.sounds where id = '50000000-0000-0000-0000-000000000002'), 'Admin: fremden Sound umbenannt');
select test.ok(test.del($q$delete from public.sounds where id = '50000000-0000-0000-0000-000000000002'$q$) = 1, 'Admin: fremden Sound gelöscht');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'sounds' and name = 'd1000000-0000-0000-0000-0000000000d1/bbb-2.mp3'$q$) = 1, 'Admin: fremde Datei gelöscht');
select test.ok((public.admin_get_audit_log(1, 0))->'items'->0->>'action' = 'delete_sound', 'Admin: Löschen steht im Protokoll');
reset role;
select test.ok((select sound_id is null and media_type = 'sound' and body = 'Tusch' from public.messages where id = 901), 'Gelöschter Sound: Nachricht bleibt mit Namen');

-- ---------- dora löscht eigenen Sound, Favorit verschwindet mit ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'd1000000-0000-0000-0000-0000000000d1', false);
select test.ok(test.del($q$delete from public.sounds where id = '50000000-0000-0000-0000-000000000001'$q$) = 1, 'dora: eigenen Sound gelöscht');
select test.ok(test.n('select 1 from public.sound_favorites') = 0, 'dora: Favorit mit gelöscht');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'sounds' and name = 'd1000000-0000-0000-0000-0000000000d1/aaa-1.webm'$q$) = 1, 'dora: eigene Datei gelöscht');
reset role;

\echo 'ALLE SOUND-PRÜFUNGEN BESTANDEN'
