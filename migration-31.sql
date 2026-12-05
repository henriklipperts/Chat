-- ============================================================
-- Chat · Migration 31
-- Snake: Highscores für das Solo-Spiel im Tab „Spiele“ und die Kategorie „Snake“ in der Rangliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-26.sql (Rangliste) und migration-30.sql (dessen rank_board ruft alle Funktionen
-- public.rank_merge_<name>(jsonb) von selbst auf, hier also rank_merge_snake). Ohne migration-30.sql läuft Snake trotzdem,
-- nur die Kategorie in der Rangliste fehlt dann.
--
-- So wird gezählt:
--   * Gespielt wird nur auf dem Gerät. Nach jeder Runde mit mindestens 1 Punkt schickt die App Punkte und Spieldauer.
--   * Die Datenbank prüft grob, ob das überhaupt möglich ist (höchstens 321 Punkte, mindestens 60 ms pro Punkt,
--     höchstens 30 Runden pro Minute). Direkt in die Tabelle schreiben oder lesen kann niemand.
--   * Rangliste „Snake“: bester Lauf heute / diese Woche / insgesamt, dazu die Anzahl der Runden im Zeitraum.
--     Snake zählt NICHT zu „Alle Spiele“ (dort gibt es Punkte für Siege gegen andere).
-- ============================================================

create table if not exists public.snake_scores (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  score      int not null check (score between 1 and 321),
  ms         int not null check (ms > 0),
  created_at timestamptz not null default now()
);
create index if not exists snake_scores_user_idx on public.snake_scores (user_id, score desc);
create index if not exists snake_scores_time_idx on public.snake_scores (created_at);
alter table public.snake_scores enable row level security;   -- keine Policies: nur über die Funktionen unten
revoke all on public.snake_scores from public, anon, authenticated;

-- ---------- Runde speichern ----------
-- Gibt den eigenen Bestwert insgesamt zurück und ob diese Runde ein neuer Rekord ist.
create or replace function public.snake_submit(p_score int, p_ms int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); best int; recent int;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  if p_score is null or p_ms is null or p_score < 1 or p_score > 321 or p_ms < p_score * 60 or p_ms > 6 * 3600 * 1000 then
    raise exception 'Ungültiges Ergebnis';
  end if;
  select count(*) into recent from public.snake_scores where user_id = me and created_at > now() - interval '1 minute';
  if recent >= 30 then raise exception 'Zu viele Runden auf einmal'; end if;
  select max(score) into best from public.snake_scores where user_id = me;
  insert into public.snake_scores (user_id, score, ms) values (me, p_score, p_ms);
  return jsonb_build_object('best', greatest(coalesce(best, 0), p_score), 'record', p_score > coalesce(best, 0));
end $$;
revoke all on function public.snake_submit(int, int) from public, anon;
grant execute on function public.snake_submit(int, int) to authenticated;

-- ---------- Bestenliste im Tab „Spiele“ ----------
-- Pro Person: Bestwert, Anzahl Runden, wann der Bestwert erreicht wurde. Mit p_room nur Mitglieder dieses Chats.
create or replace function public.snake_leaderboard(p_room uuid default null)
returns table (user_id uuid, best int, games int, best_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_room is not null and not public.is_member(p_room) then raise exception 'Chat nicht gefunden'; end if;
  return query
    select s.user_id, max(s.score)::int, count(*)::int,
           (array_agg(s.created_at order by s.score desc, s.created_at asc))[1]
      from public.snake_scores s
     where not public.is_banned(s.user_id)
       and (p_room is null or exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = s.user_id))
     group by s.user_id
     order by 2 desc, 4 asc;
end $$;
revoke all on function public.snake_leaderboard(uuid) from public, anon;
grant execute on function public.snake_leaderboard(uuid) to authenticated;

-- ---------- Rangliste ----------
-- rank_board (migration-30.sql) ruft diese Funktion von selbst auf.
-- Fügt die Kategorie „Snake“ hinter Imposter (bzw. Schach) und vor Schach-Elo ein.
-- Zeile: [Person, Bestwert heute, Bestwert Woche, Bestwert gesamt, Runden heute, Runden Woche, Runden gesamt]
create or replace function public.rank_merge_snake(res jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d0 timestamptz := (res ->> 'd0')::timestamptz;
  w0 timestamptz := (res ->> 'w0')::timestamptz;
  srows jsonb; cat jsonb; cats jsonb := '[]'::jsonb; c jsonb; added boolean := false;
begin
  if res is null or res -> 'cats' is null or d0 is null then return res; end if;
  select coalesce(jsonb_agg(jsonb_build_array(r.u, r.bd, r.bw, r.ba, r.nd, r.nw, r.na)), '[]'::jsonb) into srows from (
    select s.user_id as u,
           coalesce(max(s.score) filter (where s.created_at >= d0), 0) as bd,
           coalesce(max(s.score) filter (where s.created_at >= w0), 0) as bw,
           max(s.score) as ba,
           count(*) filter (where s.created_at >= d0) as nd,
           count(*) filter (where s.created_at >= w0) as nw,
           count(*) as na
      from public.snake_scores s
     where not public.is_banned(s.user_id)
     group by s.user_id) r;
  cat := jsonb_build_object('k', 'g_snake', 't', 'Snake', 'e', '🐍', 'unit', 'Pkt.', 'sub', 'Runden', 'f', 'n', 'rows', srows);
  for c in select value from jsonb_array_elements(res -> 'cats') loop
    if c ->> 'k' = 'g_snake' then continue; end if;
    if c ->> 'k' = 'elo' and not added then cats := cats || jsonb_build_array(cat); added := true; end if;
    cats := cats || jsonb_build_array(c);
  end loop;
  if not added then cats := cats || jsonb_build_array(cat); end if;
  return jsonb_set(res, '{cats}', cats);
end $$;
revoke all on function public.rank_merge_snake(jsonb) from public, anon, authenticated;
