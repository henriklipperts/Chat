// Schach: Brett, Spiel-Karte im Chat, großes Brett und Spiel gegen den Computer.
// Wird von games.js geladen und benutzt dessen Hilfen (initChess). Regeln: chess-rules.js, Figuren: chess-pieces.js.
import { PIECE_SVG } from './chess-pieces.js';
import {
  fromRow, replay, legal, mFrom, mTo, needsPromo, findMove, inCheck, kingSq, REASON, colorOf, typeOf,
  clonePos, uci, outcome, sqName, LEVELS, START, aiMove,
} from './chess-rules.js';

let H = null;      // Hilfen aus games.js: { C, btn, name, pieceOf, isMyTurn, isBusy, get, rating, act: { move, join, resign, rematch, draw, flag }, rematchOf }
export function initChess(h) { H = h; }
const mk = (...a) => H.C.mk(...a);
const SVG = 'http://www.w3.org/2000/svg';
const NAMES = ['', 'Bauer', 'Springer', 'Läufer', 'Turm', 'Dame', 'König'];
const VAL = [0, 1, 3, 3, 5, 9, 0];

/* ---------- Figuren und Brett ---------- */
export function pieceEl(v, cls = '') {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 45 45'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'cs-pc' + (cls ? ' ' + cls : ''));
  s.innerHTML = PIECE_SVG[v] || '';
  return s;
}
// Brett zeichnen. o: { flip, sel, last: {from, to}, check, targets: Map(to → capture?), onSquare(sq) | null, mini }
export function boardEl(b, o = {}) {
  const el = mk('div', 'cs-board' + (o.mini ? ' mini' : '') + (o.onSquare ? ' live' : ''));
  if (o.mini) el.setAttribute('aria-hidden', 'true'); else { el.setAttribute('role', 'grid'); el.setAttribute('aria-label', 'Schachbrett'); }
  for (let i = 0; i < 64; i++) {
    const sq = o.flip ? 63 - i : i, r = sq >> 3, c = sq & 7, v = b[sq];
    let cls = 'cs-sq ' + ((r + c) & 1 ? 'd' : 'l');
    if (o.last && (o.last.from === sq || o.last.to === sq)) cls += ' last';
    if (o.sel === sq) cls += ' sel';
    if (o.check === sq) cls += ' cs-chk';   // nicht „chk“: so heißt in style.css schon die Checkbox-Zeile (min-height 44px, margin) und das Brett verrutschte
    if (o.targets?.has(sq)) cls += o.targets.get(sq) ? ' tgt cap' : ' tgt';
    if (o.mini) { const s = mk('span', cls); if (v) s.append(pieceEl(v)); el.append(s); continue; }
    const cell = mk('button', cls); cell.type = 'button';
    cell.setAttribute('aria-label', sqName(sq) + (v ? `, ${colorOf(v) === 1 ? 'weiß' : 'schwarz'}er ${NAMES[typeOf(v)]}`.replace('weißer Dame', 'weiße Dame').replace('schwarzer Dame', 'schwarze Dame') : ', leer'));
    if (i % 8 === 0) cell.append(mk('span', 'cs-r', String(8 - r)));
    if (i >= 56) cell.append(mk('span', 'cs-f', 'abcdefgh'[c]));
    if (v) cell.append(pieceEl(v));
    if (o.onSquare) cell.onclick = ev => { ev.stopPropagation(); o.onSquare(sq); };
    else { cell.tabIndex = -1; cell.onclick = ev => ev.stopPropagation(); }
    el.append(cell);
  }
  return el;
}
export function miniBoard() { return boardEl(START, { mini: true }); }

