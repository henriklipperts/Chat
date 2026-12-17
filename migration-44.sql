-- ============================================================
-- Chat · Migration 44
-- Dateien und Videos: Schutz beim Hochladen und Dateiname in Meldungen.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-43.sql (Dateien und Videos) und migration-24.sql (Blockieren, Chat-Anfragen).
--
-- Was sich ändert:
--   * Hochladen in den Speicher chat-media (Fotos, Sprachnachrichten, Videos, Dateien) geht nicht mehr,
--     - wenn das eigene Konto gesperrt ist,
--     - im Privatchat, wenn eine der beiden Personen die andere blockiert hat,
--     - im Privatchat, solange die Chat-Anfrage noch offen ist (dann gehen ohnehin nur Textnachrichten).
--     Vorher wurden Nachrichten in diesen Fällen schon abgelehnt, die Datei landete aber trotzdem im Speicher.
--   * Meldungen von Video- und Datei-Nachrichten ohne Text zeigen im Admin-Bereich „🎬 Video“ bzw. „📎 Datei: Name“
--     statt eines leeren Inhalts.
-- ============================================================

-- ---------- Hochladen nur, wenn auch Senden erlaubt ist ----------
create or replace function public.chat_upload_allowed(p_name text)
returns boolean language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid(); f text[]; rid uuid; other uuid;
begin
  if me is null or public.is_banned(me) then return false; end if;
  f := storage.foldername(p_name);
  if coalesce(array_length(f, 1), 0) <> 1
     or f[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return true;   -- andere Pfade regelt weiter chat_media_insert (Mitglied des Raums)
  end if;
  rid := f[1]::uuid;
  if exists (select 1 from public.rooms where id = rid and kind = 'dm') then
    select user_id into other from public.room_members where room_id = rid and user_id <> me limit 1;
    if other is not null and public.is_blocked_between(me, other) then return false; end if;
    if exists (select 1 from public.chat_requests where room_id = rid and status = 'pending') then return false; end if;
  end if;
  return true;
end $$;
revoke all on function public.chat_upload_allowed(text) from public, anon;
grant execute on function public.chat_upload_allowed(text) to authenticated;

-- Einschränkende Regel: gilt zusätzlich zu chat_media_insert und chat_media_quota
drop policy if exists chat_media_guard on storage.objects;
create policy chat_media_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'chat-media' or public.chat_upload_allowed(name));

-- ---------- Meldungen: Dateiname statt leerem Inhalt ----------
create or replace function public.reports_file_snapshot()
returns trigger language plpgsql security definer set search_path = public as $$
declare m public.messages;
begin
  if new.kind = 'message' and new.media_type in ('video', 'file') and coalesce(new.snapshot, '') = '' and new.target ~ '^[0-9]{1,18}$' then
    select * into m from public.messages where id = new.target::bigint;
    if found then
      new.snapshot := case when m.media_type = 'video' then '🎬 Video'
                           else '📎 Datei: ' || coalesce(left(m.media->0->>'n', 200), '') end;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.reports_file_snapshot() from public, anon, authenticated;
drop trigger if exists reports_file_snapshot on public.reports;
create trigger reports_file_snapshot before insert on public.reports
  for each row execute function public.reports_file_snapshot();
