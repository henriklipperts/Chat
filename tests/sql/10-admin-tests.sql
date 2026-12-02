-- Prüfungen für migration-7.sql (Admin-Bereich). Läuft nach tests/sql/run.sh auf einer frischen Testdatenbank.
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

-- ---------- Hilfen ----------
create schema test;
grant usage on schema test to anon, authenticated;
create function test.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FEHLGESCHLAGEN: %', what; end if;
  raise notice 'ok: %', what;
end $$;
-- Erwartet einen Fehler, dessen Text das Muster enthält
create function test.fails(q text, pattern text, what text) returns void language plpgsql as $$
begin
  begin
    execute q;
  exception when others then
    if sqlerrm ilike '%' || pattern || '%' then raise notice 'ok: % (%)', what, sqlerrm; return; end if;
    raise exception 'FEHLGESCHLAGEN: % – falscher Fehler: %', what, sqlerrm;
  end;
  raise exception 'FEHLGESCHLAGEN: % – kein Fehler', what;
end $$;
create function test.n(q text) returns bigint language plpgsql as $$
declare c bigint; begin execute 'select count(*) from (' || q || ') s' into c; return c; end $$;
create function test.del(q text) returns bigint language plpgsql as $$
declare c bigint; begin execute q; get diagnostics c = row_count; return c; end $$;
grant execute on all functions in schema test to anon, authenticated;
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('a0000000-0000-0000-0000-00000000000a', 'admin@test', '{"username":"admin"}'),
  ('a0000000-0000-0000-0000-00000000000b', 'admin2@test', '{"username":"admin2"}'),
  ('10000000-0000-0000-0000-000000000001', 'alice@test', '{"username":"alice"}'),
  ('20000000-0000-0000-0000-000000000002', 'bob@test', '{"username":"bob"}'),
  ('30000000-0000-0000-0000-000000000003', 'carol@test', '{"username":"carol"}');
insert into public.site_admins (user_id) values
  ('a0000000-0000-0000-0000-00000000000a'), ('a0000000-0000-0000-0000-00000000000b');

-- Private Gruppe G (alice, bob), Privatchat D (alice, bob), Privatchat DA (admin, alice)
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('6a000000-0000-0000-0000-00000000000a', 'Geheimgruppe', 'group', false, '10000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-00000000000d', null, 'dm', false, '10000000-0000-0000-0000-000000000001'),
  ('da000000-0000-0000-0000-0000000000da', null, 'dm', false, 'a0000000-0000-0000-0000-00000000000a');
