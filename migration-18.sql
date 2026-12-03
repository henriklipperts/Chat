-- ============================================================
-- Chat · Migration 18
-- Rechtliches und Sicherheit:
--   1. Sicherheits-Fixes aus der Prüfung (Rechte auf Tabellen und Funktionen, Zeitstempel, Spam-Bremse, Upload-Typen)
--   2. Zustimmung zu Nutzungsbedingungen und Datenschutz (mit Version, Zeitpunkt und Altersangabe)
--   3. Melden von Nachrichten, Sounds und Nutzern (Ansicht im Admin-Bereich unter „Meldungen“)
--   4. Eigene Daten herunterladen und eigenes Konto löschen
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: supabase.sql und migration-2 bis migration-17 wurden schon ausgeführt.
-- ============================================================

-- ============================================================
-- 1. Sicherheit
-- ============================================================

-- 1a) Gruppenmitglieder durften ihre eigene Mitgliedszeile komplett ändern (Supabase gibt neuen Tabellen
--     automatisch alle Rechte). Damit konnte sich jedes Mitglied selbst zum Gruppen-Admin machen oder die Zeile
--     in einen fremden Chat (auch einen Privatchat) verschieben und ihn dann mitlesen.
--     Ab jetzt ist nur noch „zuletzt gelesen“ änderbar.
revoke update on public.room_members from anon, authenticated;
grant update (last_read) on public.room_members to authenticated;

-- 1b) Eigene Nachrichten: nur Text und Bearbeitungszeit änderbar (vorher auch Raum, Zeitstempel, Medienpfade …)
revoke update on public.messages from anon, authenticated;
grant update (body, edited_at) on public.messages to authenticated;

-- 1c) Nicht angemeldete Besucher (anon) brauchen keine Tabelle. Niemand braucht TRUNCATE/TRIGGER/REFERENCES.
revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;
-- Ältere Tabellen hatten Schreibrechte, für die es keine Policy gibt (also ohnehin gesperrt). Aufräumen:
revoke update on public.reactions from authenticated;
revoke insert, update, delete on public.room_pins from authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke insert on public.room_members from authenticated;
revoke all on public.room_invites from authenticated;

-- 1d) Funktionen: nicht angemeldete Besucher dürfen nur noch prüfen, ob ein Benutzername frei ist.
--     (Die Funktionen aus supabase.sql waren für anon aufrufbar. Sie prüften zwar auth.uid(), aber das ist unnötig offen.)
revoke execute on all functions in schema public from public, anon;
grant execute on function public.username_free(text) to anon, authenticated;
-- Die ältesten Funktionen (supabase.sql, migration-2 bis -6) hatten für angemeldete Nutzer nur das PUBLIC-Recht.
-- is_member() steckt in den Zugriffsregeln für Gruppen, Mitglieder und Nachrichten: ohne dieses Recht ist alles leer.
-- (Gleiche Liste wie migration-18-fix.sql)
do $fix$
declare f text;
begin
  foreach f in array array[
    'public.is_member(uuid)', 'public.is_room_admin(uuid)', 'public.is_group_avatar_admin(text)',
    'public.create_group(text, boolean, text[])', 'public.start_dm(text)', 'public.join_room(uuid)',
    'public.add_member(uuid, text)', 'public.remove_member(uuid, uuid)', 'public.pin_message(bigint, boolean)',
    'public.get_invite_code(uuid)', 'public.reset_invite_code(uuid)', 'public.join_by_code(text)',
    'public.set_member_role(uuid, uuid, text)'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $fix$;

-- 1e) Nachrichten: Zeitstempel setzt der Server (vorher konnte man Nachrichten in die Zukunft datieren, die dann
--     dauerhaft unten standen) und eine Spam-Bremse: höchstens 60 Nachrichten pro Minute und Person.
--     Gilt nur für direkte Aufrufe aus der App, nicht für Datenbankfunktionen (Spiele, Anrufe, Umfragen).
create index if not exists messages_user_created on public.messages (user_id, created_at desc);
create or replace function public.messages_guard()
returns trigger language plpgsql set search_path = public as $$
declare n int;
begin
  if current_user in ('authenticated', 'anon') then
    new.created_at := now();
    select count(*) into n from public.messages
     where user_id = new.user_id and created_at > now() - interval '1 minute';
    if n >= 60 then
      raise exception 'Zu viele Nachrichten in kurzer Zeit. Bitte warte einen Moment.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.messages_guard() from public, anon, authenticated;
