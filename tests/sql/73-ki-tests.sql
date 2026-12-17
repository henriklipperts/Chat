-- Prüfungen für migration-39.sql (KI-Hilfe im Tab „Schrift“). Eigene IDs 39a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('39a00000-0000-0000-0000-000000000001', 'a@ki', '{"username":"ki_ada"}'),
  ('39a00000-0000-0000-0000-000000000002', 'b@ki', '{"username":"ki_ben"}'),
  ('39a00000-0000-0000-0000-00000000000a', 'adm@ki', '{"username":"ki_adm"}');
insert into public.site_admins (user_id) values ('39a00000-0000-0000-0000-00000000000a') on conflict do nothing;

select test.ok((select enabled and daily_limit is null and model = 'gemma-4-31b-it' and photo_model = 'gemini-3.5-flash-lite' from public.ki_settings), 'Standard (migration-40): an, ohne Limit, Gemma + Flash-Lite für Fotos');
-- die alten Prüfungen unten laufen mit 10 pro Tag
update public.ki_settings set daily_limit = 10;

set role authenticated;
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000001', false);
select test.fails($$select * from public.ki_settings$$, 'permission denied', 'Einstellungen nicht direkt lesbar');
select test.fails($$select * from public.ki_usage$$, 'permission denied', 'Zähler nicht direkt lesbar');
select test.fails($$update public.ki_usage set n = 0$$, 'permission denied', 'Zähler nicht direkt änderbar');
select test.fails($$select public.ki_refund(auth.uid())$$, 'permission denied', 'Zurückbuchen nur für den Server');
select test.fails($$select public.admin_ki_get()$$, 'Nur für Admins', 'Nicht-Admin sieht keine Nutzung');
select test.fails($$select public.admin_ki_set(false)$$, 'Nur für Admins', 'Nicht-Admin kann nicht ausschalten');
select test.ok((public.ki_status()->>'used')::int = 0 and (public.ki_status()->>'limit')::int = 10 and (public.ki_status()->>'enabled')::boolean, 'Status: 0 von 10');
select test.ok((public.ki_begin()->>'left')::int = 9, 'erste Anfrage: noch 9');
select test.ok((select b->>'model' = 'gemma-4-31b-it' and b->>'photo_model' = 'gemini-3.5-flash-lite' from (select public.ki_begin() b) x), 'Modelle kommen mit');
select test.ok((public.ki_status()->>'used')::int = 2, 'Status: 2 benutzt');

-- ben zählt getrennt
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000002', false);
select test.ok((public.ki_status()->>'used')::int = 0, 'andere Person: eigener Zähler');
select public.ki_begin();

-- Server bucht zurück (Service-Schlüssel)
reset role;
set role service_role;
select public.ki_refund('39a00000-0000-0000-0000-000000000001');
select public.ki_refund('39a00000-0000-0000-0000-000000000002');
select public.ki_refund('39a00000-0000-0000-0000-000000000002');
reset role;
select test.ok((select n from public.ki_usage where user_id = '39a00000-0000-0000-0000-000000000001') = 1, 'zurückgebucht: 1');
select test.ok((select n from public.ki_usage where user_id = '39a00000-0000-0000-0000-000000000002') = 0, 'nie unter 0');

-- Admin: Limit 2, dann ist ada fertig
set role authenticated;
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.admin_ki_set(p_limit => 1001)$$, '0 bis 1000', 'Limit höchstens 1000');
select test.fails($$select public.admin_ki_set(p_model => 'gemini 3; drop')$$, 'Ungültiger Modellname', 'Modellname geprüft');
select test.ok((public.admin_ki_set(p_limit => 2, p_model => ' Gemini-3.6-Flash ')->>'model') = 'gemini-3.6-flash', 'Limit und Modell gesetzt');
select test.ok((public.admin_ki_get()->>'enabled')::boolean and (public.admin_ki_get()->>'limit')::int = 2, 'unverändert bleibt an');
select test.ok((public.admin_ki_get()->>'today')::int = 1 and (public.admin_ki_get()->>'people_today')::int = 1, 'Nutzung heute');
select test.ok((public.admin_ki_get()->'top'->0->>'username') = 'ki_ada', 'wer heute gefragt hat');
reset role;
select test.ok(exists (select 1 from public.admin_audit_log where action = 'set_ki'), 'im Admin-Protokoll');
set role authenticated;
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000001', false);
select public.ki_begin();
select test.fails($$select public.ki_begin()$$, 'KI_LIMIT', 'Tageslimit erreicht');
select test.ok((public.ki_status()->>'used')::int = 2, 'Limit-Treffer zählt nicht mit');

-- ausschalten
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-00000000000a', false);
select public.admin_ki_set(p_enabled => false);
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000002', false);
select test.ok(not (public.ki_status()->>'enabled')::boolean, 'Status: aus');
select test.fails($$select public.ki_begin()$$, 'KI_AUS', 'ausgeschaltet: keine Anfrage');

-- gesperrt
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-00000000000a', false);
select public.admin_ki_set(p_enabled => true);
reset role;
update public.profiles set banned_at = now() where id = '39a00000-0000-0000-0000-000000000002';
set role authenticated;
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000002', false);
select test.fails($$select public.ki_begin()$$, 'gesperrt', 'gesperrtes Konto: keine Anfrage');
reset role;
select set_config('request.jwt.claim.sub', '', false);
update public.profiles set banned_at = null where id = '39a00000-0000-0000-0000-000000000002';

-- anon darf nichts
set role anon;
select test.fails($$select public.ki_status()$$, 'permission denied', 'anon: kein Status');
select test.fails($$select public.ki_begin()$$, 'permission denied', 'anon: keine Anfrage');
reset role;

-- alte Zähler werden aufgeräumt
insert into public.ki_usage (user_id, day, n) values ('39a00000-0000-0000-0000-000000000002', public.ki_today() - 40, 3);
set role authenticated;
select set_config('request.jwt.claim.sub', '39a00000-0000-0000-0000-000000000002', false);
select public.ki_begin();
reset role;
select test.ok(not exists (select 1 from public.ki_usage where day < public.ki_today() - 30), 'Einträge älter als 30 Tage gelöscht');
-- gelöschte Konten nehmen ihre Zähler mit
delete from public.profiles where id = '39a00000-0000-0000-0000-000000000002';
select test.ok(not exists (select 1 from public.ki_usage where user_id = '39a00000-0000-0000-0000-000000000002'), 'Konto weg, Zähler weg');
