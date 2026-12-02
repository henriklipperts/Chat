-- ============================================================
-- Chat · Migration 2
-- Bilder, Sprachnachrichten, Bearbeiten, Pins, Einladungslinks,
-- Rollen, Profilbild, Status, Lesebestätigung
-- Einfügen im Supabase SQL Editor und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- ============================================================

-- ---------- Profil: Status und Profilbild ----------
alter table public.profiles add column if not exists status text;
alter table public.profiles drop constraint if exists profiles_status_len;
alter table public.profiles add constraint profiles_status_len check (status is null or char_length(status) <= 60);
alter table public.profiles add column if not exists avatar_path text;

-- Nur diese Felder dürfen Nutzer an ihrem Profil ändern (nicht den Benutzernamen)
revoke update on public.profiles from authenticated;
grant update (color, status, avatar_path) on public.profiles to authenticated;

-- ---------- Nachrichten: Bearbeiten, Bilder, Sprache ----------
alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists media_path text;
alter table public.messages add column if not exists media_type text;
alter table public.messages drop constraint if exists messages_media_type_check;
alter table public.messages add constraint messages_media_type_check check (media_type is null or media_type in ('image','audio'));
alter table public.messages alter column body set default '';
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check
  check (char_length(body) <= 2000 and (char_length(body) > 0 or media_path is not null));

drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_member(room_id));
grant update (body, edited_at) on public.messages to authenticated;

-- ---------- Angepinnte Nachrichten ----------
create table if not exists public.room_pins (
  room_id uuid not null references public.rooms(id) on delete cascade,
  message_id bigint not null references public.messages(id) on delete cascade,
  pinned_by uuid references public.profiles(id) on delete set null,
  pinned_at timestamptz not null default now(),
  primary key (room_id, message_id)
);
alter table public.room_pins enable row level security;
drop policy if exists pins_select on public.room_pins;
create policy pins_select on public.room_pins for select to authenticated using (public.is_member(room_id));
grant select on public.room_pins to authenticated;

create or replace function public.pin_message(p_message bigint, p_pin boolean)
returns void language plpgsql security definer set search_path = public as $$
declare rid uuid; k text;
begin
  select room_id into rid from public.messages where id = p_message;
  if rid is null or not public.is_member(rid) then raise exception 'Nicht erlaubt'; end if;
  select kind into k from public.rooms where id = rid;
  if k = 'group' and not public.is_room_admin(rid) then raise exception 'Nur Admins dürfen Nachrichten anpinnen'; end if;
  if p_pin then
    insert into public.room_pins (room_id, message_id, pinned_by) values (rid, p_message, auth.uid()) on conflict do nothing;
  else
    delete from public.room_pins where room_id = rid and message_id = p_message;
  end if;
end $$;

-- ---------- Einladungslinks und Rollen ----------
create table if not exists public.room_invites (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  code text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
alter table public.room_invites enable row level security;  -- keine Policy: Zugriff nur über Funktionen

create or replace function public.get_invite_code(p_room uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins'; end if;
  if not exists (select 1 from public.rooms where id = p_room and kind = 'group') then raise exception 'Keine Gruppe'; end if;
  insert into public.room_invites (room_id) values (p_room) on conflict do nothing;
  return (select code from public.room_invites where room_id = p_room);
end $$;

create or replace function public.reset_invite_code(p_room uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins'; end if;
  delete from public.room_invites where room_id = p_room;
  insert into public.room_invites (room_id) values (p_room);
  return (select code from public.room_invites where room_id = p_room);
end $$;

create or replace function public.join_by_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select room_id into rid from public.room_invites where code = p_code;
  if rid is null then raise exception 'Link ungültig oder erneuert'; end if;
  insert into public.room_members (room_id, user_id) values (rid, auth.uid()) on conflict do nothing;
  return rid;
end $$;

create or replace function public.set_member_role(p_room uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins'; end if;
  if p_role not in ('admin','member') then raise exception 'Ungültige Rolle'; end if;
  if p_role = 'member' and (select count(*) from public.room_members where room_id = p_room and role = 'admin') <= 1
     and exists (select 1 from public.room_members where room_id = p_room and user_id = p_user and role = 'admin') then
    raise exception 'Es muss mindestens ein Admin bleiben';
  end if;
  update public.room_members set role = p_role where room_id = p_room and user_id = p_user;
end $$;

-- ---------- Datei-Speicher ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('chat-media', 'chat-media', false, 10485760)
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit)
values ('avatars', 'avatars', true, 2097152)
on conflict (id) do nothing;

-- Bilder und Sprachnachrichten: nur Mitglieder des Chats (Ordnername = Raum-ID)
drop policy if exists chat_media_select on storage.objects;
create policy chat_media_select on storage.objects for select to authenticated
  using (bucket_id = 'chat-media' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists chat_media_insert on storage.objects;
create policy chat_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-media' and public.is_member(((storage.foldername(name))[1])::uuid));

-- Profilbilder: jeder darf sehen, jeder ändert nur den eigenen Ordner (Ordnername = Nutzer-ID)
drop policy if exists avatars_insert on storage.objects;
create policy avatars_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists avatars_update on storage.objects;
create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists avatars_delete on storage.objects;
create policy avatars_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- Live-Updates ----------
do $$ begin
  begin alter publication supabase_realtime add table public.room_pins; exception when others then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when others then null; end;
end $$;
