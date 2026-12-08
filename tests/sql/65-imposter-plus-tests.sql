-- Prüfungen für migration-33.sql (Imposter: Abstimmen nach jeder Runde mit Überspringen, mehr Wörter, eigene Wörter).
-- Läuft nach 60-imposter-tests.sql (nutzt test.ok / test.fails / test.as_user / test.imp_secret / test.imp_age).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
-- Gruppe mit ana (Admin), ben, cid, dex; eli ist nicht in der Gruppe
insert into auth.users (id, email, raw_user_meta_data) values
  ('65000000-0000-0000-0000-000000000001', 'ana@imp2test', '{"username":"i2_ana"}'),
  ('65000000-0000-0000-0000-000000000002', 'ben@imp2test', '{"username":"i2_ben"}'),
  ('65000000-0000-0000-0000-000000000003', 'cid@imp2test', '{"username":"i2_cid"}'),
  ('65000000-0000-0000-0000-000000000004', 'dex@imp2test', '{"username":"i2_dex"}'),
  ('65000000-0000-0000-0000-000000000005', 'eli@imp2test', '{"username":"i2_eli"}');
insert into public.rooms (id, kind, name) values
  ('65100000-0000-0000-0000-000000000001', 'group', 'Imposter Plus'),
  ('65100000-0000-0000-0000-000000000002', 'group', 'Andere Gruppe');
insert into public.room_members (room_id, user_id, role) values
  ('65100000-0000-0000-0000-000000000001', '65000000-0000-0000-0000-000000000001', 'admin'),
  ('65100000-0000-0000-0000-000000000001', '65000000-0000-0000-0000-000000000002', 'member'),
  ('65100000-0000-0000-0000-000000000001', '65000000-0000-0000-0000-000000000003', 'member'),
  ('65100000-0000-0000-0000-000000000001', '65000000-0000-0000-0000-000000000004', 'member'),
  ('65100000-0000-0000-0000-000000000002', '65000000-0000-0000-0000-000000000005', 'admin'),
  ('65100000-0000-0000-0000-000000000002', '65000000-0000-0000-0000-000000000002', 'member'),
  ('65100000-0000-0000-0000-000000000002', '65000000-0000-0000-0000-000000000003', 'member');
create table test.imp65 (k text primary key, id uuid);
grant select, insert, update on test.imp65 to authenticated;

-- ---------- Hilfen ----------
select test.ok(public.imp_has_word('Der spielt wie Messi', 'Lionel Messi'), 'Nachname im Hinweis verrät das Wort');
select test.ok(not public.imp_has_word('Ich will Pizza', 'Will Smith'), 'kurzer Vorname allein ist erlaubt');
select test.ok(public.imp_guess_ok('messi', 'Lionel Messi') and public.imp_guess_ok('Lionel Messi', 'Lionel Messi')
  and not public.imp_guess_ok('Lionel', 'Lionel Messi'), 'Raten: Nachname reicht');

-- ---------- Mehr Wörter ----------
set role authenticated;
select test.as_user('65000000-0000-0000-0000-000000000003');
select test.ok((select count(*) >= 20 and min(words) >= 20 and bool_and(custom = 0) from public.imp_cats(null)), 'mindestens 20 Kategorien mit je 20 Wörtern');
select test.ok((select count(*) = 1 from public.imp_cats(null) where category in ('Promis')), 'Kategorie Promis da');
select test.ok((select count(*) >= 20 from public.imp_categories()), 'imp_categories (alte App) zeigt die neuen Kategorien');
select test.fails('select * from public.imp_custom', 'permission denied', 'eigene Wörter nicht direkt lesbar');
select test.fails($q$insert into public.imp_custom (room_id, category, word) values ('65100000-0000-0000-0000-000000000001', 'X', 'Hallo')$q$, 'permission denied', 'nicht direkt schreibbar');

