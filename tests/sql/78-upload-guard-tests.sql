-- Prüfungen für migration-44.sql (Hochladen nur, wenn Senden erlaubt ist; Dateiname in Meldungen). Läuft nach 77-files-tests.sql.
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

insert into auth.users (id, email, raw_user_meta_data) values
  ('44a00000-0000-0000-0000-000000000001', 'ida@guard', '{"username":"ida44"}'),
  ('44a00000-0000-0000-0000-000000000002', 'jon@guard', '{"username":"jon44"}');
insert into public.rooms (id, name, kind, is_public, created_by) values
  ('44b00000-0000-0000-0000-000000000001', null, 'dm', false, '44a00000-0000-0000-0000-000000000001'),
  ('44b00000-0000-0000-0000-000000000002', 'Wachgruppe', 'group', false, '44a00000-0000-0000-0000-000000000001');
insert into public.room_members (room_id, user_id, role) values
  ('44b00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000001', 'member'),
  ('44b00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000002', 'member'),
  ('44b00000-0000-0000-0000-000000000002', '44a00000-0000-0000-0000-000000000001', 'admin'),
  ('44b00000-0000-0000-0000-000000000002', '44a00000-0000-0000-0000-000000000002', 'member');
create function test.up44(path text) returns void language plpgsql as $$
begin insert into storage.objects (bucket_id, name, owner, owner_id) values ('chat-media', path, auth.uid(), auth.uid()::text); end $$;
grant execute on function test.up44(text) to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000001', false);
select test.up44('44b00000-0000-0000-0000-000000000001/f-ok.pdf');
select test.ok(true, 'Privatchat ohne Blockieren: Hochladen klappt');
reset role;

-- Blockiert (egal wer wen)
insert into public.user_blocks (blocker, blocked) values ('44a00000-0000-0000-0000-000000000002', '44a00000-0000-0000-0000-000000000001');
set role authenticated;
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000001', false);
select test.fails($q$select test.up44('44b00000-0000-0000-0000-000000000001/f-x.pdf')$q$, 'row-level security', 'blockiert: kein Hochladen im Privatchat');
select test.up44('44b00000-0000-0000-0000-000000000002/f-g.pdf');
select test.ok(true, 'blockiert: in gemeinsamer Gruppe geht es weiter (wie Nachrichten)');
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000002', false);
select test.fails($q$select test.up44('44b00000-0000-0000-0000-000000000001/f-y.pdf')$q$, 'row-level security', 'wer blockiert, lädt dort auch nichts hoch');
reset role;
delete from public.user_blocks where blocker = '44a00000-0000-0000-0000-000000000002';

-- Offene Chat-Anfrage
insert into public.chat_requests (from_user, to_user, room_id, status) values
  ('44a00000-0000-0000-0000-000000000001', '44a00000-0000-0000-0000-000000000002', '44b00000-0000-0000-0000-000000000001', 'pending');
set role authenticated;
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000001', false);
select test.fails($q$select test.up44('44b00000-0000-0000-0000-000000000001/f-z.pdf')$q$, 'row-level security', 'offene Anfrage: kein Hochladen');
reset role;
delete from public.chat_requests where room_id = '44b00000-0000-0000-0000-000000000001';

-- Gesperrt
set role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
select public.admin_set_banned('44a00000-0000-0000-0000-000000000002', true, 'Test');
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000002', false);
select test.fails($q$select test.up44('44b00000-0000-0000-0000-000000000002/f-b.pdf')$q$, 'row-level security', 'gesperrt: kein Hochladen');
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', false);
select public.admin_set_banned('44a00000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000002', false);
select test.up44('44b00000-0000-0000-0000-000000000002/f-b.pdf');
select test.ok(true, 'entsperrt: Hochladen geht wieder');

-- Meldung einer Datei ohne Text: Dateiname
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000001', false);
insert into public.messages (room_id, user_id, body, media_type, media_path, media, client_id) values
  ('44b00000-0000-0000-0000-000000000002', auth.uid(), '', 'file', '44b00000-0000-0000-0000-000000000002/f-g.pdf',
   '[{"p":"44b00000-0000-0000-0000-000000000002/f-g.pdf","n":"Referat.pdf","s":10,"m":"application/pdf"}]', '44c00000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.sub', '44a00000-0000-0000-0000-000000000002', false);
select public.report_content('message', (select id::text from public.messages where client_id = '44c00000-0000-0000-0000-000000000001'), null);
reset role;
select test.ok((select snapshot = '📎 Datei: Referat.pdf' from public.reports
                 where target = (select id::text from public.messages where client_id = '44c00000-0000-0000-0000-000000000001')), 'Meldung zeigt den Dateinamen');

set role anon;
select test.fails($q$select public.chat_upload_allowed('x/y')$q$, 'permission denied', 'anon: chat_upload_allowed');
reset role;
