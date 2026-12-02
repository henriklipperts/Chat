-- ============================================================
-- Chat · Migration 12
-- Mehrere Fotos pro Nachricht, zuverlässiges Senden, schnellere Ungelesen-Zähler.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2.sql bis migration-7.sql wurden schon ausgeführt (8 bis 11 sind dafür nicht nötig).
--
-- Was sich ändert:
--   * messages.media: Liste der Fotos einer Nachricht (1 bis 10), je { "p": Pfad, "w": Breite, "h": Höhe }.
--     media_path zeigt weiter auf das erste Foto, damit ältere App-Versionen, Push und Admin-Bereich
--     die Nachricht weiterhin anzeigen können.
--   * messages.client_id: von der App vergebene ID. Ein erneuter Sendeversuch nach einem Netzfehler
--     legt die Nachricht nicht doppelt an.
--   * Eigene hochgeladene Dateien dürfen wieder gelöscht werden (beim Löschen einer Nachricht oder
--     wenn das Senden abbricht). Vorher blieben sie für immer im Speicher liegen.
--   * my_unread_counts(): alle Ungelesen-Zähler mit einer Abfrage statt einer pro Chat.
--   * Admin-Bereich: zeigt alle Fotos einer Nachricht und löscht beim Moderieren alle Dateien.
--
-- Die App funktioniert auch ohne diese Migration: mehrere Fotos gehen dann als einzelne Nachrichten raus.
-- ============================================================

-- ---------- Spalten ----------
alter table public.messages add column if not exists media jsonb;
alter table public.messages add column if not exists client_id uuid;

alter table public.messages drop constraint if exists messages_media_check;
alter table public.messages add constraint messages_media_check
  check (media is null or (jsonb_typeof(media) = 'array' and jsonb_array_length(media) between 1 and 10));

-- Doppelte Sendeversuche derselben Nachricht scheitern an diesem Index (die App holt dann die vorhandene Zeile)
create unique index if not exists messages_user_client on public.messages(user_id, client_id);

-- Jeder Pfad in media muss im Ordner des eigenen Raums liegen (<raum-id>/…) und ein Text sein
create or replace function public.messages_media_valid()
returns trigger language plpgsql set search_path = public as $$
declare e jsonb;
begin
  if new.media is null then return new; end if;
  for e in select * from jsonb_array_elements(new.media) loop
    if jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'p') <> 'string'
       or (e->>'p') not like new.room_id::text || '/%' or (e->>'p') like '%..%' then
      raise exception 'Ungültige Fotoliste';
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.messages_media_valid() from public, anon, authenticated;
drop trigger if exists messages_media_valid on public.messages;
create trigger messages_media_valid before insert or update of media, room_id on public.messages
  for each row execute function public.messages_media_valid();

-- ---------- Speicher: eigene Uploads löschen ----------
drop policy if exists chat_media_delete_own on storage.objects;
create policy chat_media_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'chat-media' and (owner_id = auth.uid()::text or owner = auth.uid()));

-- ---------- Ungelesen-Zähler ----------
create or replace function public.my_unread_counts()
returns table (room_id uuid, n bigint) language sql stable security invoker set search_path = public as $$
  select rm.room_id,
         (select count(*) from public.messages m
           where m.room_id = rm.room_id and m.created_at > rm.last_read and m.user_id <> auth.uid())
    from public.room_members rm
   where rm.user_id = auth.uid()
$$;
revoke all on function public.my_unread_counts() from public, anon;
grant execute on function public.my_unread_counts() to authenticated;

