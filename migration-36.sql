-- ============================================================
-- migration-36.sql: Anzeigename mit Emoji, Leerzeichen und Sonderzeichen, getrennter Anmeldename
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Voraussetzung: migration-7.sql bis migration-24.sql (vor allem 5, 22 und 23).
--
-- Bisher war profiles.username beides: der Name, den alle sehen, und der Name zum Anmelden. Ab jetzt:
--   Anzeigename  = profiles.username (wie bisher überall angezeigt, erwähnt und gesucht).
--                  2 bis 24 Zeichen (ein Emoji zählt als ein Zeichen), Emoji, Leerzeichen, Umlaute und Sonderzeichen
--                  erlaubt. Nicht erlaubt: @, Zeilenumbrüche, unsichtbare Steuer- und Richtungszeichen. Mehrere
--                  Leerzeichen hintereinander werden zu einem. Eindeutig ohne Groß-/Kleinschreibung, wie bisher.
--   Anmeldename  = neue Tabelle login_names. Strenge Regeln wie bisher (3 bis 20 Zeichen, A-Z a-z 0-9 _ . -), eindeutig.
--                  Jedes bestehende Konto bekommt seinen jetzigen Namen als Anmeldenamen: am Anmelden ändert sich nichts.
--                  Neue Konten bekommen den Namen aus der Registrierung. Sieht nur die Person selbst (und der Site-Admin).
--
-- Neu:
--   display_name_clean(name)     Anzeigename prüfen und aufräumen (wirft eine deutsche Fehlermeldung)
--   login_name_free(name)        anon: ist ein Anmeldename frei? (für die Registrierung; prüft auch die Anzeigenamen,
--                                 weil der Anmeldename bei der Registrierung zugleich der erste Anzeigename ist)
--   my_login_name()              eigener Anmeldename
--   set_login_name(name)         eigenen Anmeldenamen ändern (einmal alle 24 Stunden)
--   admin_login_name(user)       Site-Admin: Anmeldename einer Person
-- Geändert:
--   set_username, admin_set_username    neue Regeln für den Anzeigenamen
--   login_email, reset_password_with_code  suchen den Anmeldenamen statt des Anzeigenamens
--   admin_reset_password                liefert zusätzlich den Anmeldenamen (login), damit der Admin ihn weitergeben kann
-- ============================================================

-- ---------- Anmeldenamen ----------
create table if not exists public.login_names (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  name       text not null check (name ~ '^[A-Za-z0-9_.-]{3,20}$'),
  changed_at timestamptz
);
create unique index if not exists login_names_lower_key on public.login_names (lower(name));
alter table public.login_names enable row level security;
revoke all on public.login_names from public, anon, authenticated;   -- nur die Funktionen hier lesen und schreiben

-- Freien Anmeldenamen aus einem Wunsch machen (ungültige Zeichen raus, bei Bedarf Zahl anhängen)
create or replace function public.login_name_pick(p_want text, p_user uuid)
returns text language plpgsql volatile set search_path = public as $$
declare base text; cand text; i int := 1;
begin
  base := left(regexp_replace(coalesce(p_want, ''), '[^A-Za-z0-9_.-]', '', 'g'), 16);
  if char_length(base) < 3 then base := 'user' || substr(replace(p_user::text, '-', ''), 1, 6); end if;
  cand := base;
  while exists (select 1 from public.login_names where lower(name) = lower(cand) and user_id <> p_user) loop
    i := i + 1; cand := left(base, 20 - char_length(i::text)) || i;
  end loop;
  return cand;
end $$;
revoke all on function public.login_name_pick(text, uuid) from public, anon, authenticated;

-- Alle bestehenden Konten: Anmeldename = jetziger Name (Kollisionen nur bei alten Dubletten, die bekommen eine Zahl)
do $$
declare p record;
begin
  for p in select id, username from public.profiles pr
            where not exists (select 1 from public.login_names l where l.user_id = pr.id) order by created_at, id loop
    insert into public.login_names (user_id, name) values (p.id, public.login_name_pick(p.username, p.id));
  end loop;
end $$;

-- Neue Konten (handle_new_user legt das Profil an): Anmeldename aus dem Registrierungsnamen
create or replace function public.profiles_login_name()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.login_names where user_id = new.id) then
    if new.username !~ '^[A-Za-z0-9_.-]{3,20}$' then
      insert into public.login_names (user_id, name) values (new.id, public.login_name_pick(new.username, new.id));
    else
      begin
        insert into public.login_names (user_id, name) values (new.id, new.username);
      exception when unique_violation then
        raise exception 'Benutzername ist schon vergeben';
      end;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.profiles_login_name() from public, anon, authenticated;
drop trigger if exists profiles_login_name on public.profiles;
create trigger profiles_login_name after insert on public.profiles for each row execute function public.profiles_login_name();

-- ---------- Anzeigename ----------
-- Alte Prüfung aus supabase.sql (nur A-Z a-z 0-9 _ . -, 3 bis 20) entfernen, egal wie sie heißt
do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.profiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%username%' loop
    execute format('alter table public.profiles drop constraint %I', c);
  end loop;
