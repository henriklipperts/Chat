-- ============================================================
-- Chat · Migration 26
-- Rangliste: Tagessieger, Wochensieger und All-Time-Sieger in vielen Kategorien.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-9.sql (Videos), migration-13.sql bis migration-16.sql (Spiele, Schach, Elo, Videoanrufe).
-- migration-24.sql und migration-25.sql (Folgen) sind NICHT nötig: Gibt es die Tabelle public.follows,
-- erscheint die Kategorie „Neue Follower“ automatisch, sonst fehlt sie einfach.
--
-- So wird gezählt (alle Mitglieder sehen alle Ranglisten, gesperrte Konten erscheinen nicht):
--   * Heute = seit 0 Uhr, Woche = seit Montag 0 Uhr (beides deutsche Zeit, Europe/Berlin), Gesamt = alles.
--   * Nachrichten: alle gesendeten Nachrichten außer Spiel- und Anruf-Karten. Es wird nur gezählt, nie gelesen.
--   * Anrufminuten: Zeit in Videoanrufen, in denen jemand angenommen hat (ab dem Annehmen bis zum Auflegen).
--     Dafür reichen die Zeiten, die migration-16 schon speichert (beigetreten / aufgelegt). Es wird nichts Neues gespeichert.
--   * Likes: erhaltene Likes auf eigene Videos (eigene Likes zählen nicht). Neue Follower: siehe oben.
--   * Spiele: Sieg 3 Punkte, Unentschieden 1 Punkt, pro Spiel und alle zusammen. Zählt nach Spielende.
--   * Schach-Elo: Gesamt = aktuelle Elo-Zahl, Heute/Woche = gewonnene oder verlorene Elo-Punkte.
--   * Video des Tages / der Woche / All-Time: die meisten Likes im Zeitraum.
--
-- Die App holt alles mit EINER Abfrage (rank_board). Das Ergebnis wird 60 Sekunden auf dem Server gemerkt,
-- damit viele gleichzeitige Aufrufe die Datenbank nicht belasten.
-- Neue Kategorie: in rank_compute() eine Zeile in „meta“ und eine Abfrage in „r“ ergänzen. Die App zeigt sie dann von selbst.
-- ============================================================

-- ---------- Merker (nur für den Server) ----------
create table if not exists public.rank_cache (
  id   smallint primary key check (id = 1),
  data jsonb not null,
  at   timestamptz not null default now()
);
alter table public.rank_cache enable row level security;
revoke all on public.rank_cache from public, anon, authenticated;

