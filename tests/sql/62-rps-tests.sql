-- Prüfungen für migration-30.sql (Schere, Stein, Papier). Läuft nach 60-imposter-tests.sql (nutzt test.as_user).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

insert into auth.users (id, email, raw_user_meta_data) values
  ('62000000-0000-0000-0000-000000000001', 'ria@rpstest', '{"username":"rps_ria"}'),
  ('62000000-0000-0000-0000-000000000002', 'tom@rpstest', '{"username":"rps_tom"}'),
  ('62000000-0000-0000-0000-000000000003', 'uli@rpstest', '{"username":"rps_uli"}'),
  ('62000000-0000-0000-0000-000000000004', 'vik@rpstest', '{"username":"rps_vik"}');
insert into public.rooms (id, kind, name) values
  ('62100000-0000-0000-0000-000000000001', 'dm', null),
  ('62100000-0000-0000-0000-000000000002', 'group', 'Schnickgruppe');
insert into public.room_members (room_id, user_id) values
  ('62100000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000001'),
  ('62100000-0000-0000-0000-000000000001', '62000000-0000-0000-0000-000000000002'),
  ('62100000-0000-0000-0000-000000000002', '62000000-0000-0000-0000-000000000001'),
  ('62100000-0000-0000-0000-000000000002', '62000000-0000-0000-0000-000000000002'),
  ('62100000-0000-0000-0000-000000000002', '62000000-0000-0000-0000-000000000003');
create table test.rps (k text primary key, id uuid);
grant select, insert on test.rps to authenticated;

-- ---------- anon ----------
set role anon;
select test.fails($q$select public.rps_create('62100000-0000-0000-0000-000000000001', 3)$q$, 'permission denied', 'anon: rps_create');
select test.fails($q$select public.rps_pick('62100000-0000-0000-0000-000000000001', 'r')$q$, 'permission denied', 'anon: rps_pick');
select test.fails('select * from public.rps_picks', 'permission denied', 'anon: rps_picks nicht lesbar');
reset role;

-- ---------- Best of 3 im Privatchat ----------
set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000001');
select test.fails($q$select public.rps_create('62100000-0000-0000-0000-000000000001', 2)$q$, 'Ungültige Rundenzahl', 'nur 1 oder 3 Runden');
insert into test.rps values ('a', public.rps_create('62100000-0000-0000-0000-000000000001', 3));
select test.ok((select status = 'active' and kind = 'rps' and rps_best = 3 and rps_rounds = '{}' and rps_ready = 0
  and player_x = '62000000-0000-0000-0000-000000000001' and player_o = '62000000-0000-0000-0000-000000000002'
  from public.games where id = (select id from test.rps where k = 'a')), 'Privatchat: Spiel sofort aktiv, Best of 3');
select test.ok((select body = '🎮 Schere, Stein, Papier' from public.messages where game_id = (select id from test.rps where k = 'a')), 'Karte im Chat');
select test.fails('select * from public.rps_picks', 'permission denied', 'rps_picks für Angemeldete nicht lesbar');
select test.fails($q$insert into public.rps_picks values ((select id from test.rps where k = 'a'), '62000000-0000-0000-0000-000000000002', 'r')$q$, 'permission denied', 'rps_picks nicht beschreibbar');
select test.fails($q$select public.game_move((select id from test.rps where k = 'a'), 0)$q$, 'Ungültiger Zug', 'game_move nimmt kein Schere-Stein-Papier');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'a'), 'x')$q$, 'Ungültige Wahl', 'nur r/p/s');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'a'), null)$q$, 'Ungültige Wahl', 'keine Wahl');

-- Runde 1: ria Stein, tom Schere → ria
select public.rps_pick((select id from test.rps where k = 'a'), 'r');
select test.ok((select rps_ready = 1 and rps_rounds = '{}' from public.games where id = (select id from test.rps where k = 'a')), 'nur „hat gewählt“ sichtbar');
select test.ok(public.rps_my_pick((select id from test.rps where k = 'a')) = 'r', 'eigene Wahl abrufbar');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'a'), 'p')$q$, 'schon gewählt', 'nicht umentscheiden');
select test.ok((select to_jsonb(g)::text not like '%"r"%' from public.games g where id = (select id from test.rps where k = 'a')), 'Wahl steht nirgends in games');
reset role;

