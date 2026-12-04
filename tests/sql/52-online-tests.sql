-- Prüfungen für migration-20.sql („zuletzt online“, Online-Status verbergen). Eigene IDs 20…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('2e000000-0000-0000-0000-000000000001', 'o1@online', '{"username":"on_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('2e000000-0000-0000-0000-000000000002', 'o2@online', '{"username":"on_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('2e000000-0000-0000-0000-000000000003', 'o3@online', '{"username":"on_cem","legal_version":"2026-12-04","age_group":"16+"}');

set role authenticated;
-- on_ada war online
select set_config('request.jwt.claim.sub', '2e000000-0000-0000-0000-000000000001', false);
select public.touch_seen();
select test.ok((select last_seen > now() - interval '5 seconds' from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000001'), 'touch_seen speichert den Zeitpunkt');
select test.fails($$insert into public.user_seen (user_id, last_seen) values ('2e000000-0000-0000-0000-000000000002', now())$$, 'permission denied', 'kein direktes Schreiben');
select test.fails($$update public.user_seen set last_seen = now() - interval '1 day'$$, 'permission denied', 'kein direktes Ändern');
-- on_ben war online, verbirgt dann seinen Status
select set_config('request.jwt.claim.sub', '2e000000-0000-0000-0000-000000000002', false);
select public.touch_seen();
select public.set_online_hidden(true);
select test.ok((select hidden and last_seen is null from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000002'), 'verbergen löscht den Zeitpunkt');
select public.touch_seen();
select test.ok((select last_seen is null from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000002'), 'verborgen: touch_seen speichert nichts');
select test.ok((select count(*) = 1 from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000002'), 'eigener Eintrag bleibt sichtbar');
-- on_cem sieht ada, aber nicht ben
select set_config('request.jwt.claim.sub', '2e000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 1 from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000001'), 'andere sehen „zuletzt online“');
select test.ok((select count(*) = 0 from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000002'), 'verborgener Status unsichtbar');
reset role;
-- gesperrtes Konto: unsichtbar
update public.profiles set banned_at = now() where id = '2e000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub', '2e000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 0 from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000001'), 'gesperrtes Konto unsichtbar');
-- ben zeigt den Status wieder
select set_config('request.jwt.claim.sub', '2e000000-0000-0000-0000-000000000002', false);
select public.set_online_hidden(false);
select test.ok((select not hidden and last_seen is not null from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000002'), 'wieder zeigen');
select test.ok((public.export_my_data()->'online_status'->>'verborgen') = 'false', 'Datenexport enthält Online-Status');
reset role;
-- anon: nichts
set role anon;
select test.fails('select count(*) from public.user_seen', 'permission denied', 'anon: keine Leserechte');
select test.fails('select public.touch_seen()', 'permission denied', 'anon: touch_seen verboten');
reset role;
-- Konto löschen räumt auf
delete from auth.users where id = '2e000000-0000-0000-0000-000000000003';
select test.ok((select count(*) = 0 from public.user_seen where user_id = '2e000000-0000-0000-0000-000000000003'), 'aufgeräumt');
