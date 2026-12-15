-- ============================================================
-- Chat · Migration 39
-- KI-Hilfe im Tab „Schrift“: Aufgabe eintippen oder abfotografieren, Google Gemini schreibt eine Lösung,
-- die man bearbeitet und dann in der eigenen Handschrift ausgibt.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden. Schon geänderte Einstellungen bleiben erhalten.
-- Voraussetzung: migration-7.sql (Admin-Bereich) wurde schon ausgeführt.
--
-- So funktioniert es:
--   * Die App ruft nie direkt Google auf. Sie fragt die Edge Function „schrift-ki“, die den Gemini-Schlüssel
--     (Secret GEMINI_API_KEY) kennt. Der Schlüssel steht weder in der App noch in der Datenbank.
--   * ki_settings: genau eine Zeile. Ein/Aus, Anfragen pro Person und Tag, Gemini-Modell. Ändern nur Site-Admins
--     (Admin-Bereich → Übersicht → „KI im Tab Schrift“).
--   * ki_usage: zählt pro Person und Tag (deutsche Zeit) die Anfragen. Nur Zahlen, keine Aufgaben oder Antworten.
--     Einträge älter als 30 Tage werden automatisch gelöscht.
--   * Beide Tabellen sind gesperrt, es gibt nur die Funktionen unten.
-- ============================================================

create table if not exists public.ki_settings (
  id          boolean primary key default true check (id),     -- genau eine Zeile
  enabled     boolean not null default true,
  daily_limit int not null default 10 check (daily_limit between 0 and 100),
  model       text not null default 'gemini-3.5-flash-lite' check (model ~ '^[a-z0-9][a-z0-9.\-]{2,59}$'),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);
insert into public.ki_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.ki_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day     date not null,
  n       int not null default 0 check (n >= 0),
  primary key (user_id, day)
);
create index if not exists ki_usage_day_idx on public.ki_usage (day);

alter table public.ki_settings enable row level security;
alter table public.ki_usage enable row level security;
revoke all on public.ki_settings, public.ki_usage from public, anon, authenticated;

create or replace function public.ki_today()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'Europe/Berlin')::date
$$;

-- ---------- Für die App: ist die KI an, wie viele Anfragen heute noch? ----------
create or replace function public.ki_status()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'enabled', s.enabled,
    'limit', s.daily_limit,
    'used', coalesce((select u.n from public.ki_usage u where u.user_id = auth.uid() and u.day = public.ki_today()), 0))
  from public.ki_settings s where s.id
$$;

-- ---------- Für die Edge Function (mit dem Anmelde-Token der Person): eine Anfrage abbuchen ----------
-- Gibt das Modell und die übrigen Anfragen zurück oder bricht mit einer deutschen Meldung ab.
create or replace function public.ki_begin()
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s public.ki_settings; used int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  select * into s from public.ki_settings where id;
  if s is null or not s.enabled then raise exception 'KI_AUS: Die KI-Hilfe ist gerade ausgeschaltet.'; end if;
  perform pg_advisory_xact_lock(hashtext('ki:' || me::text));
  select n into used from public.ki_usage where user_id = me and day = public.ki_today();
  if coalesce(used, 0) >= s.daily_limit then
    raise exception 'KI_LIMIT: Du hast heute schon % KI-Anfragen gestellt. Morgen geht es weiter.', s.daily_limit;
  end if;
  insert into public.ki_usage (user_id, day, n) values (me, public.ki_today(), 1)
  on conflict (user_id, day) do update set n = public.ki_usage.n + 1
  returning n into used;
  delete from public.ki_usage where day < public.ki_today() - 30;
  return jsonb_build_object('model', s.model, 'left', s.daily_limit - used, 'limit', s.daily_limit);
end $$;

-- ---------- Nur für die Edge Function (Service-Schlüssel): Anfrage zurückbuchen, wenn Google nicht geantwortet hat ----------
create or replace function public.ki_refund(p_user uuid)
returns void language sql security definer set search_path = public as $$
  update public.ki_usage set n = n - 1 where user_id = p_user and day = public.ki_today() and n > 0
$$;

-- ---------- Admin: Einstellungen und Nutzung ansehen ----------
create or replace function public.admin_ki_get()
returns jsonb language plpgsql security definer stable set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nur für Admins'; end if;
  return (select jsonb_build_object(
    'enabled', s.enabled, 'limit', s.daily_limit, 'model', s.model, 'updated_at', s.updated_at,
    'today', coalesce((select sum(n) from public.ki_usage where day = public.ki_today()), 0),
    'people_today', (select count(*) from public.ki_usage where day = public.ki_today() and n > 0),
    'week', coalesce((select sum(n) from public.ki_usage where day > public.ki_today() - 7), 0),
    'top', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'username', p.username, 'n', u.n) order by u.n desc, p.username)
                     from (select * from public.ki_usage where day = public.ki_today() and n > 0 order by n desc limit 10) u
                     join public.profiles p on p.id = u.user_id), '[]'::jsonb))
    from public.ki_settings s where s.id);
end $$;

-- ---------- Admin: ein-/ausschalten, Limit und Modell setzen (null = unverändert) ----------
create or replace function public.admin_ki_set(p_enabled boolean default null, p_limit int default null, p_model text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old public.ki_settings;
begin
  if not public.is_site_admin() then raise exception 'Nur für Admins'; end if;
  if p_limit is not null and (p_limit < 0 or p_limit > 100) then raise exception 'Erlaubt sind 0 bis 100 Anfragen pro Tag'; end if;
  p_model := nullif(lower(btrim(p_model)), '');
  if p_model is not null and p_model !~ '^[a-z0-9][a-z0-9.\-]{2,59}$' then raise exception 'Ungültiger Modellname'; end if;
  select * into old from public.ki_settings where id;
  insert into public.ki_settings (id) values (true) on conflict (id) do nothing;
  update public.ki_settings set enabled = coalesce(p_enabled, enabled), daily_limit = coalesce(p_limit, daily_limit),
    model = coalesce(p_model, model), updated_at = now(), updated_by = auth.uid() where id;
  perform public.admin_log('set_ki', 'setting', 'ki',
    jsonb_build_object('from', jsonb_build_object('enabled', old.enabled, 'limit', old.daily_limit, 'model', old.model),
                       'to', (select jsonb_build_object('enabled', enabled, 'limit', daily_limit, 'model', model) from public.ki_settings where id)));
  return public.admin_ki_get();
end $$;

revoke all on function public.ki_today() from public, anon;
revoke all on function public.ki_status() from public, anon;
revoke all on function public.ki_begin() from public, anon;
revoke all on function public.ki_refund(uuid) from public, anon, authenticated;
revoke all on function public.admin_ki_get() from public, anon;
revoke all on function public.admin_ki_set(boolean, int, text) from public, anon;
grant execute on function public.ki_today() to authenticated, service_role;
grant execute on function public.ki_status() to authenticated;
grant execute on function public.ki_begin() to authenticated;
grant execute on function public.ki_refund(uuid) to service_role;
grant execute on function public.admin_ki_get() to authenticated;
grant execute on function public.admin_ki_set(boolean, int, text) to authenticated;
