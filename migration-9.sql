-- ============================================================
-- Chat · Migration 9
-- Videos-Tab: kurze Videos der Nutzer im Vollbild-Feed, mit Likes,
-- Speichern, Kommentaren (eine Ebene Antworten) und Melden.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-7.sql (Admin-Bereich) wurden schon ausgeführt.
--
-- Grenzen wegen des Gratis-Plans (1 GB Speicher, begrenzter Datenverkehr):
--   * höchstens 30 Sekunden und 15 MB pro Video (die App verkleinert vorher auf 720p)
--   * beliebig viele Videos pro Person, solange alle zusammen unter 500 MB bleiben
--   * alle Videos zusammen höchstens 500 MB (Platz für Chat-Bilder und Sounds bleibt frei)
-- Sichtbar nur für angemeldete Nutzer. Der Bucket "videos" ist privat (signierte URLs).
-- Gesperrte Nutzer können nichts hochladen, liken, kommentieren oder melden.
-- ============================================================

-- ---------- Grenzen ----------
create or replace function public.video_limits()
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'max_seconds', 30,
    'max_bytes', 15 * 1024 * 1024,
    'max_total_bytes', 500 * 1024 * 1024,
    'max_description', 150,
    'max_comment', 500
  );
$$;
grant execute on function public.video_limits() to authenticated;

-- ---------- Tabellen ----------
create table if not exists public.videos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  path text not null unique,
  poster_path text,
  description text not null default '' check (char_length(description) <= 150),
  duration real not null check (duration > 0 and duration <= 31),
  width int check (width is null or width between 1 and 4096),
  height int check (height is null or height between 1 and 4096),
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists videos_user on public.videos(user_id);
create index if not exists videos_created on public.videos(created_at desc);

