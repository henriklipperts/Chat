// Spiele: Tic Tac Toe, Vier gewinnt, Schach, Schere, Stein, Papier (rps.js, migration-30.sql), Imposter (imposter.js, migration-28.sql)
// Snake (snake.js, migration-31.sql) und der Free for All Shooter (ffa.js, mit Freunden: ffa-room.js und migration-45.sql).
// - Spiel-Karten im Chat (Nachricht mit game_id): echte Spiele zwischen zwei Personen, jeder Zug geprüft von der Datenbank
//   (migration-13.sql, Schach: migration-14.sql, Schachuhr und Elo: migration-15.sql; Brett, Uhr und Computer in chess-ui.js)
// - Tab „Spiele“: gegen den Computer (leicht/mittel/schwer, nur auf diesem Gerät), Herausfordern, laufende Spiele, Bestenliste
// Wird erst geladen, wenn eine Spiel-Karte erscheint oder der Tab geöffnet wird.
import { SPECS, LEVELS, emptyBoard, landing, result, aiMove } from './game-rules.js';
import * as CS from './chess-ui.js';
import * as IM from './imposter.js';
import * as RPS from './rps.js';
import * as FR from './ffa-room.js';
import { fromRow, findMove, clonePos, make, uci, replay, outcome, castleText } from './chess-rules.js';

// alle Spielarten (Schach hat eigene Regeln in chess-rules.js)
const KINDS = { ...SPECS, chess: { kind: 'chess', title: 'Schach', chess: true }, rps: { kind: 'rps', title: 'Schere, Stein, Papier', rps: true } };

let C = null;                       // Hilfen aus app.js
const G = new Map();                // Spiel-id → Zeile aus public.games
const busy = new Set();             // Spiele, bei denen gerade ein Zug zum Server unterwegs ist
let fetchQ = new Set(), fetchT = null;
const T = { view: 'home', scope: 'all', kind: 'all', level: 'medium', lb: null, elo: null, lbKey: '', mine: null };
const RT = new Map();               // Elo-Zahlen: Person → Zahl (aus chess_ratings), null = noch keine Partie
let rtQ = new Set(), rtT = null, rtOff = false;

export function init(ctx) {
  C = ctx;
  T.level = C.lsGet('games_level', 'medium');
  T.kind = C.lsGet('games_lb_kind', 'all');
  CS.initChess({
    C, btn, name, pieceOf, isMyTurn, redraw, isBusy: id => busy.has(id), get: id => G.get(id), rating, fullBtn, openBig, fsBtn,
    rematchOf: id => [...G.values()].find(x => x.rematch_of === id)?.id,
    act: { move: chessMove, draw: chessDraw, join, resign, rematch, flag },
  });
  RPS.initRps({
    C, btn, name, pieceOf, statusText, isBusy: id => busy.has(id), myPick: id => myPick(G.get(id)), fullBtn, openBig, fsBtn,
    rematchOf: id => [...G.values()].find(x => x.rematch_of === id)?.id,
    act: { pick: rpsPick, join, resign, rematch },
  });
  FR.init(C, { btn, fail, openGame: openFfa });
  IM.init(C, { btn, fail, fullBtn, openFull, redrawHome: () => { if (T.view === 'home' && document.body.dataset.tab === 'games') drawMine(); } });
}
// Akku (app.js): Imposter und Shooter haben eigene Live-Kanäle
export const pauseLive = () => { IM.pauseLive(); FR.pauseLive(); ffaP?.then(m => m.pauseLive()).catch(() => {}); };
export const resumeLive = () => { IM.resumeLive(); FR.resumeLive(); ffaP?.then(m => m.resumeLive()).catch(() => {}); };
// Tab verlassen (app.js TABS_HIDE): Snake anhalten, Vollbild beenden
export function hide() { setFs(false); snakeP?.then(m => m.hide()).catch(() => {}); ffaP?.then(m => m.hide()).catch(() => {}); }

/* ---------- Vollbild ---------- */
// Spiel-Karte im Chat: groß im Vollbild-Fenster (wie früher das große Schachbrett). Das ist eine zweite .gm-card mit
// data-game, die redraw() bei jedem Zug mit aktualisiert. Schließen mit ✕ oder Esc.
function fullBtn(open) { const b = btn('ghost gm-fsopen', 'Vollbild', open); b.prepend(C.ico('expand')); return b; }
function openFull(build, cls) {
  C.openModal(box => { box.classList.add('gm-fullbox'); if (cls) box.classList.add(cls); build(box); });
  // Fenster zu (✕, Esc, Revanche) oder anderer Inhalt: zweite Karte gleich entfernen, damit sie nicht unsichtbar weiter mitgezeichnet wird
  const modal = document.getElementById('modal'), box = document.getElementById('box');
  const mo = new MutationObserver(() => {
    if (modal.classList.contains('hidden') || !box.classList.contains('gm-fullbox')) { mo.disconnect(); box.querySelectorAll(':scope > .gm-card.big').forEach(s => s.remove()); }
  });
  mo.observe(modal, { attributes: true, attributeFilter: ['class'] });
  mo.observe(box, { attributes: true, attributeFilter: ['class'] });
}
function openBig(id) {
  const g = G.get(id);
  openFull(box => {
    const slot = mk('div', 'gm-card big'); slot.dataset.game = id;
    slot.addEventListener('click', ev => ev.stopPropagation());
    box.append(slot);
    redraw(id);
  }, g?.kind === 'chess' ? 'cs-modal' : 'gm-modal');
}
// Tab „Spiele“ (gegen den Computer, Snake): Vollbild ohne Kopfzeile und Tab-Leiste, Knopf oben rechts
const isFs = () => !!root?.classList.contains('gm-fs');
function setFs(on) {
  if (!root || isFs() === on) return;
  root.classList.toggle('gm-fs', on);
  document.body.classList.toggle('gm-fs-on', on);
  root.querySelectorAll('.gm-fsb').forEach(paintFsb);
}
function paintFsb(b) {
  const on = isFs();
  b.replaceChildren(C.ico(on ? 'shrink' : 'expand'));
  b.title = on ? 'Vollbild beenden' : 'Vollbild';
  b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', String(on));
}
function fsBtn() { const b = btn('icon gm-fsb', null, () => setFs(!isFs())); paintFsb(b); return b; }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && isFs() && document.querySelector('#modal.hidden')) setFs(false);
});

/* ---------- Snake (snake.js, erst beim Öffnen geladen) ---------- */
let snakeP = null;
const snakeMod = () => (snakeP ||= import('./snake.js').catch(e => { snakeP = null; throw e; }));
function leaveSnake() { snakeP?.then(m => m.unmount()).catch(() => {}); }
const snakeBest = () => Number(C.lsGet('snake_best', '0')) || 0;
function drawSnake() {
  T.view = 'snake';
  const sc = root.querySelector('.gm-scroll'); sc.replaceChildren(); sc.scrollTop = 0;
  const wrap = mk('div', 'gm-wrap gm-ai sn-wrap'); sc.append(wrap);
  snakeMod().then(m => {
    if (T.view !== 'snake' || !wrap.isConnected) return;
    m.mount(C, wrap, { btn, fail, fsBtn, back: () => { T.view = 'home'; drawHome(); }, saved: () => { if (T.kind === 'snake') T.sn = null; } });
  }).catch(e => { C.toast('Snake konnte nicht geladen werden: ' + (e.message || e)); T.view = 'home'; drawHome(); });
}

/* ---------- Free for All Shooter (ffa.js, erst beim Öffnen geladen) ---------- */
// Testversion: Den Knopf sehen nur Site-Admins. Das Spiel läuft nur auf dem Gerät, es gibt noch nichts zu schützen.
let ffaP = null;
const ffaMod = () => (ffaP ||= import('./ffa.js').catch(e => { ffaP = null; throw e; }));
// o: {} Menü · { join: Runde } mitspielen · { room: Chat } Runde eröffnen
async function openFfa(o = {}) { try { const m = await ffaMod(); C.closeModal?.(); await m.open(C, o); } catch (e) { C.toast('Der Shooter konnte nicht geladen werden: ' + (e.message || e)); } }
function ffaSec() {
  const s = sec('Free for All Shooter'), b = btn('gold ffa-start', 'Shooter spielen', async () => { b.disabled = true; await openFfa(); b.disabled = false; });
  s.append(mk('p', 'hint', '3D-Shooter im Klötzchen-Look: abspringen, Kisten öffnen, in der Zone bleiben. Wer nach 5 Minuten die meisten Kills hat, gewinnt. Allein gegen den Computer oder mit bis zu 8 Leuten, auch mit Bots dazu.'), b); return s;
}

