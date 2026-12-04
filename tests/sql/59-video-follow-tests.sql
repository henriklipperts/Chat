-- Prüfungen für migration-25.sql (Link-Videos, Folgen, Mitteilungen). Eigene IDs 5d…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- Rechte dürfen nicht von Supabase-Standardrechten abhängen: alles entziehen, Migration erneut einspielen
revoke all on public.follows, public.video_notifications, public.video_prefs from anon, authenticated;
revoke all on function public.video_badge(), public.video_notifs_read(text[]), public.video_get_prefs(), public.video_set_prefs(jsonb), public.video_feed(uuid) from public, authenticated;
\i migration-25.sql
select test.ok(has_table_privilege('authenticated', 'public.follows', 'INSERT') and has_table_privilege('authenticated', 'public.follows', 'SELECT')
  and has_table_privilege('authenticated', 'public.follows', 'DELETE') and not has_table_privilege('authenticated', 'public.follows', 'UPDATE')
  and has_table_privilege('authenticated', 'public.video_notifications', 'SELECT') and not has_table_privilege('authenticated', 'public.video_notifications', 'INSERT')
  and not has_table_privilege('authenticated', 'public.video_notifications', 'UPDATE') and not has_table_privilege('authenticated', 'public.video_prefs', 'SELECT')
  and not has_table_privilege('anon', 'public.follows', 'SELECT') and not has_table_privilege('anon', 'public.video_notifications', 'SELECT'),
  'Rechte ausdrücklich vergeben (ohne Supabase-Standardrechte)');
select test.ok(has_function_privilege('authenticated', 'public.video_badge()', 'EXECUTE') and has_function_privilege('authenticated', 'public.video_set_prefs(jsonb)', 'EXECUTE')
  and has_function_privilege('authenticated', 'public.video_feed(uuid)', 'EXECUTE') and not has_function_privilege('anon', 'public.video_feed(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.video_notify(uuid,text,uuid,uuid,bigint,text)', 'EXECUTE'),
  'Funktionen: execute für authenticated, interne nicht aufrufbar');
select test.ok(exists (select 1 from pg_trigger where tgname = 'video_notifications_push' and tgrelid = 'public.video_notifications'::regclass),
  'Push-Trigger übernimmt die Angaben von messages_push');
select test.ok((select position('send-push' in encode(tgargs, 'escape')) > 0 from pg_trigger where tgname = 'video_notifications_push'),
  'Push-Trigger ruft send-push auf');

insert into auth.users (id, email, raw_user_meta_data) values
  ('5d000000-0000-0000-0000-000000000001', 'v1@folgen', '{"username":"fo_ida"}'),
  ('5d000000-0000-0000-0000-000000000002', 'v2@folgen', '{"username":"fo_jan"}'),
  ('5d000000-0000-0000-0000-000000000003', 'v3@folgen', '{"username":"fo_kim"}');
insert into storage.objects (bucket_id, name, metadata) values
  ('videos', '5d000000-0000-0000-0000-000000000001/f1.mp4', '{"size":1000000}');

set role authenticated;
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);

-- ---------- Link-Videos ----------
insert into public.videos (id, kind, source, ext_id, ext_url, ext_title, ext_thumb, description)
values ('5d100000-0000-0000-0000-000000000001', 'link', 'youtube', 'dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', '  Ein   Titel  ', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', ' Schau mal ');
select test.ok((select kind = 'link' and path is null and size_bytes = 0 and duration is null and ext_title = 'Ein Titel' and description = 'Schau mal'
  from public.videos where id = '5d100000-0000-0000-0000-000000000001'), 'YouTube-Short als Link gespeichert (ohne Datei, Titel bereinigt)');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'youtube', 'dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ')$q$, 'schon im Feed', 'gleicher Link nur einmal');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'youtube', 'abcdefghijk', 'https://evil.example/abcdefghijk')$q$, 'nicht unterstützt', 'fremde Adresse abgelehnt');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'youtube', 'abcdefghijk', 'https://youtu.be/zzzzzzzzzzz')$q$, 'nicht unterstützt', 'Kennung muss zur Adresse passen');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'myspace', '12345678', 'https://myspace.com/12345678')$q$, 'nicht unterstützt', 'unbekannte Plattform abgelehnt');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'youtube', 'abcdefghijk', 'javascript:alert(1)//youtu.be/abcdefghijk')$q$, 'nicht unterstützt', 'kein javascript:-Link');
