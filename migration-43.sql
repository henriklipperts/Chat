-- ============================================================
-- Chat · Migration 43
-- Dateien und Videos im Chat senden. Außerdem: Reste der entfernten Status-Funktion leeren.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-12.sql (mehrere Fotos, Spalte media). Optional danach die Edge Function neu hochladen,
-- damit Push-Nachrichten „🎬 Video“ bzw. „📎 Dateiname“ zeigen:  supabase functions deploy send-push --no-verify-jwt
--
-- So funktioniert es:
--   * messages.media_type kennt jetzt auch 'video' und 'file'. Die Dateien liegen wie Fotos im privaten Speicher
--     chat-media unter <raum-id>/…, Videos als <raum-id>/v-<zufall>.mp4 (+ Vorschaubild v-<zufall>-poster.jpg),
--     Dateien als <raum-id>/f-<zufall>.<endung>.
--   * messages.media: Video [{p, w, h, d (Sekunden), s (Bytes)}, {p: Vorschaubild, k: 'poster'}],
--     Datei [{p, n (Dateiname), s (Bytes), m (Typ)}]. Löschen, Weiterleiten und Admin-Löschen nehmen alle Pfade aus media mit.
--   * Speicher chat-media: höchstens 25 MB je Datei (vorher 10 MB), dazu Videos, PDF, Text und
--     application/octet-stream (alle anderen Dateien werden so hochgeladen und nur heruntergeladen, nie im Browser angezeigt).
--   * Free-Plan hat 1 GB Speicher: Videos und Dateien (Namen v-…/f-…) zählen je Person höchstens 150 MB,
--     und neue gibt es nur, solange der ganze Speicher unter 900 MB liegt. chat_media_usage() zeigt der App den Stand.
--   * Status entfernt: status_posts und status_views werden geleert (Tabellen, Funktionen und Migration bleiben).
--     Die Fotos im Speicher „status“ bitte einmal im Dashboard löschen: Storage → status → Empty bucket.
-- ============================================================

-- ---------- 1) Status-Reste leeren ----------
do $$ begin
  if to_regclass('public.status_views') is not null then delete from public.status_views; end if;
  if to_regclass('public.status_posts') is not null then delete from public.status_posts; end if;
end $$;

-- ---------- 2) Neue Nachrichtenarten ----------
alter table public.messages drop constraint if exists messages_media_type_check;
alter table public.messages add constraint messages_media_type_check
  check (media_type is null or media_type in ('image', 'audio', 'sound', 'video', 'file'));

-- Video und Datei brauchen eine Liste in media (der Pfad-Check aus migration-12.sql gilt auch hier)
alter table public.messages drop constraint if exists messages_att_media_check;
alter table public.messages add constraint messages_att_media_check
  check (media_type is null or media_type not in ('video', 'file') or (media is not null and jsonb_array_length(media) <= 2));

-- ---------- 3) Speicher chat-media ----------
update storage.buckets
   set file_size_limit = 26214400,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'audio/*',
                                  'video/mp4', 'video/webm', 'video/quicktime',
                                  'application/pdf', 'text/plain', 'application/octet-stream']
 where id = 'chat-media';

-- ---------- 4) Kontingent für Videos und Dateien ----------
create or replace function public.chat_media_usage()
returns jsonb language sql stable security definer set search_path = public, storage as $$
  select jsonb_build_object(
    'mine', coalesce((select sum(coalesce((o.metadata->>'size')::bigint, 0)) from storage.objects o
                       where o.bucket_id = 'chat-media' and (o.owner_id = auth.uid()::text or o.owner = auth.uid())
                         and o.name ~ '/[vf]-[^/]+$'), 0),
    'total', coalesce((select sum(coalesce((o.metadata->>'size')::bigint, 0)) from storage.objects o), 0),
    'mine_max', 157286400,
    'total_max', 943718400,
    'file_max', 26214400);
$$;
revoke all on function public.chat_media_usage() from public, anon;
grant execute on function public.chat_media_usage() to authenticated;

-- Für die Speicher-Regel: nur Videos/Dateien (v-…, f-…) werden gezählt, Fotos und Sprachnachrichten nie
create or replace function public.chat_media_quota_ok(p_name text)
returns boolean language plpgsql stable security definer set search_path = public, storage as $$
declare u jsonb;
begin
  if p_name !~ '/[vf]-[^/]+$' then return true; end if;
  u := public.chat_media_usage();
  return (u->>'mine')::bigint < (u->>'mine_max')::bigint and (u->>'total')::bigint < (u->>'total_max')::bigint;
end $$;
revoke all on function public.chat_media_quota_ok(text) from public, anon;
grant execute on function public.chat_media_quota_ok(text) to authenticated;

-- Einschränkende Regel: gilt zusätzlich zu chat_media_insert (Mitglied des Raums)
drop policy if exists chat_media_quota on storage.objects;
create policy chat_media_quota on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'chat-media' or public.chat_media_quota_ok(name));