/* ---------- Hilfen ---------- */
const mk = (...a) => C.mk(...a);
function btn(cls, txt, fn) { const b = mk('button', cls, txt); b.type = 'button'; if (fn) b.onclick = ev => { ev.stopPropagation(); fn(ev); }; return b; }
const name = id => !id ? '…' : id === C.me.id ? 'Du' : (C.users.get(id)?.username || '…');
function ensureUsers(g, redraw) {
  const miss = [g.player_x, g.player_o, g.winner].filter(id => id && !C.users.has(id));
  if (miss.length) Promise.all(miss.map(C.userOf)).then(redraw).catch(() => {});
}
// Realtime liefert Arrays manchmal als Postgres-Text "{0,1,2}"
function arr(v) {
  if (Array.isArray(v) || v == null) return v;
  if (typeof v === 'string') return v.replace(/[{}]/g, '').split(',').filter(x => x !== '').map(Number);
  return v;
}
// Text-Arrays (Schach-Zugliste) ebenso
function txt(v) {
  if (Array.isArray(v) || v == null) return v;
  if (typeof v === 'string') return v.replace(/[{}"]/g, '').split(',').filter(x => x !== '');
  return v;
}
function norm(row) { return row ? { ...row, board: arr(row.board) || [], win_line: arr(row.win_line), history: txt(row.history), rps_rounds: txt(row.rps_rounds) } : row; }
const pieceOf = (g, id = C.me.id) => id && id === g.player_x ? 1 : id && id === g.player_o ? 2 : 0;
// Schere, Stein, Papier: dran ist, wer in dieser Runde noch nicht gewählt hat (rps_ready, migration-30.sql)
const isMyTurn = g => g.status === 'active' && (g.kind === 'rps' ? pieceOf(g) > 0 && !(g.rps_ready & pieceOf(g)) : pieceOf(g) === g.turn);
function fail(error) {
  if (C.isBanError(error)) { C.setBanned(true); C.toast('Dein Konto ist gesperrt'); return; }
  C.toast(error?.message || String(error));
}

/* ---------- Spielfeld ---------- */
// opts: { line, last, play(move) | null, drop }
function svgPiece(pc) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'gm-mark p' + pc);
  s.innerHTML = pc === 1 ? '<line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/>' : '<circle cx="12" cy="12" r="7.5"/>';
  return s;
}
export function boardEl(spec, board, opts = {}) {
  const el = mk('div', 'gm-board gm-' + spec.kind);
  el.style.setProperty('--cols', spec.cols); el.style.setProperty('--rows', spec.rows);
  el.setAttribute('role', 'grid'); el.setAttribute('aria-label', spec.title);
  const win = new Set(opts.line || []);
  for (let i = 0; i < board.length; i++) {
    const r = Math.floor(i / spec.cols), c = i % spec.cols, v = board[i];
    const move = spec.gravity ? c : i;
    const can = !!opts.play && landing(spec, board, move) >= 0;
    const cell = mk('button', 'gm-c' + (win.has(i) ? ' win' : '') + (opts.last === i ? ' last' : ''));
    cell.type = 'button'; cell.dataset.i = i;
    if (spec.gravity) cell.dataset.col = c;
    cell.setAttribute('aria-label', `${spec.gravity ? 'Spalte ' + (c + 1) : 'Feld ' + (i + 1)}, Reihe ${r + 1}: ${v === 1 ? (spec.gravity ? 'Rot' : 'X') : v === 2 ? (spec.gravity ? 'Gelb' : 'O') : 'leer'}`);
    if (v) {
      if (spec.gravity) { const d = mk('span', 'gm-disc p' + v); if (opts.drop && opts.last === i) { d.classList.add('drop'); d.style.setProperty('--fall', r + 1); } cell.append(d); }
      else cell.append(svgPiece(v));
    }
    if (can) cell.onclick = ev => { ev.stopPropagation(); opts.play(move); };
    else { cell.disabled = true; cell.onclick = ev => ev.stopPropagation(); }
    el.append(cell);
  }
  if (opts.play) el.classList.add('live');
  // Vier gewinnt: ganze Spalte hervorheben, über der der Finger/Mauszeiger ist
  if (spec.gravity && opts.play) {
    const hl = c => el.querySelectorAll('.gm-c').forEach(x => x.classList.toggle('hov', x.dataset.col === c));
    el.addEventListener('pointerover', e => { const c = e.target.closest('.gm-c'); hl(c && !c.disabled ? c.dataset.col : null); });
    el.addEventListener('pointerleave', () => hl(null));
  }
  return el;
}

/* ---------- Spiel-Karten im Chat ---------- */
// app.js ruft fillCard(slot, m) für jede Nachricht mit game_id auf
export function fillCard(slot, m) {
  if (m.imp_id) return IM.fillCard(slot, m);
  if (m.ffa_id) return FR.fillCard(slot, m);
  slot.classList.add('gm-card'); slot.dataset.game = m.game_id;
  const g = G.get(m.game_id);
  if (g) paint(slot, g);
  else { slot.replaceChildren(mk('div', 'gm-load', m.body || 'Spiel wird geladen…')); queueFetch(m.game_id); }
  slot.addEventListener('click', ev => ev.stopPropagation());
}
function queueFetch(id) {
  fetchQ.add(id);
  clearTimeout(fetchT);
  fetchT = setTimeout(async () => {
    const ids = [...fetchQ]; fetchQ = new Set();
    const { data, error } = await C.sb.from('games').select('*').in('id', ids);
    if (error) { ids.forEach(id => document.querySelectorAll(`[data-game="${id}"]`).forEach(s => s.replaceChildren(mk('div', 'gm-load', 'Spiel konnte nicht geladen werden.')))); return; }
    (data || []).forEach(r => G.set(r.id, norm(r)));
    ids.forEach(redraw);
  }, 30);
}
// Karte zeichnen. Im Chat über keepView aus app.js: Wird die Karte höher oder niedriger (Brett lädt, Remis-Angebot,
// Ergebnis), bleibt man unten bzw. die sichtbare Nachricht bleibt an ihrem Platz (Safari kennt kein overflow-anchor).
function paint(slot, g) {
  if (C.keepView && slot.closest('#msgs') && document.body.dataset.tab === 'chats') C.keepView(() => drawCard(slot, g));
  else drawCard(slot, g);
}
function redraw(id) {
  const g = G.get(id); if (!g) return;
  document.querySelectorAll(`.gm-card[data-game="${id}"]`).forEach(s => paint(s, g));
  if (T.view === 'home' && document.body.dataset.tab === 'games') drawMine();
}
function statusText(g) {
  const me = C.me.id, mine = pieceOf(g) > 0;
  if (g.status === 'waiting') return CS.waitText(g);
  if (g.status === 'cancelled') return CS.cancelText(g);
  if (g.status === 'draw') return 'Unentschieden';
  if (g.status === 'won') {
    const loser = g.winner === g.player_x ? g.player_o : g.player_x;
    if (g.resigned) return loser === me ? 'Du hast aufgegeben' : `${name(loser)} hat aufgegeben`;
    return g.winner === me ? 'Du hast gewonnen! 🎉' : mine ? `${name(g.winner)} hat gewonnen` : `${name(g.winner)} gewinnt`;
  }
  if (g.kind === 'rps') return RPS.statusText(g) || 'Beide wählen geheim…';
  if (isMyTurn(g)) return 'Du bist dran';
  return `${name(g.turn === 1 ? g.player_x : g.player_o)} ist dran`;
}
function playerPill(spec, g, pc) {
  const id = pc === 1 ? g.player_x : g.player_o;
  const p = mk('span', 'gm-pp' + (g.status === 'active' && g.turn === pc ? ' on' : '') + (g.status === 'won' && g.winner && g.winner === id ? ' won' : ''));
  p.append(spec.gravity ? mk('span', 'gm-disc sm p' + pc) : svgPiece(pc), mk('span', 'gm-pn', id ? name(id) : 'offen'));
  return p;
}
function drawCard(slot, g) {
  if (g.kind === 'chess') { ensureUsers(g, () => paint(slot, G.get(g.id) || g)); return CS.drawChessCard(slot, g, slot.classList.contains('big')); }
  if (g.kind === 'rps') { ensureUsers(g, () => paint(slot, G.get(g.id) || g)); return RPS.drawCard(slot, g); }
  const spec = SPECS[g.kind]; if (!spec) { slot.replaceChildren(mk('div', 'gm-load', 'Unbekanntes Spiel')); return; }
  ensureUsers(g, () => paint(slot, G.get(g.id) || g));
  const big = slot.classList.contains('big');
  const mine = pieceOf(g) > 0, my = isMyTurn(g) && !busy.has(g.id) && !C.isBanned();
  const head = mk('div', 'gm-head');
  head.append(mk('span', 'gm-t', spec.title), mk('span', 'gm-st' + (isMyTurn(g) ? ' turn' : g.status === 'won' && g.winner === C.me.id ? ' good' : ''), statusText(g)));
  if (big) head.querySelector('.gm-st').setAttribute('aria-live', 'polite');
  const pl = mk('div', 'gm-pl' + (big ? ' big' : ''));
  pl.append(playerPill(spec, g, 1), mk('span', 'gm-vs', 'gegen'), playerPill(spec, g, 2));
  const prev = slot._last;   // für die Fall-Animation nur beim neuen Stein
  slot._last = g.last_move;
  const bd = boardEl(spec, g.board, { line: g.win_line, last: g.last_move, drop: prev !== undefined && prev !== g.last_move, play: my ? mv => move(g.id, mv) : null });
  if (big) bd.classList.add('big');
  const acts = mk('div', 'gm-acts');
  const me = C.me.id;
  if (!big && g.status !== 'waiting' && g.status !== 'cancelled') acts.append(fullBtn(() => openBig(g.id)));
  if (g.status === 'waiting' && g.player_x !== me && !g.player_o && !C.isBanned()) acts.append(btn('gold sm', 'Mitspielen', () => join(g.id)));
  if (g.status === 'waiting' && g.player_o === me && !C.isBanned()) acts.append(btn('gold sm', 'Annehmen', () => join(g.id)), btn('ghost', 'Ablehnen', () => resign(g.id)));
  if (g.status === 'waiting' && g.player_x === me) acts.append(btn('ghost', 'Zurückziehen', () => resign(g.id)));
  if (g.status === 'active' && mine) {
    const t = CS.started(g) ? 'Aufgeben' : 'Abbrechen', q = CS.started(g) ? 'Wirklich aufgeben?' : 'Wirklich abbrechen?';
    const b = btn('ghost danger', t, () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = q; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = t; } }, 3500); return; }
      resign(g.id);
    });
    acts.append(b);
  }
  if ((g.status === 'won' || g.status === 'draw') && mine && !C.isBanned()) {
    const rm = [...G.values()].find(x => x.rematch_of === g.id);
    acts.append(btn(rm ? 'ghost' : 'gold sm', rm ? 'Zur Revanche' : 'Revanche', () => { if (big) C.closeModal(); rm ? C.jumpToGame(rm.id) : rematch(g.id); }));
  }
  slot.replaceChildren(head, pl, bd);
  if (acts.childNodes.length) slot.append(acts);
}

