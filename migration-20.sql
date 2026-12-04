-- ============================================================
-- migration-20.sql: Online-Status „zuletzt online“ und Privatsphäre-Schalter
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar.
--
-- Wer GERADE online ist, läuft weiter nur live über den Realtime-Kanal „presence“ (nichts wird gespeichert).
-- Neu ist nur EIN Zeitpunkt je Person: wann sie zuletzt online war. Er wird überschrieben, nicht gesammelt.
-- - user_seen(user_id, last_seen, hidden)
-- - touch_seen(): setzt last_seen auf jetzt (höchstens alle 30 s ein Schreibzugriff; die App ruft es beim Öffnen,
--   beim Wegwechseln und alle 5 Minuten bei offener App auf)
-- - set_online_hidden(bool): Online-Status verbergen. Dann wird last_seen gelöscht und nicht mehr gespeichert,
--   und andere sehen weder „online“ noch „zuletzt online“.
-- - Lesen: alle Angemeldeten sehen last_seen der anderen, außer bei verborgenem Status oder gesperrtem Konto.
-- - export_my_data() enthält den Eintrag.
--
-- Ohne diese Migration zeigt die App weiter nur „online“ (live), ohne „zuletzt online“.
-- ============================================================

create table if not exists public.user_seen (
  user_id   uuid primary key references public.profiles(id) on delete cascade,
  last_seen timestamptz,
  hidden    boolean not null default false
);
alter table public.user_seen enable row level security;
revoke all on public.user_seen from public, anon, authenticated;
grant select on public.user_seen to authenticated;

drop policy if exists user_seen_read on public.user_seen;
create policy user_seen_read on public.user_seen for select to authenticated using (
  user_id = auth.uid()
  or (not hidden and not exists (select 1 from public.profiles p where p.id = user_seen.user_id and p.banned_at is not null))
);

create or replace function public.touch_seen()
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.user_seen as s (user_id, last_seen) values (me, now())
  on conflict (user_id) do update set last_seen = now()
   where not s.hidden and (s.last_seen is null or s.last_seen < now() - interval '30 seconds');
end $$;
revoke all on function public.touch_seen() from public, anon;
grant execute on function public.touch_seen() to authenticated;

create or replace function public.set_online_hidden(p_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); h boolean := coalesce(p_hidden, false);
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.user_seen as s (user_id, last_seen, hidden) values (me, case when h then null else now() end, h)
  on conflict (user_id) do update set hidden = h, last_seen = case when h then null else now() end;
end $$;
revoke all on function public.set_online_hidden(boolean) from public, anon;
grant execute on function public.set_online_hidden(boolean) to authenticated;

-- Eigene Daten: wie migration-18, zusätzlich „online_status“
create or replace function public.export_my_data()
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  return jsonb_build_object(
    'erstellt_am', now(),
    'konto', (select jsonb_build_object('id', u.id, 'email', u.email, 'registriert', u.created_at) from auth.users u where u.id = me),
    'profil', (select to_jsonb(p) from public.profiles p where p.id = me),
    'online_status', (select jsonb_build_object('zuletzt_online', s.last_seen, 'verborgen', s.hidden) from public.user_seen s where s.user_id = me),
    'zustimmungen', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.accepted_at) from public.legal_consents c where c.user_id = me), '[]'),
    'chats', coalesce((select jsonb_agg(jsonb_build_object('room_id', r.id, 'art', r.kind, 'name', r.name, 'rolle', m.role, 'beigetreten', m.joined_at))
                        from public.room_members m join public.rooms r on r.id = m.room_id where m.user_id = me), '[]'),
    'nachrichten', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'room_id', x.room_id, 'text', x.body, 'gesendet', x.created_at,
                        'bearbeitet', x.edited_at, 'medien_typ', x.media_type, 'medien', coalesce(x.media, to_jsonb(x.media_path)), 'antwort_auf', x.reply_to) order by x.created_at)
                        from public.messages x where x.user_id = me), '[]'),
    'reaktionen', coalesce((select jsonb_agg(jsonb_build_object('nachricht', r.message_id, 'emoji', r.emoji)) from public.reactions r where r.user_id = me), '[]'),
    'umfrage_stimmen', coalesce((select jsonb_agg(to_jsonb(v) - 'user_id') from public.poll_votes v where v.user_id = me), '[]'),
    'sounds', coalesce((select jsonb_agg(to_jsonb(s)) from public.sounds s where s.created_by = me), '[]'),
    'sound_favoriten', coalesce((select jsonb_agg(f.sound_id) from public.sound_favorites f where f.user_id = me), '[]'),
    'videos', coalesce((select jsonb_agg(to_jsonb(v)) from public.videos v where v.user_id = me), '[]'),
    'video_kommentare', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id') from public.video_comments c where c.user_id = me), '[]'),
    'video_likes', coalesce((select jsonb_agg(l.video_id) from public.video_likes l where l.user_id = me), '[]'),
    'video_gespeichert', coalesce((select jsonb_agg(s.video_id) from public.video_saves s where s.user_id = me), '[]'),
    'spiele', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'art', g.kind, 'status', g.status, 'gewinner', g.winner, 'erstellt', g.created_at))
                        from public.games g where g.player_x = me or g.player_o = me), '[]'),
    'schach_wertung', (select to_jsonb(c) - 'user_id' from public.chess_ratings c where c.user_id = me),
    'anrufe', coalesce((select jsonb_agg(jsonb_build_object('anruf', c.call_id, 'beigetreten', c.joined_at, 'verlassen', c.left_at)) from public.call_participants c where c.user_id = me), '[]'),
    'push_geraete', (select count(*) from public.push_subscriptions s where s.user_id = me),
    'meine_meldungen', coalesce((select jsonb_agg(jsonb_build_object('art', r.kind, 'grund', r.reason, 'am', r.created_at)) from public.reports r where r.reporter_id = me), '[]')
  );
end $$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
