-- Prüfungen für migration-31.sql (Snake-Highscores und Rangliste). Eigene IDs 6f…
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('6f000000-0000-0000-0000-000000000001', 's1@snake', '{"username":"snake_ada","legal_version":"2026-12-04","age_group":"16+"}'),
  ('6f000000-0000-0000-0000-000000000002', 's2@snake', '{"username":"snake_ben","legal_version":"2026-12-04","age_group":"16+"}'),
  ('6f000000-0000-0000-0000-000000000003', 's3@snake', '{"username":"snake_cem","legal_version":"2026-12-04","age_group":"16+"}'),
  ('6f000000-0000-0000-0000-000000000004', 's4@snake', '{"username":"snake_dan","legal_version":"2026-12-04","age_group":"16+"}');
insert into public.rooms (id, kind, name) values ('6f100000-0000-0000-0000-000000000001', 'group', 'Schlangengrube');
insert into public.room_members (room_id, user_id) values
  ('6f100000-0000-0000-0000-000000000001', '6f000000-0000-0000-0000-000000000001'),
  ('6f100000-0000-0000-0000-000000000001', '6f000000-0000-0000-0000-000000000002');

set role authenticated;
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000001', false);
select test.ok((public.snake_submit(5, 9000) ->> 'record')::boolean, 'erste Runde ist ein Rekord');
select test.ok((public.snake_submit(3, 6000) ->> 'best')::int = 5 and not (public.snake_submit(4, 6000) ->> 'record')::boolean, 'schlechtere Runde: Bestwert bleibt 5');
select test.ok((public.snake_submit(12, 30000) ->> 'best')::int = 12, 'neuer Bestwert 12');
select test.fails($$select public.snake_submit(0, 1000)$$, 'Ungültiges Ergebnis', 'kein Eintrag ohne Punkte');
select test.fails($$select public.snake_submit(322, 999999)$$, 'Ungültiges Ergebnis', 'mehr als das Feld hergibt');
select test.fails($$select public.snake_submit(50, 1000)$$, 'Ungültiges Ergebnis', 'zu schnell für so viele Punkte');
select test.fails($$select public.snake_submit(5, null)$$, 'Ungültiges Ergebnis', 'Dauer fehlt');
select test.fails($$select * from public.snake_scores$$, 'permission denied', 'kein direktes Lesen');
select test.fails($$insert into public.snake_scores (user_id, score, ms) values ('6f000000-0000-0000-0000-000000000001', 300, 30000)$$, 'permission denied', 'kein direktes Schreiben');
select test.fails($$select public.rank_merge_snake('{}'::jsonb)$$, 'permission denied', 'Ranglisten-Hilfe nicht direkt aufrufbar');
-- höchstens 30 Runden pro Minute
do $$ begin for i in 1..26 loop perform public.snake_submit(1, 100); end loop; end $$;
select test.fails($$select public.snake_submit(1, 100)$$, 'Zu viele Runden', 'höchstens 30 Runden pro Minute');

select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000002', false);
select public.snake_submit(20, 40000);
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000003', false);
select public.snake_submit(40, 90000);   -- nicht in der Gruppe
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000004', false);
select public.snake_submit(99, 900000);  -- wird gleich gesperrt
reset role;
update public.profiles set banned_at = now() where id = '6f000000-0000-0000-0000-000000000004';
-- ältere Runde von ben (letzte Woche): zählt gesamt, nicht heute
insert into public.snake_scores (user_id, score, ms, created_at) values ('6f000000-0000-0000-0000-000000000002', 30, 60000, now() - interval '8 days');

set role authenticated;
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000004', false);
select test.fails($$select public.snake_submit(5, 9000)$$, 'gesperrt', 'gesperrt: keine Runden');
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000001', false);
do $$
declare r record;
begin
  select * into r from public.snake_leaderboard() where user_id = '6f000000-0000-0000-0000-000000000001';
  perform test.ok(r.best = 12 and r.games = 30, 'Bestenliste: ada Bestwert 12, 30 Runden');
  select * into r from public.snake_leaderboard() where user_id = '6f000000-0000-0000-0000-000000000002';
  perform test.ok(r.best = 30 and r.games = 2, 'Bestenliste: ben Bestwert 30 (auch ältere Runden)');
  perform test.ok(not exists (select 1 from public.snake_leaderboard() where user_id = '6f000000-0000-0000-0000-000000000004'), 'Gesperrte erscheinen nicht');
  perform test.ok((select array_agg(user_id order by best desc) from public.snake_leaderboard('6f100000-0000-0000-0000-000000000001'))
    = array['6f000000-0000-0000-0000-000000000002', '6f000000-0000-0000-0000-000000000001']::uuid[], 'Bestenliste pro Chat: nur Mitglieder');
end $$;
select set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000003', false);
select test.fails($$select * from public.snake_leaderboard('6f100000-0000-0000-0000-000000000001')$$, 'Chat nicht gefunden', 'fremde Gruppe: keine Liste');
reset role;
set role anon;
select test.fails($$select public.snake_submit(5, 9000)$$, 'permission denied', 'anon darf keine Runden senden');
select test.fails($$select * from public.snake_leaderboard()$$, 'permission denied', 'anon sieht keine Liste');
reset role;

-- ---------- Rangliste ----------
do $$
declare j jsonb := public.rank_merge_snake(public.rank_compute()); ks text[]; r jsonb;
begin
  select array_agg(c ->> 'k' order by i) into ks from jsonb_array_elements(j -> 'cats') with ordinality x(c, i);
  perform test.ok(array_position(ks, 'g_snake') = array_position(ks, 'elo') - 1, 'Rangliste: Snake direkt vor Schach-Elo (' || array_to_string(ks, ',') || ')');
  select x into r from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'g_snake')) x
   where x ->> 0 = '6f000000-0000-0000-0000-000000000002';
  perform test.ok((r ->> 1)::int = 20 and (r ->> 2)::int = 20 and (r ->> 3)::int = 30 and (r ->> 4)::int = 1 and (r ->> 6)::int = 2,
    'ben: heute 20, Woche 20, gesamt 30, 1 Runde heute, 2 gesamt (' || r::text || ')');
  perform test.ok(not (j::text like '%6f000000-0000-0000-0000-000000000004%'), 'Rangliste ohne Gesperrte');
  -- zweimal angewendet: keine doppelte Kategorie
  j := public.rank_merge_snake(j);
  perform test.ok((select count(*) from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'g_snake') = 1, 'Kategorie nur einmal');
  perform test.ok(public.rank_merge_snake('{"cats":[]}'::jsonb) = '{"cats":[]}'::jsonb, 'ohne Zeitraum unverändert');
end $$;
-- rank_board ruft rank_merge_* von selbst auf (migration-30.sql), wenn es sie schon gibt
do $$
begin
  if (select prosrc like '%rank_merge%' from pg_proc where proname = 'rank_board' and pronamespace = 'public'::regnamespace) then
    delete from public.rank_cache;
    perform set_config('request.jwt.claim.sub', '6f000000-0000-0000-0000-000000000001', false);
    perform test.ok(public.rank_board()::text like '%"g_snake"%', 'rank_board enthält Snake');
  else
    raise notice 'rank_board ohne rank_merge_* (migration-30.sql fehlt): übersprungen';
  end if;
end $$;

-- Konto löschen löscht die Runden
delete from auth.users where id = '6f000000-0000-0000-0000-000000000003';
select test.ok((select count(*) = 0 from public.snake_scores where user_id = '6f000000-0000-0000-0000-000000000003'), 'Konto löschen löscht die Runden');
\echo '63-snake-tests: fertig'
