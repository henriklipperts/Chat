-- Prüfungen für migration-28.sql (Imposter). Läuft nach 10-admin-tests.sql (nutzt test.ok / test.fails).
\set ON_ERROR_STOP 1
\pset pager off
set client_min_messages = notice;

-- ---------- Testdaten (als postgres) ----------
-- Gruppe mit ana, ben, cid, dex; eli ist nur im Privatchat mit ana; fay ist in der Gruppe, aber gesperrt
insert into auth.users (id, email, raw_user_meta_data) values
  ('6e000000-0000-0000-0000-000000000001', 'ana@imptest', '{"username":"ip_ana"}'),
  ('6e000000-0000-0000-0000-000000000002', 'ben@imptest', '{"username":"ip_ben"}'),
  ('6e000000-0000-0000-0000-000000000003', 'cid@imptest', '{"username":"ip_cid"}'),
  ('6e000000-0000-0000-0000-000000000004', 'dex@imptest', '{"username":"ip_dex"}'),
  ('6e000000-0000-0000-0000-000000000005', 'eli@imptest', '{"username":"ip_eli"}'),
  ('6e000000-0000-0000-0000-000000000006', 'fay@imptest', '{"username":"ip_fay"}');
insert into public.rooms (id, kind, name) values
  ('6e100000-0000-0000-0000-000000000001', 'group', 'Imposterbande'),
  ('6e100000-0000-0000-0000-000000000002', 'dm', null),
  ('6e100000-0000-0000-0000-000000000003', 'group', 'Zu klein');
insert into public.room_members (room_id, user_id)
  select '6e100000-0000-0000-0000-000000000001', ('6e000000-0000-0000-0000-00000000000' || n)::uuid from unnest(array[1, 2, 3, 4, 6]) n;
insert into public.room_members (room_id, user_id) values
  ('6e100000-0000-0000-0000-000000000002', '6e000000-0000-0000-0000-000000000001'),
  ('6e100000-0000-0000-0000-000000000002', '6e000000-0000-0000-0000-000000000005'),
  ('6e100000-0000-0000-0000-000000000003', '6e000000-0000-0000-0000-000000000001'),
  ('6e100000-0000-0000-0000-000000000003', '6e000000-0000-0000-0000-000000000002');

update public.profiles set banned_at = now() where id = '6e000000-0000-0000-0000-000000000006';

