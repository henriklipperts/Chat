-- ============================================================
-- Chat · Migration 37
-- Status wie bei WhatsApp: Text auf Farbe oder ein Foto, 24 Stunden sichtbar.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-24.sql (Blockieren, Kontakte). Andere neue Migrationen sind nicht nötig.
--
-- So funktioniert es:
--   * Jeder kann Status posten: Text auf farbigem Hintergrund oder ein Foto (mit kurzer Bildunterschrift).
--     Ein Status ist 24 Stunden lang sichtbar, danach verschwindet er.
--   * Wer einen Status ansieht, wird gespeichert. Nur die Person, die ihn gepostet hat, sieht diese Liste.
--   * Antworten auf einen Status kommen als Privatnachricht an (mit einem kleinen Zitat „Status“).
--   * Blockieren gilt in beide Richtungen: Blockierte sehen deinen Status nicht und du ihren nicht.
--     Gesperrte Konten posten nichts, ihr Status ist unsichtbar.
--   * Einstellung „Wer sieht meinen Status?“: Alle oder Nur Kontakte (Kontakt wie bei den Chat-Anfragen:
--     gemeinsamer Privatchat oder gemeinsame private Gruppe).
--   * Fotos liegen im eigenen PRIVATEN Speicher „status“ (höchstens 400 KB je Datei, die App verkleinert auf ca. 100 KB).
--     Nur wer den Status sehen darf, bekommt einen Link zum Foto.
--   * Aufräumen ohne Bezahl-Funktionen (kein Cron-Job nötig): Beim Öffnen ruft die App status_cleanup() auf.
--     Das löscht abgelaufene Status in der Datenbank und gibt die Fotos zurück, die die App dann über den Speicher löscht.
--     So bleibt der 1-GB-Speicher frei, auch wenn jemand die App nie wieder öffnet: Jeder, der den Status hätte sehen
--     dürfen, räumt mit auf.
-- ============================================================

-- ---------- Tabellen (nur über die Funktionen unten erreichbar) ----------
create table if not exists public.status_posts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('text', 'photo')),
  body       text check (body is null or char_length(body) <= 700),
  bg         smallint not null default 0 check (bg between 0 and 15),
  font       smallint not null default 0 check (font between 0 and 3),
  photo      text,
  w          int check (w is null or w between 1 and 4096),
  h          int check (h is null or h between 1 and 4096),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  check ((kind = 'text' and photo is null and char_length(btrim(coalesce(body, ''))) > 0)
      or (kind = 'photo' and photo is not null))
);
create index if not exists status_posts_user_idx on public.status_posts (user_id, created_at);
create index if not exists status_posts_exp_idx on public.status_posts (expires_at);
create index if not exists status_posts_photo_idx on public.status_posts (photo) where photo is not null;

create table if not exists public.status_views (
  status_id uuid not null references public.status_posts(id) on delete cascade,
  viewer    uuid not null references public.profiles(id) on delete cascade,
  seen_at   timestamptz not null default now(),
  primary key (status_id, viewer)
);
create index if not exists status_views_viewer_idx on public.status_views (viewer);

alter table public.status_posts enable row level security;
alter table public.status_views enable row level security;
revoke all on public.status_posts, public.status_views from public, anon, authenticated;

-- Einstellung „Wer sieht meinen Status?“ (gleiche Tabelle wie „Wer darf mich anschreiben?“ aus migration-24.sql)
alter table public.privacy_settings add column if not exists status_policy text not null default 'all'
  check (status_policy in ('all', 'contacts'));

-- Antworten auf einen Status: kleines Zitat an der Privatnachricht, z. B. {"o": "<id>", "k": "text", "t": "Hallo", "bg": 3}
alter table public.messages add column if not exists status_ref jsonb;
do $$ begin
  alter table public.messages add constraint messages_status_ref_check
    check (status_ref is null or (jsonb_typeof(status_ref) = 'object' and octet_length(status_ref::text) <= 600));
exception when duplicate_object then null; end $$;