set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000002');
select test.ok(public.rps_my_pick((select id from test.rps where k = 'a')) is null, 'tom sieht rias Wahl nicht');
select public.rps_pick((select id from test.rps where k = 'a'), 's');
select test.ok((select rps_ready = 0 and rps_rounds = '{rs}' and status = 'active' and moves = 1 from public.games where id = (select id from test.rps where k = 'a')), 'Runde 1 aufgedeckt, Spiel läuft weiter');
-- Runde 2: Gleichstand (Papier/Papier) → wiederholen; tom wählt zuerst
select public.rps_pick((select id from test.rps where k = 'a'), 'p');
select test.ok((select rps_ready = 2 from public.games where id = (select id from test.rps where k = 'a')), 'o hat gewählt');
reset role;

set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000003');
select test.ok(test.n($q$select * from public.games where id = (select id from test.rps where k = 'a')$q$) = 0, 'Fremde sehen das Spiel nicht');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'a'), 'r')$q$, 'nicht gefunden', 'Fremde können nicht wählen');
reset role;

set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000001');
select public.rps_pick((select id from test.rps where k = 'a'), 'p');
select test.ok((select rps_rounds = '{rs,pp}' and status = 'active' from public.games where id = (select id from test.rps where k = 'a')), 'Gleichstand zählt nicht');
-- Runde 3: ria Schere, tom Stein → tom (1:1)
select public.rps_pick((select id from test.rps where k = 'a'), 's');
select test.as_user('62000000-0000-0000-0000-000000000002');
select public.rps_pick((select id from test.rps where k = 'a'), 'r');
select test.ok((select status = 'active' from public.games where id = (select id from test.rps where k = 'a')), '1:1, weiter');
-- Runde 4: ria Papier, tom Stein → ria gewinnt 2:1
select public.rps_pick((select id from test.rps where k = 'a'), 'r');
select test.as_user('62000000-0000-0000-0000-000000000001');
select public.rps_pick((select id from test.rps where k = 'a'), 'p');
select test.ok((select status = 'won' and winner = '62000000-0000-0000-0000-000000000001' and rps_rounds = '{rs,pp,sr,pr}' and finished_at is not null
  from public.games where id = (select id from test.rps where k = 'a')), 'ria gewinnt 2:1');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'a'), 'r')$q$, 'schon vorbei', 'nach dem Ende keine Wahl');
reset role;
select test.ok(not exists (select 1 from public.rps_picks), 'keine geheimen Wahlen übrig');

-- ---------- Revanche behält „Best of“, eine Runde ----------
set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000002');
insert into test.rps values ('b', public.game_rematch((select id from test.rps where k = 'a')));
select test.ok((select rps_best = 3 and player_x = '62000000-0000-0000-0000-000000000002' and status = 'active' from public.games where id = (select id from test.rps where k = 'b')), 'Revanche: Best of 3, Seiten getauscht');
select test.as_user('62000000-0000-0000-0000-000000000001');
insert into test.rps values ('c', public.rps_create('62100000-0000-0000-0000-000000000001', 1));
select public.rps_pick((select id from test.rps where k = 'c'), 's');
select test.as_user('62000000-0000-0000-0000-000000000002');
select public.rps_pick((select id from test.rps where k = 'c'), 'r');
select test.ok((select status = 'won' and winner = '62000000-0000-0000-0000-000000000002' from public.games where id = (select id from test.rps where k = 'c')), 'eine Runde: Stein schlägt Schere');
insert into test.rps values ('c2', public.game_rematch((select id from test.rps where k = 'c')));
select test.ok((select rps_best = 1 from public.games where id = (select id from test.rps where k = 'c2')), 'Revanche: eine Runde');

-- Aufgeben mitten in der Runde löscht die geheime Wahl
select public.rps_pick((select id from test.rps where k = 'b'), 'p');
select public.game_resign((select id from test.rps where k = 'b'));
-- noch keine Runde aufgedeckt: seit migration-41 Abbruch statt Sieg
select test.ok((select status = 'cancelled' and reason = 'aborted' and winner is null from public.games where id = (select id from test.rps where k = 'b')), 'Aufgeben vor der ersten Runde: abgebrochen');
reset role;
select test.ok(not exists (select 1 from public.rps_picks where game_id = (select id from test.rps where k = 'b')), 'Wahl nach Aufgeben gelöscht');

