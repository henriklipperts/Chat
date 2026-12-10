-- ============================================================
-- Chat · Migration 38
-- Handschrift: Jeder nimmt seine eigene Handschrift auf, die App setzt damit getippten Text
-- (Tab „Schrift“, Export als PDF und als .goodnotes-Datei mit radierbaren Strichen).
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden. Keine anderen neuen Migrationen nötig.
--
-- So funktioniert es:
--   * hw_glyphs: die selbst geschriebenen Zeichen (Buchstaben, Ziffern, Satzzeichen, Buchstabenpaare),
--     mehrere Varianten je Zeichen. Gespeichert werden die Striche mit Druck und Zeit als kleine Zahlenlisten.
--   * hw_profile: Einstellungen des Schreib-Werkzeugs (Papier, Größe, Unruhe, Tintenfarbe …).
--   * PRIVAT: Niemand außer dir selbst kann deine Handschrift lesen, auch der Admin nicht.
--     Die Tabellen sind gesperrt, es gibt nur die Funktionen unten, und die arbeiten immer nur mit dem eigenen Konto.
--   * Grenzen, damit der kostenlose Speicher reicht: höchstens 12 Varianten je Zeichen, 1500 Zeichen je Person,
--     ein Zeichen höchstens 40 Striche und 24 KB. Eine vollständige Handschrift braucht etwa 0,3 bis 1 MB.
--   * Gelöschte Konten nehmen ihre Handschrift mit (on delete cascade).
-- ============================================================

create table if not exists public.hw_glyphs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  ch         text not null check (char_length(ch) between 1 and 2),
  s          jsonb not null,
  w          int not null check (w between 0 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists hw_glyphs_user_idx on public.hw_glyphs (user_id, ch, created_at);

create table if not exists public.hw_profile (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  settings   jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.hw_glyphs enable row level security;
alter table public.hw_profile enable row level security;
revoke all on public.hw_glyphs, public.hw_profile from public, anon, authenticated;

-- Kurzer Fingerabdruck (Anzahl + letzte Änderung): Die App lädt die ganze Handschrift nur neu, wenn er sich ändert.
create or replace function public.hw_stamp()
returns text language sql security definer stable set search_path = public as $$
  select (select count(*) from public.hw_glyphs where user_id = auth.uid())::text || ':' ||
         coalesce((select extract(epoch from max(created_at))::bigint from public.hw_glyphs where user_id = auth.uid()), 0)::text || ':' ||
         coalesce((select md5(string_agg(id::text, ',' order by id)) from public.hw_glyphs where user_id = auth.uid()), '-')
$$;

-- ---------- Eigene Handschrift laden ----------
create or replace function public.hw_font()
returns jsonb language sql security definer stable set search_path = public as $$
  select jsonb_build_object(
    'glyphs', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'ch', g.ch, 's', g.s, 'w', g.w) order by g.created_at)
                        from public.hw_glyphs g where g.user_id = auth.uid()), '[]'::jsonb),
    'settings', coalesce((select p.settings from public.hw_profile p where p.user_id = auth.uid()), '{}'::jsonb),
    'stamp', public.hw_stamp())
$$;

-- ---------- Ein Zeichen speichern ----------
create or replace function public.hw_glyph_add(p_ch text, p_s jsonb, p_w int)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nid uuid;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  if public.is_banned(me) then raise exception 'Dein Konto ist gesperrt'; end if;
  if p_ch is null or char_length(p_ch) not between 1 and 2 or p_ch ~ '[[:cntrl:][:space:]]' then raise exception 'Ungültiges Zeichen'; end if;
  if p_w is null or p_w not between 0 and 2000 then raise exception 'Ungültige Breite'; end if;
  if p_s is null or jsonb_typeof(p_s) <> 'array' or jsonb_array_length(p_s) not between 1 and 40 then raise exception 'Ungültige Striche'; end if;
  if octet_length(p_s::text) > 24000 then raise exception 'Zeichen zu groß. Schreib es etwas einfacher.'; end if;
  -- jeder Strich: Liste aus ganzen Zahlen, je 4 pro Punkt (x, y, Druck, Zeit)
  if exists (select 1 from jsonb_array_elements(p_s) st
             where jsonb_typeof(st) <> 'array' or jsonb_array_length(st) = 0 or jsonb_array_length(st) % 4 <> 0) then
    raise exception 'Ungültige Striche';
  end if;
  if exists (select 1 from jsonb_array_elements(p_s) st, jsonb_array_elements(st) v
             where jsonb_typeof(v) <> 'number' or abs((v #>> '{}')::numeric) > 1000000 or (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)) then
    raise exception 'Ungültige Striche';
  end if;
  perform pg_advisory_xact_lock(hashtext('hw:' || me::text));
  if (select count(*) from public.hw_glyphs where user_id = me and ch = p_ch) >= 12 then
    raise exception 'Höchstens 12 Varianten je Zeichen. Lösche zuerst eine.';
  end if;
  if (select count(*) from public.hw_glyphs where user_id = me) >= 1500 then
    raise exception 'Deine Handschrift ist voll (1500 Zeichen). Lösche zuerst Varianten.';
  end if;
  if (select count(*) from public.hw_glyphs where user_id = me and created_at > now() - interval '1 minute') >= 120 then
    raise exception 'Zu schnell. Bitte warte einen Moment.';
  end if;
  insert into public.hw_glyphs (user_id, ch, s, w) values (me, p_ch, p_s, p_w) returning id into nid;
  return nid;
end $$;

-- ---------- Löschen (nur eigene) ----------
create or replace function public.hw_glyph_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  delete from public.hw_glyphs where id = p_id and user_id = auth.uid();
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- p_ch null = ganze Handschrift löschen
create or replace function public.hw_glyph_clear(p_ch text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  delete from public.hw_glyphs where user_id = auth.uid() and (p_ch is null or ch = p_ch);
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- Einstellungen ----------
create or replace function public.hw_settings_set(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  if p is null or jsonb_typeof(p) <> 'object' or octet_length(p::text) > 4000 then raise exception 'Ungültige Einstellungen'; end if;
  insert into public.hw_profile (user_id, settings, updated_at) values (auth.uid(), p, now())
  on conflict (user_id) do update set settings = excluded.settings, updated_at = now();
end $$;

revoke all on function public.hw_font() from public, anon;
revoke all on function public.hw_stamp() from public, anon;
revoke all on function public.hw_glyph_add(text, jsonb, int) from public, anon;
revoke all on function public.hw_glyph_delete(uuid) from public, anon;
revoke all on function public.hw_glyph_clear(text) from public, anon;
revoke all on function public.hw_settings_set(jsonb) from public, anon;
grant execute on function public.hw_font() to authenticated;
grant execute on function public.hw_stamp() to authenticated;
grant execute on function public.hw_glyph_add(text, jsonb, int) to authenticated;
grant execute on function public.hw_glyph_delete(uuid) to authenticated;
grant execute on function public.hw_glyph_clear(text) to authenticated;
grant execute on function public.hw_settings_set(jsonb) to authenticated;