-- ---------- Admin-Bereich: alle Fotos ----------
create or replace function public.admin_get_messages(p_room uuid, p_before timestamptz default null, p_limit int default 50)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  k text;
  lim int := least(greatest(coalesce(p_limit, 50), 1), 200);
  prefix text := p_room::text || '/';
  res jsonb;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select kind into k from public.rooms where id = p_room;
  if k is null then raise exception 'Gruppe nicht gefunden'; end if;
  if k <> 'group' then raise exception 'Privatchats sind nicht einsehbar'; end if;

  with page as (
    select * from public.messages
     where room_id = p_room and (p_before is null or created_at < p_before)
     order by created_at desc, id desc limit lim
  ), msgs as (
    select m.id, m.user_id, m.body, m.created_at, m.edited_at, m.reply_to,
           m.media_type,
           -- nur Pfade im Ordner dieser Gruppe (eine Nachricht könnte sonst auf eine fremde Datei zeigen)
           case when m.media_path like prefix || '%' then m.media_path end as media_path,
           (select jsonb_agg(e) from jsonb_array_elements(case when jsonb_typeof(m.media) = 'array' then m.media else '[]'::jsonb end) e
             where e->>'p' like prefix || '%') as media,
           -- Zitat nur, wenn die zitierte Nachricht in DIESER Gruppe liegt
           (select jsonb_build_object('id', q.id, 'user_id', q.user_id, 'body', left(q.body, 300), 'media_type', q.media_type)
              from public.messages q where q.id = m.reply_to and q.room_id = p_room) as reply,
           coalesce((select jsonb_agg(jsonb_build_object('emoji', x.emoji, 'user_id', x.user_id))
                       from public.reactions x where x.message_id = m.id), '[]'::jsonb) as reactions,
           exists (select 1 from public.room_pins pp where pp.room_id = p_room and pp.message_id = m.id) as pinned
      from page m
  ), pins as (
    select pm.id, pm.user_id, left(pm.body, 300) as body, pm.media_type, pm.created_at, pp.pinned_at
      from public.room_pins pp join public.messages pm on pm.id = pp.message_id and pm.room_id = p_room
     where pp.room_id = p_room
  ), uids as (
    select user_id as id from msgs
    union select (reply->>'user_id')::uuid from msgs where reply is not null
    union select (r->>'user_id')::uuid from msgs, jsonb_array_elements(msgs.reactions) r
    union select user_id from pins
  )
  select jsonb_build_object(
    'room', (select jsonb_build_object('id', r.id, 'name', r.name, 'avatar_path', r.avatar_path, 'is_public', r.is_public, 'created_at', r.created_at,
                                       'member_count', (select count(*) from public.room_members m where m.room_id = r.id))
               from public.rooms r where r.id = p_room),
    'messages', coalesce((select jsonb_agg(to_jsonb(m) order by m.created_at, m.id) from msgs m), '[]'::jsonb),
    'pins', coalesce((select jsonb_agg(to_jsonb(p) order by p.pinned_at desc) from pins p), '[]'::jsonb),
    'users', coalesce((select jsonb_object_agg(p.id, jsonb_build_object('id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color))
                         from public.profiles p where p.id in (select id from uids)), '{}'::jsonb),
    'has_more', (select count(*) from page) = lim
  ) into res;
  return res;
end $$;

create or replace function public.admin_delete_message(p_message bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.messages; k text; path text; paths text[];
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into m from public.messages where id = p_message;
  if not found then raise exception 'Nachricht nicht gefunden'; end if;
  select kind into k from public.rooms where id = m.room_id;
  if k is distinct from 'group' then raise exception 'Privatchats sind nicht einsehbar'; end if;
  path := case when m.media_path like m.room_id::text || '/%' then m.media_path end;
  select coalesce(array_agg(distinct p), '{}') into paths from (
    select path as p where path is not null
    union select e->>'p' from jsonb_array_elements(case when jsonb_typeof(m.media) = 'array' then m.media else '[]'::jsonb end) e
     where e->>'p' like m.room_id::text || '/%'
  ) s;
  delete from public.messages where id = p_message;
  perform public.admin_log('delete_message', 'message', p_message::text,
    jsonb_build_object('room_id', m.room_id, 'room_name', (select name from public.rooms where id = m.room_id),
                       'author_id', m.user_id, 'author', (select username from public.profiles where id = m.user_id),
                       'created_at', m.created_at, 'media_type', m.media_type));
  return jsonb_build_object('media_path', path, 'media_paths', to_jsonb(paths));
end $$;