create table test.imp (k text primary key, id uuid);
grant select, insert, update on test.imp to authenticated;
-- als postgres: Wer ist Imposter? (nur für die Tests)
create function test.imp_secret(g uuid) returns public.imp_secret language sql security definer as $$ select * from public.imp_secret where game_id = g $$;
grant execute on function test.imp_secret(uuid) to authenticated;
create function test.as_user(u uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', u::text, false) $$;
grant execute on function test.as_user(uuid) to authenticated, anon;
-- Zeit zurückdrehen (Zeitlimit abgelaufen)
create function test.imp_age(g uuid, s int) returns void language sql security definer as $$
  update public.imp_games set turn_started = turn_started - make_interval(secs => s) where id = g $$;
grant execute on function test.imp_age(uuid, int) to authenticated;

-- ---------- Hilfen ----------
select test.ok(public.imp_bad('du hurensohn'), 'Filter: Beleidigung');
select test.ok(public.imp_bad('F1iiiick dich'), 'Filter: mit Ziffer und doppelten Buchstaben');
select test.ok(public.imp_bad('huren sohn'), 'Filter: mit Leerzeichen');
select test.ok(not public.imp_bad('Ich mag Nutella und Arschbomben'), 'Filter: harmlose Wörter bleiben erlaubt');
select test.ok(not public.imp_bad('Hauptstadt von Niger'), 'Filter: Niger ist erlaubt');
select test.ok(public.imp_has_word('Das ist eine PIZZA mit Käse', 'Pizza'), 'Wort im Hinweis erkannt');
select test.ok(public.imp_has_word('lecker kaese', 'Käse'), 'Wort mit Umlaut erkannt');
select test.ok(not public.imp_has_word('rund und lecker', 'Pizza'), 'kein Wort im Hinweis');
select test.ok(public.imp_guess_ok('die pizza', 'Pizza') and public.imp_guess_ok('Pizzen', 'Pizza') is false and public.imp_guess_ok('Hunde', 'Hund')
  and public.imp_guess_ok('pokémon', 'Pokemon') and not public.imp_guess_ok('Pasta', 'Pizza'), 'Raten: Artikel, Plural, Akzente');

-- ---------- anon ----------
set role anon;
select test.as_user(null);
select test.fails('select * from public.imp_games', 'permission denied', 'anon: imp_games nicht lesbar');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000001')$q$, 'permission denied', 'anon: imp_create');
reset role;

-- ---------- Start ----------
set role authenticated;
select test.as_user('6e000000-0000-0000-0000-000000000001');
select test.fails('select * from public.imp_secret', 'permission denied', 'Geheimnisse nicht lesbar');
select test.fails('select * from public.imp_votes', 'permission denied', 'Stimmen nicht lesbar');
select test.fails('select * from public.imp_words', 'permission denied', 'Wortliste nicht lesbar');
select test.ok((select count(*) >= 8 and min(words) >= 20 from public.imp_categories()), 'Kategorien mit genug Wörtern');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000002')$q$, 'nur in Gruppen', 'nicht im Privatchat');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000003')$q$, 'mindestens 3', 'nicht in Gruppe mit 2 Leuten');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000001', 6)$q$, 'Runden', 'höchstens 5 Runden');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000001', 2, 60, 'Quatsch')$q$, 'Unbekannte Kategorie', 'unbekannte Kategorie');
insert into test.imp values ('g1', public.imp_create('6e100000-0000-0000-0000-000000000001', 1, 30, 'Essen'));
select test.ok((select status = 'lobby' and players = array['6e000000-0000-0000-0000-000000000001'::uuid] and message_id is not null
  from public.imp_games where id = (select id from test.imp where k = 'g1')), 'Lobby mit ana, Karte angelegt');
select test.ok((select body = '🕵️ Imposter' from public.messages where imp_id = (select id from test.imp where k = 'g1')), 'Karte im Chat');
select test.fails($q$select public.imp_create('6e100000-0000-0000-0000-000000000001')$q$, 'läuft schon', 'nur ein Spiel pro Gruppe');
select test.fails($q$insert into public.imp_games (room_id) values ('6e100000-0000-0000-0000-000000000001')$q$, 'permission denied', 'kein direktes Anlegen');
select test.fails($q$update public.imp_games set status = 'done'$q$, 'permission denied', 'kein direktes Ändern');
select test.fails($q$insert into public.messages (room_id, user_id, body, imp_id) values ('6e100000-0000-0000-0000-000000000001', '6e000000-0000-0000-0000-000000000001', 'x', (select id from test.imp where k = 'g1'))$q$,
  'Spiel starten', 'keine gefälschte Karte');
update public.messages set body = 'manipuliert' where imp_id = (select id from test.imp where k = 'g1');
select test.ok((select body = '🕵️ Imposter' from public.messages where imp_id = (select id from test.imp where k = 'g1')), 'Karten-Text nicht änderbar');
select test.fails($q$select public.imp_begin((select id from test.imp where k = 'g1'))$q$, 'permission denied', 'Hilfsfunktion imp_begin nicht aufrufbar');
select test.fails($q$select public.imp_finish((select id from test.imp where k = 'g1'), 'crew', 'x', null)$q$, 'permission denied', 'Hilfsfunktion imp_finish nicht aufrufbar');
select test.fails($q$select public.imp_start((select id from test.imp where k = 'g1'))$q$, 'mindestens 3', 'Start erst ab 3');

