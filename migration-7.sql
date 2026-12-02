-- ============================================================
-- Chat · Migration 7
-- Admin-Bereich für den Betreiber (Site-Admin): Statistiken, Listen,
-- schreibgeschützte Lese-Ansicht für Gruppen, Moderation, Sperren, Protokoll.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-5.sql wurden schon ausgeführt (migration-6.sql ist dafür nicht nötig).
--
-- Sicherheitsregeln:
--   * Admin-Zugang hängt an der Nutzer-ID in public.site_admins (nie an einer E-Mail-Adresse).
--     Diese Datei trägt niemanden ein. Eintragen: siehe README, Abschnitt "Admin-Bereich".
--   * Der Site-Admin bekommt KEINE zusätzliche Lese-Policy auf messages, rooms, room_members,
--     reactions oder room_pins. Alles läuft über die security-definer-Funktionen admin_*,
--     die als Erstes is_site_admin() prüfen.
--   * Privatchats (rooms.kind = 'dm'): nur Metadaten (Teilnehmer, Anzahlen, Zeitpunkte).
--     Nie Text, Vorschau, Medien oder Dateinamen. admin_get_messages wirft bei DMs immer eine Exception.
--   * Medien in Gruppen: eng begrenzte Storage-Policy nur für Site-Admins und nur für Ordner
--     (<raum-id>/…) von Gruppenräumen. DM-Ordner sind nie erreichbar.
-- ============================================================

-- ---------- Tabellen ----------
create table if not exists public.site_admins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.site_admins enable row level security;   -- keine Policies: kein direkter Zugriff
revoke all on public.site_admins from anon, authenticated;

create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created on public.admin_audit_log(created_at desc);
alter table public.admin_audit_log enable row level security;   -- keine Policies: nur über admin_get_audit_log
revoke all on public.admin_audit_log from anon, authenticated;

-- Sperrgrund: eigene Tabelle statt einer Spalte in profiles, weil profiles für alle
-- angemeldeten Nutzer lesbar ist (der Grund soll nur für Admins sichtbar sein).
create table if not exists public.user_bans (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 500),
  banned_by uuid references public.profiles(id) on delete set null,
  banned_at timestamptz not null default now()
);
alter table public.user_bans enable row level security;
revoke all on public.user_bans from anon, authenticated;

-- Vom Admin gelöschte Gruppen (nur IDs). Damit darf der Admin danach die Mediendateien
-- dieser Gruppe aus dem Speicher entfernen, obwohl der Raum nicht mehr existiert.
create table if not exists public.admin_deleted_groups (
  room_id uuid primary key,
  deleted_at timestamptz not null default now()
);
alter table public.admin_deleted_groups enable row level security;
revoke all on public.admin_deleted_groups from anon, authenticated;

-- Sperre: sichtbar im Profil (die App zeigt dann das Banner). Nur über admin_set_banned änderbar.
alter table public.profiles add column if not exists banned_at timestamptz;
revoke update (banned_at) on public.profiles from authenticated, anon;

-- ---------- Wer ist Site-Admin? ----------
create or replace function public.is_site_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.site_admins where user_id = auth.uid());
$$;
revoke all on function public.is_site_admin() from public, anon;
grant execute on function public.is_site_admin() to authenticated;

