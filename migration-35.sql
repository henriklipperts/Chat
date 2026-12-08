-- ============================================================
-- Chat · Migration 35
-- Flammen 🔥 (wie bei Snapchat) in Privatchats.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-24.sql (Blockieren).
--
-- Regeln:
--   * Nur Privatchats. Ein Tag zählt, wenn BEIDE an diesem Tag (deutsche Zeit) mindestens eine Nachricht
--     in den Chat geschrieben haben (Text, Foto, Sprachnachricht, Sound, Spiel, Anruf – alles zählt).
--   * Die Flamme zählt die Tage hintereinander. Fehlt ein ganzer Tag, fängt sie wieder bei 0 an.
--   * Die App zeigt sie ab 3 Tagen. Fehlt heute noch eine Nachricht, steht ⌛ daneben. Ab 100 Tagen 💯.
--   * Blockiert eine Person die andere, gibt es keine Flamme.
--
-- Sparsam (Free-Plan): pro Person, Chat und Tag höchstens eine kleine Zeile in streak_days, eingetragen per Trigger.
-- Die App fragt die Flammen mit einer Abfrage (my_streaks) beim Start und danach höchstens alle paar Minuten ab;
-- neue Nachrichten rechnet sie selbst dazu.
-- ============================================================

create table if not exists public.streak_days (
  room_id uuid not null references public.rooms(id) on delete cascade,
  day     date not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (room_id, day, user_id)
);
alter table public.streak_days enable row level security;
revoke all on public.streak_days from public, anon, authenticated;

-- Jede neue Nachricht in einem Privatchat merkt sich den Tag (einmal pro Person und Tag)
create or replace function public.streak_mark()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is null then return null; end if;
  if exists (select 1 from public.rooms where id = new.room_id and kind = 'dm') then
    insert into public.streak_days (room_id, day, user_id)
    values (new.room_id, (new.created_at at time zone 'Europe/Berlin')::date, new.user_id)
    on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function public.streak_mark() from public, anon, authenticated;
drop trigger if exists streak_mark on public.messages;
create trigger streak_mark after insert on public.messages
  for each row execute function public.streak_mark();

-- Bisherige Nachrichten nachtragen (damit schon laufende Flammen sofort zählen)
insert into public.streak_days (room_id, day, user_id)
select distinct m.room_id, (m.created_at at time zone 'Europe/Berlin')::date, m.user_id
  from public.messages m join public.rooms r on r.id = m.room_id and r.kind = 'dm'
 where m.user_id is not null
on conflict do nothing;

-- Flammen der eigenen Privatchats.
-- Antwort: {"day": "JJJJ-MM-TT" (heute, deutsche Zeit), "s": {Chat-ID: [n, t]}}
--   n = vollständige Tage hintereinander bis einschließlich gestern
--   t = heute schon geschrieben: 1 = ich, 2 = die andere Person, 3 = beide
-- Nur Chats mit n >= 2 (darunter kann heute noch keine Flamme ab 3 Tagen entstehen).
create or replace function public.my_streaks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  today date := (now() at time zone 'Europe/Berlin')::date;
  res jsonb;
begin
  if me is null then return null; end if;
  with dms as (
    select r.id, o.user_id as other
      from public.rooms r
      join public.room_members a on a.room_id = r.id and a.user_id = me
      join public.room_members o on o.room_id = r.id and o.user_id <> me
     where r.kind = 'dm' and not public.is_blocked_between(me, o.user_id)
  ), full_days as (
    select d.room_id, d.day
      from public.streak_days d join dms on dms.id = d.room_id
     where d.day < today and d.user_id in (me, dms.other)
     group by d.room_id, d.day
    having count(*) = 2
  ), runs as (
    select room_id, day, day - (row_number() over (partition by room_id order by day))::int as g from full_days
  ), cur as (
    select r.room_id, count(*) as n
      from runs r
      join runs y on y.room_id = r.room_id and y.day = today - 1 and y.g = r.g
     group by r.room_id
  )
  select jsonb_object_agg(cur.room_id, jsonb_build_array(cur.n,
           (case when exists (select 1 from public.streak_days s where s.room_id = cur.room_id and s.day = today and s.user_id = me) then 1 else 0 end)
         + (case when exists (select 1 from public.streak_days s where s.room_id = cur.room_id and s.day = today and s.user_id = dms.other) then 2 else 0 end)))
    into res
    from cur join dms on dms.id = cur.room_id
   where cur.n >= 2;
  return jsonb_build_object('day', today, 's', coalesce(res, '{}'::jsonb));
end $$;
revoke all on function public.my_streaks() from public, anon;
grant execute on function public.my_streaks() to authenticated;