async function move(id, mv) {
  const g = G.get(id); if (!g || busy.has(id)) return;
  const spec = SPECS[g.kind], pc = pieceOf(g), idx = landing(spec, g.board, mv);
  if (idx < 0 || !isMyTurn(g)) return;
  // sofort zeigen, Server bestätigt (oder lehnt ab)
  const opt = { ...g, board: g.board.slice(), last_move: idx, moves: g.moves + 1 };
  opt.board[idx] = pc;
  const res = result(spec, opt.board, idx, pc);
  if (res.status === 'active') opt.turn = 3 - pc; else { opt.status = res.status; opt.win_line = res.line; opt.winner = res.status === 'won' ? C.me.id : null; }
  G.set(id, opt); busy.add(id); redraw(id);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
  const { data, error } = await C.sb.rpc('game_move', { p_game: id, p_cell: mv });
  busy.delete(id);
  if (error) { late.delete(id); G.set(id, g); fail(error); reloadGame(id); }
  else { apply(data, true); flushLate(id); }
  redraw(id);
}
// Schachzug: sofort zeigen, Server prüft (chess_move) und bestätigt oder lehnt ab
async function chessMove(id, from, to, promo) {
  const g = G.get(id); if (!g || busy.has(id) || !isMyTurn(g)) return;
  const pos = fromRow(g), m = findMove(pos, from, to, promo || undefined);
  if (m < 0) return;
  const q = clonePos(pos); make(q, m);
  const history = [...(g.history || []), uci(m)];
  const r = replay(history), o = outcome(r.pos, r.keys);
  const opt = { ...g, board: q.b, turn: q.turn, castling: castleText(q.castling), ep: q.ep >= 0 ? q.ep : null, halfmove: q.half,
    history, last_from: from, last_move: to, moves: g.moves + 1, draw_offer: null, ...CS.clockAfterMove(g) };
  if (o.status !== 'active') { opt.status = o.status; opt.reason = o.reason; opt.winner = o.status === 'won' ? C.me.id : null; }
  G.set(id, opt); busy.add(id); redraw(id);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
  const { data, error } = await C.sb.rpc('chess_move', { p_game: id, p_from: from, p_to: to, p_promo: promo || null });
  busy.delete(id);
  if (error) { late.delete(id); G.set(id, g); fail(error); reloadGame(id); }
  else { apply(data, true); flushLate(id); }
  redraw(id);
}
async function chessDraw(id, action) {
  const { data, error } = await C.sb.rpc('chess_draw', { p_game: id, p_action: action });
  if (error) { fail(error); return reloadGame(id); }
  apply(data, true); redraw(id);
  if (action === 'offer') C.toast('Remis angeboten');
}
// Schere, Stein, Papier: geheim wählen (rps_pick). Die eigene Wahl bleibt nur auf diesem Gerät sichtbar, bis aufgedeckt wird.
const PICKS = new Map();          // Spiel-id → { n: Runde (Anzahl aufgedeckter Runden), k: Wahl }
const pickAsked = new Set();
function myPick(g) {
  if (!g) return null;
  const n = (g.rps_rounds || []).length, p = PICKS.get(g.id);
  if (p && p.n === n) return p.k;
  // nach Neuladen: eigene Wahl beim Server nachfragen (nur die eigene, die des Gegners gibt er nie heraus)
  const pc = pieceOf(g);
  if (pc && g.status === 'active' && (g.rps_ready & pc) && !pickAsked.has(g.id + ':' + n)) {
    pickAsked.add(g.id + ':' + n);
    C.sb.rpc('rps_my_pick', { p_game: g.id }).then(({ data }) => { if (data) { PICKS.set(g.id, { n, k: data }); redraw(g.id); } }).catch(() => {});
  }
  return null;
}
async function rpsPick(id, k) {
  const g = G.get(id); if (!g || busy.has(id) || !isMyTurn(g)) return;
  const n = (g.rps_rounds || []).length;
  PICKS.set(id, { n, k });
  G.set(id, { ...g, rps_ready: (g.rps_ready | pieceOf(g)) }); busy.add(id); redraw(id);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
  const { data, error } = await C.sb.rpc('rps_pick', { p_game: id, p_pick: k });
  busy.delete(id);
  if (error) { late.delete(id); PICKS.delete(id); G.set(id, g); fail(error); reloadGame(id); }
  else { apply(data, true); flushLate(id); }
  redraw(id);
}
async function reloadGame(id) {
  const { data } = await C.sb.from('games').select('*').eq('id', id).maybeSingle();
  if (data) { G.set(id, norm(data)); redraw(id); }
}
async function join(id) {
  const { data, error } = await C.sb.rpc('game_join', { p_game: id });
  if (error) { fail(error); return reloadGame(id); }
  apply(data, true); redraw(id);
}
async function resign(id) {
  const { data, error } = await C.sb.rpc('game_resign', { p_game: id });
  if (error) { fail(error); return reloadGame(id); }
  apply(data, true); redraw(id);
}
// Zeit abgelaufen melden: die Datenbank prüft mit ihrer eigenen Uhr (chess_flag, migration-15.sql)
const flagging = new Set();
async function flag(id, quiet) {
  if (flagging.has(id)) return;
  flagging.add(id);
  const { data, error } = await C.sb.rpc('chess_flag', { p_game: id });
  flagging.delete(id);
  if (error) {
    if (/noch nicht abgelaufen/i.test(error.message || '')) { if (!quiet) C.toast('Die Zeit läuft noch'); return reloadGame(id); }
    if (quiet) return;
    return fail(error);
  }
  apply(data, true); redraw(id);
}
// Elo-Zahl einer Person (lädt gesammelt nach und zeichnet dann neu). undefined = unbekannt
function rating(id) {
  if (!id || rtOff) return undefined;
  if (RT.has(id)) return RT.get(id);
  rtQ.add(id); clearTimeout(rtT);
  rtT = setTimeout(async () => {
    const ids = [...rtQ]; rtQ = new Set();
    const { data, error } = await C.sb.from('chess_ratings').select('user_id,rating').in('user_id', ids);
    if (error) { rtOff = true; return; }       // migration-15.sql fehlt: dann ohne Elo
    ids.forEach(u => RT.set(u, null));
    (data || []).forEach(r => RT.set(r.user_id, r.rating));
    [...G.values()].filter(g => g.kind === 'chess' && (ids.includes(g.player_x) || ids.includes(g.player_o))).forEach(g => redraw(g.id));
  }, 40);
  return undefined;
}
async function rematch(id) {
  const { data, error } = await C.sb.rpc('game_rematch', { p_game: id });
  if (error) return fail(error);
  await afterCreate(data);
  redraw(id);
}
// Neues Spiel: Zeile und Karte holen (die Karte kommt auch per Echtzeit, das hier ist schneller und sicherer)
async function afterCreate(gid) {
  const [{ data: g }, { data: m }] = await Promise.all([
    C.sb.from('games').select('*').eq('id', gid).maybeSingle(),
    C.sb.from('messages').select('*, reactions(emoji,user_id)').eq('game_id', gid).maybeSingle(),
  ]);
  if (g) G.set(gid, norm(g));
  if (m) { C.addIncoming(m, true); C.jumpToGame(gid); }
}
// Echtzeit-Zeilen, die ankamen, während der eigene Zug noch unterwegs war
const late = new Map();
function flushLate(id) {
  const row = late.get(id); late.delete(id);
  if (row && apply(row, false)) eloFromRow(G.get(id));
}
// Neue Zeile übernehmen, wenn sie nicht älter ist als die bekannte
function apply(row, own) {
  row = norm(row); if (!row?.id) return;
  CS.noteServerTime(row.updated_at);
  const cur = G.get(row.id);
  // eigener Zug unterwegs: Antwort des Servers abwarten, die Zeile aber merken (kann schon der Antwortzug des Gegners sein)
  if (cur && !own && busy.has(row.id)) { late.set(row.id, row); return null; }
  if (cur && cur.updated_at && row.updated_at && new Date(row.updated_at) < new Date(cur.updated_at)) return null;
  G.set(row.id, row);
  if (own) eloFromRow(row);
  return { prev: cur, row };
}
// Partie mit Elo-Wertung: neue Zahlen merken
function eloFromRow(g) {
  if (g?.kind !== 'chess' || g.elo_dx == null) return;
  if (g.player_x) RT.set(g.player_x, g.elo_x + g.elo_dx);
  if (g.player_o) RT.set(g.player_o, g.elo_o + g.elo_do);
}
// Nach einer Verbindungspause (Hintergrund, Standby): laufende Spiele neu holen, damit verpasste Züge erscheinen
export function refresh() {
  const ids = new Set([...G.values()].filter(g => g.status === 'active').map(g => g.id));
  document.querySelectorAll('.gm-card[data-game]').forEach(s => { const g = G.get(s.dataset.game); if (!g || g.status === 'active') ids.add(s.dataset.game); });
  ids.forEach(queueFetch);
  IM.refresh();
}
// Echtzeit (aus app.js: postgres_changes auf games)
export function onGameChange(p) {
  let row = norm(p.new); if (!row?.id) return;
  const res = apply(row, false);
  if (!res) return;
  const cur = res.prev; row = res.row;
  eloFromRow(row);
  redraw(row.id);
  // Hinweis, wenn man woanders ist und jetzt dran ist
  if (cur && isMyTurn(row) && !isMyTurn(cur) && (C.activeRoom() !== row.room_id || document.body.dataset.tab !== 'chats')) {
    const opp = pieceOf(row) === 1 ? row.player_o : row.player_x;
    C.toast(`Du bist dran: ${KINDS[row.kind]?.title || 'Spiel'} gegen ${name(opp)}`);
  }
  // Einladung angenommen oder abgelehnt (migration-41)
  if (cur && cur.status === 'waiting' && row.player_x === C.me.id && row.player_o) {
    if (row.status === 'active') C.toast(`${name(row.player_o)} hat angenommen: ${KINDS[row.kind]?.title || 'Spiel'} läuft`);
    else if (row.status === 'cancelled' && row.reason === 'declined') C.toast(`${name(row.player_o)} hat abgelehnt`);
  }
  // Remis-Angebot des Gegners
  if (cur && row.kind === 'chess' && row.status === 'active' && row.draw_offer && row.draw_offer !== cur.draw_offer && pieceOf(row) && row.draw_offer !== pieceOf(row)
      && (C.activeRoom() !== row.room_id || document.body.dataset.tab !== 'chats')) {
    C.toast(`${name(row.draw_offer === 1 ? row.player_x : row.player_o)} bietet dir im Schach Remis an`);
  }
}

