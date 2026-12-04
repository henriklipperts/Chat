-- ============================================================
-- migration-21.sql: Fragen vom Admin („Frage an alle“) als Pflicht-Popup
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar.
--
-- Der Site-Admin stellt im Admin-Bereich eine Frage an alle oder an ausgewählte Personen:
--   poll   = Umfrage mit Antwortmöglichkeiten (2–10, eine Antwort)
--   yesno  = Ja/Nein (choice 0 = Ja, 1 = Nein)
--   text   = Freitext (bis 2000 Zeichen)
--   stars  = Sterne-Bewertung 1–5
--   notice = Ankündigung, bestätigt mit „Verstanden“
-- Bei allen anderen erscheint sie sofort als Vollbild (live über Realtime, sonst beim nächsten Öffnen der App)
-- und lässt sich erst schließen, wenn sie beantwortet ist. Jede Person antwortet genau einmal.
--
-- Datenschutz / Rechte:
-- - site_questions: lesen darf nur, an wen die Frage geht (solange sie offen ist), und der Admin. Schreiben nur über admin_*-Funktionen.
-- - site_question_answers: KEIN direkter Zugriff für irgendwen. Antworten gehen nur über answer_question()
--   (nur die eigene, nur einmal, nur für offene Fragen an einen selbst). Ergebnisse liefert nur
--   admin_question_results(), und die prüft is_site_admin(). Andere Nutzer sehen weder Ergebnisse noch fremde Antworten.
-- - Konto löschen löscht die eigenen Antworten mit (on delete cascade). export_my_data() enthält sie.
-- ============================================================

create table if not exists public.site_questions (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('poll', 'yesno', 'text', 'stars', 'notice')),
  title      text not null check (char_length(title) between 1 and 200),
  body       text check (body is null or char_length(body) <= 2000),
  options    jsonb,
  audience   uuid[],                 -- null = alle
  ends_at    timestamptz,            -- optional: danach nicht mehr offen
  closed_at  timestamptz,            -- vom Admin beendet
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists site_questions_created on public.site_questions(created_at desc);

create table if not exists public.site_question_answers (
  question_id uuid not null references public.site_questions(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  choice      smallint,
  answer_text text check (answer_text is null or char_length(answer_text) <= 2000),
  stars       smallint check (stars is null or stars between 1 and 5),
  answered_at timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index if not exists site_question_answers_user on public.site_question_answers(user_id);

alter table public.site_questions enable row level security;
alter table public.site_question_answers enable row level security;   -- keine Policies: kein direkter Zugriff
revoke all on public.site_questions from public, anon, authenticated;
revoke all on public.site_question_answers from public, anon, authenticated;
grant select on public.site_questions to authenticated;               -- gefiltert durch die Policy unten (auch für Realtime)

-- Ist die Frage für mich gerade offen? (an mich gerichtet, nicht beendet, nicht abgelaufen, nicht von mir selbst)
create or replace function public.question_open_for_me(q public.site_questions)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null
     and q.closed_at is null
     and (q.ends_at is null or q.ends_at > now())
     and (q.audience is null or auth.uid() = any(q.audience))
     and q.created_by is distinct from auth.uid()
     and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.banned_at is not null);
$$;
revoke all on function public.question_open_for_me(public.site_questions) from public, anon;
grant execute on function public.question_open_for_me(public.site_questions) to authenticated;

drop policy if exists site_questions_read on public.site_questions;
create policy site_questions_read on public.site_questions for select to authenticated
  using (public.is_site_admin() or public.question_open_for_me(site_questions));

-- Live: neue Fragen kommen sofort an (Realtime prüft die Policy je Empfänger)
do $$ begin
  begin alter publication supabase_realtime add table public.site_questions; exception when others then null; end;
end $$;

/* ---------- Für alle: offene Fragen holen und beantworten ---------- */
create or replace function public.my_open_questions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'title', q.title, 'body', q.body, 'options', q.options,
                                        'ends_at', q.ends_at, 'created_at', q.created_at) order by q.created_at)
      from public.site_questions q
     where public.question_open_for_me(q)
       and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = me)), '[]'::jsonb);
end $$;
revoke all on function public.my_open_questions() from public, anon;
grant execute on function public.my_open_questions() to authenticated;

