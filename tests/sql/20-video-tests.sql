-- Prüfungen für migration-9.sql (Videos-Tab). Läuft nach 10-admin-tests.sql (nutzt dessen Hilfen im Schema test).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- Rechte dürfen nicht von Supabase-Standardrechten abhängen: alles entziehen, Migration erneut einspielen
revoke all on public.videos, public.video_likes, public.video_saves, public.video_comments, public.video_reports from anon, authenticated;
-- migration-25.sql hat video_feed erweitert: für das erneute Einspielen von migration-9 kurz entfernen, danach 25 wieder drüber
drop function if exists public.video_feed(uuid);
\i migration-9.sql
\i migration-25.sql
select test.ok(has_table_privilege('authenticated', 'public.videos', 'INSERT') and has_table_privilege('authenticated', 'public.video_comments', 'INSERT')
  and has_table_privilege('authenticated', 'public.video_likes', 'DELETE') and has_table_privilege('authenticated', 'public.video_reports', 'INSERT')
  and not has_table_privilege('authenticated', 'public.video_reports', 'SELECT') and not has_table_privilege('authenticated', 'public.videos', 'UPDATE')
  and not has_table_privilege('anon', 'public.videos', 'SELECT'), 'Rechte ausdrücklich vergeben (ohne Supabase-Standardrechte)');

-- ---------- Testdaten (als postgres) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('b1000000-0000-0000-0000-000000000001', 'vera@test', '{"username":"vera"}'),
  ('b2000000-0000-0000-0000-000000000002', 'udo@test', '{"username":"udo"}'),
  ('b3000000-0000-0000-0000-000000000003', 'bert@test', '{"username":"bert"}');
-- Hochgeladene Dateien (Supabase setzt metadata.size nach dem Upload)
insert into storage.objects (bucket_id, name, metadata) values
  ('videos', 'b1000000-0000-0000-0000-000000000001/v1.mp4', '{"size":5000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v1.jpg', '{"size":30000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v2.mp4', '{"size":4000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v3.mp4', '{"size":4000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v4.mp4', '{"size":4000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v5.mp4', '{"size":4000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/v6.mp4', '{"size":4000000}'),
  ('videos', 'b1000000-0000-0000-0000-000000000001/big.mp4', '{"size":20000000}'),
  ('videos', 'b2000000-0000-0000-0000-000000000002/u1.mp4', '{"size":3000000}');

select test.ok((select public = false and file_size_limit = 15728640 and 'video/mp4' = any(allowed_mime_types)
  from storage.buckets where id = 'videos'), 'Bucket videos: privat, 15 MB, nur Video/JPEG');

-- ---------- anon ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select * from public.videos', 'permission denied', 'anon: videos nicht lesbar');
select test.fails('select * from public.video_feed()', 'permission denied', 'anon: video_feed');
reset role;

-- ---------- vera lädt hoch ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', false);
select test.ok(public.video_upload_allowed('b1000000-0000-0000-0000-000000000001/neu.mp4'), 'vera: Upload in eigenen Ordner erlaubt');
select test.ok(not public.video_upload_allowed('b2000000-0000-0000-0000-000000000002/neu.mp4'), 'vera: kein Upload in fremden Ordner');
select test.ok(not public.video_upload_allowed('b1000000-0000-0000-0000-000000000001/x/neu.mp4'), 'vera: keine Unterordner');
select test.ok(not public.video_upload_allowed('b1000000-0000-0000-0000-000000000001/neu.exe'), 'vera: nur mp4/webm/mov/jpg');

insert into public.videos (id, path, poster_path, description, duration, width, height)
  values ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001/v1.mp4', 'b1000000-0000-0000-0000-000000000001/v1.jpg', '  Mein erstes Video  ', 12.5, 720, 1280);
select test.ok((select size_bytes = 5000000 and description = 'Mein erstes Video' and user_id = 'b1000000-0000-0000-0000-000000000001'
  from public.videos where id = 'a1000000-0000-0000-0000-000000000001'), 'Video angelegt, Größe aus dem Speicher, Text getrimmt');