/* ---------- Spiel im Chat starten ---------- */
export function openStart(roomId) {
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  const r = C.rooms().get(roomId); if (!r) return;
  C.openModal(function fill(box) {
    box.replaceChildren(mk('h3', null, 'Spiel starten'));
    box.append(mk('p', 'hint', r.kind === 'dm' ? 'Ihr spielt sofort gegeneinander. Wer startet, beginnt.' : 'Die erste Person, die auf „Mitspielen“ tippt, spielt gegen dich.'));
    const list = mk('div', 'gm-pick');
    const go = async (kind, tc) => {
      box.querySelectorAll('button').forEach(x => x.disabled = true);
      const { data, error } = await createGame(roomId, kind, tc);
      if (error) { box.querySelectorAll('button').forEach(x => x.disabled = false); return fail(error); }
      C.closeModal(); await afterCreate(data);
    };
    for (const spec of Object.values(KINDS)) {
      // Schach: erst Bedenkzeit wählen
      const b = btn('gm-tile', null, () => spec.chess ? chessStep() : spec.rps ? rpsStep() : go(spec.kind));
      b.append(tileArt(spec), mk('b', null, spec.title));
      list.append(b);
    }
    // Imposter: nur in Gruppen (3 bis 10 Leute)
    const im = btn('gm-tile', null, () => IM.openSettings(roomId, () => fill(box)));
    im.append(impArt(), mk('b', null, 'Imposter'), mk('small', null, r.kind === 'dm' ? 'nur in Gruppen' : '3 bis 10 Leute'));
    im.disabled = r.kind === 'dm';
    list.append(im);
    const sh = btn('gm-tile', null, () => openFfa({ room: roomId }));
    const art = mk('div', 'im-art', '🎯'); art.setAttribute('aria-hidden', 'true'); sh.append(art, mk('b', null, 'Shooter'), mk('small', null, '2 bis 8 Leute, 3D')); list.append(sh);
    box.append(list);
    const rpsStep = () => {
      box.replaceChildren(mk('h3', null, 'Schere, Stein, Papier'), mk('p', 'hint', 'Ihr wählt beide geheim. Aufgedeckt wird erst, wenn beide gewählt haben. Bei Gleichstand gibt es eine neue Runde.'));
      const pick = RPS.bestPicker();
      const acts = mk('div', 'gm-acts cs-tcacts');
      acts.append(btn('ghost', 'Zurück', () => fill(box)), btn('gold sm', 'Spiel starten', () => go('rps', { best: pick.value() })));
      box.append(pick.el, acts);
    };
    const chessStep = () => {
      box.replaceChildren(mk('h3', null, 'Schach starten'), mk('p', 'hint', 'Wie viel Bedenkzeit hat jede Person für alle ihre Züge zusammen?'));
      const pick = tcPicker();
      const acts = mk('div', 'gm-acts cs-tcacts');
      acts.append(btn('ghost', 'Zurück', () => fill(box)), btn('gold sm', 'Schach starten', () => go('chess', pick.value())));
      box.append(pick.el, acts);
    };
  });
}
// Bedenkzeit für Schach: [Sekunden, Zuschlag pro Zug, Titel, Art]. null = ohne Zeitlimit
const TCS = [[null, 0, 'Ohne Limit', 'Zeit egal'], [180, 0, '3 Min', 'Blitz'], [180, 2, '3 + 2', 'Blitz · +2 s pro Zug'], [300, 0, '5 Min', 'Blitz'], [600, 0, '10 Min', 'Schnellschach']];
const tcKey = t => t[0] ? t[0] + '+' + t[1] : 'none';
function tcPicker() {
  let cur = C.lsGet('chess_tc', 'none');
  if (!TCS.some(t => tcKey(t) === cur)) cur = 'none';
  const el = mk('div', 'cs-tcs'); el.setAttribute('role', 'radiogroup'); el.setAttribute('aria-label', 'Bedenkzeit');
  TCS.forEach(t => {
    const b = btn('cs-tcb' + (tcKey(t) === cur ? ' on' : ''), null, () => {
      cur = tcKey(t); C.lsSet('chess_tc', cur);
      el.querySelectorAll('.cs-tcb').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
    });
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(tcKey(t) === cur));
    b.append(mk('b', null, t[0] ? t[2] : '∞'), mk('small', null, t[0] ? t[3] : t[2]));
    el.append(b);
  });
  return { el, value: () => { const t = TCS.find(x => tcKey(x) === cur); return t && t[0] ? { base: t[0], inc: t[1] } : null; } };
}
// Spiel anlegen; Schach mit Zeitlimit über chess_create (migration-15.sql)
async function createGame(room, kind, tc) {
  if (kind === 'rps') {
    const r = await C.sb.rpc('rps_create', { p_room: room, p_best: tc?.best || 3 });
    if (r.error && /rps_create|schema cache|function/i.test(r.error.message || '')) return { error: { message: 'Schere, Stein, Papier ist noch nicht eingerichtet (migration-30.sql fehlt).' } };
    return r;
  }
  if (kind !== 'chess' || !tc) return C.sb.rpc('game_create', { p_room: room, p_kind: kind });
  const r = await C.sb.rpc('chess_create', { p_room: room, p_base: tc.base, p_inc: tc.inc });
  if (r.error && /chess_create|schema cache|function/i.test(r.error.message || '')) return { error: { message: 'Schach mit Zeitlimit ist noch nicht eingerichtet (migration-15.sql fehlt).' } };
  return r;
}
// Vorschaubild für Imposter
function impArt() { const a = mk('div', 'im-art', '🕵️'); a.setAttribute('aria-hidden', 'true'); return a; }
// kleines Vorschaubild eines Spiels
function tileArt(spec) {
  if (spec.chess) return CS.miniBoard();
  if (spec.rps) return RPS.tileArt();
  const b = emptyBoard(spec);
  if (spec.gravity) [38, 37, 31, 39, 30, 24].forEach((i, k) => b[i] = k % 2 ? 2 : 1); else { b[0] = 1; b[4] = 2; b[8] = 1; b[2] = 2; }
  const el = boardEl(spec, b, {}); el.classList.add('mini'); el.setAttribute('aria-hidden', 'true');
  return el;
}

