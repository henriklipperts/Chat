-- Prüfungen für migration-23.sql (Anmelden mit Benutzername, Wiederherstellungscode, Admin setzt Passwort zurück). IDs 5c…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- auth.sessions / auth.refresh_tokens wie bei Supabase (54-admin-powers löscht sie am Ende wieder)
create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null);
create table if not exists auth.refresh_tokens (id bigserial primary key, user_id varchar(255), session_id uuid references auth.sessions(id) on delete cascade);

insert into auth.users (id, email, raw_user_meta_data, encrypted_password) values
  ('5c000000-0000-0000-0000-00000000000a', 'u5c00000000000000000000000000000a@proj.supabase.co', '{"username":"ln_admin"}', extensions.crypt('adminpw', extensions.gen_salt('bf', 4))),
  ('5c000000-0000-0000-0000-000000000001', 'u5c000000000000000000000000000001@proj.supabase.co', '{"username":"ln_Neu"}', extensions.crypt('altpass', extensions.gen_salt('bf', 4))),
  ('5c000000-0000-0000-0000-000000000002', 'echt@mail.de', '{"username":"ln_alt"}', extensions.crypt('altpass', extensions.gen_salt('bf', 4))),
  ('5c000000-0000-0000-0000-000000000003', 'drei@mail.de', '{"username":"ln_drei"}', null);
insert into auth.identities (user_id, provider, provider_id, identity_data) values
  ('5c000000-0000-0000-0000-000000000002', 'email', '5c000000-0000-0000-0000-000000000002', '{"email":"echt@mail.de","sub":"x"}');
insert into public.site_admins (user_id) values ('5c000000-0000-0000-0000-00000000000a');
insert into auth.sessions (id, user_id) values ('5c000000-0000-0000-0000-0000000005e5', '5c000000-0000-0000-0000-000000000003');
insert into auth.refresh_tokens (user_id, session_id) values ('5c000000-0000-0000-0000-000000000003', '5c000000-0000-0000-0000-0000000005e5');

-- ---------- Rechte ----------
select test.ok(has_function_privilege('anon', 'public.login_email(text)', 'execute'), 'anon darf login_email');
select test.ok(has_function_privilege('anon', 'public.reset_password_with_code(text, text, text, text)', 'execute'), 'anon darf reset_password_with_code');
select test.ok(not has_function_privilege('anon', 'public.new_recovery_code()', 'execute'), 'anon darf keinen Code erzeugen');
select test.ok(not has_function_privilege('anon', 'public.admin_reset_password(uuid, text)', 'execute'), 'anon darf admin_reset_password nicht');
select test.ok(has_function_privilege('authenticated', 'public.use_username_login(text)', 'execute'), 'authenticated darf use_username_login');
select test.ok(has_function_privilege('authenticated', 'public.has_recovery_code()', 'execute'), 'authenticated darf has_recovery_code');
select test.ok(not has_function_privilege('authenticated', 'public.login_make_internal(uuid, text)', 'execute'), 'Hilfsfunktion login_make_internal nicht aufrufbar');
select test.ok(not has_function_privilege('authenticated', 'public.login_set_password(uuid, text)', 'execute'), 'Hilfsfunktion login_set_password nicht aufrufbar');
select test.ok(not has_function_privilege('anon', 'public.login_store_code(uuid)', 'execute'), 'Hilfsfunktion login_store_code nicht aufrufbar');
select test.ok(not has_table_privilege('authenticated', 'public.login_recovery', 'select'), 'login_recovery nicht lesbar');
select test.ok(not has_table_privilege('anon', 'public.login_recovery', 'select'), 'login_recovery nicht lesbar (anon)');

-- ---------- login_email ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.ok(public.login_email('ln_neu') = 'u5c000000000000000000000000000001@proj.supabase.co', 'login_email: interne Kennung, ohne Groß-/Kleinschreibung');
select test.ok(public.login_email('  LN_NEU ') is not null, 'login_email: Leerzeichen egal');
select test.ok(public.login_email('ln_alt') = 'email', 'login_email: echte E-Mail wird nie verraten');
select test.ok(public.login_email('gibtsnicht') is null, 'login_email: unbekannt = null');
select test.fails($$select public.use_username_login('proj.supabase.co')$$, 'permission denied', 'anon kann nichts umstellen');
reset role;

