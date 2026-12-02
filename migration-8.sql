-- ============================================================
-- Chat · Migration 8
-- Soundboard: gemeinsame Sounds für alle (aufnehmen oder importieren),
-- Favoriten pro Person, Kategorien, und Sounds als Chat-Nachricht.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-7.sql wurden schon ausgeführt
-- (migration-7.sql wird für is_site_admin() und die Sperren gebraucht).
--
-- Regeln:
--   * Jede angemeldete Person sieht und hört alle Sounds und darf neue hochladen
--     (höchstens 100 eigene Sounds, gesperrte Konten gar nicht).
--   * Umbenennen, Emoji/Kategorie ändern und Löschen: nur wer den Sound erstellt hat und Site-Admins.
--   * Dateien liegen im privaten Bucket "sounds" unter <nutzer-id>/<datei>, höchstens 2 MB,
--     nur mp3, m4a, wav, ogg, webm. Die Länge (max. 30 s) prüft die App, die Datenbank lässt
--     höchstens 30,5 s als Angabe zu.
-- ============================================================

-- ---------- Sounds ----------
create table if not exists public.sounds (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  emoji       text not null default '🔊',
  category    text not null default 'sonstiges',
  path        text not null unique,
  mime        text not null,
  size_bytes  int  not null,
  duration_ms int  not null,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists sounds_created on public.sounds(created_at desc);
create index if not exists sounds_created_by on public.sounds(created_by);

alter table public.sounds drop constraint if exists sounds_name_len;
alter table public.sounds add constraint sounds_name_len check (char_length(name) between 1 and 40);
alter table public.sounds drop constraint if exists sounds_emoji_len;
alter table public.sounds add constraint sounds_emoji_len check (char_length(emoji) between 1 and 16);
alter table public.sounds drop constraint if exists sounds_category_check;
alter table public.sounds add constraint sounds_category_check
  check (category in ('lustig', 'meme', 'sprueche', 'musik', 'tiere', 'effekte', 'sonstiges'));
alter table public.sounds drop constraint if exists sounds_mime_check;
alter table public.sounds add constraint sounds_mime_check
  check (mime in ('audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm'));
alter table public.sounds drop constraint if exists sounds_size_check;
alter table public.sounds add constraint sounds_size_check check (size_bytes between 1 and 2097152);
alter table public.sounds drop constraint if exists sounds_duration_check;
alter table public.sounds add constraint sounds_duration_check check (duration_ms between 1 and 30500);
alter table public.sounds drop constraint if exists sounds_path_check;
alter table public.sounds add constraint sounds_path_check
  check (path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9-]{1,64}\.(mp3|m4a|wav|ogg|webm)$');

-- Neue Sounds: Ersteller ist immer der angemeldete Nutzer, Pfad im eigenen Ordner, Datei muss schon hochgeladen sein,
-- höchstens 100 pro Person. Name wird getrimmt. Gilt für jeden Weg (direkt über die API und aus Funktionen).
create or replace function public.sounds_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); n int;
begin
  new.name := regexp_replace(coalesce(new.name, ''), '^\s+|\s+$', '', 'g');
  new.emoji := regexp_replace(coalesce(new.emoji, ''), '^\s+|\s+$', '', 'g');
  if new.emoji = '' then new.emoji := '🔊'; end if;
  if tg_op = 'INSERT' then
    if me is not null then
      new.created_by := me;
      if split_part(new.path, '/', 1) <> me::text then raise exception 'Ungültiger Dateipfad'; end if;
      if not exists (select 1 from storage.objects where bucket_id = 'sounds' and name = new.path) then
        raise exception 'Datei fehlt. Bitte erneut hochladen.';
      end if;
      select count(*) into n from public.sounds where created_by = me;
      if n >= 100 then raise exception 'Du hast schon 100 Sounds. Lösche zuerst einen alten.'; end if;
    end if;
    new.created_at := now();
  else
    -- Datei, Format, Größe, Länge, Ersteller und Zeitpunkt bleiben fest
    new.path := old.path; new.mime := old.mime; new.size_bytes := old.size_bytes;
    new.duration_ms := old.duration_ms; new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  return new;
end $$;
revoke all on function public.sounds_before_write() from public, anon, authenticated;
drop trigger if exists sounds_before_write on public.sounds;
create trigger sounds_before_write before insert or update on public.sounds
  for each row execute function public.sounds_before_write();

-- Gesperrte Konten: nichts hochladen oder ändern (Funktion aus migration-7.sql)
drop trigger if exists sounds_ban_check on public.sounds;
create trigger sounds_ban_check before insert or update on public.sounds
  for each row execute function public.block_banned_writes();

-- Löscht ein Site-Admin den Sound einer anderen Person, steht das im Admin-Protokoll
create or replace function public.sounds_admin_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.created_by is distinct from auth.uid() and public.is_site_admin() then
    perform public.admin_log('delete_sound', 'sound', old.id::text, jsonb_build_object(
      'name', old.name, 'author', (select username from public.profiles where id = old.created_by)));
  end if;
  return old;