-- ---------- Gruppe: Mitspielen, game_create ohne Rundenzahl ----------
set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000003');
insert into test.rps values ('g', public.game_create('62100000-0000-0000-0000-000000000002', 'rps'));
select test.ok((select status = 'waiting' and rps_best = 3 from public.games where id = (select id from test.rps where k = 'g')), 'Gruppe wartet, Standard Best of 3');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'g'), 'r')$q$, 'keinen Gegner', 'ohne Gegner keine Wahl');
select test.as_user('62000000-0000-0000-0000-000000000001');
select public.game_join((select id from test.rps where k = 'g'));
select test.as_user('62000000-0000-0000-0000-000000000002');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 'g'), 'r')$q$, 'spielst hier nicht mit', 'Zuschauer wählen nicht');
reset role;

-- 15 Gleichstände = unentschieden
do $$
declare gid uuid := (select id from test.rps where k = 'g'); i int;
begin
  for i in 1 .. 15 loop
    perform set_config('request.jwt.claim.sub', '62000000-0000-0000-0000-000000000003', true);
    perform public.rps_pick(gid, 'r');
    perform set_config('request.jwt.claim.sub', '62000000-0000-0000-0000-000000000001', true);
    perform public.rps_pick(gid, 'r');
  end loop;
  perform test.ok((select status = 'draw' and cardinality(rps_rounds) = 15 from public.games where id = gid), 'nach 15 Gleichständen unentschieden');
end $$;

-- Andere Spiele bekommen keine rps-Felder
set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000001');
insert into test.rps values ('t', public.game_create('62100000-0000-0000-0000-000000000001', 'ttt'));
select test.ok((select rps_best is null and rps_rounds is null from public.games where id = (select id from test.rps where k = 't')), 'Tic Tac Toe ohne rps-Felder');
select test.fails($q$select public.rps_pick((select id from test.rps where k = 't'), 'r')$q$, 'kein Schere-Stein-Papier', 'rps_pick nur für rps');
select public.game_move((select id from test.rps where k = 't'), 4);
select test.ok((select board[5] = 1 from public.games where id = (select id from test.rps where k = 't')), 'Tic Tac Toe zieht weiter normal');

-- ---------- Bestenliste und Rangliste ----------
select test.ok((select wins = 1 and losses = 1 and points = 3 from public.game_leaderboard('62100000-0000-0000-0000-000000000001')
  where user_id = '62000000-0000-0000-0000-000000000002' and kind = 'rps'), 'Bestenliste: tom 1 Sieg, 1 Niederlage (abgebrochene Revanche zählt nicht)');
reset role;
delete from public.rank_cache;
set role authenticated;
select test.as_user('62000000-0000-0000-0000-000000000001');
do $$
declare j jsonb := public.rank_board(); ks text[]; v numeric; tot numeric;
begin
  select array_agg(c ->> 'k' order by i) into ks from jsonb_array_elements(j -> 'cats') with ordinality x(c, i);
  perform test.ok(array_position(ks, 'g_rps') = array_position(ks, 'g_imp') + 1, 'Rangliste: Schere, Stein, Papier nach Imposter (' || array_to_string(ks, ',') || ')');
  perform test.ok(array_position(ks, 'g_imp') = array_position(ks, 'g_chess') + 1, 'Imposter bleibt nach Schach');
  select (r ->> 3)::numeric into v from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'g_rps')) r
   where r ->> 0 = '62000000-0000-0000-0000-000000000001';
  select (r ->> 3)::numeric into tot from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'games')) r
   where r ->> 0 = '62000000-0000-0000-0000-000000000001';
  -- ria: 1 Sieg (Best of 3) + 1 Unentschieden = 4; die vor der ersten Runde aufgegebene Revanche ist abgebrochen (migration-41)
  perform test.ok(v = 4, 'ria: 4 Punkte in Schere, Stein, Papier (' || coalesce(v::text, 'null') || ')');
  perform test.ok(tot >= v, 'auch in „Alle Spiele“');
  perform test.ok(j -> 'merges' ? 'rank_merge_rps', 'Ergänzung gemerkt');
end $$;
select test.ok(public.rank_board()::text like '%"g_rps"%', 'Rangliste aus dem Merker enthält Schere, Stein, Papier');
select test.fails('select public.rank_merge_rps(''{}''::jsonb)', 'permission denied', 'rank_merge_rps nicht direkt aufrufbar');
reset role;