-- ---------- Umstellen auf Benutzername ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '5c000000-0000-0000-0000-000000000002', false);
select test.fails($$select public.use_username_login('böse domain')$$, 'Ungültige Anmelde-Domain', 'Domain wird geprüft');
select test.ok(public.use_username_login('Proj.Supabase.co') = 'u5c000000000000000000000000000002@proj.supabase.co', 'use_username_login liefert interne Kennung');
select test.ok(public.use_username_login('anders.supabase.co') = 'u5c000000000000000000000000000002@proj.supabase.co', 'zweiter Aufruf ändert nichts');
reset role;
select test.ok((select email from auth.users where id = '5c000000-0000-0000-0000-000000000002') = 'u5c000000000000000000000000000002@proj.supabase.co', 'echte E-Mail in auth.users überschrieben');
select test.ok((select identity_data->>'email' from auth.identities where user_id = '5c000000-0000-0000-0000-000000000002') = 'u5c000000000000000000000000000002@proj.supabase.co', 'auth.identities nachgezogen');
select test.ok((select identity_data->>'sub' from auth.identities where user_id = '5c000000-0000-0000-0000-000000000002') = 'x', 'übrige identity_data bleibt');
set role anon;
select test.ok(public.login_email('ln_alt') = 'u5c000000000000000000000000000002@proj.supabase.co', 'nach dem Umstellen: Anmeldung mit Benutzername');
reset role;

-- ---------- Wiederherstellungscode ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '5c000000-0000-0000-0000-000000000001', false);
select test.ok(not public.has_recovery_code(), 'noch kein Code');
create temp table codes (n int, c text);
grant all on codes to anon, authenticated;
insert into codes select 1, public.new_recovery_code();
select test.ok((select c from codes where n = 1) ~ '^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){3}$', 'Code hat das Format XXXX-XXXX-XXXX-XXXX ohne 0/O/1/I/L');
select test.ok(public.has_recovery_code(), 'jetzt mit Code');
reset role;
select test.ok((select code_hash from public.login_recovery where user_id = '5c000000-0000-0000-0000-000000000001') like '$2a$%', 'gespeichert wird nur ein bcrypt-Hash');
select test.ok(not exists (select 1 from public.login_recovery where code_hash = (select c from codes where n = 1)), 'Klartext nirgends gespeichert');

set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.ok((public.reset_password_with_code('ln_neu', (select c from codes where n = 1), '123', 'proj.supabase.co'))->>'error' like '%mindestens 6%', 'zu kurzes Passwort abgelehnt');
select test.ok((public.reset_password_with_code('ln_neu', 'AAAA-AAAA-AAAA-AAAA', 'neuespw1', 'proj.supabase.co'))->>'ok' = 'false', 'falscher Code abgelehnt');
select test.ok((public.reset_password_with_code('gibtsnicht', 'AAAA-AAAA-AAAA-AAAA', 'neuespw1', 'proj.supabase.co'))->>'error' = 'Benutzername oder Code stimmt nicht.', 'unbekannter Name: gleiche Meldung');
select test.ok((public.reset_password_with_code('ln_drei', 'AAAA-AAAA-AAAA-AAAA', 'neuespw1', 'proj.supabase.co'))->>'error' = 'Benutzername oder Code stimmt nicht.', 'Konto ohne Code: gleiche Meldung');
reset role;
select test.ok((select fails from public.login_recovery where user_id = '5c000000-0000-0000-0000-000000000001') = 1, 'Fehlversuch wird gezählt (nicht zurückgerollt)');

