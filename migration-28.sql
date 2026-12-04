-- ============================================================
-- Chat · Migration 28
-- Imposter (stummer Modus): ein Wortspiel für Gruppen mit 3 bis 10 Leuten, alles wird getippt.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-13.sql (Spiele), migration-18.sql (Melden) und migration-26.sql (Rangliste).
--
-- So läuft eine Runde:
--   * Jemand startet in einer Gruppe ein Spiel. Im Chat erscheint eine Karte, dort tippen die anderen „Mitmachen“.
--     Mit 3 bis 10 Leuten tippt die Person, die gestartet hat, auf „Los geht's“.
--   * Die Datenbank wählt ein Wort und heimlich eine Person als Imposter. Jede Person bekommt ihr Wort nur auf den
--     eigenen Bildschirm (imp_role). Der Imposter bekommt nur die Kategorie.
--   * Reihum tippt jede Person einen kurzen Hinweis (höchstens 80 Zeichen, Zeitlimit je Zug). 1 bis 3 Runden.
--   * Danach stimmen alle ab, wer der Imposter ist (60 Sekunden). Bei Gleichstand oder falscher Person gewinnt der Imposter.
--   * Wird der Imposter erwischt, darf er das Wort raten (45 Sekunden). Richtig geraten: Imposter gewinnt, sonst die Gruppe.
--   * „Nochmal“ startet ein neues Spiel mit denselben Leuten.
--
-- Geheimhaltung: Wort und Imposter stehen in imp_secret, die Stimmen in imp_votes. Beide Tabellen kann niemand lesen.
-- In imp_games (für Mitglieder der Gruppe lesbar, auch per Echtzeit) stehen Imposter, Wort und Stimmen erst, wenn sie
-- aufgedeckt werden. Alles läuft über Funktionen, direktes Schreiben ist nicht erlaubt.
-- Schutz: Hinweise mit Beleidigungen werden abgelehnt, Hinweise lassen sich melden (Admin-Bereich → Meldungen).
-- Rangliste: Sieg 3 Punkte, in der Bestenliste im Spiele-Tab und als Kategorie „Imposter“ in der Rangliste
-- (dafür wird rank_board() aus migration-26.sql hier um Imposter ergänzt).
-- ============================================================

-- ---------- Wörter ----------
create table if not exists public.imp_words (
  category text not null,
  word     text not null,
  primary key (category, word)
);
alter table public.imp_words enable row level security;   -- keine Policies: nur für Funktionen
revoke all on public.imp_words from public, anon, authenticated;

insert into public.imp_words (category, word)
select c, unnest(string_to_array(w, ',')) from (values
  ('Essen', 'Pizza,Nudeln,Döner,Burger,Pommes,Spaghetti,Schokolade,Apfel,Banane,Erdbeere,Brezel,Pfannkuchen,Suppe,Salat,Käse,Eis,Popcorn,Sushi,Toast,Müsli,Kuchen,Wassermelone,Gurke,Kartoffel,Currywurst,Lasagne,Croissant,Honig,Ananas,Tomate'),
  ('Tiere', 'Hund,Katze,Elefant,Giraffe,Pinguin,Delfin,Hai,Löwe,Tiger,Affe,Pferd,Kuh,Schwein,Hamster,Papagei,Schlange,Krokodil,Eichhörnchen,Igel,Fuchs,Eule,Biene,Spinne,Schildkröte,Känguru,Zebra,Wal,Frosch,Kamel,Flamingo'),
  ('Orte', 'Strand,Schwimmbad,Kino,Krankenhaus,Flughafen,Bahnhof,Supermarkt,Bibliothek,Zoo,Freizeitpark,Wald,Berg,Bäckerei,Museum,Stadion,Campingplatz,Spielplatz,Friseur,Zahnarzt,Kirche,Hotel,Restaurant,Insel,Wüste,Bauernhof,Feuerwache,Tankstelle,Eishalle,Turnhalle,Rathaus'),
  ('Schule', 'Tafel,Lehrer,Hausaufgaben,Pause,Klassenarbeit,Zeugnis,Füller,Radiergummi,Lineal,Taschenrechner,Mathe,Sportunterricht,Schulbus,Mensa,Klassenfahrt,Stundenplan,Schulranzen,Zirkel,Atlas,Vokabeln,Referat,Hausmeister,Pausenhof,Kreide,Sekretariat,Wandertag,Elternabend,Heft,Schere,Klebestift'),
  ('Gaming', 'Controller,Level,Endgegner,Konsole,Headset,Joystick,Speicherstand,Highscore,Avatar,Skin,Lootbox,Checkpoint,Multiplayer,Tastatur,Bildschirm,Achievement,Respawn,Lag,Noob,Quest,Inventar,Server,Minecraft,Fortnite,Tetris,Mario,Pokemon,Zocken,Streamer,Update'),
  ('Sport', 'Fußball,Basketball,Tennis,Schwimmen,Skifahren,Handball,Volleyball,Tischtennis,Reiten,Boxen,Turnen,Klettern,Golf,Eishockey,Skateboard,Surfen,Joggen,Radfahren,Badminton,Karate,Tanzen,Bowling,Trampolin,Rudern,Marathon'),
  ('Berufe', 'Arzt,Polizist,Pilot,Bäcker,Koch,Astronaut,Tierarzt,Mechaniker,Gärtner,Busfahrer,Schauspieler,Sänger,Youtuber,Architekt,Programmierer,Bauarbeiter,Kellner,Postbote,Richter,Detektiv,Zauberer,Fotograf,Bauer,Maler,Feuerwehrmann'),
  ('Zuhause', 'Sofa,Kühlschrank,Waschmaschine,Bett,Badewanne,Toaster,Staubsauger,Fernseher,Lampe,Teppich,Spiegel,Zahnbürste,Kissen,Mikrowelle,Dusche,Treppe,Fenster,Kleiderschrank,Wecker,Regenschirm,Föhn,Handtuch,Schlüssel,Kochtopf,Gabel'),
  ('Feste', 'Weihnachten,Ostern,Silvester,Geburtstag,Halloween,Sommerferien,Schneemann,Adventskalender,Feuerwerk,Karneval,Osterhase,Tannenbaum,Geschenk,Torte,Kerze,Laterne,Schlitten,Lagerfeuer,Grillen,Hochzeit,Party,Konfetti,Kürbis,Valentinstag,Nikolaus')
) as v(c, w)
on conflict do nothing;