-- eli (nicht in der Gruppe) sieht nichts und kann nicht beitreten
select test.as_user('6e000000-0000-0000-0000-000000000005');
select test.ok((select count(*) = 0 from public.imp_games where id = (select id from test.imp where k = 'g1')), 'Fremde sehen das Spiel nicht');
select test.fails($q$select public.imp_join((select id from test.imp where k = 'g1'))$q$, 'nicht gefunden', 'Fremde können nicht mitmachen');
-- fay ist gesperrt
select test.as_user('6e000000-0000-0000-0000-000000000006');
select test.fails($q$select public.imp_join((select id from test.imp where k = 'g1'))$q$, 'gesperrt', 'Gesperrte können nicht mitmachen');

select test.as_user('6e000000-0000-0000-0000-000000000002');
select public.imp_join((select id from test.imp where k = 'g1'));
select test.fails($q$select public.imp_start((select id from test.imp where k = 'g1'))$q$, 'Nur wer das Spiel gestartet hat', 'nur Starter kann loslegen');
select test.as_user('6e000000-0000-0000-0000-000000000003');
select public.imp_join((select id from test.imp where k = 'g1'));
select test.as_user('6e000000-0000-0000-0000-000000000004');
select public.imp_join((select id from test.imp where k = 'g1'));
select public.imp_leave((select id from test.imp where k = 'g1'));
select test.ok((select array_length(players, 1) = 3 from public.imp_games where id = (select id from test.imp where k = 'g1')), 'dex wieder raus: 3 dabei');
select test.ok((select (public.imp_role((select id from test.imp where k = 'g1')) ->> 'player')::boolean = false), 'Lobby: dex spielt nicht mit');

select test.as_user('6e000000-0000-0000-0000-000000000001');
select public.imp_start((select id from test.imp where k = 'g1'));
select test.ok((select status = 'clues' and category = 'Essen' and round = 1 and turn = 0 and array_length(players, 1) = 3
  and imposter is null and word is null from public.imp_games where id = (select id from test.imp where k = 'g1')), 'gestartet, nichts verraten');
select test.ok((select players[1] <> (test.imp_secret(id)).imposter from public.imp_games where id = (select id from test.imp where k = 'g1')), 'Imposter fängt nicht an');
select test.ok((select (test.imp_secret(id)).word in ('Pizza','Nudeln','Döner','Burger','Pommes','Spaghetti','Schokolade','Apfel','Banane','Erdbeere','Brezel','Pfannkuchen','Suppe','Salat','Käse','Eis','Popcorn','Sushi','Toast','Müsli','Kuchen','Wassermelone','Gurke','Kartoffel','Currywurst','Lasagne','Croissant','Honig','Ananas','Tomate')
  from public.imp_games where id = (select id from test.imp where k = 'g1')), 'Wort aus der Kategorie');

-- Rollen: jede Person sieht nur ihre eigene
do $$
declare g uuid := (select id from test.imp where k = 'g1'); s public.imp_secret := test.imp_secret(g); u uuid; r jsonb;
begin
  foreach u in array (select players from public.imp_games where id = g) loop
    perform test.as_user(u);
    r := public.imp_role(g);
    if u = s.imposter then
      perform test.ok(r ->> 'imposter' = 'true' and r ->> 'word' is null and r ->> 'category' = 'Essen', 'Imposter bekommt nur die Kategorie');
    else
      perform test.ok(r ->> 'imposter' = 'false' and r ->> 'word' = s.word, 'Mitspieler bekommt das Wort');
    end if;
  end loop;
  perform test.as_user('6e000000-0000-0000-0000-000000000004');
  r := public.imp_role(g);
  perform test.ok(r ->> 'word' is null and r ->> 'imposter' is null, 'Zuschauer bekommt kein Wort');
  perform test.as_user('6e000000-0000-0000-0000-000000000001');
end $$;