end $$;
alter table public.profiles add constraint profiles_username_len check (char_length(username) between 1 and 64);

-- Sichtbare Länge: ein Emoji aus mehreren Teilen (Hautfarbe, Familie, Variante, Tasten-Emoji, Akzente) zählt als eins
create or replace function public.display_name_len(p text)
returns int language sql immutable set search_path = public as $$
  select char_length(regexp_replace(coalesce(p, ''), '‍.|[︀-️⃣̀-ͯ\U0001F3FB-\U0001F3FF\U000E0020-\U000E007F]', '', 'g'));
$$;

create or replace function public.display_name_clean(p text)
returns text language plpgsql immutable set search_path = public as $$
declare nm text; n int;
begin
  -- Leerraum jeder Art (auch geschützte und breite Leerzeichen) zu einem normalen Leerzeichen, außen weg
  nm := regexp_replace(coalesce(p, ''), '[\s   -     　]+', ' ', 'g');
  nm := regexp_replace(nm, '^ +| +$', '', 'g');
  if nm ~ '[\u0001-\u001F\u007F-\u009F­​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]' then
    raise exception 'Name darf keine unsichtbaren Zeichen enthalten';
  end if;
  if position('@' in nm) > 0 then raise exception 'Name darf kein @ enthalten (das ist für Erwähnungen)'; end if;
  n := public.display_name_len(nm);
  if n < 2 or n > 24 or char_length(nm) > 64 then raise exception 'Name muss 2 bis 24 Zeichen lang sein'; end if;
  return nm;
end $$;
grant execute on function public.display_name_len(text) to authenticated;
grant execute on function public.display_name_clean(text) to authenticated;
revoke all on function public.display_name_len(text) from public, anon;
revoke all on function public.display_name_clean(text) from public, anon;

-- Eigenen Anzeigenamen ändern (einmal alle 24 Stunden, wie bisher)
create or replace function public.set_username(p_name text)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nm text; p public.profiles; left_h int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  nm := public.display_name_clean(p_name);
  select * into p from public.profiles where id = me for update;
  if not found then raise exception 'Profil nicht gefunden'; end if;
  if p.username = nm then return p; end if;   -- unverändert: die Sperre startet nicht
  if p.username_changed_at is not null and p.username_changed_at > now() - interval '24 hours' then
    left_h := ceil(extract(epoch from (p.username_changed_at + interval '24 hours' - now())) / 3600)::int;
    raise exception 'Du kannst deinen Namen erst in % % wieder ändern', left_h, case when left_h = 1 then 'Stunde' else 'Stunden' end;
  end if;
  if exists (select 1 from public.profiles where lower(username) = lower(nm) and id <> me) then
    raise exception 'Name ist schon vergeben';
  end if;
  begin
    update public.profiles set username = nm, username_changed_at = now() where id = me returning * into p;
  exception when unique_violation then
    raise exception 'Name ist schon vergeben';
  end;
  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('username', nm)
   where id = me;
  return p;
end $$;
revoke all on function public.set_username(text) from public, anon;
grant execute on function public.set_username(text) to authenticated;

create or replace function public.admin_set_username(p_user uuid, p_name text)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare nm text; old text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select username into old from public.profiles where id = p_user for update;
  if old is null then raise exception 'Nutzer nicht gefunden'; end if;
  nm := public.display_name_clean(p_name);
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
revoke all on function public.admin_set_username(uuid, text) from public, anon;
grant execute on function public.admin_set_username(uuid, text) to authenticated;

-- ---------- Anmeldename: prüfen, ansehen, ändern ----------
create or replace function public.login_name_free(p text)
returns boolean language sql security definer stable set search_path = public as $$
  select not exists (select 1 from public.login_names where lower(name) = lower(trim(coalesce(p, ''))))
     and not exists (select 1 from public.profiles where lower(username) = lower(trim(coalesce(p, ''))));
$$;
revoke all on function public.login_name_free(text) from public;
grant execute on function public.login_name_free(text) to anon, authenticated;

create or replace function public.my_login_name()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object('name', name, 'changed_at', changed_at) from public.login_names where user_id = auth.uid();
$$;
revoke all on function public.my_login_name() from public, anon;
grant execute on function public.my_login_name() to authenticated;