create or replace function public.answer_question(p_id uuid, p_choice int default null, p_text text default null, p_stars int default null)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); q public.site_questions; t text := nullif(btrim(coalesce(p_text, '')), '');
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into q from public.site_questions where id = p_id;
  if q.id is null or not public.question_open_for_me(q) then raise exception 'Diese Frage ist nicht mehr offen'; end if;
  if exists (select 1 from public.site_question_answers where question_id = p_id and user_id = me) then raise exception 'Schon beantwortet'; end if;
  if q.kind = 'poll' and (p_choice is null or p_choice < 0 or p_choice >= jsonb_array_length(q.options)) then raise exception 'Bitte eine Antwort wählen'; end if;
  if q.kind = 'yesno' and (p_choice is null or p_choice not in (0, 1)) then raise exception 'Bitte Ja oder Nein wählen'; end if;
  if q.kind = 'stars' and (p_stars is null or p_stars not between 1 and 5) then raise exception 'Bitte 1 bis 5 Sterne wählen'; end if;
  if q.kind = 'text' and (t is null or char_length(t) > 2000) then raise exception 'Bitte eine Antwort schreiben (höchstens 2000 Zeichen)'; end if;
  insert into public.site_question_answers (question_id, user_id, choice, answer_text, stars)
  values (p_id, me,
          case when q.kind in ('poll', 'yesno') then p_choice end,
          case when q.kind = 'text' then t end,
          case when q.kind = 'stars' then p_stars end)
  on conflict (question_id, user_id) do nothing;
  if not found then raise exception 'Schon beantwortet'; end if;
end $$;
revoke all on function public.answer_question(uuid, int, text, int) from public, anon;
grant execute on function public.answer_question(uuid, int, text, int) to authenticated;

/* ---------- Nur Admin: anlegen, Liste, Ergebnisse, beenden, löschen ---------- */
-- Wie viele Personen die Frage bekommen (ohne gesperrte Konten und ohne den Admin, der sie gestellt hat)
create or replace function public.question_target_count(q public.site_questions)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.profiles p
   where p.banned_at is null and p.id is distinct from q.created_by
     and (q.audience is null or p.id = any(q.audience));
$$;
revoke all on function public.question_target_count(public.site_questions) from public, anon, authenticated;