insert into public.room_members (room_id, user_id, role) values
  ('6a000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'admin'),
  ('6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'member'),
  ('d0000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-000000000001', 'member'),
  ('d0000000-0000-0000-0000-00000000000d', '20000000-0000-0000-0000-000000000002', 'member'),
  ('da000000-0000-0000-0000-0000000000da', 'a0000000-0000-0000-0000-00000000000a', 'member'),
  ('da000000-0000-0000-0000-0000000000da', '10000000-0000-0000-0000-000000000001', 'member');

insert into public.messages (id, room_id, user_id, body, media_path, media_type, created_at) overriding system value values
  (101, 'd0000000-0000-0000-0000-00000000000d', '10000000-0000-0000-0000-000000000001', 'GEHEIM-DM-TEXT eins', null, null, now() - interval '2 hours'),
  (102, 'd0000000-0000-0000-0000-00000000000d', '20000000-0000-0000-0000-000000000002', 'GEHEIM-DM-TEXT zwei', null, null, now() - interval '1 hour'),
  (103, 'd0000000-0000-0000-0000-00000000000d', '20000000-0000-0000-0000-000000000002', '', 'd0000000-0000-0000-0000-00000000000d/geheim-dm-datei.jpg', 'image', now() - interval '50 minutes'),
  (104, 'da000000-0000-0000-0000-0000000000da', 'a0000000-0000-0000-0000-00000000000a', 'GEHEIM-DM-ADMIN', null, null, now() - interval '40 minutes'),
  (201, '6a000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'Hallo Gruppe', null, null, now() - interval '30 minutes'),
  (202, '6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'Hi Alice', null, null, now() - interval '29 minutes'),
  (203, '6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', '', '6a000000-0000-0000-0000-00000000000a/bild.jpg', 'image', now() - interval '28 minutes'),
  (204, '6a000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', '', '6a000000-0000-0000-0000-00000000000a/ton.m4a', 'audio', now() - interval '27 minutes'),
  -- manipuliert: Antwort auf eine DM-Nachricht und Medienpfad aus dem DM-Ordner
  (205, '6a000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', 'Antwort mit Trick', null, null, now() - interval '26 minutes'),
  (206, '6a000000-0000-0000-0000-00000000000a', '10000000-0000-0000-0000-000000000001', '', 'd0000000-0000-0000-0000-00000000000d/geheim-dm-datei.jpg', 'image', now() - interval '25 minutes'),
  (207, '6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002', 'Antwort normal', null, null, now() - interval '24 minutes'),
  (301, '00000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000003', 'Hallo Allgemein', null, null, now() - interval '10 minutes');
update public.messages set reply_to = 101 where id = 205;
update public.messages set reply_to = 201 where id = 207;
insert into public.reactions (message_id, user_id, emoji) values
  (201, '20000000-0000-0000-0000-000000000002', '👍'), (202, '10000000-0000-0000-0000-000000000001', '❤️'),
  (101, '20000000-0000-0000-0000-000000000002', '😂');
insert into public.room_pins (room_id, message_id, pinned_by) values
  ('6a000000-0000-0000-0000-00000000000a', 201, '10000000-0000-0000-0000-000000000001'),
  ('d0000000-0000-0000-0000-00000000000d', 101, '10000000-0000-0000-0000-000000000001');
insert into storage.objects (bucket_id, name, metadata) values
  ('chat-media', '6a000000-0000-0000-0000-00000000000a/bild.jpg', '{"size":1000}'),
  ('chat-media', '6a000000-0000-0000-0000-00000000000a/ton.m4a', '{"size":500}'),
  ('chat-media', 'd0000000-0000-0000-0000-00000000000d/geheim-dm-datei.jpg', '{"size":2000}'),
  ('avatars', 'groups/6a000000-0000-0000-0000-00000000000a/1.jpg', '{"size":300}');
update public.rooms set avatar_path = 'groups/6a000000-0000-0000-0000-00000000000a/1.jpg' where id = '6a000000-0000-0000-0000-00000000000a';

-- ---------- Struktur ----------
select test.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (p.proname like 'admin\_%' or p.proname in ('is_site_admin', 'is_banned', 'block_banned_writes', 'block_banned_profile'))
     and p.proname <> 'admin_like' and (not p.prosecdef or p.proconfig is null)), 'alle admin-Funktionen sind security definer mit search_path');
select test.ok(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and (p.proname like 'admin\_%' or p.proname = 'is_site_admin')
     and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))), 'anon/public dürfen keine admin-Funktion ausführen');
select test.ok(not has_function_privilege('authenticated', 'public.admin_log(text,text,text,jsonb)', 'execute'), 'Protokoll kann nicht direkt beschrieben werden');

-- ---------- anon ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.fails('select public.admin_stats()', 'permission denied', 'anon: admin_stats');
select test.fails('select public.is_site_admin()', 'permission denied', 'anon: is_site_admin');
select test.fails($q$select public.admin_get_messages('6a000000-0000-0000-0000-00000000000a')$q$, 'permission denied', 'anon: admin_get_messages');
reset role;