-- ---------- Eigene Wörter ----------
select test.as_user('65000000-0000-0000-0000-000000000002');
do $$
declare r jsonb;
begin
  r := public.imp_word_add('65100000-0000-0000-0000-000000000001', 'Unsere Klasse', E'Herr Meier, Frau Schulz\nHausmeister Klaus; du hurensohn, x');
  perform test.ok((r ->> 'added')::int = 3 and jsonb_array_length(r -> 'skipped') = 2 and r ->> 'category' = 'Unsere Klasse', 'drei Wörter eingetragen, Beleidigung und zu kurz übersprungen: ' || r::text);
  r := public.imp_word_add('65100000-0000-0000-0000-000000000001', '  unsere   KLASSE ', 'herr meier');
  perform test.ok((r ->> 'added')::int = 0 and r -> 'skipped' -> 0 ->> 'why' = 'schon' and r ->> 'category' = 'Unsere Klasse', 'gleiche Kategorie (groß/klein), doppeltes Wort übersprungen');
  r := public.imp_word_add('65100000-0000-0000-0000-000000000001', 'schule', 'Tafel, Herr Direktor Lämpel');
  perform test.ok(r ->> 'category' = 'Schule' and (r ->> 'added')::int = 1 and r -> 'skipped' -> 0 ->> 'w' = 'Tafel', 'bestehende Kategorie ergänzt, vorhandenes Wort übersprungen');
end $$;
select test.fails($q$select public.imp_word_add('65100000-0000-0000-0000-000000000001', 'Fotzen', 'Hallo')$q$, 'Beleidigungen', 'Kategorie-Name mit Beleidigung');
select test.fails($q$select public.imp_word_add('65100000-0000-0000-0000-000000000001', 'X', 'Hallo')$q$, '2 bis 24', 'Kategorie-Name zu kurz');

select test.as_user('65000000-0000-0000-0000-000000000005');
select test.fails($q$select public.imp_word_add('65100000-0000-0000-0000-000000000001', 'Unsere Klasse', 'Hallo')$q$, 'nicht gefunden', 'Fremde tragen nichts ein');
select test.fails($q$select * from public.imp_cats('65100000-0000-0000-0000-000000000001')$q$, 'nicht gefunden', 'Fremde sehen keine Kategorien der Gruppe');
select test.ok((select count(*) = 0 from public.imp_cats('65100000-0000-0000-0000-000000000002') where category = 'Unsere Klasse'), 'eigene Kategorie nur in ihrer Gruppe');

select test.as_user('65000000-0000-0000-0000-000000000003');
do $$
declare r jsonb := public.imp_word_list('65100000-0000-0000-0000-000000000001'); c record;
begin
  perform test.ok(jsonb_array_length(r -> 'mine') = 0 and (r ->> 'admin')::boolean = false and (r ->> 'total')::int = 4, 'cid sieht keine fremden Wörter, nur Anzahl');
  perform test.ok(r::text not like '%Meier%', 'fremde Wörter werden nicht verraten');
  select * into c from public.imp_cats('65100000-0000-0000-0000-000000000001') where category = 'Unsere Klasse';
  perform test.ok(c.words = 3 and c.custom = 3 and c.mine = 0, 'Kategorie mit Anzahl in imp_cats');
  select * into c from public.imp_cats('65100000-0000-0000-0000-000000000001') where category = 'Schule';
  perform test.ok(c.custom = 1 and c.words > 20, 'Schule: allgemeine plus eigene Wörter');
end $$;
select test.as_user('65000000-0000-0000-0000-000000000002');
do $$
declare r jsonb := public.imp_word_list('65100000-0000-0000-0000-000000000001'); wid bigint;
begin
  perform test.ok(jsonb_array_length(r -> 'mine') = 4 and r::text like '%Herr Meier%', 'ben sieht seine eigenen Wörter');
  wid := (select (e ->> 'id')::bigint from jsonb_array_elements(r -> 'mine') e where e ->> 'w' = 'Hausmeister Klaus');
  perform test.as_user('65000000-0000-0000-0000-000000000003');
  begin perform public.imp_word_del(wid); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Nur eigene%', 'fremdes Wort nicht löschbar'); end;
  perform test.as_user('65000000-0000-0000-0000-000000000002');
  perform test.ok(public.imp_word_del(wid), 'eigenes Wort gelöscht');
end $$;
select test.as_user('65000000-0000-0000-0000-000000000001');
select test.fails($q$select public.imp_create('65100000-0000-0000-0000-000000000001', 3, 60, 'Unsere Klasse')$q$, 'zu wenige', 'Kategorie mit 2 Wörtern nicht spielbar');
select test.fails($q$select public.imp_create('65100000-0000-0000-0000-000000000002', 3, 60, 'Unsere Klasse')$q$, 'nicht gefunden', 'nicht Mitglied der anderen Gruppe');
select test.as_user('65000000-0000-0000-0000-000000000002');
select test.fails($q$select public.imp_create('65100000-0000-0000-0000-000000000002', 3, 60, 'Unsere Klasse')$q$, 'Unbekannte Kategorie', 'eigene Kategorie gilt nicht in anderen Gruppen');
select (public.imp_word_add('65100000-0000-0000-0000-000000000001', 'Unsere Klasse', 'Frau Becker, Schulhund Bello') ->> 'added');

