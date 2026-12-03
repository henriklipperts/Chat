-- ============================================================
-- Chat · Migration 14
-- Schach im Chat, gegen Freunde und in der Bestenliste.
-- Im Supabase SQL Editor einfügen und auf Run tippen.
-- Kann gefahrlos mehrfach ausgeführt werden.
-- Voraussetzung: migration-13.sql (Spiele) wurde schon ausgeführt.
-- Wird migration-13.sql später noch einmal ausgeführt, danach auch diese Datei noch einmal ausführen.
--
-- Regeln:
--   * Schach ist eine weitere Spielart in public.games (kind = 'chess'). Karte im Chat, Mitspielen in Gruppen,
--     Aufgeben, Revanche (Farben getauscht) und Bestenliste funktionieren wie bei den anderen Spielen.
--   * Wer das Spiel startet, spielt Weiß (player_x) und beginnt.
--   * Jeder Zug läuft über chess_move(). Die Datenbank prüft selbst, ob der Zug erlaubt ist
--     (Figurenregeln, eigener König darf nicht im Schach stehen, Rochade, en passant, Umwandlung)
--     und erkennt Schachmatt, Patt, dreifache Wiederholung, 50-Züge-Regel und zu wenig Material.
--   * Remis anbieten/annehmen/ablehnen über chess_draw(). Ein Angebot verfällt mit dem nächsten Zug.
--   * Gesperrte Konten können nicht ziehen, kein Remis anbieten und keine Spiele starten.
--
-- Brett: board = 64 Felder zeilenweise von oben links (0 = a8, 63 = h1).
-- Figuren: 1 Bauer, 2 Springer, 3 Läufer, 4 Turm, 5 Dame, 6 König (Weiß), Schwarz = Typ + 6.
-- ============================================================

-- ---------- Tabelle erweitern ----------
alter table public.games drop constraint if exists games_kind_check;
alter table public.games add constraint games_kind_check check (kind in ('ttt', 'c4', 'chess'));
alter table public.games add column if not exists castling text;           -- Rochaderechte wie in FEN, z. B. 'KQkq' oder '-'
alter table public.games add column if not exists ep int;                  -- en-passant-Zielfeld (oder null)
alter table public.games add column if not exists halfmove int not null default 0;   -- Halbzüge seit Bauernzug/Schlagen (50-Züge-Regel)
alter table public.games add column if not exists positions text[];        -- Stellungen (md5) seit Bauernzug/Schlagen (Wiederholung)
alter table public.games add column if not exists history text[];          -- alle Züge, z. B. {e2e4,e7e5,e7e8q}
alter table public.games add column if not exists last_from int;           -- Startfeld des letzten Zugs (last_move = Zielfeld)
alter table public.games add column if not exists draw_offer smallint;     -- 1/2: diese Farbe bietet Remis an
alter table public.games add column if not exists reason text;             -- checkmate, stalemate, repetition, fifty, material, agreed
alter table public.games drop constraint if exists games_draw_offer_check;
alter table public.games add constraint games_draw_offer_check check (draw_offer is null or draw_offer in (1, 2));

-- Rechte ausdrücklich (dieses Projekt vergibt keine Rechte automatisch): lesen ja, schreiben nur über die Funktionen
revoke all on public.games from anon, authenticated;
grant select on public.games to authenticated;

-- ---------- Spielregeln-Tabelle um Schach ergänzen ----------
create or replace function public.game_spec(p_kind text)
returns table (rows int, cols int, need int, gravity boolean, title text)
language sql immutable set search_path = public as $$
  select s.rows, s.cols, s.need, s.gravity, s.title from (values
    ('ttt',   3, 3, 3, false, 'Tic Tac Toe'),
    ('c4',    6, 7, 4, true,  'Vier gewinnt'),
    ('chess', 8, 8, 0, false, 'Schach')
  ) as s(kind, rows, cols, need, gravity, title)
  where s.kind = p_kind;
$$;
revoke all on function public.game_spec(text) from public, anon;
grant execute on function public.game_spec(text) to authenticated;

