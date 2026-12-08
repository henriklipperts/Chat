-- Prüfungen für migration-34.sql (Wochensieger-Belohnungen einstellen, Banner in der Chatliste). Eigene IDs 66a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('66a00000-0000-0000-0000-000000000001', 'a@prefs', '{"username":"ap_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('66a00000-0000-0000-0000-000000000002', 'b@prefs', '{"username":"ap_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('66a00000-0000-0000-0000-000000000003', 'c@prefs', '{"username":"ap_cem","legal_version":"2026-12-04","age_group":"16+"}');

-- ada: letzte Woche Sieger Nachrichten + Schach, vor drei Wochen Snake; ben: letzte Woche Snake; cem: nie
insert into public.rank_weeks (week) values (public.rank_cur_week() - 7), (public.rank_cur_week() - 21) on conflict do nothing;
insert into public.rank_week_wins (week, k, user_id, t, e, o, val) values
  (public.rank_cur_week() - 7,  'msgs',    '66a00000-0000-0000-0000-000000000001', 'Nachrichten', '💬', 1, 10),
  (public.rank_cur_week() - 7,  'g_chess', '66a00000-0000-0000-0000-000000000001', 'Schach', '♟️', 5, 3),
  (public.rank_cur_week() - 21, 'g_snake', '66a00000-0000-0000-0000-000000000001', 'Snake', '🐍', 6, 40),
  (public.rank_cur_week() - 7,  'g_snake', '66a00000-0000-0000-0000-000000000002', 'Snake', '🐍', 6, 50);

set role authenticated;
select set_config('request.jwt.claim.sub', '66a00000-0000-0000-0000-000000000001', false);
select public.set_banner('{"c1":"#112233","c2":"#445566","ang":90,"pat":"🔥","img":null}');

-- Standard: alles an, kein Lieblings-Abzeichen
select test.ok((public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'prefs' ->> 'crown')::boolean, 'Krone standardmäßig an');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'featured' = 'null'::jsonb, 'noch kein Lieblings-Abzeichen');
select test.ok(public.rank_crowns() -> 'u' ? '66a00000-0000-0000-0000-000000000001', 'Krone in rank_crowns');
select test.ok(jsonb_array_length(public.rank_crowns() -> 'me') = 2, 'me = eigene Siege der letzten Woche');
select test.ok(public.profile_decor() -> '66a00000-0000-0000-0000-000000000001' -> 'b' ->> 'c1' = '#112233', 'Banner in profile_decor');
select test.ok(not (public.profile_decor() ? '66a00000-0000-0000-0000-000000000003'), 'ohne Banner und Abzeichen nicht in profile_decor');

-- Einstellungen ändern
select public.set_award_prefs('{"crown": false, "featured": "g_chess", "hidden": ["g_snake"]}');
select test.ok(not (public.rank_crowns() -> 'u' ? '66a00000-0000-0000-0000-000000000001'), 'Krone aus: nicht mehr in rank_crowns');
select test.ok(jsonb_array_length(public.rank_crowns() -> 'me') = 2, 'eigene Siege trotzdem in me');
select test.ok(public.rank_crowns() -> 'list' @> '[{"k":"msgs"}]', 'Siegerliste der Rangliste bleibt');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'featured' ->> 1 = 'Schach', 'Lieblings-Abzeichen gespeichert');
select test.ok(public.profile_decor() -> '66a00000-0000-0000-0000-000000000001' -> 'f' ->> 2 = '♟️', 'Lieblings-Abzeichen in profile_decor');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'badges' @> '[{"k":"g_snake","hidden":true}]', 'eigenes Profil: ausgeblendet markiert');
select test.ok(jsonb_array_length(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'crown') = 2, 'eigenes Profil zeigt die Krone weiter');
select public.set_award_prefs('{"list_banner": false}');
select test.ok((public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'prefs' ->> 'featured') = 'g_chess', 'nicht genannte Felder bleiben');
select test.ok(public.profile_decor() -> '66a00000-0000-0000-0000-000000000001' -> 'b' = 'null'::jsonb, 'Banner aus der Liste genommen');
-- ausgeblendetes Lieblings-Abzeichen fällt weg
select public.set_award_prefs('{"hidden": ["g_chess"]}');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'prefs' -> 'featured' = 'null'::jsonb, 'ausgeblendet = kein Lieblings-Abzeichen');
select public.set_award_prefs('{"hidden": ["g_snake", "msgs", "gibts_nicht"], "featured": "g_chess", "list_banner": true, "crown": false}');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'prefs' -> 'hidden' = '["g_snake","msgs"]'::jsonb, 'nur eigene Abzeichen lassen sich ausblenden');

