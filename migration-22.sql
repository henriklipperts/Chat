-- ============================================================
-- migration-22.sql: Mehr Rechte für den Site-Admin über Nutzer und Gruppen
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Voraussetzung: migration-7.sql bis migration-21.sql.
--
-- Neu (alles nur für Site-Admins, jede Aktion landet im Protokoll admin_audit_log):
--   admin_set_username(user, name)        Namen einer Person ändern (gleiche Regeln wie bei der Registrierung,
--                                          eindeutig ohne Groß-/Kleinschreibung; danach 24 Std. keine eigene Änderung)
--   admin_set_status(user, status)        Status-Text ändern oder löschen (null/leer = löschen)
--   admin_clear_avatar(user)              Profilbild entfernen; liefert die Dateien, die die App danach aus dem
--                                          Speicher löscht (Supabase erlaubt das Löschen von Dateien nur über die Storage-API)
--   admin_clear_group_avatar(room)        Gruppenbild entfernen (Dateien wie oben)
--   admin_add_member(room, user)          Person in eine Gruppe aufnehmen
--   admin_set_member_role(room, user, r)  Gruppen-Admin ernennen oder zurückstufen (mindestens ein Admin bleibt)
--   admin_delete_user_messages(user)      Alle Nachrichten einer Person in GRUPPEN löschen (Privatchats bleiben unberührt)
--   admin_sign_out_user(user)             Auf allen Geräten abmelden: Anmeldungen und Push-Geräte löschen,
--                                          Online-Status zurücksetzen; offene Apps melden sich über profiles.logout_at sofort ab
--
-- Sicherheit: Alle Funktionen sind security definer und prüfen als Erstes is_site_admin().
-- Ausführen dürfen sie nur angemeldete Nutzer (authenticated), nicht anon und nicht PUBLIC.
-- Privatchats bleiben wie bisher privat: keine Funktion hier liest oder löscht Inhalte aus Privatchats.
-- ============================================================

-- Zeitpunkt der letzten Zwangsabmeldung. Für alle lesbar (wie das übrige Profil), aber nur über admin_sign_out_user änderbar.
alter table public.profiles add column if not exists logout_at timestamptz;
revoke update (logout_at) on public.profiles from authenticated, anon;

