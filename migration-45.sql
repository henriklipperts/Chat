-- ============================================================
-- Chat · Migration 45
-- Free for All Shooter mit Freunden: Runde eröffnen, beitreten, starten, Ergebnis.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-44.sql wurden schon ausgeführt
-- (gebraucht werden is_member(), is_banned() und messages_dm_guard aus migration-24.sql).
--
-- Wie es funktioniert:
--   * Jemand eröffnet in einer Gruppe oder einem Privatchat eine Runde. Im Chat erscheint eine Karte mit „Mitspielen“.
--   * Das Spiel selbst läuft direkt zwischen den Geräten (WebRTC), nicht über Supabase. Die Datenbank kennt nur,
--     wer dabei ist, vermittelt den Verbindungsaufbau (ffa_signals, wie bei den Videoanrufen) und merkt sich die Ergebnisse.
--   * Höchstens 8 Personen. Nach einer Runde geht es mit denselben Leuten zurück in den Warteraum.
--   * Nur Mitglieder des Chats sehen eine Runde und können mitspielen. Gesperrte Konten können es nicht.
--     Direktes Schreiben in die Tabellen ist nicht erlaubt.
--   * Liegengebliebene Runden: Warteraum nach 30 Minuten ohne Änderung, laufende Runde 10 Minuten nach dem Start.
-- ============================================================

