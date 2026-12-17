-- Prüfungen für migration-42.sql (Push für Spiele). Läuft nach 75-fair-games-tests.sql (nutzt test.ok/test.fails, test.chess/test.chess_seq, test.as74).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;
select setval(pg_get_serial_sequence('public.messages', 'id'), greatest((select max(id) from public.messages), 1000));

insert into auth.users (id, email, raw_user_meta_data) values
  ('76a00000-0000-0000-0000-000000000001', 'una@push', '{"username":"unaa"}'),
  ('76a00000-0000-0000-0000-000000000002', 'vic@push', '{"username":"vicc"}');
insert into public.rooms (id, kind, name) values ('76b00000-0000-0000-0000-000000000001', 'dm', null);
insert into public.room_members (room_id, user_id) values
  ('76b00000-0000-0000-0000-000000000001', '76a00000-0000-0000-0000-000000000001'),
  ('76b00000-0000-0000-0000-000000000001', '76a00000-0000-0000-0000-000000000002');
create function test.pushes(g uuid, u uuid, k text) returns int language sql as $$
  select count(*)::int from public.game_pushes where game_id = g and user_id = u and kind = k; $$;
create function test.new76(base int) returns uuid language plpgsql as $$
declare g uuid;
begin
  perform set_config('request.jwt.claim.sub', '76a00000-0000-0000-0000-000000000001', true);
  set local role authenticated;
  g := public.chess_create('76b00000-0000-0000-0000-000000000001', base, 0);
  reset role;
  return g;
end $$;
create table test.p76 (k text primary key, id uuid);
grant select on test.p76 to authenticated;
grant execute on all functions in schema test to authenticated;

-- ---------- Auslöser ----------
select test.ok((select a.tgargs = b.tgargs from pg_trigger a, pg_trigger b
                 where a.tgrelid = 'public.game_pushes'::regclass and a.tgname = 'game_pushes_push'
                   and b.tgrelid = 'public.messages'::regclass and b.tgname = 'messages_push'), 'Push-Trigger mit den Angaben von messages_push');

-- ---------- Annehmen → Push an den Herausforderer ----------
insert into test.p76 values ('a', test.new76(null));
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', (select id from test.p76 where k = 'a')));
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'accepted') = 1
  and test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'accepted') = 0, 'angenommen: Push nur an una');

-- ---------- Du bist dran ----------
select test.chess((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'e2e4');
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'turn') = 1
  and test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'turn') = 0, 'nach e4: vic ist dran (Push), una nicht');
select test.chess_seq((select id from test.p76 where k = 'a'), 'e7e5 g1f3 b8c6');
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'turn') = 1
  and test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'turn') = 1, 'höchstens ein „Du bist dran“ alle 3 Minuten');
update public.game_pushes set created_at = created_at - interval '5 minutes' where game_id = (select id from test.p76 where k = 'a');
select test.chess_seq((select id from test.p76 where k = 'a'), 'f1c4');
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'turn') = 2, 'nach 3 Minuten wieder');

-- ---------- Remis-Angebot ----------
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.chess_draw(%L, %L)', (select id from test.p76 where k = 'a'), 'offer'));
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'draw') = 1
  and test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'draw') = 0, 'Remis-Angebot: Push an una');

-- ---------- Aufgeben → nur der andere ----------
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.game_resign(%L)', (select id from test.p76 where k = 'a')));
select test.ok(test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000001', 'over') = 1
  and test.pushes((select id from test.p76 where k = 'a'), '76a00000-0000-0000-0000-000000000002', 'over') = 0, 'aufgegeben: Push nur an una');

-- ---------- Ablehnen ----------
insert into test.p76 values ('d', test.new76(null));
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.game_resign(%L)', (select id from test.p76 where k = 'd')));
select test.ok(test.pushes((select id from test.p76 where k = 'd'), '76a00000-0000-0000-0000-000000000001', 'declined') = 1
  and not exists (select 1 from public.game_pushes where game_id = (select id from test.p76 where k = 'd') and kind = 'over'), 'abgelehnt: ein Push, kein „vorbei“');

-- ---------- Blitz: kein „Du bist dran“ ----------
insert into test.p76 values ('b', test.new76(300));
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', (select id from test.p76 where k = 'b')));
select test.chess_seq((select id from test.p76 where k = 'b'), 'd2d4 d7d5');
select test.ok(not exists (select 1 from public.game_pushes where game_id = (select id from test.p76 where k = 'b') and kind = 'turn'), 'Blitz (5 Minuten): kein „Du bist dran“');

-- ---------- Stumm: kein „Du bist dran“ ----------
update public.room_members set muted = true where room_id = '76b00000-0000-0000-0000-000000000001' and user_id = '76a00000-0000-0000-0000-000000000002';
insert into test.p76 values ('m', test.new76(null));
select test.as74('76a00000-0000-0000-0000-000000000002', format('select public.game_join(%L)', (select id from test.p76 where k = 'm')));
select test.chess((select id from test.p76 where k = 'm'), '76a00000-0000-0000-0000-000000000001', 'c2c4');
select test.ok(test.pushes((select id from test.p76 where k = 'm'), '76a00000-0000-0000-0000-000000000002', 'turn') = 0, 'stumm geschalteter Chat: kein „Du bist dran“');
update public.room_members set muted = false where room_id = '76b00000-0000-0000-0000-000000000001';

-- ---------- Rechte ----------
set role authenticated;
select set_config('request.jwt.claim.sub', '76a00000-0000-0000-0000-000000000001', false);
select test.fails($q$select count(*) from public.game_pushes$q$, 'permission denied', 'game_pushes nicht lesbar');
select test.fails($q$select public.game_push_add('76a00000-0000-0000-0000-000000000002', (select id from test.p76 where k = 'a'), 'turn', null, null)$q$, 'permission denied', 'game_push_add nicht aufrufbar');
reset role;
select set_config('request.jwt.claim.sub', '', false);
