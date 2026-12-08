-- ============================================================
-- Chat · Migration 32
-- Wochensieger-Belohnungen: Krone am Profilbild, Abzeichen im Profil und ein eigenes Profil-Banner.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-26.sql (Rangliste). migration-28/30/31 (Imposter, Schere Stein Papier, Snake) sind nicht nötig,
-- ihre Kategorien werden aber mit ausgewertet, wenn es sie gibt.
--
-- So funktioniert es:
--   * Eine Woche geht von Montag 0 Uhr bis Sonntag 24 Uhr (deutsche Zeit, wie in der Rangliste).
--   * Ist eine Woche vorbei, wertet die Datenbank sie EINMAL genau aus (beim ersten Öffnen der App ab Montag 0 Uhr)
--     und speichert pro Ranglisten-Kategorie, wer vorne lag: Nachrichten, Anrufminuten, Likes, Follower, Alle Spiele,
--     jedes einzelne Spiel, Snake, Schach-Elo (meiste gewonnene Elo-Punkte) und Video der Woche (meiste Likes, ohne eigene).
--     Gleichstand (auch bei Siegen bzw. Runden): alle Ersten sind Wochensieger. Gesperrte Konten gewinnen nichts.
--   * Belohnung 1: Krone 👑 am Profilbild, eine Woche lang (bis zum nächsten Montag).
--   * Belohnung 2: Abzeichen im Profil mit Zähler, z. B. „3× Wochensieger Schach“. Bleiben für immer.
--   * Belohnung 3: Wer mindestens einmal Wochensieger war, kann für immer ein eigenes Banner im Profil gestalten
--     (Farben, Richtung, Emoji-Muster, optional ein eigenes Bild im Ordner des Profilbilds, ca. 60 KB).
--   * Beim ersten Ausführen werden die letzten bis zu 12 Wochen rückwirkend ausgewertet.
-- Neue Ranglisten-Kategorien (rank_merge_*-Funktionen) werden automatisch mit ausgewertet.
-- ============================================================

-- ---------- Tabellen (nur über die Funktionen unten erreichbar) ----------
create table if not exists public.rank_weeks (
  week       date primary key,              -- Montag der Woche
  settled_at timestamptz not null default now()
);
create table if not exists public.rank_week_wins (
  week    date not null references public.rank_weeks(week) on delete cascade,
  k       text not null,                    -- Kategorie wie in der Rangliste (msgs, g_chess, vid, …)
  user_id uuid not null references public.profiles(id) on delete cascade,
  t       text not null,                    -- Titel der Kategorie zur Zeit des Siegs
  e       text,                             -- Emoji
  o       smallint not null default 0,      -- Reihenfolge wie in der Rangliste
  val     numeric not null,                 -- Wert in der Woche
  x       numeric,                          -- Zusatzzahl (Siege, Runden, Partien)
  unit    text,
  f       text,
  primary key (week, k, user_id)
);
create index if not exists rank_week_wins_user_idx on public.rank_week_wins (user_id, week);
create table if not exists public.profile_banners (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  c1         text not null check (c1 ~ '^#[0-9a-fA-F]{6}$'),
  c2         text not null check (c2 ~ '^#[0-9a-fA-F]{6}$'),
  ang        smallint not null default 135 check (ang between 0 and 359),
  pat        text check (pat is null or char_length(pat) between 1 and 8),
  img        text,
  updated_at timestamptz not null default now()
);
alter table public.rank_weeks enable row level security;
alter table public.rank_week_wins enable row level security;
alter table public.profile_banners enable row level security;
revoke all on public.rank_weeks, public.rank_week_wins, public.profile_banners from public, anon, authenticated;