-- Fehler
select test.fails($$select public.set_award_prefs('{"featured": "g_ttt"}')$$, 'noch nicht', 'fremdes Abzeichen nicht als Lieblings-Abzeichen');
select test.fails($$select public.set_award_prefs('{"crown": "ja"}')$$, 'Ungültige', 'crown nur true/false');
select test.fails($$select public.set_award_prefs('{"hidden": ["<b>"]}')$$, 'Ungültiges Abzeichen', 'Kennungen geprüft');
select test.fails($$select public.set_award_prefs('[1]')$$, 'Ungültige', 'nur Objekt');
select test.fails($$select * from public.award_prefs$$, 'permission denied', 'kein direktes Lesen');
select test.fails($$select public.award_featured('66a00000-0000-0000-0000-000000000001')$$, 'permission denied', 'Hilfsfunktion intern');

-- ben sieht adas Profil: ohne Krone, ohne ausgeblendete Abzeichen, ohne prefs
select set_config('request.jwt.claim.sub', '66a00000-0000-0000-0000-000000000002', false);
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'crown' = '[]'::jsonb, 'andere sehen ausgeschaltete Krone nicht');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'badges' @> '[{"k":"g_chess"}]'
  and jsonb_array_length(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'badges') = 1
  and not (public.profile_awards('66a00000-0000-0000-0000-000000000001')::text like '%hidden%'), 'andere sehen nur sichtbare Abzeichen');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'prefs' = 'null'::jsonb, 'fremde Einstellungen nicht sichtbar');
select test.ok(public.profile_awards('66a00000-0000-0000-0000-000000000001') -> 'featured' ->> 0 = 'g_chess', 'Lieblings-Abzeichen sichtbar');
select test.ok(public.profile_decor() -> '66a00000-0000-0000-0000-000000000001' -> 'b' ->> 'pat' = '🔥', 'Banner wieder in der Liste');
select test.ok(public.rank_crowns() -> 'u' ? '66a00000-0000-0000-0000-000000000002', 'bens Krone bleibt');
-- cem ohne Sieg: Einstellungen gehen, Lieblings-Abzeichen nicht
select set_config('request.jwt.claim.sub', '66a00000-0000-0000-0000-000000000003', false);
select test.ok((public.set_award_prefs('{"crown": false}') ->> 'crown')::boolean = false, 'speichern ohne Sieg geht');
select test.fails($$select public.set_award_prefs('{"featured": "msgs"}')$$, 'noch nicht', 'ohne Sieg kein Lieblings-Abzeichen');
reset role;

-- gesperrt: nichts sichtbar
update public.profiles set banned_at = now() where id = '66a00000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub', '66a00000-0000-0000-0000-000000000002', false);
select test.ok(not (public.profile_decor() ? '66a00000-0000-0000-0000-000000000001'), 'gesperrt: nicht in profile_decor');
reset role;
set role anon;
select test.fails($$select public.profile_decor()$$, 'permission denied', 'anon darf nicht');
select test.fails($$select public.set_award_prefs('{}')$$, 'permission denied', 'anon darf nicht speichern');
reset role;
delete from auth.users where id = '66a00000-0000-0000-0000-000000000001';
select test.ok(not exists (select 1 from public.award_prefs where user_id = '66a00000-0000-0000-0000-000000000001'), 'Konto löschen räumt auf');
\echo '66-award-prefs-tests: fertig'
