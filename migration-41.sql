-- ============================================================
-- Chat · Migration 40
-- Faire Spiele: Schach erst nach Annahme, keine Punkte und keine Elo für Partien, die nie richtig gespielt wurden.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-13.sql bis migration-15.sql (Spiele, Schach, Uhr/Elo) und migration-30.sql (Schere, Stein, Papier).
-- Wird eine dieser Dateien später noch einmal ausgeführt, danach auch diese Datei noch einmal ausführen.
--
-- Das Problem bisher:
--   Lud man im Privatchat jemanden zu Schach ein, lief die Partie sofort. Mit Zeitlimit machte man den ersten Zug,
--   die Uhr der anderen Person lief ab, obwohl sie nie mitgespielt hatte, und man bekam Sieg, Punkte und Elo.
--
-- Jetzt:
--   * Schach ist immer zuerst eine Einladung (status 'waiting'). Im Privatchat und bei einer Revanche steht die
--     eingeladene Person schon in player_o; nur sie kann annehmen (game_join) oder ablehnen (game_resign).
--     In Gruppen kann wie bisher jedes Mitglied annehmen. Erst nach der Annahme läuft etwas, auch keine Uhr.
--   * Abbruch statt Wertung: Endet ein Spiel, bevor beide mindestens einmal gezogen haben (Aufgeben, Zeit, Remis),
--     wird es abgebrochen (status 'cancelled', reason 'aborted'). Es zählt weder für Elo noch für Punkte,
--     Bestenlisten, Rangliste oder Wochensieger. Das gilt für alle Spiele (Schere, Stein, Papier: vor der ersten Runde).
--   * Schon fertige Spiele, auf die das zutrifft, werden einmal nachträglich abgebrochen. War Schach dabei,
--     werden alle Elo-Zahlen einmal in der richtigen Reihenfolge neu gerechnet (ohne diese Partien).
-- ============================================================

-- ---------- Abbruch-Regel ----------
-- Wie viele Züge braucht ein Spiel, bis beide gespielt haben? (Schere, Stein, Papier: eine aufgedeckte Runde)
create or replace function public.game_min_moves(p_kind text)
returns int language sql immutable set search_path = public as $$
  select case p_kind when 'rps' then 1 else 2 end;
$$;
revoke all on function public.game_min_moves(text) from public, anon, authenticated;

-- Läuft vor games_elo_before (Trigger in alphabetischer Reihenfolge), damit nie Elo vergeben wird
create or replace function public.games_abort_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.moves, 0) < public.game_min_moves(new.kind) then
    new.status := 'cancelled'; new.reason := 'aborted'; new.winner := null; new.win_line := null;
    new.resigned := false; new.draw_offer := null;
    new.finished_at := coalesce(new.finished_at, now());
  end if;
  return new;
end $$;
revoke all on function public.games_abort_before() from public, anon, authenticated;
drop trigger if exists games_abort_before on public.games;
create trigger games_abort_before before update of status on public.games
  for each row when (old.status = 'active' and new.status in ('won', 'draw'))
  execute function public.games_abort_before();

-- Punkte für Weiß (wie migration-15), aber nie für abgebrochene oder zu kurze Partien
create or replace function public.chess_score(g public.games)
returns numeric language sql immutable set search_path = public as $$
  select case
    when g.kind <> 'chess' or g.player_x is null or g.player_o is null or g.player_x = g.player_o then null
    when coalesce(g.moves, 0) < 2 then null
    when g.status = 'draw' then 0.5
    when g.status = 'won' and g.winner = g.player_x then 1
    when g.status = 'won' and g.winner = g.player_o then 0
  end;
$$;
revoke all on function public.chess_score(public.games) from public, anon, authenticated;

