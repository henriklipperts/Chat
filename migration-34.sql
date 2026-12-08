-- ============================================================
-- Chat · Migration 34
-- Wochensieger-Belohnungen selbst einstellen + Banner in der Chatliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen. Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-32.sql (Wochensieger) wurde schon ausgeführt.
--
--   * award_prefs: pro Person
--       crown        Krone am eigenen Profilbild zeigen (Standard: an)
--       list_banner  eigenes Banner hinter der eigenen Zeile in Chatlisten anderer zeigen (Standard: an)
--       hidden       ausgeblendete Abzeichen (Ranglisten-Kategorien), andere sehen sie nicht mehr
--       featured     Lieblings-Abzeichen, erscheint neben dem Namen (Chatliste, Chat-Kopf, Profil)
--   * set_award_prefs(p)    eigene Einstellungen speichern (nur Felder, die in p stehen)
--   * profile_awards(user)  wie migration-32, zusätzlich featured und für einen selbst prefs; ausgeblendete
--                            Abzeichen und eine ausgeschaltete Krone sehen andere nicht
--   * rank_crowns()         wie migration-32, Kronen nur noch von Personen mit crown = an; zusätzlich me = eigene Siege
--   * profile_decor()       Banner (nur mit list_banner) und Lieblings-Abzeichen aller Personen, für die Chatliste
-- ============================================================

create table if not exists public.award_prefs (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  crown       boolean not null default true,
  list_banner boolean not null default true,
  hidden      text[]  not null default '{}',
  featured    text,
  updated_at  timestamptz not null default now()
);
alter table public.award_prefs enable row level security;
revoke all on public.award_prefs from public, anon, authenticated;

