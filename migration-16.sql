-- ============================================================
-- Chat · Migration 16
-- Videoanrufe im Privatchat und in Gruppen (WebRTC, direkt von Gerät zu Gerät).
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-15.sql wurden schon ausgeführt
-- (migration-7.sql wird für is_banned() gebraucht).
--
-- Wie es funktioniert:
--   * Bild und Ton laufen direkt zwischen den Geräten, nicht über Supabase (kein Speicher, kaum Datenverkehr).
--   * Supabase vermittelt nur den Verbindungsaufbau: kleine Nachrichten in call_signals, die per Realtime
--     ausschließlich bei der angesprochenen Person ankommen.
--   * Jeder Anruf erscheint im Chat als Karte (Nachricht mit call_id). Die Karte zeigt „läuft – Beitreten“,
--     „Verpasster Videoanruf“ oder die Dauer. Die neue Nachricht löst wie jede andere die Push-Mitteilung aus.
--   * Höchstens 4 Personen gleichzeitig (jedes Gerät schickt sein Bild an alle anderen).
--   * Nur Mitglieder des Chats sehen Anrufe, können anrufen, beitreten und Verbindungsdaten schicken.
--     Gesperrte Konten können nichts davon. Direktes Schreiben in die Tabellen ist nicht erlaubt.
--   * Abgestürzte Geräte: Jedes Gerät meldet sich alle 10 Sekunden (call_heartbeat). Wer sich 35 Sekunden
--     nicht meldet, gilt als aufgelegt. Ist niemand mehr da, ist der Anruf beendet.
-- ============================================================

-- ---------- Tabellen ----------
create table if not exists public.calls (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms(id) on delete cascade,
  started_by  uuid references public.profiles(id) on delete set null,
  status      text not null default 'active' check (status in ('active', 'ended')),
  created_at  timestamptz not null default now(),
  answered_at timestamptz,             -- als zum ersten Mal eine zweite Person dabei war
  ended_at    timestamptz,
  message_id  bigint
);
create index if not exists calls_room on public.calls(room_id, created_at desc);
create index if not exists calls_starter on public.calls(started_by, created_at desc);
-- pro Chat höchstens ein laufender Anruf
create unique index if not exists calls_one_active on public.calls(room_id) where status = 'active';

