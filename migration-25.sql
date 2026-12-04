-- ============================================================
-- Chat · Migration 25
-- Videos-Tab wächst: Links von YouTube (Shorts), TikTok, Instagram und Vimeo im Feed,
-- Folgen ("Folge ich"), Mitteilungen bei Likes, Kommentaren, neuen Followern und neuen Videos
-- (in der App und als Push, gebündelt gegen Spam).
-- Im Supabase SQL Editor einfügen und auf Run tippen. Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-9.sql (Videos) und migration-7.sql (Admin-Bereich).
--
-- Link-Videos werden NIE heruntergeladen oder gespeichert: Es werden nur Link, Kennung, Titel und
-- Vorschaubild-Adresse gespeichert. Abgespielt wird über den offiziellen Einbettungs-Player der Plattform.
-- Sie belegen also keinen Speicher (1 GB Gratis-Plan).
-- ============================================================

-- ---------- 1. Link-Videos ----------
alter table public.videos add column if not exists kind text not null default 'file';
alter table public.videos add column if not exists source text;
alter table public.videos add column if not exists ext_url text;
alter table public.videos add column if not exists ext_id text;
alter table public.videos add column if not exists ext_title text;
alter table public.videos add column if not exists ext_thumb text;
alter table public.videos alter column path drop not null;
alter table public.videos alter column duration drop not null;
-- Alte Prüfung der Länge (galt für alle Zeilen) durch eine ersetzen, die Datei- und Link-Videos unterscheidet
alter table public.videos drop constraint if exists videos_duration_check;
alter table public.videos drop constraint if exists videos_kind_ok;
alter table public.videos add constraint videos_kind_ok check (
  (kind = 'file' and path is not null and duration > 0 and duration <= 31 and source is null and ext_url is null and ext_id is null)
  or (kind = 'link' and path is null and poster_path is null and source in ('youtube', 'tiktok', 'instagram', 'vimeo')
      and ext_url is not null and ext_id is not null and char_length(ext_url) <= 300
      and (ext_title is null or char_length(ext_title) <= 200)
      and (ext_thumb is null or (ext_thumb ~ '^https://' and char_length(ext_thumb) <= 1000)))
);
-- Jeder Link nur einmal im Feed
create unique index if not exists videos_link_once on public.videos(source, ext_id) where kind = 'link';

-- Gültige Kennung und Adresse je Plattform (die App erkennt die Links genauso, siehe video-links.js)
create or replace function public.video_link_ok(p_source text, p_id text, p_url text)
returns boolean language sql immutable set search_path = public as $$
  select case p_source
    when 'youtube' then p_id ~ '^[A-Za-z0-9_-]{11}$'
      and p_url ~ '^https://(www\.|m\.)?(youtube\.com/(shorts/|watch\?v=|embed/|live/)|youtu\.be/)[A-Za-z0-9_-]{11}([?&#][^\s]*)?$'
      and position(p_id in p_url) > 0
    when 'tiktok' then p_id ~ '^[0-9]{8,25}$'
      and p_url ~ '^https://(www\.|m\.)?tiktok\.com/(@[A-Za-z0-9._-]{1,40}/video/|v/|embed/v2/)[0-9]{8,25}([?&#/][^\s]*)?$'
      and position(p_id in p_url) > 0
    when 'instagram' then p_id ~ '^[A-Za-z0-9_-]{5,40}$'
      and p_url ~ '^https://(www\.)?instagram\.com/(reel|reels|p|tv)/[A-Za-z0-9_-]{5,40}/?([?#][^\s]*)?$'
      and position(p_id in p_url) > 0
    when 'vimeo' then p_id ~ '^[0-9]{6,12}$'
      and p_url ~ '^https://(www\.|player\.)?vimeo\.com/(video/)?[0-9]{6,12}([?#/][^\s]*)?$'
      and position(p_id in p_url) > 0
    else false end;
$$;
revoke all on function public.video_link_ok(text, text, text) from public, anon;
grant execute on function public.video_link_ok(text, text, text) to authenticated;

