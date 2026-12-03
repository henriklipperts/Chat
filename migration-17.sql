-- ============================================================
-- Chat · Migration 17
-- Videoanrufe: Höchstzahl der Personen pro Anruf einstellbar (Standard 4, erlaubt 2 bis 8).
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden. Eine schon geänderte Einstellung bleibt erhalten.
-- Voraussetzung: migration-16.sql wurde schon ausgeführt.
--
-- Einstellen: in der App im Admin-Bereich (Übersicht → „Videoanrufe“) oder hier per SQL:
--   update public.call_settings set max_people = 6;
--
-- Hinweis: Jedes Gerät schickt sein Bild an alle anderen („Mesh“). Bei 8 Personen schickt also jedes Handy
-- 7 Videos gleichzeitig und empfängt 7. Die App senkt dafür automatisch die Bildqualität, trotzdem wird es ab
-- etwa 6 Personen auf älteren Handys und in schwachem WLAN ruckelig, und der Akku wird schnell warm.
-- ============================================================

create table if not exists public.call_settings (
  id         boolean primary key default true check (id),     -- genau eine Zeile
  max_people int not null default 4 check (max_people between 2 and 8),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.call_settings (id) values (true) on conflict (id) do nothing;

alter table public.call_settings enable row level security;
drop policy if exists call_settings_select on public.call_settings;
create policy call_settings_select on public.call_settings for select to authenticated using (true);
revoke all on public.call_settings from anon, authenticated;
grant select on public.call_settings to authenticated;

-- Höchstzahl lesen (ersetzt die feste 4 aus migration-16.sql; call_join benutzt diese Funktion)
create or replace function public.call_max()
returns int language sql stable security definer set search_path = public as $$
  select coalesce((select max_people from public.call_settings where id), 4);
$$;
revoke all on function public.call_max() from public, anon, authenticated;

-- Ändern: nur Site-Admins (migration-7.sql), wird im Admin-Protokoll vermerkt
create or replace function public.admin_set_call_max(p_max int)
returns int language plpgsql security definer set search_path = public as $$
declare old int;
begin
  if not public.is_site_admin() then raise exception 'Nur für Admins'; end if;
  if p_max is null or p_max < 2 or p_max > 8 then raise exception 'Erlaubt sind 2 bis 8 Personen'; end if;
  select max_people into old from public.call_settings where id;
  insert into public.call_settings (id, max_people, updated_at, updated_by) values (true, p_max, now(), auth.uid())
  on conflict (id) do update set max_people = excluded.max_people, updated_at = now(), updated_by = auth.uid();
  perform public.admin_log('set_call_max', 'setting', 'call_max', jsonb_build_object('from', old, 'to', p_max));
  return p_max;
end $$;
revoke all on function public.admin_set_call_max(int) from public, anon;
grant execute on function public.admin_set_call_max(int) to authenticated;