-- ---------- Speicher: Profilbilder (Bucket avatars, Ordner <nutzer-id>/) darf der Admin löschen ----------
create or replace function public.admin_user_avatar_allowed(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare f text[];
begin
  if not public.is_site_admin() then return false; end if;
  f := storage.foldername(p_name);
  return coalesce(array_length(f, 1), 0) = 1
     and f[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
end $$;
revoke all on function public.admin_user_avatar_allowed(text) from public, anon;
grant execute on function public.admin_user_avatar_allowed(text) to authenticated;

drop policy if exists avatars_admin_user_delete on storage.objects;
create policy avatars_admin_user_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and public.admin_user_avatar_allowed(name));

-- ---------- Name ----------
create or replace function public.admin_set_username(p_user uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare nm text; old text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select username into old from public.profiles where id = p_user for update;
  if old is null then raise exception 'Nutzer nicht gefunden'; end if;
  nm := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  if char_length(nm) < 3 or char_length(nm) > 20 then raise exception 'Name muss 3 bis 20 Zeichen lang sein'; end if;
  if nm !~ '^[A-Za-z0-9_.-]+$' then
    raise exception 'Name darf nur Buchstaben, Zahlen, _ . - enthalten (keine Leerzeichen oder Umlaute)';
  end if;
  if old = nm then return jsonb_build_object('id', p_user, 'username', nm); end if;
  if exists (select 1 from public.profiles where lower(username) = lower(nm) and id <> p_user) then
    raise exception 'Name ist schon vergeben';
  end if;
  begin
    update public.profiles set username = nm, username_changed_at = now() where id = p_user;
  exception when unique_violation then
    raise exception 'Name ist schon vergeben';
  end;
  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('username', nm)
   where id = p_user;
  perform public.admin_log('rename_user', 'user', p_user::text, jsonb_build_object('old_name', old, 'new_name', nm));
  return jsonb_build_object('id', p_user, 'username', nm);
end $$;

-- ---------- Status ----------
create or replace function public.admin_set_status(p_user uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st text := nullif(regexp_replace(coalesce(p_status, ''), '^\s+|\s+$', '', 'g'), ''); old text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  if st is not null and char_length(st) > 60 then raise exception 'Status: höchstens 60 Zeichen'; end if;
  select status into old from public.profiles where id = p_user;
  if old is not distinct from st then return jsonb_build_object('id', p_user, 'status', st); end if;
  update public.profiles set status = st where id = p_user;
  perform public.admin_log(case when st is null then 'clear_status' else 'set_status' end, 'user', p_user::text,
    jsonb_build_object('username', (select username from public.profiles where id = p_user), 'old_status', old, 'new_status', st));
  return jsonb_build_object('id', p_user, 'status', st);
end $$;

-- ---------- Profilbild ----------
create or replace function public.admin_clear_avatar(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old text; paths text[];
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select avatar_path into old from public.profiles where id = p_user;
  if not found then raise exception 'Nutzer nicht gefunden'; end if;
  -- Alle Dateien im eigenen Ordner der Person (aktuelles Bild und liegengebliebene alte)
  select coalesce(array_agg(distinct p), '{}') into paths from (
    select name as p from storage.objects where bucket_id = 'avatars' and name like p_user::text || '/%'
    union select old where old like p_user::text || '/%'
  ) s;
  if old is null and coalesce(array_length(paths, 1), 0) = 0 then raise exception 'Kein Profilbild vorhanden'; end if;
  update public.profiles set avatar_path = null where id = p_user;
  perform public.admin_log('clear_avatar', 'user', p_user::text,
    jsonb_build_object('username', (select username from public.profiles where id = p_user), 'files', coalesce(array_length(paths, 1), 0)));
  return jsonb_build_object('paths', to_jsonb(paths));
end $$;

-- ---------- Gruppenbild ----------
create or replace function public.admin_clear_group_avatar(p_room uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rooms; paths text[];
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into r from public.rooms where id = p_room;
  if not found then raise exception 'Gruppe nicht gefunden'; end if;
  if r.kind <> 'group' then raise exception 'Nur in Gruppen möglich'; end if;
  select coalesce(array_agg(distinct p), '{}') into paths from (
    select name as p from storage.objects where bucket_id = 'avatars' and name like 'groups/' || p_room::text || '/%'
    union select r.avatar_path where r.avatar_path like 'groups/' || p_room::text || '/%'
  ) s;
  if r.avatar_path is null and coalesce(array_length(paths, 1), 0) = 0 then raise exception 'Kein Gruppenbild vorhanden'; end if;
  update public.rooms set avatar_path = null where id = p_room;
  perform public.admin_log('clear_group_avatar', 'room', p_room::text, jsonb_build_object('room_name', r.name));
  return jsonb_build_object('paths', to_jsonb(paths));
end $$;

-- ---------- Gruppen-Mitgliedschaft ----------
create or replace function public.admin_add_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare k text; nm text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind, name into k, nm from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Nur in Gruppen möglich'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  if exists (select 1 from public.room_members where room_id = p_room and user_id = p_user) then raise exception 'Schon Mitglied dieser Gruppe'; end if;
  insert into public.room_members (room_id, user_id) values (p_room, p_user);   -- Sperre prüft der Trigger room_members_ban_check
  perform public.admin_log('add_member', 'room', p_room::text,
    jsonb_build_object('room_name', nm, 'user_id', p_user, 'username', (select username from public.profiles where id = p_user)));
end $$;

create or replace function public.admin_set_member_role(p_room uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare k text; nm text; cur text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if p_role is null or p_role not in ('admin', 'member') then raise exception 'Ungültige Rolle'; end if;
  select kind, name into k, nm from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Nur in Gruppen möglich'; end if;
  select role into cur from public.room_members where room_id = p_room and user_id = p_user for update;
  if cur is null then raise exception 'Kein Mitglied dieser Gruppe'; end if;
  if cur = p_role then return; end if;
  if p_role = 'member' and (select count(*) from public.room_members where room_id = p_room and role = 'admin') <= 1 then
    raise exception 'Es muss mindestens ein Gruppen-Admin bleiben';
  end if;
  update public.room_members set role = p_role where room_id = p_room and user_id = p_user;
  perform public.admin_log(case when p_role = 'admin' then 'make_group_admin' else 'remove_group_admin' end, 'room', p_room::text,
    jsonb_build_object('room_name', nm, 'user_id', p_user, 'username', (select username from public.profiles where id = p_user)));
end $$;

-- ---------- Alle Gruppennachrichten einer Person löschen (z. B. Spam) ----------
-- Nur Gruppen. Liefert die Mediendateien im Ordner der jeweiligen Gruppe, die die App danach aus dem Speicher löscht.
create or replace function public.admin_delete_user_messages(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n bigint; paths text[];
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  with del as (
    delete from public.messages m using public.rooms r
     where r.id = m.room_id and m.user_id = p_user and r.kind = 'group'
    returning m.id, m.room_id, m.media_path, m.media
  )
  select (select count(*) from del),
         (select coalesce(array_agg(distinct p), '{}') from (
            select d.media_path as p from del d where d.media_path like d.room_id::text || '/%'
            union
            select e->>'p' from del d, jsonb_array_elements(case when jsonb_typeof(d.media) = 'array' then d.media else '[]'::jsonb end) e
             where e->>'p' like d.room_id::text || '/%') s)
    into n, paths;
  perform public.admin_log('delete_user_messages', 'user', p_user::text,
    jsonb_build_object('username', (select username from public.profiles where id = p_user), 'messages', n, 'files', coalesce(array_length(paths, 1), 0)));
  return jsonb_build_object('deleted', n, 'media_paths', to_jsonb(paths));
end $$;

-- ---------- Auf allen Geräten abmelden ----------
create or replace function public.admin_sign_out_user(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare sessions_ok boolean := true; n_push bigint := 0;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Nutzer nicht gefunden'; end if;
  if p_user = auth.uid() then raise exception 'Du kannst dich nicht selbst abmelden lassen (nutze „Abmelden“ in den Einstellungen)'; end if;
  update public.profiles set logout_at = now() where id = p_user;
  -- Anmeldungen löschen: ohne Refresh-Token endet jede Sitzung spätestens, wenn das Zugangs-Token abläuft.
  -- Falls Supabase den Zugriff auf auth.sessions nicht erlaubt, reicht logout_at: offene Apps melden sich damit selbst ab.
  begin
    if to_regclass('auth.refresh_tokens') is not null then
      execute 'delete from auth.refresh_tokens where user_id = $1::text' using p_user;
    end if;
    if to_regclass('auth.sessions') is not null then
      execute 'delete from auth.sessions where user_id = $1' using p_user;
    end if;
  exception when others then sessions_ok := false;
  end;
  if to_regclass('public.push_subscriptions') is not null then
    execute 'delete from public.push_subscriptions where user_id = $1' using p_user;
    get diagnostics n_push = row_count;
  end if;
  if to_regclass('public.user_seen') is not null then
    execute 'delete from public.user_seen where user_id = $1' using p_user;
  end if;
  perform public.admin_log('sign_out_user', 'user', p_user::text,
    jsonb_build_object('username', (select username from public.profiles where id = p_user), 'push_devices', n_push, 'sessions_deleted', sessions_ok));
  return jsonb_build_object('sessions_deleted', sessions_ok, 'push_devices', n_push);
end $$;

-- ---------- Detail-Ansicht: zusätzlich Zeitpunkt der letzten Zwangsabmeldung ----------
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
    'group_message_count', (select count(*) from public.messages x join public.rooms r on r.id = x.room_id where x.user_id = p.id and r.kind = 'group'),
    'dm_count', (select count(*) from public.room_members m join public.rooms r on r.id = m.room_id where m.user_id = p.id and r.kind = 'dm'),
    'logout_at', p.logout_at,
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'avatar_path', r.avatar_path, 'role', m.role, 'is_public', r.is_public) order by r.name)
                          from public.room_members m join public.rooms r on r.id = m.room_id
                         where m.user_id = p.id and r.kind = 'group'), '[]'::jsonb)
  ) into res
  from public.profiles p where p.id = p_user;
  if res is null then raise exception 'Nutzer nicht gefunden'; end if;
  return res;
end $$;

-- ---------- Rechte: nur angemeldete Nutzer dürfen aufrufen (die Funktion prüft dann is_site_admin) ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_set_username(uuid, text)', 'public.admin_set_status(uuid, text)', 'public.admin_clear_avatar(uuid)',
    'public.admin_clear_group_avatar(uuid)', 'public.admin_add_member(uuid, uuid)', 'public.admin_set_member_role(uuid, uuid, text)',
    'public.admin_delete_user_messages(uuid)', 'public.admin_sign_out_user(uuid)', 'public.admin_get_user(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
