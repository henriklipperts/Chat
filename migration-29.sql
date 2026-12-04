-- ============================================================
-- migration-29.sql: Einführungs-Touren („Neu in der App“) nur einmal je Person, auf allen Geräten
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar.
--
-- - tour_seen(user_id, tour_id, seen_at): welche Einführung jemand schon gesehen (oder übersprungen) hat.
--   Gespeichert wird nur die Kennung der Tour (z. B. 'videos-links-1') und wann. Kein Lesen oder Schreiben der
--   Tabelle direkt, nur über die zwei Funktionen:
-- - tour_seen_list(): Kennungen der eigenen gesehenen Touren
-- - tour_seen_mark(p_tour): als gesehen merken
-- Konto löschen löscht die Einträge mit (on delete cascade).
--
-- Ohne diese Migration merkt sich jedes Gerät selbst, dass die Tour gezeigt wurde (localStorage);
-- dann kommt sie auf einem zweiten Gerät noch einmal.
-- ============================================================

create table if not exists public.tour_seen (
  user_id uuid not null references public.profiles(id) on delete cascade,
  tour_id text not null check (tour_id ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  seen_at timestamptz not null default now(),
  primary key (user_id, tour_id)
);
alter table public.tour_seen enable row level security;
revoke all on public.tour_seen from public, anon, authenticated;

create or replace function public.tour_seen_list()
returns text[] language sql security definer stable set search_path = public as $$
  select coalesce(array_agg(tour_id order by seen_at), '{}') from public.tour_seen where user_id = auth.uid();
$$;
revoke all on function public.tour_seen_list() from public, anon;
grant execute on function public.tour_seen_list() to authenticated;

create or replace function public.tour_seen_mark(p_tour text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_tour is null or p_tour !~ '^[a-z0-9][a-z0-9_-]{0,39}$' then raise exception 'Ungültige Tour'; end if;
  -- Schutz vor Missbrauch als Speicher: höchstens 100 Einträge je Person
  if (select count(*) from public.tour_seen where user_id = me) >= 100
     and not exists (select 1 from public.tour_seen where user_id = me and tour_id = p_tour) then
    raise exception 'Zu viele Einträge';
  end if;
  insert into public.tour_seen (user_id, tour_id) values (me, p_tour) on conflict do nothing;
end $$;
revoke all on function public.tour_seen_mark(text) from public, anon;
grant execute on function public.tour_seen_mark(text) to authenticated;