-- Kategorien für die App (nur Namen und Anzahl, keine Wörter)
create or replace function public.imp_categories()
returns table (category text, words int)
language sql stable security definer set search_path = public as $$
  select category, count(*)::int from public.imp_words group by category order by category;
$$;
revoke all on function public.imp_categories() from public, anon;
grant execute on function public.imp_categories() to authenticated;

-- ---------- Spiele ----------
-- status: lobby (Mitspieler sammeln) → clues (Hinweise) → vote (Abstimmung) → guess (erwischter Imposter rät) → done
-- players: in der Lobby in Beitritts-Reihenfolge, ab dem Start in Zug-Reihenfolge
-- clues: [{"u": Person, "r": Runde, "t": Text oder null (Zeit abgelaufen)}]
-- turn_started: Beginn des aktuellen Zugs bzw. der Abstimmung bzw. des Ratens (für die Zeitlimits)
create table if not exists public.imp_games (
  id           uuid primary key default gen_random_uuid(),
  room_id      uuid not null references public.rooms(id) on delete cascade,
  created_by   uuid references public.profiles(id) on delete set null,
  status       text not null default 'lobby' check (status in ('lobby', 'clues', 'vote', 'guess', 'done', 'cancelled')),
  players      uuid[] not null default '{}',
  rounds       smallint not null default 2 check (rounds between 1 and 3),
  secs         smallint not null default 60 check (secs between 20 and 180),
  cat_pick     text,                       -- gewählte Kategorie, null = Zufall
  category     text,                       -- Kategorie dieser Runde (alle sehen sie)
  round        smallint not null default 0,
  turn         smallint,
  turn_started timestamptz,
  clues        jsonb not null default '[]'::jsonb,
  voted        uuid[] not null default '{}',   -- wer schon abgestimmt hat (nicht, für wen)
  imposter     uuid,                       -- erst beim Aufdecken gesetzt
  vote_out     uuid,                       -- wer rausgewählt wurde
  votes        jsonb,                      -- {Wähler: Ziel}, erst beim Aufdecken
  word         text,                       -- erst am Ende
  guess        text,
  winner       text check (winner in ('crew', 'imposter')),
  reason       text,                       -- tie, wrong, guessed, missed, timeout
  again_of     uuid references public.imp_games(id) on delete set null,
  message_id   bigint,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index if not exists imp_games_room on public.imp_games(room_id, created_at desc);
create index if not exists imp_games_players on public.imp_games using gin (players);
create index if not exists imp_games_done on public.imp_games(finished_at) where status = 'done';
create unique index if not exists imp_games_again_once on public.imp_games(again_of) where again_of is not null;

alter table public.imp_games enable row level security;
drop policy if exists imp_games_select on public.imp_games;
create policy imp_games_select on public.imp_games for select to authenticated using (public.is_member(room_id));
revoke all on public.imp_games from public, anon, authenticated;
grant select on public.imp_games to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.imp_games; exception when others then null; end;
end $$;

-- Geheimnisse: niemand kann sie lesen, nur die Funktionen unten
create table if not exists public.imp_secret (
  game_id  uuid primary key references public.imp_games(id) on delete cascade,
  word     text not null,
  imposter uuid not null
);
alter table public.imp_secret enable row level security;
revoke all on public.imp_secret from public, anon, authenticated;

create table if not exists public.imp_votes (
  game_id uuid not null references public.imp_games(id) on delete cascade,
  voter   uuid not null,
  target  uuid not null,
  primary key (game_id, voter)
);
alter table public.imp_votes enable row level security;
revoke all on public.imp_votes from public, anon, authenticated;

-- ---------- Karte im Chat ----------
alter table public.messages add column if not exists imp_id uuid references public.imp_games(id) on delete set null;
create index if not exists messages_imp on public.messages(imp_id) where imp_id is not null;

create or replace function public.messages_imp_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.imp_id is not null and (
         coalesce(current_setting('app.imp_msg', true), '') <> new.imp_id::text
         or not exists (select 1 from public.imp_games g where g.id = new.imp_id and g.room_id = new.room_id
                          and g.message_id is null and g.created_by = new.user_id)) then
      raise exception 'Imposter nur über „Spiel starten“';
    end if;
  elsif old.imp_id is not null or new.imp_id is distinct from old.imp_id then
    new.imp_id := old.imp_id;     -- Karten kann man nicht bearbeiten
    new.body := old.body;
    new.edited_at := old.edited_at;
  end if;
  return new;
end $$;
revoke all on function public.messages_imp_before() from public, anon, authenticated;
drop trigger if exists messages_imp_before on public.messages;
create trigger messages_imp_before before insert or update on public.messages
  for each row execute function public.messages_imp_before();

-- ---------- Hilfen (nicht direkt aufrufbar) ----------
-- Text vergleichbar machen: klein, Umlaute ausgeschrieben, Ziffern-Tricks (f1ck) aufgelöst, nur Buchstaben und Leerzeichen
create or replace function public.imp_norm(t text)
returns text language sql immutable set search_path = public as $$
  select trim(regexp_replace(regexp_replace(
           translate(replace(replace(replace(replace(lower(coalesce(t, '')), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'ß', 'ss'),
                     'éèêëáàâíìîïóòôúùûçñ013457@$', 'eeeeaaaiiiiooouuucnoieastas'),
           '[^a-z]+', ' ', 'g'), '\s+', ' ', 'g'));
$$;
revoke all on function public.imp_norm(text) from public, anon, authenticated;

-- Beleidigungen erkennen (Wortanfänge, doppelte Buchstaben zusammengezogen: „fiiick“ = „fick“)
create or replace function public.imp_bad(t text)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  s0 text := ' ' || public.imp_norm(t) || ' ';
  s text := ' ' || regexp_replace(public.imp_norm(t), '([a-z])\1+', '\1', 'g') || ' ';
  q text := replace(s, ' ', '');
  w text;
begin
  -- am Wortanfang
  foreach w in array array['fick', 'fotz', 'hure', 'wichs', 'wix', 'arschl', 'arschgesicht', 'schlamp', 'nute ', 'nuten ', 'spast',
                           'misgeburt', 'schwuchtel', 'kanak', 'neger', 'niga', 'bitch', 'fuck', 'fck', 'cunt', 'bastard',
                           'behindert', 'porn', 'kys ', 'opfa ', 'drecksau', 'stfu']
  loop
    if position(' ' || w in s) > 0 then return true; end if;
  end loop;
  if position(' nigg' in s0) > 0 then return true; end if;
  -- auch mit Leerzeichen dazwischen („huren sohn“)
  foreach w in array array['hurensohn', 'arschloch', 'wichser', 'misgeburt', 'schwuchtel', 'fotze', 'bringdichum', 'killyourself']
  loop
    if position(w in q) > 0 then return true; end if;
  end loop;
  return false;
end $$;
revoke all on function public.imp_bad(text) from public, anon, authenticated;

-- Steht das geheime Wort im Hinweis?
create or replace function public.imp_has_word(t text, w text)
returns boolean language sql immutable set search_path = public as $$
  select case when length(public.imp_norm(w)) >= 4
              then position(replace(public.imp_norm(w), ' ', '') in replace(public.imp_norm(t), ' ', '')) > 0
              else position(' ' || public.imp_norm(w) || ' ' in ' ' || public.imp_norm(t) || ' ') > 0 end;
$$;
revoke all on function public.imp_has_word(text, text) from public, anon, authenticated;

-- Hat der Imposter richtig geraten? Groß/klein, Umlaute, Artikel und einfache Endungen (Plural) egal
create or replace function public.imp_guess_ok(g text, w text)
returns boolean language plpgsql immutable set search_path = public as $$
declare a text := public.imp_norm(g); b text := public.imp_norm(w);
begin
  a := replace(regexp_replace(a, '^(der|die|das|ein|eine|einen|the) ', ''), ' ', '');
  b := replace(b, ' ', '');
  if length(a) < 2 then return false; end if;
  return a = b or a ~ ('^' || b || '(e|n|en|s|es|er)$') or b ~ ('^' || a || '(e|n|en|s|es|er)$');
end $$;
revoke all on function public.imp_guess_ok(text, text) from public, anon, authenticated;

create or replace function public.imp_actor()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  return auth.uid();
end $$;
revoke all on function public.imp_actor() from public, anon, authenticated;

-- Spiel samt Karte anlegen
create or replace function public.imp_insert(p_room uuid, p_players uuid[], p_rounds int, p_secs int, p_cat text, p_again uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid := gen_random_uuid(); mid bigint;
begin
  insert into public.imp_games (id, room_id, created_by, players, rounds, secs, cat_pick, again_of)
  values (gid, p_room, auth.uid(), p_players, p_rounds, p_secs, p_cat, p_again);
  perform set_config('app.imp_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, imp_id) values (p_room, auth.uid(), '🕵️ Imposter', gid) returning id into mid;
  perform set_config('app.imp_msg', '', true);
  update public.imp_games set message_id = mid where id = gid;
  return gid;
end $$;
revoke all on function public.imp_insert(uuid, uuid[], int, int, text, uuid) from public, anon, authenticated;

-- Spiel beginnen: Wort, Imposter und Reihenfolge auslosen (der Imposter fängt nie an)
create or replace function public.imp_begin(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g public.imp_games; cat text; w text; imp uuid; ord uuid[]; k int;
begin
  select * into g from public.imp_games where id = p_game;
  cat := g.cat_pick;
  if cat is null or not exists (select 1 from public.imp_words where category = cat) then
    select category into cat from (select distinct category from public.imp_words) c order by random() limit 1;
  end if;
  -- möglichst ein Wort, das in dieser Gruppe zuletzt nicht dran war
  select x.word into w from public.imp_words x
   where x.category = cat
     and x.word not in (select s.word from public.imp_secret s join public.imp_games o on o.id = s.game_id
                         where o.room_id = g.room_id and o.created_at > now() - interval '60 days')
   order by random() limit 1;
  if w is null then select word into w from public.imp_words where category = cat order by random() limit 1; end if;
  if w is null then raise exception 'Keine Wörter vorhanden'; end if;
  select array_agg(u order by random()) into ord from unnest(g.players) u;
  imp := ord[1 + floor(random() * array_length(ord, 1))::int];
  if ord[1] = imp then
    k := 1 + floor(random() * (array_length(ord, 1) - 1))::int;   -- mit einer anderen Person tauschen
    ord[1] := ord[k + 1]; ord[k + 1] := imp;
  end if;
  insert into public.imp_secret (game_id, word, imposter) values (p_game, w, imp)
  on conflict (game_id) do update set word = excluded.word, imposter = excluded.imposter;
  delete from public.imp_votes where game_id = p_game;
  update public.imp_games set status = 'clues', players = ord, category = cat, round = 1, turn = 0, turn_started = now(),
         clues = '[]'::jsonb, voted = '{}', updated_at = now()
   where id = p_game;
end $$;
revoke all on function public.imp_begin(uuid) from public, anon, authenticated;

-- Nächster Zug (oder nächste Runde, oder Abstimmung)
create or replace function public.imp_next(g public.imp_games)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare t int := g.turn + 1; r int := g.round;
begin
  if t >= array_length(g.players, 1) then t := 0; r := r + 1; end if;
  if r > g.rounds then
    update public.imp_games set status = 'vote', turn = null, turn_started = now(), updated_at = now()
     where id = g.id returning * into g;
  else
    update public.imp_games set round = r, turn = t, turn_started = now(), updated_at = now()
     where id = g.id returning * into g;
  end if;
  return g;
end $$;
revoke all on function public.imp_next(public.imp_games) from public, anon, authenticated;

-- Spielende: alles aufdecken
create or replace function public.imp_finish(p_game uuid, p_winner text, p_reason text, p_guess text)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare s public.imp_secret; g public.imp_games; v jsonb;
begin
  select * into s from public.imp_secret where game_id = p_game;
  select coalesce(jsonb_object_agg(voter, target), '{}'::jsonb) into v from public.imp_votes where game_id = p_game;
  update public.imp_games set status = 'done', winner = p_winner, reason = p_reason, guess = coalesce(p_guess, guess),
         word = s.word, imposter = s.imposter, votes = v, turn = null, updated_at = now(), finished_at = now()
   where id = p_game returning * into g;
  return g;
end $$;
revoke all on function public.imp_finish(uuid, text, text, text) from public, anon, authenticated;

-- Abstimmung auszählen. Eindeutig die meisten Stimmen: diese Person ist raus. Sonst entkommt der Imposter.
create or replace function public.imp_resolve(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare s public.imp_secret; g public.imp_games; top uuid; n int; ties int; v jsonb;
begin
  select * into s from public.imp_secret where game_id = p_game;
  select target, count(*) into top, n from public.imp_votes where game_id = p_game group by target order by 2 desc, 1 limit 1;
  select count(*) into ties from (select target from public.imp_votes where game_id = p_game group by target having count(*) = n) x;
  if top is null or ties > 1 then return public.imp_finish(p_game, 'imposter', 'tie', null); end if;
  update public.imp_games set vote_out = top where id = p_game;
  if top <> s.imposter then return public.imp_finish(p_game, 'imposter', 'wrong', null); end if;
  select coalesce(jsonb_object_agg(voter, target), '{}'::jsonb) into v from public.imp_votes where game_id = p_game;
  update public.imp_games set status = 'guess', imposter = s.imposter, votes = v, turn_started = now(), updated_at = now()
   where id = p_game returning * into g;
  return g;
end $$;
revoke all on function public.imp_resolve(uuid) from public, anon, authenticated;

-- Spiel für eine Aktion holen und sperren
create or replace function public.imp_lock(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare g public.imp_games;
begin
  select * into g from public.imp_games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  return g;
end $$;
revoke all on function public.imp_lock(uuid) from public, anon, authenticated;

-- ---------- Aktionen ----------
-- Neues Spiel in einer Gruppe. p_cat = null: Kategorie per Zufall
create or replace function public.imp_create(p_room uuid, p_rounds int default 2, p_secs int default 60, p_cat text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); rk text; n int;
begin
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk is distinct from 'group' then raise exception 'Imposter geht nur in Gruppen mit mindestens 3 Leuten'; end if;
  if (select count(*) from public.room_members where room_id = p_room) < 3 then
    raise exception 'Imposter braucht mindestens 3 Leute in der Gruppe';
  end if;
  if p_rounds is null or p_rounds not between 1 and 3 then raise exception 'Runden: 1 bis 3'; end if;
  if p_secs is null or p_secs not between 20 and 180 then raise exception 'Zeit pro Hinweis: 20 bis 180 Sekunden'; end if;
  if p_cat is not null and not exists (select 1 from public.imp_words where category = p_cat) then raise exception 'Unbekannte Kategorie'; end if;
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

create or replace function public.imp_join(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game);
begin
  if g.status <> 'lobby' then raise exception 'Das Spiel hat schon angefangen'; end if;
  if me = any(g.players) then return g; end if;
  if array_length(g.players, 1) >= 10 then raise exception 'Das Spiel ist voll (höchstens 10)'; end if;
  update public.imp_games set players = players || me, updated_at = now() where id = p_game returning * into g;
  return g;
end $$;

create or replace function public.imp_leave(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.imp_games := public.imp_lock(p_game);
begin
  if g.status <> 'lobby' then raise exception 'Das Spiel hat schon angefangen'; end if;
  if g.created_by = me then
    update public.imp_games set status = 'cancelled', updated_at = now(), finished_at = now() where id = p_game returning * into g;
  else
    update public.imp_games set players = array_remove(players, me), updated_at = now() where id = p_game returning * into g;
  end if;
  return g;
end $$;

-- Los geht's (nur wer gestartet hat)
create or replace function public.imp_start(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game); ps uuid[];
begin
  if g.status <> 'lobby' then raise exception 'Das Spiel hat schon angefangen'; end if;
  if g.created_by is distinct from me then raise exception 'Nur wer das Spiel gestartet hat, kann loslegen'; end if;
  -- nur wer noch in der Gruppe und nicht gesperrt ist
  select array_agg(u order by i) into ps from unnest(g.players) with ordinality x(u, i)
   where exists (select 1 from public.room_members m where m.room_id = g.room_id and m.user_id = x.u) and not public.is_banned(x.u);
  if coalesce(array_length(ps, 1), 0) < 3 then raise exception 'Es braucht mindestens 3 Leute'; end if;
  update public.imp_games set players = ps where id = p_game;
  perform public.imp_begin(p_game);
  select * into g from public.imp_games where id = p_game;
  return g;
end $$;

-- Eigene Rolle: nur für die fragende Person. Mitspieler bekommen das Wort, der Imposter nur die Kategorie.
create or replace function public.imp_role(p_game uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.imp_games; s public.imp_secret;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into g from public.imp_games where id = p_game;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status in ('lobby', 'cancelled') or not (me = any(g.players)) then
    return jsonb_build_object('player', me = any(g.players), 'now', now());
  end if;
  select * into s from public.imp_secret where game_id = p_game;
  if s.imposter = me then
    return jsonb_build_object('player', true, 'imposter', true, 'category', g.category, 'now', now());
  end if;
  return jsonb_build_object('player', true, 'imposter', false, 'category', g.category, 'word', s.word, 'now', now());
end $$;

-- Hinweis abgeben (wer dran ist)
create or replace function public.imp_clue(p_game uuid, p_text text)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game); s public.imp_secret;
        t text := trim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
begin
  if g.status <> 'clues' then raise exception 'Gerade werden keine Hinweise gesammelt'; end if;
  if g.players[g.turn + 1] is distinct from me then raise exception 'Du bist nicht dran'; end if;
  if now() > g.turn_started + make_interval(secs => g.secs + 5) then raise exception 'Deine Zeit ist abgelaufen'; end if;
  if char_length(t) < 1 then raise exception 'Schreib einen Hinweis'; end if;
  if char_length(t) > 80 then raise exception 'Höchstens 80 Zeichen'; end if;
  if public.imp_bad(t) then raise exception 'Bitte ohne Beleidigungen. Schreib einen anderen Hinweis.'; end if;
  select * into s from public.imp_secret where game_id = p_game;
  if s.imposter <> me and public.imp_has_word(t, s.word) then raise exception 'Nicht das Wort selbst verraten! 😉'; end if;
  g.clues := g.clues || jsonb_build_array(jsonb_build_object('u', me, 'r', g.round, 't', t));
  update public.imp_games set clues = g.clues where id = p_game;
  return public.imp_next(g);
end $$;

-- Abstimmen (umentscheiden geht, bis alle abgestimmt haben)
create or replace function public.imp_vote(p_game uuid, p_target uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game);
begin
  if g.status <> 'vote' then raise exception 'Gerade wird nicht abgestimmt'; end if;
  if not (me = any(g.players)) then raise exception 'Du spielst hier nicht mit'; end if;
  if p_target is null or not (p_target = any(g.players)) then raise exception 'Diese Person spielt nicht mit'; end if;
  if p_target = me then raise exception 'Du kannst nicht für dich selbst stimmen'; end if;
  insert into public.imp_votes (game_id, voter, target) values (p_game, me, p_target)
  on conflict (game_id, voter) do update set target = excluded.target;
  update public.imp_games set voted = (select array_agg(voter) from public.imp_votes where game_id = p_game), updated_at = now()
   where id = p_game returning * into g;
  if (select count(*) from public.imp_votes where game_id = p_game) >= array_length(g.players, 1) then
    return public.imp_resolve(p_game);
  end if;
  return g;
end $$;

-- Erwischter Imposter rät das Wort
create or replace function public.imp_guess(p_game uuid, p_text text)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game); s public.imp_secret;
        t text := trim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
begin
  if g.status <> 'guess' then raise exception 'Gerade wird nicht geraten'; end if;
  select * into s from public.imp_secret where game_id = p_game;
  if s.imposter <> me then raise exception 'Nur der Imposter darf raten'; end if;
  if char_length(t) < 1 or char_length(t) > 40 then raise exception 'Ein Wort, höchstens 40 Zeichen'; end if;
  if public.imp_bad(t) then raise exception 'Bitte ohne Beleidigungen.'; end if;
  if public.imp_guess_ok(t, s.word) then return public.imp_finish(p_game, 'imposter', 'guessed', t); end if;
  return public.imp_finish(p_game, 'crew', 'missed', t);
end $$;

-- Zeit abgelaufen: jedes Mitglied darf das melden, die Datenbank prüft mit ihrer eigenen Uhr
create or replace function public.imp_tick(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare g public.imp_games;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  g := public.imp_lock(p_game);
  if g.status = 'clues' and now() > g.turn_started + make_interval(secs => g.secs + 2) then
    g.clues := g.clues || jsonb_build_array(jsonb_build_object('u', g.players[g.turn + 1], 'r', g.round, 't', null));
    update public.imp_games set clues = g.clues where id = p_game;
    return public.imp_next(g);
  elsif g.status = 'vote' and now() > g.turn_started + interval '62 seconds' then
    return public.imp_resolve(p_game);
  elsif g.status = 'guess' and now() > g.turn_started + interval '47 seconds' then
    return public.imp_finish(p_game, 'crew', 'timeout', null);
  end if;
  raise exception 'Die Zeit läuft noch';
end $$;

-- Beenden: wer gestartet hat, jederzeit; alle anderen Mitspieler, wenn 5 Minuten nichts passiert ist
create or replace function public.imp_cancel(p_game uuid)
returns public.imp_games language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.imp_games := public.imp_lock(p_game);
begin
  if g.status in ('done', 'cancelled') then return g; end if;
  if g.created_by is distinct from me and not (me = any(g.players) and g.updated_at < now() - interval '5 minutes') then
    raise exception 'Nur wer das Spiel gestartet hat, kann es beenden';
  end if;
  update public.imp_games set status = 'cancelled', turn = null, updated_at = now(), finished_at = now()
   where id = p_game returning * into g;
  return g;
end $$;

-- Nochmal mit denselben Leuten (wer noch in der Gruppe ist). Gibt es schon eine neue Runde, kommt deren id zurück.
create or replace function public.imp_again(p_game uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.imp_actor(); g public.imp_games := public.imp_lock(p_game); ps uuid[]; nid uuid;
begin
  if g.status not in ('done', 'cancelled') then raise exception 'Das Spiel läuft noch'; end if;
  if not (me = any(g.players)) then raise exception 'Nur Mitspieler können eine neue Runde starten'; end if;
  select id into nid from public.imp_games where again_of = p_game;
  if nid is not null then return nid; end if;
  if exists (select 1 from public.imp_games where room_id = g.room_id and status in ('lobby', 'clues', 'vote', 'guess')
               and updated_at > now() - interval '30 minutes') then
    raise exception 'In dieser Gruppe läuft schon ein Imposter-Spiel';
  end if;
  select array_agg(u order by i) into ps from unnest(g.players) with ordinality x(u, i)
   where exists (select 1 from public.room_members m where m.room_id = g.room_id and m.user_id = x.u) and not public.is_banned(x.u);
  if coalesce(array_length(ps, 1), 0) < 3 then raise exception 'Es sind keine 3 Leute mehr dabei'; end if;
  nid := public.imp_insert(g.room_id, ps, g.rounds, g.secs, g.cat_pick, p_game);
  perform public.imp_begin(nid);
  return nid;
end $$;

-- Hinweis melden (p_idx = Position in clues, ab 0). Landet als Meldung zur Person mit dem Hinweistext im Admin-Bereich.
create or replace function public.imp_report(p_game uuid, p_idx int, p_reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.imp_games; c jsonb; tu uuid; n int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into g from public.imp_games where id = p_game;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  c := g.clues -> p_idx;
  if c is null or c ->> 't' is null then raise exception 'Hinweis nicht gefunden'; end if;
  tu := (c ->> 'u')::uuid;
  if tu = me then raise exception 'Eigene Hinweise kann man nicht melden'; end if;
  if p_reason is not null and char_length(p_reason) > 300 then raise exception 'Grund zu lang'; end if;
  select count(*) into n from public.reports where reporter_id = me and created_at > now() - interval '1 hour';
  if n >= 20 then raise exception 'Zu viele Meldungen. Bitte versuche es später noch einmal.'; end if;
  if exists (select 1 from public.reports where reporter_id = me and kind = 'user' and target = tu::text and resolved_at is null) then
    return 'schon';
  end if;
  insert into public.reports (reporter_id, kind, target, target_user, room_id, room_kind, snapshot, reason)
  values (me, 'user', tu::text, tu, g.room_id, 'group',
          left((select username from public.profiles where id = tu) || ' · Imposter-Hinweis: „' || (c ->> 't') || '“', 2000), p_reason);
  return 'ok';
end $$;

-- ---------- Bestenliste und Rangliste ----------
-- Gewonnen hat: der Imposter, wenn winner = 'imposter', sonst alle anderen Mitspieler. Sieg = 3 Punkte.
create or replace function public.imp_results()
returns table (u uuid, t timestamptz, room uuid, win int)
language sql stable security definer set search_path = public as $$
  select x.u, g.finished_at, g.room_id,
         ((g.winner = 'imposter') = (x.u = g.imposter))::int
    from public.imp_games g cross join lateral unnest(g.players) as x(u)
   where g.status = 'done' and g.winner is not null and g.imposter is not null and g.finished_at is not null;
$$;
revoke all on function public.imp_results() from public, anon, authenticated;

-- Gleiche Form wie game_leaderboard (migration-13), damit die App beides zusammenzählen kann
create or replace function public.imp_leaderboard(p_room uuid default null)
returns table (user_id uuid, kind text, played int, wins int, losses int, draws int, points int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  return query
    select r.u, 'imposter'::text, count(*)::int, sum(r.win)::int, (count(*) - sum(r.win))::int, 0, (3 * sum(r.win))::int
      from public.imp_results() r
     where (p_room is null or r.room = p_room) and r.u is not null
     group by r.u
     order by 7 desc, 4 desc, 3 asc;
end $$;

-- Rangliste (migration-26): Kategorie „Imposter“ nach Schach einfügen und Imposter-Punkte zu „Alle Spiele“ zählen
create or replace function public.imp_rank_merge(res jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d0 timestamptz := (res ->> 'd0')::timestamptz;
  w0 timestamptz := (res ->> 'w0')::timestamptz;
  irows jsonb; cat jsonb; cats jsonb := '[]'::jsonb; c jsonb; added boolean := false; merged jsonb;
begin
  if res is null or res -> 'cats' is null or d0 is null then return res; end if;
  select coalesce(jsonb_agg(jsonb_build_array(r.u, r.pd, r.pw, r.pa, r.wd, r.ww, r.wa)), '[]'::jsonb) into irows from (
    select x.u,
           coalesce(3 * sum(x.win) filter (where x.t >= d0), 0) as pd, coalesce(3 * sum(x.win) filter (where x.t >= w0), 0) as pw, 3 * sum(x.win) as pa,
           coalesce(sum(x.win) filter (where x.t >= d0), 0) as wd, coalesce(sum(x.win) filter (where x.t >= w0), 0) as ww, sum(x.win) as wa
      from public.imp_results() x
     where x.u is not null and not public.is_banned(x.u)
     group by x.u) r;
  cat := jsonb_build_object('k', 'g_imp', 't', 'Imposter', 'e', '🕵️', 'unit', 'Pkt.', 'sub', 'Siege', 'f', 'n', 'rows', irows);
  for c in select value from jsonb_array_elements(res -> 'cats') loop
    if c ->> 'k' = 'g_imp' then continue; end if;
    if c ->> 'k' = 'games' then
      -- Punkte und Siege je Person zusammenzählen
      select coalesce(jsonb_agg(jsonb_build_array(m.u, m.a1, m.a2, m.a3, m.a4, m.a5, m.a6)), '[]'::jsonb) into merged from (
        select e ->> 0 as u,
               sum(coalesce((e ->> 1)::numeric, 0)) a1, sum(coalesce((e ->> 2)::numeric, 0)) a2, sum(coalesce((e ->> 3)::numeric, 0)) a3,
               sum(coalesce((e ->> 4)::numeric, 0)) a4, sum(coalesce((e ->> 5)::numeric, 0)) a5, sum(coalesce((e ->> 6)::numeric, 0)) a6
          from (select value as e from jsonb_array_elements(coalesce(c -> 'rows', '[]'::jsonb))
                union all select value from jsonb_array_elements(irows)) z
         group by e ->> 0) m;
      c := jsonb_set(c, '{rows}', merged);
    end if;
    cats := cats || jsonb_build_array(c);
    if c ->> 'k' = 'g_chess' then cats := cats || jsonb_build_array(cat); added := true; end if;
  end loop;
  if not added then cats := cats || jsonb_build_array(cat); end if;
  return jsonb_set(res, '{cats}', cats);
end $$;
revoke all on function public.imp_rank_merge(jsonb) from public, anon, authenticated;

-- rank_board aus migration-26.sql, ergänzt um Imposter (sonst unverändert)
create or replace function public.rank_board()
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.rank_cache; res jsonb;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.rank_cache where id = 1;
  if found and c.at > now() - interval '60 seconds'
     and date_trunc('day', c.at at time zone 'Europe/Berlin') = date_trunc('day', now() at time zone 'Europe/Berlin')
     and c.data::text like '%"g_imp"%' then
    return c.data;
  end if;
  -- rechnet gerade schon jemand? Dann den letzten Stand nehmen
  if not pg_try_advisory_xact_lock(hashtext('rank_board')) and c.data is not null then
    return c.data;
  end if;
  -- Schachpartien mit abgelaufener Zeit vorher beenden (wie bei der Bestenliste)
  begin perform public.chess_sweep(); exception when others then null; end;
  res := public.rank_compute();
  begin res := public.imp_rank_merge(res); exception when others then null; end;
  insert into public.rank_cache (id, data, at) values (1, res, now())
  on conflict (id) do update set data = excluded.data, at = excluded.at;
  return res;
end $$;
revoke all on function public.rank_board() from public, anon;
grant execute on function public.rank_board() to authenticated;

-- ---------- Konto gelöscht: eigene Hinweise und Rateversuche entfernen ----------
create or replace function public.imp_scrub_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.imp_games g
     set clues = (select coalesce(jsonb_agg(case when e ->> 'u' = old.id::text then jsonb_set(e, '{t}', 'null'::jsonb) else e end order by i), '[]'::jsonb)
                    from jsonb_array_elements(g.clues) with ordinality z(e, i)),
         guess = case when g.imposter = old.id then null else g.guess end
   where old.id = any(g.players);
  return old;
end $$;
revoke all on function public.imp_scrub_user() from public, anon, authenticated;
drop trigger if exists imp_scrub_user on public.profiles;
create trigger imp_scrub_user after delete on public.profiles
  for each row execute function public.imp_scrub_user();

-- ---------- Rechte ----------
revoke all on function public.imp_create(uuid, int, int, text) from public, anon;
revoke all on function public.imp_join(uuid) from public, anon;
revoke all on function public.imp_leave(uuid) from public, anon;
revoke all on function public.imp_start(uuid) from public, anon;
revoke all on function public.imp_role(uuid) from public, anon;
revoke all on function public.imp_clue(uuid, text) from public, anon;
revoke all on function public.imp_vote(uuid, uuid) from public, anon;
revoke all on function public.imp_guess(uuid, text) from public, anon;
revoke all on function public.imp_tick(uuid) from public, anon;
revoke all on function public.imp_cancel(uuid) from public, anon;
revoke all on function public.imp_again(uuid) from public, anon;
revoke all on function public.imp_report(uuid, int, text) from public, anon;
revoke all on function public.imp_leaderboard(uuid) from public, anon;
grant execute on function public.imp_create(uuid, int, int, text) to authenticated;
grant execute on function public.imp_join(uuid) to authenticated;
grant execute on function public.imp_leave(uuid) to authenticated;
grant execute on function public.imp_start(uuid) to authenticated;
grant execute on function public.imp_role(uuid) to authenticated;
grant execute on function public.imp_clue(uuid, text) to authenticated;
grant execute on function public.imp_vote(uuid, uuid) to authenticated;
grant execute on function public.imp_guess(uuid, text) to authenticated;
grant execute on function public.imp_tick(uuid) to authenticated;
grant execute on function public.imp_cancel(uuid) to authenticated;
grant execute on function public.imp_again(uuid) to authenticated;
grant execute on function public.imp_report(uuid, int, text) to authenticated;
grant execute on function public.imp_leaderboard(uuid) to authenticated;
