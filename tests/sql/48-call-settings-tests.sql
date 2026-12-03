-- Prüfungen für migration-17.sql (Höchstzahl pro Videoanruf). Läuft nach 47-call-tests.sql (nutzt dessen Testdaten).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

select test.ok((select max_people = 4 from public.call_settings), 'Standard: 4 Personen');
-- Gruppe 9d2… hat jetzt kai, max, nina, ole, pit (lea ist ausgetreten); dazu 3 weitere Mitglieder für 8
insert into auth.users (id, email, raw_user_meta_data) values
  ('9a000000-0000-0000-0000-00000000000a', 'v1@calltest', '{"username":"vc_v1"}'),
  ('9b000000-0000-0000-0000-00000000000b', 'v2@calltest', '{"username":"vc_v2"}'),
  ('9c000000-0000-0000-0000-00000000000c', 'v3@calltest', '{"username":"vc_v3"}');
insert into public.room_members (room_id, user_id) values
  ('9d200000-0000-0000-0000-000000000002', '9a000000-0000-0000-0000-00000000000a'),
  ('9d200000-0000-0000-0000-000000000002', '9b000000-0000-0000-0000-00000000000b'),
  ('9d200000-0000-0000-0000-000000000002', '9c000000-0000-0000-0000-00000000000c'),
  ('9d200000-0000-0000-0000-000000000002', '92000000-0000-0000-0000-000000000002');
update public.profiles set banned_at = null;
delete from public.site_admins where user_id = '91000000-0000-0000-0000-000000000001';

set role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 1 from public.call_settings), 'Einstellung für alle lesbar');
select test.fails('select public.admin_set_call_max(6)', 'Nur für Admins', 'Nicht-Admin kann nichts ändern');
select test.fails('update public.call_settings set max_people = 8', 'permission denied', 'kein direktes Ändern');
select test.fails('select public.call_max()', 'permission denied', 'call_max nicht direkt aufrufbar');
reset role;
insert into public.site_admins (user_id) values ('91000000-0000-0000-0000-000000000001');
set role authenticated;
select test.fails('select public.admin_set_call_max(9)', '2 bis 8', 'höchstens 8');
select test.fails('select public.admin_set_call_max(1)', '2 bis 8', 'mindestens 2');
select test.ok(public.admin_set_call_max(6) = 6, 'Admin stellt 6 ein');
reset role;
select test.ok((select action = 'set_call_max' and details->>'to' = '6' from public.admin_audit_log order by id desc limit 1), 'im Admin-Protokoll');

-- Gruppenanruf mit 6: der siebte bekommt „voll (höchstens 6 Personen)“
set role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000001', false);
insert into test.calls_k values ('big', public.call_start('9d200000-0000-0000-0000-000000000002'));
do $$
declare u text;
begin
  foreach u in array array['93000000-0000-0000-0000-000000000003', '94000000-0000-0000-0000-000000000004', '95000000-0000-0000-0000-000000000005',
                           '96000000-0000-0000-0000-000000000006', '9a000000-0000-0000-0000-00000000000a'] loop
    perform set_config('request.jwt.claim.sub', u, false);
    perform public.call_join(test.callk('big'));
  end loop;
end $$;
select test.ok((select count(*) = 6 from public.call_participants where call_id = test.callk('big') and state = 'joined'), '6 Personen im Anruf');
select set_config('request.jwt.claim.sub', '9b000000-0000-0000-0000-00000000000b', false);
select test.fails($q$select public.call_join(test.callk('big'))$q$, 'höchstens 6', 'siebte Person: voll bei 6');
reset role;
update public.call_settings set max_people = 8;
set role authenticated;
select test.ok(cardinality(public.call_join(test.callk('big'))) = 6, 'nach Umstellen auf 8: siebte Person kommt rein');
select set_config('request.jwt.claim.sub', '9c000000-0000-0000-0000-00000000000c', false);
select test.ok(cardinality(public.call_join(test.callk('big'))) = 7, 'achte Person kommt rein');
select set_config('request.jwt.claim.sub', '92000000-0000-0000-0000-000000000002', false);
select test.fails($q$select public.call_join(test.callk('big'))$q$, 'höchstens 8', 'neunte Person: voll bei 8');
reset role;
update public.call_settings set max_people = 4;
select test.ok(true, 'Einstellungs-Tests fertig');
