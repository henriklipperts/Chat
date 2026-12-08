-- Prüfungen für migration-36.sql (Anzeigename mit Emoji, Leerzeichen und Sonderzeichen; getrennter Anmeldename). IDs 36…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data, encrypted_password) values
  ('36000000-0000-0000-0000-000000000001', 'u36000000000000000000000000000001@proj.supabase.co', '{"username":"dn_ada"}', extensions.crypt('adapass', extensions.gen_salt('bf', 4))),
  ('36000000-0000-0000-0000-000000000002', 'u36000000000000000000000000000002@proj.supabase.co', '{"username":"dn_ben"}', null),
  ('36000000-0000-0000-0000-00000000000a', 'u3600000000000000000000000000000a@proj.supabase.co', '{"username":"dn_admin"}', null);
insert into public.site_admins (user_id) values ('36000000-0000-0000-0000-00000000000a') on conflict do nothing;

-- ---------- Rechte und Grundlagen ----------
select test.ok(not has_table_privilege('authenticated', 'public.login_names', 'select'), 'login_names nicht direkt lesbar');
select test.ok(not has_table_privilege('anon', 'public.login_names', 'select'), 'login_names nicht lesbar (anon)');
select test.ok(has_function_privilege('anon', 'public.login_name_free(text)', 'execute'), 'anon darf login_name_free');
select test.ok(not has_function_privilege('anon', 'public.my_login_name()', 'execute'), 'anon darf my_login_name nicht');
select test.ok(not has_function_privilege('anon', 'public.set_login_name(text)', 'execute'), 'anon darf set_login_name nicht');
select test.ok(not has_function_privilege('authenticated', 'public.login_name_pick(text, uuid)', 'execute'), 'Hilfsfunktion login_name_pick nicht aufrufbar');
select test.ok(not exists (select 1 from public.profiles p where not exists (select 1 from public.login_names l where l.user_id = p.id)), 'jedes Profil hat einen Anmeldenamen');
select test.ok((select name from public.login_names where user_id = '36000000-0000-0000-0000-000000000001') = 'dn_ada', 'neues Konto: Anmeldename = Registrierungsname');

-- ---------- Regeln für den Anzeigenamen ----------
select test.ok(public.display_name_clean('  Max   Mustermann ') = 'Max Mustermann', 'Leerzeichen außen weg, innen zu einem');
select test.ok(public.display_name_clean('Jürgen 🔥') = 'Jürgen 🔥', 'Umlaute und Emoji erlaubt');
select test.ok(public.display_name_clean('Zoë & Co. (8b) #1!') = 'Zoë & Co. (8b) #1!', 'Sonderzeichen erlaubt');
select test.ok(public.display_name_clean('🔥🔥') = '🔥🔥', 'zwei Emoji reichen');
select test.ok(public.display_name_len('👨‍👩‍👧‍👦') = 1, 'Familien-Emoji zählt als ein Zeichen');
select test.ok(public.display_name_len('👍🏽') = 1, 'Emoji mit Hautfarbe zählt als ein Zeichen');
select test.ok(public.display_name_clean('👨‍👩‍👧‍👦👍🏽') is not null, 'zwei zusammengesetzte Emoji gehen');
select test.ok(public.display_name_clean(repeat('a', 24)) is not null, '24 Zeichen gehen');
select test.fails($$select public.display_name_clean(repeat('a', 25))$$, '2 bis 24', '25 Zeichen zu lang');
select test.fails($$select public.display_name_clean(' x ')$$, '2 bis 24', 'ein Zeichen zu kurz');
select test.fails($$select public.display_name_clean('👍🏽')$$, '2 bis 24', 'ein Emoji allein zu kurz');
select test.fails($$select public.display_name_clean('Max@Home')$$, 'kein @', '@ verboten');
select test.fails($$select public.display_name_clean(E'Max​Mann')$$, 'unsichtbar', 'Null-Breite-Zeichen verboten');
select test.fails($$select public.display_name_clean(E'Max‮nam')$$, 'unsichtbar', 'Richtungsumkehr verboten');
select test.ok(public.display_name_clean(E'Max\nMann') = 'Max Mann', 'Zeilenumbruch wird zum Leerzeichen');
select test.ok(public.display_name_clean(E'Max Mann') = 'Max Mann', 'geschütztes Leerzeichen wird normal');