-- Vorschaubilder nur von den Bild-Servern der Plattformen (keine beliebigen Adressen, die alle Geräte laden würden)
create or replace function public.video_thumb_ok(p_url text)
returns boolean language sql immutable set search_path = public as $$
  select p_url is null or (char_length(p_url) <= 1000 and p_url !~ '\s'
    and p_url ~* '^https://([a-z0-9-]+\.)*(ytimg\.com|ggpht\.com|tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|ibyteimg\.com|cdninstagram\.com|fbcdn\.net|vimeocdn\.com)/');
$$;
revoke all on function public.video_thumb_ok(text) from public, anon;
grant execute on function public.video_thumb_ok(text) to authenticated;

-- Neues Video prüfen: Datei-Videos wie bisher (migration-9), Link-Videos ohne Speicher.
create or replace function public.videos_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare lim jsonb := public.video_limits(); sz bigint; total bigint; n int;
begin
  if new.user_id is null then raise exception 'Nicht angemeldet'; end if;
  perform pg_advisory_xact_lock(hashtext('videos:' || new.user_id::text));
  new.description := regexp_replace(coalesce(new.description, ''), '^\s+|\s+$', '', 'g');
  if char_length(new.description) > (lim->>'max_description')::int then raise exception 'Beschreibung: höchstens 150 Zeichen'; end if;
  new.created_at := now();
  new.kind := coalesce(new.kind, 'file');

  if new.kind = 'link' then
    new.path := null; new.poster_path := null; new.size_bytes := 0; new.duration := null; new.width := null; new.height := null;
    new.ext_url := btrim(coalesce(new.ext_url, '')); new.ext_id := btrim(coalesce(new.ext_id, ''));
    if not public.video_link_ok(new.source, new.ext_id, new.ext_url) then raise exception 'Dieser Link wird nicht unterstützt'; end if;
    new.ext_title := nullif(left(regexp_replace(coalesce(new.ext_title, ''), '\s+', ' ', 'g'), 200), '');
    new.ext_title := nullif(btrim(new.ext_title), '');
    if not public.video_thumb_ok(new.ext_thumb) then new.ext_thumb := null; end if;
    if exists (select 1 from public.videos where kind = 'link' and source = new.source and ext_id = new.ext_id) then
      raise exception 'Dieses Video ist schon im Feed';
    end if;
    select count(*) into n from public.videos where user_id = new.user_id and kind = 'link' and created_at > now() - interval '1 day';
    if n >= 30 then raise exception 'Höchstens 30 Links pro Tag'; end if;
    return new;
  end if;

  if new.kind <> 'file' then raise exception 'Unbekannte Art'; end if;
  new.source := null; new.ext_url := null; new.ext_id := null; new.ext_title := null; new.ext_thumb := null;
  if new.duration is null or new.duration > (lim->>'max_seconds')::real + 1 then raise exception 'Video: höchstens 30 Sekunden'; end if;
  if new.path is null or new.path !~* ('^' || new.user_id::text || '/[0-9a-z-]{1,64}\.(mp4|webm|mov)$') then raise exception 'Ungültiger Dateipfad'; end if;
  if new.poster_path is not null and new.poster_path !~* ('^' || new.user_id::text || '/[0-9a-z-]{1,64}\.jpg$') then
    raise exception 'Ungültiges Vorschaubild';
  end if;
  select (metadata->>'size')::bigint into sz from storage.objects where bucket_id = 'videos' and name = new.path;
  if not found then raise exception 'Videodatei fehlt'; end if;
  if coalesce(sz, 0) > (lim->>'max_bytes')::bigint then raise exception 'Video: höchstens 15 MB'; end if;
  new.size_bytes := coalesce(sz, 0);
  select coalesce(sum(size_bytes), 0) into total from public.videos;
  if total + new.size_bytes > (lim->>'max_total_bytes')::bigint then raise exception 'Der Speicher für Videos ist voll'; end if;
  return new;
end $$;
revoke all on function public.videos_before_insert() from public, anon, authenticated;

