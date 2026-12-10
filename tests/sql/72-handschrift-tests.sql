-- Prüfungen für migration-38.sql (Handschrift). Eigene IDs 38a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('38a00000-0000-0000-0000-000000000001', 'a@hw', '{"username":"hw_ada"}'),
  ('38a00000-0000-0000-0000-000000000002', 'b@hw', '{"username":"hw_ben"}'),
  ('38a00000-0000-0000-0000-00000000000a', 'adm@hw', '{"username":"hw_adm"}');
insert into public.site_admins (user_id) values ('38a00000-0000-0000-0000-00000000000a') on conflict do nothing;

create temp table hw (k text primary key, v text);
grant all on hw to authenticated;
create function test.hw(text) returns text language sql as $$ select v from hw where k = $1 $$;
grant execute on function test.hw(text) to authenticated;

set role authenticated;
-- 1) ada speichert Zeichen
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-000000000001', false);
select test.ok(jsonb_array_length(public.hw_font()->'glyphs') = 0, 'am Anfang keine Handschrift');
insert into hw values ('a1', public.hw_glyph_add('a', '[[0,0,50,0,10,-100,60,20,40,0,70,40]]', 40)::text);
insert into hw values ('a2', public.hw_glyph_add('a', '[[0,0,50,0,12,-98,60,20,41,0,70,40],[20,-150,40,300]]', 41)::text);
insert into hw values ('en', public.hw_glyph_add('en', '[[0,0,50,0,100,0,50,100]]', 100)::text);
select test.ok(jsonb_array_length(public.hw_font()->'glyphs') = 3, 'drei Zeichen gespeichert');
select test.ok((public.hw_font()->'glyphs'->1->'s'->1->>2)::int = 40, 'Striche mit Druck zurück');
select test.ok((public.hw_font()->'glyphs'->2->>'ch') = 'en', 'Buchstabenpaar');
insert into hw values ('st1', public.hw_stamp());
select test.fails($$select * from public.hw_glyphs$$, 'permission denied', 'Tabelle nicht direkt lesbar');
select test.fails($$insert into public.hw_glyphs (user_id, ch, s, w) values (auth.uid(), 'x', '[[0,0,0,0]]', 1)$$, 'permission denied', 'Tabelle nicht direkt beschreibbar');
select test.fails($$select * from public.hw_profile$$, 'permission denied', 'Einstellungen nicht direkt lesbar');
-- ungültige Eingaben
select test.fails($$select public.hw_glyph_add('abc', '[[0,0,0,0]]', 1)$$, 'Ungültiges Zeichen', 'drei Zeichen abgelehnt');
select test.fails($$select public.hw_glyph_add(' ', '[[0,0,0,0]]', 1)$$, 'Ungültiges Zeichen', 'Leerzeichen abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '[]', 1)$$, 'Ungültige Striche', 'keine Striche abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '[[0,0,0]]', 1)$$, 'Ungültige Striche', 'unvollständiger Punkt abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '[[0,0,0,"x"]]', 1)$$, 'Ungültige Striche', 'Text statt Zahl abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '[[0,0.5,0,0]]', 1)$$, 'Ungültige Striche', 'Kommazahl abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '{"a":1}', 1)$$, 'Ungültige Striche', 'Objekt abgelehnt');
select test.fails($$select public.hw_glyph_add('b', '[[0,0,0,0]]', 5000)$$, 'Ungültige Breite', 'zu breit abgelehnt');
select test.fails($$select public.hw_glyph_add('b', (select jsonb_build_array(jsonb_agg(i)) from generate_series(1, 8000) i), 1)$$, 'zu groß', 'zu großes Zeichen abgelehnt');
select test.fails($$select public.hw_glyph_add('b', (select jsonb_agg('[0,0,0,0]'::jsonb) from generate_series(1, 41)), 1)$$, 'Ungültige Striche', 'mehr als 40 Striche abgelehnt');
-- höchstens 12 Varianten je Zeichen
select public.hw_glyph_add('z', '[[0,0,0,0]]', 1) from generate_series(1, 12);
select test.fails($$select public.hw_glyph_add('z', '[[0,0,0,0]]', 1)$$, '12 Varianten', 'höchstens 12 Varianten');
select test.ok(public.hw_glyph_clear('z') = 12, 'alle Varianten eines Zeichens löschen');
select test.ok(public.hw_stamp() = test.hw('st1'), 'Fingerabdruck wie vorher, wenn gleiche Zeichen');
-- Einstellungen
select public.hw_settings_set('{"pattern":"squared","size":1.1}');
select test.ok((public.hw_font()->'settings'->>'pattern') = 'squared', 'Einstellungen gespeichert');
select public.hw_settings_set('{"pattern":"ruled"}');
select test.ok((public.hw_font()->'settings'->>'pattern') = 'ruled' and (public.hw_font()->'settings'->>'size') is null, 'Einstellungen ersetzt');
select test.fails($$select public.hw_settings_set('[1]')$$, 'Ungültige Einstellungen', 'Liste statt Objekt abgelehnt');
select test.fails($$select public.hw_settings_set(jsonb_build_object('x', repeat('y', 5000)))$$, 'Ungültige Einstellungen', 'zu große Einstellungen abgelehnt');