insert into public.videos (id, kind, source, ext_id, ext_url, ext_thumb)
values ('5d100000-0000-0000-0000-000000000002', 'link', 'tiktok', '7234567890123456789', 'https://www.tiktok.com/@jemand.x/video/7234567890123456789?lang=de', 'https://tracker.example/pixel.jpg');
select test.ok((select ext_thumb is null from public.videos where id = '5d100000-0000-0000-0000-000000000002'), 'Vorschaubild von fremdem Server wird verworfen');
insert into public.videos (id, kind, source, ext_id, ext_url)
values ('5d100000-0000-0000-0000-000000000003', 'link', 'instagram', 'C1a2B3c4D5e', 'https://www.instagram.com/reel/C1a2B3c4D5e/');
insert into public.videos (id, kind, source, ext_id, ext_url, path, duration, size_bytes)
values ('5d100000-0000-0000-0000-000000000004', 'link', 'vimeo', '76979871', 'https://vimeo.com/76979871', '5d000000-0000-0000-0000-000000000001/f1.mp4', 9, 999);
select test.ok((select path is null and duration is null and size_bytes = 0 from public.videos where id = '5d100000-0000-0000-0000-000000000004'), 'Link-Video kann keine Datei vortäuschen');
-- Datei-Videos funktionieren wie bisher
insert into public.videos (id, path, duration) values ('5d100000-0000-0000-0000-000000000005', '5d000000-0000-0000-0000-000000000001/f1.mp4', 7);
select test.ok((select kind = 'file' and size_bytes = 1000000 from public.videos where id = '5d100000-0000-0000-0000-000000000005'), 'Datei-Video wie bisher');
select test.fails($q$insert into public.videos (path, duration, ext_url, source, ext_id) values ('5d000000-0000-0000-0000-000000000001/f1.mp4', 7, 'https://youtu.be/abcdefghijk', 'youtube', 'abcdefghijk')$q$, '', 'Datei-Video ohne Link-Felder (Pfad schon belegt)');
select test.fails($q$insert into public.videos (kind, path, duration) values ('quatsch', '5d000000-0000-0000-0000-000000000001/f1.mp4', 7)$q$, 'Unbekannte Art', 'unbekannte Art');
select test.fails($q$update public.videos set ext_url = 'https://evil.example' where id = '5d100000-0000-0000-0000-000000000001'$q$, 'permission denied', 'Link nachträglich nicht änderbar');
select test.ok((select count(*) = 1 from public.video_feed('5d100000-0000-0000-0000-000000000001') where kind = 'link' and source = 'youtube' and ext_id = 'dQw4w9WgXcQ' and not following), 'video_feed liefert Link-Felder');

-- ---------- Folgen ----------
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000002', false);
insert into public.follows (followee_id) values ('5d000000-0000-0000-0000-000000000001');
insert into public.follows (followee_id, created_at) values ('5d000000-0000-0000-0000-000000000003', now() - interval '300 days');
select test.ok((select created_at > now() - interval '1 minute' from public.follows where follower_id = auth.uid() and followee_id = '5d000000-0000-0000-0000-000000000003'), 'Folgen: Zeitpunkt vom Server');
delete from public.follows where follower_id = auth.uid() and followee_id = '5d000000-0000-0000-0000-000000000003';
select test.fails($q$insert into public.follows (followee_id) values ('5d000000-0000-0000-0000-000000000002')$q$, 'follows_not_self', 'sich selbst folgen geht nicht');
select test.fails($q$insert into public.follows (follower_id, followee_id) values ('5d000000-0000-0000-0000-000000000003', '5d000000-0000-0000-0000-000000000001')$q$, 'row-level security', 'nicht im Namen anderer folgen');
select test.ok((select following from public.video_feed('5d100000-0000-0000-0000-000000000001')), 'Feed weiß, wem ich folge');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000003', false);
insert into public.follows (followee_id) values ('5d000000-0000-0000-0000-000000000001');
select test.ok((select count(*) = 2 from public.follows where followee_id = '5d000000-0000-0000-0000-000000000001'), 'Follower für alle sichtbar');
delete from public.follows where follower_id = '5d000000-0000-0000-0000-000000000002';
select test.ok((select count(*) = 2 from public.follows where followee_id = '5d000000-0000-0000-0000-000000000001'), 'fremdes Folgen bleibt');

-- ---------- Mitteilungen ----------
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);
select test.ok((select kind = 'follow' and actor_count = 2 and actor_ids[1] = '5d000000-0000-0000-0000-000000000003' from public.video_notifications where kind = 'follow'),
  'zwei neue Follower = eine gebündelte Mitteilung');
select test.ok((select count(*) = 0 from public.video_notifications where user_id <> auth.uid()), 'nur eigene Mitteilungen lesbar');
-- jan liked zweimal (mit Entliken), kim liked: eine Mitteilung mit 2 Personen
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000002', false);
insert into public.video_likes (video_id) values ('5d100000-0000-0000-0000-000000000001');
delete from public.video_likes where video_id = '5d100000-0000-0000-0000-000000000001' and user_id = auth.uid();
insert into public.video_likes (video_id) values ('5d100000-0000-0000-0000-000000000001');
select test.ok((select count(*) = 0 from public.video_notifications), 'jan sieht idas Mitteilungen nicht');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000003', false);
insert into public.video_likes (video_id) values ('5d100000-0000-0000-0000-000000000001');
insert into public.video_comments (video_id, body) values ('5d100000-0000-0000-0000-000000000001', 'Mega!');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000002', false);
insert into public.video_comments (video_id, body, parent_id) values ('5d100000-0000-0000-0000-000000000001', 'Finde ich auch',
  (select id from public.video_comments where body = 'Mega!'));
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);
select test.ok((select actor_count = 2 from public.video_notifications where kind = 'like' and video_id = '5d100000-0000-0000-0000-000000000001'),
  'Likes gebündelt, Entliken/Neuliken zählt nicht doppelt');