/* ---------- Tab „Spiele“ ---------- */
let root = null;
export function show() {
  root = document.getElementById('games');
  if (!root) return;
  if (!root.dataset.ready) {
    root.dataset.ready = '1';
    const head = mk('div', 'side-head'); head.append(mk('h1', 'side-title', 'Spiele'));
    root.append(head, mk('div', 'gm-scroll'));
  }
  // Snake läuft noch (pausiert): stehen lassen, sonst wäre die Runde weg
  if (T.view === 'snake' && root.querySelector('.sn-wrap .sn-board')) return;
  if (T.view === 'ai') drawAi(); else if (T.view === 'bots') drawBots(); else if (T.view === 'snake') drawSnake(); else drawHome();
}

function sec(title, extra) {
  const s = mk('section', 'gm-sec'); const h = mk('div', 'gm-sech'); h.append(mk('h2', null, title)); if (extra) h.append(extra); s.append(h); return s;
}
function drawHome() {
  T.view = 'home';
  setFs(false);
  leaveSnake();
  const sc = root.querySelector('.gm-scroll'); sc.replaceChildren();
  const wrap = mk('div', 'gm-wrap'); sc.append(wrap);

  // Gegen den Computer
  const ai = sec('Gegen den Computer');
  const lv = mk('div', 'gm-seg'); lv.setAttribute('role', 'radiogroup'); lv.setAttribute('aria-label', 'Schwierigkeit');
  LEVELS.forEach(([k, t]) => {
    const b = btn('chip' + (T.level === k ? ' on' : ''), t, () => { T.level = k; C.lsSet('games_level', k); lv.querySelectorAll('.chip').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }); drawTiles(); });
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(T.level === k)); lv.append(b);
  });
  const tiles = mk('div', 'gm-tiles');
  const drawTiles = () => {
    tiles.replaceChildren();
    for (const spec of Object.values(KINDS)) {
      // Schach: eigene Gegner mit Namen und Stärke (chess-ui.js BOTS), erst auswählen
      if (spec.chess) {
        const b = btn('gm-tile', null, () => drawBots());
        b.append(tileArt(spec), mk('b', null, spec.title), mk('small', null, '8 Gegner von ca. 400 bis 2000'));
        tiles.append(b); continue;
      }
      const st = aiStats(spec.kind, T.level);
      const b = btn('gm-tile', null, () => startAi(spec.kind, T.level));
      b.append(tileArt(spec), mk('b', null, spec.title), mk('small', null, st.w + st.l + st.d ? `${st.w} S · ${st.l} N · ${st.d} U` : 'Noch nicht gespielt'));
      tiles.append(b);
    }
  };
  drawTiles();
  const cur = loadAi();
  if (cur && cur.status === 'active') {
    const res = btn('ghost gm-resume', `Weiterspielen: ${KINDS[cur.kind].title} (${cur.kind === 'chess' ? CS.botLabel(cur.level) : levelName(cur.level)})`, () => { T.view = 'ai'; drawAi(); });
    ai.append(res);
  }
  ai.append(lv, tiles, mk('p', 'hint', 'Ergebnisse gegen den Computer werden nur auf diesem Gerät gezählt.'));
  wrap.append(ai);

  // Snake (allein, Bestwert zählt in der Rangliste)
  const sn = sec('Snake');
  const sb = btn('gold sn-start', 'Snake spielen', () => drawSnake());
  sb.prepend(mk('span', 'sn-art', '🐍'));
  const best = snakeBest();
  sn.append(mk('p', 'hint', 'Steuere die Schlange zu den Äpfeln, ohne gegen die Wand oder dich selbst zu stoßen. Wischen, Pfeil-Knöpfe oder Pfeiltasten. '
    + (best ? `Dein Bestwert: ${best} ${best === 1 ? 'Punkt' : 'Punkte'}.` : 'Dein bester Lauf zählt in der Rangliste.')), sb);
  wrap.append(sn);
  wrap.insertBefore(ffaSec(), sn);

  // Mit Freunden
  const fr = sec('Mit Freunden');
  const ch = btn('gold', 'Jemanden herausfordern', challenge);
  ch.prepend(C.ico('users'));
  fr.append(ch, mk('p', 'hint', 'Oder im Chat links neben dem Eingabefeld auf ＋ und dann „Spiel“ tippen. In Gruppen spielt mit, wer zuerst auf „Mitspielen“ tippt.'));
  const mineBox = mk('div', 'gm-mine'); fr.append(mineBox);
  wrap.append(fr);

  // Imposter (Gruppen, alles getippt)
  const ip = sec('Imposter');
  const ib = btn('gold im-start', 'Imposter starten', () => IM.openPick());
  ib.prepend(impArt());
  ip.append(mk('p', 'hint', 'Wortspiel für 3 bis 10 Leute in einer Gruppe, ganz ohne Ton: Alle bekommen geheim dasselbe Wort, nur der Imposter kennt bloß die Kategorie. '
    + 'Reihum tippt jede Person einen kurzen Hinweis, dann stimmt ihr ab, wer der Imposter ist. Wird er erwischt, darf er das Wort raten.'), ib);
  wrap.append(ip);

  // Bestenliste
  const lb = sec('Bestenliste');
  const filt = mk('div', 'gm-filt');
  const sel = mk('select', 'gm-sel'); sel.setAttribute('aria-label', 'Bereich');
  sel.append(new Option('Alle Chats', 'all'));
  [...C.rooms().values()].sort((a, b) => C.roomTitle(a).localeCompare(C.roomTitle(b), 'de')).forEach(r => sel.append(new Option(C.roomTitle(r), r.id)));
  if (T.scope !== 'all' && !C.rooms().has(T.scope)) T.scope = 'all';
  sel.value = T.scope;
  sel.onchange = () => { T.scope = sel.value; loadLb(); };
  const kinds = mk('div', 'gm-seg');
  [['all', 'Alle'], ...Object.values(KINDS).map(s => [s.kind, s.title]), ['imposter', 'Imposter'], ['snake', 'Snake']].forEach(([k, t]) => {
    const b = btn('chip' + (T.kind === k ? ' on' : ''), t, () => { T.kind = k; C.lsSet('games_lb_kind', k); kinds.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); drawLb(); });
    kinds.append(b);
  });
  filt.append(sel, kinds);
  lb.append(filt, mk('div', 'gm-lb'));
  wrap.append(lb);

  loadMine(); loadLb();
}
const levelName = k => (LEVELS.find(l => l[0] === k) || [, k])[1];

