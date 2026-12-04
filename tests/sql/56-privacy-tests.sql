-- Prüfungen für migration-24.sql (Chat-Anfragen, Blockieren, Stummschalten, „Wer darf mich anschreiben?“). Eigene IDs 5a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('5a000000-0000-0000-0000-000000000001', 'p1@priv', '{"username":"pr_ada"}'),
  ('5a000000-0000-0000-0000-000000000002', 'p2@priv', '{"username":"pr_ben"}'),
  ('5a000000-0000-0000-0000-000000000003', 'p3@priv', '{"username":"pr_cem"}'),
  ('5a000000-0000-0000-0000-000000000004', 'p4@priv', '{"username":"pr_dia"}'),
  ('5a000000-0000-0000-0000-000000000005', 'p5@priv', '{"username":"pr_eda"}'),
  ('5a000000-0000-0000-0000-000000000006', 'p6@priv', '{"username":"pr_fay"}'),
  ('5a000000-0000-0000-0000-00000000000a', 'pa@priv', '{"username":"pr_adm"}');
insert into public.site_admins (user_id) values ('5a000000-0000-0000-0000-00000000000a');
-- private Gruppe mit ada und cem (= Kontakte); alle sind außerdem in der öffentlichen Gruppe „Allgemein“
insert into public.rooms (id, name, kind, is_public) values ('5a0000aa-0000-0000-0000-000000000001', 'Privat AC', 'group', false);
insert into public.room_members (room_id, user_id, role) values
  ('5a0000aa-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000001', 'admin'),
  ('5a0000aa-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000003', 'member');
-- alter Privatchat zwischen ben und dia (ohne gemeinsame private Gruppe): bleibt wie er ist
insert into public.rooms (id, kind) values ('5a0000dd-0000-0000-0000-000000000001', 'dm');
insert into public.room_members (room_id, user_id) values
  ('5a0000dd-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000002'),
  ('5a0000dd-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-000000000004');

create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

set role authenticated;
-- 1) ada → ben: keine Kontakte, also eine Anfrage
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
insert into t values ('r_ab', public.start_dm('pr_ben'));
select test.ok((select count(*) = 1 from public.room_members where room_id = (select v from t where k = 'r_ab')), 'Anfrage: nur der Absender ist Mitglied');
select test.ok((select status = 'pending' from public.chat_requests where room_id = (select v from t where k = 'r_ab')), 'Anfrage offen');
select test.ok(public.start_dm('pr_ben') = (select v from t where k = 'r_ab'), 'nochmal schreiben öffnet denselben Chat');
select test.fails($$insert into public.messages (room_id, user_id, body, media_type, media_path) values ((select v from t where k = 'r_ab'), auth.uid(), '', 'image', 'x/y.jpg')$$, 'nur Textnachrichten', 'offene Anfrage: kein Foto');
insert into public.messages (room_id, user_id, body) select (select v from t where k = 'r_ab'), auth.uid(), 'Hallo ' || g from generate_series(1, 5) g;
select test.fails($$insert into public.messages (room_id, user_id, body) values ((select v from t where k = 'r_ab'), auth.uid(), 'Nummer 6')$$, 'Höchstens 5', 'offene Anfrage: höchstens 5 Nachrichten');
select test.ok((public.my_chat_list()->'rooms') @> jsonb_build_array(jsonb_build_object('req', jsonb_build_object('to', '5a000000-0000-0000-0000-000000000002'))), 'Chatliste kennt die eigene offene Anfrage');
select test.ok((select count(*) = 1 from jsonb_array_elements(public.my_chat_list()->'profiles') p where p->>'username' = 'pr_ben'), 'Chatliste liefert das Profil der angefragten Person');
select test.fails($$insert into public.chat_requests (from_user, to_user) values (auth.uid(), '5a000000-0000-0000-0000-000000000004')$$, 'permission denied', 'kein direktes Anlegen von Anfragen');
select test.fails($$select public.accept_chat_request((select id from public.chat_requests where room_id = (select v from t where k = 'r_ab')))$$, 'nicht gefunden', 'Absender kann nicht selbst annehmen');

