-- ============================================================
-- migration-24.sql: Chat-Anfragen, Blockieren, Stummschalten, „Wer darf mich anschreiben?“
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Voraussetzung: supabase.sql und migration-2 bis migration-23 wurden schon ausgeführt.
--
-- 1. Chat-Anfragen: Wer jemandem zum ersten Mal privat schreibt, ohne Kontakt zu sein, erzeugt nur eine Anfrage.
--    Der Privatchat entsteht zunächst nur für den Absender. Die angeschriebene Person ist noch KEIN Mitglied: Sie
--    bekommt keinen Push, keinen Ungelesen-Zähler und kann die Nachrichten nur über die Anfrage sehen
--    (höchstens 5 Textnachrichten, keine Fotos, Sprachnachrichten, Spiele oder Anrufe).
--    „Annehmen“ macht daraus einen normalen Chat. „Ablehnen“ löscht den Chat samt Nachrichten; danach kann dieselbe
--    Person 30 Tage lang keine neue Anfrage schicken. Höchstens 10 neue Anfragen pro Person und Tag.
--    Kontakte (bestehender Privatchat oder gemeinsame PRIVATE Gruppe) schreiben direkt wie bisher.
--    Öffentliche Gruppen wie „Allgemein“ zählen nicht als Kontakt, sonst wäre jeder Kontakt.
--    Bestehende Privatchats bleiben unverändert.
-- 2. Blockieren: Blockierte Personen können dir nicht mehr schreiben (auch nicht in alten Privatchats), keine
--    Anfrage schicken, dich nicht zu Gruppen hinzufügen und sehen deinen Online-Status nicht.
-- 3. Stummschalten je Chat (room_members.muted): kein Push, kein Ton. @-Erwähnungen kommen trotzdem.
--    Für den Push muss die Edge Function send-push neu ausgeliefert werden (siehe README).
-- 4. Privatsphäre „Wer darf mich anschreiben?“: Alle (über Anfrage), Nur Kontakte, Niemand.
--    Site-Admins dürfen immer direkt schreiben und können nicht blockiert werden.
-- Alles wird in der Datenbank erzwungen (SECURITY DEFINER-Funktionen, Trigger, RLS), nicht nur in der App.
-- ============================================================

-- ---------- Tabellen ----------
create table if not exists public.user_blocks (
  blocker    uuid not null references public.profiles(id) on delete cascade,
  blocked    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists user_blocks_blocked on public.user_blocks (blocked);
alter table public.user_blocks enable row level security;
revoke all on public.user_blocks from public, anon, authenticated;
grant select on public.user_blocks to authenticated;
drop policy if exists user_blocks_read on public.user_blocks;
create policy user_blocks_read on public.user_blocks for select to authenticated using (blocker = auth.uid());

create table if not exists public.chat_requests (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid unique references public.rooms(id) on delete set null,
  from_user   uuid not null references public.profiles(id) on delete cascade,
  to_user     uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'declined')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  decided_at  timestamptz,
  unique (from_user, to_user),
  check (from_user <> to_user)
);
create index if not exists chat_requests_to on public.chat_requests (to_user) where status = 'pending';
create index if not exists chat_requests_from_created on public.chat_requests (from_user, created_at desc);
alter table public.chat_requests enable row level security;
revoke all on public.chat_requests from public, anon, authenticated;
grant select on public.chat_requests to authenticated;
drop policy if exists chat_requests_read on public.chat_requests;
create policy chat_requests_read on public.chat_requests for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid());

create table if not exists public.privacy_settings (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  dm_policy  text not null default 'all' check (dm_policy in ('all', 'contacts', 'none')),
  updated_at timestamptz not null default now()
);
alter table public.privacy_settings enable row level security;
revoke all on public.privacy_settings from public, anon, authenticated;
grant select on public.privacy_settings to authenticated;
drop policy if exists privacy_settings_read on public.privacy_settings;
create policy privacy_settings_read on public.privacy_settings for select to authenticated using (user_id = auth.uid());