-- ---------- Hinweise ----------
do $$
declare g uuid := (select id from test.imp where k = 'g1'); s public.imp_secret := test.imp_secret(g); p uuid[]; q public.imp_games;
begin
  select players into p from public.imp_games where id = g;
  -- falsche Person
  perform test.as_user(p[2]);
  begin perform public.imp_clue(g, 'hallo'); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%nicht dran%', 'nicht dran (' || sqlerrm || ')'); end;
  perform test.as_user(p[1]);   -- nie der Imposter
  begin perform public.imp_clue(g, 'Ich esse gern ' || s.word); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Wort selbst%', 'Wort selbst verraten abgelehnt'); end;
  begin perform public.imp_clue(g, 'du wichser'); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Beleidigungen%', 'Beleidigung abgelehnt'); end;
  begin perform public.imp_clue(g, repeat('a', 81)); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%80 Zeichen%', 'zu lang abgelehnt'); end;
  begin perform public.imp_clue(g, '   '); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Hinweis%', 'leer abgelehnt'); end;
  q := public.imp_clue(g, '  Schmeckt   warm ');
  perform test.ok(q.turn = 1 and q.clues -> 0 ->> 't' = 'Schmeckt warm' and q.clues -> 0 ->> 'u' = p[1]::text, 'Hinweis gespeichert, nächste Person dran');
  -- Zeit abgelaufen: Zug wird übersprungen
  perform test.as_user(p[3]);
  begin perform public.imp_tick(g); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%läuft noch%', 'Zeit läuft noch'); end;
  perform test.imp_age(g, 40);
  begin perform public.imp_clue(g, 'zu spät'); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%nicht dran%', 'andere Person kann nicht für p2 schreiben'); end;
  q := public.imp_tick(g);
  perform test.ok(q.turn = 2 and q.clues -> 1 ->> 't' is null, 'abgelaufener Zug übersprungen');
  q := public.imp_clue(g, 'rund');
  perform test.ok(q.status = 'vote' and q.turn is null and jsonb_array_length(q.clues) = 3, 'nach 1 Runde: Abstimmung');
end $$;

-- ---------- Abstimmung: Imposter erwischt, rät falsch ----------
do $$
declare g uuid := (select id from test.imp where k = 'g1'); s public.imp_secret := test.imp_secret(g); p uuid[]; q public.imp_games; u uuid; other uuid;
begin
  select players into p from public.imp_games where id = g;
  perform test.as_user('6e000000-0000-0000-0000-000000000004');
  begin perform public.imp_vote(g, p[1]); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%spielst hier nicht%', 'Zuschauer stimmt nicht ab'); end;
  foreach u in array p loop
    perform test.as_user(u);
    if u = s.imposter then
      begin perform public.imp_vote(g, u); raise exception 'kein Fehler';
      exception when others then perform test.ok(sqlerrm like '%selbst%', 'nicht für sich selbst'); end;
      other := (select x from unnest(p) x where x <> u limit 1);
      q := public.imp_vote(g, other);
    else
      q := public.imp_vote(g, s.imposter);
    end if;
    if q.status = 'vote' then
      perform test.ok(q.votes is null and q.imposter is null and u = any(q.voted), 'Stimme geheim, nur „hat abgestimmt“');
    end if;
  end loop;
  perform test.ok(q.status = 'guess' and q.imposter = s.imposter and q.vote_out = s.imposter and q.word is null, 'Imposter erwischt, darf raten');
  perform test.as_user((select x from unnest(p) x where x <> s.imposter limit 1));
  begin perform public.imp_guess(g, s.word); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Nur der Imposter%', 'nur der Imposter rät'); end;
  perform test.as_user(s.imposter);
  q := public.imp_guess(g, 'Rhabarberkompott');
  perform test.ok(q.status = 'done' and q.winner = 'crew' and q.reason = 'missed' and q.word = s.word and q.votes is not null, 'falsch geraten: Gruppe gewinnt, alles aufgedeckt');