-- 2) ben sieht die Anfrage, aber nicht den Chat
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000002', false);
select test.ok((select count(*) = 0 from public.messages where room_id = (select v from t where k = 'r_ab')), 'angefragte Person kann den Chat nicht direkt lesen');
select test.ok(jsonb_array_length(public.my_privacy()->'requests') = 1, 'Anfrage erscheint bei ben');
select test.ok(jsonb_array_length(public.my_privacy()->'requests'->0->'messages') = 5, 'mit den 5 Nachrichten');
select test.ok(not ((public.my_chat_list()->'rooms')::text like '%' || (select v from t where k = 'r_ab') || '%'), 'Anfrage ist nicht in bens Chatliste');
select test.ok(public.start_dm('pr_dia') = '5a0000dd-0000-0000-0000-000000000001', 'alter Privatchat bleibt erhalten');
select test.ok(public.accept_chat_request((select id from public.chat_requests where room_id = (select v from t where k = 'r_ab'))) = (select v from t where k = 'r_ab'), 'annehmen');
select test.ok((select count(*) = 2 from public.room_members where room_id = (select v from t where k = 'r_ab')), 'nach dem Annehmen sind beide Mitglied');
select test.ok((select count(*) = 5 from public.messages where room_id = (select v from t where k = 'r_ab')), 'und ben liest die Nachrichten');
select test.ok((select count(*) = 0 from public.chat_requests where room_id = (select v from t where k = 'r_ab')), 'Anfrage erledigt');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
insert into public.messages (room_id, user_id, body, media_type, media_path) values ((select v from t where k = 'r_ab'), auth.uid(), '', 'image', 'x/z.jpg');
select test.ok(true, 'nach dem Annehmen gehen auch Fotos und mehr als 5 Nachrichten');

-- 3) Kontakte (gemeinsame private Gruppe) schreiben direkt
insert into t values ('r_ac', public.start_dm('pr_cem'));
select test.ok((select count(*) = 2 from public.room_members where room_id = (select v from t where k = 'r_ac')), 'Kontakt: direkt ein Chat');
select test.ok((select count(*) = 0 from public.chat_requests where from_user = auth.uid() and to_user = '5a000000-0000-0000-0000-000000000003'), 'Kontakt: keine Anfrage');

-- 4) „Wer darf mich anschreiben?“
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
select public.set_dm_policy('contacts');
select test.fails($$select public.set_dm_policy('jeder')$$, 'Ungültige', 'nur gültige Werte');
select test.fails($$insert into public.privacy_settings (user_id, dm_policy) values (auth.uid(), 'all')$$, 'permission denied', 'kein direktes Schreiben der Einstellung');
select test.ok((public.my_privacy()->>'policy') = 'contacts', 'Einstellung gespeichert');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 0 from public.privacy_settings), 'Einstellungen anderer unsichtbar');
select test.fails($$select public.start_dm('pr_dia')$$, 'nur Nachrichten von Kontakten', 'Nur Kontakte: keine Anfrage von Fremden');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
select public.set_dm_policy('none');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.start_dm('pr_dia')$$, 'keine neuen Chats', 'Niemand: keine neuen Chats');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-00000000000a', false);
insert into t values ('r_admd', public.start_dm('pr_dia'));
select test.ok((select count(*) = 2 from public.room_members where room_id = (select v from t where k = 'r_admd')), 'Site-Admin schreibt trotzdem direkt');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000002', false);
select test.ok(public.start_dm('pr_dia') = '5a0000dd-0000-0000-0000-000000000001', 'Niemand: bestehender Chat bleibt nutzbar');
insert into public.messages (room_id, user_id, body) values ('5a0000dd-0000-0000-0000-000000000001', auth.uid(), 'geht noch');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
select public.set_dm_policy('all');

-- 5) Ablehnen: Chat weg, 30 Tage keine neue Anfrage
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
insert into t values ('r_ad', public.start_dm('pr_dia'));
insert into public.messages (room_id, user_id, body) values ((select v from t where k = 'r_ad'), auth.uid(), 'Hi dia');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
select public.decline_chat_request((public.my_privacy()->'requests'->0->>'id')::uuid);
reset role;
select test.ok((select count(*) = 0 from public.rooms where id = (select v from t where k = 'r_ad')), 'abgelehnt: Chat gelöscht');
select test.ok((select count(*) = 0 from public.messages where room_id = (select v from t where k = 'r_ad')), 'abgelehnt: Nachrichten gelöscht');
set role authenticated;
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.start_dm('pr_dia')$$, 'abgelehnt', 'nach Ablehnen keine neue Anfrage');
-- umgekehrt: dia schreibt ada an → ist erlaubt (Anfrage an ada)
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
insert into t values ('r_da', public.start_dm('pr_ada'));
-- ada schreibt dia jetzt an = nimmt dias Anfrage an
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select test.ok(public.start_dm('pr_dia') = (select v from t where k = 'r_da'), 'Gegenanfrage: Schreiben nimmt die Anfrage an');
select test.ok((select count(*) = 2 from public.room_members where room_id = (select v from t where k = 'r_da')), 'beide Mitglied');

