-- Prüfungen für migration-19.sql (Chatliste in einer Abfrage, Indizes). Eigene IDs 19…
-- Prüft als echte angemeldete Person (Rolle authenticated + jwt sub), dass my_chat_list() nur eigene Chats zeigt
-- und dieselben Zahlen liefert wie die bisherigen Einzelabfragen.
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('19000000-0000-0000-0000-000000000001', 'p1@perf', '{"username":"pf_ina","legal_version":"2026-12-03","age_group":"16+"}'),
  ('19000000-0000-0000-0000-000000000002', 'p2@perf', '{"username":"pf_jan","legal_version":"2026-12-03","age_group":"16+"}'),
  ('19000000-0000-0000-0000-000000000003', 'p3@perf', '{"username":"pf_kim","legal_version":"2026-12-03","age_group":"16+"}');
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('19a00000-0000-0000-0000-00000000000a', 'Perf-Gruppe', 'group', false, '19000000-0000-0000-0000-000000000001'),
  ('19d00000-0000-0000-0000-00000000000d', null, 'dm', false, '19000000-0000-0000-0000-000000000001'),
  ('19e00000-0000-0000-0000-00000000000e', null, 'dm', false, '19000000-0000-0000-0000-000000000002'),
  ('19f00000-0000-0000-0000-00000000000f', 'Leere Gruppe', 'group', false, '19000000-0000-0000-0000-000000000001');
insert into public.room_members (room_id, user_id, role, last_read) values
  ('19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000001', 'admin', now() - interval '1 hour'),
  ('19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000002', 'member', now()),
  ('19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000003', 'member', now()),
  ('19d00000-0000-0000-0000-00000000000d', '19000000-0000-0000-0000-000000000001', 'member', now() - interval '1 hour'),
  ('19d00000-0000-0000-0000-00000000000d', '19000000-0000-0000-0000-000000000002', 'member', now()),
  ('19e00000-0000-0000-0000-00000000000e', '19000000-0000-0000-0000-000000000002', 'member', now()),
  ('19e00000-0000-0000-0000-00000000000e', '19000000-0000-0000-0000-000000000003', 'member', now()),
  ('19f00000-0000-0000-0000-00000000000f', '19000000-0000-0000-0000-000000000001', 'admin', now());
insert into public.messages (id, room_id, user_id, body, created_at) overriding system value values
  (19001, '19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000001', 'alt, gelesen', now() - interval '2 hours'),
  (19002, '19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000002', 'hallo @pf_ina', now() - interval '30 minutes'),
  (19003, '19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000003', 'PF-LETZTE-GRUPPE', now() - interval '10 minutes'),
  (19004, '19a00000-0000-0000-0000-00000000000a', '19000000-0000-0000-0000-000000000001', 'meine eigene', now() - interval '5 minutes'),
  (19005, '19d00000-0000-0000-0000-00000000000d', '19000000-0000-0000-0000-000000000002', 'PF-DM', now() - interval '20 minutes'),
  (19006, '19e00000-0000-0000-0000-00000000000e', '19000000-0000-0000-0000-000000000003', 'PF-FREMD-GEHEIM @pf_ina', now() - interval '1 minute');

-- ---------- Rechte ----------
select test.ok(has_function_privilege('authenticated', 'public.my_chat_list()', 'execute'), 'authenticated darf my_chat_list() ausführen');
select test.ok(not has_function_privilege('anon', 'public.my_chat_list()', 'execute'), 'anon darf my_chat_list() nicht ausführen');
select test.ok((select not prosecdef from pg_proc where oid = 'public.my_chat_list()'::regprocedure), 'my_chat_list() läuft mit den Rechten der Person (security invoker)');
select test.ok(to_regclass('public.room_members_user') is not null and to_regclass('public.messages_reply_to') is not null, 'neue Indizes vorhanden');
set role anon;
select test.fails($$select public.my_chat_list()$$, 'permission denied', 'anon: my_chat_list gesperrt');
reset role;

-- ---------- als pf_ina ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '19000000-0000-0000-0000-000000000001', false);
create temp table if not exists pf_res as select public.my_chat_list() as j;
-- (neue Konten sind automatisch in der Standard-Gruppe „Allgemein“)
select test.ok((select jsonb_array_length(j->'rooms') = (select count(*) from public.room_members where user_id = auth.uid()) from pf_res), 'so viele Chats wie Mitgliedschaften');
select test.ok((select count(*) = 3 from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' like '19%'), 'die eigenen drei Test-Chats, nicht den fremden');
select test.ok((select not (j::text like '%PF-FREMD-GEHEIM%') from pf_res), 'fremder Privatchat taucht nirgends auf');
select test.ok((select (x->'last'->>'body') = 'meine eigene' from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19a00000-0000-0000-0000-00000000000a'), 'letzte Nachricht der Gruppe');
select test.ok((select (x->'last'->>'body') = 'PF-DM' from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19d00000-0000-0000-0000-00000000000d'), 'letzte Nachricht im Privatchat');
select test.ok((select x->'last' = 'null'::jsonb from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19f00000-0000-0000-0000-00000000000f'), 'leere Gruppe: keine letzte Nachricht');
select test.ok((select (x->>'unread')::int = 2 from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19a00000-0000-0000-0000-00000000000a'), 'Ungelesen in der Gruppe: 2 (eigene zählt nicht)');
-- dieselben Zähler wie die bisherige Funktion my_unread_counts()
select test.ok((select bool_and((x->>'unread')::bigint = u.n) from pf_res, jsonb_array_elements(j->'rooms') x join public.my_unread_counts() u on u.room_id = (x->'room'->>'id')::uuid), 'Zähler gleich wie my_unread_counts()');
select test.ok((select x->'ment' = '["hallo @pf_ina"]'::jsonb from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19a00000-0000-0000-0000-00000000000a'), 'mögliche Erwähnung wird mitgeliefert');
select test.ok((select jsonb_array_length(x->'members') = 3 and x->>'role' = 'admin' from pf_res, jsonb_array_elements(j->'rooms') x where x->'room'->>'id' = '19a00000-0000-0000-0000-00000000000a'), 'Mitglieder und eigene Rolle');
select test.ok((select count(*) = 3 from pf_res, jsonb_array_elements(j->'profiles') p where p->>'id' like '19%'), 'Profile der Mitglieder dabei');
select test.ok((select count(*) = count(distinct p->>'id') from pf_res, jsonb_array_elements(j->'profiles') p), 'jedes Profil nur einmal');
drop table pf_res;

-- ---------- als pf_kim (sieht nur Gruppe und eigenen Privatchat) ----------
select set_config('request.jwt.claim.sub', '19000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 2 from jsonb_array_elements(public.my_chat_list()->'rooms') x where x->'room'->>'id' like '19%'), 'pf_kim: zwei Test-Chats');
select test.ok((select not (public.my_chat_list()::text like '%PF-DM%')), 'pf_kim: Privatchat der anderen unsichtbar');
reset role;
-- ohne Anmeldung (auth.uid() leer): nichts
set role authenticated;
select set_config('request.jwt.claim.sub', '', false);
select test.ok((select jsonb_array_length(public.my_chat_list()->'rooms') = 0), 'ohne Anmeldung: leer');
reset role;