select test.fails($q$insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/fehlt.mp4', 5)$q$, 'Videodatei fehlt', 'Datei muss im Bucket liegen');
select test.fails($q$insert into public.videos (path, duration) values ('b2000000-0000-0000-0000-000000000002/u1.mp4', 5)$q$, 'Ungültiger Dateipfad', 'fremde Datei nicht übernehmbar');
select test.fails($q$insert into public.videos (user_id, path, duration) values ('b2000000-0000-0000-0000-000000000002', 'b2000000-0000-0000-0000-000000000002/u1.mp4', 5)$q$, 'row-level security', 'nicht im Namen anderer');
select test.fails($q$insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/v2.mp4', 45)$q$, '30 Sekunden', 'höchstens 30 Sekunden');
select test.fails($q$insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/big.mp4', 10)$q$, '15 MB', 'höchstens 15 MB');
select test.fails($q$insert into public.videos (path, duration, description) values ('b1000000-0000-0000-0000-000000000001/v2.mp4', 10, repeat('x', 151))$q$, '150 Zeichen', 'Beschreibung höchstens 150 Zeichen');
insert into public.videos (id, path, duration) values ('a2000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001/v2.mp4', 8);
insert into public.videos (id, path, duration) values ('a3000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000001/v3.mp4', 8);
insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/v4.mp4', 8);
insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/v5.mp4', 8);
select test.ok(public.video_upload_allowed('b1000000-0000-0000-0000-000000000001/v7.mp4'), 'vera: mit 5 Videos weiter Upload erlaubt (keine Grenze pro Person)');
select test.ok((public.video_quota()->>'used_bytes')::bigint = 48030000 and (public.video_quota()->>'max_bytes')::bigint = 524288000, 'video_quota: belegt und Grenze');
select test.fails($q$update public.videos set description = 'neu'$q$, 'permission denied', 'Videos nicht änderbar');
reset role;

-- ---------- udo: liken, speichern, kommentieren ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'b2000000-0000-0000-0000-000000000002', false);
insert into public.videos (id, path, duration, description) values ('a4000000-0000-0000-0000-000000000004', 'b2000000-0000-0000-0000-000000000002/u1.mp4', 20, 'Udo');
insert into public.video_likes (video_id) values ('a1000000-0000-0000-0000-000000000001');
insert into public.video_saves (video_id) values ('a1000000-0000-0000-0000-000000000001');
select test.fails($q$insert into public.video_likes (video_id, user_id) values ('a2000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000001')$q$, 'row-level security', 'Like nicht im Namen anderer');
insert into public.video_comments (id, video_id, body) overriding system value values (9001, 'a1000000-0000-0000-0000-000000000001', '  Cool!  ');
insert into public.video_comments (id, video_id, parent_id, body) overriding system value values (9002, 'a1000000-0000-0000-0000-000000000001', 9001, 'Antwort');
insert into public.video_comments (id, video_id, parent_id, body) overriding system value values (9003, 'a1000000-0000-0000-0000-000000000001', 9002, 'Antwort auf Antwort');
select test.ok((select body from public.video_comments where id = 9001) = 'Cool!', 'Kommentar getrimmt');
select test.ok((select parent_id from public.video_comments where id = 9003) = 9001, 'Antwort auf Antwort hängt am Hauptkommentar');
select test.fails($q$insert into public.video_comments (video_id, parent_id, body) values ('a2000000-0000-0000-0000-000000000002', 9001, 'x')$q$, 'passt nicht', 'Antwort nur im selben Video');
select test.fails($q$insert into public.video_comments (video_id, body) values ('a2000000-0000-0000-0000-000000000002', '   ')$q$, 'leer', 'leerer Kommentar');
insert into public.video_reports (video_id, reason) values ('a2000000-0000-0000-0000-000000000002', 'Spam');
select test.fails($q$insert into public.video_reports (video_id) values ('a2000000-0000-0000-0000-000000000002')$q$, 'duplicate', 'nur eine Meldung pro Video');
select test.fails('select * from public.video_reports', 'permission denied', 'Meldungen nicht lesbar');
do $$ declare f record; begin
  select * into f from public.video_feed() where id = 'a1000000-0000-0000-0000-000000000001';
  perform test.ok(f.like_count = 1 and f.comment_count = 3 and f.liked and f.saved, 'Feed: Zähler und eigener Status');
  perform test.ok((select count(*) from public.video_feed()) = 6, 'Feed: alle 6 Videos');
end $$;
select test.fails('select public.admin_video_stats()', 'Nicht erlaubt', 'udo: admin_video_stats');
select test.fails($q$select public.admin_delete_video('a1000000-0000-0000-0000-000000000001')$q$, 'Nicht erlaubt', 'udo: admin_delete_video');
select test.ok(test.del($q$delete from public.videos where id = 'a1000000-0000-0000-0000-000000000001'$q$) = 0, 'udo: fremdes Video nicht löschbar');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'videos' and name like 'b1000000%'$q$) = 0, 'udo: fremde Dateien nicht löschbar');
reset role;

-- vera sieht udos Speichern nicht, aber den Like
set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', false);
select test.ok(test.n('select 1 from public.video_saves') = 0, 'Gespeichertes ist privat');
select test.ok((select not liked and not saved and like_count = 1 from public.video_feed('a1000000-0000-0000-0000-000000000001')), 'vera: eigener Status getrennt');
select test.ok(test.del('delete from public.video_comments where id = 9001') = 0, 'vera: fremden Kommentar nicht löschbar');
reset role;

-- udo löscht eigenen Kommentar (Antworten verschwinden mit)
set role authenticated;
select set_config('request.jwt.claim.sub', 'b2000000-0000-0000-0000-000000000002', false);
select test.ok(test.del('delete from public.video_comments where id = 9001') = 1, 'udo: eigenen Kommentar löschen');
select test.ok(test.n('select 1 from public.video_comments where id in (9002, 9003)') = 0, 'Antworten gelöscht');
reset role;