alter table public.room_members add column if not exists muted boolean not null default false;
-- room_members bleibt bis auf last_read schreibgeschützt (migration-18); stumm schalten nur über set_room_muted()
grant select on public.room_members to service_role;

-- Live-Updates: neue Anfragen und Annehmen/Ablehnen
do $$ begin
  begin alter publication supabase_realtime add table public.chat_requests; exception when others then null; end;
end $$;

-- ---------- Hilfsfunktionen (nur intern) ----------
create or replace function public.is_blocked_between(a uuid, b uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.user_blocks where (blocker = a and blocked = b) or (blocker = b and blocked = a));
$$;
revoke all on function public.is_blocked_between(uuid, uuid) from public, anon, authenticated;

-- Kontakt = schon ein Privatchat, in dem beide Mitglied sind, oder eine gemeinsame PRIVATE Gruppe
create or replace function public.are_contacts(a uuid, b uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.room_members ma
      join public.room_members mb on mb.room_id = ma.room_id and mb.user_id = b
      join public.rooms r on r.id = ma.room_id
     where ma.user_id = a and (r.kind = 'dm' or (r.kind = 'group' and not r.is_public)));
$$;
revoke all on function public.are_contacts(uuid, uuid) from public, anon, authenticated;

-- Privatchat, in dem beide Mitglied sind
create or replace function public.dm_room_of(a uuid, b uuid)
returns uuid language sql security definer stable set search_path = public as $$
  select r.id from public.rooms r
   where r.kind = 'dm'
     and exists (select 1 from public.room_members m where m.room_id = r.id and m.user_id = a)
     and exists (select 1 from public.room_members m where m.room_id = r.id and m.user_id = b)
   order by r.created_at limit 1;
$$;
revoke all on function public.dm_room_of(uuid, uuid) from public, anon, authenticated;

-- ---------- Privatchat starten (ersetzt die Version aus supabase.sql) ----------
create or replace function public.start_dm(p_username text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); other uuid; oname text; rid uuid; pol text; n int;
  m_status text; m_room uuid; m_decided timestamptz; t_id uuid; t_room uuid;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select id, username into other, oname from public.profiles where lower(username) = lower(trim(p_username));
  if other is null then raise exception 'Nutzer nicht gefunden'; end if;
  if other = me then raise exception 'Das bist du selbst'; end if;

  -- Bestehender Chat: einfach öffnen (Blockieren verhindert dort das Schreiben, nicht das Lesen)
  rid := public.dm_room_of(me, other);
  if rid is not null then return rid; end if;

  if exists (select 1 from public.user_blocks where blocker = me and blocked = other) then
    raise exception 'Du hast % blockiert. Entsperre die Person zuerst (Einstellungen → Blockierte Personen).', oname;
  end if;
  if exists (select 1 from public.user_blocks where blocker = other and blocked = me) then
    raise exception 'Du kannst % keine Nachricht schreiben.', oname;
  end if;

  -- Eigene offene Anfrage: den Chat dazu öffnen
  select status, room_id, decided_at into m_status, m_room, m_decided
    from public.chat_requests where from_user = me and to_user = other for update;
  if m_status = 'pending' and m_room is not null then return m_room; end if;

  -- Die andere Person hat mich schon angefragt: Schreiben heißt annehmen
  select id, room_id into t_id, t_room
    from public.chat_requests where from_user = other and to_user = me and status = 'pending' and room_id is not null for update;
  if t_id is not null then
    insert into public.room_members (room_id, user_id, last_read) values (t_room, me, now()) on conflict do nothing;
    delete from public.chat_requests where id = t_id;
    return t_room;
  end if;

  pol := coalesce((select dm_policy from public.privacy_settings where user_id = other), 'all');
  if not public.is_site_admin() then
    if pol = 'none' then raise exception '% nimmt gerade keine neuen Chats an.', oname; end if;
    if not public.are_contacts(me, other) then
      if pol = 'contacts' then
        raise exception '% nimmt nur Nachrichten von Kontakten an (Personen aus einer gemeinsamen privaten Gruppe).', oname;
      end if;
      -- Anfrage
      if m_status = 'declined' and m_decided > now() - interval '30 days' then
        raise exception '% hat deine Anfrage abgelehnt. Eine neue Anfrage geht frühestens am %.', oname,
          to_char((m_decided + interval '30 days') at time zone 'Europe/Berlin', 'DD.MM.YYYY');
      end if;
      select count(*) into n from public.chat_requests where from_user = me and created_at > now() - interval '1 day';
      if n >= 10 then raise exception 'Du hast heute schon 10 Chat-Anfragen gestellt. Bitte versuche es morgen wieder.'; end if;
      insert into public.rooms (kind, created_by) values ('dm', me) returning id into rid;
      insert into public.room_members (room_id, user_id) values (rid, me);
      insert into public.chat_requests as c (room_id, from_user, to_user)
      values (rid, me, other)
      on conflict (from_user, to_user) do update
        set room_id = excluded.room_id, status = 'pending', created_at = now(), updated_at = now(), decided_at = null;
      return rid;
    end if;
  end if;

  -- Kontakt oder Site-Admin: direkt ein Chat wie bisher
  insert into public.rooms (kind, created_by) values ('dm', me) returning id into rid;
  insert into public.room_members (room_id, user_id) values (rid, me), (rid, other);
  return rid;