end $$;

-- ---------- Nochmal mit denselben Leuten: Imposter rät richtig ----------
do $$
declare g uuid := (select id from test.imp where k = 'g1'); n uuid; n2 uuid; s public.imp_secret; p uuid[]; q public.imp_games; u uuid; i int;
begin
  perform test.as_user('6e000000-0000-0000-0000-000000000004');
  begin perform public.imp_again(g); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Nur Mitspieler%', 'Zuschauer startet keine neue Runde'); end;
  perform test.as_user('6e000000-0000-0000-0000-000000000002');
  n := public.imp_again(g);
  n2 := public.imp_again(g);
  perform test.ok(n = n2, 'Nochmal nur einmal');
  select * into q from public.imp_games where id = n;
  perform test.ok(q.status = 'clues' and q.again_of = g and q.rounds = 1 and q.cat_pick = 'Essen'
    and (select array_agg(x order by x) from unnest(q.players) x) = (select array_agg(x order by x) from unnest((select players from public.imp_games where id = g)) x), 'neue Runde, gleiche Leute');
  perform test.ok(exists (select 1 from public.messages where imp_id = n and user_id = '6e000000-0000-0000-0000-000000000002'), 'neue Karte im Chat');
  insert into test.imp values ('g2', n);
  s := test.imp_secret(n); p := q.players;
  perform test.ok(s.word <> (test.imp_secret(g)).word, 'anderes Wort als zuletzt');
  for i in 1 .. 3 loop perform test.as_user(p[i]); q := public.imp_clue(n, 'Hinweis ' || i); end loop;
  foreach u in array p loop
    perform test.as_user(u);
    q := public.imp_vote(n, case when u = s.imposter then (select x from unnest(p) x where x <> u limit 1) else s.imposter end);
  end loop;
  perform test.as_user(s.imposter);
  q := public.imp_guess(n, 'die ' || lower(s.word));
  perform test.ok(q.status = 'done' and q.winner = 'imposter' and q.reason = 'guessed', 'richtig geraten: Imposter gewinnt');
end $$;

-- ---------- Gleichstand und Zeitablauf ----------
do $$
declare g uuid := (select id from test.imp where k = 'g2'); n uuid; s public.imp_secret; p uuid[]; q public.imp_games; i int;
begin
  perform test.as_user('6e000000-0000-0000-0000-000000000003');
  n := public.imp_again(g);
  insert into test.imp values ('g3', n);
  select * into q from public.imp_games where id = n; s := test.imp_secret(n); p := q.players;
  for i in 1 .. 3 loop perform test.imp_age(n, 40); perform test.as_user(p[1]); q := public.imp_tick(n); end loop;
  perform test.ok(q.status = 'vote' and (select count(*) from jsonb_array_elements(q.clues) e where e ->> 't' is null) = 3, 'alle Züge abgelaufen: Abstimmung');
  -- nur eine Stimme, dann Zeit um: eindeutig, aber falsche Person?
  perform test.as_user(s.imposter);
  q := public.imp_vote(n, (select x from unnest(p) x where x <> s.imposter limit 1));
  perform test.imp_age(n, 70);
  q := public.imp_tick(n);
  perform test.ok(q.status = 'done' and q.winner = 'imposter' and q.reason = 'wrong', 'falsche Person rausgewählt: Imposter gewinnt');
end $$;

