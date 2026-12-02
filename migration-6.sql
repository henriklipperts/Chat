-- ============================================================
-- Chat · Migration 6
-- Link-Vorschau: Zwischenspeicher für die Edge Function "link-preview".
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
--
-- Nur die Edge Function (service_role) liest und schreibt diese Tabelle.
-- Browser (anon/authenticated) haben keinen Zugriff: RLS ist an, es gibt keine Policy
-- und die Tabellenrechte sind entzogen.
-- ============================================================

create table if not exists public.link_previews (
  url_hash   text primary key,                 -- sha256 (hex) der normalisierten URL
  url        text not null,                    -- normalisierte URL (ohne #Fragment)
  data       jsonb not null,                   -- Antwort der Function: { ok, url, final_url, title, description, image, site_name, favicon }
  fetched_at timestamptz not null default now()
);
create index if not exists link_previews_fetched_at on public.link_previews(fetched_at);

alter table public.link_previews enable row level security;

-- Falls früher oder durch Standardrechte etwas vergeben wurde: alles entziehen
drop policy if exists link_previews_none on public.link_previews;
revoke all on public.link_previews from public, anon, authenticated;

-- Die Edge Function läuft mit dem Service-Role-Key. In neueren Supabase-Projekten bekommt service_role
-- Tabellenrechte nicht mehr automatisch, deshalb hier ausdrücklich.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.link_previews to service_role;

-- Optional, von Zeit zu Zeit von Hand: alte Einträge aufräumen (die Function holt abgelaufene Einträge ohnehin neu)
--   delete from public.link_previews where fetched_at < now() - interval '30 days';