end $$;
revoke all on function public.start_dm(text) from public, anon;
grant execute on function public.start_dm(text) to authenticated;

-- ---------- Anfragen beantworten ----------
create or replace function public.accept_chat_request(p_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q record;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into q from public.chat_requests where id = p_id and to_user = me and status = 'pending' and room_id is not null for update;
  if not found then raise exception 'Anfrage nicht gefunden'; end if;
  insert into public.room_members (room_id, user_id, last_read) values (q.room_id, me, now()) on conflict do nothing;
  delete from public.chat_requests where id = q.id;
  return q.room_id;
end $$;
revoke all on function public.accept_chat_request(uuid) from public, anon;
grant execute on function public.accept_chat_request(uuid) to authenticated;

-- Ablehnen: Chat samt Nachrichten weg, 30 Tage keine neue Anfrage; optional gleich blockieren
create or replace function public.decline_chat_request(p_id uuid, p_block boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q record;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into q from public.chat_requests where id = p_id and to_user = me and status = 'pending' for update;
  if not found then raise exception 'Anfrage nicht gefunden'; end if;
  update public.chat_requests set status = 'declined', decided_at = now(), updated_at = now(), room_id = null where id = q.id;
  if q.room_id is not null then delete from public.rooms where id = q.room_id and kind = 'dm'; end if;
  if coalesce(p_block, false) and not exists (select 1 from public.site_admins where user_id = q.from_user) then
    insert into public.user_blocks (blocker, blocked) values (me, q.from_user) on conflict do nothing;
  end if;
end $$;
revoke all on function public.decline_chat_request(uuid, boolean) from public, anon;
grant execute on function public.decline_chat_request(uuid, boolean) to authenticated;

-- Eigene Anfrage zurückziehen (Chat samt Nachrichten weg)
create or replace function public.withdraw_chat_request(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q record;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into q from public.chat_requests where room_id = p_room and from_user = me and status = 'pending' for update;
  if not found then raise exception 'Anfrage nicht gefunden'; end if;
  delete from public.chat_requests where id = q.id;
  delete from public.rooms where id = p_room and kind = 'dm';
end $$;
revoke all on function public.withdraw_chat_request(uuid) from public, anon;
grant execute on function public.withdraw_chat_request(uuid) to authenticated;

-- ---------- Blockieren ----------
create or replace function public.block_user(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q record;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_user is null or p_user = me then raise exception 'Du kannst dich nicht selbst blockieren'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  if exists (select 1 from public.site_admins where user_id = p_user) then raise exception 'Admins können nicht blockiert werden. Du kannst sie aber melden.'; end if;
  insert into public.user_blocks (blocker, blocked) values (me, p_user) on conflict do nothing;
  -- offene Anfragen zwischen beiden erledigen
  for q in select * from public.chat_requests where status = 'pending' and ((from_user = p_user and to_user = me) or (from_user = me and to_user = p_user)) for update loop
    if q.from_user = me then delete from public.chat_requests where id = q.id;
    else update public.chat_requests set status = 'declined', decided_at = now(), updated_at = now(), room_id = null where id = q.id;
    end if;
    if q.room_id is not null then delete from public.rooms where id = q.room_id and kind = 'dm'; end if;
  end loop;
end $$;
revoke all on function public.block_user(uuid) from public, anon;
grant execute on function public.block_user(uuid) to authenticated;

create or replace function public.unblock_user(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  delete from public.user_blocks where blocker = me and blocked = p_user;
  -- abgelehnte Anfrage vergessen: nach dem Entsperren darf die Person wieder anfragen
  delete from public.chat_requests where from_user = p_user and to_user = me and status = 'declined';
end $$;
revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated;

-- ---------- Stummschalten und Privatsphäre ----------
create or replace function public.set_room_muted(p_room uuid, p_muted boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  update public.room_members set muted = coalesce(p_muted, false) where room_id = p_room and user_id = auth.uid();
  if not found then raise exception 'Kein Mitglied dieses Chats'; end if;
end $$;
revoke all on function public.set_room_muted(uuid, boolean) from public, anon;
grant execute on function public.set_room_muted(uuid, boolean) to authenticated;

create or replace function public.set_dm_policy(p_policy text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_policy is null or p_policy not in ('all', 'contacts', 'none') then raise exception 'Ungültige Einstellung'; end if;
  insert into public.privacy_settings as s (user_id, dm_policy) values (auth.uid(), p_policy)
  on conflict (user_id) do update set dm_policy = excluded.dm_policy, updated_at = now();
end $$;
revoke all on function public.set_dm_policy(text) from public, anon;
grant execute on function public.set_dm_policy(text) to authenticated;

-- Alles für die App in einer Antwort: Einstellung, Blockierte, wer mich blockiert hat (nur damit die App dort keinen
-- Online-Status zeigt), offene Anfragen an mich mit ihren Nachrichten (die ich als Nicht-Mitglied sonst nicht lesen darf)
create or replace function public.my_privacy()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'policy', coalesce((select dm_policy from public.privacy_settings where user_id = auth.uid()), 'all'),
    'blocked', coalesce((select jsonb_agg(blocked order by created_at desc) from public.user_blocks where blocker = auth.uid()), '[]'::jsonb),
    'hidden', coalesce((select jsonb_agg(blocker) from public.user_blocks where blocked = auth.uid()), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'from', q.from_user, 'room_id', q.room_id, 'created_at', q.created_at, 'updated_at', q.updated_at,
        'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'body', x.body, 'created_at', x.created_at) order by x.created_at), '[]'::jsonb)
                       from (select id, body, created_at from public.messages m
                              where m.room_id = q.room_id and m.user_id = q.from_user order by created_at desc limit 5) x)
      ) order by q.updated_at desc)
        from public.chat_requests q
       where q.to_user = auth.uid() and q.status = 'pending' and q.room_id is not null
         and not exists (select 1 from public.user_blocks b where b.blocker = auth.uid() and b.blocked = q.from_user)), '[]'::jsonb)
  ) where auth.uid() is not null
$$;
revoke all on function public.my_privacy() from public, anon;
grant execute on function public.my_privacy() to authenticated;

-- ---------- Chatliste (wie migration-19, zusätzlich stumm, offene eigene Anfrage, Privatsphäre) ----------
create or replace function public.my_chat_list()
returns jsonb language sql stable security invoker set search_path = public as $$
  with mine as (
    select rm.room_id, rm.last_read, rm.role, rm.muted
      from public.room_members rm
     where rm.user_id = auth.uid()
  ), priv as (
    select public.my_privacy() as p
  ), people as (
    select m.user_id from public.room_members m join mine on mine.room_id = m.room_id
    union select q.to_user from public.chat_requests q where q.from_user = auth.uid() and q.status = 'pending'
    union select (x->>'from')::uuid from priv, jsonb_array_elements(priv.p->'requests') x
    union select (x #>> '{}')::uuid from priv, jsonb_array_elements(priv.p->'blocked') x
  )
  select jsonb_build_object(
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
        'room', to_jsonb(r),
        'last_read', mine.last_read,
        'role', mine.role,
        'muted', mine.muted,
        'req', (select jsonb_build_object('id', q.id, 'to', q.to_user, 'n', (select count(*) from public.messages c where c.room_id = r.id))
                  from public.chat_requests q where q.room_id = r.id and q.from_user = auth.uid() and q.status = 'pending'),
        'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'last_read', m.last_read)), '[]'::jsonb)
                      from public.room_members m where m.room_id = r.id),
        'last', (select jsonb_build_object('id', l.id, 'room_id', l.room_id, 'body', l.body, 'user_id', l.user_id,
                                           'created_at', l.created_at, 'media_type', l.media_type, 'media', l.media)
                   from public.messages l where l.room_id = r.id order by l.created_at desc limit 1),
        'unread', (select count(*) from public.messages u
                    where u.room_id = r.id and u.created_at > mine.last_read and u.user_id <> auth.uid()),
        'ment', case when r.kind = 'group' then (
                  select coalesce(jsonb_agg(x.body), '[]'::jsonb) from (
                    select u.body from public.messages u
                     where u.room_id = r.id and u.created_at > mine.last_read and u.user_id <> auth.uid() and u.body like '%@%'
                     order by u.created_at desc limit 20) x)
                else '[]'::jsonb end
      ))
        from mine join public.rooms r on r.id = mine.room_id), '[]'::jsonb),
    'profiles', coalesce((
      select jsonb_agg(to_jsonb(p)) from public.profiles p where p.id in (select user_id from people)), '[]'::jsonb),
    'privacy', (select p from priv)
  )