create or replace function public.set_login_name(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nm text := trim(coalesce(p_name, '')); r public.login_names; left_h int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if char_length(nm) < 3 or char_length(nm) > 20 then raise exception 'Benutzername muss 3 bis 20 Zeichen lang sein'; end if;
  if nm !~ '^[A-Za-z0-9_.-]+$' then
    raise exception 'Benutzername darf nur Buchstaben, Zahlen, _ . - enthalten (keine Leerzeichen, Umlaute oder Emoji)';
  end if;
  select * into r from public.login_names where user_id = me for update;
  if not found then raise exception 'Profil nicht gefunden'; end if;
  if r.name = nm then return jsonb_build_object('name', nm, 'changed_at', r.changed_at); end if;
  if r.changed_at is not null and r.changed_at > now() - interval '24 hours' then
    left_h := ceil(extract(epoch from (r.changed_at + interval '24 hours' - now())) / 3600)::int;
    raise exception 'Du kannst deinen Benutzernamen erst in % % wieder ändern', left_h, case when left_h = 1 then 'Stunde' else 'Stunden' end;
  end if;
  if exists (select 1 from public.login_names where lower(name) = lower(nm) and user_id <> me) then
    raise exception 'Benutzername ist schon vergeben';
  end if;
  begin
    update public.login_names set name = nm, changed_at = now() where user_id = me returning * into r;
  exception when unique_violation then
    raise exception 'Benutzername ist schon vergeben';
  end;
  return jsonb_build_object('name', r.name, 'changed_at', r.changed_at);
end $$;
revoke all on function public.set_login_name(text) from public, anon;
grant execute on function public.set_login_name(text) to authenticated;

create or replace function public.admin_login_name(p_user uuid)
returns text language plpgsql security definer stable set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  return (select name from public.login_names where user_id = p_user);
end $$;
revoke all on function public.admin_login_name(uuid) from public, anon;
grant execute on function public.admin_login_name(uuid) to authenticated;

-- ---------- Anmelden (migration-23) mit dem Anmeldenamen ----------
create or replace function public.login_email(p_username text)
returns text language plpgsql security definer stable set search_path = public, auth as $$
declare e text;
begin
  select u.email into e from public.login_names l join auth.users u on u.id = l.user_id
   where lower(l.name) = lower(trim(coalesce(p_username, '')));
  if not found then return null; end if;
  if public.login_is_internal(e) then return e; end if;
  return 'email';
end $$;
revoke all on function public.login_email(text) from public;
grant execute on function public.login_email(text) to anon, authenticated;

create or replace function public.reset_password_with_code(p_username text, p_code text, p_password text, p_domain text)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare uid uuid; r public.login_recovery; c text; mins int; mail text; nc text;
begin
  if p_password is null or char_length(p_password) < 6 then return jsonb_build_object('ok', false, 'error', 'Das neue Passwort braucht mindestens 6 Zeichen.'); end if;
  if octet_length(p_password) > 72 then return jsonb_build_object('ok', false, 'error', 'Das neue Passwort ist zu lang (höchstens 72 Zeichen).'); end if;
  perform public.login_check_domain(p_domain);
  select user_id into uid from public.login_names where lower(name) = lower(trim(coalesce(p_username, '')));
  if uid is not null then select * into r from public.login_recovery where user_id = uid for update; end if;
  if r.user_id is null then return jsonb_build_object('ok', false, 'error', 'Benutzername oder Code stimmt nicht.'); end if;
  if r.locked_until is not null and r.locked_until > now() then
    mins := greatest(1, ceil(extract(epoch from r.locked_until - now()) / 60)::int);
    return jsonb_build_object('ok', false, 'error', format('Zu viele falsche Versuche. Probier es in %s Minute%s wieder.', mins, case when mins = 1 then '' else 'n' end));
  end if;
  c := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if char_length(c) <> 16 or extensions.crypt(c, r.code_hash) <> r.code_hash then
    update public.login_recovery
       set fails = case when r.fails + 1 >= 5 then 0 else r.fails + 1 end,
           locked_until = case when r.fails + 1 >= 5 then now() + interval '15 minutes' else null end
     where user_id = uid;
    return jsonb_build_object('ok', false, 'error', 'Benutzername oder Code stimmt nicht.');
  end if;
  perform public.login_set_password(uid, p_password);
  mail := public.login_make_internal(uid, p_domain);
  perform public.login_end_sessions(uid);
  nc := public.login_store_code(uid);   -- alter Code ist verbraucht
  return jsonb_build_object('ok', true, 'email', mail, 'code', nc);
end $$;
revoke all on function public.reset_password_with_code(text, text, text, text) from public;
grant execute on function public.reset_password_with_code(text, text, text, text) to anon, authenticated;

create or replace function public.admin_reset_password(p_user uuid, p_domain text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; ln text; pw text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select username into nm from public.profiles where id = p_user;
  if nm is null then raise exception 'Nutzer nicht gefunden'; end if;
  if p_user = auth.uid() then raise exception 'Dein eigenes Passwort änderst du unter Einstellungen → Passwort ändern'; end if;
  select name into ln from public.login_names where user_id = p_user;
  pw := public.login_random(4, 'abcdefghjkmnpqrstuvwxyz') || '-' || public.login_random(4, 'abcdefghjkmnpqrstuvwxyz') || '-' || public.login_random(2, '23456789');
  perform public.login_set_password(p_user, pw);
  perform public.login_make_internal(p_user, p_domain);
  perform public.login_end_sessions(p_user);
  perform public.admin_log('reset_password', 'user', p_user::text, jsonb_build_object('username', nm));
  return jsonb_build_object('username', nm, 'login', coalesce(ln, nm), 'password', pw);
end $$;
revoke all on function public.admin_reset_password(uuid, text) from public, anon;
grant execute on function public.admin_reset_password(uuid, text) to authenticated;
