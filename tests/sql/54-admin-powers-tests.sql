-- Prüfungen für migration-22.sql (mehr Admin-Rechte). Eigene IDs 5e…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- auth.sessions / auth.refresh_tokens wie bei Supabase (nur für diesen Test)
create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null);
create table if not exists auth.refresh_tokens (id bigserial primary key, user_id varchar(255), session_id uuid references auth.sessions(id) on delete cascade);

insert into auth.users (id, email, raw_user_meta_data) values
  ('5e000000-0000-0000-0000-00000000000a', 'pa@macht', '{"username":"pw_admin"}'),
  ('5e000000-0000-0000-0000-000000000001', 'p1@macht', '{"username":"pw_ada"}'),
  ('5e000000-0000-0000-0000-000000000002', 'p2@macht', '{"username":"pw_ben"}'),
  ('5e000000-0000-0000-0000-000000000003', 'p3@macht', '{"username":"pw_cem"}');
insert into public.site_admins (user_id) values ('5e000000-0000-0000-0000-00000000000a');
update public.profiles set status = 'Schlimmer Status', avatar_path = '5e000000-0000-0000-0000-000000000001/1.jpg'
 where id = '5e000000-0000-0000-0000-000000000001';
insert into storage.objects (bucket_id, name) values
  ('avatars', '5e000000-0000-0000-0000-000000000001/1.jpg'),
  ('avatars', '5e000000-0000-0000-0000-000000000001/alt.jpg'),
  ('avatars', 'groups/5e000000-0000-0000-0000-0000000000a1/g.jpg');
-- Gruppe A1 (ada Admin, ben), Gruppe A2 (ben), Privatchat D (ada, ben)
insert into public.rooms (id, name, kind, is_public, created_by, avatar_path) values
  ('5e000000-0000-0000-0000-0000000000a1', 'Macht-Gruppe', 'group', false, '5e000000-0000-0000-0000-000000000001', 'groups/5e000000-0000-0000-0000-0000000000a1/g.jpg'),
  ('5e000000-0000-0000-0000-0000000000a2', 'Zweite', 'group', false, '5e000000-0000-0000-0000-000000000002', null),
  ('5e000000-0000-0000-0000-0000000000d1', null, 'dm', false, '5e000000-0000-0000-0000-000000000001', null);
