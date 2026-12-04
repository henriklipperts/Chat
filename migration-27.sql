-- ============================================================
-- migration-27.sql: Fragen vom Admin schneller verteilen (Push, Erinnerung, Reichweite)
-- Einfügen im Supabase Dashboard unter  SQL Editor → New query → Run
-- Mehrfach ausführbar. Braucht migration-21.sql (Fragen vom Admin) und migration-3.sql (Push).
--
-- Warum: Bisher kam eine neue Frage nur bei denen sofort an, die die App gerade offen hatten. Alle anderen sahen sie
-- erst beim nächsten Öffnen der App. Jetzt:
--   1. Push: Jede neue Frage schickt eine Push-Mitteilung „Neue Frage vom Admin“ an alle, an die sie geht
--      (Trigger site_questions_push → Edge Function send-push, gleiche Adresse und gleiches Geheimwort wie der
--      Nachrichten-Trigger messages_push aus migration-3.sql; das Geheimwort steht deshalb NICHT in dieser Datei).
--   2. Erinnerung: admin_remind_question() schickt den Push noch einmal, aber nur an die, die noch nicht geantwortet
--      haben (höchstens alle 10 Minuten).
--   3. Reichweite: Die App meldet, wann jemand die Frage auf dem Bildschirm hatte (question_seen). Der Admin sieht je
--      Frage: gesehen, beantwortet, offen, wer Push hat und wann jemand zuletzt online war (außer bei verborgenem Status).
--
-- Damit der Push klappt, muss die Edge Function send-push neu ausgeliefert werden:
--   supabase functions deploy send-push --no-verify-jwt
--
-- Datenschutz / Rechte:
-- - site_question_seen: KEIN direkter Zugriff. Schreiben nur über question_seen() (nur für sich selbst und nur für
--   offene Fragen an einen selbst), lesen nur der Admin über admin_question_results(). Wird mit dem Konto oder der
--   Frage gelöscht.
-- ============================================================