-- ---------- Wer darf wessen Status sehen? (nur intern) ----------
create or replace function public.status_can_see(p_owner uuid, p_viewer uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select p_owner is not null and p_viewer is not null and (
    p_owner = p_viewer
    or (not public.is_banned(p_owner)
        and not public.is_blocked_between(p_owner, p_viewer)
        and (coalesce((select ps.status_policy from public.privacy_settings ps where ps.user_id = p_owner), 'all') = 'all'
             or public.are_contacts(p_owner, p_viewer))));
$$;
revoke all on function public.status_can_see(uuid, uuid) from public, anon, authenticated;

-- Zugriff auf eine Datei im Speicher „status“ (für die Regeln unten). p_del: löschen statt lesen.
-- Eigene Dateien immer. Fremde lesen: solange ein sichtbarer Status sie zeigt.
-- Fremde löschen (Aufräumen): wenn kein Status sie mehr zeigt und die Datei älter als 24 Stunden ist,
-- von allen, die den Status hätten sehen dürfen. Site-Admins: jede Datei ohne Status (nachdem sie einen Status entfernt haben).
create or replace function public.status_file_ok(p_name text, p_created timestamptz, p_del boolean default false)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid(); f text[]; owner uuid; live boolean;
begin
  if me is null or p_name is null then return false; end if;
  f := storage.foldername(p_name);
  if coalesce(array_length(f, 1), 0) <> 1 or f[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  owner := f[1]::uuid;
  if owner = me then return true; end if;
  live := exists (select 1 from public.status_posts s where s.photo = p_name and s.expires_at > now());
  if not live and public.is_site_admin() then return true; end if;
  if not public.status_can_see(owner, me) then return false; end if;
  if live then return not p_del; end if;
  return coalesce(p_created < now() - interval '24 hours', false);
end $$;
revoke all on function public.status_file_ok(text, timestamptz, boolean) from public, anon;
grant execute on function public.status_file_ok(text, timestamptz, boolean) to authenticated;

-- Hochladen erlaubt? Eigener Ordner, nicht gesperrt, Dateiname <id>/<zufall>.jpg, höchstens 40 Dateien im eigenen Ordner
create or replace function public.status_upload_ok(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or public.is_banned(me) then return false; end if;
  if p_name is null or p_name !~ ('^' || me::text || '/[0-9a-z-]{8,64}\.jpg$') then return false; end if;
  return (select count(*) from storage.objects o where o.bucket_id = 'status' and o.name like me::text || '/%') < 40;
end $$;
revoke all on function public.status_upload_ok(text) from public, anon;
grant execute on function public.status_upload_ok(text) to authenticated;

-- ---------- Speicher (Bucket „status“, privat) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('status', 'status', false, 409600, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists status_obj_select on storage.objects;
create policy status_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'status' and public.status_file_ok(name, created_at));
drop policy if exists status_obj_insert on storage.objects;
create policy status_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'status' and public.status_upload_ok(name));
drop policy if exists status_obj_delete on storage.objects;
create policy status_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'status' and public.status_file_ok(name, created_at, true));

-- ---------- Status lesen ----------
-- Alle sichtbaren Status (eigene zuerst), mit „schon gesehen“ und bei eigenen der Zahl der Aufrufe.
-- {policy: 'all'|'contacts', items: [{id, user_id, kind, body, bg, font, photo, w, h, created_at, expires_at, seen, views}]}
create or replace function public.status_feed()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'policy', coalesce((select ps.status_policy from public.privacy_settings ps where ps.user_id = auth.uid()), 'all'),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'user_id', s.user_id, 'kind', s.kind, 'body', s.body, 'bg', s.bg, 'font', s.font,
               'photo', s.photo, 'w', s.w, 'h', s.h, 'created_at', s.created_at, 'expires_at', s.expires_at,
               'seen', s.user_id = auth.uid() or exists (select 1 from public.status_views v where v.status_id = s.id and v.viewer = auth.uid()),
               'views', case when s.user_id = auth.uid() then (select count(*) from public.status_views v where v.status_id = s.id) end)
             order by (s.user_id = auth.uid()) desc, s.user_id, s.created_at)
        from public.status_posts s
       where s.expires_at > now() and public.status_can_see(s.user_id, auth.uid())), '[]'::jsonb));
$$;
revoke all on function public.status_feed() from public, anon;
grant execute on function public.status_feed() to authenticated;

-- ---------- Status posten ----------
-- p: {kind: 'text', body, bg 0-15, font 0-3}  oder  {kind: 'photo', photo: '<eigene-id>/<zufall>.jpg', w, h, body (optional, bis 300 Zeichen)}
-- Höchstens 30 aktive Status je Person und 10 in 10 Minuten.
create or replace function public.status_post(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); k text; b text; ph text; r public.status_posts;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Ungültiger Status'; end if;
  if (select count(*) from public.status_posts where user_id = me and expires_at > now()) >= 30 then
    raise exception 'Höchstens 30 Status gleichzeitig. Lösche einen alten oder warte, bis einer abläuft.';
  end if;
  if (select count(*) from public.status_posts where user_id = me and created_at > now() - interval '10 minutes') >= 10 then
    raise exception 'Zu viele Status in kurzer Zeit. Bitte warte einen Moment.';
  end if;
  k := p ->> 'kind';
  b := nullif(btrim(coalesce(p ->> 'body', '')), '');
  if k = 'text' then
    if b is null then raise exception 'Schreib etwas für deinen Status'; end if;
    if char_length(b) > 700 then raise exception 'Höchstens 700 Zeichen'; end if;
    insert into public.status_posts (user_id, kind, body, bg, font)
    values (me, 'text', b,
            case when coalesce(p ->> 'bg', '') ~ '^[0-9]{1,2}$' and (p ->> 'bg')::int <= 15 then (p ->> 'bg')::int else 0 end,
            case when coalesce(p ->> 'font', '') ~ '^[0-3]$' then (p ->> 'font')::int else 0 end)
    returning * into r;
  elsif k = 'photo' then
    ph := p ->> 'photo';
    if ph is null or ph !~ ('^' || me::text || '/[0-9a-z-]{8,64}\.jpg$') then raise exception 'Ungültiges Foto'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'status' and o.name = ph) then raise exception 'Foto nicht gefunden'; end if;
    if exists (select 1 from public.status_posts s where s.photo = ph) then raise exception 'Foto schon verwendet'; end if;
    if b is not null and char_length(b) > 300 then raise exception 'Höchstens 300 Zeichen unter dem Foto'; end if;
    insert into public.status_posts (user_id, kind, body, photo, w, h)
    values (me, 'photo', b, ph,
            case when coalesce(p ->> 'w', '') ~ '^[0-9]{1,4}$' and (p ->> 'w')::int between 1 and 4096 then (p ->> 'w')::int end,
            case when coalesce(p ->> 'h', '') ~ '^[0-9]{1,4}$' and (p ->> 'h')::int between 1 and 4096 then (p ->> 'h')::int end)
    returning * into r;
  else
    raise exception 'Ungültiger Status';
  end if;
  return jsonb_build_object('id', r.id, 'user_id', r.user_id, 'kind', r.kind, 'body', r.body, 'bg', r.bg, 'font', r.font,
                            'photo', r.photo, 'w', r.w, 'h', r.h, 'created_at', r.created_at, 'expires_at', r.expires_at,
                            'seen', true, 'views', 0);