insert into public.room_members (room_id, user_id, role) values
  ('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000001', 'admin'),
  ('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'member'),
  ('5e000000-0000-0000-0000-0000000000a2', '5e000000-0000-0000-0000-000000000002', 'admin'),
  ('5e000000-0000-0000-0000-0000000000d1', '5e000000-0000-0000-0000-000000000001', 'member'),
  ('5e000000-0000-0000-0000-0000000000d1', '5e000000-0000-0000-0000-000000000002', 'member');
insert into public.messages (room_id, user_id, body, media_path, media_type, media) values
  ('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000001', 'Spam 1', null, null, null),
  ('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000001', '', '5e000000-0000-0000-0000-0000000000a1/f1.jpg', 'image',
     '[{"p":"5e000000-0000-0000-0000-0000000000a1/f1.jpg"},{"p":"5e000000-0000-0000-0000-0000000000a1/f2.jpg"}]'),
  ('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'Bleibt', null, null, null),
  ('5e000000-0000-0000-0000-0000000000d1', '5e000000-0000-0000-0000-000000000001', 'Privat bleibt', null, null, null);
insert into auth.sessions (id, user_id) values ('5e000000-0000-0000-0000-0000000005e5', '5e000000-0000-0000-0000-000000000003');
insert into auth.refresh_tokens (user_id, session_id) values ('5e000000-0000-0000-0000-000000000003', '5e000000-0000-0000-0000-0000000005e5');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ('5e000000-0000-0000-0000-000000000003', 'https://push.test/5e', 'x', 'y');

-- ---------- Rechte ----------
select test.ok(not has_function_privilege('anon', 'public.admin_set_username(uuid, text)', 'execute'), 'anon darf admin_set_username nicht');
select test.ok(has_function_privilege('authenticated', 'public.admin_set_username(uuid, text)', 'execute'), 'authenticated darf admin_set_username aufrufen');
select test.ok(has_function_privilege('authenticated', 'public.admin_sign_out_user(uuid)', 'execute'), 'authenticated darf admin_sign_out_user aufrufen');
select test.ok(has_function_privilege('authenticated', 'public.admin_user_avatar_allowed(text)', 'execute'), 'authenticated darf admin_user_avatar_allowed (Storage-Policy)');
select test.ok(has_function_privilege('authenticated', 'public.admin_get_user(uuid)', 'execute'), 'admin_get_user weiter aufrufbar');

set role authenticated;
-- ---------- Nicht-Admin ----------
select set_config('request.jwt.claim.sub', '5e000000-0000-0000-0000-000000000002', false);
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-000000000001', 'Hacker')$$, 'Nicht erlaubt', 'Nicht-Admin: kein Umbenennen');
select test.fails($$select public.admin_clear_avatar('5e000000-0000-0000-0000-000000000001')$$, 'Nicht erlaubt', 'Nicht-Admin: kein Profilbild löschen');
select test.fails($$select public.admin_set_status('5e000000-0000-0000-0000-000000000001', null)$$, 'Nicht erlaubt', 'Nicht-Admin: kein Status');
select test.fails($$select public.admin_clear_group_avatar('5e000000-0000-0000-0000-0000000000a1')$$, 'Nicht erlaubt', 'Nicht-Admin: kein Gruppenbild');
select test.fails($$select public.admin_add_member('5e000000-0000-0000-0000-0000000000a2', '5e000000-0000-0000-0000-000000000002')$$, 'Nicht erlaubt', 'Nicht-Admin: niemanden hinzufügen');
select test.fails($$select public.admin_set_member_role('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'admin')$$, 'Nicht erlaubt', 'Nicht-Admin: keine Rollen');
select test.fails($$select public.admin_delete_user_messages('5e000000-0000-0000-0000-000000000001')$$, 'Nicht erlaubt', 'Nicht-Admin: keine Massenlöschung');
select test.fails($$select public.admin_sign_out_user('5e000000-0000-0000-0000-000000000001')$$, 'Nicht erlaubt', 'Nicht-Admin: niemanden abmelden');
select test.ok(not public.admin_user_avatar_allowed('5e000000-0000-0000-0000-000000000001/1.jpg'), 'Nicht-Admin: fremdes Profilbild nicht löschbar');
select test.fails($$update public.profiles set logout_at = now() where id = '5e000000-0000-0000-0000-000000000002'$$, 'permission denied', 'logout_at nicht direkt änderbar');
select test.fails($$update public.profiles set username = 'pw_neu' where id = '5e000000-0000-0000-0000-000000000002'$$, 'permission denied', 'username weiter nicht direkt änderbar');

-- ---------- Admin ----------
select set_config('request.jwt.claim.sub', '5e000000-0000-0000-0000-00000000000a', false);
-- Name
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-000000000001', 'ab')$$, '3 bis 20', 'Name zu kurz');
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-000000000001', 'mit leer')$$, 'Buchstaben', 'Name mit Leerzeichen');
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-000000000001', 'PW_BEN')$$, 'schon vergeben', 'Name vergeben (Groß-/Kleinschreibung egal)');
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-0000000000ff', 'Niemand')$$, 'nicht gefunden', 'Unbekannte Person');
select test.ok((public.admin_set_username('5e000000-0000-0000-0000-000000000001', '  Ada_Neu ')->>'username') = 'Ada_Neu', 'Admin ändert Namen (getrimmt)');
select test.ok((select username = 'Ada_Neu' and username_changed_at > now() - interval '1 minute' from public.profiles where id = '5e000000-0000-0000-0000-000000000001'), 'Name gespeichert, 24-Std.-Sperre gesetzt');
-- Status
select test.fails($$select public.admin_set_status('5e000000-0000-0000-0000-000000000001', repeat('x', 61))$$, '60 Zeichen', 'Status zu lang');
select test.ok((public.admin_set_status('5e000000-0000-0000-0000-000000000001', 'Netter Status')->>'status') = 'Netter Status', 'Status geändert');
select public.admin_set_status('5e000000-0000-0000-0000-000000000001', '   ');
select test.ok((select status is null from public.profiles where id = '5e000000-0000-0000-0000-000000000001'), 'Leerer Status löscht ihn');
-- Profilbild
select test.ok(public.admin_user_avatar_allowed('5e000000-0000-0000-0000-000000000001/1.jpg'), 'Admin darf Profilbild-Datei löschen');
select test.ok(not public.admin_user_avatar_allowed('5e000000-0000-0000-0000-000000000001/x/1.jpg'), 'aber nur eine Ordnerebene');
select test.ok(not public.admin_user_avatar_allowed('irgendwas/1.jpg'), 'aber nur Nutzer-Ordner');
select test.ok((select jsonb_array_length(public.admin_clear_avatar('5e000000-0000-0000-0000-000000000001')->'paths') = 2), 'Profilbild entfernt: 2 Dateien zum Löschen');
select test.ok((select avatar_path is null from public.profiles where id = '5e000000-0000-0000-0000-000000000001'), 'avatar_path ist leer');
reset role;
delete from storage.objects where name like '5e000000-0000-0000-0000-000000000001/%';
set role authenticated;
select test.fails($$select public.admin_clear_avatar('5e000000-0000-0000-0000-000000000001')$$, 'Kein Profilbild', 'Zweites Mal: nichts zu löschen');
-- Gruppenbild
select test.fails($$select public.admin_clear_group_avatar('5e000000-0000-0000-0000-0000000000d1')$$, 'Nur in Gruppen', 'Privatchat hat kein Gruppenbild');
select test.ok((select public.admin_clear_group_avatar('5e000000-0000-0000-0000-0000000000a1')->'paths' = '["groups/5e000000-0000-0000-0000-0000000000a1/g.jpg"]'::jsonb), 'Gruppenbild entfernt');
reset role;
select test.ok((select avatar_path is null from public.rooms where id = '5e000000-0000-0000-0000-0000000000a1'), 'rooms.avatar_path leer');
set role authenticated;
-- Mitglieder und Rollen
select public.admin_add_member('5e000000-0000-0000-0000-0000000000a2', '5e000000-0000-0000-0000-000000000003');
reset role;
select test.ok((select count(*) = 1 from public.room_members where room_id = '5e000000-0000-0000-0000-0000000000a2' and user_id = '5e000000-0000-0000-0000-000000000003'), 'Person hinzugefügt');
set role authenticated;
select test.fails($$select public.admin_add_member('5e000000-0000-0000-0000-0000000000a2', '5e000000-0000-0000-0000-000000000003')$$, 'Schon Mitglied', 'doppelt hinzufügen');
select test.fails($$select public.admin_add_member('5e000000-0000-0000-0000-0000000000d1', '5e000000-0000-0000-0000-000000000003')$$, 'Nur in Gruppen', 'nicht in Privatchats');
select public.admin_set_member_role('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'admin');
reset role;
select test.ok((select role = 'admin' from public.room_members where room_id = '5e000000-0000-0000-0000-0000000000a1' and user_id = '5e000000-0000-0000-0000-000000000002'), 'ben ist Gruppen-Admin');
set role authenticated;
select public.admin_set_member_role('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000001', 'member');
select test.fails($$select public.admin_set_member_role('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'member')$$, 'mindestens ein', 'letzter Gruppen-Admin bleibt');
select test.fails($$select public.admin_set_member_role('5e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-000000000002', 'chef')$$, 'Ungültige Rolle', 'unbekannte Rolle');
-- Alle Gruppennachrichten löschen
select test.ok((select (r->>'deleted')::int = 2 and r->'media_paths' @> '["5e000000-0000-0000-0000-0000000000a1/f1.jpg","5e000000-0000-0000-0000-0000000000a1/f2.jpg"]'::jsonb
                   and jsonb_array_length(r->'media_paths') = 2
                  from (select public.admin_delete_user_messages('5e000000-0000-0000-0000-000000000001') r) s), 'Gruppennachrichten gelöscht, nur Dateien im Gruppenordner');
reset role;
select test.ok((select count(*) = 1 from public.messages where room_id = '5e000000-0000-0000-0000-0000000000d1'), 'Privatchat bleibt unberührt');
select test.ok((select count(*) = 1 from public.messages where room_id = '5e000000-0000-0000-0000-0000000000a1'), 'Nachrichten anderer bleiben');
set role authenticated;
-- Abmelden
select test.fails($$select public.admin_sign_out_user('5e000000-0000-0000-0000-00000000000a')$$, 'nicht selbst', 'sich selbst nicht abmelden');
select test.ok((select (r->>'sessions_deleted')::boolean and (r->>'push_devices')::int = 1 from (select public.admin_sign_out_user('5e000000-0000-0000-0000-000000000003') r) s), 'cem abgemeldet');
reset role;
select test.ok((select count(*) = 0 from auth.sessions where user_id = '5e000000-0000-0000-0000-000000000003'), 'Sitzungen gelöscht');
select test.ok((select count(*) = 0 from auth.refresh_tokens where user_id = '5e000000-0000-0000-0000-000000000003'), 'Refresh-Tokens gelöscht');
select test.ok((select count(*) = 0 from public.push_subscriptions where user_id = '5e000000-0000-0000-0000-000000000003'), 'Push-Geräte gelöscht');
select test.ok((select logout_at > now() - interval '1 minute' from public.profiles where id = '5e000000-0000-0000-0000-000000000003'), 'logout_at gesetzt');
-- Protokoll
select test.ok((select count(distinct action) = 10 from public.admin_audit_log where admin_id = '5e000000-0000-0000-0000-00000000000a'
                 and action in ('rename_user', 'set_status', 'clear_status', 'clear_avatar', 'clear_group_avatar', 'add_member',
                                'make_group_admin', 'remove_group_admin', 'delete_user_messages', 'sign_out_user')), 'Alle Aktionen im Protokoll');
select test.ok((select details->>'old_name' = 'pw_ada' from public.admin_audit_log where action = 'rename_user' and target_id = '5e000000-0000-0000-0000-000000000001'), 'Protokoll: alter Name');
-- Detail-Ansicht liefert die neuen Felder
set role authenticated;
select test.ok((select r ? 'logout_at' and (r->>'group_message_count')::int = 0 from (select public.admin_get_user('5e000000-0000-0000-0000-000000000001') r) s), 'admin_get_user: neue Felder');
reset role;
-- Ohne auth.sessions (falls Supabase den Zugriff verweigert): Abmelden klappt trotzdem über logout_at
drop table auth.refresh_tokens; drop table auth.sessions;
set role authenticated;
select test.ok((select (r->>'push_devices')::int = 0 from (select public.admin_sign_out_user('5e000000-0000-0000-0000-000000000002') r) s), 'Abmelden auch ohne auth.sessions');
reset role;
-- anon: nichts
set role anon;
select test.fails($$select public.admin_set_username('5e000000-0000-0000-0000-000000000001', 'anon_x')$$, 'permission denied', 'anon: admin_set_username verboten');
select test.fails($$select public.admin_sign_out_user('5e000000-0000-0000-0000-000000000001')$$, 'permission denied', 'anon: admin_sign_out_user verboten');
reset role;