-- ---------- normaler Nutzer: alles "Nicht erlaubt" ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
select test.ok(public.is_site_admin() = false, 'alice ist kein Site-Admin');
select test.fails('select public.admin_stats()', 'Nicht erlaubt', 'alice: admin_stats');
select test.fails($q$select public.admin_list_rooms('group', null, 50, 0)$q$, 'Nicht erlaubt', 'alice: admin_list_rooms group');
select test.fails($q$select public.admin_list_rooms('dm', null, 50, 0)$q$, 'Nicht erlaubt', 'alice: admin_list_rooms dm');
select test.fails('select public.admin_list_users(null, 50, 0)', 'Nicht erlaubt', 'alice: admin_list_users');
select test.fails($q$select public.admin_get_user('20000000-0000-0000-0000-000000000002')$q$, 'Nicht erlaubt', 'alice: admin_get_user');
select test.fails($q$select public.admin_get_messages('6a000000-0000-0000-0000-00000000000a')$q$, 'Nicht erlaubt', 'alice: admin_get_messages');
select test.fails($q$select public.admin_get_room_members('6a000000-0000-0000-0000-00000000000a')$q$, 'Nicht erlaubt', 'alice: admin_get_room_members');
select test.fails('select public.admin_delete_message(202)', 'Nicht erlaubt', 'alice: admin_delete_message');
select test.fails($q$select public.admin_remove_member('6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002')$q$, 'Nicht erlaubt', 'alice: admin_remove_member');
select test.fails($q$select public.admin_set_banned('20000000-0000-0000-0000-000000000002', true, 'x')$q$, 'Nicht erlaubt', 'alice: admin_set_banned');
select test.fails($q$select public.admin_rename_group('6a000000-0000-0000-0000-00000000000a', 'X')$q$, 'Nicht erlaubt', 'alice: admin_rename_group');
select test.fails($q$select public.admin_delete_group('6a000000-0000-0000-0000-00000000000a')$q$, 'Nicht erlaubt', 'alice: admin_delete_group');
select test.fails('select public.admin_get_audit_log(50, 0)', 'Nicht erlaubt', 'alice: admin_get_audit_log');
select test.fails('select * from public.site_admins', 'permission denied', 'alice: site_admins nicht lesbar');
select test.fails($q$insert into public.site_admins values ('10000000-0000-0000-0000-000000000001')$q$, 'permission denied', 'alice: kann sich nicht als Admin eintragen');
select test.fails('update public.profiles set banned_at = null where id = auth.uid()', 'permission denied', 'alice: banned_at nicht selbst änderbar');
-- carol (kein Mitglied von G) sieht die Gruppenmedien nicht
select set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000003', false);
select test.ok(test.n($q$select 1 from storage.objects where bucket_id = 'chat-media'$q$) = 0, 'carol: keine fremden Medien');
reset role;

-- ---------- Site-Admin ----------
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
select test.ok(public.is_site_admin(), 'admin ist Site-Admin');

-- Statistik
do $$ declare s jsonb := public.admin_stats(); begin
  perform test.ok((s->>'users_total')::int = 5, 'stats: 5 Nutzer');
  perform test.ok((s->>'users_today')::int = 5, 'stats: 5 neue Nutzer heute');
  perform test.ok((s->>'messages_total')::int = 12, 'stats: 12 Nachrichten');
  perform test.ok((s->>'messages_today')::int = 12, 'stats: 12 Nachrichten heute');
  perform test.ok((s->>'messages_image')::int = 3 and (s->>'messages_audio')::int = 1 and (s->>'messages_text')::int = 8, 'stats: Anteil Text/Bild/Audio');
  perform test.ok((s->>'active_24h')::int = 4, 'stats: 4 aktive Nutzer (24 h)');
  perform test.ok((s->>'reactions_total')::int = 3, 'stats: 3 Reaktionen');
  perform test.ok((s->>'groups_public')::int = 1 and (s->>'groups_private')::int = 1 and (s->>'dms')::int = 2, 'stats: Gruppen und Privatchats');
  perform test.ok((s->>'push_devices')::int = 0, 'stats: Push-Geräte');
  perform test.ok((s->'storage_bytes'->>'chat-media')::int = 3500 and (s->'storage_bytes'->>'avatars')::int = 300, 'stats: Speicher je Bucket');
  perform test.ok((s->>'db_bytes')::bigint > 0, 'stats: Datenbankgröße');
  perform test.ok(jsonb_array_length(s->'daily') = 30, 'stats: 30 Tage, auch Tage mit 0');
  perform test.ok((s->'daily'->29->>'messages')::int = 12 and (s->'daily'->29->>'users')::int = 5 and (s->'daily'->0->>'messages')::int = 0, 'stats: Tagesreihe');
  perform test.ok(s->'top_groups'->0->>'name' = 'Geheimgruppe', 'stats: aktivste Gruppe');
  perform test.ok(s::text not like '%GEHEIM%', 'stats: keine Inhalte');