-- ---------- Schach-Hilfen (nicht direkt aufrufbar) ----------
create or replace function public.chess_start()
returns smallint[] language sql immutable set search_path = public as $$
  select array[10,8,9,11,12,9,8,10, 7,7,7,7,7,7,7,7,
               0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0, 0,0,0,0,0,0,0,0,
               1,1,1,1,1,1,1,1, 4,2,3,5,6,3,2,4]::smallint[];
$$;

-- Feldname, z. B. 52 → e2
create or replace function public.chess_sq(s int)
returns text language sql immutable set search_path = public as $$
  select chr(97 + s % 8) || (8 - s / 8)::text;
$$;

-- Schlüssel einer Stellung für die Wiederholungsregel
create or replace function public.chess_key(b smallint[], turn int, castling text, ep int)
returns text language sql immutable set search_path = public as $$
  select md5(array_to_string(b, ',') || '|' || turn || coalesce(castling, '-') || '|' || coalesce(ep, -1));
$$;

-- Wird Feld sq von Farbe by (1 = Weiß, 2 = Schwarz) angegriffen?
create or replace function public.chess_attacked(b smallint[], sq int, by int)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  off int := case when by = 1 then 0 else 6 end; r int := sq / 8; c int := sq % 8;
  pr int; k int; rr int; cc int; v int;
  kr int[] := array[-2, -2, -1, -1, 1, 1, 2, 2]; kc int[] := array[-1, 1, -2, 2, -2, 2, -1, 1];
  gr int[] := array[-1, -1, -1, 0, 0, 1, 1, 1];  gc int[] := array[-1, 0, 1, -1, 1, -1, 0, 1];
begin
  if sq is null or sq < 0 or sq > 63 then return false; end if;
  pr := case when by = 1 then r + 1 else r - 1 end;
  if pr between 0 and 7 then
    if c > 0 and b[pr * 8 + c] = 1 + off then return true; end if;
    if c < 7 and b[pr * 8 + c + 2] = 1 + off then return true; end if;
  end if;
  for k in 1 .. 8 loop
    rr := r + kr[k]; cc := c + kc[k];
    if rr between 0 and 7 and cc between 0 and 7 and b[rr * 8 + cc + 1] = 2 + off then return true; end if;
    rr := r + gr[k]; cc := c + gc[k];
    if rr between 0 and 7 and cc between 0 and 7 and b[rr * 8 + cc + 1] = 6 + off then return true; end if;
  end loop;
  for k in 1 .. 8 loop
    rr := r + gr[k]; cc := c + gc[k];
    while rr between 0 and 7 and cc between 0 and 7 loop
      v := b[rr * 8 + cc + 1];
      if v <> 0 then
        if v = 5 + off then return true; end if;
        if gr[k] <> 0 and gc[k] <> 0 then
          if v = 3 + off then return true; end if;
        elsif v = 4 + off then return true;
        end if;
        exit;
      end if;
      rr := rr + gr[k]; cc := cc + gc[k];
    end loop;
  end loop;
  return false;
end $$;

-- Zug auf dem Brett ausführen (ohne Prüfung): en passant schlägt den Bauern, Rochade setzt den Turm, promo = Figurentyp 2–5
create or replace function public.chess_apply(b smallint[], f int, t int, promo int, ep int)
returns smallint[] language plpgsql immutable set search_path = public as $$
declare v int := b[f + 1]; typ int; white boolean;
begin
  typ := case when v > 6 then v - 6 else v end; white := v <= 6;
  if typ = 1 and t = ep and b[t + 1] = 0 then
    b[(case when white then t + 8 else t - 8 end) + 1] := 0;
  end if;
  b[t + 1] := case when coalesce(promo, 0) > 0 then promo + (case when white then 0 else 6 end) else v end;
  b[f + 1] := 0;
  if typ = 6 and abs(t - f) = 2 then
    if t > f then b[f + 2] := b[f + 4]; b[f + 4] := 0;     -- Turm h → f
    else b[f] := b[f - 3]; b[f - 3] := 0;                  -- Turm a → d
    end if;
  end if;
  return b;
end $$;