-- Protokoll schreiben (nur intern aus den admin_*-Funktionen)
create or replace function public.admin_log(p_action text, p_target_type text, p_target_id text, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, details)
  values (auth.uid(), p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function public.admin_log(text, text, text, jsonb) from public, anon, authenticated;

-- Suchbegriff für LIKE: Sonderzeichen entschärfen (Eingabe bleibt ein Parameter, kein dynamisches SQL)
create or replace function public.admin_like(p text)
returns text language sql immutable set search_path = public as $$
  select '%' || replace(replace(replace(coalesce(trim(p), ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;
revoke all on function public.admin_like(text) from public, anon, authenticated;

-- ---------- Sperren durchsetzen ----------
create or replace function public.is_banned(p_user uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select p_user is not null and exists (select 1 from public.profiles where id = p_user and banned_at is not null);
$$;
revoke all on function public.is_banned(uuid) from public, anon, authenticated;

-- Ein gesperrter Nutzer darf nicht senden, bearbeiten, reagieren, anpinnen, Räume erstellen,
-- beitreten oder sein Profil ändern. Gilt für direkte Zugriffe UND für alle Funktionen,
-- weil es als Trigger an den Tabellen hängt. Für nicht gesperrte Nutzer ändert sich nichts.
create or replace function public.block_banned_writes()
returns trigger language plpgsql security definer set search_path = public as $$
declare actor uuid := auth.uid();
begin
  if actor is not null and public.is_banned(actor) then
    raise exception 'Dein Konto ist gesperrt';
  end if;
  -- Gesperrte dürfen auch nicht von anderen hinzugefügt werden, und in ihrem Namen wird nichts geschrieben
  if tg_op = 'INSERT' and tg_table_name in ('messages', 'reactions', 'room_members') then
    if public.is_banned((to_jsonb(new)->>'user_id')::uuid) then
      raise exception 'Dieses Konto ist gesperrt';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.block_banned_writes() from public, anon, authenticated;

drop trigger if exists messages_ban_check on public.messages;
create trigger messages_ban_check before insert or update on public.messages
  for each row execute function public.block_banned_writes();
drop trigger if exists reactions_ban_check on public.reactions;
create trigger reactions_ban_check before insert on public.reactions
  for each row execute function public.block_banned_writes();
drop trigger if exists rooms_ban_check on public.rooms;
create trigger rooms_ban_check before insert on public.rooms
  for each row execute function public.block_banned_writes();
drop trigger if exists room_members_ban_check on public.room_members;
create trigger room_members_ban_check before insert on public.room_members
  for each row execute function public.block_banned_writes();
drop trigger if exists room_pins_ban_check on public.room_pins;
create trigger room_pins_ban_check before insert on public.room_pins
  for each row execute function public.block_banned_writes();

-- Profil: nur das eigene Ändern blockieren (der Admin ändert banned_at bei anderen)
create or replace function public.block_banned_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.id = auth.uid() and public.is_banned(auth.uid()) then
    raise exception 'Dein Konto ist gesperrt';
  end if;
  return new;
end $$;
revoke all on function public.block_banned_profile() from public, anon, authenticated;
drop trigger if exists profiles_ban_check on public.profiles;
create trigger profiles_ban_check before update on public.profiles
  for each row execute function public.block_banned_profile();

-- ---------- Medien in Gruppen (Speicher) ----------
-- Pfadschema in chat-media: <raum-id>/<datei>. Erlaubt nur für Site-Admins, nur genau eine Ordnerebene,
-- nur wenn der Raum eine Gruppe ist (oder eine vom Admin gelöschte Gruppe, zum Aufräumen).
create or replace function public.admin_media_allowed(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare f text[]; rid uuid;
begin
  if not public.is_site_admin() then return false; end if;
  f := storage.foldername(p_name);
  if coalesce(array_length(f, 1), 0) <> 1
     or f[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  rid := f[1]::uuid;
  return exists (select 1 from public.rooms where id = rid and kind = 'group')
      or exists (select 1 from public.admin_deleted_groups where room_id = rid);
end $$;
revoke all on function public.admin_media_allowed(text) from public, anon;
grant execute on function public.admin_media_allowed(text) to authenticated;

-- Gruppenbilder (Bucket avatars, groups/<raum-id>/<datei>): Löschen durch den Admin beim Löschen einer Gruppe
create or replace function public.admin_group_avatar_allowed(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare f text[]; rid uuid;
begin
  if not public.is_site_admin() then return false; end if;
  f := storage.foldername(p_name);
  if coalesce(array_length(f, 1), 0) <> 2 or f[1] <> 'groups'
     or f[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  rid := f[2]::uuid;
  return exists (select 1 from public.rooms where id = rid and kind = 'group')
      or exists (select 1 from public.admin_deleted_groups where room_id = rid);
end $$;
revoke all on function public.admin_group_avatar_allowed(text) from public, anon;
grant execute on function public.admin_group_avatar_allowed(text) to authenticated;

drop policy if exists chat_media_admin_select on storage.objects;
create policy chat_media_admin_select on storage.objects for select to authenticated
  using (bucket_id = 'chat-media' and public.admin_media_allowed(name));
drop policy if exists chat_media_admin_delete on storage.objects;
create policy chat_media_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'chat-media' and public.admin_media_allowed(name));
drop policy if exists avatars_admin_group_delete on storage.objects;
create policy avatars_admin_group_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.admin_group_avatar_allowed(name));

-- ---------- Statistiken ----------
-- Tage werden in deutscher Zeit (Europe/Berlin) gezählt.
create or replace function public.admin_stats()
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  today date;
  t0 timestamptz;
  push_n bigint := 0;
  res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  today := (now() at time zone 'Europe/Berlin')::date;
  t0 := today::timestamp at time zone 'Europe/Berlin';
  if to_regclass('public.push_subscriptions') is not null then
    execute 'select count(*) from public.push_subscriptions' into push_n;   -- feste Abfrage, keine Eingaben
  end if;

  select jsonb_build_object(
    'users_total',     (select count(*) from public.profiles),
    'users_today',     (select count(*) from public.profiles where created_at >= t0),
    'users_7d',        (select count(*) from public.profiles where created_at >= now() - interval '7 days'),
    'active_24h',      (select count(distinct user_id) from public.messages where created_at >= now() - interval '24 hours'),
    'active_7d',       (select count(distinct user_id) from public.messages where created_at >= now() - interval '7 days'),
    'banned',          (select count(*) from public.profiles where banned_at is not null),
    'messages_total',  (select count(*) from public.messages),
    'messages_today',  (select count(*) from public.messages where created_at >= t0),
    'messages_7d',     (select count(*) from public.messages where created_at >= now() - interval '7 days'),
    'messages_text',   (select count(*) from public.messages where media_type is null),
    'messages_image',  (select count(*) from public.messages where media_type = 'image'),
    'messages_audio',  (select count(*) from public.messages where media_type = 'audio'),
    'reactions_total', (select count(*) from public.reactions),
    'groups_public',   (select count(*) from public.rooms where kind = 'group' and is_public),
    'groups_private',  (select count(*) from public.rooms where kind = 'group' and not is_public),
    'dms',             (select count(*) from public.rooms where kind = 'dm'),
    'push_devices',    push_n,
    'storage_bytes',   coalesce((select jsonb_object_agg(b, n) from (
                          select bucket_id as b, sum(coalesce((metadata->>'size')::bigint, 0)) as n
                            from storage.objects group by bucket_id) s), '{}'::jsonb),
    'db_bytes',        pg_database_size(current_database()),
    'daily', (
      select jsonb_agg(jsonb_build_object('day', d.day, 'users', coalesce(u.n, 0), 'messages', coalesce(m.n, 0)) order by d.day)
        from (select g::date as day from generate_series(today - 29, today, interval '1 day') g) d
        left join (select (created_at at time zone 'Europe/Berlin')::date as day, count(*) as n
                     from public.profiles where created_at >= t0 - interval '30 days' group by 1) u on u.day = d.day
        left join (select (created_at at time zone 'Europe/Berlin')::date as day, count(*) as n
                     from public.messages where created_at >= t0 - interval '30 days' group by 1) m on m.day = d.day
    ),
    'top_groups', coalesce((
      select jsonb_agg(t order by t.messages_7d desc, t.last_activity desc nulls last) from (
        select r.id, r.name, r.avatar_path,
               (select count(*) from public.messages x where x.room_id = r.id and x.created_at >= now() - interval '7 days') as messages_7d,
               (select max(created_at) from public.messages x where x.room_id = r.id) as last_activity
          from public.rooms r where r.kind = 'group'
         order by 4 desc, 5 desc nulls last limit 5) t), '[]'::jsonb),
    'generated_at', now()
  ) into res;
  return res;
end $$;

-- ---------- Listen ----------
create or replace function public.admin_list_rooms(
  p_kind text default 'group', p_search text default null, p_limit int default 50, p_offset int default 0,
  p_sort text default 'active'
) returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  off int := greatest(coalesce(p_offset, 0), 0);
  pat text := public.admin_like(p_search);
  res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if p_kind is null or p_kind not in ('group', 'dm') then raise exception 'Ungültige Art'; end if;
  if p_sort is null or p_sort not in ('active', 'new', 'members') then raise exception 'Ungültige Sortierung'; end if;

  if p_kind = 'group' then
    with g as (
      select r.id, r.name, r.avatar_path, r.is_public, r.created_at,
             (select count(*) from public.room_members m where m.room_id = r.id) as member_count,
             (select count(*) from public.messages x where x.room_id = r.id) as message_count,
             (select count(*) from public.messages x where x.room_id = r.id and x.created_at >= now() - interval '7 days') as messages_7d,
             coalesce((select max(x.created_at) from public.messages x where x.room_id = r.id), r.created_at) as last_activity,
             case when p.id is null then null else jsonb_build_object('id', p.id, 'username', p.username) end as created_by
        from public.rooms r left join public.profiles p on p.id = r.created_by
       where r.kind = 'group' and (p_search is null or trim(p_search) = '' or r.name ilike pat)
    )
    select jsonb_build_object(
      'total', (select count(*) from g),
      'items', coalesce((select jsonb_agg(to_jsonb(s) - 'o1' - 'o2' order by s.o1 desc, s.o2 desc) from (
          select g.*,
                 case p_sort when 'active' then g.messages_7d when 'members' then g.member_count else extract(epoch from g.created_at)::bigint end as o1,
                 extract(epoch from g.last_activity) as o2
            from g
           order by o1 desc, o2 desc
           limit lim offset off) s), '[]'::jsonb)
    ) into res;
  else
    -- Privatchats: NUR Metadaten. Kein body, keine Vorschau, kein media_path.
    with d as (
      select r.id,
             coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color) order by p.username)
                         from public.room_members m join public.profiles p on p.id = m.user_id where m.room_id = r.id), '[]'::jsonb) as participants,
             (select count(*) from public.messages x where x.room_id = r.id) as message_count,
             (select count(*) from public.messages x where x.room_id = r.id and x.media_type is not null) as media_count,
             (select min(x.created_at) from public.messages x where x.room_id = r.id) as first_activity,
             coalesce((select max(x.created_at) from public.messages x where x.room_id = r.id), r.created_at) as last_activity,
             r.created_at
        from public.rooms r
       where r.kind = 'dm'
         and (p_search is null or trim(p_search) = '' or exists (
              select 1 from public.room_members m join public.profiles p on p.id = m.user_id
               where m.room_id = r.id and p.username ilike pat))
    )
    select jsonb_build_object(
      'total', (select count(*) from d),
      'items', coalesce((select jsonb_agg(to_jsonb(s) order by s.last_activity desc) from (
          select * from d order by last_activity desc limit lim offset off) s), '[]'::jsonb)
    ) into res;
  end if;
  return res;
end $$;

create or replace function public.admin_list_users(p_search text default null, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  off int := greatest(coalesce(p_offset, 0), 0);
  pat text := public.admin_like(p_search);
  res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  with u as (
    select p.id, p.username, p.avatar_path, p.color, p.status, p.created_at,
           (select max(x.created_at) from public.messages x where x.user_id = p.id) as last_active,
           (select count(*) from public.messages x where x.user_id = p.id) as message_count,
           (select count(*) from public.room_members m join public.rooms r on r.id = m.room_id where m.user_id = p.id and r.kind = 'group') as group_count,
           p.banned_at is not null as banned,
           p.banned_at,
           exists (select 1 from public.site_admins a where a.user_id = p.id) as is_site_admin
      from public.profiles p
     where p_search is null or trim(p_search) = '' or p.username ilike pat
  )
  select jsonb_build_object(
    'total', (select count(*) from u),
    'items', coalesce((select jsonb_agg(to_jsonb(s) order by s.last_active desc nulls last, s.created_at desc) from (
        select * from u order by last_active desc nulls last, created_at desc limit lim offset off) s), '[]'::jsonb)
  ) into res;
  return res;
end $$;

-- Details zu einem Nutzer (für das Detail-Sheet): Gruppen, Sperrgrund. Keine E-Mail.
create or replace function public.admin_get_user(p_user uuid)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select jsonb_build_object(
    'id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color, 'status', p.status,
    'created_at', p.created_at, 'banned', p.banned_at is not null, 'banned_at', p.banned_at,
    'ban_reason', (select b.reason from public.user_bans b where b.user_id = p.id),
    'is_site_admin', exists (select 1 from public.site_admins a where a.user_id = p.id),
    'last_active', (select max(x.created_at) from public.messages x where x.user_id = p.id),
    'message_count', (select count(*) from public.messages x where x.user_id = p.id),
    'dm_count', (select count(*) from public.room_members m join public.rooms r on r.id = m.room_id where m.user_id = p.id and r.kind = 'dm'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'avatar_path', r.avatar_path, 'role', m.role, 'is_public', r.is_public) order by r.name)
                          from public.room_members m join public.rooms r on r.id = m.room_id
                         where m.user_id = p.id and r.kind = 'group'), '[]'::jsonb)
  ) into res
  from public.profiles p where p.id = p_user;
  if res is null then raise exception 'Nutzer nicht gefunden'; end if;
  return res;
end $$;

-- ---------- Lese-Ansicht für Gruppen ----------
create or replace function public.admin_get_messages(p_room uuid, p_before timestamptz default null, p_limit int default 50)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  k text;
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  prefix text := p_room::text || '/';
  res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind into k from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Privatchats sind nicht einsehbar'; end if;

  with page as (
    select * from public.messages
     where room_id = p_room and (p_before is null or created_at < p_before)
     order by created_at desc, id desc limit lim
  ), msgs as (
    select m.id, m.user_id, m.body, m.created_at, m.edited_at, m.reply_to,
           m.media_type,
           -- nur Pfade im Ordner dieser Gruppe (eine Nachricht könnte sonst auf eine fremde Datei zeigen)
           case when m.media_path like prefix || '%' then m.media_path end as media_path,
           -- Zitat nur, wenn die zitierte Nachricht in DIESER Gruppe liegt
           (select jsonb_build_object('id', q.id, 'user_id', q.user_id, 'body', left(q.body, 300), 'media_type', q.media_type)
              from public.messages q where q.id = m.reply_to and q.room_id = p_room) as reply,
           coalesce((select jsonb_agg(jsonb_build_object('emoji', x.emoji, 'user_id', x.user_id))
                       from public.reactions x where x.message_id = m.id), '[]'::jsonb) as reactions,
           exists (select 1 from public.room_pins pp where pp.room_id = p_room and pp.message_id = m.id) as pinned
      from page m
  ), pins as (
    select pm.id, pm.user_id, left(pm.body, 300) as body, pm.media_type, pm.created_at, pp.pinned_at
      from public.room_pins pp join public.messages pm on pm.id = pp.message_id and pm.room_id = p_room
     where pp.room_id = p_room
  ), uids as (
    select user_id as id from msgs
    union select (reply->>'user_id')::uuid from msgs where reply is not null
    union select (r->>'user_id')::uuid from msgs, jsonb_array_elements(msgs.reactions) r
    union select user_id from pins
  )
  select jsonb_build_object(
    'room', (select jsonb_build_object('id', r.id, 'name', r.name, 'avatar_path', r.avatar_path, 'is_public', r.is_public, 'created_at', r.created_at,
                                       'member_count', (select count(*) from public.room_members m where m.room_id = r.id))
               from public.rooms r where r.id = p_room),
    'messages', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at, m.id) from msgs m), '[]'::jsonb),
    'pins', coalesce((select jsonb_agg(to_jsonb(p) order by p.pinned_at desc) from pins p), '[]'::jsonb),
    'users', coalesce((select jsonb_object_agg(p.id, jsonb_build_object('id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color))
                         from public.profiles p where p.id in (select id from uids)), '{}'::jsonb),
    'has_more', (select count(*) from page) = lim
  ) into res;
  return res;
end $$;

create or replace function public.admin_get_room_members(p_room uuid)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare k text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind into k from public.rooms where id = p_room;
  if k is null then raise exception 'Raum nicht gefunden'; end if;
  if k = 'dm' then
    return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color) order by p.username)
                       from public.room_members m join public.profiles p on p.id = m.user_id where m.room_id = p_room), '[]'::jsonb);
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color,
                                                        'role', m.role, 'joined_at', m.joined_at, 'banned', p.banned_at is not null)
                                     order by (m.role = 'admin') desc, p.username)
                     from public.room_members m join public.profiles p on p.id = m.user_id where m.room_id = p_room), '[]'::jsonb);