$$;
revoke all on function public.my_chat_list() from public, anon;
grant execute on function public.my_chat_list() to authenticated;

-- ---------- Durchsetzen in der Datenbank ----------
-- Nachrichten in Privatchats: nicht bei Blockieren; bei offener Anfrage höchstens 5 Textnachrichten.
-- Gilt für alle Wege (App, Spiele, Anrufe), weil es ein Trigger ist.
create or replace function public.messages_dm_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare k text; other uuid; q record; n int;
begin
  select kind into k from public.rooms where id = new.room_id;
  if k is distinct from 'dm' then return new; end if;
  select user_id into other from public.room_members where room_id = new.room_id and user_id <> new.user_id limit 1;
  if other is not null then
    if public.is_blocked_between(new.user_id, other) then
      raise exception 'Du kannst in diesem Chat keine Nachrichten mehr senden.';
    end if;
    return new;
  end if;
  select * into q from public.chat_requests where room_id = new.room_id and status = 'pending';
  if not found then return new; end if;
  if q.from_user <> new.user_id then raise exception 'Nicht erlaubt'; end if;
  if public.is_blocked_between(q.from_user, q.to_user) then
    raise exception 'Du kannst in diesem Chat keine Nachrichten mehr senden.';
  end if;
  if new.media_type is not null or new.media_path is not null or new.game_id is not null or new.call_id is not null then
    raise exception 'Solange deine Anfrage offen ist, gehen nur Textnachrichten.';
  end if;
  select count(*) into n from public.messages where room_id = new.room_id;
  if n >= 5 then raise exception 'Höchstens 5 Nachrichten, bis deine Anfrage angenommen wird.'; end if;
  update public.chat_requests set updated_at = now() where id = q.id;   -- Live-Update für die angefragte Person
  return new;