create table if not exists public.site_question_seen (
  question_id uuid not null references public.site_questions(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  seen_at     timestamptz not null default now(),
  primary key (question_id, user_id)
);
alter table public.site_question_seen enable row level security;   -- keine Policies: kein direkter Zugriff
revoke all on public.site_question_seen from public, anon, authenticated;

alter table public.site_questions add column if not exists reminded_at timestamptz;

/* ---------- Für alle: „Ich habe die Frage gesehen“ ---------- */
create or replace function public.question_seen(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_ids is null or cardinality(p_ids) = 0 then return; end if;
  insert into public.site_question_seen (question_id, user_id)
  select q.id, me from public.site_questions q
   where q.id = any(p_ids[1:20]) and public.question_open_for_me(q)
  on conflict (question_id, user_id) do nothing;
end $$;
revoke all on function public.question_seen(uuid[]) from public, anon;
grant execute on function public.question_seen(uuid[]) to authenticated;

/* ---------- Nur Admin: Erinnerung per Push an alle, die noch nicht geantwortet haben ---------- */
create or replace function public.admin_remind_question(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.site_questions; n int;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  select * into q from public.site_questions where id = p_id;
  if q.id is null then raise exception 'Frage nicht gefunden'; end if;
  if q.closed_at is not null or (q.ends_at is not null and q.ends_at <= now()) then raise exception 'Die Frage ist nicht mehr offen'; end if;
  if q.reminded_at is not null and q.reminded_at > now() - interval '10 minutes' then
    raise exception 'Erinnerung wurde gerade erst geschickt. Bitte in ein paar Minuten nochmal.';
  end if;
  select count(*)::int into n from public.profiles p
   where p.banned_at is null and p.id is distinct from q.created_by and (q.audience is null or p.id = any(q.audience))
     and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = p.id);
  if n = 0 then raise exception 'Alle haben schon geantwortet'; end if;
  update public.site_questions set reminded_at = now() where id = p_id;   -- löst den Push-Trigger aus
  perform public.admin_log('remind_question', 'question', p_id::text, jsonb_build_object('title', q.title, 'pending', n));
  return jsonb_build_object('pending', n);
end $$;
revoke all on function public.admin_remind_question(uuid) from public, anon;
grant execute on function public.admin_remind_question(uuid) to authenticated;

/* ---------- Push-Trigger: neue Frage / Erinnerung → Edge Function send-push ---------- */
-- Übernimmt Adresse, Kopfzeilen (mit Geheimwort) und Zeitlimit vom bestehenden Nachrichten-Trigger.
do $$
declare args text[]; t record;
begin
  select tg.tgargs into t from pg_trigger tg
   where tg.tgrelid = 'public.messages'::regclass and not tg.tgisinternal
     and tg.tgfoid = to_regprocedure('supabase_functions.http_request()')
     and encode(tg.tgargs, 'escape') like '%send-push%'
   order by (tg.tgname = 'messages_push') desc limit 1;
  if t is null then
    raise notice 'Kein Push-Trigger auf messages gefunden (migration-3.sql). Fragen kommen dann ohne Push an.';
    drop trigger if exists site_questions_push on public.site_questions;
    drop trigger if exists site_questions_remind_push on public.site_questions;
    return;
  end if;
  -- tgargs: Argumente durch Null-Bytes getrennt; encode(…, 'escape') schreibt sie als \000 und \ als \\
  args := string_to_array(encode(t.tgargs, 'escape'), '\000');
  args := array(select replace(a, '\\', '\') from unnest(args) with ordinality u(a, i) where i <= 5 order by i);
  if cardinality(args) < 5 then raise notice 'Push-Trigger auf messages hat unerwartete Argumente, übersprungen.'; return; end if;
  execute 'drop trigger if exists site_questions_push on public.site_questions';
  execute format('create trigger site_questions_push after insert on public.site_questions for each row '
                 'execute function supabase_functions.http_request(%L, %L, %L, %L, %L)', args[1], args[2], args[3], args[4], args[5]);
  execute 'drop trigger if exists site_questions_remind_push on public.site_questions';
  execute format('create trigger site_questions_remind_push after update of reminded_at on public.site_questions for each row '
                 'when (new.reminded_at is distinct from old.reminded_at and new.reminded_at is not null) '
                 'execute function supabase_functions.http_request(%L, %L, %L, %L, %L)', args[1], args[2], args[3], args[4], args[5]);
end $$;

/* ---------- Admin-Liste und Ergebnisse mit Reichweite ---------- */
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
             (select count(*) from public.site_question_seen s where s.question_id = q.id
                 and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = s.user_id))::int as seen,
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
    'created_at', q.created_at, 'ends_at', q.ends_at, 'closed_at', q.closed_at, 'reminded_at', q.reminded_at,
    'status', case when q.closed_at is not null then 'closed' when q.ends_at is not null and q.ends_at <= now() then 'ended' else 'open' end,
    'target', public.question_target_count(q),
    'answered', (select count(*) from public.site_question_answers a where a.question_id = q.id),
    -- Gesehen, aber noch nicht beantwortet
    'seen', (select count(*) from public.site_question_seen s where s.question_id = q.id
               and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = s.user_id)),
    -- Wie viele der Empfänger Push-Mitteilungen eingeschaltet haben
    'with_push', (select count(*) from public.profiles p
                   where p.banned_at is null and p.id is distinct from q.created_by and (q.audience is null or p.id = any(q.audience))
                     and exists (select 1 from public.push_subscriptions s where s.user_id = p.id)),
    -- Anzahl je Antwort (Umfrage: je Möglichkeit, Ja/Nein: [Ja, Nein], Sterne: [1★ … 5★])
    'counts', (select coalesce(jsonb_agg(c order by i), '[]'::jsonb) from (
                 select i, (select count(*) from public.site_question_answers a
                             where a.question_id = q.id and (case when q.kind = 'stars' then a.stars - 1 else a.choice end) = i)::int as c
                   from generate_series(0, n - 1) i) s),
    'avg_stars', (select round(avg(a.stars)::numeric, 1) from public.site_question_answers a where a.question_id = q.id and q.kind = 'stars'),
    'answers', coalesce((select jsonb_agg(jsonb_build_object('user_id', a.user_id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color,
                          'choice', a.choice, 'text', a.answer_text, 'stars', a.stars, 'at', a.answered_at) order by a.answered_at)
                        from public.site_question_answers a left join public.profiles p on p.id = a.user_id where a.question_id = q.id), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'username', p.username, 'avatar_path', p.avatar_path, 'color', p.color,
                          'seen_at', sn.seen_at,
                          'push', exists (select 1 from public.push_subscriptions s where s.user_id = p.id),
                          'last_seen', case when us.hidden then null else us.last_seen end)
                          order by sn.seen_at is null, lower(p.username))
                        from public.profiles p
                        left join public.site_question_seen sn on sn.question_id = q.id and sn.user_id = p.id
                        left join public.user_seen us on us.user_id = p.id
                        where p.banned_at is null and p.id is distinct from q.created_by and (q.audience is null or p.id = any(q.audience))
                          and not exists (select 1 from public.site_question_answers a where a.question_id = q.id and a.user_id = p.id)), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_question_results(uuid) from public, anon;
grant execute on function public.admin_question_results(uuid) to authenticated;