// Laufende Spiele, an denen ich beteiligt bin
async function loadMine() {
  const me = C.me.id;
  const { data, error } = await C.sb.from('games').select('*').or(`player_x.eq.${me},player_o.eq.${me}`).in('status', ['waiting', 'active']).order('updated_at', { ascending: false }).limit(30);
  T.mine = error ? [] : (data || []).map(norm);
  T.mine.forEach(g => { const cur = G.get(g.id); if (!cur || new Date(g.updated_at) >= new Date(cur.updated_at)) G.set(g.id, g); });
  // Partien mit abgelaufener Zeit gleich beenden lassen (die Datenbank prüft)
  T.mine.filter(g => g.kind === 'chess' && g.status === 'active' && CS.clockMs(g, g.turn) === 0).forEach(g => flag(g.id, true));
  drawMine();
  IM.loadMine().then(drawMine).catch(() => {});
}
function drawMine() {
  const box = root?.querySelector('.gm-mine'); if (!box || !T.mine) return;
  const ids = new Set(T.mine.map(g => g.id));
  // neue Spiele (z. B. per Echtzeit) mit aufnehmen, fertige herausnehmen
  for (const g of G.values()) if (!ids.has(g.id) && pieceOf(g) && (g.status === 'active' || g.status === 'waiting')) { T.mine.unshift(g); ids.add(g.id); }
  const list = T.mine.map(g => G.get(g.id) || g).filter(g => g.status === 'active' || g.status === 'waiting');
  list.sort((a, b) => (isMyTurn(b) - isMyTurn(a)) || (new Date(b.updated_at) - new Date(a.updated_at)));
  box.replaceChildren();
  const imp = IM.mineRows(g => C.jumpToGame(g.id, g.room_id));
  if (!list.length && !imp.length) return;
  box.append(mk('div', 'sect', 'Laufende Spiele'), ...imp);
  list.forEach(g => {
    const spec = KINDS[g.kind], opp = pieceOf(g) === 1 ? g.player_o : g.player_x, r = C.rooms().get(g.room_id);
    ensureUsers(g, drawMine);
    const row = btn('gm-row', null, () => C.jumpToGame(g.id, g.room_id));
    const u = opp ? C.users.get(opp) : null;
    row.append(u ? C.avatar(u, 'sm') : mk('div', 'avatar sm gm-q', '?'));
    const t = mk('div', 'grow');
    const where = r && r.kind === 'group' ? ' · ' + C.roomTitle(r) : '';
    t.append(mk('b', null, (spec?.title || 'Spiel') + (g.kind === 'chess' && g.tc_base ? ' · ' + CS.tcLabel(g) : '')), mk('small', null, (g.status === 'waiting' ? (g.player_o === C.me.id ? 'fordert dich heraus' : g.player_o ? 'wartet auf ' + name(g.player_o) : 'wartet auf Mitspieler') : 'gegen ' + name(opp)) + where));
    row.append(t);
    if (isMyTurn(g)) row.append(mk('span', 'gm-badge', 'Du bist dran'));
    else if (g.status === 'waiting' && g.player_o === C.me.id) row.append(mk('span', 'gm-badge', 'Einladung'));
    row.append(C.ico('chev'));
    box.append(row);
  });
}