-- ---------- Eigenen Anzeigenamen ändern ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000001', false);
select test.ok((public.set_username('  Ada 🦄  Lovelace ')).username = 'Ada 🦄 Lovelace', 'set_username: Emoji und Leerzeichen');
select test.fails($$select public.set_username('Noch was')$$, 'erst in 24 Stunden', 'set_username: weiter einmal pro Tag');
select test.ok(public.my_login_name()->>'name' = 'dn_ada', 'Anmeldename bleibt beim Umbenennen');
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-000000000002', false);
select test.fails($$select public.set_username('ADA 🦄 LOVELACE')$$, 'schon vergeben', 'Anzeigename eindeutig, ohne Groß-/Kleinschreibung');
select test.fails($$select public.set_username('b@b')$$, 'kein @', 'set_username: @ abgelehnt');

-- ---------- Anmeldename ----------
select test.fails($$select public.set_login_name('mit leer')$$, 'nur Buchstaben', 'Benutzername zum Anmelden: keine Leerzeichen');
select test.fails($$select public.set_login_name('ab')$$, '3 bis 20', 'Anmeldename: zu kurz');
select test.fails($$select public.set_login_name('DN_ADA')$$, 'schon vergeben', 'Anmeldename eindeutig');
select test.ok(public.set_login_name(' dn_benni ')->>'name' = 'dn_benni', 'Anmeldename geändert');
select test.fails($$select public.set_login_name('dn_ben2')$$, 'erst in 24 Stunden', 'Anmeldename einmal pro Tag');
select test.ok((select username from public.profiles where id = '36000000-0000-0000-0000-000000000002') = 'dn_ben', 'Anzeigename bleibt beim Anmeldenamen-Wechsel');
select test.fails($$select public.admin_login_name('36000000-0000-0000-0000-000000000001')$$, 'Nicht erlaubt', 'admin_login_name nur für Admins');
reset role;

-- ---------- Anmelden mit dem Anmeldenamen (anon) ----------
set role anon;
select set_config('request.jwt.claim.sub', '', false);
select test.ok(public.login_email('DN_ADA') = 'u36000000000000000000000000000001@proj.supabase.co', 'login_email: Anmeldename');
select test.ok(public.login_email('Ada 🦄 Lovelace') is null, 'login_email: Anzeigename gilt nicht zum Anmelden');
select test.ok(public.login_email('dn_ben') is null, 'login_email: alter Anmeldename gilt nicht mehr');
select test.ok(public.login_email('dn_benni') is not null, 'login_email: neuer Anmeldename');
select test.ok(not public.login_name_free('dn_ada'), 'login_name_free: vergebener Anmeldename');
select test.ok(not public.login_name_free('dn_ben'), 'login_name_free: vergebener Anzeigename zählt auch');
select test.ok(public.login_name_free('dn_frei'), 'login_name_free: frei');
select test.ok((public.reset_password_with_code('Ada 🦄 Lovelace', 'AAAA-AAAA-AAAA-AAAA', 'neuespw1', 'proj.supabase.co'))->>'error' = 'Benutzername oder Code stimmt nicht.', 'Passwort vergessen: nur mit Anmeldenamen');
reset role;

-- ---------- Registrierung: Anmeldename schon vergeben ----------
select test.fails($$insert into auth.users (id, email, raw_user_meta_data) values ('36000000-0000-0000-0000-000000000003', 'x@y', '{"username":"Dn_Benni"}')$$,
  'schon vergeben', 'Registrierung mit vergebenem Anmeldenamen scheitert');

-- ---------- Admin ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '36000000-0000-0000-0000-00000000000a', false);
select test.ok((public.admin_set_username('36000000-0000-0000-0000-000000000002', ' Ben 😎 B. ')->>'username') = 'Ben 😎 B.', 'Admin setzt Anzeigenamen mit Emoji');
select test.fails($$select public.admin_set_username('36000000-0000-0000-0000-000000000002', 'x')$$, '2 bis 24', 'Admin: gleiche Regeln');
select test.ok(public.admin_login_name('36000000-0000-0000-0000-000000000002') = 'dn_benni', 'Admin sieht den Anmeldenamen');
select test.ok((public.admin_reset_password('36000000-0000-0000-0000-000000000002', 'proj.supabase.co'))->>'login' = 'dn_benni', 'Admin-Passwort: liefert Anmeldenamen');
-- Erwähnen, Privatchat und Gruppe mit Anzeigenamen voller Sonderzeichen
select test.ok(public.start_dm('ben 😎 b.') is not null, 'start_dm mit Anzeigenamen');
reset role;
