-- ============================================================
-- Chat · Migration 42
-- Push-Nachrichten für Spiele: „Du bist dran“, Remis-Angebot, Herausforderung angenommen/abgelehnt, Spiel vorbei.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-41.sql (faire Spiele). Push muss eingerichtet sein (migration-3.sql, Trigger messages_push);
-- sonst landen die Einträge nur in der Tabelle und es passiert nichts weiter.
-- Danach die Edge Function neu hochladen:  supabase functions deploy send-push --no-verify-jwt
--
-- So funktioniert es:
--   * Ändert sich ein Spiel, schreibt der Auslöser games_push_after höchstens einen Eintrag pro Person in game_pushes.
--     Ein Auslöser auf dieser Tabelle ruft die Edge Function send-push auf (gleiche Adresse und Geheimwort wie messages_push).
--   * Wer etwas selbst ausgelöst hat (eigener Zug, eigenes Aufgeben), bekommt keinen Push.
--   * „Du bist dran“ nur bei Schach, Tic Tac Toe und Vier gewinnt; bei Schach mit weniger als 10 Minuten Bedenkzeit nie
--     (da schaut man ohnehin aufs Brett). Pro Spiel und Person höchstens alle 3 Minuten.
--   * Stumm geschaltete Chats bekommen keinen „Du bist dran“-Push, alles andere schon.
--   * game_pushes hat keinerlei Rechte für die App und wird nach 2 Tagen aufgeräumt.
-- ============================================================

create table if not exists public.game_pushes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,   -- Empfänger
  game_id    uuid not null references public.games(id) on delete cascade,
  kind       text not null check (kind in ('turn', 'draw', 'accepted', 'declined', 'over')),
  actor      uuid references public.profiles(id) on delete set null,          -- wer es ausgelöst hat
  created_at timestamptz not null default now()
);
create index if not exists game_pushes_recent on public.game_pushes (game_id, user_id, kind, created_at desc);
alter table public.game_pushes enable row level security;
revoke all on public.game_pushes from public, anon, authenticated;

-- Eintrag anlegen (nicht für sich selbst, nicht doppelt innerhalb von p_gap)
create or replace function public.game_push_add(p_user uuid, p_game uuid, p_kind text, p_actor uuid, p_gap interval default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user is not distinct from p_actor then return; end if;
  if p_gap is not null and exists (select 1 from public.game_pushes where game_id = p_game and user_id = p_user and kind = p_kind
                                    and created_at > now() - p_gap) then return; end if;
  insert into public.game_pushes (user_id, game_id, kind, actor) values (p_user, p_game, p_kind, p_actor);
end $$;
revoke all on function public.game_push_add(uuid, uuid, text, uuid, interval) from public, anon, authenticated;

create or replace function public.games_push_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nxt uuid;
begin
  -- aufräumen (billig: Index auf created_at fehlt absichtlich, die Tabelle bleibt klein)
  if random() < 0.05 then delete from public.game_pushes where created_at < now() - interval '2 days'; end if;

  -- Herausforderung angenommen / abgelehnt (migration-41)
  if old.status = 'waiting' and new.status = 'active' then
    perform public.game_push_add(new.player_x, new.id, 'accepted', new.player_o);
    return null;
  end if;
  if old.status = 'waiting' and new.status = 'cancelled' and new.reason = 'declined' then
    perform public.game_push_add(new.player_x, new.id, 'declined', new.player_o);
    return null;
  end if;

  -- Spiel vorbei: an beide, außer an wen es ausgelöst hat (Matt, Aufgeben, Remis annehmen, Zeit melden)
  if old.status = 'active' and new.status in ('won', 'draw', 'cancelled') then
    perform public.game_push_add(new.player_x, new.id, 'over', me);
    perform public.game_push_add(new.player_o, new.id, 'over', me);
    return null;
  end if;

  if new.status <> 'active' then return null; end if;

  -- Remis angeboten
  if new.draw_offer is not null and new.draw_offer is distinct from old.draw_offer then
    perform public.game_push_add(case when new.draw_offer = 1 then new.player_o else new.player_x end, new.id, 'draw', me);
  end if;

  -- Du bist dran
  if new.kind in ('chess', 'ttt', 'c4') and new.turn is distinct from old.turn
     and not (new.kind = 'chess' and new.tc_base is not null and new.tc_base < 600) then
    nxt := case when new.turn = 1 then new.player_x else new.player_o end;
    if not exists (select 1 from public.room_members m where m.room_id = new.room_id and m.user_id = nxt and coalesce((to_jsonb(m) ->> 'muted')::boolean, false)) then
      perform public.game_push_add(nxt, new.id, 'turn', me, interval '3 minutes');
    end if;
  end if;
  return null;
end $$;
revoke all on function public.games_push_after() from public, anon, authenticated;
drop trigger if exists games_push_after on public.games;
create trigger games_push_after after update on public.games
  for each row when (old.status is distinct from new.status or old.turn is distinct from new.turn or old.draw_offer is distinct from new.draw_offer)
  execute function public.games_push_after();

-- ---------- Push-Trigger: game_pushes → Edge Function send-push ----------
-- Übernimmt Adresse, Kopfzeilen (mit Geheimwort) und Zeitlimit vom bestehenden Nachrichten-Trigger (wie migration-27.sql).
do $$
declare args text[]; t record;
begin
  select tg.tgargs into t from pg_trigger tg
   where tg.tgrelid = 'public.messages'::regclass and not tg.tgisinternal
     and tg.tgfoid = to_regprocedure('supabase_functions.http_request()')
     and encode(tg.tgargs, 'escape') like '%send-push%'
   order by (tg.tgname = 'messages_push') desc limit 1;
  execute 'drop trigger if exists game_pushes_push on public.game_pushes';
  if t is null then
    raise notice 'Kein Push-Trigger auf messages gefunden (migration-3.sql). Spiele schicken dann keine Push-Nachrichten.';
    return;
  end if;
  args := string_to_array(encode(t.tgargs, 'escape'), '\000');
  args := array(select replace(a, '\\', '\') from unnest(args) with ordinality u(a, i) where i <= 5 order by i);
  if cardinality(args) < 5 then raise notice 'Push-Trigger auf messages hat unerwartete Argumente, übersprungen.'; return; end if;
  execute format('create trigger game_pushes_push after insert on public.game_pushes for each row '
                 'execute function supabase_functions.http_request(%L, %L, %L, %L, %L)', args[1], args[2], args[3], args[4], args[5]);
end $$;