end $$;

-- ---------- Moderation (jede Aktion landet im Protokoll) ----------
create or replace function public.admin_delete_message(p_message bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.messages; k text; path text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into m from public.messages where id = p_message;
  if not found then raise exception 'Nachricht nicht gefunden'; end if;
  select kind into k from public.rooms where id = m.room_id;
  if k is distinct from 'group' then raise exception 'Privatchats sind nicht einsehbar'; end if;
  path := case when m.media_path like m.room_id::text || '/%' then m.media_path end;
  delete from public.messages where id = p_message;
  perform public.admin_log('delete_message', 'message', p_message::text,
    jsonb_build_object('room_id', m.room_id, 'room_name', (select name from public.rooms where id = m.room_id),
                       'author_id', m.user_id, 'author', (select username from public.profiles where id = m.user_id),
                       'created_at', m.created_at, 'media_type', m.media_type));
  return jsonb_build_object('media_path', path);
end $$;

create or replace function public.admin_remove_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare k text; n int;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind into k from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Nur in Gruppen möglich'; end if;
  delete from public.room_members where room_id = p_room and user_id = p_user;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Kein Mitglied dieser Gruppe'; end if;
  perform public.admin_log('remove_member', 'room', p_room::text,
    jsonb_build_object('room_name', (select name from public.rooms where id = p_room),
                       'user_id', p_user, 'username', (select username from public.profiles where id = p_user)));
end $$;

create or replace function public.admin_set_banned(p_user uuid, p_banned boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare rsn text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  if p_banned is null then raise exception 'Ungültiger Wert'; end if;
  if p_banned then
    if p_user = auth.uid() then raise exception 'Du kannst dich nicht selbst sperren'; end if;
    if exists (select 1 from public.site_admins where user_id = p_user) then raise exception 'Site-Admins können nicht gesperrt werden'; end if;
    if rsn is not null and char_length(rsn) > 500 then raise exception 'Grund: höchstens 500 Zeichen'; end if;
    update public.profiles set banned_at = coalesce(banned_at, now()) where id = p_user;
    insert into public.user_bans (user_id, reason, banned_by) values (p_user, rsn, auth.uid())
      on conflict (user_id) do update set reason = excluded.reason, banned_by = excluded.banned_by, banned_at = now();
    update auth.users set banned_until = 'infinity' where id = p_user;
  else
    update public.profiles set banned_at = null where id = p_user;
    delete from public.user_bans where user_id = p_user;
    update auth.users set banned_until = null where id = p_user;
  end if;
  perform public.admin_log(case when p_banned then 'ban_user' else 'unban_user' end, 'user', p_user::text,
    jsonb_build_object('username', (select username from public.profiles where id = p_user), 'reason', case when p_banned then rsn end));
end $$;

create or replace function public.admin_rename_group(p_room uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k text; old text; nm text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind, name into k, old from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Nur Gruppen können umbenannt werden'; end if;
  nm := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  if char_length(nm) < 1 or char_length(nm) > 40 then raise exception 'Gruppenname: 1 bis 40 Zeichen'; end if;
  update public.rooms set name = nm where id = p_room;
  perform public.admin_log('rename_group', 'room', p_room::text, jsonb_build_object('old_name', old, 'new_name', nm));
  return jsonb_build_object('id', p_room, 'name', nm);
end $$;

-- Löscht die Gruppe mit Nachrichten, Reaktionen, Pins, Mitgliedschaften und Einladungslink (per ON DELETE CASCADE).
-- Die Dateien im Speicher löscht danach der Client über die Storage-API (Rückgabe: Pfadlisten),
-- weil Supabase direktes Löschen in storage.objects per SQL nicht zulässt (die Dateien blieben sonst liegen).
create or replace function public.admin_delete_group(p_room uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rooms; media text[]; avs text[]; n_msg bigint; n_mem bigint;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Gruppe nicht gefunden'; end if;
  if r.kind <> 'group' then raise exception 'Nur Gruppen können gelöscht werden'; end if;
  if p_room = '00000000-0000-0000-0000-000000000001' then
    raise exception 'Die Standardgruppe „Allgemein“ kann nicht gelöscht werden (neue Nutzer treten ihr automatisch bei)';
  end if;

  select coalesce(array_agg(distinct p), '{}') into media from (
    select name as p from storage.objects where bucket_id = 'chat-media' and name like p_room::text || '/%'
    union select media_path from public.messages where room_id = p_room and media_path like p_room::text || '/%'
  ) s;
  select coalesce(array_agg(distinct p), '{}') into avs from (
    select name as p from storage.objects where bucket_id = 'avatars' and name like 'groups/' || p_room::text || '/%'
    union select r.avatar_path where r.avatar_path like 'groups/' || p_room::text || '/%'
  ) s;
  select count(*) into n_msg from public.messages where room_id = p_room;
  select count(*) into n_mem from public.room_members where room_id = p_room;

  insert into public.admin_deleted_groups (room_id) values (p_room) on conflict do nothing;
  delete from public.rooms where id = p_room;
  perform public.admin_log('delete_group', 'room', p_room::text,
    jsonb_build_object('name', r.name, 'is_public', r.is_public, 'messages', n_msg, 'members', n_mem, 'files', coalesce(array_length(media, 1), 0)));
  return jsonb_build_object('media_paths', to_jsonb(media), 'avatar_paths', to_jsonb(avs));
end $$;

create or replace function public.admin_get_audit_log(p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  off int := greatest(coalesce(p_offset, 0), 0);
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.admin_audit_log),
    'items', coalesce((select jsonb_agg(to_jsonb(s) order by s.created_at desc, s.id desc) from (
        select l.id, l.admin_id, p.username as admin_name, l.action, l.target_type, l.target_id, l.details, l.created_at
          from public.admin_audit_log l left join public.profiles p on p.id = l.admin_id
         order by l.created_at desc, l.id desc limit lim offset off) s), '[]'::jsonb));
end $$;

-- ---------- Rechte: nur angemeldete Nutzer dürfen aufrufen (die Funktion prüft dann is_site_admin) ----------
revoke all on function public.admin_stats() from public, anon;
grant execute on function public.admin_stats() to authenticated;
revoke all on function public.admin_list_rooms(text, text, int, int, text) from public, anon;
grant execute on function public.admin_list_rooms(text, text, int, int, text) to authenticated;
revoke all on function public.admin_list_users(text, int, int) from public, anon;
grant execute on function public.admin_list_users(text, int, int) to authenticated;
revoke all on function public.admin_get_user(uuid) from public, anon;
grant execute on function public.admin_get_user(uuid) to authenticated;
revoke all on function public.admin_get_messages(uuid, timestamptz, int) from public, anon;
grant execute on function public.admin_get_messages(uuid, timestamptz, int) to authenticated;
revoke all on function public.admin_get_room_members(uuid) from public, anon;
grant execute on function public.admin_get_room_members(uuid) to authenticated;
revoke all on function public.admin_delete_message(bigint) from public, anon;
grant execute on function public.admin_delete_message(bigint) to authenticated;
revoke all on function public.admin_remove_member(uuid, uuid) from public, anon;
grant execute on function public.admin_remove_member(uuid, uuid) to authenticated;
revoke all on function public.admin_set_banned(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_banned(uuid, boolean, text) to authenticated;
revoke all on function public.admin_rename_group(uuid, text) from public, anon;
grant execute on function public.admin_rename_group(uuid, text) to authenticated;
revoke all on function public.admin_delete_group(uuid) from public, anon;
grant execute on function public.admin_delete_group(uuid) to authenticated;
revoke all on function public.admin_get_audit_log(int, int) from public, anon;
grant execute on function public.admin_get_audit_log(int, int) to authenticated;
