-- ============================================================
-- migration-23.sql: Anmelden nur mit Benutzername und Passwort
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Voraussetzung: migration-7.sql bis migration-22.sql.
--
-- Hintergrund: Supabase Auth braucht für die Passwort-Anmeldung eine E-Mail-Adresse. Neue Konten bekommen deshalb
-- eine interne Kennung der Form  u<32 Hex-Zeichen>@<projekt>.supabase.co  , die niemand sieht und an die nie eine
-- Mail geht. Angemeldet wird mit dem Benutzernamen: die App fragt login_email() nach der Kennung zum Namen.
-- Ältere Konten mit echter E-Mail melden sich ein letztes Mal mit der E-Mail an; die App stellt sie danach mit
-- use_username_login() auf die interne Kennung um (die echte Adresse wird dabei überschrieben).
--
-- Neu:
--   login_email(name)                       anon: interne Kennung zum Benutzernamen ('email' = Konto nutzt noch
--                                            eine echte E-Mail, null = gibt es nicht). Echte Adressen gibt sie nie heraus.
--   use_username_login(domain)              eigenes Konto auf Anmeldung per Benutzername umstellen
--   new_recovery_code()                     neuen Wiederherstellungscode erzeugen (einmal im Klartext zurück, gespeichert
--                                            wird nur ein bcrypt-Hash; der alte Code gilt dann nicht mehr)
--   has_recovery_code()                     ob das eigene Konto einen Code hat
--   reset_password_with_code(name, code, passwort, domain)
--                                            anon: Passwort mit dem Code neu setzen. Nach 5 falschen Codes 15 Minuten
--                                            Pause. Der Code ist danach verbraucht, es gibt einen neuen. Alle anderen
--                                            Geräte werden abgemeldet.
--   admin_reset_password(user, domain)      Site-Admin: vorläufiges Passwort setzen (wird einmal angezeigt), Konto auf
--                                            Benutzername umstellen, überall abmelden; steht im Protokoll
--
-- Sicherheit: Passwörter und Codes werden mit bcrypt (pgcrypto, wie Supabase Auth selbst) gehasht.
-- Die Tabelle login_recovery hat keinerlei Tabellenrechte, nur die Funktionen hier greifen darauf zu.
-- ============================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.login_recovery (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  code_hash    text not null,
  created_at   timestamptz not null default now(),
  fails        int not null default 0,
  locked_until timestamptz
);
alter table public.login_recovery enable row level security;
revoke all on public.login_recovery from public, anon, authenticated;

-- ---------- Hilfsfunktionen (nur intern) ----------
create or replace function public.login_is_internal(p_email text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_email, '') ~ '^u[0-9a-f]{32}@[a-z0-9-]+(\.[a-z0-9-]+)+$';
$$;

create or replace function public.login_check_domain(p_domain text)
returns text language plpgsql immutable set search_path = public as $$
declare d text := lower(trim(coalesce(p_domain, '')));
begin
  if char_length(d) > 100 or d !~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' then raise exception 'Ungültige Anmelde-Domain'; end if;
  return d;
end $$;

-- Eigene oder fremde Anmeldung auf die interne Kennung umstellen (Aufrufer prüfen die Berechtigung)
create or replace function public.login_make_internal(p_user uuid, p_domain text)
returns text language plpgsql security definer set search_path = public, auth as $$
declare cur text; nw text;
begin
  select email into cur from auth.users where id = p_user for update;
  if not found then raise exception 'Nutzer nicht gefunden'; end if;
  if public.login_is_internal(cur) then return cur; end if;
  nw := 'u' || replace(p_user::text, '-', '') || '@' || public.login_check_domain(p_domain);
  update auth.users set email = nw where id = p_user;
  -- Supabase führt die Adresse auch in auth.identities (Anbieter "email"); fehlt die Tabelle, reicht auth.users
  begin
    if to_regclass('auth.identities') is not null then
      execute $q$update auth.identities set identity_data = jsonb_set(coalesce(identity_data, '{}'::jsonb), '{email}', to_jsonb($2::text))
                 where user_id = $1 and provider = 'email'$q$ using p_user, nw;
    end if;
  exception when others then null;
  end;
  return nw;
end $$;