-- ---------- Schach: immer erst eine Einladung ----------
create or replace function public.game_insert(p_room uuid, p_kind text, p_x uuid, p_o uuid, p_rematch uuid, p_base int, p_inc int)
returns uuid language plpgsql security definer set search_path = public as $$
declare sp record; gid uuid := gen_random_uuid(); mid bigint; chess boolean := p_kind = 'chess';
begin
  select * into sp from public.game_spec(p_kind);
  if not chess then p_base := null; end if;
  insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, rematch_of,
                            castling, ep, halfmove, positions, history, tc_base, tc_inc, clock_x, clock_o, turn_started)
  values (gid, p_room, p_kind, auth.uid(), p_x, p_o,
          case when chess then public.chess_start() else array_fill(0::smallint, array[sp.rows * sp.cols]) end,
          case when p_o is null or chess then 'waiting' else 'active' end, p_rematch,
          case when chess then 'KQkq' end, null, 0,
          case when chess then array[public.chess_key(public.chess_start(), 1, 'KQkq', null)] end,
          case when chess then '{}'::text[] end,
          p_base, case when p_base is null then 0 else coalesce(p_inc, 0) end,
          p_base * 1000, p_base * 1000, null);
  perform set_config('app.game_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, game_id)
  values (p_room, auth.uid(), '🎮 ' || sp.title, gid) returning id into mid;
  perform set_config('app.game_msg', '', true);
  update public.games set message_id = mid where id = gid;
  return gid;
end $$;
revoke all on function public.game_insert(uuid, text, uuid, uuid, uuid, int, int) from public, anon, authenticated;

-- Annehmen. Einladung an eine bestimmte Person (player_o gesetzt): nur sie. Offene Einladung in der Gruppe: jedes Mitglied.
create or replace function public.game_join(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status <> 'waiting' then raise exception 'Hier spielt schon jemand mit'; end if;
  if g.player_x = me then raise exception 'Du kannst nicht gegen dich selbst spielen'; end if;
  if g.player_o is not null and g.player_o <> me then raise exception 'Diese Einladung ist für jemand anderen'; end if;
  update public.games set player_o = me, status = 'active', turn_started = null, updated_at = now()
   where id = p_game returning * into g;
  return g;
end $$;

-- Aufgeben / Abbrechen / Zurückziehen / Ablehnen
--   wartend + eigene Einladung: zurückziehen; wartend + an mich: ablehnen (beides 'cancelled', keine Wertung)
--   laufend: Aufgeben. Haben noch nicht beide gezogen, macht games_abort_before daraus einen Abbruch.
create or replace function public.game_resign(p_game uuid)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g public.games;
begin
  if me is null then raise exception 'Nicht angemeldet'; end if;
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.status = 'waiting' and g.player_x = me then
    update public.games set status = 'cancelled', reason = null, updated_at = now(), finished_at = now() where id = p_game returning * into g;
  elsif g.status = 'waiting' and g.player_o = me then
    update public.games set status = 'cancelled', reason = 'declined', updated_at = now(), finished_at = now() where id = p_game returning * into g;
  elsif g.status = 'active' and me in (g.player_x, g.player_o) then
    if public.chess_left(g) <= 0 then return public.chess_timeout(p_game); end if;
    update public.games set status = 'won', resigned = true, updated_at = now(), finished_at = now(),
      winner = case when me = g.player_x then g.player_o else g.player_x end
    where id = p_game returning * into g;
  else
    raise exception 'Das geht bei diesem Spiel nicht';
  end if;
  return g;
end $$;

revoke all on function public.game_join(uuid) from public, anon;
revoke all on function public.game_resign(uuid) from public, anon;
grant execute on function public.game_join(uuid) to authenticated;
grant execute on function public.game_resign(uuid) to authenticated;

-- ---------- Alte Spiele einmal bereinigen ----------
do $$
declare n_chess int; g public.games; s numeric; r int[];
begin
  with up as (
    update public.games set status = 'cancelled', reason = 'aborted', winner = null, win_line = null, resigned = false,
           elo_x = null, elo_o = null, elo_dx = null, elo_do = null
     where status in ('won', 'draw') and coalesce(moves, 0) < public.game_min_moves(kind)
    returning kind
  )
  select count(*) filter (where kind = 'chess') into n_chess from up;
  if n_chess = 0 then return; end if;
  -- Elo ohne die abgebrochenen Partien neu rechnen (ältere zuerst, wie migration-15)
  delete from public.chess_ratings;
  update public.games set elo_x = null, elo_o = null, elo_dx = null, elo_do = null where kind = 'chess';
  for g in select * from public.games
            where kind = 'chess' and status in ('won', 'draw')
            order by finished_at nulls last, created_at, id loop
    s := public.chess_score(g);
    continue when s is null;
    r := public.chess_elo(g.player_x, g.player_o, s);
    update public.games set elo_x = r[1], elo_o = r[2], elo_dx = r[3], elo_do = r[4] where id = g.id;
  end loop;
  -- Ranglisten-Zwischenspeicher leeren, falls vorhanden
  begin execute 'delete from public.rank_cache'; exception when others then null; end;
end $$;
