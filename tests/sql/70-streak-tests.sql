-- Prüfungen für migration-35.sql (Flammen in Privatchats). Eigene IDs 35f…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('35f00000-0000-0000-0000-000000000001', 's1@streak', '{"username":"st_ada"}'),
  ('35f00000-0000-0000-0000-000000000002', 's2@streak', '{"username":"st_ben"}'),
  ('35f00000-0000-0000-0000-000000000003', 's3@streak', '{"username":"st_cem"}'),
  ('35f00000-0000-0000-0000-000000000004', 's4@streak', '{"username":"st_dia"}');
insert into public.rooms (id, kind) values
  ('35f000aa-0000-0000-0000-000000000001', 'dm'),   -- ada + ben: 5 Tage bis gestern
  ('35f000aa-0000-0000-0000-000000000002', 'dm'),   -- ada + cem: Lücke vorgestern, nur 1 Tag
  ('35f000aa-0000-0000-0000-000000000003', 'dm');   -- ada + dia: 4 Tage, gestern fehlt dia
insert into public.rooms (id, name, kind, is_public) values ('35f000aa-0000-0000-0000-000000000009', 'Gruppe S', 'group', false);
insert into public.room_members (room_id, user_id) values
  ('35f000aa-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000001'),
  ('35f000aa-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000002'),
  ('35f000aa-0000-0000-0000-000000000002', '35f00000-0000-0000-0000-000000000001'),
  ('35f000aa-0000-0000-0000-000000000002', '35f00000-0000-0000-0000-000000000003'),
  ('35f000aa-0000-0000-0000-000000000003', '35f00000-0000-0000-0000-000000000001'),
  ('35f000aa-0000-0000-0000-000000000003', '35f00000-0000-0000-0000-000000000004'),
  ('35f000aa-0000-0000-0000-000000000009', '35f00000-0000-0000-0000-000000000001'),
  ('35f000aa-0000-0000-0000-000000000009', '35f00000-0000-0000-0000-000000000002');

create temp table st_today as select (now() at time zone 'Europe/Berlin')::date as d;
grant select on st_today to authenticated;
-- ada + ben: beide an den letzten 5 Tagen (gestern bis vor 5 Tagen), dazu ein alter Lauf vor 20 Tagen
insert into public.streak_days select '35f000aa-0000-0000-0000-000000000001', d - g, u
  from st_today, generate_series(1, 5) g, unnest(array['35f00000-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000002']::uuid[]) u;
insert into public.streak_days select '35f000aa-0000-0000-0000-000000000001', d - g, u
  from st_today, generate_series(20, 30) g, unnest(array['35f00000-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000002']::uuid[]) u;
-- ada + cem: gestern beide, vorgestern nur ada, davor 3 Tage beide
insert into public.streak_days select '35f000aa-0000-0000-0000-000000000002', d - g, u
  from st_today, generate_series(1, 5) g, unnest(array['35f00000-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000003']::uuid[]) u
 where not (g = 2 and u = '35f00000-0000-0000-0000-000000000003');
-- ada + dia: vor 2 bis 5 Tagen beide, gestern nur ada
insert into public.streak_days select '35f000aa-0000-0000-0000-000000000003', d - g, u
  from st_today, generate_series(1, 5) g, unnest(array['35f00000-0000-0000-0000-000000000001', '35f00000-0000-0000-0000-000000000004']::uuid[]) u
 where not (g = 1 and u = '35f00000-0000-0000-0000-000000000004');

select test.ok(not has_table_privilege('authenticated', 'public.streak_days', 'select'), 'streak_days nicht direkt lesbar');
select test.ok(has_function_privilege('authenticated', 'public.my_streaks()', 'execute'), 'authenticated darf my_streaks()');
select test.ok(not has_function_privilege('anon', 'public.my_streaks()', 'execute'), 'anon darf my_streaks() nicht');

set role authenticated;
select set_config('request.jwt.claim.sub', '35f00000-0000-0000-0000-000000000001', false);
select test.ok(public.my_streaks()->>'day' = (select d::text from st_today), 'Tag in deutscher Zeit');
select test.ok(public.my_streaks()->'s'->'35f000aa-0000-0000-0000-000000000001' = '[5, 0]', 'ada+ben: 5 Tage, heute noch keiner');
select test.ok(not (public.my_streaks()->'s' ? '35f000aa-0000-0000-0000-000000000002'), 'ada+cem: Lücke setzt zurück (nur 1 Tag, nicht geliefert)');
select test.ok(not (public.my_streaks()->'s' ? '35f000aa-0000-0000-0000-000000000003'), 'ada+dia: gestern verpasst = 0');
select test.ok(not (public.my_streaks()->'s' ? '35f000aa-0000-0000-0000-000000000009'), 'Gruppen haben keine Flammen');

-- heute schreibt ada: Trigger merkt den Tag, t = 1
insert into public.messages (room_id, user_id, body) values ('35f000aa-0000-0000-0000-000000000001', auth.uid(), 'Hi Ben');
insert into public.messages (room_id, user_id, body) values ('35f000aa-0000-0000-0000-000000000001', auth.uid(), 'Noch was');
insert into public.messages (room_id, user_id, body) values ('35f000aa-0000-0000-0000-000000000009', auth.uid(), 'Gruppe');
select test.ok(public.my_streaks()->'s'->'35f000aa-0000-0000-0000-000000000001' = '[5, 1]', 'ada hat heute geschrieben');
-- ben antwortet: t = 3
select set_config('request.jwt.claim.sub', '35f00000-0000-0000-0000-000000000002', false);
insert into public.messages (room_id, user_id, body) values ('35f000aa-0000-0000-0000-000000000001', auth.uid(), 'Hi Ada');
select test.ok(public.my_streaks()->'s'->'35f000aa-0000-0000-0000-000000000001' = '[5, 3]', 'aus bens Sicht: beide heute');
select test.fails($$select * from public.streak_days$$, 'permission denied', 'ben kann streak_days nicht lesen');
reset role;
select test.ok((select count(*) = 2 from public.streak_days where room_id = '35f000aa-0000-0000-0000-000000000001' and day = (select d from st_today)), 'eine Zeile pro Person und Tag');
select test.ok(not exists (select 1 from public.streak_days where room_id = '35f000aa-0000-0000-0000-000000000009'), 'Gruppennachrichten werden nicht gemerkt');

-- Blockieren: keine Flamme mehr
insert into public.user_blocks (blocker, blocked) values ('35f00000-0000-0000-0000-000000000002', '35f00000-0000-0000-0000-000000000001');
set role authenticated;
select set_config('request.jwt.claim.sub', '35f00000-0000-0000-0000-000000000001', false);
select test.ok(not (public.my_streaks()->'s' ? '35f000aa-0000-0000-0000-000000000001'), 'blockiert: keine Flamme');
reset role;
delete from public.user_blocks where blocker = '35f00000-0000-0000-0000-000000000002';

-- Konto gelöscht: Zeilen verschwinden mit
delete from auth.users where id = '35f00000-0000-0000-0000-000000000004';
select test.ok(not exists (select 1 from public.streak_days where user_id = '35f00000-0000-0000-0000-000000000004'), 'Konto gelöscht: Tage gelöscht');