-- ---------- Berechnung (nicht direkt aufrufbar) ----------
create or replace function public.rank_compute()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d0 timestamptz := date_trunc('day',  now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
  w0 timestamptz := date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin';
  fol boolean := false;
  folrows jsonb := '[]'::jsonb;
  cats jsonb; vids jsonb;
begin
  -- Folgen-Tabelle (migration-25) nur benutzen, wenn es sie mit den erwarteten Spalten gibt
  if to_regclass('public.follows') is not null
     and (select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'follows'
             and column_name in ('follower_id', 'followee_id', 'created_at')) = 3 then
    begin
      execute $q$
        select coalesce(jsonb_agg(jsonb_build_array(f.u, f.d, f.w, f.a, null, null, null)), '[]'::jsonb) from (
          select followee_id as u,
                 count(*) filter (where created_at >= $1) as d,
                 count(*) filter (where created_at >= $2) as w,
                 count(*) as a
            from public.follows
           where follower_id <> followee_id and not public.is_banned(followee_id)
           group by followee_id) f
      $q$ into folrows using d0, w0;
      fol := true;
    exception when others then fol := false;
    end;
  end if;

  with
  -- Partien beider Seiten (nur fertige Spiele zwischen zwei Personen)
  gf as (
    select g.kind, x.u, g.finished_at as t,
           case when g.status = 'won' and g.winner = x.u then 3 when g.status = 'draw' then 1 else 0 end as pts,
           (g.status = 'won' and g.winner = x.u)::int as win
      from public.games g
      cross join lateral (values (g.player_x), (g.player_o)) as x(u)
     where g.status in ('won', 'draw') and g.player_x is not null and g.player_o is not null
       and g.player_x <> g.player_o and g.finished_at is not null
  ),
  -- Anrufzeiten: ab Annehmen (oder späterem Beitreten) bis Auflegen bzw. letztem Lebenszeichen, höchstens 12 Stunden
  cp as (
    select p.user_id as u, greatest(p.joined_at, c.answered_at) as s,
           least(case when p.state = 'joined' then p.seen_at else coalesce(p.left_at, p.seen_at) end,
                 greatest(p.joined_at, c.answered_at) + interval '12 hours') as e
      from public.call_participants p
      join public.calls c on c.id = p.call_id
     where c.answered_at is not null and p.joined_at is not null
  ),
  r(k, u, d, w, a, xd, xw, xa) as (
    -- Nachrichten
    select 'msgs', m.user_id,
           count(*) filter (where m.created_at >= d0), count(*) filter (where m.created_at >= w0), count(*),
           null::bigint, null::bigint, null::bigint
      from public.messages m
     where m.game_id is null and m.call_id is null
     group by m.user_id
    union all
    -- Anrufminuten (in Sekunden, die App zeigt Minuten)
    select 'call', cp.u,
           sum(greatest(0, extract(epoch from cp.e - greatest(cp.s, d0))))::bigint,
           sum(greatest(0, extract(epoch from cp.e - greatest(cp.s, w0))))::bigint,
           sum(greatest(0, extract(epoch from cp.e - cp.s)))::bigint,
           null, null, null
      from cp where cp.e > cp.s
     group by cp.u
    union all
    -- erhaltene Likes
    select 'likes', v.user_id,
           count(*) filter (where l.created_at >= d0), count(*) filter (where l.created_at >= w0), count(*),
           null, null, null
      from public.video_likes l join public.videos v on v.id = l.video_id
     where l.user_id <> v.user_id
     group by v.user_id
    union all
    -- Spiele: alle zusammen (kind = null) und pro Spiel. Wert = Punkte, x = Siege
    select case when grouping(gf.kind) = 1 then 'games' else 'g_' || gf.kind end, gf.u,
           sum(gf.pts) filter (where gf.t >= d0), sum(gf.pts) filter (where gf.t >= w0), sum(gf.pts),
           sum(gf.win) filter (where gf.t >= d0), sum(gf.win) filter (where gf.t >= w0), sum(gf.win)
      from gf
     group by grouping sets ((gf.u), (gf.kind, gf.u))
    union all
    -- Schach-Elo: Gesamt = Elo-Zahl, Heute/Woche = Elo-Änderung. x = Partien im Zeitraum
    select 'elo', cr.user_id,
           coalesce(ch.dd, 0), coalesce(ch.dw, 0), cr.rating,
           coalesce(ch.nd, 0), coalesce(ch.nw, 0), cr.games
      from public.chess_ratings cr
      left join (
        select x.u,
               sum(x.dlt) filter (where x.t >= d0) as dd, sum(x.dlt) filter (where x.t >= w0) as dw,
               count(*) filter (where x.t >= d0) as nd, count(*) filter (where x.t >= w0) as nw
          from public.games g
          cross join lateral (values (g.player_x, g.elo_dx, g.finished_at), (g.player_o, g.elo_do, g.finished_at)) as x(u, dlt, t)
         where g.kind = 'chess' and g.elo_dx is not null and g.finished_at >= w0
         group by x.u
      ) ch on ch.u = cr.user_id
     where cr.games > 0
  ),
  rf as (
    select r.k, jsonb_agg(jsonb_build_array(r.u, coalesce(r.d, 0), coalesce(r.w, 0), coalesce(r.a, 0), r.xd, r.xw, r.xa)) as rows
      from r
     where r.u is not null and not public.is_banned(r.u)
     group by r.k
  ),
  -- Kategorien in Anzeige-Reihenfolge. f: n = Anzahl, sec = Sekunden (als Minuten zeigen), elo = Elo (Heute/Woche mit Vorzeichen)
  meta(o, k, t, e, unit, sub, f) as (
    values
      (10, 'msgs',    'Nachrichten',    '💬', 'Nachrichten', null,    'n'),
      (20, 'call',    'Anrufminuten',   '📹', 'Min.',        null,    'sec'),
      (30, 'likes',   'Likes erhalten', '❤️', 'Likes',       null,    'n'),
      (40, 'follow',  'Neue Follower',  '👥', 'Follower',    null,    'n'),
      (50, 'games',   'Alle Spiele',    '🎮', 'Pkt.',        'Siege', 'n'),
      (60, 'g_ttt',   'Tic Tac Toe',    '❌', 'Pkt.',        'Siege', 'n'),
      (70, 'g_c4',    'Vier gewinnt',   '🔴', 'Pkt.',        'Siege', 'n'),
      (80, 'g_chess', 'Schach',         '♟️', 'Pkt.',        'Siege', 'n'),
      (90, 'elo',     'Schach-Elo',     '👑', 'Elo',         'Partien', 'elo')
  )
  select coalesce(jsonb_agg(jsonb_build_object('k', meta.k, 't', meta.t, 'e', meta.e, 'unit', meta.unit, 'sub', meta.sub, 'f', meta.f,
                                               'rows', case when meta.k = 'follow' then folrows else coalesce(rf.rows, '[]'::jsonb) end)
                            order by meta.o), '[]'::jsonb)
    into cats
    from meta left join rf on rf.k = meta.k
   where meta.k <> 'follow' or fol;

  -- Video des Tages / der Woche / All-Time: je die 5 Videos mit den meisten Likes im Zeitraum.
  -- to_jsonb(v), damit Link-Videos aus migration-25 (ext_thumb, ext_title) ohne feste Spalten mitkommen.
  with vl as (
    select l.video_id,
           count(*) filter (where l.created_at >= d0) as d,
           count(*) filter (where l.created_at >= w0) as w,
           count(*) as a
      from public.video_likes l
     group by l.video_id
  ),
  vv as (
    select vl.*, v.user_id, v.created_at, to_jsonb(v) as j
      from vl join public.videos v on v.id = vl.video_id
     where not public.is_banned(v.user_id)
  ),
  pick as (
    select p.per, x.*
      from (values ('d'), ('w'), ('a')) as p(per)
      cross join lateral (
        select vv.video_id, vv.user_id, vv.j, vv.a,
               case p.per when 'd' then vv.d when 'w' then vv.w else vv.a end as n
          from vv
         where case p.per when 'd' then vv.d when 'w' then vv.w else vv.a end > 0
         order by 5 desc, vv.created_at desc
         limit 5) x
  )
  select jsonb_build_object(
           'd', coalesce(jsonb_agg(o order by (o ->> 'n')::int desc) filter (where per = 'd'), '[]'::jsonb),
           'w', coalesce(jsonb_agg(o order by (o ->> 'n')::int desc) filter (where per = 'w'), '[]'::jsonb),
           'a', coalesce(jsonb_agg(o order by (o ->> 'n')::int desc) filter (where per = 'a'), '[]'::jsonb))
    into vids
    from (
      select pick.per, jsonb_build_object(
               'id', pick.video_id, 'u', pick.user_id, 'n', pick.n, 'total', pick.a,
               'poster', pick.j ->> 'poster_path', 'thumb', pick.j ->> 'ext_thumb',
               'desc', coalesce(nullif(pick.j ->> 'description', ''), pick.j ->> 'ext_title')) as o
        from pick
       order by pick.per, pick.n desc
    ) s;

  return jsonb_build_object('at', now(), 'd0', d0, 'w0', w0, 'cats', cats, 'vids', vids);
end $$;
revoke all on function public.rank_compute() from public, anon, authenticated;

-- ---------- Für die App ----------
-- Alle Ranglisten auf einmal. Höchstens einmal pro Minute wirklich gerechnet.
create or replace function public.rank_board()
returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.rank_cache; res jsonb;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select * into c from public.rank_cache where id = 1;
  if found and c.at > now() - interval '60 seconds'
     and date_trunc('day', c.at at time zone 'Europe/Berlin') = date_trunc('day', now() at time zone 'Europe/Berlin') then
    return c.data;
  end if;
  -- rechnet gerade schon jemand? Dann den letzten Stand nehmen
  if not pg_try_advisory_xact_lock(hashtext('rank_board')) and c.data is not null then
    return c.data;
  end if;
  -- Schachpartien mit abgelaufener Zeit vorher beenden (wie bei der Bestenliste)
  begin perform public.chess_sweep(); exception when others then null; end;
  res := public.rank_compute();
  insert into public.rank_cache (id, data, at) values (1, res, now())
  on conflict (id) do update set data = excluded.data, at = excluded.at;
  return res;
end $$;
revoke all on function public.rank_board() from public, anon;
grant execute on function public.rank_board() to authenticated;
