-- Prüfungen für migration-21.sql (Fragen vom Admin als Pflicht-Popup). Eigene IDs 5f…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('5f000000-0000-0000-0000-00000000000a', 'qa@fragen', '{"username":"fr_admin","legal_version":"2026-12-04","age_group":"16+"}'),
  ('5f000000-0000-0000-0000-000000000001', 'q1@fragen', '{"username":"fr_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('5f000000-0000-0000-0000-000000000002', 'q2@fragen', '{"username":"fr_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('5f000000-0000-0000-0000-000000000003', 'q3@fragen', '{"username":"fr_cem","legal_version":"2026-12-04","age_group":"16+"}');
insert into public.site_admins (user_id) values ('5f000000-0000-0000-0000-00000000000a');
create temp table qid (k text primary key, id uuid);
grant all on qid to authenticated;

set role authenticated;
-- Nicht-Admin darf nichts anlegen und nichts auswerten
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.admin_create_question('yesno', 'Hack?')$$, 'Nicht erlaubt', 'Nicht-Admin: keine Frage anlegen');
select test.fails($$insert into public.site_questions (kind, title) values ('notice', 'direkt')$$, 'permission denied', 'kein direktes Einfügen');
select test.fails($$select public.admin_list_questions()$$, 'Nicht erlaubt', 'Nicht-Admin: keine Liste');

-- Admin legt Fragen an
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.admin_create_question('poll', 'Nur eine', null, '["A"]'::jsonb)$$, '2 bis 10', 'Umfrage braucht 2 Antworten');
select test.fails($$select public.admin_create_question('poll', 'Leer', null, '["A","  "]'::jsonb)$$, '2 bis 10', 'leere Antworten zählen nicht');
select test.fails($$select public.admin_create_question('quiz', 'x')$$, 'Unbekannte Art', 'unbekannte Art');
select test.fails($$select public.admin_create_question('notice', '   ')$$, 'Titel', 'Titel fehlt');
select test.fails($$select public.admin_create_question('notice', 'alt', null, null, null, now() - interval '1 hour')$$, 'Zukunft', 'Ende in der Vergangenheit');
select test.fails($$select public.admin_create_question('notice', 'niemand', null, null, array['5f000000-0000-0000-0000-00000000000a']::uuid[])$$, 'mindestens eine Person', 'nur sich selbst als Ziel');
insert into qid values
  ('poll',  public.admin_create_question('poll', 'Wohin geht der Ausflug?', 'Bitte bis Freitag', '["Zoo"," Museum ","Kletterpark"]'::jsonb)),
  ('yesno', public.admin_create_question('yesno', 'Kommst du zum Treffen?')),
  ('text',  public.admin_create_question('text', 'Was wünschst du dir?', null, null, array['5f000000-0000-0000-0000-000000000001','5f000000-0000-0000-0000-000000000002']::uuid[])),
  ('stars', public.admin_create_question('stars', 'Wie gefällt dir die App?')),
  ('note',  public.admin_create_question('notice', 'Neue Regeln', 'Bitte freundlich bleiben.'));
select test.ok((select options = '["Zoo","Museum","Kletterpark"]'::jsonb from public.site_questions where id = (select id from qid where k = 'poll')), 'Antworten werden getrimmt');
select test.ok((select count(*) = 0 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid in (select id from qid)), 'Admin bekommt seine eigenen Fragen nicht');
select test.ok((select count(*) >= 5 from public.site_questions), 'Admin liest alle Fragen');

-- ada: alle 5 offen; cem: ohne die Freitext-Frage (nicht an ihn gerichtet)
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000001', false);
select test.ok((select count(*) = 5 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid in (select id from qid)), 'ada: 5 offene Fragen');
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 4 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid in (select id from qid)), 'cem: Freitext an ada und ben fehlt');
select test.ok((select count(*) = 0 from public.site_questions where id = (select id from qid where k = 'text')), 'cem kann die Frage an andere nicht lesen (auch nicht live)');
select test.fails($$select public.answer_question((select id from qid where k = 'text'), null, 'hallo')$$, 'nicht mehr offen', 'cem: Frage an andere nicht beantwortbar');

-- Antworten prüfen
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000001', false);
select test.fails($$select public.answer_question((select id from qid where k = 'poll'), 3)$$, 'Antwort wählen', 'Umfrage: Index außerhalb');
select test.fails($$select public.answer_question((select id from qid where k = 'yesno'), 2)$$, 'Ja oder Nein', 'Ja/Nein: nur 0 oder 1');
select test.fails($$select public.answer_question((select id from qid where k = 'stars'), null, null, 6)$$, '1 bis 5', 'Sterne: höchstens 5');
select test.fails($$select public.answer_question((select id from qid where k = 'text'), null, '   ')$$, 'Antwort schreiben', 'Freitext: nicht leer');
select test.fails($$select public.answer_question((select id from qid where k = 'text'), null, repeat('x', 2001))$$, 'Antwort schreiben', 'Freitext: höchstens 2000');
select public.answer_question((select id from qid where k = 'poll'), 1);
select public.answer_question((select id from qid where k = 'yesno'), 0);
select public.answer_question((select id from qid where k = 'text'), null, '  Mehr Spiele!  ');
select public.answer_question((select id from qid where k = 'stars'), null, null, 4);
select public.answer_question((select id from qid where k = 'note'));
select test.fails($$select public.answer_question((select id from qid where k = 'poll'), 0)$$, 'Schon beantwortet', 'nur einmal antworten');
select test.ok((select count(*) = 0 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid in (select id from qid)), 'ada: nach dem Antworten nichts mehr offen');
-- Niemand außer dem Admin sieht Antworten
select test.fails('select * from public.site_question_answers', 'permission denied', 'Antworten nicht direkt lesbar (auch nicht die eigenen)');
select test.fails($$insert into public.site_question_answers (question_id, user_id, choice) values ((select id from qid where k = 'poll'), '5f000000-0000-0000-0000-000000000001', 0)$$, 'permission denied', 'Antworten nicht direkt schreibbar');
select test.fails($$select public.admin_question_results((select id from qid where k = 'poll'))$$, 'Nicht erlaubt', 'ada: keine Ergebnisse');
select test.fails($$update public.site_questions set closed_at = now()$$, 'permission denied', 'ada: Fragen nicht änderbar');
select test.fails($$delete from public.site_questions$$, 'permission denied', 'ada: Fragen nicht löschbar');
select test.ok((select jsonb_array_length(public.export_my_data()->'admin_fragen') = 5), 'Datenexport enthält die eigenen Antworten');

