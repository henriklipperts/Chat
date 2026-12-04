-- Prüfungen für migration-29.sql (Einführungs-Touren: „schon gesehen“). Eigene IDs 7a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('7a000000-0000-0000-0000-000000000001', 't1@tour', '{"username":"tour_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('7a000000-0000-0000-0000-000000000002', 't2@tour', '{"username":"tour_ben","legal_version":"2026-12-04","age_group":"16+"}');

set role authenticated;
select set_config('request.jwt.claim.sub', '7a000000-0000-0000-0000-000000000001', false);
select test.ok(public.tour_seen_list() = '{}', 'am Anfang nichts gesehen');
select public.tour_seen_mark('videos-links-1');
select public.tour_seen_mark('videos-links-1');   -- doppelt: kein Fehler
select public.tour_seen_mark('imposter-1');
select test.ok(public.tour_seen_list() = array['videos-links-1', 'imposter-1'] or public.tour_seen_list() @> array['videos-links-1', 'imposter-1'], 'gesehene Touren werden gemerkt');
select test.ok(cardinality(public.tour_seen_list()) = 2, 'kein doppelter Eintrag');
select test.fails($$select public.tour_seen_mark('Böse Tour; drop')$$, 'Ungültige Tour', 'nur kurze Kennungen');
select test.fails($$select public.tour_seen_mark(repeat('a', 41))$$, 'Ungültige Tour', 'höchstens 40 Zeichen');
select test.fails($$select * from public.tour_seen$$, 'permission denied', 'kein direktes Lesen');
select test.fails($$insert into public.tour_seen (user_id, tour_id) values ('7a000000-0000-0000-0000-000000000002', 'x')$$, 'permission denied', 'kein direktes Schreiben');
-- ben sieht nur seine eigenen
select set_config('request.jwt.claim.sub', '7a000000-0000-0000-0000-000000000002', false);
select test.ok(public.tour_seen_list() = '{}', 'andere sehen nichts davon');
select public.tour_seen_mark('videos-links-1');
select test.ok(public.tour_seen_list() = array['videos-links-1'], 'eigene Liste');
-- Grenze: 100 Einträge
do $$ begin for g in 1..99 loop perform public.tour_seen_mark('t' || g); end loop; end $$;
select test.fails($$select public.tour_seen_mark('zu-viel')$$, 'Zu viele', 'höchstens 100 Einträge');
select public.tour_seen_mark('videos-links-1');   -- schon vorhanden: geht trotzdem
reset role;
-- nicht angemeldet
set role anon;
select test.fails($$select public.tour_seen_list()$$, 'permission denied', 'anon darf nicht');
reset role;
-- Konto löschen räumt mit auf
delete from auth.users where id = '7a000000-0000-0000-0000-000000000001';
select test.ok((select count(*) = 0 from public.tour_seen where user_id = '7a000000-0000-0000-0000-000000000001'), 'Konto löschen löscht die Einträge');
\echo '61-tour-tests: fertig'