end $$;
revoke all on function public.sounds_admin_log() from public, anon, authenticated;
drop trigger if exists sounds_admin_log on public.sounds;
create trigger sounds_admin_log after delete on public.sounds
  for each row execute function public.sounds_admin_log();

alter table public.sounds enable row level security;
drop policy if exists sounds_select on public.sounds;
create policy sounds_select on public.sounds for select to authenticated using (true);
drop policy if exists sounds_insert on public.sounds;
create policy sounds_insert on public.sounds for insert to authenticated with check (created_by = auth.uid());
drop policy if exists sounds_update on public.sounds;
create policy sounds_update on public.sounds for update to authenticated
  using (created_by = auth.uid() or public.is_site_admin())
  with check (created_by = auth.uid() or public.is_site_admin());
drop policy if exists sounds_delete on public.sounds;
create policy sounds_delete on public.sounds for delete to authenticated
  using (created_by = auth.uid() or public.is_site_admin());

revoke all on public.sounds from anon, authenticated;
grant select, insert, delete on public.sounds to authenticated;
grant update (name, emoji, category) on public.sounds to authenticated;

-- ---------- Favoriten (pro Person, nur für sich selbst sichtbar) ----------
create table if not exists public.sound_favorites (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  sound_id   uuid not null references public.sounds(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, sound_id)
);
alter table public.sound_favorites enable row level security;
drop policy if exists sound_favorites_select on public.sound_favorites;
create policy sound_favorites_select on public.sound_favorites for select to authenticated using (user_id = auth.uid());
drop policy if exists sound_favorites_insert on public.sound_favorites;
create policy sound_favorites_insert on public.sound_favorites for insert to authenticated with check (user_id = auth.uid());
drop policy if exists sound_favorites_delete on public.sound_favorites;
create policy sound_favorites_delete on public.sound_favorites for delete to authenticated using (user_id = auth.uid());
revoke all on public.sound_favorites from anon, authenticated;
grant select, insert, delete on public.sound_favorites to authenticated;

-- ---------- Sounds als Chat-Nachricht ----------
-- media_type 'sound' + sound_id. Der Text (body) ist der Name des Sounds zum Zeitpunkt des Sendens
-- (setzt die Datenbank selbst). Wird der Sound gelöscht, bleibt die Nachricht mit dem Namen stehen.
alter table public.messages add column if not exists sound_id uuid references public.sounds(id) on delete set null;
create index if not exists messages_sound on public.messages(sound_id) where sound_id is not null;
alter table public.messages drop constraint if exists messages_media_type_check;
alter table public.messages add constraint messages_media_type_check check (media_type is null or media_type in ('image', 'audio', 'sound'));
alter table public.messages drop constraint if exists messages_sound_check;
alter table public.messages add constraint messages_sound_check check (sound_id is null or coalesce(media_type, '') = 'sound');

create or replace function public.messages_sound_before()
returns trigger language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if tg_op = 'INSERT' then
    if new.media_type = 'sound' then
      if new.sound_id is null or new.media_path is not null then raise exception 'Ungültige Sound-Nachricht'; end if;
      select name into nm from public.sounds where id = new.sound_id;
      if nm is null then raise exception 'Sound nicht gefunden'; end if;
      new.body := nm;
    end if;
  elsif old.media_type = 'sound' then
    new.body := old.body;          -- Sound-Nachrichten kann man nicht bearbeiten
    new.edited_at := old.edited_at;
  end if;
  return new;
end $$;
revoke all on function public.messages_sound_before() from public, anon, authenticated;
drop trigger if exists messages_sound_before on public.messages;
create trigger messages_sound_before before insert or update on public.messages
  for each row execute function public.messages_sound_before();

-- ---------- Speicher ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sounds', 'sounds', false, 2097152,
        array['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/webm'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Pfad <nutzer-id>/<name>.<endung>, genau eine Ordnerebene
create or replace function public.sound_upload_allowed(p_name text)
returns boolean language sql stable security definer set search_path = public, storage as $$
  select auth.uid() is not null
     and not public.is_banned(auth.uid())
     and coalesce(array_length(storage.foldername(p_name), 1), 0) = 1
     and (storage.foldername(p_name))[1] = auth.uid()::text
     and p_name ~ '^[0-9a-f-]{36}/[A-Za-z0-9-]{1,64}\.(mp3|m4a|wav|ogg|webm)$'
$$;
revoke all on function public.sound_upload_allowed(text) from public, anon;
grant execute on function public.sound_upload_allowed(text) to authenticated;

-- Lesen: alle Angemeldeten. Hochladen: nur in den eigenen Ordner. Überschreiben: gar nicht.
-- Löschen: eigener Ordner oder Site-Admin.
drop policy if exists sounds_obj_select on storage.objects;
create policy sounds_obj_select on storage.objects for select to authenticated using (bucket_id = 'sounds');
drop policy if exists sounds_obj_insert on storage.objects;
create policy sounds_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'sounds' and public.sound_upload_allowed(name));
drop policy if exists sounds_obj_delete on storage.objects;
create policy sounds_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sounds' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_site_admin()));

-- ---------- Live-Updates ----------
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'sounds') then
    alter publication supabase_realtime add table public.sounds;
  end if;
exception when undefined_object then null;
end $$;