create table if not exists public.video_likes (
  video_id uuid not null references public.videos(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);
create index if not exists video_likes_user on public.video_likes(user_id);

create table if not exists public.video_saves (
  video_id uuid not null references public.videos(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (video_id, user_id)
);
create index if not exists video_saves_user on public.video_saves(user_id, created_at desc);

create table if not exists public.video_comments (
  id bigint generated always as identity primary key,
  video_id uuid not null references public.videos(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  parent_id bigint references public.video_comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists video_comments_video on public.video_comments(video_id, created_at);

create table if not exists public.video_reports (
  id bigint generated always as identity primary key,
  video_id uuid not null references public.videos(id) on delete cascade,
  comment_id bigint references public.video_comments(id) on delete cascade,
  reporter_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 300),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists video_reports_once on public.video_reports(reporter_id, video_id, coalesce(comment_id, 0));
create index if not exists video_reports_open on public.video_reports(video_id) where resolved_at is null;

alter table public.videos enable row level security;
alter table public.video_likes enable row level security;
alter table public.video_saves enable row level security;
alter table public.video_comments enable row level security;
alter table public.video_reports enable row level security;

-- Rechte ausdrücklich vergeben: Neuere Supabase-Projekte geben neuen Tabellen keine Rechte mehr automatisch
-- (sonst Fehler "permission denied for table videos"). Nur das Nötige, den Rest regelt RLS.
revoke all on public.videos, public.video_likes, public.video_saves, public.video_comments, public.video_reports from anon, authenticated;
grant select, insert, delete on public.videos, public.video_likes, public.video_saves, public.video_comments to authenticated;
grant insert on public.video_reports to authenticated;

-- ---------- Row Level Security ----------
drop policy if exists videos_select on public.videos;
create policy videos_select on public.videos for select to authenticated using (true);
drop policy if exists videos_insert on public.videos;
create policy videos_insert on public.videos for insert to authenticated with check (user_id = auth.uid());
drop policy if exists videos_delete on public.videos;
create policy videos_delete on public.videos for delete to authenticated using (user_id = auth.uid());

drop policy if exists video_likes_select on public.video_likes;
create policy video_likes_select on public.video_likes for select to authenticated using (true);
drop policy if exists video_likes_insert on public.video_likes;
create policy video_likes_insert on public.video_likes for insert to authenticated with check (user_id = auth.uid());
drop policy if exists video_likes_delete on public.video_likes;
create policy video_likes_delete on public.video_likes for delete to authenticated using (user_id = auth.uid());

-- Gespeichertes ist privat: jeder sieht nur seine eigenen
drop policy if exists video_saves_select on public.video_saves;
create policy video_saves_select on public.video_saves for select to authenticated using (user_id = auth.uid());
drop policy if exists video_saves_insert on public.video_saves;
create policy video_saves_insert on public.video_saves for insert to authenticated with check (user_id = auth.uid());
drop policy if exists video_saves_delete on public.video_saves;
create policy video_saves_delete on public.video_saves for delete to authenticated using (user_id = auth.uid());

drop policy if exists video_comments_select on public.video_comments;
create policy video_comments_select on public.video_comments for select to authenticated using (true);
drop policy if exists video_comments_insert on public.video_comments;
create policy video_comments_insert on public.video_comments for insert to authenticated with check (user_id = auth.uid());
drop policy if exists video_comments_delete on public.video_comments;
create policy video_comments_delete on public.video_comments for delete to authenticated using (user_id = auth.uid());

-- Meldungen: nur abgeben, lesen nur über admin_*-Funktionen
drop policy if exists video_reports_insert on public.video_reports;
create policy video_reports_insert on public.video_reports for insert to authenticated with check (reporter_id = auth.uid());

-- ---------- Prüfungen beim Schreiben ----------
-- Neues Video: Datei muss schon im Bucket liegen (im eigenen Ordner), Größe kommt aus dem Speicher,
-- nicht vom Client. Alle Videos zusammen höchstens 500 MB (pro Person keine Grenze).
create or replace function public.videos_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare lim jsonb := public.video_limits(); sz bigint; total bigint;
begin
  if new.user_id is null then raise exception 'Nicht angemeldet'; end if;
  perform pg_advisory_xact_lock(hashtext('videos:' || new.user_id::text));
  new.description := regexp_replace(coalesce(new.description, ''), '^\s+|\s+$', '', 'g');
  if char_length(new.description) > (lim->>'max_description')::int then raise exception 'Beschreibung: höchstens 150 Zeichen'; end if;
  if new.duration is null or new.duration > (lim->>'max_seconds')::real + 1 then raise exception 'Video: höchstens 30 Sekunden'; end if;
  if new.path !~* ('^' || new.user_id::text || '/[0-9a-z-]{1,64}\.(mp4|webm|mov)$') then raise exception 'Ungültiger Dateipfad'; end if;
  if new.poster_path is not null and new.poster_path !~* ('^' || new.user_id::text || '/[0-9a-z-]{1,64}\.jpg$') then
    raise exception 'Ungültiges Vorschaubild';
  end if;
  select (metadata->>'size')::bigint into sz from storage.objects where bucket_id = 'videos' and name = new.path;
  if not found then raise exception 'Videodatei fehlt'; end if;
  if coalesce(sz, 0) > (lim->>'max_bytes')::bigint then raise exception 'Video: höchstens 15 MB'; end if;
  new.size_bytes := coalesce(sz, 0);
  select coalesce(sum(size_bytes), 0) into total from public.videos;
  if total + new.size_bytes > (lim->>'max_total_bytes')::bigint then raise exception 'Der Speicher für Videos ist voll'; end if;
  new.created_at := now();
  return new;
end $$;
revoke all on function public.videos_before_insert() from public, anon, authenticated;
drop trigger if exists videos_check on public.videos;
create trigger videos_check before insert on public.videos for each row execute function public.videos_before_insert();

-- Kommentar: Text trimmen, Antwort nur auf einen Hauptkommentar desselben Videos
create or replace function public.video_comments_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare p public.video_comments;
begin
  new.body := regexp_replace(coalesce(new.body, ''), '^\s+|\s+$', '', 'g');
  if char_length(new.body) < 1 then raise exception 'Kommentar ist leer'; end if;
  if char_length(new.body) > 500 then raise exception 'Kommentar: höchstens 500 Zeichen'; end if;
  if new.parent_id is not null then
    select * into p from public.video_comments where id = new.parent_id;
    if not found or p.video_id <> new.video_id then raise exception 'Antwort passt nicht zum Video'; end if;
    if p.parent_id is not null then new.parent_id := p.parent_id; end if;   -- Antworten auf Antworten hängen am Hauptkommentar
  end if;
  new.created_at := now();
  return new;
end $$;
revoke all on function public.video_comments_before_insert() from public, anon, authenticated;
drop trigger if exists video_comments_check on public.video_comments;
create trigger video_comments_check before insert on public.video_comments for each row execute function public.video_comments_before_insert();

-- Meldung: Kommentar muss zum Video gehören
create or replace function public.video_reports_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.reason := nullif(regexp_replace(coalesce(new.reason, ''), '^\s+|\s+$', '', 'g'), '');
  if new.comment_id is not null and not exists (select 1 from public.video_comments where id = new.comment_id and video_id = new.video_id) then
    raise exception 'Kommentar passt nicht zum Video';
  end if;
  new.resolved_at := null; new.created_at := now();
  return new;
end $$;
revoke all on function public.video_reports_before_insert() from public, anon, authenticated;
drop trigger if exists video_reports_check on public.video_reports;
create trigger video_reports_check before insert on public.video_reports for each row execute function public.video_reports_before_insert();

-- Gesperrte Nutzer (migration-7.sql): kein Hochladen, Liken, Kommentieren, Melden
drop trigger if exists videos_ban_check on public.videos;
create trigger videos_ban_check before insert on public.videos for each row execute function public.block_banned_writes();
drop trigger if exists video_likes_ban_check on public.video_likes;
create trigger video_likes_ban_check before insert on public.video_likes for each row execute function public.block_banned_writes();
drop trigger if exists video_comments_ban_check on public.video_comments;
create trigger video_comments_ban_check before insert on public.video_comments for each row execute function public.block_banned_writes();
drop trigger if exists video_reports_ban_check on public.video_reports;
create trigger video_reports_ban_check before insert on public.video_reports for each row execute function public.block_banned_writes();

-- ---------- Speicher (Bucket "videos", privat) ----------
-- Pfade: <nutzer-id>/<id>.mp4|webm|mov (Video) und <nutzer-id>/<id>.jpg (Vorschaubild).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', false, 15728640, array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Hochladen erlaubt? Eigener Ordner, nicht gesperrt, Gesamtspeicher noch nicht voll (bis auf eine Datei).
-- Gegen liegengebliebene halbe Uploads: höchstens 10 Dateien im eigenen Ordner, die zu keinem Video gehören.
create or replace function public.video_upload_allowed(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare lim jsonb := public.video_limits(); f text[]; uid uuid := auth.uid();
begin
  if uid is null or public.is_banned(uid) then return false; end if;
  f := storage.foldername(p_name);
  if coalesce(array_length(f, 1), 0) <> 1 or f[1] <> uid::text then return false; end if;
  if p_name !~* '/[0-9a-z-]{1,64}\.(mp4|webm|mov|jpg)$' then return false; end if;
  if (select count(*) from storage.objects o where o.bucket_id = 'videos' and o.name like uid::text || '/%'
        and not exists (select 1 from public.videos v where v.path = o.name or v.poster_path = o.name)) >= 10 then return false; end if;
  if (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects where bucket_id = 'videos')
     > (lim->>'max_total_bytes')::bigint - (lim->>'max_bytes')::bigint then return false; end if;
  return true;
end $$;
revoke all on function public.video_upload_allowed(text) from public, anon;
grant execute on function public.video_upload_allowed(text) to authenticated;

-- Belegter und freier Speicher für Videos (zeigt die App beim Hochladen an)
create or replace function public.video_quota()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'used_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects where bucket_id = 'videos'),
    'max_bytes', (public.video_limits()->>'max_total_bytes')::bigint,
    'max_file_bytes', (public.video_limits()->>'max_bytes')::bigint);
$$;
revoke all on function public.video_quota() from public, anon;
grant execute on function public.video_quota() to authenticated;

drop policy if exists videos_obj_select on storage.objects;
create policy videos_obj_select on storage.objects for select to authenticated using (bucket_id = 'videos');
drop policy if exists videos_obj_insert on storage.objects;
create policy videos_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'videos' and public.video_upload_allowed(name));
drop policy if exists videos_obj_delete on storage.objects;
create policy videos_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'videos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_site_admin()));

-- ---------- Feed ----------
-- Alle Videos mit Zählern und eigenem Like/Speichern-Status. Die App mischt selbst (ungesehene zuerst).
-- Bei 15 bis 20 Nutzern und 500 MB Videospeicher reicht eine Abfrage ohne Seiten.
create or replace function public.video_feed(p_id uuid default null)
returns table (id uuid, user_id uuid, path text, poster_path text, description text, duration real,
               width int, height int, created_at timestamptz, like_count bigint, comment_count bigint, liked boolean, saved boolean, saved_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select v.id, v.user_id, v.path, v.poster_path, v.description, v.duration, v.width, v.height, v.created_at,
         (select count(*) from public.video_likes l where l.video_id = v.id),
         (select count(*) from public.video_comments c where c.video_id = v.id),
         exists (select 1 from public.video_likes l where l.video_id = v.id and l.user_id = auth.uid()),
         s.created_at is not null, s.created_at
    from public.videos v
    left join public.video_saves s on s.video_id = v.id and s.user_id = auth.uid()
   where p_id is null or v.id = p_id
   order by v.created_at desc
   limit 1000;
$$;
revoke all on function public.video_feed(uuid) from public, anon;
grant execute on function public.video_feed(uuid) to authenticated;

-- ---------- Admin (Site-Admin, siehe migration-7.sql) ----------
create or replace function public.admin_video_stats()
returns jsonb language plpgsql security definer stable set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  return jsonb_build_object(
    'videos', (select count(*) from public.videos),
    'video_bytes', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects where bucket_id = 'videos'),
    'likes', (select count(*) from public.video_likes),
    'comments', (select count(*) from public.video_comments),
    'open_reports', (select count(*) from public.video_reports where resolved_at is null),
    'limits', public.video_limits()
  );
end $$;

create or replace function public.admin_list_videos(p_reported boolean default false, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare res jsonb; total bigint;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 100); p_offset := greatest(coalesce(p_offset, 0), 0);
  select count(*) into total from public.videos v
   where not coalesce(p_reported, false) or exists (select 1 from public.video_reports r where r.video_id = v.id and r.resolved_at is null);
  select coalesce(jsonb_agg(x order by x.open_reports desc, x.created_at desc), '[]'::jsonb) into res from (
    select v.id, v.user_id, p.username, p.avatar_path, p.color, v.path, v.poster_path, v.description, v.duration, v.size_bytes, v.created_at,
           (select count(*) from public.video_likes l where l.video_id = v.id) as likes,
           (select count(*) from public.video_comments c where c.video_id = v.id) as comments,
           (select count(*) from public.video_reports r where r.video_id = v.id and r.resolved_at is null) as open_reports
      from public.videos v left join public.profiles p on p.id = v.user_id
     where not coalesce(p_reported, false) or exists (select 1 from public.video_reports r where r.video_id = v.id and r.resolved_at is null)
     order by open_reports desc, v.created_at desc
     limit p_limit offset p_offset
  ) x;
  return jsonb_build_object('items', res, 'total', total);
end $$;

create or replace function public.admin_get_video_reports(p_video uuid)
returns jsonb language plpgsql security definer stable set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'reason', r.reason, 'created_at', r.created_at, 'reporter', p.username,
      'comment_id', r.comment_id, 'comment_body', c.body, 'comment_author', cp.username) order by r.created_at desc)
    from public.video_reports r
    left join public.profiles p on p.id = r.reporter_id
    left join public.video_comments c on c.id = r.comment_id
    left join public.profiles cp on cp.id = c.user_id
   where r.video_id = p_video and r.resolved_at is null), '[]'::jsonb);