-- 6) Zurückziehen
insert into t values ('r_ae', public.start_dm('pr_eda'));
select public.withdraw_chat_request((select v from t where k = 'r_ae'));
select test.ok((select count(*) = 0 from public.room_members where room_id = (select v from t where k = 'r_ae')), 'zurückgezogen: Chat weg');
select test.ok((select count(*) = 0 from public.chat_requests where to_user = '5a000000-0000-0000-0000-000000000005'), 'zurückgezogen: Anfrage weg');

-- 7) Blockieren
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000003', false);
select test.fails($$select public.block_user(auth.uid())$$, 'selbst', 'sich selbst blockieren geht nicht');
select test.fails($$select public.block_user('5a000000-0000-0000-0000-00000000000a')$$, 'Admins', 'Admins kann man nicht blockieren');
select test.fails($$insert into public.user_blocks (blocker, blocked) values (auth.uid(), '5a000000-0000-0000-0000-000000000001')$$, 'permission denied', 'kein direktes Blockieren');
select public.touch_seen();
select public.block_user('5a000000-0000-0000-0000-000000000001');
select test.ok(jsonb_array_length(public.my_privacy()->'blocked') = 1, 'cem hat ada blockiert');
select test.fails($$insert into public.messages (room_id, user_id, body) values ((select v from t where k = 'r_ac'), auth.uid(), 'x')$$, 'keine Nachrichten mehr', 'blockierend: im alten Chat nicht schreiben');
select test.ok(public.start_dm('pr_ada') = (select v from t where k = 'r_ac'), 'blockierend: alter Chat lässt sich öffnen');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 0 from public.user_blocks), 'ada sieht nicht, wer sie blockiert hat (Tabelle)');
select test.ok((public.my_privacy()->'hidden') ? '5a000000-0000-0000-0000-000000000003', 'App erfährt nur: bei cem keinen Online-Status zeigen');
select test.ok((select count(*) = 0 from public.user_seen where user_id = '5a000000-0000-0000-0000-000000000003'), 'blockiert: kein „zuletzt online“');
select test.fails($$insert into public.messages (room_id, user_id, body) values ((select v from t where k = 'r_ac'), auth.uid(), 'Hallo?')$$, 'keine Nachrichten mehr', 'blockiert: im alten Chat nicht schreiben');
select test.ok(public.start_dm('pr_cem') = (select v from t where k = 'r_ac'), 'alter Chat lässt sich noch öffnen (lesen)');
-- Gruppen: ada kann cem nicht hinzufügen
insert into t values ('g_new', public.create_group('Neue Gruppe', false, array['pr_cem', 'pr_ben']));
select test.ok((select count(*) = 2 from public.room_members where room_id = (select v from t where k = 'g_new')), 'Gruppe erstellt, cem still übersprungen');
select test.ok((select count(*) = 0 from public.room_members where room_id = (select v from t where k = 'g_new') and user_id = '5a000000-0000-0000-0000-000000000003'), 'cem nicht in der neuen Gruppe');
select test.fails($$select public.add_member((select v from t where k = 'g_new'), 'pr_cem')$$, 'nicht von dir hinzugefügt', 'add_member: klare Meldung');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000002', false);
select test.ok((select count(*) = 1 from public.user_seen where user_id = '5a000000-0000-0000-0000-000000000003'), 'andere sehen cems „zuletzt online“ weiter');
-- Site-Admin fügt trotzdem hinzu
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-00000000000a', false);
reset role;
insert into public.room_members (room_id, user_id, role) values ((select v from t where k = 'g_new'), '5a000000-0000-0000-0000-00000000000a', 'admin');
set role authenticated;
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-00000000000a', false);
select public.add_member((select v from t where k = 'g_new'), 'pr_cem');
select test.ok((select count(*) = 1 from public.room_members where room_id = (select v from t where k = 'g_new') and user_id = '5a000000-0000-0000-0000-000000000003'), 'Site-Admin darf hinzufügen');
-- Entsperren
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000003', false);
select public.unblock_user('5a000000-0000-0000-0000-000000000001');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
insert into public.messages (room_id, user_id, body) values ((select v from t where k = 'r_ac'), auth.uid(), 'wieder da');
select test.ok(true, 'nach dem Entsperren geht Schreiben wieder');