-- status: lobby (Warteraum) → playing → lobby … → done (alle weg oder liegengeblieben) | cancelled (nie gespielt)
-- players: in der Reihenfolge des Beitritts
-- results: [{"r": Runde, "at": Zeit, "rows": [{"u": Person oder null (Computer), "n": Name, "k": Kills, "d": Tode}]}], beste zuerst
create table if not exists public.ffa_games (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  status     text not null default 'lobby' check (status in ('lobby', 'playing', 'done', 'cancelled')),
  players    uuid[] not null default '{}',
  round      int not null default 0,
  results    jsonb not null default '[]'::jsonb,
  message_id bigint,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists ffa_games_room on public.ffa_games(room_id, created_at desc);
create index if not exists ffa_games_creator on public.ffa_games(created_by, created_at desc);
create unique index if not exists ffa_games_one_live on public.ffa_games(room_id) where status in ('lobby', 'playing');

-- Verbindungsaufbau (WebRTC offer/answer/ICE) zwischen zwei Mitspielern
create table if not exists public.ffa_signals (
  id         bigint generated always as identity primary key,
  game_id    uuid not null references public.ffa_games(id) on delete cascade,
  from_user  uuid not null references public.profiles(id) on delete cascade,
  to_user    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('offer', 'answer', 'ice')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ffa_signals_to on public.ffa_signals(to_user, game_id, id);
create index if not exists ffa_signals_age on public.ffa_signals(created_at);

-- ---------- Lesen ----------
alter table public.ffa_games enable row level security;
alter table public.ffa_signals enable row level security;
drop policy if exists ffa_games_select on public.ffa_games;
create policy ffa_games_select on public.ffa_games for select to authenticated using (public.is_member(room_id));
-- Verbindungsdaten sieht nur, an wen sie gehen (und nur, solange man im Chat ist)
drop policy if exists ffa_signals_select on public.ffa_signals;
create policy ffa_signals_select on public.ffa_signals for select to authenticated
  using (to_user = auth.uid() and exists (select 1 from public.ffa_games g where g.id = game_id and public.is_member(g.room_id)));
revoke all on public.ffa_games from public, anon, authenticated;
revoke all on public.ffa_signals from public, anon, authenticated;
grant select on public.ffa_games to authenticated;
grant select on public.ffa_signals to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.ffa_games; exception when others then null; end;
  begin alter publication supabase_realtime add table public.ffa_signals; exception when others then null; end;
end $$;

-- ---------- Karte im Chat ----------
alter table public.messages add column if not exists ffa_id uuid references public.ffa_games(id) on delete set null;
create index if not exists messages_ffa on public.messages(ffa_id) where ffa_id is not null;

create or replace function public.messages_ffa_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.ffa_id is not null and (
         coalesce(current_setting('app.ffa_msg', true), '') <> new.ffa_id::text
         or not exists (select 1 from public.ffa_games g where g.id = new.ffa_id and g.room_id = new.room_id
                          and g.message_id is null and g.created_by = new.user_id)) then
      raise exception 'Shooter nur über „Runde eröffnen“';
    end if;
  elsif old.ffa_id is not null or new.ffa_id is distinct from old.ffa_id then
    new.ffa_id := old.ffa_id;     -- Karten kann man nicht bearbeiten
    new.body := old.body;
    new.edited_at := old.edited_at;
  end if;
  return new;
end $$;
revoke all on function public.messages_ffa_before() from public, anon, authenticated;
drop trigger if exists messages_ffa_before on public.messages;
create trigger messages_ffa_before before insert or update on public.messages
  for each row execute function public.messages_ffa_before();

-- ---------- Hilfen (nicht direkt aufrufbar) ----------
create or replace function public.ffa_actor()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  return auth.uid();
end $$;
revoke all on function public.ffa_actor() from public, anon, authenticated;

-- Runde holen und sperren
create or replace function public.ffa_lock(p_game uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare g public.ffa_games;
begin
  select * into g from public.ffa_games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Runde nicht gefunden'; end if;
  return g;
end $$;
revoke all on function public.ffa_lock(uuid) from public, anon, authenticated;

create or replace function public.ffa_stale(g public.ffa_games)
returns boolean language sql stable set search_path = public as $$
  select (g.status = 'lobby' and g.updated_at < now() - interval '30 minutes')
      or (g.status = 'playing' and g.started_at < now() - interval '10 minutes');
$$;
revoke all on function public.ffa_stale(public.ffa_games) from public, anon, authenticated;

-- Runde schließen: mit Ergebnis „done“, sonst „cancelled“
create or replace function public.ffa_close(p_game uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare g public.ffa_games;
begin
  update public.ffa_games set status = case when jsonb_array_length(results) > 0 then 'done' else 'cancelled' end, updated_at = now()
   where id = p_game and status in ('lobby', 'playing') returning * into g;
  delete from public.ffa_signals where game_id = p_game;
  return g;
end $$;
revoke all on function public.ffa_close(uuid) from public, anon, authenticated;

-- ---------- Aktionen ----------
-- Runde eröffnen. Gibt es im Chat schon eine, kommt deren id zurück (die App tritt dann bei).
create or replace function public.ffa_create(p_room uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games; gid uuid := gen_random_uuid(); mid bigint; n int;
begin
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  -- zwei Personen gleichzeitig: nacheinander, damit nur eine Runde entsteht
  perform pg_advisory_xact_lock(hashtext('ffa:' || p_room::text));
  delete from public.ffa_signals where created_at < now() - interval '1 hour';
  select * into g from public.ffa_games where room_id = p_room and status in ('lobby', 'playing') for update;
  if found then
    if not public.ffa_stale(g) then return g.id; end if;
    perform public.ffa_close(g.id);
  end if;
  if (select count(*) from public.room_members where room_id = p_room) < 2 then raise exception 'In diesem Chat ist noch niemand zum Mitspielen'; end if;
  select count(*) into n from public.ffa_games where created_by = me and created_at > now() - interval '1 day';
  if n >= 40 then raise exception 'Heute schon 40 Runden eröffnet. Morgen geht es weiter.'; end if;
  insert into public.ffa_games (id, room_id, created_by, players) values (gid, p_room, me, array[me]);
  perform set_config('app.ffa_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, ffa_id) values (p_room, me, '🎯 Shooter: Wer spielt mit?', gid) returning id into mid;
  perform set_config('app.ffa_msg', '', true);
  update public.ffa_games set message_id = mid where id = gid;
  return gid;
end $$;

-- Beitreten, auch mitten in der Runde und erneut nach einem Abbruch. Gibt die Runde zurück; an alle anderen in players
-- schickt die App dann je ein Verbindungsangebot (wer zuletzt kommt, bietet an, also nie zwei Angebote gleichzeitig).
create or replace function public.ffa_join(p_game uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games := public.ffa_lock(p_game);
begin
  if public.ffa_stale(g) then
    return public.ffa_close(p_game);       -- kein Fehler, damit das Schließen gespeichert bleibt
  end if;
  if g.status not in ('lobby', 'playing') then return g; end if;
  if not (me = any(g.players)) and cardinality(g.players) >= 8 then raise exception 'Die Runde ist voll (höchstens 8)'; end if;
  delete from public.ffa_signals where game_id = p_game and (to_user = me or from_user = me);
  update public.ffa_games set players = array_append(array_remove(players, me), me), updated_at = now() where id = p_game returning * into g;
  return g;
end $$;

create or replace function public.ffa_leave(p_game uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.ffa_games := public.ffa_lock(p_game);
begin
  if g.status not in ('lobby', 'playing') or not (me = any(g.players)) then return g; end if;
  delete from public.ffa_signals where game_id = p_game and (to_user = me or from_user = me);
  update public.ffa_games set players = array_remove(players, me), updated_at = now() where id = p_game returning * into g;
  if cardinality(g.players) = 0 then return public.ffa_close(p_game); end if;
  return g;
end $$;

-- Platz von jemandem freigeben, dessen Gerät nicht mehr antwortet. Nur die erste Person im Warteraum darf das,
-- oder irgendwer, wenn die erste Person selbst weg ist. Wer doch noch da ist, tritt einfach wieder bei.
create or replace function public.ffa_drop(p_game uuid, p_user uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games := public.ffa_lock(p_game);
begin
  if g.status not in ('lobby', 'playing') then return g; end if;
  if not (me = any(g.players)) or p_user = me or (g.players[1] <> me and g.players[1] <> p_user) then raise exception 'Nicht erlaubt'; end if;
  delete from public.ffa_signals where game_id = p_game and (to_user = p_user or from_user = p_user);
  update public.ffa_games set players = array_remove(players, p_user), updated_at = now() where id = p_game returning * into g;
  return g;
end $$;

create or replace function public.ffa_start(p_game uuid)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games := public.ffa_lock(p_game);
begin
  if not (me = any(g.players)) then raise exception 'Du bist nicht in dieser Runde'; end if;
  if g.status <> 'lobby' then raise exception 'Die Runde läuft schon'; end if;
  update public.ffa_games set status = 'playing', round = round + 1, started_at = now(), updated_at = now() where id = p_game returning * into g;
  return g;
end $$;

-- Ergebnis melden (das Gerät, das die Runde gerechnet hat). Zählt nur einmal je Runde. Danach wieder Warteraum.
create or replace function public.ffa_finish(p_game uuid, p_round int, p_rows jsonb)
returns public.ffa_games language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games := public.ffa_lock(p_game); r jsonb;
begin
  if not (me = any(g.players)) then raise exception 'Du bist nicht in dieser Runde'; end if;
  if g.status <> 'playing' or g.round is distinct from p_round then return g; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 24 then raise exception 'Ungültiges Ergebnis'; end if;
  select jsonb_agg(jsonb_build_object(
           'u', (select m.user_id from public.room_members m where m.room_id = g.room_id and m.user_id::text = x.v->>'u'),
           'n', left(coalesce(x.v->>'n', ''), 40),
           'k', case when x.v->>'k' ~ '^[0-9]{1,3}$' then (x.v->>'k')::int else 0 end,
           'd', case when x.v->>'d' ~ '^[0-9]{1,3}$' then (x.v->>'d')::int else 0 end) order by x.i)
    into r from jsonb_array_elements(p_rows) with ordinality as x(v, i);
  update public.ffa_games set status = 'lobby', updated_at = now(),
         results = (case when jsonb_array_length(results) >= 20 then results - 0 else results end)
                   || jsonb_build_object('r', g.round, 'at', now(), 'rows', r)
   where id = p_game returning * into g;
  return g;
end $$;

-- Verbindungsdaten an eine andere Person in der Runde schicken (beide müssen dabei sein)
create or replace function public.ffa_signal(p_game uuid, p_to uuid, p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.ffa_actor(); g public.ffa_games;
begin
  select * into g from public.ffa_games where id = p_game;
  if not found or not public.is_member(g.room_id) then raise exception 'Runde nicht gefunden'; end if;
  if g.status not in ('lobby', 'playing') then raise exception 'Die Runde ist schon vorbei'; end if;
  if p_kind is null or p_kind not in ('offer', 'answer', 'ice') then raise exception 'Ungültige Nachricht'; end if;
  if p_payload is null or length(p_payload::text) > 20000 then raise exception 'Nachricht zu groß'; end if;
  if p_to is null or p_to = me or not (me = any(g.players)) or not (p_to = any(g.players)) then raise exception 'Diese Person ist nicht in der Runde'; end if;
  insert into public.ffa_signals (game_id, from_user, to_user, kind, payload) values (p_game, me, p_to, p_kind, p_payload);
end $$;

-- ---------- Rechte ----------
revoke all on function public.ffa_create(uuid) from public, anon;
revoke all on function public.ffa_join(uuid) from public, anon;
revoke all on function public.ffa_leave(uuid) from public, anon;
revoke all on function public.ffa_drop(uuid, uuid) from public, anon;
revoke all on function public.ffa_start(uuid) from public, anon;
revoke all on function public.ffa_finish(uuid, int, jsonb) from public, anon;
revoke all on function public.ffa_signal(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.ffa_create(uuid) to authenticated;
grant execute on function public.ffa_join(uuid) to authenticated;
grant execute on function public.ffa_leave(uuid) to authenticated;
grant execute on function public.ffa_drop(uuid, uuid) to authenticated;
grant execute on function public.ffa_start(uuid) to authenticated;
grant execute on function public.ffa_finish(uuid, int, jsonb) to authenticated;
grant execute on function public.ffa_signal(uuid, uuid, text, jsonb) to authenticated;