-- Alle legalen Züge der Farbe me als from * 64 + to (Umwandlungen einmal)
create or replace function public.chess_legal(b smallint[], me int, castling text, ep int)
returns int[] language plpgsql immutable set search_path = public as $$
declare
  off int := case when me = 1 then 0 else 6 end; op int := 3 - me; white boolean := me = 1;
  s int; v int; t int; r int; c int; rr int; cc int; k int; w int; dest int; home int; dir int; startr int;
  cand int[] := '{}'; res int[] := '{}'; m int; nb smallint[];
  kr int[] := array[-2, -2, -1, -1, 1, 1, 2, 2]; kc int[] := array[-1, 1, -2, 2, -2, 2, -1, 1];
  gr int[] := array[-1, -1, -1, 0, 0, 1, 1, 1];  gc int[] := array[-1, 0, 1, -1, 1, -1, 0, 1];
begin
  castling := coalesce(castling, '-');
  for s in 0 .. 63 loop
    v := b[s + 1];
    continue when v = 0 or (v <= 6) <> white;
    t := v - off; r := s / 8; c := s % 8;
    if t = 1 then
      dir := case when white then -1 else 1 end; startr := case when white then 6 else 1 end;
      rr := r + dir;
      continue when rr < 0 or rr > 7;
      if b[rr * 8 + c + 1] = 0 then
        cand := cand || (s * 64 + rr * 8 + c);
        if r = startr and b[(r + 2 * dir) * 8 + c + 1] = 0 then cand := cand || (s * 64 + (r + 2 * dir) * 8 + c); end if;
      end if;
      foreach cc in array array[c - 1, c + 1] loop
        continue when cc < 0 or cc > 7;
        dest := rr * 8 + cc; w := b[dest + 1];
        if (w <> 0 and (w <= 6) <> white) or (dest = ep and w = 0) then cand := cand || (s * 64 + dest); end if;
      end loop;
    elsif t = 2 or t = 6 then
      for k in 1 .. 8 loop
        if t = 2 then rr := r + kr[k]; cc := c + kc[k]; else rr := r + gr[k]; cc := c + gc[k]; end if;
        continue when rr < 0 or rr > 7 or cc < 0 or cc > 7;
        w := b[rr * 8 + cc + 1];
        if w = 0 or (w <= 6) <> white then cand := cand || (s * 64 + rr * 8 + cc); end if;
      end loop;
      if t = 6 then
        home := case when white then 60 else 4 end;
        if s = home and not public.chess_attacked(b, home, op) then
          if strpos(castling, case when white then 'K' else 'k' end) > 0 and b[home + 4] = 4 + off
             and b[home + 2] = 0 and b[home + 3] = 0
             and not public.chess_attacked(b, home + 1, op) and not public.chess_attacked(b, home + 2, op) then
            cand := cand || (s * 64 + home + 2);
          end if;
          if strpos(castling, case when white then 'Q' else 'q' end) > 0 and b[home - 3] = 4 + off
             and b[home] = 0 and b[home - 1] = 0 and b[home - 2] = 0
             and not public.chess_attacked(b, home - 1, op) and not public.chess_attacked(b, home - 2, op) then
            cand := cand || (s * 64 + home - 2);
          end if;
        end if;
      end if;
    else
      for k in 1 .. 8 loop
        continue when (t = 4 and gr[k] <> 0 and gc[k] <> 0) or (t = 3 and (gr[k] = 0 or gc[k] = 0));
        rr := r + gr[k]; cc := c + gc[k];
        while rr between 0 and 7 and cc between 0 and 7 loop
          w := b[rr * 8 + cc + 1];
          if w = 0 then cand := cand || (s * 64 + rr * 8 + cc);
          else
            if (w <= 6) <> white then cand := cand || (s * 64 + rr * 8 + cc); end if;
            exit;
          end if;
          rr := rr + gr[k]; cc := cc + gc[k];
        end loop;
      end loop;
    end if;
  end loop;
  -- nur Züge, nach denen der eigene König nicht im Schach steht
  foreach m in array cand loop
    nb := public.chess_apply(b, m / 64, m % 64, 0, ep);
    if not public.chess_attacked(nb, array_position(nb, (6 + off)::smallint) - 1, op) then res := res || m; end if;
  end loop;
  return res;