select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000002', false);
select public.answer_question((select id from qid where k = 'poll'), 1);
select public.answer_question((select id from qid where k = 'yesno'), 1);
select public.answer_question((select id from qid where k = 'stars'), null, null, 5);
select test.fails($$select public.admin_question_results((select id from qid where k = 'poll'))$$, 'Nicht erlaubt', 'ben: keine Ergebnisse');
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000003', false);
select public.answer_question((select id from qid where k = 'poll'), 0);

-- Admin: Ergebnisse
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-00000000000a', false);
select test.ok((select public.admin_question_results(id)->'counts' = '[1,2,0]'::jsonb from qid where k = 'poll'), 'Umfrage: Anzahl je Antwort');
select test.ok((select public.admin_question_results(id)->'counts' = '[1,1]'::jsonb from qid where k = 'yesno'), 'Ja/Nein: Anzahl');
select test.ok((select (r->'counts' = '[0,0,0,1,1]'::jsonb) and (r->>'avg_stars')::numeric = 4.5 from (select public.admin_question_results(id) r from qid where k = 'stars') s), 'Sterne: Verteilung und Durchschnitt');
select test.ok((select r->'answers'->0->>'username' = 'fr_ada' and r->'answers'->0->>'text' = 'Mehr Spiele!' and (r->>'target')::int = 2 and (r->>'answered')::int = 1
                  and r->'pending'->0->>'username' = 'fr_ben' and jsonb_array_length(r->'pending') = 1
                from (select public.admin_question_results(id) r from qid where k = 'text') s), 'Freitext mit Namen, Ziel 2, ben fehlt noch');
select test.ok((select (x->>'answered')::int = 3 and x->>'status' = 'open' from jsonb_array_elements(public.admin_list_questions(200, 0)->'items') x where (x->>'id')::uuid = (select id from qid where k = 'poll')), 'Liste: 3 Antworten, offen');

-- Admin beendet die Ankündigung: cem bekommt sie nicht mehr
select public.admin_close_question((select id from qid where k = 'note'));
select test.ok((select x->>'status' = 'closed' from jsonb_array_elements(public.admin_list_questions(200, 0)->'items') x where (x->>'id')::uuid = (select id from qid where k = 'note')), 'beendet');
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 0 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid = (select id from qid where k = 'note')), 'beendete Frage nicht mehr offen');
select test.fails($$select public.answer_question((select id from qid where k = 'note'))$$, 'nicht mehr offen', 'beendete Frage nicht beantwortbar');
reset role;
-- abgelaufene Frage
update public.site_questions set ends_at = now() - interval '1 minute' where id = (select id from qid where k = 'yesno');
set role authenticated;
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000003', false);
select test.ok((select count(*) = 0 from jsonb_array_elements(public.my_open_questions()) x where (x->>'id')::uuid = (select id from qid where k = 'yesno')), 'abgelaufene Frage nicht mehr offen');
reset role;
-- gesperrte Konten bekommen keine Fragen
update public.profiles set banned_at = now() where id = '5f000000-0000-0000-0000-000000000003';
set role authenticated;
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-000000000003', false);
select test.ok(jsonb_array_length(public.my_open_questions()) = 0, 'gesperrt: keine Fragen');
-- Admin löscht eine Frage, Antworten verschwinden mit; Protokoll
select set_config('request.jwt.claim.sub', '5f000000-0000-0000-0000-00000000000a', false);
select public.admin_delete_question((select id from qid where k = 'poll'));
reset role;
select test.ok((select count(*) = 0 from public.site_question_answers where question_id = (select id from qid where k = 'poll')), 'Löschen entfernt die Antworten');
select test.ok((select count(*) = 1 from public.admin_audit_log where action = 'delete_question' and target_id = (select id::text from qid where k = 'poll')), 'Löschen im Protokoll');
select test.ok((select count(*) = 5 from public.admin_audit_log where action = 'create_question' and admin_id = '5f000000-0000-0000-0000-00000000000a'), 'Anlegen im Protokoll');
-- anon: nichts
set role anon;
select test.fails('select count(*) from public.site_questions', 'permission denied', 'anon: keine Fragen');
select test.fails('select public.my_open_questions()', 'permission denied', 'anon: my_open_questions verboten');
select test.fails($$select public.answer_question('5f000000-0000-0000-0000-000000000000'::uuid)$$, 'permission denied', 'anon: answer_question verboten');
reset role;
-- Konto löschen räumt die Antworten auf
delete from auth.users where id = '5f000000-0000-0000-0000-000000000002';
select test.ok((select count(*) = 0 from public.site_question_answers where user_id = '5f000000-0000-0000-0000-000000000002'), 'Konto gelöscht: Antworten weg');