-- 8) Ablehnen und blockieren in einem Schritt
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000005', false);
insert into t values ('r_eb', public.start_dm('pr_ben'));
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000002', false);
select public.decline_chat_request((public.my_privacy()->'requests'->0->>'id')::uuid, true);
select test.ok((public.my_privacy()->'blocked') ? '5a000000-0000-0000-0000-000000000005', 'ablehnen + blockieren');
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000005', false);
select test.fails($$select public.start_dm('pr_ben')$$, 'keine Nachricht schreiben', 'blockiert: keine neue Anfrage');
-- Blockieren erledigt offene Anfragen
insert into t values ('r_ed', public.start_dm('pr_dia'));
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000004', false);
select public.block_user('5a000000-0000-0000-0000-000000000005');
select test.ok(jsonb_array_length(public.my_privacy()->'requests') = 0, 'Blockieren entfernt offene Anfrage');
reset role;
select test.ok((select count(*) = 0 from public.rooms where id = (select v from t where k = 'r_ed')), 'und ihren Chat');
set role authenticated;

-- 9) Stummschalten
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000001', false);
select public.set_room_muted('5a0000aa-0000-0000-0000-000000000001', true);
select test.ok((select muted from public.room_members where room_id = '5a0000aa-0000-0000-0000-000000000001' and user_id = auth.uid()), 'stumm geschaltet');
select test.ok((public.my_chat_list()->'rooms') @> jsonb_build_array(jsonb_build_object('muted', true)), 'Chatliste kennt stumm');
select test.fails($$update public.room_members set muted = false where user_id = auth.uid()$$, 'permission denied', 'kein direktes Ändern von muted');
select test.fails($$select public.set_room_muted('5a0000dd-0000-0000-0000-000000000001', true)$$, 'Kein Mitglied', 'nur eigene Chats');
select public.set_room_muted('5a0000aa-0000-0000-0000-000000000001', false);

-- 10) Höchstens 10 neue Anfragen pro Tag
reset role;
insert into auth.users (id, email, raw_user_meta_data)
select ('5a0000f0-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'f' || g || '@priv', jsonb_build_object('username', 'pr_f' || g) from generate_series(1, 11) g;
set role authenticated;
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000006', false);
select public.start_dm('pr_f' || g) from generate_series(1, 10) g;
select test.fails($$select public.start_dm('pr_f11')$$, '10 Chat-Anfragen', 'höchstens 10 Anfragen pro Tag');

-- 11) Datenexport, Rechte
select set_config('request.jwt.claim.sub', '5a000000-0000-0000-0000-000000000002', false);
select test.ok(jsonb_array_length(public.export_my_data()->'blockiert') = 1, 'Datenexport enthält Blockierte');
select test.ok((public.export_my_data()->'privatsphaere'->>'wer_darf_schreiben') = 'all', 'Datenexport enthält die Einstellung');
select test.fails($$select public.is_blocked_between(auth.uid(), auth.uid())$$, 'permission denied', 'interne Hilfsfunktion nicht aufrufbar');
select test.fails($$select public.are_contacts(auth.uid(), auth.uid())$$, 'permission denied', 'interne Hilfsfunktion nicht aufrufbar (Kontakte)');
reset role;
set role anon;
select test.fails($$select public.start_dm('pr_ben')$$, 'permission denied', 'anon: start_dm verboten');
select test.fails($$select public.my_privacy()$$, 'permission denied', 'anon: my_privacy verboten');
select test.fails($$select count(*) from public.chat_requests$$, 'permission denied', 'anon: keine Anfragen lesen');
reset role;
-- Konto löschen räumt auf
delete from auth.users where id = '5a000000-0000-0000-0000-000000000005';
select test.ok((select count(*) = 0 from public.user_blocks where blocked = '5a000000-0000-0000-0000-000000000005' or blocker = '5a000000-0000-0000-0000-000000000005'), 'Konto löschen: Blockierungen weg');
select test.ok((select count(*) = 0 from public.chat_requests where from_user = '5a000000-0000-0000-0000-000000000005'), 'Konto löschen: Anfragen weg');