drop trigger if exists messages_guard on public.messages;
create trigger messages_guard before insert on public.messages
  for each row execute function public.messages_guard();

-- 1f) Uploads: nur passende Dateitypen (vorher waren im Medien- und Bilder-Speicher alle Typen erlaubt, z. B. HTML/SVG)
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'audio/*']
 where id = 'chat-media';
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
 where id = 'avatars';

-- ============================================================
-- 2. Zustimmung zu Nutzungsbedingungen und Datenschutz
-- ============================================================
create table if not exists public.legal_consents (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  version        text not null check (char_length(version) between 1 and 20),
  age_group      text not null check (age_group in ('16+', '13-15')),
  parent_consent boolean not null default false,
  accepted_at    timestamptz not null default now(),
  check (age_group = '16+' or parent_consent)
);
create index if not exists legal_consents_user on public.legal_consents (user_id, accepted_at desc);
alter table public.legal_consents enable row level security;
revoke all on public.legal_consents from anon, authenticated;
grant select on public.legal_consents to authenticated;
drop policy if exists legal_consents_select on public.legal_consents;
create policy legal_consents_select on public.legal_consents for select to authenticated using (user_id = auth.uid());

-- Zustimmen (die App ruft das bei der Registrierung und nach einer neuen Version der Texte auf)
create or replace function public.accept_terms(p_version text, p_age text, p_parent boolean default false)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_version is null or char_length(p_version) not between 1 and 20 then raise exception 'Ungültige Version'; end if;
  if p_age not in ('16+', '13-15') then raise exception 'Bitte gib dein Alter an'; end if;
  if p_age = '13-15' and not coalesce(p_parent, false) then raise exception 'Unter 16 brauchst du die Zustimmung deiner Eltern'; end if;
  insert into public.legal_consents (user_id, version, age_group, parent_consent)
  values (auth.uid(), p_version, p_age, coalesce(p_parent, false)) returning accepted_at into t;
  return t;
end $$;
revoke all on function public.accept_terms(text, text, boolean) from public, anon;
grant execute on function public.accept_terms(text, text, boolean) to authenticated;

create or replace function public.legal_status()
returns jsonb language sql security definer stable set search_path = public as $$
  select to_jsonb(x) from (
    select version, age_group, parent_consent, accepted_at from public.legal_consents
     where user_id = auth.uid() order by accepted_at desc, id desc limit 1) x;
$$;
revoke all on function public.legal_status() from public, anon;
grant execute on function public.legal_status() to authenticated;

-- Neues Konto: Zustimmung aus der Registrierung gleich mit speichern (Zeitpunkt vom Server).
-- Fehlt sie (z. B. Konto im Dashboard angelegt), fragt die App beim ersten Start nach.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v text := new.raw_user_meta_data->>'legal_version'; a text := new.raw_user_meta_data->>'age_group';
        par boolean := coalesce((new.raw_user_meta_data->>'parent_consent')::boolean, false);