-- ---------- 2. Folgen ----------
create table if not exists public.follows (
  follower_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  constraint follows_not_self check (follower_id <> followee_id)
);
create index if not exists follows_followee on public.follows(followee_id);
alter table public.follows enable row level security;
revoke all on public.follows from anon, authenticated;
grant select, insert, delete on public.follows to authenticated;

-- Wer wem folgt, sehen alle Angemeldeten (Follower-Zahlen, Rangliste)
drop policy if exists follows_select on public.follows;
create policy follows_select on public.follows for select to authenticated using (true);
drop policy if exists follows_insert on public.follows;
create policy follows_insert on public.follows for insert to authenticated with check (follower_id = auth.uid());
drop policy if exists follows_delete on public.follows;
create policy follows_delete on public.follows for delete to authenticated using (follower_id = auth.uid());

-- Zeitpunkt setzt der Server (Nutzer können kein altes Datum vortäuschen, z. B. für die Rangliste)
create or replace function public.follows_before_insert()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('postgres', 'service_role', 'supabase_admin') then new.created_at := now(); end if;
  return new;
end $$;
revoke all on function public.follows_before_insert() from public, anon, authenticated;

drop trigger if exists follows_ban_check on public.follows;
create trigger follows_ban_check before insert on public.follows for each row execute function public.block_banned_writes();

-- ---------- 3. Mitteilungen ----------
-- Eine Zeile pro Empfänger, Art und Video, solange ungelesen: weitere Likes/Kommentare zählen dieselbe Zeile hoch
-- (so gibt es pro Video höchstens eine Push-Mitteilung, bis man sie gelesen hat).
create table if not exists public.video_notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,          -- Empfänger
  kind text not null check (kind in ('like', 'comment', 'reply', 'follow', 'new_video')),
  video_id uuid references public.videos(id) on delete cascade,
  actor_ids uuid[] not null default '{}',                                          -- neueste zuerst, höchstens 5
  actor_count int not null default 1,
  comment_id bigint references public.video_comments(id) on delete set null,
  body text check (body is null or char_length(body) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  read_at timestamptz
);
create unique index if not exists video_notifications_open
  on public.video_notifications(user_id, kind, coalesce(video_id, '00000000-0000-0000-0000-000000000000'::uuid)) where read_at is null;
create index if not exists video_notifications_user on public.video_notifications(user_id, updated_at desc);
alter table public.video_notifications enable row level security;
revoke all on public.video_notifications from anon, authenticated;
grant select on public.video_notifications to authenticated;
grant select on public.video_notifications to service_role;
drop policy if exists video_notifications_select on public.video_notifications;
create policy video_notifications_select on public.video_notifications for select to authenticated using (user_id = auth.uid());

-- Push-Einstellungen je Person (Standard: alles an). In der App erscheint immer alles.
create table if not exists public.video_prefs (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  push_likes boolean not null default true,
  push_comments boolean not null default true,
  push_follows boolean not null default true,
  push_new_videos boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.video_prefs enable row level security;
revoke all on public.video_prefs from anon, authenticated;
grant select on public.video_prefs to service_role;

create or replace function public.video_get_prefs()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'likes', coalesce((select push_likes from public.video_prefs where user_id = auth.uid()), true),
    'comments', coalesce((select push_comments from public.video_prefs where user_id = auth.uid()), true),
    'follows', coalesce((select push_follows from public.video_prefs where user_id = auth.uid()), true),
    'new_videos', coalesce((select push_new_videos from public.video_prefs where user_id = auth.uid()), true));
$$;
revoke all on function public.video_get_prefs() from public, anon;
grant execute on function public.video_get_prefs() to authenticated;