-- Mit eigenen Wörtern spielen: wer das Wort eingetragen hat, ist nie Imposter
do $$
declare g uuid; s public.imp_secret; q public.imp_games; i int; seen text[] := '{}';
begin
  for i in 1 .. 4 loop
    perform test.as_user('65000000-0000-0000-0000-000000000001');
    g := public.imp_create('65100000-0000-0000-0000-000000000001', 3, 60, 'Unsere Klasse');
    perform test.as_user('65000000-0000-0000-0000-000000000002'); perform public.imp_join(g);
    perform test.as_user('65000000-0000-0000-0000-000000000003'); perform public.imp_join(g);
    perform test.as_user('65000000-0000-0000-0000-000000000001');
    q := public.imp_start(g);
    s := test.imp_secret(g);
    perform test.ok(q.category = 'Unsere Klasse' and s.word in ('Herr Meier', 'Frau Schulz', 'Frau Becker', 'Schulhund Bello'), 'Wort aus eigener Kategorie: ' || s.word);
    perform test.ok(s.imposter <> '65000000-0000-0000-0000-000000000002', 'Ersteller der Wörter ist nicht Imposter');
    seen := seen || s.word;
    perform public.imp_cancel(g);
  end loop;
  perform test.ok((select count(distinct x) = 4 from unnest(seen) x), 'jedes Mal ein anderes Wort');
end $$;

-- ---------- Abstimmen nach jeder Runde: Überspringen ----------
select test.as_user('65000000-0000-0000-0000-000000000001');
insert into test.imp65 values ('a', public.imp_create('65100000-0000-0000-0000-000000000001', 2, 60, 'Tiere'));
select test.as_user('65000000-0000-0000-0000-000000000002');
select public.imp_join((select id from test.imp65 where k = 'a'));
select test.as_user('65000000-0000-0000-0000-000000000003');
select public.imp_join((select id from test.imp65 where k = 'a'));
select test.as_user('65000000-0000-0000-0000-000000000001');
select public.imp_start((select id from test.imp65 where k = 'a'));
do $$
declare g uuid := (select id from test.imp65 where k = 'a'); s public.imp_secret := test.imp_secret(g); p uuid[]; q public.imp_games; i int; u uuid;
begin
  select players into p from public.imp_games where id = g;
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(g, 'Hinweis eins ' || i); end loop;
  perform test.ok(q.status = 'vote' and q.round = 1 and q.rounds = 2, 'nach Runde 1 wird abgestimmt');
  perform test.as_user('65000000-0000-0000-0000-000000000004');
  begin perform public.imp_vote(g, null); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%spielst hier nicht%', 'Zuschauer überspringt nicht'); end;
  -- zwei überspringen, eine Stimme gegen jemanden
  perform test.as_user(p[1]); q := public.imp_vote(g, null);
  perform test.ok(q.status = 'vote' and q.votes is null, 'Überspringen geheim bis alle abgestimmt haben');
  perform test.as_user(p[2]); q := public.imp_vote(g, null);
  perform test.as_user(p[3]); q := public.imp_vote(g, p[1]);
  perform test.ok(q.status = 'clues' and q.round = 2 and q.turn = 0 and q.voted = '{}' and q.vote_out is null, 'Überspringen gewinnt: Runde 2');
  perform test.ok(jsonb_array_length(q.polls) = 1 and (q.polls -> 0 ->> 'r')::int = 1 and q.polls -> 0 -> 'v' ->> p[3]::text = p[1]::text
    and q.polls -> 0 -> 'v' -> p[1]::text = 'null'::jsonb, 'Stimmen von Runde 1 offen: ' || q.polls::text);
  perform test.ok(q.imposter is null and q.word is null, 'Imposter bleibt geheim');
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(g, 'Hinweis zwei ' || i); end loop;
  perform test.ok(q.status = 'vote' and q.round = 2, 'nach Runde 2 wieder Abstimmung');
  perform test.as_user(p[1]);
  begin perform public.imp_vote(g, null); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%letzten Runde%', 'letzte Runde: kein Überspringen'); end;
  foreach u in array p loop
    perform test.as_user(u);
    q := public.imp_vote(g, case when u = s.imposter then (select x from unnest(p) x where x <> u limit 1) else s.imposter end);
  end loop;
  perform test.ok(q.status = 'guess' and q.imposter = s.imposter and jsonb_array_length(q.polls) = 1, 'Imposter in Runde 2 erwischt');
  perform test.as_user(s.imposter);
  q := public.imp_guess(g, 'Quatsch');
  perform test.ok(q.status = 'done' and q.winner = 'crew', 'Gruppe gewinnt');
