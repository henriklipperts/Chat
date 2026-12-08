-- ============================================================
-- Chat · Migration 33
-- Imposter besser: Abstimmen nach jeder Runde (mit „Überspringen“), viel mehr Wörter, eigene Wörter pro Gruppe.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-28.sql (Imposter).
--
-- Abstimmen nach jeder Runde:
--   * Nach jeder Hinweisrunde wird abgestimmt (60 Sekunden). Man stimmt für eine Person oder für „Überspringen“.
--   * Hat eine Person mehr Stimmen als jede andere Person und mehr als „Überspringen“, fliegt sie raus und es wird
--     aufgedeckt wie bisher (erwischter Imposter darf das Wort raten).
--   * Sonst (Überspringen vorn, Gleichstand) geht es mit der nächsten Runde weiter. Wer nicht abstimmt, überspringt.
--   * „rounds“ ist jetzt die höchste Rundenzahl (1 bis 5). In der letzten Runde gibt es kein Überspringen, bei
--     Gleichstand entkommt der Imposter (wie bisher).
--   * Wer wie gestimmt hat, steht nach jeder Abstimmung in imp_games.polls: [{"r": Runde, "v": {Wähler: Ziel oder null}}].
--
-- Eigene Wörter (imp_custom): Mitglieder einer Gruppe tragen Wörter ein, in eine neue Kategorie oder eine bestehende.
--   Die Wörter sieht nur, wer sie eingetragen hat. Wer ein Wort eingetragen hat, wird bei diesem Wort nie Imposter.
--   Gruppen-Admins können eine eigene Kategorie leeren. Beleidigungen werden abgelehnt.
--   Grenzen: 2 bis 30 Zeichen pro Wort, 400 Wörter und 15 neue Kategorien pro Gruppe, 150 Wörter pro Person und Tag.
-- ============================================================

-- ---------- Abstimmen nach jeder Runde ----------
alter table public.imp_games add column if not exists polls jsonb not null default '[]'::jsonb;
alter table public.imp_games drop constraint if exists imp_games_rounds_check;
alter table public.imp_games add constraint imp_games_rounds_check check (rounds between 1 and 5);
alter table public.imp_votes alter column target drop not null;   -- null = Überspringen

-- Nächster Zug. Am Ende jeder Runde wird abgestimmt.
create or replace function public.imp_next(g public.imp_games)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare t int := g.turn + 1;
begin
  if t >= array_length(g.players, 1) then
    delete from public.imp_votes where game_id = g.id;
    update public.imp_games set status = 'vote', turn = null, voted = '{}', turn_started = now(), updated_at = now()
     where id = g.id returning * into g;
  else
    update public.imp_games set turn = t, turn_started = now(), updated_at = now()
     where id = g.id returning * into g;
  end if;
  return g;
end $$;
revoke all on function public.imp_next(public.imp_games) from public, anon, authenticated;