// Bestenliste
async function loadLb() {
  const key = T.scope;
  T.lbKey = key; T.lb = null; T.elo = null; T.sn = null; drawLb();
  const room = key === 'all' ? null : key;
  const [{ data, error }, er, imp, sn] = await Promise.all([
    C.sb.rpc('game_leaderboard', { p_room: room }),
    C.sb.rpc('chess_leaderboard', { p_room: room }),
    IM.leaderboard(room),
    C.sb.rpc('snake_leaderboard', { p_room: room }),
  ]);
  if (T.lbKey !== key) return;
  T.sn = sn.error ? { err: sn.error.message } : (sn.data || []);
  T.lb = error ? { err: error.message } : [...(data || []), ...imp];
  T.elo = er.error ? { err: er.error.message } : (er.data || []);
  if (Array.isArray(T.elo)) T.elo.forEach(r => RT.set(r.user_id, r.rating));
  const miss = [...new Set([...(Array.isArray(T.lb) ? T.lb : []), ...(Array.isArray(T.elo) ? T.elo : []), ...(Array.isArray(T.sn) ? T.sn : [])].map(x => x.user_id))].filter(id => id && !C.users.has(id));
  if (miss.length) await Promise.all(miss.map(C.userOf)).catch(() => {});
  drawLb();
}
function drawLb() {
  const box = root?.querySelector('.gm-lb'); if (!box) return;
  box.replaceChildren();
  if (T.lb == null) { box.append(mk('p', 'hint', 'Lade…')); return; }
  if (T.lb.err) { box.append(mk('p', 'hint', /game_leaderboard|function/i.test(T.lb.err) ? 'Die Bestenliste ist noch nicht eingerichtet (migration-13.sql fehlt).' : 'Bestenliste konnte nicht geladen werden.')); return; }
  if (T.kind === 'chess' && Array.isArray(T.elo)) return drawElo(box);
  if (T.kind === 'snake') return drawSnakeLb(box);
  const sum = new Map();
  T.lb.filter(x => T.kind === 'all' || x.kind === T.kind).forEach(x => {
    const s = sum.get(x.user_id) || { id: x.user_id, played: 0, wins: 0, losses: 0, draws: 0, points: 0 };
    s.played += x.played; s.wins += x.wins; s.losses += x.losses; s.draws += x.draws; s.points += x.points;
    sum.set(x.user_id, s);
  });
  const rows = [...sum.values()].sort((a, b) => b.points - a.points || b.wins - a.wins || a.played - b.played || name(a.id).localeCompare(name(b.id), 'de'));
  const me = sum.get(C.me.id);
  const own = mk('div', 'gm-own');
  [['Siege', me?.wins || 0], ['Niederlagen', me?.losses || 0], ['Unentschieden', me?.draws || 0], ['Punkte', me?.points || 0]].forEach(([l, v]) => {
    const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); own.append(c);
  });
  box.append(own);
  if (!rows.length) { box.append(mk('p', 'hint', 'Noch keine fertigen Spiele. Fordere jemanden heraus!')); return; }
  const tbl = mk('div', 'gm-tbl'); tbl.setAttribute('role', 'table');
  const hd = mk('div', 'gm-tr gm-th'); hd.setAttribute('role', 'row');
  ['#', 'Name', 'S', 'U', 'N', 'Pkt.'].forEach((t, i) => { const c = mk('span', i === 1 ? 'grow' : null, t); c.setAttribute('role', 'columnheader'); if (t === 'S') c.title = 'Siege'; if (t === 'U') c.title = 'Unentschieden'; if (t === 'N') c.title = 'Niederlagen'; hd.append(c); });
  tbl.append(hd);
  let rank = 0, prevKey = null;
  rows.forEach((s, i) => {
    const key = s.points + '/' + s.wins; if (key !== prevKey) rank = i + 1; prevKey = key;
    const tr = mk('div', 'gm-tr' + (s.id === C.me.id ? ' me' : '')); tr.setAttribute('role', 'row');
    const nm = mk('span', 'grow gm-nm'); const u = C.users.get(s.id);
    if (u) nm.append(C.avatar(u, 'sm'));
    nm.append(mk('span', null, u?.username || '…'));
    tr.append(mk('span', 'gm-rk', rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : String(rank)), nm, mk('span', null, String(s.wins)), mk('span', null, String(s.draws)), mk('span', null, String(s.losses)), mk('b', null, String(s.points)));
    tbl.append(tr);
  });
  box.append(tbl, mk('p', 'hint', T.kind === 'imposter' ? 'Sieg 3 Punkte. Gewonnen hat der Imposter, wenn er entkommt oder das Wort errät, sonst alle anderen.'
    : 'Sieg 3 Punkte, Unentschieden 1 Punkt. Aufgeben zählt als Niederlage. Imposter: Sieg 3 Punkte. Spiele gegen den Computer zählen hier nicht.'));
  if (T.kind === 'chess' && T.elo?.err) box.append(mk('p', 'hint', 'Die Elo-Rangliste ist noch nicht eingerichtet (migration-15.sql fehlt).'));
}
// Schach: Rangliste nach Elo
function drawElo(box) {
  const rows = T.elo;
  const me = rows.find(r => r.user_id === C.me.id);
  const own = mk('div', 'gm-own');
  [['Elo', me ? me.rating : 1200], ['Partien', me?.games || 0], ['Siege', me?.wins || 0], ['Bestwert', me ? me.peak : 1200]].forEach(([l, v], i) => {
    const c = mk('div', 'gm-stat' + (i === 0 ? ' cs-elo' : '')); c.append(mk('b', null, String(v)), mk('small', null, l)); own.append(c);
  });
  box.append(own);
  if (!rows.length) { box.append(mk('p', 'hint', 'Noch keine gewerteten Partien. Fordere jemanden zum Schach heraus!')); return; }
  const tbl = mk('div', 'gm-tbl cs-elotbl'); tbl.setAttribute('role', 'table'); tbl.setAttribute('aria-label', 'Elo-Rangliste Schach');
  const hd = mk('div', 'gm-tr gm-th'); hd.setAttribute('role', 'row');
  [['#'], ['Name', 'grow'], ['Sp.', null, 'Partien'], ['S', null, 'Siege'], ['U', null, 'Remis'], ['N', null, 'Niederlagen'], ['Elo', 'cs-ec']].forEach(([t, cls, title]) => {
    const c = mk('span', cls || null, t); c.setAttribute('role', 'columnheader'); if (title) c.title = title; hd.append(c);
  });
  tbl.append(hd);
  let rank = 0, prev = null;
  rows.forEach((r, i) => {
    if (r.rating !== prev) rank = i + 1; prev = r.rating;
    const tr = mk('div', 'gm-tr' + (r.user_id === C.me.id ? ' me' : '')); tr.setAttribute('role', 'row');
    const nm = mk('span', 'grow gm-nm'); const u = C.users.get(r.user_id);
    if (u) nm.append(C.avatar(u, 'sm'));
    nm.append(mk('span', null, u?.username || '…'));
    tr.append(mk('span', 'gm-rk', rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : String(rank)), nm, mk('span', null, String(r.games)),
      mk('span', null, String(r.wins)), mk('span', null, String(r.draws)), mk('span', null, String(r.losses)), mk('b', 'cs-ec', String(r.rating)));
    tbl.append(tr);
  });
  box.append(tbl, mk('p', 'hint', 'Elo-Zahl: Alle starten mit 1200. Wer gegen Stärkere gewinnt, bekommt mehr Punkte, wer gegen Schwächere verliert, verliert mehr. '
    + 'In den ersten 10 Partien ändert sich die Zahl schneller. Zählt in allen Chats, nur Partien gegen echte Personen (Aufgeben und Zeitablauf zählen als Niederlage).'));
}

// Snake: Bestwerte (ein Lauf pro Person zählt)
function drawSnakeLb(box) {
  if (T.sn == null) { box.append(mk('p', 'hint', 'Lade…')); loadSnakeLb(); return; }
  if (T.sn.err) { box.append(mk('p', 'hint', /snake_leaderboard|function|schema cache/i.test(T.sn.err) ? 'Die Snake-Bestenliste ist noch nicht eingerichtet (migration-31.sql fehlt).' : 'Bestenliste konnte nicht geladen werden.')); return; }
  const rows = T.sn, me = rows.find(r => r.user_id === C.me.id);
  const own = mk('div', 'gm-own');
  [['Bestwert', me?.best ?? snakeBest()], ['Runden', me?.games || 0], ['Platz', me ? rows.filter(r => r.best > me.best).length + 1 : '–']].forEach(([l, v]) => {
    const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); own.append(c);
  });
  box.append(own);
  if (!rows.length) { box.append(mk('p', 'hint', 'Noch keine Snake-Runden. Sei die erste Person in der Liste!')); return; }
  const tbl = mk('div', 'gm-tbl sn-tbl'); tbl.setAttribute('role', 'table'); tbl.setAttribute('aria-label', 'Snake-Bestenliste');
  const hd = mk('div', 'gm-tr gm-th'); hd.setAttribute('role', 'row');
  [['#'], ['Name', 'grow'], ['Rd.', null, 'Runden'], ['Best', null, 'Bestwert']].forEach(([t, cls, title]) => {
    const c = mk('span', cls || null, t); c.setAttribute('role', 'columnheader'); if (title) c.title = title; hd.append(c);
  });
  tbl.append(hd);
  let rank = 0, prev = null;
  rows.forEach((r, i) => {
    if (r.best !== prev) rank = i + 1; prev = r.best;
    const tr = mk('div', 'gm-tr' + (r.user_id === C.me.id ? ' me' : '')); tr.setAttribute('role', 'row');
    const nm = mk('span', 'grow gm-nm'); const u = C.users.get(r.user_id);
    if (u) nm.append(C.avatar(u, 'sm'));
    nm.append(mk('span', null, u?.username || '…'));
    tr.append(mk('span', 'gm-rk', rank <= 3 ? ['🥇', '🥈', '🥉'][rank - 1] : String(rank)), nm, mk('span', null, String(r.games)), mk('b', null, String(r.best)));
    tbl.append(tr);
  });
  box.append(tbl, mk('p', 'hint', 'Es zählt der beste Lauf jeder Person: 1 Punkt pro Apfel. In der Rangliste gibt es Snake auch als Tages- und Wochenwertung.'));
}
// nach einer neuen Runde die Snake-Liste frisch holen
async function loadSnakeLb() {
  const key = T.lbKey, room = key === 'all' ? null : key;
  if (T.snLoading) return; T.snLoading = true;
  const { data, error } = await C.sb.rpc('snake_leaderboard', { p_room: room });
  T.snLoading = false;
  if (T.lbKey !== key) return;
  T.sn = error ? { err: error.message } : (data || []);
  const miss = (Array.isArray(T.sn) ? T.sn : []).map(r => r.user_id).filter(id => id && !C.users.has(id));
  if (miss.length) await Promise.all(miss.map(C.userOf)).catch(() => {});
  drawLb();
}

// Herausfordern: Person wählen → Privatchat → Spiel starten
function challenge() {
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  let kind = 'ttt';
  C.openModal(box => {
    box.append(mk('h3', null, 'Herausfordern'));
    const seg = mk('div', 'gm-seg');
    const pick = tcPicker(); pick.el.hidden = true;
    const bp = RPS.bestPicker(); bp.el.hidden = true;
    Object.values(KINDS).forEach(s => {
      const b = btn('chip' + (s.kind === kind ? ' on' : ''), s.title, () => { kind = s.kind; pick.el.hidden = kind !== 'chess'; bp.el.hidden = kind !== 'rps'; seg.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); });
      seg.append(b);
    });
    box.append(seg, pick.el, bp.el, mk('p', 'hint', 'Wähle eine Person. Das Spiel startet in eurem Privatchat.'));
    C.userSearch(box, async u => {
      const { data: room, error } = await C.sb.rpc('start_dm', { p_username: u.username });
      if (error) return fail(error);
      const { data: gid, error: e2 } = await createGame(room, kind, kind === 'chess' ? pick.value() : kind === 'rps' ? { best: bp.value() } : null);
      if (e2) return fail(e2);
      C.closeModal();
      await C.reloadRooms();
      await C.openRoom(room);
      await afterCreate(gid);
    });
  });
}

