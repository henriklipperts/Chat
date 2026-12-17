// Schach: Brett, Spiel-Karte im Chat, großes Brett und Spiel gegen den Computer.
// Wird von games.js geladen und benutzt dessen Hilfen (initChess). Regeln: chess-rules.js, Figuren: chess-pieces.js.
import { PIECE_SVG } from './chess-pieces.js';
import {
  fromRow, replay, legal, mFrom, mTo, needsPromo, findMove, inCheck, kingSq, REASON, colorOf, typeOf,
  clonePos, uci, outcome, sqName, START, aiMove, analyse, sqIndex, winPct, make,
} from './chess-rules.js';
import * as F from './chess-feel.js';
import { cached, store, classify, summary, graph, evalText, CLASSES } from './chess-review.js';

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
  s.dataset.v = v;
  s.innerHTML = PIECE_SVG[v] || '';
  return s;
}
// Brett zeichnen. o: { flip, sel, last: {from, to}, check, targets: Map(to → capture?), onSquare(sq) | null, mini, own (Farbe), pre: [from, to] }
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
    if (o.pre && (o.pre[0] === sq || o.pre[1] === sq)) cls += ' pre';
    if (o.own && v && colorOf(v) === o.own) cls += ' own';
    if (o.mini) { const s = mk('span', cls); if (v) s.append(pieceEl(v)); el.append(s); continue; }
    const cell = mk('button', cls); cell.type = 'button'; cell.dataset.sq = sq;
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