-- ---------- Melden ----------
select test.as_user('6e000000-0000-0000-0000-000000000004');
do $$
declare g uuid := (select id from test.imp where k = 'g1'); c jsonb; author uuid; me uuid;
begin
  select clues -> 0 into c from public.imp_games where id = g;
  author := (c ->> 'u')::uuid;
  me := case when author = '6e000000-0000-0000-0000-000000000004' then '6e000000-0000-0000-0000-000000000002'::uuid else '6e000000-0000-0000-0000-000000000004'::uuid end;
  perform test.as_user(me);
  perform test.ok(public.imp_report(g, 0, 'Beleidigung') = 'ok', 'Hinweis gemeldet');
  perform test.ok(public.imp_report(g, 0, 'Beleidigung') = 'schon', 'doppelt: schon gemeldet');
  begin perform public.imp_report(g, 1, null); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%nicht gefunden%', 'übersprungener Zug ist nicht meldbar'); end;
  perform test.as_user(author);
  begin perform public.imp_report(g, 0, null); raise exception 'kein Fehler';
  exception when others then perform test.ok(sqlerrm like '%Eigene%', 'eigenen Hinweis nicht melden'); end;
end $$;
reset role;
select test.ok((select snapshot like '%Imposter-Hinweis: „Schmeckt warm“%' and kind = 'user' from public.reports
  where snapshot like '%Imposter-Hinweis%' limit 1), 'Meldung mit Hinweistext im Admin-Bereich');

-- ---------- Bestenliste und Rangliste ----------
set role authenticated;
select test.as_user('6e000000-0000-0000-0000-000000000001');
select test.ok((select sum(played) = 9 and sum(wins) = 4 and sum(points) = 12 and bool_and(kind = 'imposter')
  from public.imp_leaderboard('6e100000-0000-0000-0000-000000000001')), 'Bestenliste: 3 Spiele, 2+1+1 Siege');
reset role;
delete from public.rank_cache;
set role authenticated;
select test.as_user('6e000000-0000-0000-0000-000000000001');
do $$
declare j jsonb := public.rank_board(); ks text[]; imp numeric; tot numeric; u uuid;
begin
  select array_agg(c ->> 'k' order by i) into ks from jsonb_array_elements(j -> 'cats') with ordinality x(c, i);
  perform test.ok(array_position(ks, 'g_imp') = array_position(ks, 'g_chess') + 1, 'Rangliste: Imposter nach Schach (' || array_to_string(ks, ',') || ')');
  foreach u in array array['6e000000-0000-0000-0000-000000000001', '6e000000-0000-0000-0000-000000000002', '6e000000-0000-0000-0000-000000000003']::uuid[] loop
    select (r ->> 3)::numeric into imp from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'g_imp')) r where r ->> 0 = u::text;
    select (r ->> 3)::numeric into tot from jsonb_array_elements((select c -> 'rows' from jsonb_array_elements(j -> 'cats') c where c ->> 'k' = 'games')) r where r ->> 0 = u::text;
    perform test.ok(imp is not null and tot >= imp, 'Imposter-Punkte in „Alle Spiele“ enthalten');
  end loop;
end $$;
select test.ok(public.rank_board()::text like '%"g_imp"%', 'Rangliste aus dem Merker enthält Imposter');

-- ---------- Beenden ----------
select test.as_user('6e000000-0000-0000-0000-000000000002');
insert into test.imp values ('g4', public.imp_create('6e100000-0000-0000-0000-000000000001'));
select test.as_user('6e000000-0000-0000-0000-000000000001');
select public.imp_join((select id from test.imp where k = 'g4'));
select test.fails($q$select public.imp_cancel((select id from test.imp where k = 'g4'))$q$, 'Nur wer das Spiel gestartet hat', 'nur Starter beendet');
select test.as_user('6e000000-0000-0000-0000-000000000002');
select test.ok((select status = 'cancelled' from public.imp_cancel((select id from test.imp where k = 'g4'))), 'Starter beendet');
reset role;

-- ---------- Konto gelöscht: Hinweise weg ----------
do $$
declare g uuid := (select id from test.imp where k = 'g1'); author uuid;
begin
  select (clues -> 0 ->> 'u')::uuid into author from public.imp_games where id = g;
  delete from auth.users where id = author;
  perform test.ok((select clues -> 0 ->> 't' is null from public.imp_games where id = g), 'Hinweise gelöschter Konten entfernt');
end $$;