/* ---------- Gegen den Computer (nur auf diesem Gerät) ---------- */
const AI_KEY = 'games_ai_cur', ST_KEY = 'games_ai_stats';
function loadAi() { try { const x = JSON.parse(C.lsGet(AI_KEY, 'null')); return x && (CS.validAi(x) || RPS.validAi(x) || (SPECS[x.kind] && Array.isArray(x.board))) ? x : null; } catch { return null; } }
function saveAi(x) { C.lsSet(AI_KEY, JSON.stringify(x)); }
function allStats() { try { return JSON.parse(C.lsGet(ST_KEY, '{}')) || {}; } catch { return {}; } }
function aiStats(kind, level) { const s = allStats()[kind + ':' + level]; return { w: s?.w || 0, l: s?.l || 0, d: s?.d || 0 }; }
function addStat(kind, level, k) { const a = allStats(), key = kind + ':' + level; a[key] = { ...aiStats(kind, level), [k]: aiStats(kind, level)[k] + 1 }; C.lsSet(ST_KEY, JSON.stringify(a)); }

// Du spielst immer Rot/X (1), der Computer Gelb/O (2). Wer beginnt, wechselt jede Partie.
function startAi(kind, level, best) {
  const prev = loadAi();
  if (kind === 'chess') { saveAi(CS.newAi(level, prev)); T.view = 'ai'; drawAi(); return; }
  if (kind === 'rps') { const st = RPS.newAi(level, prev); if (best) st.best = best; saveAi(st); T.view = 'ai'; drawAi(); return; }
  const humanFirst = prev && prev.kind === kind ? !prev.humanFirst : true;
  saveAi({ kind, level, board: emptyBoard(SPECS[kind]), turn: humanFirst ? 1 : 2, humanFirst, status: 'active', line: null, last: null });
  T.view = 'ai';
  if (!humanFirst) aiTurn();
  drawAi();
}
let thinking = false;
function aiPlay(mv) {
  const g = loadAi(); if (!g || g.status !== 'active' || g.turn !== 1 || thinking) return;
  const spec = SPECS[g.kind], i = landing(spec, g.board, mv); if (i < 0) return;
  g.board[i] = 1; g.last = i;
  const r = result(spec, g.board, i, 1);
  if (r.status === 'active') g.turn = 2; else finishAi(g, r);
  saveAi(g);
  if (g.status === 'active') aiTurn();
  drawAi(true);
}
function aiTurn() {
  thinking = true;
  setTimeout(() => {
    const g = loadAi(); thinking = false;
    if (!g || g.status !== 'active' || g.turn !== 2) return drawAi();
    const spec = SPECS[g.kind], mv = aiMove(spec, g.board, 2, g.level), i = landing(spec, g.board, mv);
    if (i < 0) return drawAi();
    g.board[i] = 2; g.last = i;
    const r = result(spec, g.board, i, 2);
    if (r.status === 'active') g.turn = 1; else finishAi(g, r);
    saveAi(g);
    if (T.view === 'ai' && document.body.dataset.tab === 'games') drawAi(true);
  }, 350 + Math.random() * 300);
}
function finishAi(g, r) {
  g.status = r.status; g.line = r.line;
  if (r.status === 'draw') addStat(g.kind, g.level, 'd');
  else addStat(g.kind, g.level, g.board[g.last] === 1 ? 'w' : 'l');
}
// Schach: Gegner wählen (vor der Partie)
function drawBots() {
  leaveSnake();
  T.view = 'bots';
  const sc = root.querySelector('.gm-scroll'); sc.replaceChildren();
  const wrap = mk('div', 'gm-wrap gm-ai cs-ai'); sc.append(wrap);
  const cur = loadAi();
  CS.drawBotPick(wrap, {
    fsBtn, stats: aiStats, current: C.lsGet('chess_bot', '') || (cur?.kind === 'chess' ? cur.level : 'b4'),
    back: () => { T.view = 'home'; drawHome(); },
    pick: id => { C.lsSet('chess_bot', id); startAi('chess', id); },
  });
}
function drawAi(drop) {
  leaveSnake();
  const g = loadAi(); if (!g) { T.view = 'home'; return drawHome(); }
  const sc = root.querySelector('.gm-scroll'); sc.replaceChildren();
  if (g.kind === 'chess') {
    const wrap = mk('div', 'gm-wrap gm-ai cs-ai'); sc.append(wrap);
    return CS.drawAi(wrap, g, {
      fsBtn, load: loadAi, save: saveAi, addStat, stats: aiStats,
      back: () => { T.view = 'home'; drawHome(); },
      restart: lv => { C.lsSet('chess_bot', lv); startAi('chess', lv); },
      pick: () => drawBots(),
      redraw: () => { if (T.view === 'ai' && document.body.dataset.tab === 'games' && loadAi()?.kind === 'chess') drawAi(); },
    });
  }
  if (g.kind === 'rps') {
    const wrap = mk('div', 'gm-wrap gm-ai rps-ai'); sc.append(wrap);
    return RPS.drawAi(wrap, g, {
      fsBtn, load: loadAi, save: saveAi, addStat, stats: aiStats, levels: LEVELS, levelName,
      back: () => { T.view = 'home'; drawHome(); },
      restart: (lv, best) => { T.level = lv; C.lsSet('games_level', lv); startAi('rps', lv, best); },
      redraw: () => { if (T.view === 'ai' && document.body.dataset.tab === 'games' && loadAi()?.kind === 'rps') drawAi(); },
    });
  }
  const spec = SPECS[g.kind], wrap = mk('div', 'gm-wrap gm-ai'); sc.append(wrap);
  const top = mk('div', 'gm-aitop');
  const back = btn('icon acc', null, () => { T.view = 'home'; drawHome(); }); back.append(C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, spec.title), mk('small', null, 'Gegen den Computer · ' + levelName(g.level)));
  top.append(back, tt, fsBtn());
  const won = g.status === 'won' && g.board[g.last] === 1;
  const st = mk('div', 'gm-big-st' + (won ? ' good' : g.status === 'active' && g.turn === 1 ? ' turn' : ''),
    g.status === 'draw' ? 'Unentschieden' : g.status === 'won' ? (won ? 'Du hast gewonnen! 🎉' : 'Der Computer hat gewonnen') : g.turn === 1 ? 'Du bist dran' : 'Computer denkt…');
  st.setAttribute('aria-live', 'polite');
  const pl = mk('div', 'gm-pl big');
  const pp = (pc, label) => { const p = mk('span', 'gm-pp' + (g.status === 'active' && g.turn === pc ? ' on' : '')); p.append(spec.gravity ? mk('span', 'gm-disc sm p' + pc) : svgPiece(pc), mk('span', 'gm-pn', label)); return p; };
  pl.append(pp(1, 'Du'), mk('span', 'gm-vs', 'gegen'), pp(2, 'Computer'));
  const bd = boardEl(spec, g.board, { line: g.line, last: g.last, drop, play: g.status === 'active' && g.turn === 1 && !thinking ? aiPlay : null });
  bd.classList.add('big');
  const s = aiStats(g.kind, g.level);
  const score = mk('div', 'gm-own');
  [['Siege', s.w], ['Niederlagen', s.l], ['Unentschieden', s.d]].forEach(([l, v]) => { const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); score.append(c); });
  const acts = mk('div', 'gm-acts');
  acts.append(btn(g.status === 'active' ? 'ghost' : 'gold', g.status === 'active' ? 'Neu starten' : 'Nochmal', () => startAi(g.kind, g.level)));
  const lv = mk('div', 'gm-seg center');
  LEVELS.forEach(([k, t]) => lv.append(btn('chip' + (g.level === k ? ' on' : ''), t, () => { T.level = k; C.lsSet('games_level', k); startAi(g.kind, k); })));
  wrap.append(top, pl, st, bd, acts, score, lv);
}