-- ---------- Sperre ----------
update public.profiles set banned_at = now() where id = 'b3000000-0000-0000-0000-000000000003';
set role authenticated;
select set_config('request.jwt.claim.sub', 'b3000000-0000-0000-0000-000000000003', false);
select test.ok(not public.video_upload_allowed('b3000000-0000-0000-0000-000000000003/x.mp4'), 'gesperrt: kein Upload');
select test.fails($q$insert into public.video_likes (video_id) values ('a2000000-0000-0000-0000-000000000002')$q$, 'gesperrt', 'gesperrt: kein Like');
select test.fails($q$insert into public.video_comments (video_id, body) values ('a2000000-0000-0000-0000-000000000002', 'x')$q$, 'gesperrt', 'gesperrt: kein Kommentar');
select test.fails($q$insert into public.video_reports (video_id) values ('a2000000-0000-0000-0000-000000000002')$q$, 'gesperrt', 'gesperrt: keine Meldung');
select test.ok((select count(*) from public.video_feed()) = 6, 'gesperrt: darf weiter schauen');
reset role;

-- ---------- Site-Admin ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
do $$ declare s jsonb := public.admin_video_stats(); r jsonb; begin
  perform test.ok((s->>'videos')::int = 6 and (s->>'open_reports')::int = 1, 'admin: Video-Statistik');
  perform test.ok((s->>'video_bytes')::bigint = 48030000, 'admin: Speicher der Videos');
  r := public.admin_list_videos(true, 50, 0);
  perform test.ok((r->>'total')::int = 1 and r->'items'->0->>'id' = 'a2000000-0000-0000-0000-000000000002', 'admin: gemeldete Videos');
  perform test.ok(jsonb_array_length(public.admin_get_video_reports('a2000000-0000-0000-0000-000000000002')) = 1, 'admin: Meldungen lesen');
  perform public.admin_resolve_video_reports('a2000000-0000-0000-0000-000000000002');
  perform test.ok(((public.admin_list_videos(true, 50, 0))->>'total')::int = 0, 'admin: Meldungen erledigt');
  r := public.admin_delete_video('a1000000-0000-0000-0000-000000000001');
  perform test.ok(r->'paths' @> '["b1000000-0000-0000-0000-000000000001/v1.mp4","b1000000-0000-0000-0000-000000000001/v1.jpg"]'::jsonb, 'admin: Video gelöscht, Pfade zurück');
end $$;
select test.ok(test.n($q$select 1 from public.video_likes where video_id = 'a1000000-0000-0000-0000-000000000001'$q$) = 0, 'Likes des Videos weg');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'videos' and name like 'b1000000-0000-0000-0000-000000000001/v1.%'$q$) = 2, 'admin: Dateien löschbar');
insert into public.video_comments (id, video_id, body) overriding system value values (9100, 'a4000000-0000-0000-0000-000000000004', 'Admin-Test');
select public.admin_delete_video_comment(9100);
reset role;
select test.ok((select count(*) from public.admin_audit_log where action in ('delete_video', 'delete_video_comment', 'resolve_video_reports')) = 3, 'admin: Protokoll');

-- vera: sechstes Video, dann löschen
set role authenticated;
select set_config('request.jwt.claim.sub', 'b1000000-0000-0000-0000-000000000001', false);
insert into public.videos (path, duration) values ('b1000000-0000-0000-0000-000000000001/v6.mp4', 8);
select test.ok(test.del($q$delete from public.videos where path like '%/v6.mp4'$q$) = 1, 'vera: eigenes Video löschen');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'videos' and name = 'b1000000-0000-0000-0000-000000000001/v6.mp4'$q$) = 1, 'vera: eigene Datei löschen');
reset role;

-- Liegengebliebene Uploads: höchstens 10 fremde Dateien im eigenen Ordner
insert into storage.objects (bucket_id, name, metadata)
  select 'videos', 'b2000000-0000-0000-0000-000000000002/rest' || g || '.mp4', '{"size":1000}' from generate_series(1, 10) g;
set role authenticated;
select set_config('request.jwt.claim.sub', 'b2000000-0000-0000-0000-000000000002', false);
select test.ok(not public.video_upload_allowed('b2000000-0000-0000-0000-000000000002/neu.mp4'), 'udo: zu viele halbe Uploads, kein Upload');
reset role;
delete from storage.objects where name like 'b2000000-0000-0000-0000-000000000002/rest%';

-- Gesamtgrenze 500 MB
insert into storage.objects (bucket_id, name, metadata) values ('videos', 'b2000000-0000-0000-0000-000000000002/riesig.mp4', '{"size":480000000}');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b2000000-0000-0000-0000-000000000002', false);
select test.ok(not public.video_upload_allowed('b2000000-0000-0000-0000-000000000002/neu.mp4'), 'Gesamtgrenze: kein Upload mehr');
reset role;

\echo 'ALLE VIDEO-PRÜFUNGEN BESTANDEN'