select test.ok((select actor_count = 2 and body = 'Finde ich auch' from public.video_notifications where kind = 'comment'), 'Kommentare gebündelt, neuester Text');
select test.ok((select (video_badge()->>'activity')::int = 3 and (video_badge()->>'new_videos')::int = 0), 'rote Zahl: 3 Mitteilungen');
-- eigene Likes erzeugen nichts
insert into public.video_likes (video_id) values ('5d100000-0000-0000-0000-000000000001');
select test.ok((select actor_count = 2 from public.video_notifications where kind = 'like'), 'eigener Like ohne Mitteilung');
-- Antwort an kim (nicht Videobesitzerin)
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 1 from public.video_notifications where kind = 'reply' and body = 'Finde ich auch'), 'Antwort benachrichtigt Kommentar-Autor');
-- neues Video von ida: Follower bekommen "new_video"
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);
insert into public.videos (id, kind, source, ext_id, ext_url) values ('5d100000-0000-0000-0000-000000000006', 'link', 'youtube', 'abcdefghijk', 'https://youtu.be/abcdefghijk');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000002', false);
select test.ok((select (video_badge()->>'new_videos')::int = 1), 'Follower: neues Video zählt in der roten Zahl');
select test.ok((select public.video_notifs_read(array['new_video']) = 1), 'Folge ich geöffnet: gelesen');
select test.ok((select (video_badge()->>'new_videos')::int = 0), 'Folge ich geöffnet: Zahl weg');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);
select test.ok((select public.video_notifs_read() = 3), 'alles gelesen');
select test.ok((select (video_badge()->>'activity')::int = 0), 'alles gelesen: Zahl weg');
-- nach dem Lesen beginnt eine neue Mitteilung (neue Push möglich)
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000003', false);
insert into public.video_likes (video_id) values ('5d100000-0000-0000-0000-000000000006');
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 2 from public.video_notifications where kind = 'like'), 'nach dem Lesen neue Mitteilung');
select test.fails($q$update public.video_notifications set read_at = null$q$, 'permission denied', 'Mitteilungen nicht direkt änderbar');
select test.fails($q$insert into public.video_notifications (user_id, kind) values (auth.uid(), 'like')$q$, 'permission denied', 'Mitteilungen nicht direkt anlegbar');
select test.fails($q$select public.video_notify('5d000000-0000-0000-0000-000000000002', 'like', null, auth.uid())$q$, 'permission denied', 'video_notify nicht aufrufbar');

-- ---------- Push-Einstellungen ----------
select test.ok((select public.video_get_prefs() = '{"likes":true,"comments":true,"follows":true,"new_videos":true}'::jsonb), 'Push standardmäßig an');
select test.ok((select public.video_set_prefs('{"likes":false}') ->> 'likes' = 'false' and public.video_get_prefs() ->> 'comments' = 'true'), 'Likes-Push aus, Rest bleibt');
select test.ok((select public.video_set_prefs('{"comments":false}') ->> 'likes' = 'false'), 'zweite Änderung behält die erste');

-- ---------- Gesperrt ----------
reset role;
update public.profiles set banned_at = now() where id = '5d000000-0000-0000-0000-000000000003';
set role authenticated;
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000003', false);
delete from public.follows where follower_id = auth.uid();
select test.fails($q$insert into public.follows (followee_id) values ('5d000000-0000-0000-0000-000000000001')$q$, 'gesperrt', 'Gesperrte können nicht folgen');
select test.fails($q$insert into public.videos (kind, source, ext_id, ext_url) values ('link', 'youtube', 'zyxwvutsrqp', 'https://youtu.be/zyxwvutsrqp')$q$, 'gesperrt', 'Gesperrte posten keine Links');

-- ---------- Admin ----------
reset role;
insert into public.site_admins (user_id) values ('5d000000-0000-0000-0000-000000000002') on conflict do nothing;
set role authenticated;
select set_config('request.jwt.claim.sub', '5d000000-0000-0000-0000-000000000002', false);
select test.ok((select exists (select 1 from jsonb_array_elements(public.admin_list_videos(false, 100, 0)->'items') x
  where x->>'kind' = 'link' and x->>'ext_url' like 'https://www.tiktok.com/%')), 'Admin sieht Link-Videos mit Adresse');
select test.ok((select jsonb_array_length(public.admin_delete_video('5d100000-0000-0000-0000-000000000003')->'paths') = 0), 'Admin löscht Link-Video (keine Dateien)');
select test.ok((select count(*) = 0 from public.videos where id = '5d100000-0000-0000-0000-000000000003'), 'Link-Video gelöscht');
reset role;
delete from public.site_admins where user_id = '5d000000-0000-0000-0000-000000000002';
select 'migration-25 ok';