// Brett mit Auswahl: eigene Figur antippen und Zielfeld antippen, oder die Figur mit dem Finger/der Maus hinüberziehen.
// Bauer auf der letzten Reihe: Figur wählen. Ist man nicht dran, merkt sich das Brett einen Vorauszug (Premove),
// der automatisch gespielt wird, sobald man dran ist und er dann erlaubt ist. Rechte Maustaste: Pfeile und Kreise.
// key: Spiel-id (Auswahl bleibt beim Neuzeichnen erhalten). opts: { pos, flip, me (Farbe 1/2), enabled, premove, last,
//   onMove(from, to, promo), view ('card'|'big'|'ai'), sig (Kennung der Stellung), san (letzter Zug), over, marks (zusätzliche Pfeile),
//   locked (nur ansehen, z. B. beim Nachspielen) }
const SEL = new Map();
const PRM = new Map();   // Spiel-id → offene Umwandlungs-Auswahl { from, to }
const PRE = new Map();   // Spiel-id → Vorauszug { from, to, sig }
const MARKS = new Map(); // Spiel-id → { sig, circles: Set, arrows: [] } (eigene Pfeile, weg beim nächsten Zug)
const SEEN = new Map();  // Spiel-id + Ansicht → zuletzt gezeigte Stellung (für die Gleit-Animation)
const HEARD = new Map(); // Spiel-id → zuletzt vertonte Stellung (ein Ton pro Zug, auch wenn zwei Bretter offen sind)
const NOSLIDE = new Set(); // gerade per Ziehen gespielt: nicht noch einmal gleiten lassen
F.applyPrefs();
// Felder, auf die man vorausziehen kann (wie ein Zug, wenn man selbst dran wäre)
function premoveList(pos, me) {
  const p = clonePos(pos); p.turn = me; p.ep = -1;
  try { return legal(p); } catch { return []; }
}
function interactiveBoard(key, opts) {
  const wrap = mk('div', 'cs-wrap');
  const pos = opts.pos, locked = !!opts.locked;
  const live = !locked && opts.enabled, pre = !locked && !opts.enabled && opts.premove;
  const moves = live ? legal(clonePos(pos)) : pre ? premoveList(pos, opts.me) : [];
  const check = inCheck(pos) ? kingSq(pos.b, pos.turn) : -1;
  const sig = opts.sig ?? '';
  if (!live && !pre) SEL.delete(key);
  if (!pre && !live) PRE.delete(key);
  let mk_ = MARKS.get(key);
  if (mk_ && mk_.sig !== sig) { MARKS.delete(key); mk_ = null; }
  const marks = () => {
    const m = MARKS.get(key), extra = opts.marks;
    if (!extra) return m;
    return { circles: m?.circles || new Set(), arrows: [...(m?.arrows || []), ...(extra.arrows || [])] };
  };
  const draw = () => {
    let sel = SEL.get(key) ?? -1;
    // Auswahl von vorher, aber die Figur steht dort nicht mehr (z. B. inzwischen geschlagen): vergessen
    if (sel >= 0 && colorOf(pos.b[sel]) !== opts.me) { SEL.delete(key); sel = -1; }
    const targets = new Map();
    if (sel >= 0) for (const m of moves) if (mFrom(m) === sel) targets.set(mTo(m), !!pos.b[mTo(m)] || (typeOf(pos.b[sel]) === 1 && mTo(m) === pos.ep));
    const pm = PRE.get(key);
    const bd = boardEl(pos.b, { flip: opts.flip, sel, last: opts.last, check, targets, onSquare: live || pre ? tap : null,
                                own: live || pre ? opts.me : 0, pre: pm ? [pm.from, pm.to] : null });
    if (pre) bd.classList.add('premove');
    if (locked) bd.classList.add('view');
    wrap.replaceChildren(bd);
    F.drawMarks(wrap, marks(), opts.flip);
    return bd;
  };
  const doMove = (from, to, promo) => {
    SEL.delete(key);
    if (pre) {
      PRE.set(key, { from, to, promo: promo || 'q', sig });
      F.play('premove');
      draw();
      return;
    }
    opts.onMove(from, to, promo);
  };
  const tap = sq => {
    if (suppress) return;
    F.unlockAudio();
    if (MARKS.has(key)) { MARKS.delete(key); F.drawMarks(wrap, marks(), opts.flip); }
    if (wrap.querySelector('.cs-promo')) return;
    if (pre && PRE.has(key)) { PRE.delete(key); SEL.delete(key); if (colorOf(pos.b[sq]) !== opts.me) { draw(); return; } }
    const sel = SEL.get(key) ?? -1;
    if (sel >= 0 && moves.some(m => mFrom(m) === sel && mTo(m) === sq)) {
      if (needsPromo(pos, sel, sq) && !pre) return promo(sel, sq);
      return doMove(sel, sq, null);
    }
    // Rochade auch mit „König, dann eigener Turm“ (viele tippen den Turm statt des Zielfelds an)
    if (sel >= 0 && typeOf(pos.b[sel]) === 6 && typeOf(pos.b[sq]) === 4 && colorOf(pos.b[sq]) === opts.me && (sq >> 3) === (sel >> 3)) {
      const to = sq > sel ? sel + 2 : sel - 2;
      if (moves.some(m => mFrom(m) === sel && mTo(m) === to)) return doMove(sel, to, null);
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

  /* Ziehen mit Finger oder Maus */
  let drag = null, suppress = false;
  const sqAt = (x, y) => {
    const bd = wrap.querySelector('.cs-board'); if (!bd) return -1;
    const r = bd.getBoundingClientRect();
    const c = Math.floor((x - r.left) / r.width * 8), rr = Math.floor((y - r.top) / r.height * 8);
    if (c < 0 || c > 7 || rr < 0 || rr > 7) return -1;
    const i = rr * 8 + c; return opts.flip ? 63 - i : i;
  };
  const endDrag = () => {
    if (!drag) return;
    drag.ghost?.remove();
    wrap.querySelectorAll('.cs-sq.hov').forEach(x => x.classList.remove('hov'));
    try { wrap.releasePointerCapture(drag.id); } catch {}
    drag = null;
  };
  wrap.addEventListener('pointerdown', e => {
    F.unlockAudio();
    if (e.button === 2) { rightDown(e); return; }
    if (e.button !== 0 || (!live && !pre) || wrap.querySelector('.cs-promo')) return;
    const cell = e.target.closest?.('.cs-sq'); if (!cell) return;
    const sq = Number(cell.dataset.sq);
    if (colorOf(pos.b[sq]) !== opts.me) return;
    drag = { sq, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
  });
  wrap.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.on) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      drag.on = true;
      try { wrap.setPointerCapture(drag.id); } catch {}
      if (pre && PRE.has(key)) PRE.delete(key);
      SEL.set(key, drag.sq);
      const bd = draw();
      const cell = bd.querySelector(`.cs-sq[data-sq="${drag.sq}"]`), pc = cell?.querySelector('.cs-pc');
      const w = cell.getBoundingClientRect().width;
      drag.w = w; drag.box = wrap.getBoundingClientRect();
      if (pc) pc.classList.add('cs-ghosted');
      drag.ghost = pieceEl(pos.b[drag.sq], 'cs-ghost');
      drag.ghost.style.width = drag.ghost.style.height = w * 1.12 + 'px';
      wrap.append(drag.ghost);
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX - drag.box.left - drag.w * 0.56}px,${e.clientY - drag.box.top - drag.w * 0.62}px)`;
    const over = sqAt(e.clientX, e.clientY);
    if (over !== drag.over) {
      wrap.querySelectorAll('.cs-sq.hov').forEach(x => x.classList.remove('hov'));
      if (over >= 0) wrap.querySelector(`.cs-sq[data-sq="${over}"]`)?.classList.add('hov');
      drag.over = over;
    }
  });
  const up = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const was = drag; const on = drag.on;
    endDrag();
    if (!on) return;   // nur angetippt: das erledigt der Klick
    suppress = true; setTimeout(() => { suppress = false; }, 60);
    const to = e.type === 'pointercancel' ? -1 : sqAt(e.clientX, e.clientY);
    if (to === was.sq || to < 0) { draw(); return; }   // zurückgelegt: Figur bleibt ausgewählt
    const ok = moves.some(m => mFrom(m) === was.sq && mTo(m) === to)
      || (typeOf(pos.b[was.sq]) === 6 && typeOf(pos.b[to]) === 4 && colorOf(pos.b[to]) === opts.me);
    if (!ok) { SEL.delete(key); F.play('illegal'); draw(); return; }
    NOSLIDE.add(key);
    suppress = false;
    tap(to);
    suppress = true;
  };
  wrap.addEventListener('pointerup', up);
  wrap.addEventListener('pointercancel', up);

  /* Pfeile und Kreise mit der rechten Maustaste */
  let right = null;
  function rightDown(e) {
    const sq = sqAt(e.clientX, e.clientY); if (sq < 0) return;
    right = sq;
    const fin = ev => {
      window.removeEventListener('pointerup', fin, true);
      if (ev.button !== 2 || right == null) return;
      const to = sqAt(ev.clientX, ev.clientY), from = right; right = null;
      const m = MARKS.get(key) || { sig, circles: new Set(), arrows: [] };
      if (to < 0 || to === from) { m.circles.has(from) ? m.circles.delete(from) : m.circles.add(from); }
      else {
        const i = m.arrows.findIndex(a => a[0] === from && a[1] === to);
        if (i >= 0) m.arrows.splice(i, 1); else m.arrows.push([from, to, 'o']);
      }
      MARKS.set(key, m);
      F.drawMarks(wrap, marks(), opts.flip);
    };
    window.addEventListener('pointerup', fin, true);
  }
  wrap.addEventListener('contextmenu', e => e.preventDefault());

  const bd = draw();
  // Gleiten und Ton, wenn seit dem letzten Zeichnen ein Zug dazugekommen ist
  const vk = key + ':' + (opts.view || 'card');
  const seen = SEEN.get(vk);
  SEEN.set(vk, sig);
  if (seen !== undefined && seen !== sig && opts.last) {
    if (NOSLIDE.has(key)) NOSLIDE.delete(key);
    else requestAnimationFrame(() => { if (bd.isConnected) F.slide(bd, opts.last.from, opts.last.to, opts.flip); });
  }
  if (!locked) {
    const hs = sig + (opts.over ? ':o' : ''), heard = HEARD.get(key);
    HEARD.set(key, hs);
    if (heard !== undefined && heard !== hs) F.play(F.soundFor(heard.split(':')[0] === sig ? null : opts.san, opts.over));
  }
  // Umwandlungs-Auswahl war offen und die Karte wurde neu gezeichnet (z. B. Remis-Angebot kam an): wieder öffnen
  const pr = PRM.get(key);
  if (pr) { if (live && moves.some(m => mFrom(m) === pr.from && mTo(m) === pr.to)) promo(pr.from, pr.to); else PRM.delete(key); }
  // Vorauszug: jetzt dran → spielen, wenn erlaubt, sonst verwerfen
  const pm = PRE.get(key);
  if (pm && live) {
    PRE.delete(key);
    const m = findMove(pos, pm.from, pm.to, needsPromo(pos, pm.from, pm.to) ? pm.promo : undefined);
    if (m >= 0) setTimeout(() => opts.onMove(pm.from, pm.to, needsPromo(pos, pm.from, pm.to) ? pm.promo : null), 90);
    else setTimeout(() => { if (wrap.isConnected) draw(); }, 0);
  }
  return wrap;
}
export const clearPremove = key => PRE.delete(key);

/* ---------- Partie-Daten ---------- */
const RP = new Map();   // Spiel-id → { len, res } (Nachspielen ist billig, aber nicht bei jedem Neuzeichnen nötig)
function replayOf(id, history) {
  const h = history || [], c = RP.get(id);
  if (c && c.len === h.length && c.lastMv === h[h.length - 1]) return c.res;
  const res = replay(h); RP.set(id, { len: h.length, lastMv: h[h.length - 1], res });
  return res;
}
function material(b) { let w = 0, s = 0; for (const v of b) { if (!v) continue; if (v <= 6) w += VAL[v]; else s += VAL[v - 6]; } return w - s; }
// Zugliste. o: { cur (gezeigter Halbzug, Standard: letzter), onPick(ply) (Züge antippbar), cls (Einstufungen aus dem Spielbericht) }
function moveListEl(sans, o = {}) {
  const ol = mk('ol', 'cs-moves' + (o.onPick ? ' pick' : ''));
  const cur = o.cur ?? sans.length;
  const item = i => {
    const c = o.cls?.[i], on = i === cur - 1;
    const el = o.onPick ? H.btn('cs-mv' + (on ? ' cur' : ''), null, () => o.onPick(i + 1)) : mk('span', 'cs-mv' + (on ? ' cur' : ''));
    el.append(document.createTextNode(sans[i]));
    if (c && c !== 'best' && c !== 'great' && c !== 'good') { const k = CLASSES[c]; el.append(mk('sup', 'cs-cl ' + k.c, k.sym)); el.title = k.t; }
    else if (c === 'best') { el.append(mk('sup', 'cs-cl best', '★')); el.title = 'Bester Zug'; }
    if (on) el.setAttribute('aria-current', 'step');
    return el;
  };
  for (let i = 0; i < sans.length; i += 2) {
    const li = mk('li');
    li.append(mk('span', 'cs-mn', (i / 2 + 1) + '.'), item(i));
    if (sans[i + 1]) li.append(item(i + 1));
    ol.append(li);
  }
  if (!sans.length) ol.append(mk('li', 'cs-none', 'Noch keine Züge'));
  requestAnimationFrame(() => {
    const c = ol.querySelector('.cs-mv.cur');
    if (c && cur < sans.length) { ol.scrollTop = c.offsetTop - ol.clientHeight / 2; }
    else { ol.scrollTop = ol.scrollHeight; ol.scrollLeft = ol.scrollWidth; }
  });
  return ol;
}

/* ---------- Nachspielen, Bewertungsleiste, Spielbericht ---------- */
const VIEW = new Map();    // Spiel-id → gezeigter Halbzug (fehlt = aktuelle Stellung)
const EVALS = new Map();   // 'id:ply' → Bewertung (Bewertungsleiste nach dem Spiel)
const REVIEW = new Map();  // Spiel-id → { progress, n } während der Spielbericht rechnet
// Stellung nach ply Halbzügen (aus dem Nachspielen der ganzen Partie)
function viewOf(history, ply) {
  const r = replay(history.slice(0, ply));
  return { pos: r.pos, last: r.last ? { from: r.last.from, to: r.last.to } : null, keys: r.keys };
}
// Leiste unter dem Brett: Anfang, zurück, vor, aktuell
function navBar(key, total, redraw) {
  const cur = VIEW.get(key) ?? total;
  const set = v => { v = Math.max(0, Math.min(total, v)); if (v === total) VIEW.delete(key); else VIEW.set(key, v); redraw(); };
  const bar = mk('div', 'cs-nav');
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Partie nachspielen');
  const b = (txt, label, v, dis) => { const x = H.btn('cs-navb', txt, () => set(v)); x.setAttribute('aria-label', label); x.title = label; x.disabled = dis; return x; };
  bar.append(b('⏮', 'Zum Anfang', 0, cur === 0), b('◀', 'Einen Zug zurück', cur - 1, cur === 0),
             mk('span', 'cs-navl', cur === total ? (total ? `Zug ${Math.ceil(total / 2)}` : 'Start') : `${cur} / ${total}`),
             b('▶', 'Einen Zug vor', cur + 1, cur >= total), b('⏭', 'Zur aktuellen Stellung', total, cur >= total));
  // Pfeiltasten, solange der Fokus in der Ansicht ist
  bar.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') { e.preventDefault(); set(cur - 1); } if (e.key === 'ArrowRight') { e.preventDefault(); set(cur + 1); } });
  return bar;
}
// Bewertungsleiste (senkrecht neben dem Brett): Anteil Weiß; ev = { score, mate } aus Sicht von Weiß
function evalBar(ev, flip) {
  const bar = mk('div', 'cs-evbar' + (flip ? ' flip' : '') + (ev ? '' : ' wait'));
  const w = ev ? (ev.mate != null ? (ev.mate > 0 || (ev.mate === 0 && ev.score > 0) ? 100 : 0) : winPct(ev.score)) : 50;
  const fill = mk('div', 'cs-evw'); fill.style.height = w.toFixed(1) + '%';
  const t = mk('span', 'cs-evt ' + (w >= 50 ? 'w' : 'b'), ev ? evalText(ev) : '…');
  bar.append(fill, t);
  bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', ev ? 'Bewertung ' + evalText(ev).replace('−', 'minus ') : 'Bewertung wird berechnet');
  return bar;
}
// Bewertung einer Stellung nach dem Spiel (aus dem Spielbericht oder kurz nachgerechnet)
function evalFor(id, history, ply, redraw) {
  const rv = reviewCached(id, history);
  if (rv) return rv[ply];
  const k = id + ':' + ply;
  if (EVALS.has(k)) return EVALS.get(k);
  EVALS.set(k, null);
  engine({ type: 'analyse', history: history.slice(0, ply), ms: 350 }).then(d => { if (d?.res) { EVALS.set(k, d.res); redraw(); } });
  return null;
}
const reviewCached = (id, history) => cached(id, history);
// Einstufungen für die Zugliste
function classesFor(id, history) {
  const res = reviewCached(id, history); if (!res) return null;
  return classify(res, history, legalCounts(history)).moves.map(m => m.cls);
}
const LC = new Map();
function legalCounts(history) {
  const k = history.join(' ');
  if (LC.has(k)) return LC.get(k);
  const r = [], p = replay([]).pos;
  for (const u of history) { const ms = legal(p); r.push(ms.length); const m = ms.find(x => uci(x) === u); if (m === undefined) break; make(p, m); }
  LC.clear(); LC.set(k, r);
  return r;
}
// Spielbericht-Bereich unter der Zugliste (nur nach dem Spiel)
function reviewBlock(id, history, names, redraw, onPick) {
  const box = mk('div', 'cs-review');
  const res = reviewCached(id, history), run = REVIEW.get(id);
  if (!res) {
    const b = H.btn('gold sm cs-rvbtn', run ? `Wird analysiert… ${Math.round(run.progress / run.n * 100)} %` : 'Spielbericht', () => startReview(id, history, redraw));
    b.disabled = !!run;
    box.append(b);
    if (!run) box.append(mk('small', 'hint', 'Der Computer prüft jeden Zug auf diesem Gerät: Genauigkeit, Fehler und bessere Züge.'));
    else { const pg = mk('div', 'cs-rvprog'); const f = mk('span'); f.style.width = (run.progress / run.n * 100) + '%'; pg.append(f); box.append(pg); }
    return box;
  }
  const cl = classify(res, history, legalCounts(history));
  box.append(summary(mk, cl, names));
  box.append(graph(mk, res, VIEW.get(id) ?? history.length, onPick));
  return box;
}
function startReview(id, history, redraw) {
  if (REVIEW.has(id)) return;
  REVIEW.set(id, { progress: 0, n: history.length + 1 });
  redraw();
  engine({ type: 'review', history, ms: history.length > 80 ? 180 : 260 }, (i, n) => { REVIEW.set(id, { progress: i, n }); if (i % 4 === 0 || i === n) redraw(); }, 'review')
    .then(d => { REVIEW.delete(id); if (Array.isArray(d?.res)) store(id, history, d.res); else H.C.toast('Spielbericht hat nicht geklappt'); redraw(); });
}
// Pfeil für den besseren Zug beim Nachspielen (nur bei Ungenau, Fehler, Patzer)
function betterArrow(id, history, ply) {
  if (!ply) return null;
  const res = reviewCached(id, history); if (!res) return null;
  const cls = classesFor(id, history)?.[ply - 1];
  const best = res[ply - 1]?.best;
  if (!best || !['inacc', 'mist', 'blund'].includes(cls)) return null;
  return { arrows: [[sqIndex(best.slice(0, 2)), sqIndex(best.slice(2, 4)), 'b']] };
}

/* ---------- Rechnen im Hintergrund (Web Worker) ---------- */
// Zwei Worker: „play“ für Züge, Tipps und Bewertungen, „review“ für den langen Spielbericht (blockiert dann nichts)
const WK = { play: null, review: null };
let wid = 0;
const PEND = new Map();
function localEngine(msg) {
  return new Promise(resolve => setTimeout(() => {
    try {
      const r = replay(msg.history || []);
      if (msg.type === 'analyse') resolve({ res: analyse(r.pos, r.keys, msg.ms || 400) });
      else if (msg.type === 'review') resolve({ res: null });
      else resolve({ move: aiMove(r.pos, msg.level, r.keys) });
    } catch { resolve({}); }
  }, 30));
}
function engine(msg, onProgress, slot = 'play') {
  return new Promise(resolve => {
    const id = ++wid;
    let t = null;
    const done = d => { clearTimeout(t); PEND.delete(id); resolve(d); };
    PEND.set(id, { done, onProgress });
    try {
      if (!WK[slot]) {
        const w = new Worker(new URL('./chess-ai-worker.js', import.meta.url), { type: 'module' });
        w.onmessage = e => {
          const d = e.data, p = PEND.get(d?.id); if (!p) return;
          if (d.progress != null && d.res === undefined && d.move === undefined) { p.onProgress?.(d.progress, d.n); return; }
          p.done(d);
        };
        w.onerror = () => { WK[slot] = null; for (const [, p] of PEND) localEngine(msg).then(p.done); };
        WK[slot] = w;
      }
      // Sicherheitsnetz: hängt der Worker, rechnet die Seite selbst (Spielbericht darf lange dauern)
      if (slot === 'play') t = setTimeout(() => { WK.play?.terminate(); WK.play = null; localEngine(msg).then(done); }, 15000);
      WK[slot].postMessage({ id, ...msg });
    } catch { WK[slot] = null; localEngine(msg).then(done); }
  });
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
// Einladung (migration-41): im Privatchat und bei Revanchen steht die eingeladene Person schon in player_o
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
// Haben beide schon gezogen? Vorher ist „Aufgeben“ ein Abbruch ohne Wertung (migration-41)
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
  const hist = g.history || [], total = hist.length;
  const over = g.status === 'won' || g.status === 'draw' || (g.status === 'cancelled' && total > 0);
  // im Vollbild kann man die Partie nachspielen (auch während sie läuft); gezogen wird nur in der aktuellen Stellung
  const ply = big ? Math.min(VIEW.get(g.id) ?? total, total) : total, viewing = ply < total;
  let bpos = pos, blast = last;
  if (viewing) { const v = viewOf(hist, ply); bpos = v.pos; blast = v.last; }
  const redraw = () => H.redraw(g.id);
  const board = interactiveBoard(g.id, {
    pos: bpos, flip, me: myPc, enabled: my && !viewing, last: blast, onMove: (f, t, pr) => H.act.move(g.id, f, t, pr),
    premove: mine && g.status === 'active' && !H.isMyTurn(g) && !C.isBanned(), locked: viewing,
    view: big ? 'big' : 'card', sig: viewing ? 'v' + ply : String(total), san: rp.sans[ply - 1], over: over && !viewing,
    marks: big && over ? betterArrow(g.id, hist, ply) : null,
  });
  if (big) {
    const gear = H.btn('icon cs-gear', null, () => { PREFS_OPEN.has('big') ? PREFS_OPEN.delete('big') : PREFS_OPEN.add('big'); redraw(); });
    gear.append(gearIco()); gear.title = 'Brett einstellen'; gear.setAttribute('aria-label', 'Brett einstellen'); gear.setAttribute('aria-expanded', String(PREFS_OPEN.has('big')));
    head.append(gear);
    const brow = mk('div', 'cs-brow');
    if (over && total) brow.append(evalBar(evalFor(g.id, hist, ply, redraw), flip));
    brow.append(board);
    slot.replaceChildren(head);
    if (PREFS_OPEN.has('big')) slot.append(F.prefsPanel(mk, H.btn, redraw));
    slot.append(pill(g, top, diff, true, rp), brow, pill(g, bottom, diff, true, rp));
  } else {
    pl.append(pill(g, 1, diff), mk('span', 'gm-vs', 'gegen'), pill(g, 2, diff));
    slot.replaceChildren(head, pl, board);
  }
  // letzter Zug / Zugliste
  if (big) {
    const pick = v => { if (v >= total) VIEW.delete(g.id); else VIEW.set(g.id, v); redraw(); };
    if (total) slot.append(navBar(g.id, total, redraw));
    slot.append(moveListEl(rp.sans, { cur: ply, onPick: total ? pick : null, cls: over ? classesFor(g.id, hist) : null }));
    if (over && total >= 4) slot.append(reviewBlock(g.id, hist, { 1: H.name(g.player_x), 2: H.name(g.player_o) }, redraw, pick));
  } else if (rp.sans.length) {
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

const PREFS_OPEN = new Set();
function gearIco() {
  const s = document.createElementNS(SVG, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ico');
  s.innerHTML = '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>';
  return s;
}

/* ---------- Gegen den Computer (nur auf diesem Gerät) ---------- */
// Acht Computergegner mit Namen. Die Elo-Angaben sind grobe Schätzungen (Suchtiefe, Bedenkzeit, Zufall und gelegentliche
// Patzer, siehe BOT_CFG in chess-rules.js). Ältere Stände mit easy/medium/hard zeigen Lotta, Mia und Viktor.
export const BOTS = [
  { id: 'b1', name: 'Emil', elo: 400, ico: '🐣', col: '#F4B740', txt: 'Lernt gerade, wie die Figuren ziehen.', hi: 'Hallo! Ich weiß schon fast, wie der Springer hüpft.', win: 'Huch, ich hab gewonnen? Wie ist das passiert?', lose: 'Gut gespielt! Ich übe weiter.' },
  { id: 'b2', name: 'Lotta', elo: 700, ico: '🐢', col: '#4FB477', txt: 'Gemütlich, übersieht aber manches.', hi: 'Ganz in Ruhe. Schach ist kein Wettrennen.', win: 'Langsam, aber gewonnen!', lose: 'Du warst schneller im Kopf. Glückwunsch!' },
  { id: 'b3', name: 'Ben', elo: 1000, ico: '🦊', col: '#E8743B', txt: 'Mag Fallen, schaut nicht immer genau hin.', hi: 'Pass auf deine Figuren auf, ich bin listig.', win: 'Meine Falle hat zugeschnappt!', lose: 'Du bist meiner Falle entwischt. Stark!' },
  { id: 'b4', name: 'Mia', elo: 1200, ico: '🦉', col: '#8C6BC8', txt: 'Solide und ruhig, macht wenige grobe Fehler.', hi: 'Lass uns eine schöne Partie spielen.', win: 'Danke für die Partie! Diesmal hatte ich mehr Glück.', lose: 'Sehr gut gespielt. Du hast es dir verdient.' },
  { id: 'b5', name: 'Jonas', elo: 1400, ico: '🐺', col: '#5B7A99', txt: 'Spielt auf Angriff und rechnet weiter voraus.', hi: 'Ich greife gern an. Bist du bereit?', win: 'Angriff geglückt!', lose: 'Deine Verteidigung hat gehalten. Respekt!' },
  { id: 'b6', name: 'Frida', elo: 1600, ico: '🦅', col: '#C0504D', txt: 'Sieht Taktik von weit oben.', hi: 'Von hier oben sehe ich jede Gabel.', win: 'Taktik entscheidet. Nochmal?', lose: 'Wow, das hätte ich nicht gedacht!' },
  { id: 'b7', name: 'Viktor', elo: 1800, ico: '🐻', col: '#7A5A3A', txt: 'Stark und geduldig, verzeiht wenig.', hi: 'Ich habe Zeit. Viel Zeit.', win: 'Geduld zahlt sich aus.', lose: 'Beeindruckend. Du hast mich bezwungen.' },
  { id: 'b8', name: 'Greta', elo: 2000, ico: '🐉', col: '#2E8B8B', txt: 'Der stärkste Computer hier. Rechnet sehr tief.', hi: 'Willkommen. Zeig mir, was du kannst.', win: 'Ein guter Versuch. Komm wieder.', lose: 'Unglaublich! Du hast den Drachen besiegt!' },
];
const OLD = { easy: 'b2', medium: 'b4', hard: 'b7' };
export const botOf = level => BOTS.find(b => b.id === (OLD[level] || level)) || BOTS[3];
export const botLabel = level => { const b = botOf(level); return `${b.name} (ca. ${b.elo})`; };
function botAvatar(b, cls = '') {
  const a = mk('span', 'cs-bot-av' + (cls ? ' ' + cls : ''), b.ico); a.style.setProperty('--bc', b.col); a.setAttribute('aria-hidden', 'true');
  return a;
}
// Auswahl des Gegners. opts: { pick(id), stats(kind, id), back(), fsBtn(), current }
export function drawBotPick(wrap, opts) {
  const top = mk('div', 'gm-aitop');
  const back = H.btn('icon acc', null, opts.back); back.append(H.C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, 'Schach gegen den Computer'), mk('small', null, 'Wähle deinen Gegner'));
  top.append(back, tt, opts.fsBtn());
  const grid = mk('div', 'cs-bots');
  BOTS.forEach(b => {
    const st = opts.stats('chess', b.id);
    const c = H.btn('cs-bot' + (opts.current && botOf(opts.current).id === b.id ? ' on' : ''), null, () => opts.pick(b.id));
    const t = mk('div', 'grow');
    t.append(mk('b', null, b.name), mk('small', 'cs-bot-elo', `ca. ${b.elo} Elo`), mk('small', 'cs-bot-txt', b.txt));
    c.append(botAvatar(b), t);
    if (st.w + st.l + st.d) c.append(mk('small', 'cs-bot-st', `${st.w} S · ${st.l} N · ${st.d} R`));
    c.setAttribute('aria-label', `${b.name}, ungefähr ${b.elo} Elo. ${b.txt}`);
    grid.append(c);
  });
  wrap.append(top, mk('p', 'hint cs-bots-hint', 'Die Farbe wechselt jede Partie. Ergebnisse werden nur auf diesem Gerät gezählt.'), grid);
}

// Zustand in localStorage (games_ai_cur): { kind: 'chess', level (b1–b8), humanFirst, history: [], status, reason, hints, undos }
// humanFirst = Du spielst Weiß. Die Farbe wechselt jede Partie.
let thinking = false;
const think = (history, level) => engine({ history, level }).then(d => d?.move ?? null);
export const validAi = x => x && x.kind === 'chess' && Array.isArray(x.history);
export function newAi(level, prev) {
  const humanFirst = prev && prev.kind === 'chess' ? !prev.humanFirst : true;
  // gid: Kennung der Partie, damit ein Zug, den der Computer noch für eine alte Partie gerechnet hat, nicht in der neuen landet
  return { kind: 'chess', level: botOf(level).id, humanFirst, history: [], status: 'active', reason: null, hints: 0, undos: 0,
           gid: Date.now().toString(36) + Math.random().toString(36).slice(2, 7) };
}
function aiResult(st) {
  const r = replay(st.history);
  const o = outcome(r.pos, r.keys);
  return { r, o };
}
const HINT = { gid: null, len: -1, best: null, busy: false };
// opts: { load(), save(st), addStat(kind, level, 'w'|'l'|'d'), stats(kind, level), back(), restart(level), pick(), redraw(), fsBtn() }
export function drawAi(wrap, st, opts) {
  const human = st.humanFirst ? 1 : 2, bot = botOf(st.level);
  const { r } = aiResult(st);
  const total = st.history.length, over = st.status !== 'active';
  const ply = Math.min(VIEW.get('ai') ?? total, total), viewing = ply < total;
  const pos = r.pos, myTurn = st.status === 'active' && pos.turn === human && !thinking;
  const top = mk('div', 'gm-aitop');
  const back = H.btn('icon acc', null, opts.back); back.append(H.C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, 'Schach'), mk('small', null, `Gegen ${bot.name} (ca. ${bot.elo}) · Du spielst ${human === 1 ? 'Weiß' : 'Schwarz'}`));
  const gear = H.btn('icon cs-gear', null, () => { PREFS_OPEN.has('ai') ? PREFS_OPEN.delete('ai') : PREFS_OPEN.add('ai'); opts.redraw(); });
  gear.append(gearIco()); gear.title = 'Brett einstellen'; gear.setAttribute('aria-label', 'Brett einstellen'); gear.setAttribute('aria-expanded', String(PREFS_OPEN.has('ai')));
  top.append(back, tt, gear, opts.fsBtn());
  const won = st.status === 'won' && st.winner === 'me';
  const chk = inCheck(pos);
  const txt = st.status === 'draw' ? 'Remis · ' + (REASON[st.reason] || '')
    : st.status === 'won' ? (st.reason === 'resign' ? 'Aufgegeben' : won ? 'Schachmatt! Du hast gewonnen 🎉' : `Schachmatt · ${bot.name} hat gewonnen`)
    : pos.turn === human ? (chk ? 'Schach! Du bist dran' : 'Du bist dran') : `${bot.name} denkt…`;
  const stEl = mk('div', 'gm-big-st' + (won ? ' good' : myTurn ? ' turn' : ''), txt);
  stEl.setAttribute('aria-live', 'polite');
  // gezeigte Stellung (beim Nachspielen eine frühere)
  let bpos = pos, blast = r.last ? { from: r.last.from, to: r.last.to } : null;
  if (viewing) { const v = viewOf(st.history, ply); bpos = v.pos; blast = v.last; }
  const diff = material(bpos.b);
  const capt = viewing ? replay(st.history.slice(0, ply)).captured : r.captured;
  const side = (pc, label, b) => {
    const w = mk('div', 'cs-side');
    const p = mk('span', 'gm-pp cs-pp' + (st.status === 'active' && pos.turn === pc && !viewing ? ' on' : ''));
    if (b) p.append(botAvatar(b, 'sm')); else p.append(pieceEl(pc === 1 ? 6 : 12, 'cs-pk'));
    p.append(mk('span', 'gm-pn', label));
    if (b) p.append(mk('span', 'cs-pelo', String(b.elo)));
    const adv = pc === 1 ? diff : -diff; if (adv > 0) p.append(mk('span', 'cs-adv', '+' + adv));
    w.append(p, capturedEl(capt[pc]));
    return w;
  };
  // Tipp: bester Zug als grüner Pfeil, bis gezogen wird
  const hint = HINT.gid === st.gid && HINT.len === total && HINT.best && !viewing ? { arrows: [[sqIndex(HINT.best.slice(0, 2)), sqIndex(HINT.best.slice(2, 4)), 'g']] } : null;
  const marks = viewing || over ? betterArrow('ai:' + st.gid, st.history, ply) : hint;
  const board = interactiveBoard('ai', {
    pos: viewing ? bpos : pos, flip: human === 2, me: human, enabled: myTurn && !viewing, last: blast, locked: viewing,
    premove: st.status === 'active' && pos.turn !== human && !viewing, view: 'ai', sig: viewing ? 'v' + ply : st.gid + ':' + total,
    san: r.sans[ply - 1], over: over && !viewing, marks,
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
  const brow = mk('div', 'cs-brow');
  if (over && total) brow.append(evalBar(evalFor('ai:' + st.gid, st.history, ply, opts.redraw), human === 2));
  brow.append(board);
  const acts = mk('div', 'gm-acts');
  if (st.status === 'active') {
    const canUndo = st.history.length >= (human === 1 ? 2 : 3) && !thinking && pos.turn === human;
    const u = H.btn('ghost', 'Zurücknehmen', () => {
      const cur = opts.load(); if (!validAi(cur)) return;
      cur.history = cur.history.slice(0, -2); cur.undos = (cur.undos || 0) + 1; SEL.delete('ai'); clearPremove('ai'); VIEW.delete('ai'); opts.save(cur); opts.redraw();
    });
    u.disabled = !canUndo;
    const h = H.btn('ghost', HINT.busy ? 'Denke nach…' : 'Tipp', () => {
      const cur = opts.load(); if (!validAi(cur) || HINT.busy) return;
      HINT.busy = true; opts.redraw();
      engine({ type: 'analyse', history: cur.history.slice(), ms: 900 }).then(d => {
        HINT.busy = false;
        const now = opts.load();
        if (validAi(now) && now.gid === cur.gid && now.history.length === cur.history.length && d?.res?.best) {
          Object.assign(HINT, { gid: now.gid, len: now.history.length, best: d.res.best });
          now.hints = (now.hints || 0) + 1; opts.save(now);
        }
        opts.redraw();
      });
    });
    h.disabled = !myTurn || viewing || HINT.busy;
    const g = H.btn('ghost danger', 'Aufgeben', () => {
      if (!g.dataset.sure) { g.dataset.sure = '1'; g.textContent = 'Wirklich aufgeben?'; setTimeout(() => { if (g.isConnected) { delete g.dataset.sure; g.textContent = 'Aufgeben'; } }, 3500); return; }
      const cur = opts.load(); if (!validAi(cur) || cur.status !== 'active') return;
      cur.status = 'won'; cur.reason = 'resign'; cur.winner = 'ai'; opts.addStat('chess', cur.level, 'l'); opts.save(cur); opts.redraw();
    });
    acts.append(h, u, g);
  } else acts.append(H.btn('gold', 'Nochmal', () => opts.restart(st.level)), H.btn('ghost', 'Anderer Gegner', opts.pick));
  // Sprechblase des Computers
  const say = mk('div', 'cs-say');
  say.append(botAvatar(bot, 'sm'), mk('span', null, over ? (st.reason === 'resign' || st.winner === 'ai' ? bot.win : won ? bot.lose : 'Remis. Das war knapp!') : total < 2 ? bot.hi : HINT.best && HINT.len === total ? 'Ein Tipp? Na gut …' : thinking ? 'Hmm …' : bot.hi));
  const s = opts.stats('chess', st.level);
  const score = mk('div', 'gm-own');
  [['Siege', s.w], ['Niederlagen', s.l], ['Remis', s.d]].forEach(([l, v]) => { const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); score.append(c); });
  const game = mk('div', 'cs-aigame');
  const boardCol = mk('div', 'cs-col');
  boardCol.append(side(human === 1 ? 2 : 1, bot.name, bot), brow, side(human, 'Du'));
  const infoCol = mk('div', 'cs-col cs-info-col');
  const pick = v => { if (v >= total) VIEW.delete('ai'); else VIEW.set('ai', v); opts.redraw(); };
  infoCol.append(say, stEl);
  if (total) infoCol.append(navBar('ai', total, opts.redraw));
  infoCol.append(moveListEl(r.sans, { cur: ply, onPick: total ? pick : null, cls: over ? classesFor('ai:' + st.gid, st.history) : null }), acts);
  if (over && total >= 4) infoCol.append(reviewBlock('ai:' + st.gid, st.history, human === 1 ? { 1: 'Du', 2: bot.name } : { 1: bot.name, 2: 'Du' }, opts.redraw, pick));
  if (st.hints || st.undos) infoCol.append(mk('small', 'hint', [st.hints ? `${st.hints} ${st.hints === 1 ? 'Tipp' : 'Tipps'}` : '', st.undos ? `${st.undos}× zurückgenommen` : ''].filter(Boolean).join(' · ')));
  game.append(boardCol, infoCol);
  wrap.append(top);
  if (PREFS_OPEN.has('ai')) wrap.append(F.prefsPanel(mk, H.btn, opts.redraw));
  const other = H.btn('ghost cs-other', 'Gegner wechseln', opts.pick);
  wrap.append(game, score, other);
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
  // schwache Gegner „denken“ kurz, damit es natürlich wirkt
  await new Promise(r => setTimeout(r, Math.max(0, 450 - (Date.now() - t0))));
  thinking = false;
  const cur = opts.load();
  if (!validAi(cur) || cur.status !== 'active' || cur.gid !== gid || cur.history.length !== len) return opts.redraw();
  if (mv) { cur.history.push(mv); finish(cur, opts); opts.save(cur); }
  opts.redraw();
}
export const isThinking = () => thinking;