// Brett mit Auswahl: erst eigene Figur antippen, dann Zielfeld. Bauer auf der letzten Reihe: Figur wählen.
// key: Spiel-id (Auswahl bleibt beim Neuzeichnen erhalten). opts: { pos, flip, me (Farbe 1/2), enabled, last, onMove(from, to, promo) }
const SEL = new Map();
const PRM = new Map();   // Spiel-id → offene Umwandlungs-Auswahl { from, to }
function interactiveBoard(key, opts) {
  const wrap = mk('div', 'cs-wrap');
  const pos = opts.pos, moves = opts.enabled ? legal(clonePos(pos)) : [];
  const check = inCheck(pos) ? kingSq(pos.b, pos.turn) : -1;
  if (!opts.enabled) SEL.delete(key);
  const draw = () => {
    let sel = SEL.get(key) ?? -1;
    // Auswahl von vorher, aber die Figur steht dort nicht mehr (z. B. inzwischen geschlagen): vergessen
    if (sel >= 0 && colorOf(pos.b[sel]) !== opts.me) { SEL.delete(key); sel = -1; }
    const targets = new Map();
    if (sel >= 0) for (const m of moves) if (mFrom(m) === sel) targets.set(mTo(m), !!pos.b[mTo(m)] || (typeOf(pos.b[sel]) === 1 && mTo(m) === pos.ep));
    const bd = boardEl(pos.b, { flip: opts.flip, sel, last: opts.last, check, targets, onSquare: opts.enabled ? tap : null });
    wrap.replaceChildren(bd);
  };
  const tap = sq => {
    if (wrap.querySelector('.cs-promo')) return;
    const sel = SEL.get(key) ?? -1;
    if (sel >= 0 && moves.some(m => mFrom(m) === sel && mTo(m) === sq)) {
      if (needsPromo(pos, sel, sq)) return promo(sel, sq);
      SEL.delete(key); opts.onMove(sel, sq, null); return;
    }
    // Rochade auch mit „König, dann eigener Turm“ (viele tippen den Turm statt des Zielfelds an)
    if (sel >= 0 && typeOf(pos.b[sel]) === 6 && typeOf(pos.b[sq]) === 4 && colorOf(pos.b[sq]) === opts.me && (sq >> 3) === (sel >> 3)) {
      const to = sq > sel ? sel + 2 : sel - 2;
      if (moves.some(m => mFrom(m) === sel && mTo(m) === to)) { SEL.delete(key); opts.onMove(sel, to, null); return; }
    }
    if (colorOf(pos.b[sq]) === opts.me && sq !== sel) SEL.set(key, sq);
    else SEL.delete(key);
    draw();
  };
  const promo = (from, to) => {
    PRM.set(key, { from, to });
    const box = mk('div', 'cs-promo'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Umwandeln in');
    box.append(mk('b', null, 'Umwandeln in'));
    const row = mk('div', 'cs-prow');
    [['q', 5], ['r', 4], ['b', 3], ['n', 2]].forEach(([ch, t]) => {
      const b = H.btn('cs-pbtn', null, () => { SEL.delete(key); PRM.delete(key); box.remove(); opts.onMove(from, to, ch); });
      b.append(pieceEl(t + (opts.me === 1 ? 0 : 6)), mk('small', null, NAMES[t]));
      b.setAttribute('aria-label', NAMES[t]);
      row.append(b);
    });
    box.append(row, H.btn('ghost', 'Abbrechen', () => { box.remove(); SEL.delete(key); PRM.delete(key); draw(); }));
    wrap.append(box);
    box.querySelector('button')?.focus();
  };
  draw();
  // Umwandlungs-Auswahl war offen und die Karte wurde neu gezeichnet (z. B. Remis-Angebot kam an): wieder öffnen
  const pr = PRM.get(key);
  if (pr) { if (opts.enabled && moves.some(m => mFrom(m) === pr.from && mTo(m) === pr.to)) promo(pr.from, pr.to); else PRM.delete(key); }
  return wrap;
}

/* ---------- Partie-Daten ---------- */
const RP = new Map();   // Spiel-id → { len, res } (Nachspielen ist billig, aber nicht bei jedem Neuzeichnen nötig)
function replayOf(id, history) {
  const h = history || [], c = RP.get(id);
  if (c && c.len === h.length && c.lastMv === h[h.length - 1]) return c.res;
  const res = replay(h); RP.set(id, { len: h.length, lastMv: h[h.length - 1], res });
  return res;
}
function material(b) { let w = 0, s = 0; for (const v of b) { if (!v) continue; if (v <= 6) w += VAL[v]; else s += VAL[v - 6]; } return w - s; }
function moveListEl(sans) {
  const ol = mk('ol', 'cs-moves');
  for (let i = 0; i < sans.length; i += 2) {
    const li = mk('li');
    li.append(mk('span', 'cs-mn', (i / 2 + 1) + '.'), mk('span', 'cs-mv' + (i === sans.length - 1 ? ' cur' : ''), sans[i]));
    if (sans[i + 1]) li.append(mk('span', 'cs-mv' + (i + 1 === sans.length - 1 ? ' cur' : ''), sans[i + 1]));
    ol.append(li);
  }
  if (!sans.length) ol.append(mk('li', 'cs-none', 'Noch keine Züge'));
  requestAnimationFrame(() => { ol.scrollTop = ol.scrollHeight; ol.scrollLeft = ol.scrollWidth; });
  return ol;
}
function capturedEl(list) {
  const d = mk('span', 'cs-capt');
  [...list].sort((a, b) => VAL[typeOf(b)] - VAL[typeOf(a)]).forEach(v => d.append(pieceEl(v)));
  return d;
}

/* ---------- Schachuhr (migration-15.sql) ---------- */
// Die Datenbank führt die Uhr: clock_x/clock_o = Restzeit in ms, turn_started = seit wann die Person am Zug nachdenkt
// (Zeit des Servers). Hier wird nur angezeigt; abgelaufen ist es erst, wenn die Datenbank es bestätigt (chess_flag).
let skew = null;   // Handy-Uhr minus Server-Uhr (ms), kleinster gesehener Wert
const ts = v => { if (!v) return NaN; let t = String(v).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'); if (/[+-]\d\d$/.test(t)) t += ':00'; return Date.parse(t); };
// frische Zeile vom Server (eigener Zug oder Echtzeit): daraus den Uhrenunterschied schätzen
export function noteServerTime(iso) {
  const t = ts(iso); if (!Number.isFinite(t)) return;
  const d = Date.now() - t;
  if (Math.abs(d) < 6 * 3600e3 && (skew === null || d < skew)) skew = d;
}
const serverNow = () => Date.now() - (skew ?? 0);
// Restzeit von Farbe pc (ms, nie unter 0) oder null ohne Zeitlimit
export function clockMs(g, pc) {
  if (!g?.tc_base) return null;
  const base = pc === 1 ? g.clock_x : g.clock_o;
  if (base == null) return null;
  if (g.status !== 'active' || g.turn !== pc || !g.turn_started) return Math.max(0, base);
  return Math.max(0, base - (serverNow() - ts(g.turn_started)));
}
// Uhrenstand nach dem eigenen Zug (sofort anzeigen; der Server schickt den echten Stand)
export function clockAfterMove(g) {
  if (!g.tc_base) return {};
  const pc = g.turn, left = clockMs(g, pc) + (g.tc_inc || 0) * 1000;
  return { [pc === 1 ? 'clock_x' : 'clock_o']: Math.round(left), turn_started: new Date(serverNow()).toISOString() };
}
export function tcLabel(g) {
  if (!g?.tc_base) return '';
  const m = Math.round(g.tc_base / 60);
  return g.tc_inc ? `${m} + ${g.tc_inc}` : `${m} Min`;
}
function fmtClock(ms) {
  if (ms < 10000) { const t = Math.floor(ms / 100); return `0:0${Math.floor(t / 10)},${t % 10}`; }
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function clockEl(g, pc) {
  const el = mk('span', 'cs-clk');
  el.dataset.game = g.id; el.dataset.pc = pc;
  el.setAttribute('role', 'timer');
  setClock(el, g, pc);
  if (el.classList.contains('run')) tick();
  return el;
}
function setClock(el, g, pc) {
  const ms = clockMs(g, pc), run = g.status === 'active' && g.turn === pc && !!g.turn_started;
  el.textContent = fmtClock(ms);
  el.classList.toggle('run', run);
  el.classList.toggle('low', ms < 20000 && (g.status === 'active' || ms === 0));
  el.classList.toggle('out', ms === 0);
  el.setAttribute('aria-label', `${pc === 1 ? 'Weiß' : 'Schwarz'}: noch ${fmtClock(ms).replace(',', ' Komma ')}`);
  return ms;
}
// Eine Uhr für alle Karten: tickt nur, solange irgendwo eine Uhr läuft. Akku: Sie wacht nur auf, wenn sich die Anzeige
// wirklich ändert (über 10 s einmal pro Sekunde, darunter alle Zehntel), und im Hintergrund höchstens einmal pro Sekunde.
let tickT = null;
const zeroSeen = new Set();
function tick() {
  if (tickT) return;
  tickT = setTimeout(tickRun, 0);
}
function tickRun() {
  tickT = null;
  const els = document.querySelectorAll('.cs-clk.run');
  if (!els.length) return;
  const ended = new Set();
  let wait = 1000;
  els.forEach(el => {
    const g = H.get(el.dataset.game); if (!g) return;
    const ms = setClock(el, g, Number(el.dataset.pc));
    if (ms === 0 && g.status === 'active') ended.add(g.id);
    if (ms > 0) wait = Math.min(wait, ms < 10000 ? ms % 100 + 1 : (ms % 1000 || 1000) + 1);
  });
  // Zeit sichtbar abgelaufen: Karte neu zeichnen (Knopf „Zeit abgelaufen melden“), Mitspieler melden es gleich selbst
  ended.forEach(id => {
    const g = H.get(id), key = id + ':' + g.moves;
    if (zeroSeen.has(key)) return;
    zeroSeen.add(key);
    H.redraw(id);
    if (H.pieceOf(g) && !H.C.isBanned()) setTimeout(() => H.act.flag(id, true), 400);
  });
  if (!document.querySelector('.cs-clk.run')) return;
  tickT = setTimeout(tickRun, document.hidden ? 1000 : Math.max(20, wait));
}
// Elo-Text für eine Person in einer Partie: nach dem Ende mit Änderung, sonst die aktuelle Zahl
function eloOf(g, pc) {
  const id = pc === 1 ? g.player_x : g.player_o; if (!id) return null;
  if (g.elo_dx != null) {
    const before = pc === 1 ? g.elo_x : g.elo_o, d = pc === 1 ? g.elo_dx : g.elo_do;
    return { now: before + d, d };
  }
  const r = H.rating?.(id);
  return r === undefined ? null : { now: r ?? 1200, d: null };
}
const signed = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d);

/* ---------- Spiel-Karte im Chat ---------- */
// Einladung (migration-40): im Privatchat und bei Revanchen steht die eingeladene Person schon in player_o
export function waitText(g) {
  const me = H.C.me.id, name = H.name;
  if (!g.player_o) return g.player_x === me ? 'Warte auf Mitspieler…' : `${name(g.player_x)} sucht einen Gegner`;
  if (g.player_x === me) return `Warte, bis ${name(g.player_o)} annimmt…`;
  if (g.player_o === me) return `${name(g.player_x)} fordert dich heraus`;
  return `${name(g.player_x)} fordert ${name(g.player_o)} heraus`;
}
export function cancelText(g) {
  if (g.reason === 'declined') return 'Abgelehnt';
  if (g.reason === 'aborted') return 'Abgebrochen · zählt nicht';
  return 'Zurückgezogen';
}
// Haben beide schon gezogen? Vorher ist „Aufgeben“ ein Abbruch ohne Wertung (migration-40)
export const started = g => (g.moves || 0) >= (g.kind === 'rps' ? 1 : 2);
export function statusText(g) {
  const me = H.C.me.id, name = H.name, mine = H.pieceOf(g) > 0;
  if (g.status === 'waiting') return waitText(g);
  if (g.status === 'cancelled') return cancelText(g);
  if (g.status === 'draw') return 'Remis · ' + (g.reason === 'timeout' ? 'Zeit abgelaufen, zu wenig Material' : REASON[g.reason] || 'Unentschieden');
  if (g.status === 'won') {
    const loser = g.winner === g.player_x ? g.player_o : g.player_x;
    if (g.reason === 'timeout') return loser === me ? 'Deine Zeit ist abgelaufen' : g.winner === me ? 'Zeit abgelaufen · Du gewinnst 🎉' : `Zeit abgelaufen · ${name(g.winner)} gewinnt`;
    if (g.resigned) return loser === me ? 'Du hast aufgegeben' : `${name(loser)} hat aufgegeben`;
    return g.winner === me ? 'Schachmatt! Du hast gewonnen 🎉' : mine ? `Schachmatt · ${name(g.winner)} hat gewonnen` : `Schachmatt · ${name(g.winner)} gewinnt`;
  }
  const chk = inCheck(fromRow(g));
  if (H.isMyTurn(g)) return chk ? 'Schach! Du bist dran' : 'Du bist dran';
  return `${name(g.turn === 1 ? g.player_x : g.player_o)} ist dran` + (chk ? ' · Schach' : '');
}
function pill(g, pc, diff, big, rp) {
  const id = pc === 1 ? g.player_x : g.player_o;
  const p = mk('span', 'gm-pp cs-pp' + (g.status === 'active' && g.turn === pc ? ' on' : '') + (g.status === 'won' && g.winner && g.winner === id ? ' won' : ''));
  p.append(pieceEl(pc === 1 ? 6 : 12, 'cs-pk'), mk('span', 'gm-pn', id ? H.name(id) : 'offen'));
  const adv = pc === 1 ? diff : -diff;
  if (big) {
    const e = eloOf(g, pc);
    if (e) { const el = mk('span', 'cs-pelo', String(e.now)); el.title = 'Elo'; p.append(el); }
  }
  if (adv > 0) p.append(mk('span', 'cs-adv', '+' + adv));
  const clk = g.tc_base && g.status !== 'waiting' && g.status !== 'cancelled' ? clockEl(g, pc) : null;
  if (big && rp) { const w = mk('div', 'cs-side'); w.append(p, capturedEl(rp.captured[pc])); if (clk) w.append(clk); return w; }
  if (clk) p.append(clk);
  return p;
}
export function drawChessCard(slot, g, big = false) {
  slot.classList.add('cs');
  const C = H.C, me = C.me.id, myPc = H.pieceOf(g), mine = myPc > 0;
  const my = H.isMyTurn(g) && !H.isBusy(g.id) && !C.isBanned();
  const pos = fromRow(g), rp = replayOf(g.id, g.history);
  const flip = myPc === 2, diff = material(pos.b);
  const head = mk('div', 'gm-head');
  head.append(mk('span', 'gm-t', 'Schach' + (g.tc_base ? ' · ' + tcLabel(g) : '')), mk('span', 'gm-st' + (H.isMyTurn(g) ? ' turn' : g.status === 'won' && g.winner === me ? ' good' : ''), statusText(g)));
  if (big) head.querySelector('.gm-st').setAttribute('aria-live', 'polite');
  const pl = mk('div', 'gm-pl cs-pl' + (big ? ' big' : ''));
  // oben steht der Gegner, unten man selbst (wie auf dem Brett)
  const top = flip ? 1 : 2, bottom = 3 - top;
  const last = g.last_move != null && g.last_from != null ? { from: g.last_from, to: g.last_move } : null;
  const board = interactiveBoard(g.id, { pos, flip, me: myPc, enabled: my, last, onMove: (f, t, pr) => H.act.move(g.id, f, t, pr) });
  if (big) {
    slot.replaceChildren(head, pill(g, top, diff, true, rp), board, pill(g, bottom, diff, true, rp));
  } else {
    pl.append(pill(g, 1, diff), mk('span', 'gm-vs', 'gegen'), pill(g, 2, diff));
    slot.replaceChildren(head, pl, board);
  }
  // letzter Zug / Zugliste
  if (big) slot.append(moveListEl(rp.sans));
  else if (rp.sans.length) {
    const n = rp.sans.length;
    slot.append(mk('div', 'cs-info', `Zug ${Math.ceil(n / 2)} · ${n % 2 ? '' : '… '}${rp.sans[n - 1]}`));
  }
  // Elo-Änderung nach dem Ende
  if (g.elo_dx != null && g.player_x && g.player_o) {
    const el = mk('div', 'cs-elo-res');
    [1, 2].forEach(pc => {
      const e = eloOf(g, pc), id = pc === 1 ? g.player_x : g.player_o;
      const it = mk('span', null); it.append(mk('span', null, `${H.name(id)} ${e.now} `), mk('b', 'cs-d' + (e.d > 0 ? ' up' : e.d < 0 ? ' down' : ''), signed(e.d)));
      el.append(it);
    });
    el.prepend(mk('span', 'cs-elo-t', 'Elo'));
    slot.append(el);
  }
  // Zeit sichtbar abgelaufen, aber noch nicht bestätigt: melden (die Datenbank prüft selbst)
  if (g.status === 'active' && g.tc_base && clockMs(g, g.turn) === 0) {
    const bar = mk('div', 'cs-offer cs-flag');
    bar.append(mk('span', null, H.pieceOf(g) === g.turn ? 'Deine Zeit ist abgelaufen' : `Die Zeit von ${H.name(g.turn === 1 ? g.player_x : g.player_o)} ist abgelaufen`));
    if (H.pieceOf(g) !== g.turn) bar.append(H.btn('gold sm', 'Zeit abgelaufen melden', () => H.act.flag(g.id)));
    slot.append(bar);
  }
  // Remis-Angebot
  if (g.status === 'active' && g.draw_offer) {
    const fromMe = mine && g.draw_offer === myPc;
    const bar = mk('div', 'cs-offer');
    if (fromMe) bar.append(mk('span', null, 'Du hast Remis angeboten'));
    else {
      bar.append(mk('span', null, `${H.name(g.draw_offer === 1 ? g.player_x : g.player_o)} bietet Remis an`));
      if (mine && !C.isBanned()) {
        const r = mk('div', 'cs-orow');
        r.append(H.btn('gold sm', 'Annehmen', () => H.act.draw(g.id, 'accept')), H.btn('ghost', 'Ablehnen', () => H.act.draw(g.id, 'decline')));
        bar.append(r);
      }
    }
    slot.append(bar);
  }
  // Knöpfe
  const acts = mk('div', 'gm-acts');
  if (g.status === 'waiting' && g.player_x !== me && !g.player_o && !C.isBanned()) acts.append(H.btn('gold sm', 'Mitspielen', () => H.act.join(g.id)));
  if (g.status === 'waiting' && g.player_o === me && !C.isBanned()) acts.append(H.btn('gold sm', 'Annehmen', () => H.act.join(g.id)), H.btn('ghost', 'Ablehnen', () => H.act.resign(g.id)));
  if (g.status === 'waiting' && g.player_x === me) acts.append(H.btn('ghost', 'Zurückziehen', () => H.act.resign(g.id)));
  if (!big && g.status !== 'waiting' && g.status !== 'cancelled') {
    const b = H.fullBtn(() => H.openBig(g.id)); b.classList.add('cs-open');
    acts.append(b);
  }
  if (g.status === 'active' && mine && !C.isBanned()) {
    if (!g.draw_offer) acts.append(H.btn('ghost', 'Remis anbieten', () => H.act.draw(g.id, 'offer')));
    // vor dem ersten Zug beider Seiten zählt nichts: „Abbrechen“ statt „Aufgeben“
    const t = started(g) ? 'Aufgeben' : 'Abbrechen', q = started(g) ? 'Wirklich aufgeben?' : 'Wirklich abbrechen?';
    const b = H.btn('ghost danger', t, () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = q; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = t; } }, 3500); return; }
      H.act.resign(g.id);
    });
    acts.append(b);
  }
  if ((g.status === 'won' || g.status === 'draw') && mine && !C.isBanned()) {
    const rm = H.rematchOf(g.id);
    acts.append(H.btn(rm ? 'ghost' : 'gold sm', rm ? 'Zur Revanche' : 'Revanche', () => { if (big) C.closeModal(); rm ? C.jumpToGame(rm) : H.act.rematch(g.id); }));
  }
  if (acts.childNodes.length) slot.append(acts);
}
// Vollbild (großes Brett): games.js openBig() legt eine zweite .gm-card.big mit data-game an, die sich mit aktualisiert

