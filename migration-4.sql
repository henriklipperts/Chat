-- ============================================================
-- Chat · Migration 4
-- Gruppenbild und Gruppenname ändern (nur Admins).
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql wurden schon ausgeführt.
-- ============================================================

-- ---------- Gruppenbild ----------
alter table public.rooms add column if not exists avatar_path text;

-- Clients dürfen rooms nie direkt ändern, nur über update_group (Absicherung, falls früher mal vergeben)
revoke update, insert, delete on public.rooms from authenticated, anon;

-- ---------- Gruppe bearbeiten ----------
-- Nur Admins der Gruppe. Name wird getrimmt (1 bis 40 Zeichen). Das Bild muss unter groups/<room_id>/ im Bucket "avatars" liegen.
-- Bei einer Änderung kommt eine Meldung im Chat (normale Nachricht vom ändernden Admin).
create or replace function public.update_group(
  p_room uuid,
  p_name text default null,
  p_avatar_path text default null,
  p_clear_avatar boolean default false
) returns public.rooms
language plpgsql security definer set search_path = public as $$
declare
  r public.rooms;
  old_name text;
  old_avatar text;
  nm text;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;

  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Gruppe nicht gefunden'; end if;
  if r.kind = 'dm' then raise exception 'Privatchats haben keinen Gruppennamen und kein Gruppenbild'; end if;
  if not public.is_room_admin(p_room) then raise exception 'Nur Admins dürfen die Gruppe bearbeiten'; end if;

  old_name := r.name; old_avatar := r.avatar_path;

  if p_name is not null then
    nm := regexp_replace(p_name, '^\s+|\s+$', '', 'g');
    if char_length(nm) < 1 or char_length(nm) > 40 then raise exception 'Gruppenname: 1 bis 40 Zeichen'; end if;
  end if;

  if not p_clear_avatar and p_avatar_path is not null then
    if p_avatar_path !~ ('^groups/' || p_room::text || '/[A-Za-z0-9._-]{1,100}$') then
      raise exception 'Ungültiger Bildpfad';
    end if;
  end if;

  update public.rooms
     set name = coalesce(nm, name),
         avatar_path = case when p_clear_avatar then null when p_avatar_path is not null then p_avatar_path else avatar_path end
   where id = p_room
   returning * into r;

  if nm is not null and nm is distinct from old_name then
    insert into public.messages (room_id, user_id, body)
    values (p_room, auth.uid(), '✏️ hat die Gruppe in „' || nm || '“ umbenannt');
  end if;
  if r.avatar_path is distinct from old_avatar then
    insert into public.messages (room_id, user_id, body)
    values (p_room, auth.uid(), case when r.avatar_path is null then '🖼️ hat das Gruppenbild entfernt' else '🖼️ hat das Gruppenbild geändert' end);
  end if;

  return r;
end $$;
revoke all on function public.update_group(uuid, text, text, boolean) from public, anon;
grant execute on function public.update_group(uuid, text, text, boolean) to authenticated;

-- ---------- Speicher: Gruppenbilder ----------
-- Pfad groups/<room_id>/<datei> im Bucket "avatars": hochladen, überschreiben und löschen nur Admins dieser Gruppe.
-- Lesen bleibt öffentlich (Bucket ist öffentlich). Die Policies für Profilbilder (<user_id>/<datei>) bleiben unverändert.
create or replace function public.is_group_avatar_admin(p_name text)
returns boolean language sql stable set search_path = public, storage as $$
  select case
    when coalesce(array_length(storage.foldername(p_name), 1), 0) = 2
     and (storage.foldername(p_name))[1] = 'groups'
     and (storage.foldername(p_name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.is_room_admin(((storage.foldername(p_name))[2])::uuid)
    else false
  end
$$;

drop policy if exists avatars_group_insert on storage.objects;
create policy avatars_group_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.is_group_avatar_admin(name));
drop policy if exists avatars_group_update on storage.objects;
create policy avatars_group_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and public.is_group_avatar_admin(name))
  with check (bucket_id = 'avatars' and public.is_group_avatar_admin(name));
drop policy if exists avatars_group_delete on storage.objects;
create policy avatars_group_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.is_group_avatar_admin(name));

-- Ohne Lese-Policy kann der Storage beim Überschreiben und Löschen die Zeile nicht sehen (gilt auch für alte Profilbilder).
-- Die Dateien selbst sind ohnehin öffentlich abrufbar.
drop policy if exists avatars_select on storage.objects;
create policy avatars_select on storage.objects for select to authenticated using (bucket_id = 'avatars');

-- ---------- Live-Updates ----------
-- Mitglieder dürfen die rooms-Zeile lesen (Policy rooms_select), daher bekommen sie auch die Änderungen.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rooms') then
    alter publication supabase_realtime add table public.rooms;
  end if;
exception when undefined_object then null;   -- Publication fehlt (nicht Supabase): nichts tun
end $$;