end $$;

-- Gruppen lesen
do $$ declare r jsonb := public.admin_get_messages('6a000000-0000-0000-0000-00000000000a'); m jsonb; begin
  perform test.ok(jsonb_array_length(r->'messages') = 7, 'Gruppe: 7 Nachrichten');
  perform test.ok(r->'room'->>'name' = 'Geheimgruppe' and (r->'room'->>'member_count')::int = 2, 'Gruppe: Kopfdaten');
  select x into m from jsonb_array_elements(r->'messages') x where (x->>'id')::int = 201;
  perform test.ok((m->>'pinned')::boolean and jsonb_array_length(m->'reactions') = 1, 'Gruppe: Pin und Reaktion');
  select x into m from jsonb_array_elements(r->'messages') x where (x->>'id')::int = 207;
  perform test.ok(m->'reply'->>'body' = 'Hallo Gruppe', 'Gruppe: Antwort-Zitat');
  select x into m from jsonb_array_elements(r->'messages') x where (x->>'id')::int = 205;
  perform test.ok(m->'reply' = 'null'::jsonb, 'Gruppe: Zitat einer DM-Nachricht wird nicht ausgeliefert');
  select x into m from jsonb_array_elements(r->'messages') x where (x->>'id')::int = 206;
  perform test.ok(m->'media_path' = 'null'::jsonb, 'Gruppe: Medienpfad aus DM-Ordner wird nicht ausgeliefert');
  select x into m from jsonb_array_elements(r->'messages') x where (x->>'id')::int = 203;
  perform test.ok(m->>'media_path' = '6a000000-0000-0000-0000-00000000000a/bild.jpg', 'Gruppe: Bildpfad');
  perform test.ok(jsonb_array_length(r->'pins') = 1 and r->'users' ? '20000000-0000-0000-0000-000000000002', 'Gruppe: Pins und Nutzer');
  perform test.ok(r::text not like '%GEHEIM%' and r::text not like '%geheim-dm%', 'Gruppe: nichts aus Privatchats');
  r := public.admin_get_messages('6a000000-0000-0000-0000-00000000000a', now() - interval '27 minutes 30 seconds', 2);
  perform test.ok(jsonb_array_length(r->'messages') = 2 and (r->>'has_more')::boolean, 'Gruppe: ältere Nachrichten seitenweise');
end $$;
select test.ok(jsonb_array_length(public.admin_get_messages('00000000-0000-0000-0000-000000000001')->'messages') = 1, 'öffentliche Gruppe lesbar');