-- Abstimmung auszählen.
-- Eine Person fliegt raus, wenn sie mehr Stimmen hat als jede andere Person und als „Überspringen“.
-- Sonst: weitere Runde (wer nicht abgestimmt hat, zählt als Überspringen); in der letzten Runde entkommt der Imposter.
create or replace function public.imp_resolve(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare s public.imp_secret; g public.imp_games; top uuid; n int := 0; ties int := 0; skips int; v jsonb; last boolean;
begin
  select * into g from public.imp_games where id = p_game;
  select * into s from public.imp_secret where game_id = p_game;
  last := g.round >= g.rounds;
  select target, count(*) into top, n from public.imp_votes where game_id = p_game and target is not null
   group by target order by 2 desc, 1 limit 1;
  n := coalesce(n, 0);
  select count(*) into ties from (select target from public.imp_votes where game_id = p_game and target is not null
                                   group by target having count(*) = n) x;
  select count(*) into skips from public.imp_votes where game_id = p_game and target is null;
  if not last then
    skips := skips + array_length(g.players, 1) - (select count(*) from public.imp_votes where game_id = p_game)::int;
  end if;
  if top is not null and ties = 1 and n > skips then
    update public.imp_games set vote_out = top where id = p_game;
    if top <> s.imposter then return public.imp_finish(p_game, 'imposter', 'wrong', null); end if;
    select coalesce(jsonb_object_agg(voter, target), '{}'::jsonb) into v from public.imp_votes where game_id = p_game;
    update public.imp_games set status = 'guess', imposter = s.imposter, votes = v, turn_started = now(), updated_at = now()
     where id = p_game returning * into g;
    return g;
  end if;
  if last then return public.imp_finish(p_game, 'imposter', 'tie', null); end if;
  -- weiter mit der nächsten Runde; die Stimmen dieser Runde werden offen gezeigt
  select coalesce(jsonb_object_agg(voter, target), '{}'::jsonb) into v from public.imp_votes where game_id = p_game;
  delete from public.imp_votes where game_id = p_game;
  update public.imp_games
     set status = 'clues', round = round + 1, turn = 0, voted = '{}', turn_started = now(), updated_at = now(),
         polls = polls || jsonb_build_array(jsonb_build_object('r', g.round, 'v', v))
   where id = p_game returning * into g;
  return g;
end $$;
revoke all on function public.imp_resolve(uuid) from public, anon, authenticated;

-- Abstimmen: p_target = null heißt Überspringen (nicht in der letzten Runde). Umentscheiden geht, bis alle abgestimmt haben.
create or replace function public.imp_vote(p_game uuid, p_target uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game);
begin
  if g.status <> 'vote' then raise exception 'Gerade wird nicht abgestimmt'; end if;
  if not (me = any(g.players)) then raise exception 'Du spielst hier nicht mit'; end if;
  if p_target is null then
    if g.round >= g.rounds then raise exception 'In der letzten Runde kann man nicht überspringen'; end if;
  else
    if not (p_target = any(g.players)) then raise exception 'Diese Person spielt nicht mit'; end if;
    if p_target = me then raise exception 'Du kannst nicht für dich selbst stimmen'; end if;
  end if;
  insert into public.imp_votes (game_id, voter, target) values (p_game, me, p_target)
  on conflict (game_id, voter) do update set target = excluded.target;
  update public.imp_games set voted = (select array_agg(voter) from public.imp_votes where game_id = p_game), updated_at = now()
   where id = p_game returning * into g;
  if (select count(*) from public.imp_votes where game_id = p_game) >= array_length(g.players, 1) then
    return public.imp_resolve(p_game);
  end if;
  return g;
end $$;
revoke all on function public.imp_vote(uuid, uuid) from public, anon;
grant execute on function public.imp_vote(uuid, uuid) to authenticated;

-- ---------- Namen aus mehreren Wörtern („Lionel Messi“) ----------
-- Hinweis verrät das Wort auch, wenn nur der Nachname (ab 4 Buchstaben) drinsteht
create or replace function public.imp_has_word(t text, w text)
returns boolean language plpgsql immutable set search_path = public as $$
declare nw text := public.imp_norm(w); nt text := ' ' || public.imp_norm(t) || ' '; lw text;
begin
  if length(nw) >= 4 and position(replace(nw, ' ', '') in replace(nt, ' ', '')) > 0 then return true; end if;
  if length(nw) < 4 and position(' ' || nw || ' ' in nt) > 0 then return true; end if;
  if position(' ' in nw) > 0 then
    lw := regexp_replace(nw, '^.* ', '');
    if length(lw) >= 4 and position(' ' || lw || ' ' in nt) > 0 then return true; end if;
  end if;
  return false;
end $$;
revoke all on function public.imp_has_word(text, text) from public, anon, authenticated;

-- Raten: der Nachname reicht auch („Messi“ für „Lionel Messi“)
create or replace function public.imp_guess_ok(g text, w text)
returns boolean language plpgsql immutable set search_path = public as $$
declare a text := public.imp_norm(g); b text := public.imp_norm(w); lw text;
begin
  a := replace(regexp_replace(a, '^(der|die|das|ein|eine|einen|the) ', ''), ' ', '');
  if position(' ' in b) > 0 then lw := regexp_replace(b, '^.* ', ''); end if;
  b := replace(b, ' ', '');
  if length(a) < 2 then return false; end if;
  if lw is not null and length(lw) >= 4 and a = lw then return true; end if;
  return a = b or a ~ ('^' || b || '(e|n|en|s|es|er)$') or b ~ ('^' || a || '(e|n|en|s|es|er)$');
end $$;
revoke all on function public.imp_guess_ok(text, text) from public, anon, authenticated;

-- ---------- Mehr Wörter ----------
insert into public.imp_words (category, word)
select c, trim(x) from (values
  ('Promis', 'Taylor Swift,Cristiano Ronaldo,Lionel Messi,Elon Musk,MrBeast,Billie Eilish,Ed Sheeran,Albert Einstein,Angela Merkel,Harry Styles,Michael Jackson,Beyoncé,Rihanna,Kylian Mbappé,Jamal Musiala,Toni Kroos,Manuel Neuer,Thomas Müller,Erling Haaland,Neymar,Helene Fischer,Heidi Klum,Dieter Bohlen,Stefan Raab,Mark Forster,Apache 207,Montanablack,Papaplatte,Dwayne Johnson,Tom Holland,Zendaya,Selena Gomez,Justin Bieber,Ariana Grande,Eminem,Snoop Dogg,Lady Gaga,Bill Gates,Steve Jobs,Mark Zuckerberg,Barack Obama,Leonardo DiCaprio,Will Smith,Emma Watson,Daniel Radcliffe,Usain Bolt,Michael Schumacher,Lewis Hamilton,Roger Federer,Dirk Nowitzki,LeBron James,Kim Kardashian,Mozart,Beethoven,Leonardo da Vinci,Shakespeare,Goethe,Napoleon,Kleopatra,Julius Caesar'),
  ('Memes & Internet', 'Rickroll,Emoji,Hashtag,Selfie,TikTok,Influencer,Livestream,Clickbait,Meme,GIF,Sticker,Filter,Follower,Story,Like,Kommentar,Cringe,Ehrenmann,Sus,NPC,Skibidi Toilet,Rizz,Aura,Sigma,Brainrot,Nyan Cat,Doge,Stonks,Troll,Spam,WLAN,Akku leer,Ladekabel,Powerbank,Screenshot,Sprachnachricht,Gruppenchat,Lesebestätigung,Algorithmus,Unboxing,Tutorial,Podcast,Challenge,Fake News,Passwort,Funkloch,Dark Mode,Autokorrektur'),
  ('Filme & Serien', 'Harry Potter,Star Wars,König der Löwen,Die Eiskönigin,Shrek,Minions,Spider-Man,Batman,Avengers,Titanic,Findet Nemo,Toy Story,Stranger Things,Wednesday,Die Simpsons,SpongeBob,Peppa Wutz,Paw Patrol,Herr der Ringe,Fluch der Karibik,Jurassic Park,Cars,Ice Age,Madagascar,Kung Fu Panda,Encanto,Vaiana,Barbie,Sendung mit der Maus,Die drei Fragezeichen,Bibi und Tina,Ninjago,Matrix,Zurück in die Zukunft,Ghostbusters,James Bond,Indiana Jones,Alles steht Kopf,One Piece,Naruto,Dragon Ball,Ich einfach unverbesserlich,Die Schlümpfe,Biene Maja,Pumuckl,Benjamin Blümchen,Wickie,Sherlock Holmes'),
  ('Länder & Städte', 'Deutschland,Frankreich,Italien,Spanien,England,USA,Kanada,Mexiko,Brasilien,Japan,China,Indien,Australien,Ägypten,Türkei,Griechenland,Schweden,Norwegen,Island,Schweiz,Österreich,Niederlande,Polen,Kenia,Südafrika,Thailand,Berlin,Hamburg,München,Köln,Paris,London,New York,Rom,Venedig,Tokio,Dubai,Las Vegas,Hollywood,Mallorca,Sylt,Alpen,Nordsee,Amazonas,Sahara,Nordpol,Mount Everest,Eiffelturm,Brandenburger Tor,Pyramiden,Freiheitsstatue,Chinesische Mauer'),
  ('Marken', 'Nike,Adidas,Puma,Apple,Samsung,Google,Amazon,Netflix,YouTube,Instagram,WhatsApp,Snapchat,McDonalds,Burger King,KFC,Coca-Cola,Haribo,Nutella,Milka,Lego,Playmobil,Ikea,Lidl,Aldi,Rewe,Rossmann,H&M,Zara,Primark,Starbucks,Red Bull,Mercedes,BMW,Porsche,Volkswagen,Tesla,Ferrari,PlayStation,Xbox,Nintendo,Spotify,Disney,Deutsche Bahn,Kinder Überraschung,Capri-Sun,Pringles,Duplo,Tempo'),
  ('Musik', 'Gitarre,Klavier,Schlagzeug,Geige,Trompete,Blockflöte,Saxophon,Mikrofon,Kopfhörer,Konzert,Festival,Band,Chor,Rap,Rockmusik,Popmusik,Techno,Schlager,Oper,DJ,Lautsprecher,Playlist,Karaoke,Radio,Noten,Dirigent,Mundharmonika,Harfe,Triangel,Ukulele,Beatbox,Musikvideo,Charts,Album,Bühne,Tanzfläche,Plattenspieler,Kassette,Nationalhymne,Xylophon'),
  ('Fahrzeuge', 'Auto,Fahrrad,Bus,Zug,Flugzeug,Hubschrauber,Schiff,U-Boot,Motorrad,Tretroller,E-Scooter,Traktor,Bagger,Feuerwehrauto,Krankenwagen,Polizeiauto,Taxi,Straßenbahn,U-Bahn,Rakete,Heißluftballon,Segelboot,Kanu,Wohnmobil,Lkw,Monstertruck,Rennwagen,Kutsche,Seilbahn,Achterbahn,Jetski,Müllauto,Kreuzfahrtschiff,Gondel,Schulbus,Tandem,Raumschiff,Zeppelin'),
  ('Kleidung', 'Jeans,Hoodie,T-Shirt,Jacke,Mütze,Schal,Handschuhe,Socken,Turnschuhe,Gummistiefel,Badehose,Schlafanzug,Kleid,Rock,Anzug,Krawatte,Cap,Sonnenbrille,Gürtel,Rucksack,Hausschuhe,Pullover,Regenjacke,Jogginghose,Armbanduhr,Halskette,Ohrringe,Brille,Strumpfhose,Flip-Flops,Bademantel,Weste,Fliege,Kopftuch,Stirnband,Fußballtrikot'),
  ('Hobbys', 'Lesen,Malen,Basteln,Angeln,Kochen,Backen,Fotografieren,Gärtnern,Stricken,Tanzen,Singen,Reiten,Wandern,Camping,Puzzeln,Sammeln,Schach,Zaubern,Jonglieren,Modellbau,Origami,Programmieren,Klettern,Skaten,Zeichnen,Theater,Pfadfinder,Geocaching,Kartenspiele,Brettspiele,Videos drehen,Bouldern,Inlineskaten,Töpfern,Nähen,Zocken'),
  ('Süßigkeiten', 'Gummibärchen,Lolli,Zuckerwatte,Kaugummi,Lakritz,Marshmallow,Schokoriegel,Bonbon,Brausepulver,Waffel,Donut,Muffin,Keks,Cupcake,Macaron,Praline,Eis am Stiel,Slush-Eis,Churros,Crêpes,Pudding,Tiramisu,Gebrannte Mandeln,Lebkuchen,Spekulatius,Zimtschnecke,Berliner,Brownie,Milchshake,Kaiserschmarrn,Apfelstrudel,Schokofrüchte,Waffeleis,Popcorn,Schaumkuss'),
  ('Natur & Wetter', 'Regenbogen,Gewitter,Blitz,Donner,Schnee,Hagel,Nebel,Sonnenuntergang,Vulkan,Wasserfall,Höhle,Gletscher,Tornado,Erdbeben,Mond,Sterne,Komet,Wolke,Pfütze,Fluss,See,Meer,Welle,Sandburg,Blume,Baum,Pilz,Kaktus,Palme,Herbstlaub,Eiszapfen,Polarlicht,Sonnenfinsternis,Regen,Sturm,Hitze,Tau,Lawine,Moor,Korallenriff'),
  ('Fantasy & Märchen', 'Drache,Einhorn,Hexe,Vampir,Werwolf,Zombie,Meerjungfrau,Fee,Elfe,Zwerg,Riese,Ritter,Prinzessin,Schloss,Zauberstab,Schatzkarte,Pirat,Ninja,Roboter,Alien,Superheld,Superkraft,Zeitmaschine,Schneewittchen,Rotkäppchen,Aschenputtel,Hänsel und Gretel,Rapunzel,Dornröschen,Froschkönig,Pinocchio,Peter Pan,Aladdin,Wunderlampe,Fliegender Teppich,Kristallkugel,Zaubertrank,Gespenst,Mumie,Kobold,Unsichtbarkeit,Portal'),
  -- mehr Wörter in den alten Kategorien
  ('Essen', 'Pfannkuchen,Fischstäbchen,Hotdog,Wrap,Taco,Burrito,Ramen,Frühlingsrolle,Rührei,Spiegelei,Bratwurst,Schnitzel,Knödel,Kartoffelsalat,Pesto,Avocado,Mango,Kiwi,Kokosnuss,Brokkoli,Paprika,Zwiebel,Knoblauch,Ketchup,Mayo'),
  ('Tiere', 'Oktopus,Qualle,Seepferdchen,Faultier,Panda,Koala,Waschbär,Maulwurf,Fledermaus,Hirsch,Wolf,Bär,Nashorn,Nilpferd,Gorilla,Erdmännchen,Alpaka,Lama,Strauß,Pfau,Marienkäfer,Schmetterling,Ameise,Schnecke,Chamäleon'),
  ('Orte', 'Kletterhalle,Jugendherberge,Kiosk,Arztpraxis,Polizeiwache,Leuchtturm,Burg,Hafen,Parkhaus,Waschanlage,Baumarkt,Tierheim,Planetarium,Aquarium,Kartbahn,Trampolinpark,Escape Room,Weihnachtsmarkt,Kirmes,Wasserpark'),
  ('Schule', 'Schülerzeitung,Schulhof,Klassensprecher,Vertretungsstunde,Hitzefrei,Nachsitzen,Spickzettel,Projektwoche,Bundesjugendspiele,Schulfest,Klassenchat,Tafeldienst,Turnbeutel,Federmappe,Textmarker,Geodreieck,Arbeitsblatt,Diktat,Physik,Biologie'),
  ('Gaming', 'Among Us,Roblox,Zelda,Sonic,Pac-Man,Battle Pass,Speedrun,Cheat,Bossfight,Easter Egg,Ladebildschirm,Game Over,Splitscreen,Mod,Clan,Turnier,Twitch,Discord,Emote,Victory Royale')
) as v(c, w), unnest(string_to_array(w, ',')) as x
on conflict do nothing;

-- ---------- Eigene Wörter pro Gruppe ----------
create table if not exists public.imp_custom (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references public.rooms(id) on delete cascade,
  category   text not null check (char_length(category) between 2 and 24),
  word       text not null check (char_length(word) between 2 and 30),
  created_by uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists imp_custom_uniq on public.imp_custom(room_id, lower(category), public.imp_norm(word));
create index if not exists imp_custom_by on public.imp_custom(created_by, created_at);
alter table public.imp_custom enable row level security;   -- keine Policies: nur über die Funktionen unten
revoke all on public.imp_custom from public, anon, authenticated;

-- Kategorien für eine Gruppe: allgemeine plus eigene. custom = davon eigene Wörter, mine = davon von mir.
-- Spielbar ab 3 Wörtern.
create or replace function public.imp_cats(p_room uuid default null)
returns table (category text, words int, custom int, mine int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  return query
    select x.c, count(*)::int, count(*) filter (where x.own)::int, count(*) filter (where x.src = auth.uid())::int
      from (select w.category c, false own, null::uuid src from public.imp_words w
            union all
            select k.category, true, k.created_by from public.imp_custom k where p_room is not null and k.room_id = p_room) x
     group by x.c
     order by lower(x.c);
end $$;
revoke all on function public.imp_cats(uuid) from public, anon;
grant execute on function public.imp_cats(uuid) to authenticated;

-- Gleich geschriebene Kategorie finden (groß/klein egal), sonst den Namen so lassen
create or replace function public.imp_cat_name(p_room uuid, p_cat text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select category from public.imp_words where lower(category) = lower(p_cat) limit 1),
    (select category from public.imp_custom where room_id = p_room and lower(category) = lower(p_cat) order by id limit 1),
    p_cat);
$$;
revoke all on function public.imp_cat_name(uuid, text) from public, anon, authenticated;

-- Wörter eintragen: p_words getrennt durch Komma oder neue Zeile. Antwort: {"added": n, "skipped": [...], "category": Name}
create or replace function public.imp_word_add(p_room uuid, p_cat text, p_words text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); cat text := trim(regexp_replace(coalesce(p_cat, ''), '\s+', ' ', 'g'));
        w text; added int := 0; skipped jsonb := '[]'::jsonb; total int; today int; ncat int; rk text;
begin
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk is distinct from 'group' then raise exception 'Eigene Wörter gibt es nur in Gruppen'; end if;
  if char_length(cat) < 2 or char_length(cat) > 24 then raise exception 'Kategorie: 2 bis 24 Zeichen'; end if;
  if public.imp_bad(cat) then raise exception 'Bitte ohne Beleidigungen.'; end if;
  cat := public.imp_cat_name(p_room, cat);
  if not exists (select 1 from public.imp_words where category = cat)
     and not exists (select 1 from public.imp_custom where room_id = p_room and category = cat) then
    select count(distinct category) into ncat from public.imp_custom k
     where k.room_id = p_room and not exists (select 1 from public.imp_words x where x.category = k.category);
    if ncat >= 15 then raise exception 'Diese Gruppe hat schon 15 eigene Kategorien'; end if;
  end if;
  select count(*) into total from public.imp_custom where room_id = p_room;
  select count(*) into today from public.imp_custom where created_by = me and created_at > now() - interval '1 day';
  foreach w in array regexp_split_to_array(coalesce(p_words, ''), '[,;\n]+') loop
    w := trim(regexp_replace(w, '\s+', ' ', 'g'));
    if w = '' then continue; end if;
    if char_length(w) < 2 or char_length(w) > 30 or length(public.imp_norm(w)) < 2 then
      skipped := skipped || jsonb_build_object('w', left(w, 30), 'why', 'länge'); continue;
    end if;
    if public.imp_bad(w) then skipped := skipped || jsonb_build_object('w', left(w, 30), 'why', 'beleidigung'); continue; end if;
    if exists (select 1 from public.imp_words where category = cat and public.imp_norm(word) = public.imp_norm(w))
       or exists (select 1 from public.imp_custom where room_id = p_room and lower(category) = lower(cat) and public.imp_norm(word) = public.imp_norm(w)) then
      skipped := skipped || jsonb_build_object('w', w, 'why', 'schon'); continue;
    end if;
    if total >= 400 then raise exception 'Diese Gruppe hat schon 400 eigene Wörter. Löscht erst ein paar.'; end if;
    if today >= 150 then raise exception 'Heute schon 150 Wörter eingetragen. Morgen geht es weiter.'; end if;
    insert into public.imp_custom (room_id, category, word, created_by) values (p_room, cat, w, me);
    added := added + 1; total := total + 1; today := today + 1;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped, 'category', cat);
end $$;
revoke all on function public.imp_word_add(uuid, text, text) from public, anon;
grant execute on function public.imp_word_add(uuid, text, text) to authenticated;

-- Eigene Wörter einer Gruppe: meine Wörter (mit Text), dazu alle eigenen Kategorien mit Anzahl, und ob ich Admin bin
create or replace function public.imp_word_list(p_room uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  return jsonb_build_object(
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'c', category, 'w', word) order by lower(category), lower(word))
                        from public.imp_custom where room_id = p_room and created_by = auth.uid()), '[]'::jsonb),
    'cats', coalesce((select jsonb_agg(jsonb_build_object('c', c, 'n', n, 'base', base) order by lower(c)) from (
                        select k.category c, count(*)::int n, exists (select 1 from public.imp_words x where x.category = k.category) base
                          from public.imp_custom k where k.room_id = p_room group by k.category) z), '[]'::jsonb),
    'total', (select count(*) from public.imp_custom where room_id = p_room),
    'admin', public.is_room_admin(p_room));