-- Alle Anmeldungen einer Person beenden (wie admin_sign_out_user, ohne Push-Geräte)
create or replace function public.login_end_sessions(p_user uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  update public.profiles set logout_at = date_trunc('second', now()) where id = p_user;
  begin
    if to_regclass('auth.refresh_tokens') is not null then
      execute 'delete from auth.refresh_tokens where user_id = $1::text' using p_user;
    end if;
    if to_regclass('auth.sessions') is not null then
      execute 'delete from auth.sessions where user_id = $1' using p_user;
    end if;
  exception when others then null;
  end;
end $$;

create or replace function public.login_random(p_len int, p_alphabet text)
returns text language plpgsql volatile set search_path = public as $$
declare b bytea := extensions.gen_random_bytes(p_len); s text := ''; n int := char_length(p_alphabet);
begin
  for i in 0 .. p_len - 1 loop s := s || substr(p_alphabet, (get_byte(b, i) % n) + 1, 1); end loop;
  return s;
end $$;

create or replace function public.login_set_password(p_user uuid, p_password text)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if p_password is null or char_length(p_password) < 6 then raise exception 'Passwort: mindestens 6 Zeichen'; end if;
  if octet_length(p_password) > 72 then raise exception 'Passwort: höchstens 72 Zeichen'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf', 10)) where id = p_user;
end $$;

-- Neuer Code: 16 Zeichen ohne leicht verwechselbare (kein 0/O, 1/I/L), angezeigt als XXXX-XXXX-XXXX-XXXX
create or replace function public.login_store_code(p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c text := public.login_random(16, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789');
begin
  insert into public.login_recovery (user_id, code_hash, created_at, fails, locked_until)
  values (p_user, extensions.crypt(c, extensions.gen_salt('bf', 8)), now(), 0, null)
  on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now(), fails = 0, locked_until = null;
  return substr(c, 1, 4) || '-' || substr(c, 5, 4) || '-' || substr(c, 9, 4) || '-' || substr(c, 13, 4);
end $$;

-- ---------- Anmelden mit Benutzername ----------
create or replace function public.login_email(p_username text)
returns text language plpgsql security definer stable set search_path = public, auth as $$
declare e text;
begin
  select u.email into e from public.profiles p join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(coalesce(p_username, '')));
  if not found then return null; end if;
  if public.login_is_internal(e) then return e; end if;
  return 'email';
end $$;

create or replace function public.use_username_login(p_domain text)
returns text language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  return public.login_make_internal(auth.uid(), p_domain);
end $$;

-- ---------- Wiederherstellungscode ----------
create or replace function public.new_recovery_code()
returns text language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  return public.login_store_code(auth.uid());
end $$;

create or replace function public.has_recovery_code()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.login_recovery where user_id = auth.uid());
$$;

-- Fehler kommen als {ok:false, error} zurück statt als Exception: sonst würde der Fehlversuch-Zähler mit zurückgerollt
create or replace function public.reset_password_with_code(p_username text, p_code text, p_password text, p_domain text)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare uid uuid; r public.login_recovery; c text; mins int; mail text; nc text;
begin
  if p_password is null or char_length(p_password) < 6 then return jsonb_build_object('ok', false, 'error', 'Das neue Passwort braucht mindestens 6 Zeichen.'); end if;
  if octet_length(p_password) > 72 then return jsonb_build_object('ok', false, 'error', 'Das neue Passwort ist zu lang (höchstens 72 Zeichen).'); end if;
  perform public.login_check_domain(p_domain);
  select id into uid from public.profiles where lower(username) = lower(trim(coalesce(p_username, '')));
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

-- ---------- Admin: Passwort zurücksetzen ----------
create or replace function public.admin_reset_password(p_user uuid, p_domain text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text; pw text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select username into nm from public.profiles where id = p_user;
  if nm is null then raise exception 'Nutzer nicht gefunden'; end if;
  if p_user = auth.uid() then raise exception 'Dein eigenes Passwort änderst du unter Einstellungen → Passwort ändern'; end if;
  pw := public.login_random(4, 'abcdefghjkmnpqrstuvwxyz') || '-' || public.login_random(4, 'abcdefghjkmnpqrstuvwxyz') || '-' || public.login_random(2, '23456789');
  perform public.login_set_password(p_user, pw);
  perform public.login_make_internal(p_user, p_domain);
  perform public.login_end_sessions(p_user);
  perform public.admin_log('reset_password', 'user', p_user::text, jsonb_build_object('username', nm));
  return jsonb_build_object('username', nm, 'password', pw);
end $$;

-- ---------- Rechte ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.login_is_internal(text)', 'public.login_check_domain(text)', 'public.login_make_internal(uuid, text)',
    'public.login_end_sessions(uuid)', 'public.login_random(int, text)', 'public.login_set_password(uuid, text)',
    'public.login_store_code(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.login_email(text)', 'public.reset_password_with_code(text, text, text, text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.use_username_login(text)', 'public.new_recovery_code()', 'public.has_recovery_code()', 'public.admin_reset_password(uuid, text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