-- Privatchats: immer Exception, auch mit verdrehten Parametern und beim eigenen DM
select test.fails($q$select public.admin_get_messages('d0000000-0000-0000-0000-00000000000d')$q$, 'Privatchats sind nicht einsehbar', 'DM: admin_get_messages');
select test.fails($q$select public.admin_get_messages('d0000000-0000-0000-0000-00000000000d', null, null)$q$, 'Privatchats sind nicht einsehbar', 'DM: null-Parameter');
select test.fails($q$select public.admin_get_messages('d0000000-0000-0000-0000-00000000000d', 'infinity', -5)$q$, 'Privatchats sind nicht einsehbar', 'DM: infinity/-5');
select test.fails($q$select public.admin_get_messages('d0000000-0000-0000-0000-00000000000d', '-infinity', 100000)$q$, 'Privatchats sind nicht einsehbar', 'DM: -infinity/100000');
select test.fails($q$select public.admin_get_messages('da000000-0000-0000-0000-0000000000da')$q$, 'Privatchats sind nicht einsehbar', 'DM des Admins selbst');
select test.fails($q$select public.admin_get_messages('99999999-0000-0000-0000-000000000000')$q$, 'nicht gefunden', 'unbekannter Raum');
select test.fails($q$select public.admin_get_messages(null)$q$, 'nicht gefunden', 'Raum null');

-- DM-Liste: nur Metadaten
do $$ declare r jsonb := public.admin_list_rooms('dm', null, 50, 0); it jsonb; begin
  perform test.ok((r->>'total')::int = 2, 'DM-Liste: 2 Privatchats');
  perform test.ok(r::text not like '%GEHEIM%' and r::text not like '%geheim-dm%' and r::text not like '%media_path%' and r::text not like '%"body"%', 'DM-Liste: keine Inhalte, Vorschau oder Dateinamen');
  select x into it from jsonb_array_elements(r->'items') x where x->>'id' = 'd0000000-0000-0000-0000-00000000000d';
  perform test.ok((it->>'message_count')::int = 3 and (it->>'media_count')::int = 1 and jsonb_array_length(it->'participants') = 2 and it->>'first_activity' is not null, 'DM-Liste: Anzahlen und Teilnehmer');
  perform test.ok((select array_agg(k order by k) from jsonb_object_keys(it) k) = array['created_at','first_activity','id','last_activity','media_count','message_count','participants'], 'DM-Liste: nur erlaubte Felder');
  perform test.ok((public.admin_list_rooms('dm', 'bo', 50, 0)->>'total')::int = 1, 'DM-Liste: Suche nach Name');
end $$;
select test.ok((select array_agg(k order by k) from jsonb_array_elements(public.admin_get_room_members('d0000000-0000-0000-0000-00000000000d')) e, jsonb_object_keys(e) k where e->>'username' = 'bob')
  = array['avatar_path','color','id','username'], 'DM-Mitglieder: nur Teilnehmer');
select test.fails($q$select public.admin_list_rooms('alles', null, 50, 0)$q$, 'Ungültige Art', 'admin_list_rooms: ungültige Art');

-- Gruppen- und Nutzerliste
do $$ declare r jsonb; begin
  r := public.admin_list_rooms('group', null, 50, 0, 'active');
  perform test.ok((r->>'total')::int = 2 and r->'items'->0->>'name' = 'Geheimgruppe', 'Gruppenliste sortiert nach Aktivität');
  perform test.ok((r->'items'->0->>'member_count')::int = 2 and (r->'items'->0->>'message_count')::int = 7 and r->'items'->0->'created_by'->>'username' = 'alice', 'Gruppenliste: Kennzahlen');
  r := public.admin_list_rooms('group', null, 50, 0, 'members');
  perform test.ok(r->'items'->0->>'name' = 'Allgemein', 'Gruppenliste sortiert nach Mitgliedern');
  perform test.ok((public.admin_list_rooms('group', 'geheim', 50, 0)->>'total')::int = 1, 'Gruppenliste: Suche');
  perform test.ok((public.admin_list_rooms('group', '%', 50, 0)->>'total')::int = 0, 'Gruppenliste: % ist kein Platzhalter');
  r := public.admin_list_users(null, 50, 0);
  perform test.ok((r->>'total')::int = 5 and r::text not like '%@test%' and r::text not like '%email%', 'Nutzerliste ohne E-Mail');
  r := public.admin_list_users('ali', 50, 0);
  perform test.ok((r->'items'->0->>'message_count')::int = 5 and (r->'items'->0->>'group_count')::int = 2, 'Nutzerliste: Zahlen für alice');
  perform test.ok((public.admin_list_users('_', 50, 0)->>'total')::int = 0, 'Nutzerliste: _ ist kein Platzhalter');
  r := public.admin_get_user('10000000-0000-0000-0000-000000000001');
  perform test.ok(jsonb_array_length(r->'groups') = 2 and (r->>'dm_count')::int = 2 and r::text not like '%@test%', 'Nutzerdetail');
