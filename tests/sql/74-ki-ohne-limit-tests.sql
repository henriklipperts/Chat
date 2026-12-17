-- Prüfungen für migration-40.sql (KI im Tab „Schrift“: ohne Tageslimit, Gemma für Text, Flash-Lite für Fotos). Eigene IDs 40a…
insert into auth.users (id, email, raw_user_meta_data) values
  ('40a00000-0000-0000-0000-000000000001', 'a@ki40', '{"username":"ki40_ada"}'),
  ('40a00000-0000-0000-0000-00000000000a', 'adm@ki40', '{"username":"ki40_adm"}');
insert into public.site_admins (user_id) values ('40a00000-0000-0000-0000-00000000000a') on conflict do nothing;

-- Admin stellt auf „ohne Limit“ (-1) und zurück auf Gemma
set role authenticated;
select set_config('request.jwt.claim.sub', '40a00000-0000-0000-0000-00000000000a', false);
select test.ok((public.admin_ki_set(p_enabled => true, p_limit => -1, p_model => 'gemma-4-31b-it', p_photo_model => ' Gemini-3.5-Flash-Lite ')->'limit') = 'null'::jsonb, 'Admin: ohne Limit');
select test.ok((public.admin_ki_get()->>'photo_model') = 'gemini-3.5-flash-lite', 'Foto-Modell gesetzt (klein, ohne Leerzeichen)');
select test.fails($$select public.admin_ki_set(p_photo_model => 'x; drop')$$, 'Ungültiger Modellname', 'Foto-Modellname geprüft');
select test.fails($$select public.admin_ki_set(p_limit => -2)$$, '0 bis 1000', 'nur -1 heißt ohne Limit');
select test.ok((public.admin_ki_set(p_enabled => true)->'limit') = 'null'::jsonb, 'unverändert bleibt ohne Limit');

-- viele Anfragen hintereinander gehen durch
select set_config('request.jwt.claim.sub', '40a00000-0000-0000-0000-000000000001', false);
select public.ki_begin() from generate_series(1, 150);
select test.ok((public.ki_status()->>'used')::int = 150 and (public.ki_status()->'limit') = 'null'::jsonb, 'ohne Limit: 150 Anfragen gezählt, keine Grenze');
select test.ok((select (b->'left') = 'null'::jsonb and (b->'limit') = 'null'::jsonb and b->>'model' = 'gemma-4-31b-it' from (select public.ki_begin() b) x), 'ki_begin: left/limit null, Gemma');

-- Admin setzt wieder ein Limit: greift sofort
select set_config('request.jwt.claim.sub', '40a00000-0000-0000-0000-00000000000a', false);
select test.ok((public.admin_ki_set(p_limit => 200)->>'limit')::int = 200, 'Admin: Limit 200');
select set_config('request.jwt.claim.sub', '40a00000-0000-0000-0000-000000000001', false);
select test.ok((public.ki_begin()->>'left')::int = 48, 'mit Limit: Rest stimmt (200 - 152)');
select set_config('request.jwt.claim.sub', '40a00000-0000-0000-0000-00000000000a', false);
select public.admin_ki_set(p_limit => -1);
set role anon;
select test.fails($$select public.admin_ki_set(p_limit => -1)$$, 'permission denied', 'anon: keine Einstellungen');
reset role;
select set_config('request.jwt.claim.sub', '', false);
-- Spalten-Grenzen
select test.fails($$update public.ki_settings set daily_limit = 1001$$, 'check', 'höchstens 1000 in der Tabelle');
