-- ============================================================
-- Chat · Migration 40
-- KI im Tab „Schrift“: viel mehr Anfragen.
-- Im Supabase SQL Editor einfügen und auf Run tippen. Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-39.sql wurde schon ausgeführt.
--
-- Was sich ändert:
--   * Kein Tageslimit pro Person mehr (Standard „ohne Limit“). Der Admin kann trotzdem eines setzen (bis 1000).
--     daily_limit = null bedeutet „ohne Limit“. Gezählt wird weiter, damit der Admin die Nutzung sieht.
--   * Zwei Modelle statt einem:
--       model        für getippte Aufgaben und „Kürzer/Länger/…“: gemma-4-31b-it
--                    (im kostenlosen Gemini-Tarif etwa 14.400 Anfragen pro Tag statt etwa 500 bei Flash-Lite)
--       photo_model  für Aufgaben auf einem Foto: gemini-3.5-flash-lite
--                    (Gemma liest über die Gemini-API gerade keine Fotos)
--     Antwortet ein Modell nicht (Kontingent voll, gibt es nicht mehr …), nimmt die Edge Function das nächste.
--   * Achtung: Die Edge Function schrift-ki muss danach neu ausgeliefert werden (schrift-ki-eine-datei.ts).
-- ============================================================

-- Einmalig umstellen, wenn es photo_model noch nicht gibt. Beim zweiten Ausführen bleibt, was der Admin inzwischen eingestellt hat.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'ki_settings' and column_name = 'photo_model') then
    alter table public.ki_settings add column photo_model text not null default 'gemini-3.5-flash-lite';
    alter table public.ki_settings alter column daily_limit drop not null;
    alter table public.ki_settings drop constraint if exists ki_settings_daily_limit_check;
    update public.ki_settings set daily_limit = null, model = 'gemma-4-31b-it', updated_at = now() where id;
  end if;
end $$;
alter table public.ki_settings alter column daily_limit drop not null;
alter table public.ki_settings alter column daily_limit set default null;
alter table public.ki_settings alter column model set default 'gemma-4-31b-it';
alter table public.ki_settings drop constraint if exists ki_settings_daily_limit_check;
alter table public.ki_settings add constraint ki_settings_daily_limit_check check (daily_limit is null or daily_limit between 0 and 1000);
alter table public.ki_settings drop constraint if exists ki_settings_photo_model_check;
alter table public.ki_settings add constraint ki_settings_photo_model_check check (photo_model ~ '^[a-z0-9][a-z0-9.\-]{2,59}$');

-- ---------- Für die App ----------
create or replace function public.ki_status()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'enabled', s.enabled,
    'limit', s.daily_limit,
    'used', coalesce((select u.n from public.ki_usage u where u.user_id = auth.uid() and u.day = public.ki_today()), 0))
  from public.ki_settings s where s.id
$$;

-- ---------- Für die Edge Function: eine Anfrage abbuchen ----------
-- limit/left sind null, wenn es kein Tageslimit gibt.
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
  if s.daily_limit is not null and coalesce(used, 0) >= s.daily_limit then
    raise exception 'KI_LIMIT: Du hast heute schon % KI-Anfragen gestellt. Morgen geht es weiter.', s.daily_limit;
  end if;
  insert into public.ki_usage (user_id, day, n) values (me, public.ki_today(), 1)
  on conflict (user_id, day) do update set n = public.ki_usage.n + 1
  returning n into used;
  delete from public.ki_usage where day < public.ki_today() - 30;
  return jsonb_build_object('model', s.model, 'photo_model', s.photo_model,
    'left', s.daily_limit - used, 'limit', s.daily_limit);
end $$;

-- ---------- Admin ----------
create or replace function public.admin_ki_get()
returns jsonb language plpgsql security definer stable set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nur für Admins'; end if;
  return (select jsonb_build_object(
    'enabled', s.enabled, 'limit', s.daily_limit, 'model', s.model, 'photo_model', s.photo_model, 'updated_at', s.updated_at,
    'today', coalesce((select sum(n) from public.ki_usage where day = public.ki_today()), 0),
    'people_today', (select count(*) from public.ki_usage where day = public.ki_today() and n > 0),
    'week', coalesce((select sum(n) from public.ki_usage where day > public.ki_today() - 7), 0),
    'top', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'username', p.username, 'n', u.n) order by u.n desc, p.username)
                     from (select * from public.ki_usage where day = public.ki_today() and n > 0 order by n desc limit 10) u
                     join public.profiles p on p.id = u.user_id), '[]'::jsonb))
    from public.ki_settings s where s.id);
end $$;

-- null = unverändert; p_limit = -1 heißt „ohne Limit“
drop function if exists public.admin_ki_set(boolean, int, text);
create or replace function public.admin_ki_set(p_enabled boolean default null, p_limit int default null,
                                               p_model text default null, p_photo_model text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare old public.ki_settings;
begin
  if not public.is_site_admin() then raise exception 'Nur für Admins'; end if;
  if p_limit is not null and p_limit <> -1 and (p_limit < 0 or p_limit > 1000) then
    raise exception 'Erlaubt sind 0 bis 1000 Anfragen pro Tag oder ohne Limit';
  end if;
  p_model := nullif(lower(btrim(p_model)), '');
  p_photo_model := nullif(lower(btrim(p_photo_model)), '');
  if p_model is not null and p_model !~ '^[a-z0-9][a-z0-9.\-]{2,59}$' then raise exception 'Ungültiger Modellname'; end if;
  if p_photo_model is not null and p_photo_model !~ '^[a-z0-9][a-z0-9.\-]{2,59}$' then raise exception 'Ungültiger Modellname'; end if;
  insert into public.ki_settings (id) values (true) on conflict (id) do nothing;
  select * into old from public.ki_settings where id;
  update public.ki_settings set
    enabled = coalesce(p_enabled, enabled),
    daily_limit = case when p_limit is null then daily_limit when p_limit = -1 then null else p_limit end,
    model = coalesce(p_model, model), photo_model = coalesce(p_photo_model, photo_model),
    updated_at = now(), updated_by = auth.uid() where id;
  perform public.admin_log('set_ki', 'setting', 'ki',
    jsonb_build_object('from', jsonb_build_object('enabled', old.enabled, 'limit', old.daily_limit, 'model', old.model, 'photo_model', old.photo_model),
                       'to', (select jsonb_build_object('enabled', enabled, 'limit', daily_limit, 'model', model, 'photo_model', photo_model) from public.ki_settings where id)));
  return public.admin_ki_get();
end $$;

revoke all on function public.ki_status() from public, anon;
revoke all on function public.ki_begin() from public, anon;
revoke all on function public.admin_ki_get() from public, anon;
revoke all on function public.admin_ki_set(boolean, int, text, text) from public, anon;
grant execute on function public.ki_status() to authenticated;
grant execute on function public.ki_begin() to authenticated;
grant execute on function public.admin_ki_get() to authenticated;
grant execute on function public.admin_ki_set(boolean, int, text, text) to authenticated;