end $$;

-- Direktabfragen als Admin: Privatchats bleiben unsichtbar
select test.ok(test.n($q$select 1 from public.messages where room_id = 'd0000000-0000-0000-0000-00000000000d'$q$) = 0, 'Direkt: messages eines fremden DM');
select test.ok(test.n($q$select 1 from public.messages where body like '%GEHEIM-DM-TEXT%'$q$) = 0, 'Direkt: DM-Text per Suche');
select test.ok(test.n($q$select 1 from public.rooms where id = 'd0000000-0000-0000-0000-00000000000d'$q$) = 0, 'Direkt: rooms eines fremden DM');
select test.ok(test.n($q$select 1 from public.room_members where room_id = 'd0000000-0000-0000-0000-00000000000d'$q$) = 0, 'Direkt: room_members eines fremden DM');
select test.ok(test.n($q$select 1 from public.reactions where message_id = 101$q$) = 0, 'Direkt: Reaktionen im DM');
select test.ok(test.n($q$select 1 from public.room_pins where room_id = 'd0000000-0000-0000-0000-00000000000d'$q$) = 0, 'Direkt: Pins im DM');
select test.ok(test.n($q$select 1 from storage.objects where name like 'd0000000-0000-0000-0000-00000000000d/%'$q$) = 0, 'Direkt: storage.objects eines DM');
select test.ok(test.n($q$select 1 from public.messages where room_id = '6a000000-0000-0000-0000-00000000000a'$q$) = 0, 'Direkt: auch Gruppennachrichten nur per RPC');
select test.ok(test.n($q$select 1 from storage.objects where name like '6a000000-0000-0000-0000-00000000000a/%'$q$) = 2, 'Storage: Gruppenmedien für den Admin lesbar');
select test.ok(test.del($q$delete from storage.objects where name like 'd0000000-0000-0000-0000-00000000000d/%'$q$) = 0, 'Storage: DM-Dateien nicht löschbar');
select test.ok(public.admin_media_allowed('d0000000-0000-0000-0000-00000000000d/geheim-dm-datei.jpg') = false
  and public.admin_media_allowed('6a000000-0000-0000-0000-00000000000a/../d0000000-0000-0000-0000-00000000000d/x.jpg') = false
  and public.admin_media_allowed('6a000000-0000-0000-0000-00000000000a/bild.jpg'), 'Storage-Regel: nur Gruppenordner, keine Pfadtricks');
select test.fails('select * from public.admin_audit_log', 'permission denied', 'Admin: Protokoll nur per RPC');
select test.fails('select * from public.user_bans', 'permission denied', 'Admin: Sperrgründe nur per RPC');