end $$;
revoke all on function public.messages_dm_guard() from public, anon, authenticated;
drop trigger if exists messages_dm_guard on public.messages;
create trigger messages_dm_guard before insert on public.messages
  for each row execute function public.messages_dm_guard();

-- Gruppen: Wer blockiert wurde, kann die blockierende Person nicht hinzufügen (still übersprungen, z. B. beim
-- Erstellen einer Gruppe mit mehreren Leuten). Site-Admins sind ausgenommen.
create or replace function public.room_members_block_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or new.user_id = auth.uid() then return new; end if;
  if exists (select 1 from public.rooms where id = new.room_id and kind = 'group')
     and exists (select 1 from public.user_blocks where blocker = new.user_id and blocked = auth.uid())
     and not public.is_site_admin() then
    return null;
  end if;
  return new;
end $$;
revoke all on function public.room_members_block_guard() from public, anon, authenticated;
drop trigger if exists room_members_block_guard on public.room_members;
create trigger room_members_block_guard before insert on public.room_members
  for each row execute function public.room_members_block_guard();

-- Mitglied hinzufügen (wie supabase.sql) mit klarer Meldung statt stillem Überspringen
create or replace function public.add_member(p_room uuid, p_username text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins dürfen Mitglieder hinzufügen'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group') then raise exception 'Keine Gruppe'; end if;
  select id into uid from public.profiles where lower(username) = lower(trim(p_username));
  if uid is null then raise exception 'Nutzer nicht gefunden'; end if;
  if exists (select 1 from public.user_blocks where blocker = uid and blocked = auth.uid()) and not public.is_site_admin() then
    raise exception 'Diese Person kann nicht von dir hinzugefügt werden.';
  end if;
  insert into public.room_members (room_id, user_id) values (p_room, uid) on conflict do nothing;