end $$;

-- ---------- Gleichstand und Zeitablauf vor der letzten Runde ----------
select test.as_user('65000000-0000-0000-0000-000000000001');
insert into test.imp65 values ('b', public.imp_create('65100000-0000-0000-0000-000000000001', 3, 60, 'Essen'));
select test.as_user('65000000-0000-0000-0000-000000000002');
select public.imp_join((select id from test.imp65 where k = 'b'));
select test.as_user('65000000-0000-0000-0000-000000000003');
select public.imp_join((select id from test.imp65 where k = 'b'));
select test.as_user('65000000-0000-0000-0000-000000000001');
select public.imp_start((select id from test.imp65 where k = 'b'));
do $$
declare g uuid := (select id from test.imp65 where k = 'b'); s public.imp_secret := test.imp_secret(g); p uuid[]; q public.imp_games; i int;
begin
  select players into p from public.imp_games where id = g;
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(g, 'Runde eins ' || i); end loop;
  -- jede Person bekommt eine Stimme: Gleichstand → weiter
  perform test.as_user(p[1]); q := public.imp_vote(g, p[2]);
  perform test.as_user(p[2]); q := public.imp_vote(g, p[3]);
  perform test.as_user(p[3]); q := public.imp_vote(g, p[1]);
  perform test.ok(q.status = 'clues' and q.round = 2, 'Gleichstand vor der letzten Runde: weiter');
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(g, 'Runde zwei ' || i); end loop;
  -- nur eine Stimme, dann Zeit um: die anderen zählen als Überspringen
  perform test.as_user(p[1]); q := public.imp_vote(g, p[2]);
  perform test.imp_age(g, 70);
  q := public.imp_tick(g);
  perform test.ok(q.status = 'clues' and q.round = 3 and jsonb_array_length(q.polls) = 2, 'Zeit um mit einer Stimme: weiter mit Runde 3');
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(g, 'Runde drei ' || i); end loop;
  -- letzte Runde: eine Stimme reicht, wer nicht abstimmt, zählt nicht
  perform test.as_user(s.imposter); q := public.imp_vote(g, (select x from unnest(p) x where x <> s.imposter limit 1));
  perform test.imp_age(g, 70);
  q := public.imp_tick(g);
  perform test.ok(q.status = 'done' and q.winner = 'imposter' and q.reason = 'wrong', 'letzte Runde: falsche Person raus, Imposter gewinnt');
end $$;

-- ---------- Admin leert eine eigene Kategorie ----------
select test.as_user('65000000-0000-0000-0000-000000000002');
select test.fails($q$select public.imp_cat_clear('65100000-0000-0000-0000-000000000001', 'Unsere Klasse')$q$, 'Nur Admins', 'nur Gruppen-Admins leeren');
select test.as_user('65000000-0000-0000-0000-000000000001');
select test.ok(public.imp_cat_clear('65100000-0000-0000-0000-000000000001', 'Unsere Klasse') = 4, 'Admin leert die Kategorie');
select test.ok((select count(*) = 0 from public.imp_cats('65100000-0000-0000-0000-000000000001') where category = 'Unsere Klasse'), 'Kategorie weg');
select test.ok(public.imp_cat_clear('65100000-0000-0000-0000-000000000001', 'Schule') = 1
  and (select words > 20 from public.imp_cats('65100000-0000-0000-0000-000000000001') where category = 'Schule'), 'allgemeine Wörter bleiben');
reset role;

-- ---------- Konto gelöscht: eigene Wörter weg ----------
set role authenticated;
select test.as_user('65000000-0000-0000-0000-000000000003');
select public.imp_word_add('65100000-0000-0000-0000-000000000001', 'Cids Sachen', 'Eins zwei, Drei vier, Fünf sechs');
reset role;
delete from auth.users where id = '65000000-0000-0000-0000-000000000003';
select test.ok((select count(*) = 0 from public.imp_custom where category = 'Cids Sachen'), 'Wörter gelöschter Konten entfernt');