-- ---------- Moderation ----------
select test.fails('select public.admin_delete_message(101)', 'Privatchats sind nicht einsehbar', 'DM-Nachricht nicht löschbar');
select test.ok(public.admin_delete_message(203)->>'media_path' = '6a000000-0000-0000-0000-00000000000a/bild.jpg', 'Gruppennachricht gelöscht, Medienpfad zurück');
select test.ok(public.admin_delete_message(206)->'media_path' = 'null'::jsonb, 'fremder Medienpfad wird nicht zurückgegeben');
select test.fails($q$select public.admin_remove_member('d0000000-0000-0000-0000-00000000000d', '20000000-0000-0000-0000-000000000002')$q$, 'Nur in Gruppen', 'DM: Mitglied entfernen');
select public.admin_remove_member('6a000000-0000-0000-0000-00000000000a', '20000000-0000-0000-0000-000000000002');
select test.fails($q$select public.admin_rename_group('d0000000-0000-0000-0000-00000000000d', 'X')$q$, 'Nur Gruppen', 'DM: umbenennen');
select test.fails($q$select public.admin_rename_group('6a000000-0000-0000-0000-00000000000a', '   ')$q$, '1 bis 40', 'Gruppenname leer');
select test.ok(public.admin_rename_group('6a000000-0000-0000-0000-00000000000a', '  Umbenannt  ')->>'name' = 'Umbenannt', 'Gruppe umbenannt');
select test.fails($q$select public.admin_set_banned('a0000000-0000-0000-0000-00000000000a', true, 'x')$q$, 'nicht selbst', 'Admin sperrt sich nicht selbst');
select test.fails($q$select public.admin_set_banned('a0000000-0000-0000-0000-00000000000b', true, 'x')$q$, 'Site-Admins', 'Admin sperrt keinen anderen Site-Admin');
select public.admin_set_banned('30000000-0000-0000-0000-000000000003', true, 'Spam');
select test.ok(public.admin_get_user('30000000-0000-0000-0000-000000000003')->>'ban_reason' = 'Spam', 'Sperrgrund gespeichert');
reset role;
select test.ok((select banned_at is not null from public.profiles where id = '30000000-0000-0000-0000-000000000003'), 'profiles.banned_at gesetzt');
select test.ok((select banned_until = 'infinity' from auth.users where id = '30000000-0000-0000-0000-000000000003'), 'auth.users.banned_until = infinity');
select test.ok((select count(*) from public.messages where id in (203, 206)) = 0 and (select count(*) from public.messages where id = 101) = 1, 'Löschungen wirksam, DM unverändert');
select test.ok(not exists (select 1 from public.room_members where room_id = '6a000000-0000-0000-0000-00000000000a' and user_id = '20000000-0000-0000-0000-000000000002'), 'bob aus Gruppe entfernt');

-- gesperrte carol: Lesen ja, Schreiben nein
set role authenticated;
select set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000003', false);
select test.ok(test.n($q$select 1 from public.messages where room_id = '00000000-0000-0000-0000-000000000001'$q$) >= 1, 'gesperrt: Lesen geht');
select test.fails($q$insert into public.messages (room_id, user_id, body) values ('00000000-0000-0000-0000-000000000001', auth.uid(), 'hi')$q$, 'Dein Konto ist gesperrt', 'gesperrt: Senden');
select test.fails($q$update public.messages set body = 'neu', edited_at = now() where id = 301$q$, 'Dein Konto ist gesperrt', 'gesperrt: Bearbeiten');
select test.fails($q$insert into public.reactions (message_id, user_id, emoji) values (301, auth.uid(), '👍')$q$, 'Dein Konto ist gesperrt', 'gesperrt: Reagieren');
select test.fails($q$select public.create_group('Neu', true, '{}')$q$, 'Dein Konto ist gesperrt', 'gesperrt: Gruppe erstellen');
select test.fails($q$select public.start_dm('alice')$q$, 'Dein Konto ist gesperrt', 'gesperrt: Privatchat starten');
select test.fails($q$update public.profiles set status = 'frech' where id = auth.uid()$q$, 'Dein Konto ist gesperrt', 'gesperrt: Profil ändern');
update public.room_members set last_read = now() where user_id = auth.uid() and room_id = '00000000-0000-0000-0000-000000000001';
select test.ok(true, 'gesperrt: Lesebestätigung geht weiter');
-- normale Nutzer unverändert
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', false);
insert into public.messages (room_id, user_id, body) values ('00000000-0000-0000-0000-000000000001', auth.uid(), 'alice sendet');
insert into public.reactions (message_id, user_id, emoji) values (301, auth.uid(), '👍');
update public.profiles set status = 'ok' where id = auth.uid();
select test.ok(public.create_group('Alices Gruppe', false, '{bob}') is not null, 'normal: Gruppe erstellen geht');
select test.fails($q$select public.add_member('6a000000-0000-0000-0000-00000000000a', 'carol')$q$, 'gesperrt', 'gesperrte Person kann nicht hinzugefügt werden');
reset role;