end $$;
revoke all on function public.add_member(uuid, text) from public, anon;
grant execute on function public.add_member(uuid, text) to authenticated;

-- Hat p_user mich blockiert? (für die Zugriffsregel unten; die Tabelle selbst zeigt nur eigene Blockierungen)
create or replace function public.has_blocked_me(p_user uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.user_blocks where blocker = p_user and blocked = auth.uid());
$$;
revoke all on function public.has_blocked_me(uuid) from public, anon;
grant execute on function public.has_blocked_me(uuid) to authenticated;

-- Online-Status: wer mich blockiert hat, sieht mein „zuletzt online“ nicht (wie migration-20, plus Blockieren)
drop policy if exists user_seen_read on public.user_seen;
create policy user_seen_read on public.user_seen for select to authenticated using (
  user_id = auth.uid()
  or (not hidden
      and not exists (select 1 from public.profiles p where p.id = user_seen.user_id and p.banned_at is not null)
      and not public.has_blocked_me(user_seen.user_id))
);

-- ---------- Eigene Daten: wie migration-21, zusätzlich Privatsphäre, Blockierte, Anfragen, stumme Chats ----------
create or replace function public.export_my_data()
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  return jsonb_build_object(
    'erstellt_am', now(),
    'konto', (select jsonb_build_object('id', u.id, 'email', u.email, 'registriert', u.created_at) from auth.users u where u.id = me),
    'profil', (select to_jsonb(p) from public.profiles p where p.id = me),
    'online_status', (select jsonb_build_object('zuletzt_online', s.last_seen, 'verborgen', s.hidden) from public.user_seen s where s.user_id = me),
    'privatsphaere', jsonb_build_object('wer_darf_schreiben', coalesce((select dm_policy from public.privacy_settings where user_id = me), 'all')),
    'blockiert', coalesce((select jsonb_agg(jsonb_build_object('nutzer', p.username, 'seit', b.created_at)) from public.user_blocks b join public.profiles p on p.id = b.blocked where b.blocker = me), '[]'),
    'chat_anfragen', coalesce((select jsonb_agg(jsonb_build_object('von', pf.username, 'an', pt.username, 'status', q.status, 'gestellt', q.created_at, 'entschieden', q.decided_at))
                        from public.chat_requests q join public.profiles pf on pf.id = q.from_user join public.profiles pt on pt.id = q.to_user
                       where q.from_user = me or q.to_user = me), '[]'),
    'zustimmungen', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.accepted_at) from public.legal_consents c where c.user_id = me), '[]'),
    'chats', coalesce((select jsonb_agg(jsonb_build_object('room_id', r.id, 'art', r.kind, 'name', r.name, 'rolle', m.role, 'beigetreten', m.joined_at, 'stumm', m.muted))
                        from public.room_members m join public.rooms r on r.id = m.room_id where m.user_id = me), '[]'),
    'nachrichten', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'room_id', x.room_id, 'text', x.body, 'gesendet', x.created_at,
                        'bearbeitet', x.edited_at, 'medien_typ', x.media_type, 'medien', coalesce(x.media, to_jsonb(x.media_path)), 'antwort_auf', x.reply_to) order by x.created_at)
                        from public.messages x where x.user_id = me), '[]'),
    'reaktionen', coalesce((select jsonb_agg(jsonb_build_object('nachricht', r.message_id, 'emoji', r.emoji)) from public.reactions r where r.user_id = me), '[]'),
    'umfrage_stimmen', coalesce((select jsonb_agg(to_jsonb(v) - 'user_id') from public.poll_votes v where v.user_id = me), '[]'),
    'admin_fragen', coalesce((select jsonb_agg(jsonb_build_object('frage', q.title, 'art', q.kind, 'auswahl', a.choice, 'text', a.answer_text, 'sterne', a.stars, 'am', a.answered_at) order by a.answered_at)
                        from public.site_question_answers a join public.site_questions q on q.id = a.question_id where a.user_id = me), '[]'),
    'sounds', coalesce((select jsonb_agg(to_jsonb(s)) from public.sounds s where s.created_by = me), '[]'),
    'sound_favoriten', coalesce((select jsonb_agg(f.sound_id) from public.sound_favorites f where f.user_id = me), '[]'),
    'videos', coalesce((select jsonb_agg(to_jsonb(v)) from public.videos v where v.user_id = me), '[]'),
    'video_kommentare', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id') from public.video_comments c where c.user_id = me), '[]'),
    'video_likes', coalesce((select jsonb_agg(l.video_id) from public.video_likes l where l.user_id = me), '[]'),
    'video_gespeichert', coalesce((select jsonb_agg(s.video_id) from public.video_saves s where s.user_id = me), '[]'),
    'spiele', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'art', g.kind, 'status', g.status, 'gewinner', g.winner, 'erstellt', g.created_at))
                        from public.games g where g.player_x = me or g.player_o = me), '[]'),
    'schach_wertung', (select to_jsonb(c) - 'user_id' from public.chess_ratings c where c.user_id = me),
    'anrufe', coalesce((select jsonb_agg(jsonb_build_object('anruf', c.call_id, 'beigetreten', c.joined_at, 'verlassen', c.left_at)) from public.call_participants c where c.user_id = me), '[]'),
    'push_geraete', (select count(*) from public.push_subscriptions s where s.user_id = me),
    'meine_meldungen', coalesce((select jsonb_agg(jsonb_build_object('art', r.kind, 'grund', r.reason, 'am', r.created_at)) from public.reports r where r.reporter_id = me), '[]')
  );
end $$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- Supabase/PostgREST: neue Funktionen sofort bekannt machen
notify pgrst, 'reload schema';