set role anon;
-- richtiger Code, klein geschrieben und mit Leerzeichen statt Bindestrichen
insert into codes select 2, (public.reset_password_with_code('LN_neu', lower(replace((select c from codes where n = 1), '-', ' ')), 'neuespw1', 'proj.supabase.co'))::text;
reset role;
select test.ok(((select c from codes where n = 2)::jsonb)->>'ok' = 'true', 'richtiger Code setzt das Passwort');
select test.ok(((select c from codes where n = 2)::jsonb)->>'email' = 'u5c000000000000000000000000000001@proj.supabase.co', 'liefert die Kennung zum Anmelden');
select test.ok(((select c from codes where n = 2)::jsonb)->>'code' <> (select c from codes where n = 1), 'liefert einen neuen Code');
select test.ok((select encrypted_password = extensions.crypt('neuespw1', encrypted_password) from auth.users where id = '5c000000-0000-0000-0000-000000000001'), 'neues Passwort gilt (bcrypt wie Supabase)');
select test.ok((select logout_at is not null from public.profiles where id = '5c000000-0000-0000-0000-000000000001'), 'andere Geräte werden abgemeldet');
set role anon;
select test.ok((public.reset_password_with_code('ln_neu', (select c from codes where n = 1), 'nochmal1', 'proj.supabase.co'))->>'ok' = 'false', 'alter Code ist verbraucht');
-- 5 Fehlversuche sperren 15 Minuten, auch für den richtigen Code
select public.reset_password_with_code('ln_neu', 'BBBB-BBBB-BBBB-BBBB', 'nochmal1', 'proj.supabase.co') from generate_series(1, 4);
select test.ok((public.reset_password_with_code('ln_neu', ((select c from codes where n = 2)::jsonb)->>'code', 'nochmal1', 'proj.supabase.co'))->>'error' like 'Zu viele falsche Versuche%', 'nach 5 Fehlversuchen gesperrt, auch mit richtigem Code');
reset role;
update public.login_recovery set locked_until = now() - interval '1 second' where user_id = '5c000000-0000-0000-0000-000000000001';
set role anon;
select test.ok((public.reset_password_with_code('ln_neu', ((select c from codes where n = 2)::jsonb)->>'code', 'nochmal1', 'proj.supabase.co'))->>'ok' = 'true', 'nach der Sperre klappt der richtige Code');
reset role;

-- ---------- Admin setzt Passwort zurück ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '5c000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.admin_reset_password('5c000000-0000-0000-0000-000000000003', 'proj.supabase.co')$$, 'Nicht erlaubt', 'Nicht-Admin: kein Zurücksetzen');
select set_config('request.jwt.claim.sub', '5c000000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.admin_reset_password('5c000000-0000-0000-0000-00000000000a', 'proj.supabase.co')$$, 'eigenes Passwort', 'Admin: eigenes Passwort nicht hier');
insert into codes select 3, (public.admin_reset_password('5c000000-0000-0000-0000-000000000003', 'proj.supabase.co'))::text;
reset role;
select test.ok(((select c from codes where n = 3)::jsonb)->>'password' ~ '^[a-z]{4}-[a-z]{4}-[2-9]{2}$', 'vorläufiges Passwort ist gut lesbar');
select test.ok(((select c from codes where n = 3)::jsonb)->>'username' = 'ln_drei', 'liefert den Benutzernamen');
select test.ok((select encrypted_password = extensions.crypt(((select c from codes where n = 3)::jsonb)->>'password', encrypted_password) from auth.users where id = '5c000000-0000-0000-0000-000000000003'), 'vorläufiges Passwort gilt');
select test.ok((select email from auth.users where id = '5c000000-0000-0000-0000-000000000003') = 'u5c000000000000000000000000000003@proj.supabase.co', 'Konto danach mit Benutzername');
select test.ok(not exists (select 1 from auth.refresh_tokens where user_id = '5c000000-0000-0000-0000-000000000003'), 'Anmeldungen gelöscht');
select test.ok(exists (select 1 from public.admin_audit_log where action = 'reset_password' and target_id = '5c000000-0000-0000-0000-000000000003'), 'steht im Protokoll');
select test.ok(not exists (select 1 from public.admin_audit_log where action = 'reset_password' and details::text like '%' || (((select c from codes where n = 3)::jsonb)->>'password') || '%'), 'Passwort steht nicht im Protokoll');

-- Konto löschen räumt den Code mit ab
delete from auth.users where id = '5c000000-0000-0000-0000-000000000001';
delete from public.profiles where id = '5c000000-0000-0000-0000-000000000001';
select test.ok(not exists (select 1 from public.login_recovery where user_id = '5c000000-0000-0000-0000-000000000001'), 'Code wird mit dem Profil gelöscht');

select 'migration-23 Prüfungen fertig' as ergebnis;