begin
  insert into public.profiles (id, username, color)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'username', 'user' || substr(new.id::text, 1, 6)),
          floor(random() * 360)::int);
  insert into public.room_members (room_id, user_id)
  values ('00000000-0000-0000-0000-000000000001', new.id)
  on conflict do nothing;
  if v is not null and char_length(v) between 1 and 20 and (a = '16+' or (a = '13-15' and par)) then
    insert into public.legal_consents (user_id, version, age_group, parent_consent) values (new.id, v, a, par);
  end if;
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ============================================================
-- 3. Melden (Nachrichten, Sounds, Nutzer). Videos und Video-Kommentare nutzen weiter video_reports (migration-9).
-- ============================================================
create table if not exists public.reports (
  id          bigint generated always as identity primary key,
  reporter_id uuid references public.profiles(id) on delete set null,
  kind        text not null check (kind in ('message', 'sound', 'user')),
  target      text not null,                                            -- Nachrichten-ID, Sound-ID oder Nutzer-ID
  target_user uuid references public.profiles(id) on delete set null,   -- wer gemeldet wurde (Verfasser)
  room_id     uuid references public.rooms(id) on delete set null,
  room_kind   text,
  snapshot    text,      -- Text der gemeldeten Nachricht zum Zeitpunkt der Meldung (auch aus Privatchats: die meldende
  media_type  text,      -- Person gibt ihn bewusst weiter, sonst bleiben Privatchats für Admins unlesbar)
  reason      text check (reason is null or char_length(reason) <= 300),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  action      text
);
create unique index if not exists reports_once on public.reports (reporter_id, kind, target) where resolved_at is null;
create index if not exists reports_open on public.reports (created_at desc) where resolved_at is null;
create index if not exists reports_reporter on public.reports (reporter_id, created_at desc);
alter table public.reports enable row level security;   -- keine Policies: nur über die Funktionen
revoke all on public.reports from anon, authenticated;

