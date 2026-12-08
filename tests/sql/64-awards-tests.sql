-- Prüfungen für migration-32.sql (Wochensieger: Krone, Abzeichen, Banner). Eigene IDs 64a…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('64a00000-0000-0000-0000-000000000001', 'a@award', '{"username":"aw_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('64a00000-0000-0000-0000-000000000002', 'b@award', '{"username":"aw_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('64a00000-0000-0000-0000-000000000003', 'c@award', '{"username":"aw_cem","legal_version":"2026-12-04","age_group":"16+"}'),
  ('64a00000-0000-0000-0000-000000000004', 'd@award', '{"username":"aw_dan","legal_version":"2026-12-04","age_group":"16+"}'),
  ('64a00000-0000-0000-0000-00000000000a', 'adm@award', '{"username":"aw_admin","legal_version":"2026-12-04","age_group":"16+"}');
insert into public.site_admins (user_id) values ('64a00000-0000-0000-0000-00000000000a') on conflict do nothing;
insert into public.rooms (id, kind, name) values ('64a10000-0000-0000-0000-000000000001', 'group', 'Siegerrunde');
insert into public.room_members (room_id, user_id)
  select '64a10000-0000-0000-0000-000000000001', ('64a00000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 4) n;

-- Testwoche: Montag 3. März 2025 (deutsche Zeit). Mitte der Woche, Woche davor, Montag danach 0:30.
create table test.aw as select
  ('2025-03-05 12:00'::timestamp at time zone 'Europe/Berlin') as t_in,
  ('2025-02-26 12:00'::timestamp at time zone 'Europe/Berlin') as t_before,
  ('2025-03-10 00:30'::timestamp at time zone 'Europe/Berlin') as t_after,
  ('2025-03-09 23:59'::timestamp at time zone 'Europe/Berlin') as t_end;

-- Nachrichten: ada 3 und ben 3 in der Woche (Gleichstand), ben 9 erst danach, cem 5 in der Woche davor, dan (gesperrt) 10
insert into public.messages (room_id, user_id, body, created_at)
  select '64a10000-0000-0000-0000-000000000001'::uuid, '64a00000-0000-0000-0000-000000000001'::uuid, 'a', (select t_in from test.aw) from generate_series(1, 2)
  union all select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000001', 'a', (select t_end from test.aw)
  union all select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000002', 'b', (select t_in from test.aw) from generate_series(1, 3)
  union all select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000002', 'b', (select t_after from test.aw) from generate_series(1, 9)
  union all select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000003', 'c', (select t_before from test.aw) from generate_series(1, 5)
  union all select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000004', 'd', (select t_in from test.aw) from generate_series(1, 10);
-- Tic Tac Toe: ada schlägt ben in der Woche
insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, winner, finished_at) values
  ('64a20000-0000-0000-0000-000000000001', '64a10000-0000-0000-0000-000000000001', 'ttt', '64a00000-0000-0000-0000-000000000001',
   '64a00000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000002', array_fill(0::smallint, array[9]), 'won',
   '64a00000-0000-0000-0000-000000000001', (select t_in from test.aw));
-- Snake: bester Lauf zählt. ada 10 in der Woche, ben 5 in der Woche und 15 davor, cem 50 erst heute
insert into public.snake_scores (user_id, score, ms, created_at) values
  ('64a00000-0000-0000-0000-000000000001', 10, 9000, (select t_in from test.aw)),
  ('64a00000-0000-0000-0000-000000000001', 2, 9000, (select t_in from test.aw)),
  ('64a00000-0000-0000-0000-000000000002', 5, 9000, (select t_in from test.aw)),
  ('64a00000-0000-0000-0000-000000000002', 15, 9000, (select t_before from test.aw)),
  ('64a00000-0000-0000-0000-000000000003', 50, 90000, now());
-- Video der Woche: bens Video bekommt 2 Likes (ada, cem), ada liked ihr eigenes Video zweimal nicht möglich -> 1 eigenes Like zählt nicht
alter table public.videos disable trigger videos_check;
insert into public.videos (id, user_id, path, description, duration, created_at) values
  ('64a40000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000002', '64a00000-0000-0000-0000-000000000002/a.mp4', 'Bens Clip', 5, (select t_before from test.aw)),
  ('64a40000-0000-0000-0000-000000000002', '64a00000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000001/b.mp4', 'Adas Clip', 5, (select t_before from test.aw));
alter table public.videos enable trigger videos_check;
insert into public.video_likes (video_id, user_id, created_at) values
  ('64a40000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000001', (select t_in from test.aw)),
  ('64a40000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000003', (select t_in from test.aw)),
  ('64a40000-0000-0000-0000-000000000002', '64a00000-0000-0000-0000-000000000001', (select t_in from test.aw)),
  ('64a40000-0000-0000-0000-000000000002', '64a00000-0000-0000-0000-000000000003', (select t_after from test.aw));

-- ---------- Auswertung der Testwoche ----------
update public.profiles set banned_at = now() where id = '64a00000-0000-0000-0000-000000000004';
select test.fails($$select public.rank_week_settle('2025-03-04')$$, 'Kein Montag', 'nur Montage');
select test.ok(public.rank_week_settle(public.rank_cur_week()) = 0, 'laufende Woche wird nicht ausgewertet');
select test.ok(not exists (select 1 from public.rank_weeks where week = public.rank_cur_week()), 'laufende Woche nicht gespeichert');
select test.ok(public.rank_week_settle('2025-03-03') > 0, 'Testwoche ausgewertet');
create function test.won(k text, u text, wk date default '2025-03-03') returns boolean language sql as $$
  select exists (select 1 from public.rank_week_wins w where w.week = wk and w.k = $1 and w.user_id = ('64a00000-0000-0000-0000-00000000000' || u)::uuid)
$$;
select test.ok(test.won('msgs', '1') and test.won('msgs', '2'), 'Nachrichten: Gleichstand ada und ben, beide gewinnen');
select test.ok((select val from public.rank_week_wins where week = '2025-03-03' and k = 'msgs' and user_id = '64a00000-0000-0000-0000-000000000002') = 3,
  'Nachrichten: nur die Woche zählt (nicht die 9 danach)');
select test.ok(not test.won('msgs', '3'), 'cem: Nachrichten der Woche davor zählen nicht');
select test.ok(not test.won('msgs', '4'), 'Gesperrte gewinnen nicht');
select test.ok(test.won('g_ttt', '1') and not test.won('g_ttt', '2'), 'Tic Tac Toe: ada');
select test.ok(test.won('games', '1') and (select x from public.rank_week_wins where week = '2025-03-03' and k = 'games' and user_id = '64a00000-0000-0000-0000-000000000001') = 1,
  'Alle Spiele: ada mit 1 Sieg');
select test.ok(test.won('g_snake', '1') and not test.won('g_snake', '2') and not test.won('g_snake', '3'), 'Snake: ada mit bestem Lauf der Woche');
select test.ok((select val from public.rank_week_wins where week = '2025-03-03' and k = 'g_snake') = 10
           and (select x from public.rank_week_wins where week = '2025-03-03' and k = 'g_snake') = 2, 'Snake: 10 Punkte, 2 Runden');
select test.ok(test.won('vid', '2') and not test.won('vid', '1'), 'Video der Woche: ben (eigene Likes zählen nicht)');
select test.ok((select t from public.rank_week_wins where week = '2025-03-03' and k = 'g_ttt' limit 1) = 'Tic Tac Toe', 'Titel gespeichert');
select test.ok(public.rank_week_settle('2025-03-03') = 0 and (select count(*) from public.rank_week_wins where week = '2025-03-03' and k = 'msgs') = 2,
  'zweites Auswerten ändert nichts');
select test.ok(public.rank_week_settle('2025-02-24') > 0 and test.won('msgs', '3', '2025-02-24') and test.won('g_snake', '2', '2025-02-24'),
  'Woche davor: cem Nachrichten, ben Snake');

-- ---------- Letzte Woche: Krone ----------
-- Die Migration hat die letzte Woche schon (ohne Daten) ausgewertet. Neu auswerten lassen mit vielen Nachrichten von ada.
delete from public.rank_weeks where week = public.rank_cur_week() - 7;
insert into public.messages (room_id, user_id, body, created_at)
  select '64a10000-0000-0000-0000-000000000001', '64a00000-0000-0000-0000-000000000001', 'viel',
         ((public.rank_cur_week() - 7 + 2)::timestamp + interval '12 hours') at time zone 'Europe/Berlin'
    from generate_series(1, 400);

set role authenticated;
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-000000000002', false);
select test.fails($$select * from public.rank_week_wins$$, 'permission denied', 'kein direktes Lesen der Sieger');
select test.fails($$select * from public.profile_banners$$, 'permission denied', 'kein direktes Lesen der Banner');
select test.fails($$insert into public.profile_banners (user_id, c1, c2) values ('64a00000-0000-0000-0000-000000000002', '#000000', '#ffffff')$$, 'permission denied', 'kein direktes Schreiben der Banner');
select test.fails($$select public.rank_week_settle('2025-03-17')$$, 'permission denied', 'Auswertung nicht direkt aufrufbar');
select test.fails($$select public.rank_compute_at(now(), now())$$, 'permission denied', 'rank_compute_at nicht direkt aufrufbar');
do $$
declare j jsonb := public.rank_crowns();
begin
  perform test.ok((j ->> 'w')::date = public.rank_cur_week() - 7, 'Kronen gelten für die letzte Woche');
  perform test.ok(j -> 'u' -> '64a00000-0000-0000-0000-000000000001' @> '[["msgs"]]'::jsonb or
                  exists (select 1 from jsonb_array_elements(j -> 'u' -> '64a00000-0000-0000-0000-000000000001') e where e ->> 0 = 'msgs'),
                  'ada trägt die Krone (Nachrichten letzte Woche)');
  perform test.ok(exists (select 1 from jsonb_array_elements(j -> 'list') e where e ->> 'k' = 'msgs' and e -> 'u' ? '64a00000-0000-0000-0000-000000000001'
                                                                       and (e ->> 'val')::int >= 400 and e ->> 't' = 'Nachrichten'),
                  'Liste letzte Woche: Nachrichten mit Wert und Titel');
  perform test.ok(not (j -> 'u' ? '64a00000-0000-0000-0000-000000000003'), 'cem hat keine Krone');
end $$;
do $$
declare j jsonb := public.profile_awards('64a00000-0000-0000-0000-000000000001'); b jsonb;
begin
  select e into b from jsonb_array_elements(j -> 'badges') e where e ->> 'k' = 'msgs';
  perform test.ok((b ->> 'n')::int = 2 and b ->> 't' = 'Nachrichten' and (b ->> 'last')::date = public.rank_cur_week() - 7, 'Abzeichen: 2× Nachrichten');
  perform test.ok(exists (select 1 from jsonb_array_elements(j -> 'badges') e where e ->> 'k' = 'g_snake' and (e ->> 'n')::int = 1), 'Abzeichen: 1× Snake');
  perform test.ok(exists (select 1 from jsonb_array_elements(j -> 'crown') e where e ->> 0 = 'msgs'), 'Profil: Krone Nachrichten');
  perform test.ok((j ->> 'wins')::int >= 5 and j -> 'banner' = 'null'::jsonb, 'Siege gezählt, noch kein Banner');
  j := public.profile_awards('64a00000-0000-0000-0000-000000000004');
  perform test.ok(jsonb_array_length(j -> 'badges') = 0, 'Gesperrte: keine Abzeichen');
end $$;

-- ---------- Banner ----------
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-000000000003', false);
select test.ok((public.profile_awards('64a00000-0000-0000-0000-000000000003') ->> 'wins')::int = 1, 'cem hat einen Sieg (Woche davor)');
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-00000000000a', false);
select test.fails($$select public.set_banner('{"c1":"#112233","c2":"#445566","ang":90}')$$, 'erst, wenn du einmal Wochensieger', 'ohne Sieg kein Banner');
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-000000000001', false);
select test.fails($$select public.set_banner('{"c1":"red","c2":"#445566","ang":90}')$$, 'Ungültige Farbe', 'Farbe muss #rrggbb sein');
select test.fails($$select public.set_banner('{"c1":"#112233","c2":"#445566","ang":400}')$$, 'Ungültige Richtung', 'Richtung 0-359');
select test.fails($$select public.set_banner('{"c1":"#112233","c2":"#445566","ang":90,"pat":"<b>"}')$$, 'Ungültiges Muster', 'Muster ohne Buchstaben/HTML');
select test.fails($$select public.set_banner('{"c1":"#112233","c2":"#445566","ang":90,"img":"64a00000-0000-0000-0000-000000000002/banner-1733650000000.jpg"}')$$, 'Ungültiges Bild', 'nur eigenes Bild');
select test.fails($$select public.set_banner('{"c1":"#112233","c2":"#445566","ang":90,"img":"64a00000-0000-0000-0000-000000000001/../x.jpg"}')$$, 'Ungültiges Bild', 'kein fremder Pfad');
select test.ok(public.set_banner('{"c1":"#FF0080","c2":"#7928ca","ang":120,"pat":"⭐","img":"64a00000-0000-0000-0000-000000000001/banner-1733650000000.jpg"}') -> 'banner' ->> 'c1' = '#ff0080',
  'Banner gespeichert (Farbe klein geschrieben)');
select test.ok(public.set_banner('{"c1":"#000000","c2":"#ffffff","ang":0,"img":"64a00000-0000-0000-0000-000000000001/banner-1733650099999.jpg"}') ->> 'old_img'
  = '64a00000-0000-0000-0000-000000000001/banner-1733650000000.jpg', 'neues Bild: altes wird zum Löschen gemeldet');
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-000000000002', false);
select test.ok(public.profile_awards('64a00000-0000-0000-0000-000000000001') -> 'banner' ->> 'img' = '64a00000-0000-0000-0000-000000000001/banner-1733650099999.jpg',
  'andere sehen das Banner');
select test.fails($$select public.admin_clear_banner('64a00000-0000-0000-0000-000000000001')$$, 'Nicht erlaubt', 'nur Admin entfernt fremde Banner');
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-00000000000a', false);
select test.ok(public.admin_clear_banner('64a00000-0000-0000-0000-000000000001') = '64a00000-0000-0000-0000-000000000001/banner-1733650099999.jpg', 'Admin entfernt Banner');
select set_config('request.jwt.claim.sub', '64a00000-0000-0000-0000-000000000001', false);
select test.ok(public.profile_awards('64a00000-0000-0000-0000-000000000001') -> 'banner' = 'null'::jsonb, 'Banner weg');
select public.set_banner('{"c1":"#112233","c2":"#445566","ang":45,"pat":"👑"}');
select test.ok((public.set_banner(null) -> 'banner') = 'null'::jsonb, 'Banner selbst entfernen');
select test.ok(public.profile_awards('64a00000-0000-0000-0000-000000000001') -> 'banner' = 'null'::jsonb, 'Banner ist danach weg');
reset role;
select set_config('request.jwt.claim.sub', '', false);

-- anon darf nichts
set role anon;
select test.fails($$select public.rank_crowns()$$, 'permission denied', 'anon: keine Kronen');
select test.fails($$select public.profile_awards('64a00000-0000-0000-0000-000000000001')$$, 'permission denied', 'anon: keine Abzeichen');
reset role;

-- rank_compute() liefert nach migration-32 dasselbe wie rank_compute_at mit heute/Woche
select test.ok((public.rank_compute() - 'at') = (public.rank_compute_at(
  date_trunc('day',  now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin',
  date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin') - 'at'), 'rank_compute unverändert');
\echo 'awards ok'
