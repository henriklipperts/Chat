-- ============================================================
-- migration-19.sql: Leistung (schnellerer Start, schnellere Abfragen)
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Ändert keine Daten und keine Zugriffsregeln.
--
-- 1. my_chat_list(): die ganze Chatliste in EINER Abfrage (Chats, Mitglieder, Profile, letzte Nachricht,
--    Ungelesen-Zähler, mögliche @-Erwähnungen). Vorher waren es beim Start vier Abfragen nacheinander.
--    Läuft mit den Rechten der angemeldeten Person (security invoker): Die Zugriffsregeln (RLS) gelten wie bisher,
--    man sieht also nur eigene Chats.
-- 2. Fehlende Indizes:
--    - room_members(user_id): „meine Chats“ (Start, Ungelesen, Zugriffsregeln) ohne die ganze Tabelle zu lesen
--    - messages(reply_to): Löschen einer Nachricht muss sonst alle Nachrichten nach Antworten darauf durchsuchen
--    (Letzte Nachricht und Ungelesen-Zähler nutzen den vorhandenen Index messages(room_id, created_at).)
--
-- Ohne diese Migration funktioniert die App weiter wie bisher (sie merkt, dass die Funktion fehlt).
-- ============================================================

create index if not exists room_members_user on public.room_members (user_id);
create index if not exists messages_reply_to on public.messages (reply_to) where reply_to is not null;

create or replace function public.my_chat_list()
returns jsonb language sql stable security invoker set search_path = public as $$
  with mine as (
    select rm.room_id, rm.last_read, rm.role
      from public.room_members rm
     where rm.user_id = auth.uid()
  ), people as (
    select distinct m.user_id
      from public.room_members m join mine on mine.room_id = m.room_id
  )
  select jsonb_build_object(
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
        'room', to_jsonb(r),
        'last_read', mine.last_read,
        'role', mine.role,
        'members', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'last_read', m.last_read)), '[]'::jsonb)
                      from public.room_members m where m.room_id = r.id),
        'last', (select jsonb_build_object('id', l.id, 'room_id', l.room_id, 'body', l.body, 'user_id', l.user_id,
                                           'created_at', l.created_at, 'media_type', l.media_type, 'media', l.media)
                   from public.messages l where l.room_id = r.id order by l.created_at desc limit 1),
        'unread', (select count(*) from public.messages u
                    where u.room_id = r.id and u.created_at > mine.last_read and u.user_id <> auth.uid()),
        -- ungelesene Nachrichten mit „@“ (die App prüft, ob wirklich ich gemeint bin)
        'ment', case when r.kind = 'group' then (
                  select coalesce(jsonb_agg(x.body), '[]'::jsonb) from (
                    select u.body from public.messages u
                     where u.room_id = r.id and u.created_at > mine.last_read and u.user_id <> auth.uid() and u.body like '%@%'
                     order by u.created_at desc limit 20) x)
                else '[]'::jsonb end
      ))
        from mine join public.rooms r on r.id = mine.room_id), '[]'::jsonb),
    'profiles', coalesce((
      select jsonb_agg(to_jsonb(p)) from public.profiles p join people on people.user_id = p.id), '[]'::jsonb)
  )
$$;
revoke all on function public.my_chat_list() from public, anon;
grant execute on function public.my_chat_list() to authenticated;

-- Supabase/PostgREST: neue Funktion sofort bekannt machen
notify pgrst, 'reload schema';