create or replace function public.admin_create_question(p_kind text, p_title text, p_body text default null, p_options jsonb default null,
                                                        p_audience uuid[] default null, p_ends_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare tt text := btrim(coalesce(p_title, '')); bd text := nullif(btrim(coalesce(p_body, '')), ''); opts jsonb := null; aud uuid[] := null; nid uuid;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  if p_kind is null or p_kind not in ('poll', 'yesno', 'text', 'stars', 'notice') then raise exception 'Unbekannte Art'; end if;
  if char_length(tt) < 1 or char_length(tt) > 200 then raise exception 'Titel fehlt oder ist zu lang (höchstens 200 Zeichen)'; end if;
  if bd is not null and char_length(bd) > 2000 then raise exception 'Text zu lang (höchstens 2000 Zeichen)'; end if;
  if p_kind = 'poll' then
    if p_options is null or jsonb_typeof(p_options) <> 'array' then raise exception 'Antwortmöglichkeiten fehlen'; end if;
    select jsonb_agg(btrim(x)) into opts from jsonb_array_elements_text(p_options) x where btrim(x) <> '';
    if opts is null or jsonb_array_length(opts) < 2 or jsonb_array_length(opts) > 10 then raise exception 'Bitte 2 bis 10 Antwortmöglichkeiten'; end if;
    if exists (select 1 from jsonb_array_elements_text(opts) x where char_length(x) > 200) then raise exception 'Antwort zu lang (höchstens 200 Zeichen)'; end if;
  end if;
  if p_audience is not null then
    select array_agg(distinct p.id) into aud from public.profiles p where p.id = any(p_audience) and p.id <> auth.uid();
    if aud is null then raise exception 'Bitte mindestens eine Person wählen'; end if;
  end if;
  if p_ends_at is not null and p_ends_at <= now() then raise exception 'Das Ende muss in der Zukunft liegen'; end if;
  insert into public.site_questions (kind, title, body, options, audience, ends_at, created_by)
  values (p_kind, tt, bd, opts, aud, p_ends_at, auth.uid()) returning id into nid;
  perform public.admin_log('create_question', 'question', nid::text,
    jsonb_build_object('title', tt, 'kind', p_kind, 'audience', coalesce(cardinality(aud), 0)));
  return nid;
end $$;
revoke all on function public.admin_create_question(text, text, text, jsonb, uuid[], timestamptz) from public, anon;
grant execute on function public.admin_create_question(text, text, text, jsonb, uuid[], timestamptz) to authenticated;

create or replace function public.admin_list_questions(p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.site_questions),
    'items', coalesce((select jsonb_agg(x order by x.created_at desc) from (
      select q.id, q.kind, q.title, q.created_at, q.ends_at, q.closed_at, q.audience is null as to_all,
             case when q.closed_at is not null then 'closed' when q.ends_at is not null and q.ends_at <= now() then 'ended' else 'open' end as status,
             (select count(*) from public.site_question_answers a where a.question_id = q.id)::int as answered,
             public.question_target_count(q) as target
        from public.site_questions q order by q.created_at desc
       limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_list_questions(int, int) from public, anon;
grant execute on function public.admin_list_questions(int, int) to authenticated;

create or replace function public.admin_question_results(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q public.site_questions; n int;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into q from public.site_questions where id = p_id;
  if q.id is null then raise exception 'Frage nicht gefunden'; end if;
  n := case q.kind when 'poll' then jsonb_array_length(q.options) when 'yesno' then 2 when 'stars' then 5 else 0 end;
  return jsonb_build_object(
    'id', q.id, 'kind', q.kind, 'title', q.title, 'body', q.body, 'options', q.options, 'to_all', q.audience is null,
    'created_at', q.created_at, 'ends_at', q.ends_at, 'closed_at', q.closed_at,
    'status', case when q.closed_at is not null then 'closed' when q.ends_at is not null and q.ends_at <= now() then 'ended' else 'open' end,
    'target', public.question_target_count(q),
    'answered', (select count(*) from public.site_question_answers a where a.question_id = q.id),
    -- Anzahl je Antwort (Umfrage: je Möglichkeit, Ja/Nein: [Ja, Nein], Sterne: [1★ … 5★])
    'counts', (select coalesce(jsonb_agg(c order by i), '[]'::jsonb) from (
                 select i, (select count(*) from public.site_question_answers a
                             where a.question_id = q.id and (case when q.kind = 'stars' then a.stars - 1 else a.choice end) = i)::int as c
                   from generate_series(0, n - 1) i) s),
    'avg_stars', (select round(avg(a.stars)::numeric, 1) from public.site_question_answers a where a.question_id = q.id and q.kind = 'stars'),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('user_id', a.user_id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color,
                          'choice', a.choice, 'text', a.answer_text, 'stars', a.stars, 'at', a.answered_at) order by a.answered_at)
                        from public.site_question_answers a left join public.profiles p on p.id = a.user_id where a.question_id = q.id), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color) order by lower(p.username))
                        from public.profiles p
                        where p.banned_at is null and p.id is distinct from q.created_by and (q.audience is null or p.id = any(q.audience))
                          and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = p.id)), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_question_results(uuid) from public, anon;
grant execute on function public.admin_question_results(uuid) to authenticated;

create or replace function public.admin_close_question(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare tt text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  update public.site_questions set closed_at = now() where id = p_id and closed_at is null returning title into tt;
  if tt is not null then perform public.admin_log('close_question', 'question', p_id::text, jsonb_build_object('title', tt)); end if;
end $$;
revoke all on function public.admin_close_question(uuid) from public, anon;
grant execute on function public.admin_close_question(uuid) to authenticated;

create or replace function public.admin_delete_question(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare tt text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  delete from public.site_questions where id = p_id returning title into tt;
  if tt is not null then perform public.admin_log('delete_question', 'question', p_id::text, jsonb_build_object('title', tt)); end if;
end $$;
revoke all on function public.admin_delete_question(uuid) from public, anon;
grant execute on function public.admin_delete_question(uuid) to authenticated;

-- Eigene Daten: wie migration-20, zusätzlich „admin_fragen“ (eigene Antworten)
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
    'admin_fragen', coalesce((select jsonb_agg(jsonb_build_object('frage', q.title, 'art', q.kind, 'auswahl', a.choice, 'text', a.answer_text, 'sterne', a.stars, 'am', a.answered_at) order by a.answered_at)
                        from public.site_question_answers a join public.site_questions q on q.id = a.question_id where a.user_id = me), '[]'),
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