end $$;

-- Zu wenig Material für ein Matt: K gegen K, K + Leichtfigur gegen K, nur Läufer auf gleichfarbigen Feldern
create or replace function public.chess_insufficient(b smallint[])
returns boolean language plpgsql immutable set search_path = public as $$
declare s int; t int; minors int := 0; knights int := 0; bcol int := -1; mixed boolean := false;
begin
  for s in 0 .. 63 loop
    t := b[s + 1]; if t > 6 then t := t - 6; end if;
    continue when t = 0 or t = 6;
    if t in (1, 4, 5) then return false; end if;
    minors := minors + 1;
    if t = 2 then knights := knights + 1;
    elsif bcol = -1 then bcol := (s / 8 + s % 8) % 2;
    elsif bcol <> (s / 8 + s % 8) % 2 then mixed := true;
    end if;
  end loop;
  return minors <= 1 or (knights = 0 and not mixed);
end $$;

revoke all on function public.chess_start() from public, anon, authenticated;
revoke all on function public.chess_sq(int) from public, anon, authenticated;
revoke all on function public.chess_key(smallint[], int, text, int) from public, anon, authenticated;
revoke all on function public.chess_attacked(smallint[], int, int) from public, anon, authenticated;
revoke all on function public.chess_apply(smallint[], int, int, int, int) from public, anon, authenticated;
revoke all on function public.chess_legal(smallint[], int, text, int) from public, anon, authenticated;
revoke all on function public.chess_insufficient(smallint[]) from public, anon, authenticated;