-- ---------- Einstellungen speichern ----------
-- p: {crown: bool, list_banner: bool, hidden: ['msgs', …], featured: 'msgs' | null}; fehlende Felder bleiben, wie sie sind.
create or replace function public.set_award_prefs(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cur public.award_prefs; h text[]; feat text;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Ungültige Einstellungen'; end if;
  select * into cur from public.award_prefs where user_id = me;
  if cur.user_id is null then cur := row(me, true, true, '{}'::text[], null, now())::public.award_prefs; end if;
  if p ? 'crown' then
    if jsonb_typeof(p -> 'crown') <> 'boolean' then raise exception 'Ungültige Einstellungen'; end if;
    cur.crown := (p ->> 'crown')::boolean;
  end if;
  if p ? 'list_banner' then
    if jsonb_typeof(p -> 'list_banner') <> 'boolean' then raise exception 'Ungültige Einstellungen'; end if;
    cur.list_banner := (p ->> 'list_banner')::boolean;
  end if;
  if p ? 'hidden' then
    if jsonb_typeof(p -> 'hidden') <> 'array' or jsonb_array_length(p -> 'hidden') > 60 then raise exception 'Ungültige Einstellungen'; end if;
    select coalesce(array_agg(distinct hk), '{}') into h from jsonb_array_elements_text(p -> 'hidden') as t(hk);
    if exists (select 1 from unnest(h) as t(hk) where hk !~ '^[a-z0-9_]{1,40}$') then raise exception 'Ungültiges Abzeichen'; end if;
    -- nur Abzeichen, die man wirklich hat
    select coalesce(array_agg(hk order by hk), '{}') into h from unnest(h) as t(hk)
     where exists (select 1 from public.rank_week_wins w where w.user_id = me and w.k = t.hk);
    cur.hidden := h;
  end if;
  if p ? 'featured' then
    feat := nullif(p ->> 'featured', '');
    if feat is not null and not exists (select 1 from public.rank_week_wins w where w.user_id = me and w.k = feat) then
      raise exception 'Dieses Abzeichen hast du noch nicht';
    end if;
    cur.featured := feat;
  end if;
  if cur.featured is not null and cur.featured = any(cur.hidden) then cur.featured := null; end if;
  insert into public.award_prefs (user_id, crown, list_banner, hidden, featured, updated_at)
  values (me, cur.crown, cur.list_banner, cur.hidden, cur.featured, now())
  on conflict (user_id) do update set crown = excluded.crown, list_banner = excluded.list_banner, hidden = excluded.hidden,
                                      featured = excluded.featured, updated_at = excluded.updated_at;
  return jsonb_build_object('crown', cur.crown, 'list_banner', cur.list_banner, 'hidden', to_jsonb(cur.hidden), 'featured', cur.featured);
end $$;
revoke all on function public.set_award_prefs(jsonb) from public, anon;
grant execute on function public.set_award_prefs(jsonb) to authenticated;

-- Lieblings-Abzeichen einer Person als [k, Titel, Emoji] (neuester Titel/Emoji der Kategorie), sonst null
create or replace function public.award_featured(p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_array(w.k, w.t, w.e)
    from public.award_prefs ap
    join public.rank_week_wins w on w.user_id = ap.user_id and w.k = ap.featured
   where ap.user_id = p_user and not (ap.featured = any(ap.hidden))
   order by w.week desc limit 1
$$;
revoke all on function public.award_featured(uuid) from public, anon, authenticated;

-- ---------- Profil: Abzeichen, Krone, Banner (wie migration-32, mit Einstellungen) ----------
-- {badges: [{k, t, e, n, last, hidden?}], crown: [[k, t, e], …], wins, banner, featured: [k, t, e] | null,
--  prefs: {crown, list_banner, hidden, featured} (nur im eigenen Profil)}
create or replace function public.profile_awards(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lw date := public.rank_cur_week() - 7; b jsonb; wins int; me uuid := auth.uid(); own boolean;
        ap public.award_prefs;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if p_user is null or public.is_banned(p_user) then
    return jsonb_build_object('badges', '[]'::jsonb, 'crown', '[]'::jsonb, 'wins', 0, 'banner', null, 'featured', null);
  end if;
  own := p_user = me;
  select * into ap from public.award_prefs where user_id = p_user;
  if ap.user_id is null then ap := row(p_user, true, true, '{}'::text[], null, now())::public.award_prefs; end if;
  select count(*) into wins from public.rank_week_wins where user_id = p_user;
  if wins > 0 then
    select jsonb_build_object('c1', pb.c1, 'c2', pb.c2, 'ang', pb.ang, 'pat', pb.pat, 'img', pb.img) into b
      from public.profile_banners pb where pb.user_id = p_user;
  end if;
  return jsonb_build_object(
    'wins', wins,
    'banner', b,
    'featured', public.award_featured(p_user),
    'prefs', case when own then jsonb_build_object('crown', ap.crown, 'list_banner', ap.list_banner,
                                                   'hidden', to_jsonb(ap.hidden), 'featured', ap.featured) end,
    'crown', case when ap.crown or own then
               coalesce((select jsonb_agg(jsonb_build_array(w.k, w.t, w.e) order by w.o, w.k)
                           from public.rank_week_wins w where w.user_id = p_user and w.week = lw), '[]'::jsonb)
             else '[]'::jsonb end,
    'badges', coalesce((select jsonb_agg(jsonb_build_object('k', z.k, 't', z.t, 'e', z.e, 'n', z.n, 'last', z.last)
                                         || case when own and z.k = any(ap.hidden) then '{"hidden": true}'::jsonb else '{}'::jsonb end
                                         order by z.n desc, z.last desc, z.k)
                          from (
                            select w.k, count(*) as n, max(w.week) as last,
                                   (array_agg(w.t order by w.week desc))[1] as t, (array_agg(w.e order by w.week desc))[1] as e
                              from public.rank_week_wins w where w.user_id = p_user
                             group by w.k) z
                         where own or not (z.k = any(ap.hidden))), '[]'::jsonb));
end $$;
revoke all on function public.profile_awards(uuid) from public, anon;
grant execute on function public.profile_awards(uuid) to authenticated;

-- ---------- Kronen (wie migration-32): nur wer die Krone zeigt; me = eigene Siege der letzten Woche ----------
create or replace function public.rank_crowns()
returns jsonb language plpgsql security definer set search_path = public as $$
declare lw date := public.rank_cur_week() - 7;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  begin perform public.rank_week_ensure(); exception when others then null; end;
  return jsonb_build_object(
    'w', lw,
    'me', coalesce((select jsonb_agg(jsonb_build_array(w.k, w.t, w.e) order by w.o, w.k)
                      from public.rank_week_wins w where w.week = lw and w.user_id = auth.uid()), '[]'::jsonb),
    'u', coalesce((select jsonb_object_agg(z.user_id, z.ks) from (
            select w.user_id, jsonb_agg(jsonb_build_array(w.k, w.t, w.e) order by w.o, w.k) as ks
              from public.rank_week_wins w
             where w.week = lw and not public.is_banned(w.user_id)
               and not exists (select 1 from public.award_prefs ap where ap.user_id = w.user_id and not ap.crown)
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

-- ---------- Für die Chatliste: Banner und Lieblings-Abzeichen aller Personen ----------
-- {user_id: {b: {c1, c2, ang, pat, img} | null, f: [k, Titel, Emoji] | null}, …}; nur Personen mit mindestens einem davon
create or replace function public.profile_decor()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  return coalesce((
    select jsonb_object_agg(z.id, jsonb_build_object('b', z.b, 'f', z.f))
      from (
        select p.id,
               case when coalesce(ap.list_banner, true) and exists (select 1 from public.rank_week_wins w where w.user_id = p.id) then
                 (select jsonb_build_object('c1', pb.c1, 'c2', pb.c2, 'ang', pb.ang, 'pat', pb.pat, 'img', pb.img)
                    from public.profile_banners pb where pb.user_id = p.id) end as b,
               public.award_featured(p.id) as f
          from public.profiles p
          left join public.award_prefs ap on ap.user_id = p.id
         where not public.is_banned(p.id)
           and (exists (select 1 from public.profile_banners pb where pb.user_id = p.id) or ap.featured is not null)) z
     where z.b is not null or z.f is not null), '{}'::jsonb);
end $$;
revoke all on function public.profile_decor() from public, anon;
grant execute on function public.profile_decor() to authenticated;

-- Supabase/PostgREST: neue Funktionen sofort bekannt machen
notify pgrst, 'reload schema';