/* ---------- Gegen den Computer (nur auf diesem Gerät) ---------- */
// Zustand in localStorage (games_ai_cur): { kind: 'chess', level, humanFirst, history: [], status, reason }
// humanFirst = Du spielst Weiß. Die Farbe wechselt jede Partie.
let worker = null, reqId = 0, thinking = false;
function think(history, level) {
  return new Promise(resolve => {
    const id = ++reqId;
    const local = () => setTimeout(() => { const r = replay(history); resolve(aiMove(r.pos, level, r.keys)); }, 30);
    try {
      worker ||= new Worker(new URL('./chess-ai-worker.js', import.meta.url), { type: 'module' });
      const t = setTimeout(() => { worker?.terminate(); worker = null; local(); }, 15000);
      worker.onmessage = e => { if (e.data?.id !== id) return; clearTimeout(t); resolve(e.data.move); };
      worker.onerror = () => { clearTimeout(t); worker = null; local(); };
      worker.postMessage({ id, history, level });
    } catch { worker = null; local(); }
  });
}
export const validAi = x => x && x.kind === 'chess' && Array.isArray(x.history);
export function newAi(level, prev) {
  const humanFirst = prev && prev.kind === 'chess' ? !prev.humanFirst : true;
  // gid: Kennung der Partie, damit ein Zug, den der Computer noch für eine alte Partie gerechnet hat, nicht in der neuen landet
  return { kind: 'chess', level, humanFirst, history: [], status: 'active', reason: null, gid: Date.now().toString(36) + Math.random().toString(36).slice(2, 7) };
}
function aiResult(st) {
  const r = replay(st.history);
  const o = outcome(r.pos, r.keys);
  return { r, o };
}
// opts: { load(), save(st), addStat(kind, level, 'w'|'l'|'d'), stats(kind, level), back(), restart(level), redraw() }
export function drawAi(wrap, st, opts) {
  const human = st.humanFirst ? 1 : 2;
  const { r } = aiResult(st);
  const pos = r.pos, myTurn = st.status === 'active' && pos.turn === human && !thinking;
  const lvName = (LEVELS.find(l => l[0] === st.level) || [, st.level])[1];
  const top = mk('div', 'gm-aitop');
  const back = H.btn('icon acc', null, opts.back); back.append(H.C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, 'Schach'), mk('small', null, `Gegen den Computer · ${lvName} · Du spielst ${human === 1 ? 'Weiß' : 'Schwarz'}`));
  top.append(back, tt, opts.fsBtn());
  const won = st.status === 'won' && st.winner === 'me';
  const chk = inCheck(pos);
  const txt = st.status === 'draw' ? 'Remis · ' + (REASON[st.reason] || '')
    : st.status === 'won' ? (st.reason === 'resign' ? 'Aufgegeben' : won ? 'Schachmatt! Du hast gewonnen 🎉' : 'Schachmatt · Der Computer hat gewonnen')
    : pos.turn === human ? (chk ? 'Schach! Du bist dran' : 'Du bist dran') : 'Computer denkt…';
  const stEl = mk('div', 'gm-big-st' + (won ? ' good' : myTurn ? ' turn' : ''), txt);
  stEl.setAttribute('aria-live', 'polite');
  const diff = material(pos.b);
  const side = (pc, label) => {
    const w = mk('div', 'cs-side');
    const p = mk('span', 'gm-pp cs-pp' + (st.status === 'active' && pos.turn === pc ? ' on' : ''));
    p.append(pieceEl(pc === 1 ? 6 : 12, 'cs-pk'), mk('span', 'gm-pn', label));
    const adv = pc === 1 ? diff : -diff; if (adv > 0) p.append(mk('span', 'cs-adv', '+' + adv));
    w.append(p, capturedEl(r.captured[pc]));
    return w;
  };
  const last = r.last ? { from: r.last.from, to: r.last.to } : null;
  const board = interactiveBoard('ai', {
    pos, flip: human === 2, me: human, enabled: myTurn, last,
    onMove: (f, t, pr) => {
      const cur = opts.load(); if (!validAi(cur) || cur.status !== 'active') return;
      const p = replay(cur.history).pos, m = findMove(p, f, t, pr || undefined);
      if (m < 0) return;
      cur.history.push(uci(m));
      finish(cur, opts);
      opts.save(cur);
      if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
      if (cur.status === 'active') computer(opts);
      opts.redraw();
    },
  });
  board.classList.add('cs-big');
  const acts = mk('div', 'gm-acts');
  if (st.status === 'active') {
    const canUndo = st.history.length >= (human === 1 ? 2 : 3) && !thinking && pos.turn === human;
    const u = H.btn('ghost', 'Zug zurück', () => {
      const cur = opts.load(); if (!validAi(cur)) return;
      cur.history = cur.history.slice(0, -2); SEL.delete('ai'); opts.save(cur); opts.redraw();
    });
    u.disabled = !canUndo;
    const g = H.btn('ghost danger', 'Aufgeben', () => {
      if (!g.dataset.sure) { g.dataset.sure = '1'; g.textContent = 'Wirklich aufgeben?'; setTimeout(() => { if (g.isConnected) { delete g.dataset.sure; g.textContent = 'Aufgeben'; } }, 3500); return; }
      const cur = opts.load(); if (!validAi(cur) || cur.status !== 'active') return;
      cur.status = 'won'; cur.reason = 'resign'; cur.winner = 'ai'; opts.addStat('chess', cur.level, 'l'); opts.save(cur); opts.redraw();
    });
    acts.append(u, g);
  } else acts.append(H.btn('gold', 'Nochmal', () => opts.restart(st.level)));
  const s = opts.stats('chess', st.level);
  const score = mk('div', 'gm-own');
  [['Siege', s.w], ['Niederlagen', s.l], ['Remis', s.d]].forEach(([l, v]) => { const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); score.append(c); });
  const lv = mk('div', 'gm-seg center');
  LEVELS.forEach(([k, t]) => lv.append(H.btn('chip' + (st.level === k ? ' on' : ''), t, () => opts.restart(k, true))));
  const game = mk('div', 'cs-aigame');
  const boardCol = mk('div', 'cs-col');
  boardCol.append(side(human === 1 ? 2 : 1, 'Computer'), board, side(human, 'Du'));
  const infoCol = mk('div', 'cs-col cs-info-col');
  infoCol.append(stEl, moveListEl(r.sans), acts);
  game.append(boardCol, infoCol);
  wrap.append(top, game, score, lv);
  // Computer ist dran (z. B. nach dem Neuladen der Seite)
  if (st.status === 'active' && pos.turn !== human && !thinking) computer(opts);
}
// Ergebnis nach einem Zug eintragen
function finish(st, opts) {
  const { o } = aiResult(st);
  if (o.status === 'active') return;
  const human = st.humanFirst ? 1 : 2;
  st.status = o.status; st.reason = o.reason;
  if (o.status === 'won') {
    const loserTurn = replay(st.history).pos.turn;   // wer matt ist, wäre am Zug
    st.winner = loserTurn === human ? 'ai' : 'me';
    opts.addStat('chess', st.level, st.winner === 'me' ? 'w' : 'l');
  } else opts.addStat('chess', st.level, 'd');
}
async function computer(opts) {
  if (thinking) return;
  const st = opts.load(); if (!validAi(st) || st.status !== 'active') return;
  thinking = true;
  const t0 = Date.now(), len = st.history.length, gid = st.gid;
  const mv = await think(st.history.slice(), st.level);
  await new Promise(r => setTimeout(r, Math.max(0, 450 - (Date.now() - t0))));
  thinking = false;
  const cur = opts.load();
  if (!validAi(cur) || cur.status !== 'active' || cur.gid !== gid || cur.history.length !== len) return opts.redraw();
  if (mv) { cur.history.push(mv); finish(cur, opts); opts.save(cur); }
  opts.redraw();
}
export const isThinking = () => thinking;