-- state: invited = klingelt / wurde angerufen, joined = ist im Anruf, left = aufgelegt, declined = abgelehnt
create table if not exists public.call_participants (
  call_id   uuid not null references public.calls(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  state     text not null default 'invited' check (state in ('invited', 'joined', 'left', 'declined')),
  joined_at timestamptz,
  left_at   timestamptz,
  seen_at   timestamptz not null default now(),
  primary key (call_id, user_id)
);
create index if not exists call_participants_user on public.call_participants(user_id, state);

-- Verbindungsaufbau (WebRTC offer/answer/ICE) und Kamera-/Mikrofon-Status zwischen zwei Personen
create table if not exists public.call_signals (
  id         bigint generated always as identity primary key,
  call_id    uuid not null references public.calls(id) on delete cascade,
  from_user  uuid not null references public.profiles(id) on delete cascade,
  to_user    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('offer', 'answer', 'ice', 'state')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists call_signals_to on public.call_signals(to_user, call_id, id);
create index if not exists call_signals_age on public.call_signals(created_at);

-- ---------- Lesen (nur Mitglieder) ----------
alter table public.calls enable row level security;
alter table public.call_participants enable row level security;
alter table public.call_signals enable row level security;
drop policy if exists calls_select on public.calls;
create policy calls_select on public.calls for select to authenticated using (public.is_member(room_id));
drop policy if exists call_participants_select on public.call_participants;
create policy call_participants_select on public.call_participants for select to authenticated
  using (exists (select 1 from public.calls c where c.id = call_id and public.is_member(c.room_id)));
-- Verbindungsdaten sieht nur, an wen sie gehen (und nur, solange man im Chat ist)
drop policy if exists call_signals_select on public.call_signals;
create policy call_signals_select on public.call_signals for select to authenticated
  using (to_user = auth.uid() and exists (select 1 from public.calls c where c.id = call_id and public.is_member(c.room_id)));

revoke all on public.calls from anon, authenticated;
revoke all on public.call_participants from anon, authenticated;
revoke all on public.call_signals from anon, authenticated;
grant select on public.calls to authenticated;
grant select on public.call_participants to authenticated;
grant select on public.call_signals to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.calls; exception when others then null; end;
  begin alter publication supabase_realtime add table public.call_participants; exception when others then null; end;
  begin alter publication supabase_realtime add table public.call_signals; exception when others then null; end;
end $$;

-- ---------- Anruf-Karte im Chat ----------
alter table public.messages add column if not exists call_id uuid references public.calls(id) on delete set null;
create index if not exists messages_call on public.messages(call_id) where call_id is not null;

create or replace function public.messages_call_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.call_id is not null and (
         coalesce(current_setting('app.call_msg', true), '') <> new.call_id::text
         or not exists (select 1 from public.calls c where c.id = new.call_id and c.room_id = new.room_id
                          and c.message_id is null and c.started_by = new.user_id)) then
      raise exception 'Anrufe nur über den Anruf-Knopf';
    end if;
  elsif old.call_id is not null or new.call_id is distinct from old.call_id then
    new.call_id := old.call_id;     -- Anruf-Karten kann man nicht bearbeiten
    new.body := old.body;
    new.edited_at := old.edited_at;
  end if;
  return new;
end $$;
revoke all on function public.messages_call_before() from public, anon, authenticated;
drop trigger if exists messages_call_before on public.messages;
create trigger messages_call_before before insert or update on public.messages
  for each row execute function public.messages_call_before();

-- ---------- Hilfen (nicht direkt aufrufbar) ----------
create or replace function public.call_max() returns int language sql immutable as $$ select 4 $$;
revoke all on function public.call_max() from public, anon, authenticated;

create or replace function public.call_actor()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(auth.uid()) then raise exception 'Dein Konto ist gesperrt'; end if;
  return auth.uid();
end $$;
revoke all on function public.call_actor() from public, anon, authenticated;

-- Aufräumen: Wer sich nicht mehr meldet, gesperrt ist oder den Chat verlassen hat, gilt als aufgelegt.
-- Ist niemand mehr im Anruf, ist er beendet. Klingelt ein Anruf 90 Sekunden ohne Antwort, ist er auch beendet.
create or replace function public.call_reap(p_call uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c public.calls;
begin
  select * into c from public.calls where id = p_call for update;
  if not found or c.status <> 'active' then return; end if;
  update public.call_participants p set state = 'left', left_at = now()
   where p.call_id = p_call and p.state = 'joined'
     and (p.seen_at < now() - interval '35 seconds' or public.is_banned(p.user_id)
          or not exists (select 1 from public.room_members m where m.room_id = c.room_id and m.user_id = p.user_id));
  if not exists (select 1 from public.call_participants where call_id = p_call and state = 'joined')
     or (c.answered_at is null and c.created_at < now() - interval '90 seconds') then
    update public.call_participants set state = 'left', left_at = now() where call_id = p_call and state = 'joined';
    update public.calls set status = 'ended', ended_at = now() where id = p_call;
    delete from public.call_signals where call_id = p_call;
  end if;
end $$;
revoke all on function public.call_reap(uuid) from public, anon, authenticated;

-- ---------- Aktionen ----------
-- Anruf starten. Läuft im Chat schon einer, kommt dessen id zurück (die App tritt dann bei).
create or replace function public.call_start(p_room uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := public.call_actor(); rk text; other uuid; cid uuid; mid bigint; n int;
begin
  if not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  -- alte Verbindungsdaten wegräumen (werden nach dem Verbindungsaufbau nicht mehr gebraucht)
  delete from public.call_signals where created_at < now() - interval '1 hour';
  select id into cid from public.calls where room_id = p_room and status = 'active';
  if cid is not null then
    perform public.call_reap(cid);
    if exists (select 1 from public.calls where id = cid and status = 'active') then return cid; end if;
  end if;
  select count(*) into n from public.calls where started_by = me and created_at > now() - interval '1 hour';
  if n >= 30 then raise exception 'Zu viele Anrufe in kurzer Zeit. Versuch es später noch einmal.'; end if;
  select kind into rk from public.rooms where id = p_room;
  if rk = 'dm' then
    select user_id into other from public.room_members where room_id = p_room and user_id <> me limit 1;
    if other is null then raise exception 'Niemand zum Anrufen in diesem Chat'; end if;
    if public.is_banned(other) then raise exception 'Diese Person ist gesperrt'; end if;
  end if;
  insert into public.calls (room_id, started_by) values (p_room, me) returning id into cid;
  insert into public.call_participants (call_id, user_id, state, joined_at) values (cid, me, 'joined', now());
  insert into public.call_participants (call_id, user_id, state)
    select cid, m.user_id, 'invited' from public.room_members m
     where m.room_id = p_room and m.user_id <> me and not public.is_banned(m.user_id);
  perform set_config('app.call_msg', cid::text, true);
  insert into public.messages (room_id, user_id, body, call_id) values (p_room, me, '📹 Videoanruf', cid) returning id into mid;
  perform set_config('app.call_msg', '', true);
  update public.calls set message_id = mid where id = cid;
  return cid;
end $$;

-- Beitreten (Annehmen oder später in einen laufenden Gruppenanruf). Gibt zurück, wer schon drin ist:
-- an diese Personen schickt die App dann je ein Verbindungsangebot. null = der Anruf ist schon vorbei.
create or replace function public.call_join(p_call uuid)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare me uuid := public.call_actor(); c public.calls; n int; others uuid[];
begin
  select * into c from public.calls where id = p_call;
  if not found or not public.is_member(c.room_id) then raise exception 'Anruf nicht gefunden'; end if;
  perform public.call_reap(p_call);
  select * into c from public.calls where id = p_call for update;
  -- vorbei: null statt Fehler, damit das Aufräumen oben gespeichert bleibt
  if c.status <> 'active' then return null; end if;
  select count(*) into n from public.call_participants where call_id = p_call and state = 'joined' and user_id <> me;
  if n >= public.call_max() then raise exception 'Der Anruf ist voll (höchstens % Personen)', public.call_max(); end if;
  insert into public.call_participants (call_id, user_id, state, joined_at, seen_at) values (p_call, me, 'joined', now(), now())
  on conflict (call_id, user_id) do update set state = 'joined', joined_at = coalesce(public.call_participants.joined_at, now()), left_at = null, seen_at = now();
  if n >= 1 and c.answered_at is null then update public.calls set answered_at = now() where id = p_call; end if;
  -- frühere Verbindungsdaten an mich (z. B. vom letzten Beitreten) verwerfen
  delete from public.call_signals where call_id = p_call and (to_user = me or from_user = me);
  select coalesce(array_agg(user_id order by joined_at), '{}') into others
    from public.call_participants where call_id = p_call and state = 'joined' and user_id <> me;
  return others;
end $$;

-- Ablehnen. Im Privatchat ist der Anruf damit beendet.
create or replace function public.call_decline(p_call uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c public.calls;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.calls where id = p_call for update;
  if not found or not public.is_member(c.room_id) then raise exception 'Anruf nicht gefunden'; end if;
  update public.call_participants set state = 'declined', left_at = now() where call_id = p_call and user_id = me and state = 'invited';
  if c.status = 'active' and c.answered_at is null and (select kind from public.rooms where id = c.room_id) = 'dm' then
    update public.call_participants set state = 'left', left_at = now() where call_id = p_call and state = 'joined';
    update public.calls set status = 'ended', ended_at = now() where id = p_call;
    delete from public.call_signals where call_id = p_call;
  end if;
end $$;

-- Auflegen. Ist danach niemand mehr drin, ist der Anruf beendet. Im Privatchat endet er für beide.
create or replace function public.call_leave(p_call uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c public.calls;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.calls where id = p_call for update;
  if not found or not public.is_member(c.room_id) then raise exception 'Anruf nicht gefunden'; end if;
  update public.call_participants set state = 'left', left_at = now() where call_id = p_call and user_id = me and state = 'joined';
  delete from public.call_signals where call_id = p_call and (to_user = me or from_user = me);
  if c.status = 'active' and (select kind from public.rooms where id = c.room_id) = 'dm' then
    update public.call_participants set state = 'left', left_at = now() where call_id = p_call and state = 'joined';
  end if;
  perform public.call_reap(p_call);
end $$;

-- Lebenszeichen alle 10 Sekunden. false = der Anruf ist für mich vorbei (beendet, gesperrt, nicht mehr drin).
create or replace function public.call_heartbeat(p_call uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c public.calls;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.calls where id = p_call;
  if not found or not public.is_member(c.room_id) then return false; end if;
  update public.call_participants set seen_at = now() where call_id = p_call and user_id = me and state = 'joined';
  perform public.call_reap(p_call);
  return exists (select 1 from public.call_participants p join public.calls k on k.id = p.call_id
                  where p.call_id = p_call and p.user_id = me and p.state = 'joined' and k.status = 'active');
end $$;

-- Verbindungsdaten an eine andere Person im Anruf schicken (beide müssen drin sein)
create or replace function public.call_signal(p_call uuid, p_to uuid, p_kind text, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := public.call_actor(); c public.calls;
begin
  select * into c from public.calls where id = p_call;
  if not found or not public.is_member(c.room_id) then raise exception 'Anruf nicht gefunden'; end if;
  if c.status <> 'active' then raise exception 'Der Anruf ist schon vorbei'; end if;
  if p_kind is null or p_kind not in ('offer', 'answer', 'ice', 'state') then raise exception 'Ungültige Nachricht'; end if;
  if p_payload is null or length(p_payload::text) > 20000 then raise exception 'Nachricht zu groß'; end if;
  if p_to is null or p_to = me then raise exception 'Ungültige Person'; end if;
  if not exists (select 1 from public.call_participants where call_id = p_call and user_id = me and state = 'joined') then
    raise exception 'Du bist nicht in diesem Anruf';
  end if;
  if not exists (select 1 from public.call_participants where call_id = p_call and user_id = p_to and state = 'joined') then
    raise exception 'Diese Person ist nicht im Anruf';
  end if;
  update public.call_participants set seen_at = now() where call_id = p_call and user_id = me;
  insert into public.call_signals (call_id, from_user, to_user, kind, payload) values (p_call, me, p_to, p_kind, p_payload);
end $$;

-- ---------- Rechte ----------
revoke all on function public.call_start(uuid) from public, anon;
revoke all on function public.call_join(uuid) from public, anon;
revoke all on function public.call_decline(uuid) from public, anon;
revoke all on function public.call_leave(uuid) from public, anon;
revoke all on function public.call_heartbeat(uuid) from public, anon;
revoke all on function public.call_signal(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.call_start(uuid) to authenticated;
grant execute on function public.call_join(uuid) to authenticated;
grant execute on function public.call_decline(uuid) to authenticated;
grant execute on function public.call_leave(uuid) to authenticated;
grant execute on function public.call_heartbeat(uuid) to authenticated;
grant execute on function public.call_signal(uuid, uuid, text, jsonb) to authenticated;
