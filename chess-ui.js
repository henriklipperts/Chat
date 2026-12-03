// Schach: Brett, Spiel-Karte im Chat, großes Brett und Spiel gegen den Computer.
// Wird von games.js geladen und benutzt dessen Hilfen (initChess). Regeln: chess-rules.js, Figuren: chess-pieces.js.
import { PIECE_SVG } from './chess-pieces.js';
import {
  fromRow, replay, legal, mFrom, mTo, needsPromo, findMove, inCheck, kingSq, REASON, colorOf, typeOf,
  clonePos, uci, outcome, sqName, LEVELS, START, aiMove,
} from './chess-rules.js';

let H = null;      // Hilfen aus games.js: { C, btn, name, ensureUsers, pieceOf, isMyTurn, isBusy, act: { move, join, resign, rematch, draw, jump }, rematchOf }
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
    if (o.check === sq) cls += ' chk';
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
function interactiveBoard(key, opts) {
  const wrap = mk('div', 'cs-wrap');
  const pos = opts.pos, moves = opts.enabled ? legal(clonePos(pos)) : [];
  const check = inCheck(pos) ? kingSq(pos.b, pos.turn) : -1;
  if (!opts.enabled) SEL.delete(key);
  const draw = () => {
    const sel = SEL.get(key) ?? -1;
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
    if (colorOf(pos.b[sq]) === opts.me && sq !== sel) SEL.set(key, sq);
    else SEL.delete(key);
    draw();
  };
  const promo = (from, to) => {
    const box = mk('div', 'cs-promo'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Umwandeln in');
    box.append(mk('b', null, 'Umwandeln in'));
    const row = mk('div', 'cs-prow');
    [['q', 5], ['r', 4], ['b', 3], ['n', 2]].forEach(([ch, t]) => {
      const b = H.btn('cs-pbtn', null, () => { SEL.delete(key); box.remove(); opts.onMove(from, to, ch); });
      b.append(pieceEl(t + (opts.me === 1 ? 0 : 6)), mk('small', null, NAMES[t]));
      b.setAttribute('aria-label', NAMES[t]);
      row.append(b);
    });
    box.append(row, H.btn('ghost', 'Abbrechen', () => { box.remove(); SEL.delete(key); draw(); }));
    wrap.append(box);
    box.querySelector('button')?.focus();
  };
  draw();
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

/* ---------- Spiel-Karte im Chat ---------- */
export function statusText(g) {
  const me = H.C.me.id, name = H.name, mine = H.pieceOf(g) > 0;
  if (g.status === 'waiting') return g.player_x === me ? 'Warte auf Mitspieler…' : `${name(g.player_x)} sucht einen Gegner`;
  if (g.status === 'cancelled') return 'Zurückgezogen';
  if (g.status === 'draw') return 'Remis · ' + (REASON[g.reason] || 'Unentschieden');
  if (g.status === 'won') {
    const loser = g.winner === g.player_x ? g.player_o : g.player_x;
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
  if (adv > 0) p.append(mk('span', 'cs-adv', '+' + adv));
  if (big && rp) { const w = mk('div', 'cs-side'); w.append(p, capturedEl(rp.captured[pc])); return w; }
  return p;
}
export function drawChessCard(slot, g, big = false) {
  slot.classList.add('cs');
  const C = H.C, me = C.me.id, myPc = H.pieceOf(g), mine = myPc > 0;
  const my = H.isMyTurn(g) && !H.isBusy(g.id) && !C.isBanned();
  const pos = fromRow(g), rp = replayOf(g.id, g.history);
  const flip = myPc === 2, diff = material(pos.b);
  const head = mk('div', 'gm-head');
  head.append(mk('span', 'gm-t', 'Schach'), mk('span', 'gm-st' + (H.isMyTurn(g) ? ' turn' : g.status === 'won' && g.winner === me ? ' good' : ''), statusText(g)));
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
  if (g.status === 'waiting' && g.player_x !== me && !C.isBanned()) acts.append(H.btn('gold sm', 'Mitspielen', () => H.act.join(g.id)));
  if (g.status === 'waiting' && g.player_x === me) acts.append(H.btn('ghost', 'Zurückziehen', () => H.act.resign(g.id)));
  if (!big && g.status !== 'waiting' && g.status !== 'cancelled') {
    const b = H.btn('ghost cs-open', 'Großes Brett', () => openBig(g.id));
    acts.append(b);
  }
  if (g.status === 'active' && mine && !C.isBanned()) {
    if (!g.draw_offer) acts.append(H.btn('ghost', 'Remis anbieten', () => H.act.draw(g.id, 'offer')));
    const b = H.btn('ghost danger', 'Aufgeben', () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich aufgeben?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Aufgeben'; } }, 3500); return; }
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
// Großes Brett im Fenster (aktualisiert sich mit, weil es auch eine .gm-card mit data-game ist)
function openBig(id) {
  H.C.openModal(box => {
    box.classList.add('cs-modal');
    const slot = mk('div', 'gm-card cs big'); slot.dataset.game = id;
    slot.addEventListener('click', ev => ev.stopPropagation());
    box.append(slot);
    H.redraw(id);
  });
}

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
  return { kind: 'chess', level, humanFirst, history: [], status: 'active', reason: null };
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
  top.append(back, tt);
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
  const t0 = Date.now(), len = st.history.length;
  const mv = await think(st.history.slice(), st.level);
  await new Promise(r => setTimeout(r, Math.max(0, 450 - (Date.now() - t0))));
  thinking = false;
  const cur = opts.load();
  if (!validAi(cur) || cur.status !== 'active' || cur.history.length !== len) return opts.redraw();
  if (mv) { cur.history.push(mv); finish(cur, opts); opts.save(cur); }
  opts.redraw();
}
export const isThinking = () => thinking;