end $$;
revoke all on function public.status_post(jsonb) from public, anon;
grant execute on function public.status_post(jsonb) to authenticated;

-- Eigenen Status löschen (Site-Admins: jeden). Gibt den Fotopfad zurück, die App löscht die Datei.
create or replace function public.status_delete(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r public.status_posts;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into r from public.status_posts where id = p_id;
  if not found then return null; end if;
  if r.user_id <> me then
    if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
    perform public.admin_log('status_delete', 'user', r.user_id::text, jsonb_build_object('kind', r.kind, 'body', left(coalesce(r.body, ''), 200)));
  end if;
  delete from public.status_posts where id = p_id;
  return r.photo;
end $$;
revoke all on function public.status_delete(uuid) from public, anon;
grant execute on function public.status_delete(uuid) to authenticated;

-- ---------- Gesehen ----------
create or replace function public.status_seen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); owner uuid;
begin
  if me is null then return; end if;
  select user_id into owner from public.status_posts where id = p_id and expires_at > now();
  if owner is null or owner = me or not public.status_can_see(owner, me) then return; end if;
  insert into public.status_views (status_id, viewer) values (p_id, me) on conflict do nothing;
end $$;
revoke all on function public.status_seen(uuid) from public, anon;
grant execute on function public.status_seen(uuid) to authenticated;

-- Wer hat meinen Status gesehen? (nur für eigene Status) → [{user_id, seen_at}], neueste zuerst
create or replace function public.status_viewers(p_id uuid)
returns jsonb language sql security definer stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', v.viewer, 'seen_at', v.seen_at) order by v.seen_at desc), '[]'::jsonb)
    from public.status_views v
    join public.status_posts s on s.id = v.status_id
   where v.status_id = p_id and s.user_id = auth.uid();
$$;
revoke all on function public.status_viewers(uuid) from public, anon;
grant execute on function public.status_viewers(uuid) to authenticated;

-- ---------- Einstellung ----------
create or replace function public.status_set_policy(p_policy text)
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_policy is null or p_policy not in ('all', 'contacts') then raise exception 'Ungültige Einstellung'; end if;
  insert into public.privacy_settings (user_id, status_policy, updated_at) values (me, p_policy, now())
  on conflict (user_id) do update set status_policy = excluded.status_policy, updated_at = excluded.updated_at;
  return p_policy;
end $$;
revoke all on function public.status_set_policy(text) from public, anon;
grant execute on function public.status_set_policy(text) to authenticated;

-- ---------- Aufräumen (ruft die App beim Öffnen auf, höchstens stündlich) ----------
-- Löscht alle abgelaufenen Status (egal von wem) und gibt die Fotos zurück, die DIESE Person löschen darf
-- (eigene und die, deren Status sie hätte sehen dürfen), dazu liegengebliebene Dateien älter als 24 Stunden.
-- Die App löscht diese Dateien dann über den Speicher (die Datenbank darf Speicherdateien nicht direkt löschen).
create or replace function public.status_cleanup()
returns text[] language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); gone text[]; left_over text[];
begin
  if me is null then return '{}'; end if;
  with d as (delete from public.status_posts where expires_at <= now() returning user_id, photo)
  select coalesce(array_agg(photo) filter (where photo is not null), '{}') into gone from d;
  select coalesce(array_agg(o.name), '{}') into left_over from (
    select o.name from storage.objects o
     where o.bucket_id = 'status' and o.created_at < now() - interval '24 hours'
       and not exists (select 1 from public.status_posts s where s.photo = o.name)
     order by o.created_at limit 100) o;
  return array(select distinct n from unnest(gone || left_over) n
                where n ~ '^[0-9a-f-]{36}/' and public.status_can_see(split_part(n, '/', 1)::uuid, me)
                limit 100);
end $$;
revoke all on function public.status_cleanup() from public, anon;
grant execute on function public.status_cleanup() to authenticated;
