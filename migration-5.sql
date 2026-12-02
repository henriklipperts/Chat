-- ============================================================
-- Chat · Migration 5
-- Anzeigenamen (profiles.username) nachträglich ändern.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql wurden schon ausgeführt.
--
-- Regeln für Namen (identisch zur Registrierung in supabase.sql und app.js):
--   3 bis 20 Zeichen, nur Buchstaben A-Z a-z, Zahlen, _ . -
--   eindeutig, ohne Beachtung der Groß-/Kleinschreibung (wie username_free)
-- ============================================================

-- Zeitpunkt der letzten Namensänderung (für die Sperre "einmal alle 24 Stunden")
alter table public.profiles add column if not exists username_changed_at timestamptz;

-- Clients dürfen username und username_changed_at nie direkt ändern, nur über set_username
-- (Absicherung: migration-2.sql erlaubt Updates nur auf color, status, avatar_path)
revoke update (username, username_changed_at) on public.profiles from authenticated, anon;

-- Eindeutigkeit ohne Beachtung der Groß-/Kleinschreibung auch in der Datenbank.
-- Der bisherige unique-Constraint unterscheidet "Anna" und "anna". Der Index wird nur angelegt,
-- wenn es noch keine solchen Dubletten gibt; sonst wird er übersprungen (Warnung).
do $$ begin
  if exists (select 1 from public.profiles group by lower(username) having count(*) > 1) then
    raise warning 'Index profiles_username_lower_key uebersprungen: es gibt Namen, die sich nur in Gross-/Kleinschreibung unterscheiden. Abfrage zum Finden: select lower(username), count(*) from public.profiles group by 1 having count(*) > 1;';
  else
    create unique index if not exists profiles_username_lower_key on public.profiles (lower(username));
  end if;
end $$;

-- ---------- Name ändern ----------
create or replace function public.set_username(p_name text)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  nm text;
  p public.profiles;
  left_h int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;

  nm := regexp_replace(coalesce(p_name, ''), '^\s+|\s+$', '', 'g');
  if char_length(nm) < 3 or char_length(nm) > 20 then
    raise exception 'Name muss 3 bis 20 Zeichen lang sein';
  end if;
  if nm !~ '^[A-Za-z0-9_.-]+$' then
    raise exception 'Name darf nur Buchstaben, Zahlen, _ . - enthalten (keine Leerzeichen oder Umlaute)';
  end if;

  select * into p from public.profiles where id = me for update;
  if not found then raise exception 'Profil nicht gefunden'; end if;

  if p.username = nm then return p; end if;   -- unverändert: nichts tun, die Sperre startet nicht

  if p.username_changed_at is not null and p.username_changed_at > now() - interval '24 hours' then
    left_h := ceil(extract(epoch from (p.username_changed_at + interval '24 hours' - now())) / 3600)::int;
    raise exception 'Du kannst deinen Namen erst in % % wieder ändern', left_h, case when left_h = 1 then 'Stunde' else 'Stunden' end;
  end if;

  -- Namen anderer Nutzer, ohne Beachtung der Groß-/Kleinschreibung. Der eigene Name zählt nicht
  -- (so kann man auch nur die Schreibweise ändern, z. B. "henrik" zu "Henrik").
  if exists (select 1 from public.profiles where lower(username) = lower(nm) and id <> me) then
    raise exception 'Name ist schon vergeben';
  end if;

  begin
    update public.profiles set username = nm, username_changed_at = now() where id = me returning * into p;
  exception when unique_violation then
    raise exception 'Name ist schon vergeben';
  end;

  -- Registrierungsdaten mitführen, damit beides übereinstimmt
  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('username', nm)
   where id = me;

  return p;
end $$;
revoke all on function public.set_username(text) from public, anon;
grant execute on function public.set_username(text) to authenticated;
