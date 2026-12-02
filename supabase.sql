-- ============================================================
-- SALON Chat: komplettes Datenbank-Setup für Supabase
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- Tabellen ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[A-Za-z0-9_.-]{3,20}$'),
  color int not null default 40,
  created_at timestamptz not null default now()
);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text,
  kind text not null check (kind in ('group','dm')),
  is_public boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin','member')),
  last_read timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  reply_to bigint references public.messages(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists messages_room_created on public.messages(room_id, created_at desc);

create table if not exists public.reactions (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (char_length(emoji) <= 16),
  primary key (message_id, user_id, emoji)
);

-- ---------- Hilfsfunktionen ----------
create or replace function public.is_member(r uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists(select 1 from public.room_members where room_id = r and user_id = auth.uid());
$$;

create or replace function public.is_room_admin(r uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists(select 1 from public.room_members where room_id = r and user_id = auth.uid() and role = 'admin');
$$;

-- Ist ein Benutzername noch frei? (auch ohne Login aufrufbar, für die Registrierung)
create or replace function public.username_free(p text)
returns boolean language sql security definer stable set search_path = public as $$
  select not exists(select 1 from public.profiles where lower(username) = lower(p));
$$;
grant execute on function public.username_free(text) to anon, authenticated;

-- Standard-Gruppe "Allgemein"
insert into public.rooms (id, name, kind, is_public)
values ('00000000-0000-0000-0000-000000000001', 'Allgemein', 'group', true)
on conflict (id) do nothing;

-- Neuer Account → Profil anlegen und "Allgemein" beitreten
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, color)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'username', 'user' || substr(new.id::text, 1, 6)),
          floor(random() * 360)::int);
  insert into public.room_members (room_id, user_id)
  values ('00000000-0000-0000-0000-000000000001', new.id)
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------- Aktionen (RPC) ----------
create or replace function public.create_group(p_name text, p_public boolean, p_usernames text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; u text;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_name is null or char_length(trim(p_name)) < 2 or char_length(trim(p_name)) > 40 then
    raise exception 'Gruppenname: 2 bis 40 Zeichen';
  end if;
  insert into public.rooms (name, kind, is_public, created_by)
  values (trim(p_name), 'group', coalesce(p_public, false), auth.uid()) returning id into rid;
  insert into public.room_members (room_id, user_id, role) values (rid, auth.uid(), 'admin');
  foreach u in array coalesce(p_usernames, '{}') loop
    insert into public.room_members (room_id, user_id)
    select rid, id from public.profiles where lower(username) = lower(trim(u))
    on conflict do nothing;
  end loop;
  return rid;
end $$;

create or replace function public.start_dm(p_username text)
returns uuid language plpgsql security definer set search_path = public as $$
declare other uuid; rid uuid;
begin
  select id into other from public.profiles where lower(username) = lower(trim(p_username));
  if other is null then raise exception 'Nutzer nicht gefunden'; end if;
  if other = auth.uid() then raise exception 'Das bist du selbst'; end if;
  select r.id into rid from public.rooms r
   where r.kind = 'dm'
     and exists (select 1 from public.room_members m where m.room_id = r.id and m.user_id = auth.uid())
     and exists (select 1 from public.room_members m where m.room_id = r.id and m.user_id = other)
   limit 1;
  if rid is null then
    insert into public.rooms (kind, created_by) values ('dm', auth.uid()) returning id into rid;
    insert into public.room_members (room_id, user_id) values (rid, auth.uid()), (rid, other);
  end if;
  return rid;
end $$;

create or replace function public.join_room(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group' and is_public) then
    raise exception 'Gruppe nicht öffentlich';
  end if;
  insert into public.room_members (room_id, user_id) values (p_room, auth.uid()) on conflict do nothing;
end $$;

create or replace function public.add_member(p_room uuid, p_username text)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins dürfen Mitglieder hinzufügen'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group') then raise exception 'Keine Gruppe'; end if;
  select id into uid from public.profiles where lower(username) = lower(trim(p_username));
  if uid is null then raise exception 'Nutzer nicht gefunden'; end if;
  insert into public.room_members (room_id, user_id) values (p_room, uid) on conflict do nothing;
end $$;

create or replace function public.remove_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins'; end if;
  delete from public.room_members where room_id = p_room and user_id = p_user and user_id <> auth.uid();
end $$;

-- ---------- Sicherheit (Row Level Security) ----------
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;
alter table public.messages enable row level security;
alter table public.reactions enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists rooms_select on public.rooms;
create policy rooms_select on public.rooms for select to authenticated
  using ((kind = 'group' and is_public) or public.is_member(id));

drop policy if exists members_select on public.room_members;
create policy members_select on public.room_members for select to authenticated
  using (user_id = auth.uid() or public.is_member(room_id));
drop policy if exists members_update on public.room_members;
create policy members_update on public.room_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists members_delete on public.room_members;
create policy members_delete on public.room_members for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated using (public.is_member(room_id));
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(room_id));
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated using (user_id = auth.uid());

drop policy if exists reactions_select on public.reactions;
create policy reactions_select on public.reactions for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.room_id)));
drop policy if exists reactions_insert on public.reactions;
create policy reactions_insert on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.messages m where m.id = message_id and public.is_member(m.room_id)));
drop policy if exists reactions_delete on public.reactions;
create policy reactions_delete on public.reactions for delete to authenticated using (user_id = auth.uid());

-- ---------- Live-Updates ----------
do $$ begin
  begin alter publication supabase_realtime add table public.messages; exception when others then null; end;
  begin alter publication supabase_realtime add table public.reactions; exception when others then null; end;
  begin alter publication supabase_realtime add table public.room_members; exception when others then null; end;
end $$;

-- ---------- Zugriffsrechte für die API ----------
grant usage on schema public to anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select on public.rooms to authenticated;
grant select, update, delete on public.room_members to authenticated;
grant select, insert, delete on public.messages to authenticated;
grant select, insert, delete on public.reactions to authenticated;
grant usage, select on all sequences in schema public to authenticated;