-- entsperren
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
select public.admin_set_banned('30000000-0000-0000-0000-000000000003', false, null);
select set_config('request.jwt.claim.sub', '30000000-0000-0000-0000-000000000003', false);
insert into public.messages (room_id, user_id, body) values ('00000000-0000-0000-0000-000000000001', auth.uid(), 'wieder da');
select test.ok(true, 'entsperrt: Senden geht wieder');
reset role;
select test.ok((select banned_until is null from auth.users where id = '30000000-0000-0000-0000-000000000003'), 'entsperrt: banned_until = null');

-- Gruppe löschen
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
select test.fails($q$select public.admin_delete_group('00000000-0000-0000-0000-000000000001')$q$, 'Standardgruppe', 'Allgemein nicht löschbar');
select test.fails($q$select public.admin_delete_group('d0000000-0000-0000-0000-00000000000d')$q$, 'Nur Gruppen', 'DM nicht löschbar');
do $$ declare r jsonb := public.admin_delete_group('6a000000-0000-0000-0000-00000000000a'); begin
  perform test.ok(r->'media_paths' @> '["6a000000-0000-0000-0000-00000000000a/bild.jpg","6a000000-0000-0000-0000-00000000000a/ton.m4a"]'
                  and r::text not like '%d0000000%', 'Gruppe gelöscht: Medienpfade zurück, keine DM-Pfade');
  perform test.ok(r->'avatar_paths' @> '["groups/6a000000-0000-0000-0000-00000000000a/1.jpg"]', 'Gruppe gelöscht: Gruppenbild');
end $$;
-- Aufräumen im Speicher (wie der Client über die Storage-API): erlaubt dank Grabstein
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'chat-media' and name like '6a000000-0000-0000-0000-00000000000a/%'$q$) = 2, 'Medien der gelöschten Gruppe löschbar');
select test.ok(test.del($q$delete from storage.objects where bucket_id = 'avatars' and name like 'groups/6a000000-0000-0000-0000-00000000000a/%'$q$) = 1, 'Gruppenbild der gelöschten Gruppe löschbar');
do $$ declare r jsonb := public.admin_get_audit_log(50, 0); begin
  perform test.ok((r->>'total')::int = 7, 'Protokoll: 7 Moderationsaktionen');
  perform test.ok(r->'items'->0->>'action' = 'delete_group' and r->'items'->0->>'admin_name' = 'admin', 'Protokoll: neueste zuerst, mit Admin-Namen');
  perform test.ok(r::text not like '%GEHEIM%', 'Protokoll: keine DM-Inhalte');
end $$;
reset role;
select test.ok(not exists (select 1 from public.rooms where id = '6a000000-0000-0000-0000-00000000000a')
  and not exists (select 1 from public.messages where room_id = '6a000000-0000-0000-0000-00000000000a')
  and not exists (select 1 from public.room_pins where room_id = '6a000000-0000-0000-0000-00000000000a')
  and not exists (select 1 from public.room_members where room_id = '6a000000-0000-0000-0000-00000000000a'), 'Gruppe mit Nachrichten, Pins, Mitgliedern weg');
select test.ok((select count(*) from storage.objects where name like 'd0000000%') = 1, 'DM-Datei unberührt');

\echo 'ALLE SQL-PRÜFUNGEN BESTANDEN'
