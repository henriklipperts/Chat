-- Prüfungen für migration-27.sql (Fragen schneller verteilen: Push-Trigger, gesehen, Erinnerung, Reichweite). Eigene IDs 57…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('57000000-0000-0000-0000-00000000000a', 'ra@reach', '{"username":"re_admin","legal_version":"2026-12-04","age_group":"16+"}'),
  ('57000000-0000-0000-0000-000000000001', 'r1@reach', '{"username":"re_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('57000000-0000-0000-0000-000000000002', 'r2@reach', '{"username":"re_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('57000000-0000-0000-0000-000000000003', 'r3@reach', '{"username":"re_cem","legal_version":"2026-12-04","age_group":"16+"}');
insert into public.site_admins (user_id) values ('57000000-0000-0000-0000-00000000000a');
insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values ('https://push.test/re_ben', '57000000-0000-0000-0000-000000000002', 'k', 'a');
create temp table rid (k text primary key, id uuid);
grant all on rid to authenticated;

-- Push-Trigger übernimmt Adresse und Geheimwort vom Nachrichten-Trigger (migration-3.sql)
select test.ok((select count(*) = 2 from pg_trigger where tgrelid = 'public.site_questions'::regclass and tgname in ('site_questions_push', 'site_questions_remind_push')), 'Push-Trigger für neue Fragen und Erinnerungen da');
select test.ok((select a.tgargs = b.tgargs from pg_trigger a, pg_trigger b
                 where a.tgrelid = 'public.site_questions'::regclass and a.tgname = 'site_questions_push'
                   and b.tgrelid = 'public.messages'::regclass and b.tgname = 'messages_push'), 'gleiche Argumente wie messages_push (mit Geheimwort)');
select test.ok((select encode(tgargs, 'escape') like '%send-push%DEIN_WEBHOOK_SECRET%' from pg_trigger where tgname = 'site_questions_push'), 'Adresse und Geheimwort stimmen');
select test.ok((select pg_get_triggerdef(oid) like '%AFTER UPDATE OF reminded_at%' from pg_trigger where tgname = 'site_questions_remind_push'), 'Erinnerung nur bei reminded_at');

set role authenticated;
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-00000000000a', false);
insert into rid values
  -- (an die drei, weil andere Testdateien weitere Konten anlegen)
  ('all', public.admin_create_question('yesno', 'Reichweite?', null, null, array['57000000-0000-0000-0000-000000000001','57000000-0000-0000-0000-000000000002','57000000-0000-0000-0000-000000000003']::uuid[])),
  ('ada', public.admin_create_question('notice', 'Nur Ada', null, null, array['57000000-0000-0000-0000-000000000001']::uuid[]));

-- Kein direkter Zugriff auf „gesehen“
select test.fails('select count(*) from public.site_question_seen', 'permission denied', 'kein direktes Lesen von gesehen');
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-000000000001', false);
select test.fails($$insert into public.site_question_seen (question_id, user_id) values ((select id from rid where k = 'all'), '57000000-0000-0000-0000-000000000001')$$, 'permission denied', 'kein direktes Schreiben von gesehen');
select test.fails($$select public.admin_remind_question((select id from rid where k = 'all'))$$, 'Nicht erlaubt', 'Nicht-Admin: keine Erinnerung');

-- ada sieht beide, ben sieht nur die an alle; ben kann die Frage an Ada nicht als gesehen melden
select public.question_seen(array[(select id from rid where k = 'all'), (select id from rid where k = 'ada')]);
select public.question_seen(array[(select id from rid where k = 'all')]);   -- doppelt: kein Fehler
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-000000000002', false);
select public.question_seen(array[(select id from rid where k = 'all'), (select id from rid where k = 'ada')]);
select public.question_seen(null);
select public.answer_question((select id from rid where k = 'all'), 0);

select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-00000000000a', false);
select test.ok((select (r->>'target')::int = 3 and (r->>'answered')::int = 1 and (r->>'seen')::int = 1 and (r->>'with_push')::int = 1
                from (select public.admin_question_results(id) r from rid where k = 'all') s), 'Reichweite: 3 Ziel, 1 beantwortet, 1 nur gesehen, 1 mit Push');
select test.ok((select jsonb_array_length(r->'pending') = 2 and r->'pending'->0->>'username' = 're_ada' and r->'pending'->0->>'seen_at' is not null
                   and r->'pending'->1->>'username' = 're_cem' and r->'pending'->1->>'seen_at' is null and (r->'pending'->1->>'push')::boolean = false
                from (select public.admin_question_results(id) r from rid where k = 'all') s), 'Offen: erst gesehen (ada), dann nicht gesehen (cem)');
select test.ok((select (r->>'seen')::int = 1 from (select public.admin_question_results(id) r from rid where k = 'ada') s), 'Frage an Ada: nur Ada gesehen (ben nicht gezählt)');
select test.ok((select (x->>'seen')::int = 1 and (x->>'answered')::int = 1 from jsonb_array_elements(public.admin_list_questions(200, 0)->'items') x where (x->>'id')::uuid = (select id from rid where k = 'all')), 'Liste: gesehen und beantwortet');

-- Erinnerung: nur einmal je 10 Minuten, im Protokoll
select test.ok((select (public.admin_remind_question(id)->>'pending')::int = 2 from rid where k = 'all'), 'Erinnerung an 2 Offene');
select test.ok((select reminded_at is not null from public.site_questions where id = (select id from rid where k = 'all')), 'reminded_at gesetzt');
select test.fails($$select public.admin_remind_question((select id from rid where k = 'all'))$$, 'gerade erst', 'nicht zweimal in 10 Minuten');
reset role;
select test.ok((select count(*) = 1 from public.admin_audit_log where action = 'remind_question' and target_id = (select id::text from rid where k = 'all')), 'Erinnerung im Protokoll');
update public.site_questions set reminded_at = now() - interval '11 minutes' where id = (select id from rid where k = 'all');
set role authenticated;
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-00000000000a', false);
select test.ok((select (public.admin_remind_question(id)->>'pending')::int = 2 from rid where k = 'all'), 'nach 10 Minuten wieder erlaubt');
-- Alle haben geantwortet / beendet: keine Erinnerung
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-000000000001', false);
select public.answer_question((select id from rid where k = 'ada'));
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.admin_remind_question((select id from rid where k = 'ada'))$$, 'Alle haben schon geantwortet', 'alle fertig: keine Erinnerung');
select public.admin_close_question((select id from rid where k = 'all'));
select test.fails($$select public.admin_remind_question((select id from rid where k = 'all'))$$, 'nicht mehr offen', 'beendet: keine Erinnerung');
-- Gesehen gilt nur für offene Fragen
select set_config('request.jwt.claim.sub', '57000000-0000-0000-0000-000000000003', false);
select public.question_seen(array[(select id from rid where k = 'all')]);
reset role;
select test.ok((select count(*) = 0 from public.site_question_seen where user_id = '57000000-0000-0000-0000-000000000003'), 'beendete Frage: kein gesehen');
-- anon: nichts
set role anon;
select test.fails($$select public.question_seen(array['57000000-0000-0000-0000-000000000000'::uuid])$$, 'permission denied', 'anon: question_seen verboten');
select test.fails($$select public.admin_remind_question('57000000-0000-0000-0000-000000000000'::uuid)$$, 'permission denied', 'anon: Erinnerung verboten');
reset role;
-- Konto löschen räumt „gesehen“ auf
delete from auth.users where id = '57000000-0000-0000-0000-000000000001';
select test.ok((select count(*) = 0 from public.site_question_seen where user_id = '57000000-0000-0000-0000-000000000001'), 'Konto gelöscht: gesehen weg');