end $$;
revoke all on function public.imp_word_list(uuid) from public, anon;
grant execute on function public.imp_word_list(uuid) to authenticated;

-- Wort löschen: wer es eingetragen hat oder ein Admin der Gruppe
create or replace function public.imp_word_del(p_id bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare k public.imp_custom;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into k from public.imp_custom where id = p_id;
  if not found or not public.is_member(k.room_id) then raise exception 'Wort nicht gefunden'; end if;
  if k.created_by is distinct from auth.uid() and not public.is_room_admin(k.room_id) then raise exception 'Nur eigene Wörter löschen'; end if;
  delete from public.imp_custom where id = p_id;
  return true;
end $$;
revoke all on function public.imp_word_del(bigint) from public, anon;
grant execute on function public.imp_word_del(bigint) to authenticated;

-- Eigene Wörter einer Kategorie in der Gruppe löschen (nur Gruppen-Admins). Allgemeine Wörter bleiben.
create or replace function public.imp_cat_clear(p_room uuid, p_cat text)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins der Gruppe'; end if;
  delete from public.imp_custom where room_id = p_room and category = p_cat;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.imp_cat_clear(uuid, text) from public, anon;
grant execute on function public.imp_cat_clear(uuid, text) to authenticated;

-- Spiel beginnen: Wort (allgemeine plus eigene Wörter der Gruppe), Imposter und Reihenfolge auslosen.
-- Der Imposter fängt nie an und hat das Wort nie selbst eingetragen.
create or replace function public.imp_begin(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g public.imp_games; cat text; w text; wby uuid; imp uuid; ord uuid[]; pool uuid[]; k int;
begin
  select * into g from public.imp_games where id = p_game;
  cat := g.cat_pick;
  if cat is null or (select count(*) from public.imp_words where category = cat)
                    + (select count(*) from public.imp_custom where room_id = g.room_id and category = cat) < 3 then
    select c into cat from (select category c from public.imp_words
                            union all select category from public.imp_custom where room_id = g.room_id) z
     group by c having count(*) >= 3 order by random() limit 1;
  end if;
  -- möglichst ein Wort, das in dieser Gruppe zuletzt nicht dran war
  select x.word, x.src into w, wby from (
      select word, null::uuid src from public.imp_words where category = cat
      union all select word, created_by from public.imp_custom where room_id = g.room_id and category = cat) x
   where public.imp_norm(x.word) not in (select public.imp_norm(s.word) from public.imp_secret s join public.imp_games o on o.id = s.game_id
                                         where o.room_id = g.room_id and o.created_at > now() - interval '60 days')
   order by random() limit 1;
  if w is null then
    select x.word, x.src into w, wby from (
        select word, null::uuid src from public.imp_words where category = cat
        union all select word, created_by from public.imp_custom where room_id = g.room_id and category = cat) x
     order by random() limit 1;
  end if;
  if w is null then raise exception 'Keine Wörter vorhanden'; end if;
  select array_agg(u order by random()) into ord from unnest(g.players) u;
  pool := array_remove(ord, wby);
  if coalesce(array_length(pool, 1), 0) = 0 then pool := ord; end if;
  imp := pool[1 + floor(random() * array_length(pool, 1))::int];
  if ord[1] = imp then
    k := 1 + floor(random() * (array_length(ord, 1) - 1))::int;   -- mit einer anderen Person tauschen
    ord[1] := ord[k + 1]; ord[k + 1] := imp;
  end if;
  insert into public.imp_secret (game_id, word, imposter) values (p_game, w, imp)
  on conflict (game_id) do update set word = excluded.word, imposter = excluded.imposter;
  delete from public.imp_votes where game_id = p_game;
  update public.imp_games set status = 'clues', players = ord, category = cat, round = 1, turn = 0, turn_started = now(),
         clues = '[]'::jsonb, polls = '[]'::jsonb, voted = '{}', updated_at = now()
   where id = p_game;
end $$;
revoke all on function public.imp_begin(uuid) from public, anon, authenticated;

-- Neues Spiel: bis zu 5 Runden, eigene Kategorien der Gruppe erlaubt
create or replace function public.imp_create(p_room uuid, p_rounds int default 3, p_secs int default 60, p_cat text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); rk text; n int;
begin
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk is distinct from 'group' then raise exception 'Imposter geht nur in Gruppen mit mindestens 3 Leuten'; end if;
  if (select count(*) from public.room_members where room_id = p_room) < 3 then
    raise exception 'Imposter braucht mindestens 3 Leute in der Gruppe';
  end if;
  if p_rounds is null or p_rounds not between 1 and 5 then raise exception 'Runden: 1 bis 5'; end if;
  if p_secs is null or p_secs not between 20 and 180 then raise exception 'Zeit pro Hinweis: 20 bis 180 Sekunden'; end if;
  if p_cat is not null then
    if not exists (select 1 from public.imp_words where category = p_cat)
       and not exists (select 1 from public.imp_custom where room_id = p_room and category = p_cat) then
      raise exception 'Unbekannte Kategorie';
    end if;
    if (select count(*) from public.imp_words where category = p_cat)
       + (select count(*) from public.imp_custom where room_id = p_room and category = p_cat) < 3 then
      raise exception 'In dieser Kategorie sind noch zu wenige Wörter (mindestens 3)';
    end if;
  end if;
  select count(*) into n from public.imp_games where created_by = me and created_at > now() - interval '1 day';
  if n >= 30 then raise exception 'Heute schon 30 Imposter-Spiele gestartet. Morgen geht es weiter.'; end if;
  -- liegengebliebene Spiele (30 Minuten nichts passiert) beenden
  update public.imp_games set status = 'cancelled', turn = null, updated_at = now(), finished_at = now()
   where room_id = p_room and status in ('lobby', 'clues', 'vote', 'guess') and updated_at < now() - interval '30 minutes';
  if exists (select 1 from public.imp_games where room_id = p_room and status in ('lobby', 'clues', 'vote', 'guess')) then
    raise exception 'In dieser Gruppe läuft schon ein Imposter-Spiel';
  end if;
  return public.imp_insert(p_room, array[me], p_rounds, p_secs, p_cat, null);
end $$;
revoke all on function public.imp_create(uuid, int, int, text) from public, anon;
grant execute on function public.imp_create(uuid, int, int, text) to authenticated;