-- ---------- Spiel anlegen: Schach bekommt die Grundstellung ----------
create or replace function public.game_insert(p_room uuid, p_kind text, p_x uuid, p_o uuid, p_rematch uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare sp record; gid uuid := gen_random_uuid(); mid bigint; chess boolean := p_kind = 'chess';
begin
  select * into sp from public.game_spec(p_kind);
  insert into public.games (id, room_id, kind, created_by, player_x, player_o, board, status, rematch_of,
                            castling, ep, halfmove, positions, history)
  values (gid, p_room, p_kind, auth.uid(), p_x, p_o,
          case when chess then public.chess_start() else array_fill(0::smallint, array[sp.rows * sp.cols]) end,
          case when p_o is null then 'waiting' else 'active' end, p_rematch,
          case when chess then 'KQkq' end, null, 0,
          case when chess then array[public.chess_key(public.chess_start(), 1, 'KQkq', null)] end,
          case when chess then '{}'::text[] end);
  perform set_config('app.game_msg', gid::text, true);
  insert into public.messages (room_id, user_id, body, game_id)
  values (p_room, auth.uid(), '🎮 ' || sp.title, gid) returning id into mid;
  perform set_config('app.game_msg', '', true);
  update public.games set message_id = mid where id = gid;
  return gid;
end $$;
revoke all on function public.game_insert(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;

-- ---------- game_move (Tic Tac Toe / Vier gewinnt) nimmt keine Schachzüge an ----------
create or replace function public.game_move(p_game uuid, p_cell int)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; sp record; pc smallint; idx int; r int; line int[];
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind = 'chess' then raise exception 'Ungültiger Zug (Schach über chess_move)'; end if;
  if g.status = 'waiting' then raise exception 'Das Spiel hat noch keinen Gegner'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel ist schon vorbei'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if pc <> g.turn then raise exception 'Du bist nicht am Zug'; end if;
  select * into sp from public.game_spec(g.kind);
  if p_cell is null then raise exception 'Ungültiger Zug'; end if;
  if sp.gravity then
    if p_cell < 0 or p_cell >= sp.cols then raise exception 'Ungültiger Zug'; end if;
    for r in reverse sp.rows - 1 .. 0 loop
      if g.board[r * sp.cols + p_cell + 1] = 0 then idx := r * sp.cols + p_cell; exit; end if;
    end loop;
    if idx is null then raise exception 'Diese Spalte ist voll'; end if;
  else
    if p_cell < 0 or p_cell >= sp.rows * sp.cols then raise exception 'Ungültiger Zug'; end if;
    if g.board[p_cell + 1] <> 0 then raise exception 'Das Feld ist schon belegt'; end if;
    idx := p_cell;
  end if;
  g.board[idx + 1] := pc;
  line := public.game_line(g.board, sp.rows, sp.cols, sp.need, pc);
  update public.games set
    board = g.board, moves = g.moves + 1, last_move = idx, updated_at = now(),
    status = case when line is not null then 'won' when 0 = any(g.board) then 'active' else 'draw' end,
    winner = case when line is not null then me end,
    win_line = line,
    turn = case when line is null and 0 = any(g.board) then 3 - pc else g.turn end,
    finished_at = case when line is not null or not (0 = any(g.board)) then now() end
  where id = p_game returning * into g;
  return g;
end $$;

-- ---------- Schachzug ----------
-- p_from / p_to: Felder 0–63 (0 = a8, 63 = h1). p_promo: 'q', 'r', 'b' oder 'n' bei Umwandlung (Standard: Dame).
create or replace function public.chess_move(p_game uuid, p_from int, p_to int, p_promo text default null)
returns public.games language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.game_check_actor(); g public.games; pc int; v int; typ int; promo int := 0;
  nb smallint[]; cap boolean; cs text; nep int; half int; k text; pos text[]; opp int[]; check_ boolean;
  st text := 'active'; rsn text; win uuid; opp_pawn int;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'chess' then raise exception 'Das ist kein Schachspiel'; end if;
  if g.status = 'waiting' then raise exception 'Das Spiel hat noch keinen Gegner'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel ist schon vorbei'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if pc <> g.turn then raise exception 'Du bist nicht am Zug'; end if;
  if p_from is null or p_to is null or p_from not between 0 and 63 or p_to not between 0 and 63 then
    raise exception 'Ungültiger Zug';
  end if;
  if not ((p_from * 64 + p_to) = any(public.chess_legal(g.board, pc, g.castling, g.ep))) then
    raise exception 'Dieser Zug ist nicht erlaubt';
  end if;
  v := g.board[p_from + 1]; typ := case when v > 6 then v - 6 else v end;
  if typ = 1 and (p_to / 8 = 0 or p_to / 8 = 7) then
    promo := case lower(coalesce(p_promo, 'q')) when 'q' then 5 when 'r' then 4 when 'b' then 3 when 'n' then 2 end;
    if promo is null then raise exception 'Ungültige Umwandlung'; end if;
  end if;
  cap := g.board[p_to + 1] <> 0 or (typ = 1 and p_to = g.ep);
  nb := public.chess_apply(g.board, p_from, p_to, promo, g.ep);

  -- Rochaderechte: König oder Turm hat sich bewegt bzw. Turm wurde geschlagen
  cs := coalesce(g.castling, '-');
  if 60 in (p_from, p_to) then cs := translate(cs, 'KQ', ''); end if;
  if 63 in (p_from, p_to) then cs := translate(cs, 'K', ''); end if;
  if 56 in (p_from, p_to) then cs := translate(cs, 'Q', ''); end if;
  if 4 in (p_from, p_to) then cs := translate(cs, 'kq', ''); end if;
  if 7 in (p_from, p_to) then cs := translate(cs, 'k', ''); end if;
  if 0 in (p_from, p_to) then cs := translate(cs, 'q', ''); end if;
  cs := translate(cs, '-', ''); if cs = '' then cs := '-'; end if;

  -- en passant nur merken, wenn ein gegnerischer Bauer daneben steht
  if typ = 1 and abs(p_to - p_from) = 16 then
    opp_pawn := case when pc = 1 then 7 else 1 end;
    if (p_to % 8 > 0 and nb[p_to] = opp_pawn) or (p_to % 8 < 7 and nb[p_to + 2] = opp_pawn) then nep := (p_from + p_to) / 2; end if;
  end if;

  half := case when typ = 1 or cap then 0 else g.halfmove + 1 end;
  k := public.chess_key(nb, 3 - pc, cs, nep);
  pos := case when half = 0 then array[k] else coalesce(g.positions, '{}') || k end;
  opp := public.chess_legal(nb, 3 - pc, cs, nep);
  check_ := public.chess_attacked(nb, array_position(nb, (case when pc = 1 then 12 else 6 end)::smallint) - 1, pc);
  if cardinality(opp) = 0 then
    if check_ then st := 'won'; rsn := 'checkmate'; win := me; else st := 'draw'; rsn := 'stalemate'; end if;
  elsif public.chess_insufficient(nb) then st := 'draw'; rsn := 'material';
  elsif (select count(*) from unnest(pos) x where x = k) >= 3 then st := 'draw'; rsn := 'repetition';
  elsif half >= 100 then st := 'draw'; rsn := 'fifty';
  end if;

  update public.games set
    board = nb, turn = 3 - pc, castling = cs, ep = nep, halfmove = half, positions = pos,
    history = coalesce(g.history, '{}') || (public.chess_sq(p_from) || public.chess_sq(p_to)
               || case promo when 5 then 'q' when 4 then 'r' when 3 then 'b' when 2 then 'n' else '' end),
    moves = g.moves + 1, last_from = p_from, last_move = p_to, draw_offer = null,
    status = st, reason = rsn, winner = win, updated_at = now(),
    finished_at = case when st <> 'active' then now() end
  where id = p_game returning * into g;
  return g;
end $$;

-- ---------- Remis ----------
-- p_action: 'offer' (anbieten; liegt schon ein Angebot des Gegners vor, wird es angenommen), 'accept', 'decline'
create or replace function public.chess_draw(p_game uuid, p_action text)
returns public.games language plpgsql security definer set search_path = public as $$
declare me uuid := public.game_check_actor(); g public.games; pc int;
begin
  select * into g from public.games where id = p_game for update;
  if not found or not public.is_member(g.room_id) then raise exception 'Spiel nicht gefunden'; end if;
  if g.kind <> 'chess' then raise exception 'Das ist kein Schachspiel'; end if;
  if g.status <> 'active' then raise exception 'Das Spiel läuft nicht'; end if;
  pc := case when me = g.player_x then 1 when me = g.player_o then 2 else 0 end;
  if pc = 0 then raise exception 'Du spielst hier nicht mit'; end if;
  if p_action = 'offer' and g.draw_offer is distinct from 3 - pc then
    if g.draw_offer = pc then return g; end if;
    update public.games set draw_offer = pc, updated_at = now() where id = p_game returning * into g;
  elsif p_action in ('offer', 'accept') then
    if g.draw_offer is distinct from 3 - pc then raise exception 'Es gibt kein Remis-Angebot'; end if;
    update public.games set status = 'draw', reason = 'agreed', draw_offer = null, updated_at = now(), finished_at = now()
    where id = p_game returning * into g;
  elsif p_action = 'decline' then
    if g.draw_offer is distinct from 3 - pc then raise exception 'Es gibt kein Remis-Angebot'; end if;
    update public.games set draw_offer = null, updated_at = now() where id = p_game returning * into g;
  else
    raise exception 'Unbekannte Aktion';
  end if;
  return g;
end $$;

-- ---------- Rechte ----------
revoke all on function public.chess_move(uuid, int, int, text) from public, anon;
revoke all on function public.chess_draw(uuid, text) from public, anon;
revoke all on function public.game_move(uuid, int) from public, anon;
grant execute on function public.chess_move(uuid, int, int, text) to authenticated;
grant execute on function public.chess_draw(uuid, text) to authenticated;
grant execute on function public.game_move(uuid, int) to authenticated;
-- die übrigen Spielfunktionen aus migration-13.sql (unverändert, Rechte zur Sicherheit noch einmal)
grant execute on function public.game_create(uuid, text) to authenticated;
grant execute on function public.game_join(uuid) to authenticated;
grant execute on function public.game_resign(uuid) to authenticated;
grant execute on function public.game_rematch(uuid) to authenticated;
grant execute on function public.game_leaderboard(uuid) to authenticated;

-- Echtzeit für games (aus migration-13.sql; schadet nicht, falls schon vorhanden)
do $$ begin
  begin alter publication supabase_realtime add table public.games; exception when others then null; end;
end $$;