-- 2) ben sieht nichts von ada und kann nichts löschen
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-000000000002', false);
select test.ok(jsonb_array_length(public.hw_font()->'glyphs') = 0 and public.hw_font()->'settings' = '{}'::jsonb, 'fremde Handschrift unsichtbar');
select test.ok(not public.hw_glyph_delete(test.hw('a1')::uuid), 'fremdes Zeichen nicht löschbar');
select test.ok(public.hw_glyph_clear() = 0, 'Alles-löschen trifft nur eigene');
select test.ok(public.hw_stamp() <> test.hw('st1'), 'eigener Fingerabdruck');

-- 3) auch der Admin sieht nichts
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-00000000000a', false);
select test.ok(jsonb_array_length(public.hw_font()->'glyphs') = 0, 'Admin sieht fremde Handschrift nicht');
select test.fails($$select * from public.hw_glyphs$$, 'permission denied', 'Admin: Tabelle gesperrt');

-- 4) ada löscht eine Variante, dann alles
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-000000000001', false);
select test.ok(public.hw_glyph_delete(test.hw('a1')::uuid), 'eigene Variante löschen');
select test.ok(jsonb_array_length(public.hw_font()->'glyphs') = 2 and public.hw_stamp() <> test.hw('st1'), 'eine weniger, Fingerabdruck geändert');
select test.ok(public.hw_glyph_clear() = 2, 'ganze Handschrift löschen');

-- 5) nicht angemeldet / anon
select set_config('request.jwt.claim.sub', '', false);
select test.fails($$select public.hw_glyph_add('a', '[[0,0,0,0]]', 1)$$, 'Nicht angemeldet', 'ohne Anmeldung kein Speichern');
reset role;
set role anon;
select test.fails($$select public.hw_font()$$, 'permission denied', 'anon darf nichts');
reset role;

-- 6) gesperrtes Konto speichert nichts
update public.profiles set banned_at = now() where id = '38a00000-0000-0000-0000-000000000002';
set role authenticated;
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-000000000002', false);
select test.fails($$select public.hw_glyph_add('a', '[[0,0,0,0]]', 1)$$, 'gesperrt', 'gesperrt: kein Speichern');
reset role;
-- 7) Konto gelöscht → Handschrift weg
set role authenticated;
select set_config('request.jwt.claim.sub', '38a00000-0000-0000-0000-000000000001', false);
select public.hw_glyph_add('q', '[[0,0,0,0]]', 1);
reset role;
delete from auth.users where id = '38a00000-0000-0000-0000-000000000001';
select test.ok((select count(*) = 0 from public.hw_glyphs where user_id = '38a00000-0000-0000-0000-000000000001'), 'gelöschtes Konto: Handschrift weg');