-- ---------- Rangliste für beliebige Zeiträume ----------
-- Gleiche Berechnung wie rank_compute() aus migration-26.sql, nur mit frei wählbarem „Heute ab“ (p_d0) und „Woche ab“ (p_w0).
-- Für eine vergangene Woche: p_w0 = Wochenanfang, p_d0 = Wochenende. Dann ist Woche minus Heute genau diese Woche.
create or replace function public.rank_compute_at(p_d0 timestamptz, p_w0 timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  d0 timestamptz := p_d0;
  w0 timestamptz := p_w0;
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
revoke all on function public.rank_compute_at(timestamptz, timestamptz) from public, anon, authenticated;

-- rank_compute() aus migration-26.sql rechnet jetzt über rank_compute_at (Ergebnis unverändert)
create or replace function public.rank_compute()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return public.rank_compute_at(
    date_trunc('day',  now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin',
    date_trunc('week', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin');
end $$;
revoke all on function public.rank_compute() from public, anon, authenticated;

-- Montag der laufenden Woche (deutsche Zeit)
create or replace function public.rank_cur_week()
returns date language sql stable set search_path = public as $$
  select date_trunc('week', now() at time zone 'Europe/Berlin')::date;
$$;
revoke all on function public.rank_cur_week() from public, anon;
grant execute on function public.rank_cur_week() to authenticated;

-- ---------- Eine abgelaufene Woche auswerten (nur einmal pro Woche) ----------
create or replace function public.rank_week_settle(p_week date)
returns int language plpgsql security definer set search_path = public as $$
declare
  ws timestamptz := p_week::timestamp at time zone 'Europe/Berlin';
  we timestamptz := (p_week + 7)::timestamp at time zone 'Europe/Berlin';
  res jsonb; rws jsonb; f text; c jsonb; o int := 0;
begin
  if p_week is null or extract(isodow from p_week) <> 1 then raise exception 'Kein Montag'; end if;
  if we > now() then return 0; end if;                          -- Woche läuft noch
  if exists (select 1 from public.rank_weeks where week = p_week) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('rank_week_settle'));
  if exists (select 1 from public.rank_weeks where week = p_week) then return 0; end if;

  -- wie rank_board: Grundkategorien, dann Imposter und alle rank_merge_*-Ergänzungen
  res := public.rank_compute_at(we, ws);
  if to_regprocedure('public.imp_rank_merge(jsonb)') is not null then
    begin execute 'select public.imp_rank_merge($1)' into res using res; exception when others then null; end;
  end if;
  if to_regprocedure('public.rank_merges()') is not null then
    foreach f in array public.rank_merges() loop
      begin execute format('select public.%I($1)', f) into res using res; exception when others then null; end;
    end loop;
  end if;

  insert into public.rank_weeks (week) values (p_week);
  for c in select value from jsonb_array_elements(coalesce(res -> 'cats', '[]'::jsonb)) loop
    o := o + 1;
    if c ->> 'k' = 'g_snake' and to_regclass('public.snake_scores') is not null then
      -- Snake zählt den besten Lauf (kein Zusammenzählen): direkt aus den Runden der Woche
      execute $q$
        select coalesce(jsonb_agg(jsonb_build_array(z.u, z.v, z.x)), '[]'::jsonb) from (
          select s.user_id as u, max(s.score) as v, count(*) as x
            from public.snake_scores s where s.created_at >= $1 and s.created_at < $2 group by s.user_id) z
      $q$ into rws using ws, we;
    else
      -- alle anderen: Wert seit Wochenanfang minus Wert seit Wochenende = genau diese Woche
      select coalesce(jsonb_agg(jsonb_build_array(r ->> 0,
               coalesce((r ->> 2)::numeric, 0) - coalesce((r ->> 1)::numeric, 0),
               case when r ->> 5 is null then null else (r ->> 5)::numeric - coalesce((r ->> 4)::numeric, 0) end)), '[]'::jsonb)
        into rws from jsonb_array_elements(coalesce(c -> 'rows', '[]'::jsonb)) r;
    end if;
    insert into public.rank_week_wins (week, k, user_id, t, e, o, val, x, unit, f)
    select p_week, c ->> 'k', z.u, coalesce(c ->> 't', c ->> 'k'), c ->> 'e', o, z.v, z.x, c ->> 'unit', c ->> 'f'
      from (
        select y.*, rank() over (order by y.v desc, coalesce(y.x, 0) desc) as rk
          from (select (r ->> 0)::uuid as u, (r ->> 1)::numeric as v, (r ->> 2)::numeric as x
                  from jsonb_array_elements(rws) r) y
         where y.v > 0 and y.u is not null and not public.is_banned(y.u)
      ) z
     where z.rk = 1 and exists (select 1 from public.profiles p where p.id = z.u)
    on conflict do nothing;
  end loop;

  -- Video der Woche: die meisten Likes in der Woche (eigene Likes zählen nicht)
  begin
    insert into public.rank_week_wins (week, k, user_id, t, e, o, val, x, unit, f)
    select p_week, 'vid', z.user_id, 'Video der Woche', '🎬', 999, z.cnt, null, 'Likes', 'n'
      from (
        select v.user_id, l.video_id, count(*) as cnt, rank() over (order by count(*) desc) as rk
          from public.video_likes l join public.videos v on v.id = l.video_id
         where l.created_at >= ws and l.created_at < we and l.user_id <> v.user_id and not public.is_banned(v.user_id)
         group by v.user_id, l.video_id
      ) z
     where z.rk = 1
    on conflict do nothing;
  exception when undefined_table then null;
  end;
  return (select count(*) from public.rank_week_wins where week = p_week);
end $$;
revoke all on function public.rank_week_settle(date) from public, anon, authenticated;

-- Letzte abgelaufene Woche auswerten, falls noch nicht geschehen (schnell, wenn schon erledigt)
create or replace function public.rank_week_ensure()
returns void language plpgsql security definer set search_path = public as $$
declare lw date := public.rank_cur_week() - 7;
begin
  if exists (select 1 from public.rank_weeks where week = lw) then return; end if;
  perform public.rank_week_settle(lw);
end $$;
revoke all on function public.rank_week_ensure() from public, anon, authenticated;

-- ---------- Für die App ----------
-- Kronen: wer letzte Woche in welcher Kategorie gewonnen hat.
-- {w: Montag der letzten Woche, u: {user_id: [[k, Titel, Emoji], …]}, list: [{k, t, e, unit, f, val, x, u: [user_id, …]}, …]}
create or replace function public.rank_crowns()
returns jsonb language plpgsql security definer set search_path = public as $$
declare lw date := public.rank_cur_week() - 7;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  begin perform public.rank_week_ensure(); exception when others then null; end;
  return jsonb_build_object(
    'w', lw,
    'u', coalesce((select jsonb_object_agg(z.user_id, z.ks) from (
            select w.user_id, jsonb_agg(jsonb_build_array(w.k, w.t, w.e) order by w.o, w.k) as ks
              from public.rank_week_wins w
             where w.week = lw and not public.is_banned(w.user_id)
             group by w.user_id) z), '{}'::jsonb),
    'list', coalesce((select jsonb_agg(z.j order by z.o, z.k) from (
            select w.k, min(w.o) as o,
                   jsonb_build_object('k', w.k, 't', min(w.t), 'e', min(w.e), 'unit', min(w.unit), 'f', min(w.f),
                                      'val', max(w.val), 'x', max(w.x), 'u', jsonb_agg(w.user_id order by w.user_id)) as j
              from public.rank_week_wins w
             where w.week = lw and not public.is_banned(w.user_id)
             group by w.k) z), '[]'::jsonb));
end $$;
revoke all on function public.rank_crowns() from public, anon;
grant execute on function public.rank_crowns() to authenticated;

-- Abzeichen, Krone und Banner einer Person (fürs Profil)
-- {badges: [{k, t, e, n, last}], crown: [[k, t, e], …], wins: Anzahl, banner: {c1, c2, ang, pat, img} | null}
create or replace function public.profile_awards(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lw date := public.rank_cur_week() - 7; b jsonb; wins int;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p_user is null or public.is_banned(p_user) then
    return jsonb_build_object('badges', '[]'::jsonb, 'crown', '[]'::jsonb, 'wins', 0, 'banner', null);
  end if;
  select count(*) into wins from public.rank_week_wins where user_id = p_user;
  if wins > 0 then
    select jsonb_build_object('c1', pb.c1, 'c2', pb.c2, 'ang', pb.ang, 'pat', pb.pat, 'img', pb.img) into b
      from public.profile_banners pb where pb.user_id = p_user;
  end if;
  return jsonb_build_object(
    'wins', wins,
    'banner', b,
    'crown', coalesce((select jsonb_agg(jsonb_build_array(w.k, w.t, w.e) order by w.o, w.k)
                         from public.rank_week_wins w where w.user_id = p_user and w.week = lw), '[]'::jsonb),
    'badges', coalesce((select jsonb_agg(jsonb_build_object('k', z.k, 't', z.t, 'e', z.e, 'n', z.n, 'last', z.last)
                                         order by z.n desc, z.last desc, z.k)
                          from (
                            select w.k, count(*) as n, max(w.week) as last,
                                   (array_agg(w.t order by w.week desc))[1] as t, (array_agg(w.e order by w.week desc))[1] as e
                              from public.rank_week_wins w where w.user_id = p_user
                             group by w.k) z), '[]'::jsonb));
end $$;
revoke all on function public.profile_awards(uuid) from public, anon;
grant execute on function public.profile_awards(uuid) to authenticated;

-- Eigenes Banner speichern (nur wer mindestens einmal Wochensieger war). null = Banner entfernen.
-- p: {c1: '#rrggbb', c2: '#rrggbb', ang: 0-359, pat: Emoji oder null, img: '<eigene-id>/banner-<zahl>.jpg' oder null}
-- Gibt das alte Bild zurück (old_img), damit die App es aus dem Speicher löschen kann.
create or replace function public.set_banner(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); old text; pat text; img text;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  if not exists (select 1 from public.rank_week_wins where user_id = me) then
    raise exception 'Das Banner gibt es erst, wenn du einmal Wochensieger warst';
  end if;
  select pb.img into old from public.profile_banners pb where pb.user_id = me;
  if p is null or jsonb_typeof(p) <> 'object' then
    delete from public.profile_banners where user_id = me;
    return jsonb_build_object('banner', null, 'old_img', old);
  end if;
  if coalesce(p ->> 'c1', '') !~ '^#[0-9a-fA-F]{6}$' or coalesce(p ->> 'c2', '') !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Ungültige Farbe';
  end if;
  if coalesce(p ->> 'ang', '') !~ '^[0-9]{1,3}$' or (p ->> 'ang')::int > 359 then raise exception 'Ungültige Richtung'; end if;
  pat := nullif(btrim(p ->> 'pat'), '');
  if pat is not null and (char_length(pat) > 8 or pat ~ '[[:alnum:][:space:]<>&"''\\/]') then raise exception 'Ungültiges Muster'; end if;
  img := nullif(p ->> 'img', '');
  if img is not null and img !~ ('^' || me::text || '/banner-[0-9]{10,16}\.jpg$') then raise exception 'Ungültiges Bild'; end if;
  insert into public.profile_banners (user_id, c1, c2, ang, pat, img, updated_at)
  values (me, lower(p ->> 'c1'), lower(p ->> 'c2'), (p ->> 'ang')::int, pat, img, now())
  on conflict (user_id) do update set c1 = excluded.c1, c2 = excluded.c2, ang = excluded.ang, pat = excluded.pat,
                                      img = excluded.img, updated_at = excluded.updated_at;
  return jsonb_build_object('banner', jsonb_build_object('c1', lower(p ->> 'c1'), 'c2', lower(p ->> 'c2'), 'ang', (p ->> 'ang')::int,
                                                         'pat', pat, 'img', img),
                            'old_img', case when old is distinct from img then old end);
end $$;
revoke all on function public.set_banner(jsonb) from public, anon;
grant execute on function public.set_banner(jsonb) to authenticated;

-- Admin: Banner einer Person entfernen (z. B. unpassendes Bild). Gibt den Bildpfad zurück, die App löscht die Datei.
create or replace function public.admin_clear_banner(p_user uuid)
returns text language plpgsql security definer set search_path = public as $$
declare old text;
begin
  if not public.is_site_admin() then raise exception 'Nicht erlaubt'; end if;
  delete from public.profile_banners where user_id = p_user returning img into old;
  return old;
end $$;
revoke all on function public.admin_clear_banner(uuid) from public, anon;
grant execute on function public.admin_clear_banner(uuid) to authenticated;

-- ---------- Rückwirkend: die letzten bis zu 12 abgelaufenen Wochen auswerten ----------
do $$
declare cur date := public.rank_cur_week(); w date;
begin
  select greatest(cur - 84, date_trunc('week', min(created_at) at time zone 'Europe/Berlin')::date) into w from public.profiles;
  while w is not null and w < cur loop
    perform public.rank_week_settle(w);
    w := w + 7;
  end loop;
end $$;

-- Supabase/PostgREST: neue Funktionen sofort bekannt machen
notify pgrst, 'reload schema';