create or replace function public.report_content(p_kind text, p_target text, p_reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m public.messages; s public.sounds; tu uuid; rk text; n int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_reason is not null and char_length(p_reason) > 300 then raise exception 'Grund zu lang'; end if;
  select count(*) into n from public.reports where reporter_id = me and created_at > now() - interval '1 hour';
  if n >= 20 then raise exception 'Zu viele Meldungen. Bitte versuche es später noch einmal.'; end if;
  if p_kind = 'message' then
    if p_target !~ '^[0-9]{1,18}$' then raise exception 'Nachricht nicht gefunden'; end if;
    select * into m from public.messages where id = p_target::bigint;
    if not found or not public.is_member(m.room_id) then raise exception 'Nachricht nicht gefunden'; end if;
    if m.user_id = me then raise exception 'Eigene Nachrichten kann man nicht melden'; end if;
    select kind into rk from public.rooms where id = m.room_id;
    if exists (select 1 from public.reports where reporter_id = me and kind = 'message' and target = p_target and resolved_at is null) then return 'schon'; end if;
    insert into public.reports (reporter_id, kind, target, target_user, room_id, room_kind, snapshot, media_type, reason)
    values (me, 'message', p_target, m.user_id, m.room_id, rk, left(m.body, 2000), m.media_type, p_reason);
  elsif p_kind = 'sound' then
    if p_target !~* '^[0-9a-f-]{36}$' then raise exception 'Sound nicht gefunden'; end if;
    select * into s from public.sounds where id = p_target::uuid;
    if not found then raise exception 'Sound nicht gefunden'; end if;
    if s.created_by = me then raise exception 'Eigene Sounds kann man nicht melden'; end if;
    if exists (select 1 from public.reports where reporter_id = me and kind = 'sound' and target = p_target and resolved_at is null) then return 'schon'; end if;
    insert into public.reports (reporter_id, kind, target, target_user, snapshot, reason)
    values (me, 'sound', p_target, s.created_by, s.emoji || ' ' || s.name, p_reason);
  elsif p_kind = 'user' then
    if p_target !~* '^[0-9a-f-]{36}$' then raise exception 'Nutzer nicht gefunden'; end if;
    tu := p_target::uuid;
    if not exists (select 1 from public.profiles where id = tu) then raise exception 'Nutzer nicht gefunden'; end if;
    if tu = me then raise exception 'Du kannst dich nicht selbst melden'; end if;
    if exists (select 1 from public.reports where reporter_id = me and kind = 'user' and target = p_target and resolved_at is null) then return 'schon'; end if;
    insert into public.reports (reporter_id, kind, target, target_user, snapshot, reason)
    values (me, 'user', p_target, tu, (select username from public.profiles where id = tu), p_reason);
  else
    raise exception 'Unbekannte Art';
  end if;
  return 'ok';
end $$;
revoke all on function public.report_content(text, text, text) from public, anon;
grant execute on function public.report_content(text, text, text) to authenticated;

-- Admin: alle Meldungen (auch die von Videos) in einer Liste
create or replace function public.admin_list_reports(p_open boolean default true, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare res jsonb; total bigint;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  p_limit := least(greatest(coalesce(p_limit, 50), 1), 100); p_offset := greatest(coalesce(p_offset, 0), 0);
  with all_r as (
    select 'r' as src, r.id, r.kind, r.target, r.reason, r.created_at, r.resolved_at, r.action,
           r.reporter_id, r.target_user, r.room_id, r.room_kind, r.snapshot, r.media_type,
           null::uuid as video_id, null::bigint as comment_id
      from public.reports r
    union all
    select 'v', v.id, case when v.comment_id is null then 'video' else 'comment' end, v.video_id::text, v.reason, v.created_at, v.resolved_at, null,
           v.reporter_id, coalesce(c.user_id, vi.user_id), null, null,
           coalesce(c.body, vi.description), null, v.video_id, v.comment_id
      from public.video_reports v
      left join public.videos vi on vi.id = v.video_id
      left join public.video_comments c on c.id = v.comment_id
  ), f as (select * from all_r where (resolved_at is null) = coalesce(p_open, true))
  select (select count(*) from f),
         coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
    into total, res
    from (
      select f.*, rp.username as reporter, tp.username as target_name, tp.avatar_path as target_avatar, tp.color as target_color,
             ro.name as room_name,
             case when f.kind = 'message' then exists (select 1 from public.messages mm where mm.id = f.target::bigint)
                  when f.kind = 'sound' then exists (select 1 from public.sounds ss where ss.id = f.target::uuid)
                  when f.kind = 'user' then exists (select 1 from public.profiles pp where pp.id = f.target::uuid)
                  else exists (select 1 from public.videos vv where vv.id = f.video_id) end as still_there,
             (select count(*) from all_r o where o.kind = f.kind and o.target = f.target and o.resolved_at is null) as open_same
        from f
        left join public.profiles rp on rp.id = f.reporter_id
        left join public.profiles tp on tp.id = f.target_user
        left join public.rooms ro on ro.id = f.room_id and ro.kind = 'group'   -- Namen von Privatchats gibt es nicht
       order by f.created_at desc
       limit p_limit offset p_offset
    ) x;
  return jsonb_build_object('items', res, 'total', total);
end $$;
revoke all on function public.admin_list_reports(boolean, int, int) from public, anon;
grant execute on function public.admin_list_reports(boolean, int, int) to authenticated;

-- Admin: Meldung erledigen. p_delete = true löscht dabei die gemeldete Nachricht bzw. den gemeldeten Sound
-- (auch in Privatchats, aber nur genau diese gemeldete Nachricht). Alle offenen Meldungen zum selben Ziel werden mit erledigt.
create or replace function public.admin_resolve_report(p_id bigint, p_delete boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.reports; path text; act text := 'dismiss'; m public.messages;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into r from public.reports where id = p_id;
  if not found then raise exception 'Meldung nicht gefunden'; end if;
  if coalesce(p_delete, false) then
    if r.kind = 'message' then
      select * into m from public.messages where id = r.target::bigint;
      if found then
        path := case when m.media_path like m.room_id::text || '/%' and r.room_kind = 'group' then m.media_path end;
        delete from public.messages where id = m.id;
      end if;
      act := 'delete';
    elsif r.kind = 'sound' then
      select s.path into path from public.sounds s where s.id = r.target::uuid;
      delete from public.sounds where id = r.target::uuid;
      act := 'delete';
    else
      raise exception 'Nutzer werden im Reiter „Nutzer“ gesperrt';
    end if;
  end if;
  update public.reports set resolved_at = now(), resolved_by = auth.uid(), action = act
   where kind = r.kind and target = r.target and resolved_at is null;
  perform public.admin_log(case when act = 'delete' then 'delete_reported' else 'resolve_report' end, r.kind, r.target,
    jsonb_build_object('reason', r.reason, 'author', (select username from public.profiles where id = r.target_user),
                       'room_name', (select name from public.rooms where id = r.room_id and kind = 'group'),
                       'private', r.room_kind = 'dm'));
  return jsonb_build_object('path', path, 'kind', r.kind);
end $$;
revoke all on function public.admin_resolve_report(bigint, boolean) from public, anon;
grant execute on function public.admin_resolve_report(bigint, boolean) to authenticated;

-- ============================================================
-- 4. Eigene Daten: herunterladen und Konto löschen
-- ============================================================

-- Alle eigenen Daten als JSON (DSGVO Art. 15/20). Enthält nur eigene Inhalte, keine Nachrichten anderer.
create or replace function public.export_my_data()
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  return jsonb_build_object(
    'erstellt_am', now(),
    'konto', (select jsonb_build_object('id', u.id, 'email', u.email, 'registriert', u.created_at) from auth.users u where u.id = me),
    'profil', (select to_jsonb(p) from public.profiles p where p.id = me),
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

-- Eigene Dateien im Speicher (die App löscht sie vor dem Konto über die Storage-API; Supabase erlaubt das Löschen
-- von Dateien nur dort, nicht per SQL). Gruppenbilder (groups/…) gehören der Gruppe und bleiben.
create or replace function public.my_storage_files()
returns jsonb language sql security definer stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('bucket', o.bucket_id, 'name', o.name)), '[]'::jsonb)
    from storage.objects o
   where auth.uid() is not null
     and o.bucket_id in ('chat-media', 'avatars', 'sounds', 'videos')
     and o.name not like 'groups/%'
     and (o.owner = auth.uid() or o.owner_id = auth.uid()::text
          or (o.bucket_id in ('avatars', 'sounds', 'videos') and (storage.foldername(o.name))[1] = auth.uid()::text));
$$;
revoke all on function public.my_storage_files() from public, anon;
grant execute on function public.my_storage_files() to authenticated;

-- Konto endgültig löschen. Zur Bestätigung muss der eigene Benutzername übergeben werden.
-- Löscht: Anmeldung (auth.users) und damit Profil, eigene Nachrichten, Reaktionen, Stimmen, Videos, Kommentare,
-- Favoriten, Push-Geräte, Zustimmungen; außerdem die eigenen Sounds. Ist man einziger Admin einer Gruppe,
-- wird das am längsten dabei gewesene Mitglied Admin.
create or replace function public.delete_my_account(p_confirm text)
returns void language plpgsql security definer set search_path = public, auth as $$
declare me uuid := auth.uid(); nm text; g record;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select username into nm from public.profiles where id = me;
  if nm is null or lower(trim(coalesce(p_confirm, ''))) <> lower(nm) then raise exception 'Benutzername stimmt nicht'; end if;
  if exists (select 1 from public.site_admins where user_id = me) then
    raise exception 'Site-Admins können ihr Konto nicht selbst löschen. Erst aus site_admins austragen.';
  end if;
  for g in select m.room_id from public.room_members m join public.rooms r on r.id = m.room_id
            where m.user_id = me and m.role = 'admin' and r.kind = 'group'
              and not exists (select 1 from public.room_members o where o.room_id = m.room_id and o.user_id <> me and o.role = 'admin')
  loop
    update public.room_members set role = 'admin'
     where room_id = g.room_id and user_id = (select user_id from public.room_members where room_id = g.room_id and user_id <> me order by joined_at limit 1);
  end loop;
  delete from public.sounds where created_by = me;
  delete from auth.users where id = me;
end $$;
revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;

notify pgrst, 'reload schema';