end $$;

-- Meldungen als erledigt markieren, ohne etwas zu löschen
create or replace function public.admin_resolve_video_reports(p_video uuid)
returns void language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  update public.video_reports set resolved_at = now() where video_id = p_video and resolved_at is null;
  get diagnostics n = row_count;
  perform public.admin_log('resolve_video_reports', 'video', p_video::text, jsonb_build_object('reports', n));
end $$;

-- Löscht das Video samt Likes, Kommentaren und Meldungen. Die Dateien löscht danach der Client
-- über die Storage-API (Rückgabe: Pfade), weil Supabase direktes Löschen in storage.objects nicht zulässt.
create or replace function public.admin_delete_video(p_video uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.videos; who text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into v from public.videos where id = p_video;
  if not found then raise exception 'Video nicht gefunden'; end if;
  select username into who from public.profiles where id = v.user_id;
  delete from public.videos where id = p_video;
  perform public.admin_log('delete_video', 'video', p_video::text,
    jsonb_build_object('author', who, 'description', left(v.description, 80)));
  return jsonb_build_object('paths', to_jsonb(array_remove(array[v.path, v.poster_path], null)));
end $$;

create or replace function public.admin_delete_video_comment(p_comment bigint)
returns void language plpgsql security definer set search_path = public as $$
declare c public.video_comments; who text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into c from public.video_comments where id = p_comment;
  if not found then raise exception 'Kommentar nicht gefunden'; end if;
  select username into who from public.profiles where id = c.user_id;
  delete from public.video_comments where id = p_comment;
  perform public.admin_log('delete_video_comment', 'video_comment', p_comment::text,
    jsonb_build_object('author', who, 'video_id', c.video_id, 'body', left(c.body, 80)));
end $$;

revoke all on function public.admin_video_stats() from public, anon;
grant execute on function public.admin_video_stats() to authenticated;
revoke all on function public.admin_list_videos(boolean, int, int) from public, anon;
grant execute on function public.admin_list_videos(boolean, int, int) to authenticated;
revoke all on function public.admin_get_video_reports(uuid) from public, anon;
grant execute on function public.admin_get_video_reports(uuid) to authenticated;
revoke all on function public.admin_resolve_video_reports(uuid) from public, anon;
grant execute on function public.admin_resolve_video_reports(uuid) to authenticated;
revoke all on function public.admin_delete_video(uuid) from public, anon;
grant execute on function public.admin_delete_video(uuid) to authenticated;
revoke all on function public.admin_delete_video_comment(bigint) from public, anon;
grant execute on function public.admin_delete_video_comment(bigint) to authenticated;