create or replace function public.video_set_prefs(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.video_prefs as v (user_id, push_likes, push_comments, push_follows, push_new_videos)
  values (auth.uid(), coalesce((p->>'likes')::boolean, true), coalesce((p->>'comments')::boolean, true),
          coalesce((p->>'follows')::boolean, true), coalesce((p->>'new_videos')::boolean, true))
  on conflict (user_id) do update set
    push_likes = coalesce((p->>'likes')::boolean, v.push_likes),
    push_comments = coalesce((p->>'comments')::boolean, v.push_comments),
    push_follows = coalesce((p->>'follows')::boolean, v.push_follows),
    push_new_videos = coalesce((p->>'new_videos')::boolean, v.push_new_videos),
    updated_at = now();
  return public.video_get_prefs();
end $$;
revoke all on function public.video_set_prefs(jsonb) from public, anon;
grant execute on function public.video_set_prefs(jsonb) to authenticated;

-- Mitteilung anlegen oder eine offene derselben Art hochzählen (nur aus Triggern)
create or replace function public.video_notify(p_user uuid, p_kind text, p_video uuid, p_actor uuid, p_comment bigint default null, p_body text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_actor is null or p_user = p_actor then return; end if;
  insert into public.video_notifications as n (user_id, kind, video_id, actor_ids, actor_count, comment_id, body)
  values (p_user, p_kind, p_video, array[p_actor], 1, p_comment, left(p_body, 120))
  on conflict (user_id, kind, coalesce(video_id, '00000000-0000-0000-0000-000000000000'::uuid)) where read_at is null
  do update set
    actor_count = n.actor_count + case when p_actor = any(n.actor_ids) then 0 else 1 end,
    actor_ids = (array[p_actor] || array_remove(n.actor_ids, p_actor))[1:5],
    comment_id = coalesce(excluded.comment_id, n.comment_id), body = coalesce(excluded.body, n.body),
    updated_at = now();
  -- Aufräumen: Mitteilungen älter als 60 Tage
  delete from public.video_notifications where user_id = p_user and updated_at < now() - interval '60 days';
end $$;
revoke all on function public.video_notify(uuid, text, uuid, uuid, bigint, text) from public, anon, authenticated;

create or replace function public.video_likes_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.video_notify((select user_id from public.videos where id = new.video_id), 'like', new.video_id, new.user_id);
  return null;
end $$;
revoke all on function public.video_likes_notify() from public, anon, authenticated;
drop trigger if exists video_likes_notify on public.video_likes;
create trigger video_likes_notify after insert on public.video_likes for each row execute function public.video_likes_notify();

create or replace function public.video_comments_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare owner uuid; parent_author uuid;
begin
  select user_id into owner from public.videos where id = new.video_id;
  perform public.video_notify(owner, 'comment', new.video_id, new.user_id, new.id, new.body);
  if new.parent_id is not null then
    select user_id into parent_author from public.video_comments where id = new.parent_id;
    if parent_author is distinct from owner then
      perform public.video_notify(parent_author, 'reply', new.video_id, new.user_id, new.id, new.body);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.video_comments_notify() from public, anon, authenticated;
drop trigger if exists video_comments_notify on public.video_comments;
create trigger video_comments_notify after insert on public.video_comments for each row execute function public.video_comments_notify();

create or replace function public.follows_notify()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.video_notify(new.followee_id, 'follow', null, new.follower_id);
  return null;
end $$;
revoke all on function public.follows_notify() from public, anon, authenticated;
drop trigger if exists follows_check on public.follows;
create trigger follows_check before insert on public.follows for each row execute function public.follows_before_insert();
drop trigger if exists follows_notify on public.follows;
create trigger follows_notify after insert on public.follows for each row execute function public.follows_notify();

-- Neues Video: alle Follower bekommen "… hat ein Video gepostet" (rote Zahl am Videos-Tab)
create or replace function public.videos_notify_followers()
returns trigger language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  for f in select follower_id from public.follows where followee_id = new.user_id loop
    perform public.video_notify(f, 'new_video', new.id, new.user_id);
  end loop;
  return null;
end $$;
revoke all on function public.videos_notify_followers() from public, anon, authenticated;
drop trigger if exists videos_notify_followers on public.videos;
create trigger videos_notify_followers after insert on public.videos for each row execute function public.videos_notify_followers();

-- Gelesen markieren: p_kinds null = alle; z. B. array['new_video'] beim Öffnen von "Folge ich"
create or replace function public.video_notifs_read(p_kinds text[] default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  update public.video_notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_kinds is null or kind = any(p_kinds));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.video_notifs_read(text[]) from public, anon;
grant execute on function public.video_notifs_read(text[]) to authenticated;

-- Zahlen für die rote Zahl am Videos-Tab (eine kleine Abfrage beim Start und beim Zurückkommen)
create or replace function public.video_badge()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'new_videos', (select count(*) from public.video_notifications where user_id = auth.uid() and read_at is null and kind = 'new_video'),
    'activity', (select count(*) from public.video_notifications where user_id = auth.uid() and read_at is null and kind <> 'new_video'));
$$;
revoke all on function public.video_badge() from public, anon;
grant execute on function public.video_badge() to authenticated;

-- ---------- 4. Push für Mitteilungen ----------
-- Nutzt dieselbe Edge Function "send-push" und dasselbe Geheimwort wie der Trigger "messages_push" (migration-3.sql):
-- die Angaben werden aus diesem Trigger übernommen, das Geheimwort steht also nirgends im Klartext in dieser Datei.
-- Ohne eingerichtete Push-Nachrichten wird nichts angelegt (die Mitteilungen in der App gehen trotzdem).
do $$
declare a text[];
begin
  select string_to_array(encode(t.tgargs, 'escape'), '\000') into a
    from pg_trigger t where t.tgrelid = 'public.messages'::regclass and t.tgname = 'messages_push' and t.tgnargs >= 3;
  execute 'drop trigger if exists video_notifications_push on public.video_notifications';
  if a is null or a[1] is null or a[1] !~ '^https://' then
    raise notice 'Push ist nicht eingerichtet (Trigger messages_push fehlt): Video-Mitteilungen gibt es nur in der App.';
    return;
  end if;
  execute format('create trigger video_notifications_push after insert on public.video_notifications for each row execute function supabase_functions.http_request(%L, %L, %L, %L, %L)',
    a[1], coalesce(a[2], 'POST'), coalesce(a[3], '{}'), coalesce(nullif(a[4], ''), '{}'), coalesce(nullif(a[5], ''), '5000'));
end $$;

-- ---------- 5. Feed ----------
-- Rückgabe hat neue Spalten, daher neu anlegen
drop function if exists public.video_feed(uuid);
create function public.video_feed(p_id uuid default null)
returns table (id uuid, user_id uuid, path text, poster_path text, description text, duration real,
               width int, height int, created_at timestamptz, like_count bigint, comment_count bigint, liked boolean, saved boolean, saved_at timestamptz,
               kind text, source text, ext_url text, ext_id text, ext_title text, ext_thumb text, following boolean)
language sql stable security invoker set search_path = public as $$
  select v.id, v.user_id, v.path, v.poster_path, v.description, v.duration, v.width, v.height, v.created_at,
         (select count(*) from public.video_likes l where l.video_id = v.id),
         (select count(*) from public.video_comments c where c.video_id = v.id),
         exists (select 1 from public.video_likes l where l.video_id = v.id and l.user_id = auth.uid()),
         s.created_at is not null, s.created_at,
         v.kind, v.source, v.ext_url, v.ext_id, v.ext_title, v.ext_thumb,
         exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = v.user_id)
    from public.videos v
    left join public.video_saves s on s.video_id = v.id and s.user_id = auth.uid()
   where p_id is null or v.id = p_id
   order by v.created_at desc
   limit 1000;
$$;
revoke all on function public.video_feed(uuid) from public, anon;
grant execute on function public.video_feed(uuid) to authenticated;

-- ---------- 6. Admin: Liste zeigt auch Link-Videos ----------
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
           v.kind, v.source, v.ext_url, v.ext_title, v.ext_thumb,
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
revoke all on function public.admin_list_videos(boolean, int, int) from public, anon;
grant execute on function public.admin_list_videos(boolean, int, int) to authenticated;

-- Live-Updates für neue Mitteilungen sind nicht nötig (rote Zahl kommt beim Öffnen und über Push).
