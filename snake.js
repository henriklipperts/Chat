// Snake: Solo-Spiel im Tab „Spiele“ (von games.js erst beim Öffnen geladen).
// Gespielt wird nur auf diesem Gerät. Nach jeder Runde mit Punkten gehen Punkte und Dauer an die Datenbank
// (snake_submit, migration-31.sql); daraus entstehen die Snake-Bestenliste und die Kategorie „Snake“ in der Rangliste.
// Steuerung: Wischen auf dem Spielfeld, Pfeil-Knöpfe darunter, Pfeiltasten oder WASD. Leertaste/P = Pause.
// Die Spielregeln (newGame, turn, step) brauchen kein DOM und werden in tests/unit/snake.test.mjs geprüft.

export const COLS = 18, ROWS = 18;
export const MAX_SCORE = COLS * ROWS - 3;
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };

/* ---------- Regeln ---------- */
// Geschwindigkeit: 150 ms pro Schritt, mit jedem Apfel etwas schneller, nie unter 70 ms
export const tickMs = score => Math.max(70, 150 - score * 2.5);

export function newGame(rnd = Math.random) {
  const y = ROWS >> 1;
  const g = { snake: [[5, y], [4, y], [3, y]], dir: 'right', queue: [], food: null, score: 0, over: false, steps: 0 };
  g.food = placeFood(g, rnd);
  return g;
}
export function placeFood(g, rnd = Math.random) {
  const used = new Set(g.snake.map(([x, y]) => y * COLS + x));
  const free = [];
  for (let i = 0; i < COLS * ROWS; i++) if (!used.has(i)) free.push(i);
  if (!free.length) return null;
  const i = free[Math.floor(rnd() * free.length)];
  return [i % COLS, Math.floor(i / COLS)];
}
// Richtungswunsch merken (höchstens 3 im Voraus, damit schnelle Mehrfach-Wischer nicht verloren gehen). Umkehren geht nicht.
export const QUEUE = 3;
export function turn(g, d) {
  if (!DIRS[d] || g.over) return false;
  // im Halt vor der Wand: verboten ist nur die Richtung in die Wand (g.dir) und das Umkehren gegen die echte Laufrichtung
  if (g.stall && !g.queue.length) {
    if (d === g.dir || d === OPP[heading(g)]) return false;
    g.queue.push(d); return true;
  }
  const last = g.queue.length ? g.queue[g.queue.length - 1] : g.dir;
  if (d === last || d === OPP[last] || g.queue.length >= QUEUE) return false;
  g.queue.push(d);
  return true;
}
// Richtung vom zweiten Glied zum Kopf
function heading(g) {
  const [hx, hy] = g.snake[0], [bx, by] = g.snake[1] || [hx - 1, hy];
  return hx > bx ? 'right' : hx < bx ? 'left' : hy > by ? 'down' : 'up';
}
// Ein Schritt. Rückgabe: 'eat' | 'die' | 'win' | 'move' | 'stall'
// Halt vor dem Aufprall ('stall'): Würde der Schritt in die Wand oder in den Körper führen, bleibt die Schlange einen Schritt
// lang stehen, statt sofort zu sterben. Grund: Auf dem Bildschirm gleitet der Kopf erst während des Schritts in sein Feld
// (siehe draw()); ohne Halt wäre die Runde genau in dem Moment vorbei, in dem man den Kopf im Randfeld ankommen sieht, und es
// bliebe keine Zeit zum Abbiegen. So hat man wie vor dem flüssigen Zeichnen einen ganzen Schritt Zeit. Kommt im Halt eine
// Kurve, geht es sofort weiter (press()); sonst ist beim nächsten Schritt Schluss.
export function step(g, rnd = Math.random) {
  if (g.over) return 'die';
  // Stand vor dem Schritt merken, damit lateTurn() ihn gleich nach dem Schritt noch in eine andere Richtung lenken kann
  const prev = { snake: g.snake.slice(), dir: g.dir, steps: g.steps };
  g.prev = null;
  if (g.queue.length) g.dir = g.queue.shift();
  const [dx, dy] = DIRS[g.dir], [hx, hy] = g.snake[0];
  const nx = hx + dx, ny = hy + dy;
  const eat = g.food && nx === g.food[0] && ny === g.food[1];
  // der Schwanz rückt weiter, außer beim Fressen: dorthin darf der Kopf also
  const body = eat ? g.snake : g.snake.slice(0, -1);
  if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || body.some(([x, y]) => x === nx && y === ny)) {
    if (!g.stall) { g.stall = true; return 'stall'; }
    g.steps++; g.over = true; return 'die';
  }
  g.stall = false;
  g.steps++;
  g.snake.unshift([nx, ny]);
  if (!eat) { g.snake.pop(); if (prev.dir === g.dir) g.prev = prev; return 'move'; }
  g.score++;
  g.food = placeFood(g, rnd);
  if (!g.food) { g.over = true; return 'win'; }
  return 'eat';
}

// Späte Kurve: Kommt ein Richtungswunsch kurz nach einem geraden Schritt (der Kopf ist auf dem Bildschirm noch nicht
// im neuen Feld angekommen), wird dieser Schritt zurückgenommen und gleich in die neue Richtung gemacht.
// So biegt die Schlange dort ab, wo man sie gerade sieht, statt erst ein Feld später. Erlaubt nur nach einem geraden
// Schritt ohne Fressen und ohne wartende Wünsche; Umkehren geht weiterhin nicht. Rückgabe wie step() oder null.
export function lateTurn(g, d, rnd = Math.random) {
  const p = g.prev;
  if (!p || g.over || g.queue.length || !DIRS[d] || d === p.dir || d === OPP[p.dir]) return null;
  g.snake = p.snake; g.steps = p.steps; g.dir = p.dir; g.prev = null;
  g.queue.push(d);
  return step(g, rnd);
}

/* ---------- Anzeige ---------- */
let C = null, H = null;           // Hilfen aus app.js / games.js
let S = null;                     // laufende Ansicht
const BEST_KEY = 'snake_best';

let cssP = null;
function loadCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="snake.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'snake.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

export const localBest = ctx => Number((ctx || C)?.lsGet(BEST_KEY, '0')) || 0;

// Snake in wrap zeichnen. h: { btn, back(), fail(err) }
export async function mount(ctx, wrap, h) {
  C = ctx; H = h;
  unmount();
  await loadCss();
  const mk = (...a) => C.mk(...a);
  const st = { g: newGame(), mode: 'ready', t0: 0, played: 0, acc: 0, last: 0, raf: 0, sent: false, best: localBest() };
  S = st;

  const top = mk('div', 'gm-aitop');
  const back = H.btn('icon acc', null, () => H.back()); back.append(C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, 'Snake'), mk('small', null, 'Friss Äpfel, aber nicht dich selbst'));
  const pauseB = H.btn('icon sn-pause', null, () => st.mode === 'run' ? pause() : st.mode === 'pause' ? resume() : null);
  pauseB.setAttribute('aria-label', 'Pause'); pauseB.textContent = '⏸';
  top.append(back, tt, pauseB, ...(H.fsBtn ? [H.fsBtn()] : []));

  const score = mk('div', 'sn-score');
  const sNow = mk('div', 'gm-stat'), sBest = mk('div', 'gm-stat');
  sNow.append(mk('b', 'sn-now', '0'), mk('small', null, 'Punkte'));
  sBest.append(mk('b', 'sn-best', String(st.best)), mk('small', null, 'Bestwert'));
  score.append(sNow, sBest);

  const board = mk('div', 'sn-board');
  board.setAttribute('role', 'application');
  board.setAttribute('aria-label', 'Snake-Spielfeld. Wischen oder Pfeiltasten zum Lenken.');
  const cv = document.createElement('canvas'); cv.className = 'sn-cv';
  const ov = mk('div', 'sn-ov');
  board.append(cv, ov);

  const pad = mk('div', 'sn-pad'); pad.setAttribute('aria-label', 'Steuerung');
  [['up', '▲', 'Hoch'], ['left', '◀', 'Links'], ['right', '▶', 'Rechts'], ['down', '▼', 'Runter']].forEach(([d, t, l]) => {
    const b = mk('button', 'sn-key sn-' + d, t); b.type = 'button'; b.setAttribute('aria-label', l); b.dataset.d = d;
    // pointerdown statt click: reagiert sofort, auch bei schnellem Tippen
    b.addEventListener('pointerdown', e => { e.preventDefault(); press(d); });
    b.addEventListener('click', e => { if (e.detail === 0) press(d); });   // Tastatur/Screenreader
    pad.append(b);
  });

  const hint = mk('p', 'hint sn-hint', 'Jeder Apfel bringt 1 Punkt, mit jedem wird die Schlange schneller. Dein bester Lauf zählt in der Rangliste.');
  wrap.append(top, score, board, pad, hint);
  st.el = { wrap, cv, ov, board, now: sNow.querySelector('b'), best: sBest.querySelector('b'), pauseB, hint };

  // Wischen: lenkt schon während der Finger sich bewegt (ab 12 px, nicht erst beim Loslassen); danach neu ansetzen,
  // damit man im selben Wisch weiterlenken kann. touch-action:none (snake.css) und preventDefault auf touchmove
  // verhindern, dass der Browser die Bewegung zum Scrollen oder Zoomen nimmt.
  let sw = null;
  board.addEventListener('touchmove', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  board.addEventListener('pointerdown', e => { sw = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false }; try { board.setPointerCapture(e.pointerId); } catch {} });
  board.addEventListener('pointermove', e => {
    if (!sw || e.pointerId !== sw.id) return;
    const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_PX) return;
    const d = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    sw.x = e.clientX; sw.y = e.clientY; sw.moved = true;
    press(d);
  });
  const endSw = e => { if (sw && e.pointerId === sw.id && !sw.moved && e.type === 'pointerup') tap(); sw = null; };
  board.addEventListener('pointerup', endSw);
  board.addEventListener('pointercancel', endSw);

  st.onKey = e => {
    if (S !== st || !st.el.wrap.isConnected || document.body.dataset.tab !== 'games') return;
    if (e.target?.closest?.('input,textarea,select,[contenteditable]') || document.querySelector('#modal:not(.hidden)')) return;
    const k = e.key.toLowerCase();
    const d = { arrowup: 'up', w: 'up', arrowdown: 'down', s: 'down', arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' }[k];
    if (d) { e.preventDefault(); press(d); return; }
    if (k === ' ' || k === 'p') { e.preventDefault(); if (st.mode === 'run') pause(); else tap(); return; }
    if (k === 'enter' && st.mode !== 'run') { e.preventDefault(); tap(); }
  };
  document.addEventListener('keydown', st.onKey);
  st.onVis = () => { if (document.hidden) pause(); };
  document.addEventListener('visibilitychange', st.onVis);
  st.ro = new ResizeObserver(es => { const r = es[es.length - 1]?.contentRect; measure(r?.width, r?.height); draw(); });
  st.ro.observe(board);
  // hell/dunkel umgeschaltet: Farben neu lesen
  st.mo = new MutationObserver(() => { paint(); draw(); });
  st.mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  overlay();
  draw();
}

export function unmount() {
  const st = S; if (!st) return;
  cancelAnimationFrame(st.raf);
  document.removeEventListener('keydown', st.onKey);
  document.removeEventListener('visibilitychange', st.onVis);
  st.ro?.disconnect(); st.mo?.disconnect();
  if (st.mode === 'run' || st.mode === 'pause') finish(st);   // abgebrochene Runde zählt mit ihren Punkten
  S = null;
}
// Tab verlassen: anhalten
export function hide() { if (S?.mode === 'run') pause(); }

const SWIPE_PX = 12;
// Bis zu diesem Anteil eines Schritts darf eine Kurve den eben gemachten Schritt noch umlenken (lateTurn):
// bis zur Hälfte ist der Kopf auf dem Bildschirm noch nicht im neuen Feld
const LATE = .5;
function press(d) {
  const st = S; if (!st) return;
  if (st.mode === 'ready' || st.mode === 'over') { start(); turn(st.g, d); return; }
  if (st.mode === 'pause') resume();
  // Halt vor der Wand/dem Körper: eine erlaubte Kurve sofort ausführen, nicht erst am Ende des Schritts
  if (st.g.stall) {
    if (!turn(st.g, d)) return;
    st.acc = 0;
    const tl = st.g.snake[st.g.snake.length - 1], r = step(st.g);
    if (after(r, tl)) { gameOver(r); return; }
    draw(); return;
  }
  if (st.acc < tickMs(st.g.score) * LATE) {
    const tl = st.pt, r = lateTurn(st.g, d);
    if (r) {
      if (after(r, tl)) { gameOver(r); return; }
      draw(); return;
    }
  }
  turn(st.g, d);
}
// Ergebnis eines Schritts anzeigen; true = Runde vorbei. tl = Schwanzende vor dem Schritt
function after(r, tl) {
  const st = S;
  if (r === 'move') st.pt = tl; else if (r === 'eat') st.pt = null;   // beim Fressen bleibt der Schwanz stehen
  if (r === 'eat') { st.el.now.textContent = String(st.g.score); buzz(8); }
  return r === 'die' || r === 'win';
}
function tap() {
  const st = S; if (!st) return;
  if (st.mode === 'ready' || st.mode === 'over') start();
  else if (st.mode === 'pause') resume();
}
function start() {
  const st = S;
  st.g = newGame(); st.mode = 'run'; st.played = 0; st.sent = false;
  st.last = performance.now(); st.acc = 0; st.pt = null;
  st.el.now.textContent = '0';
  overlay(); loop();
}
function pause() {
  const st = S; if (!st || st.mode !== 'run') return;
  st.played += performance.now() - st.last;
  st.mode = 'pause'; cancelAnimationFrame(st.raf); overlay(); draw();
}
function resume() {
  const st = S; if (!st || st.mode !== 'pause') return;
  st.mode = 'run'; st.last = performance.now(); overlay(); loop();   // st.acc bleibt: es geht genau dort weiter
}
function loop() {
  const st = S;
  cancelAnimationFrame(st.raf);
  const frame = now => {
    if (S !== st || st.mode !== 'run') return;
    const dt = Math.min(now - st.last, 250); st.last = now;
    st.played += dt; st.acc += dt;
    let r = null;
    // feste Schritte (auch wenn ein Bild ausfällt), höchstens 3 auf einmal
    for (let n = 0; n < 3 && st.acc >= tickMs(st.g.score); n++) {
      st.acc -= tickMs(st.g.score);
      const tl = st.g.snake[st.g.snake.length - 1];
      r = step(st.g);
      if (after(r, tl)) break;
    }
    if (r === 'die' || r === 'win') { gameOver(r); return; }
    draw(now);
    st.raf = requestAnimationFrame(frame);
  };
  st.raf = requestAnimationFrame(frame);
}
function buzz(ms) { if (navigator.vibrate) try { navigator.vibrate(ms); } catch {} }

function gameOver(r) {
  const st = S;
  st.mode = 'over'; buzz(r === 'win' ? [20, 40, 20] : 40);
  const rec = st.g.score > st.best;
  if (rec) { st.best = st.g.score; C.lsSet(BEST_KEY, String(st.best)); st.el.best.textContent = String(st.best); }
  st.record = rec && st.g.score > 0;
  overlay(); draw();
  finish(st);
}
// Runde an die Datenbank schicken (einmal pro Runde, nur mit Punkten)
async function finish(st) {
  if (st.sent || st.g.score < 1) return;
  st.sent = true;
  const score = st.g.score, ms = Math.max(Math.round(st.played), score * 70);
  const { data, error } = await C.sb.rpc('snake_submit', { p_score: score, p_ms: ms });
  if (error) {
    if (/snake_submit|schema cache|function/i.test(error.message || '')) {
      if (S === st) st.el.hint.textContent = 'Der Bestwert wird nur auf diesem Gerät gespeichert, bis die Rangliste für Snake eingerichtet ist (migration-31.sql fehlt).';
    } else H.fail(error);
    return;
  }
  const best = Number(data?.best) || 0;
  if (best > localBest()) C.lsSet(BEST_KEY, String(best));
  if (S === st && best > st.best) { st.best = best; st.el.best.textContent = String(best); }
  H.saved?.();
}

function overlay() {
  const st = S, ov = st.el.ov, mk = (...a) => C.mk(...a);
  ov.replaceChildren();
  ov.hidden = st.mode === 'run';
  st.el.pauseB.disabled = st.mode !== 'run' && st.mode !== 'pause';
  st.el.pauseB.textContent = st.mode === 'pause' ? '▶' : '⏸';
  st.el.pauseB.setAttribute('aria-label', st.mode === 'pause' ? 'Weiter' : 'Pause');
  if (st.mode === 'run') return;
  const box = mk('div', 'sn-ovbox');
  box.setAttribute('aria-live', 'polite');
  if (st.mode === 'ready') box.append(mk('div', 'sn-big', '🐍'), mk('b', null, 'Bereit?'), mk('small', null, 'Tippen, wischen oder Pfeiltaste zum Starten'));
  if (st.mode === 'pause') box.append(mk('b', null, 'Pause'), mk('small', null, 'Tippen zum Weiterspielen'));
  if (st.mode === 'over') {
    const won = st.g.score >= MAX_SCORE;
    box.append(mk('div', 'sn-big', won ? '🏆' : st.record ? '🎉' : '💥'),
      mk('b', null, won ? 'Alles gefressen!' : st.record ? 'Neuer Bestwert!' : 'Vorbei!'),
      mk('small', null, `${st.g.score} ${st.g.score === 1 ? 'Punkt' : 'Punkte'}`));
    const again = H.btn('gold sm sn-again', 'Nochmal', () => start());
    box.append(again);
  }
  ov.append(box);
}

// Zeichnen
// Flüssig: Die Regeln laufen weiter in festen Schritten (tickMs), gezeichnet wird aber jedes Bild (requestAnimationFrame).
// Kopf und Schwanz gleiten dabei zwischen den Feldern: t = Anteil des laufenden Schritts (0..1). Der Kopf liegt zwischen
// dem vorigen Feld (snake[1]) und dem aktuellen (snake[0]), der Schwanz zwischen dem eben verlassenen Feld (st.pt) und dem letzten Glied.
// Teures wird nur bei Größen- oder Farbwechsel gemacht: Feldgröße messen, Farben lesen, Schachbrett in ein eigenes Canvas malen,
// Farbverlauf der Schlange vorberechnen. Pro Bild: ein drawImage, wenige Pfade, keine DOM-Abfragen.
const BANDS = 24;                 // Farbstufen vom Kopf zum Schwanz
function measure(w, h) {
  const st = S; if (!st) return;
  if (!(w > 0 && h > 0)) { const r = st.el.board.getBoundingClientRect(); w = r.width; h = r.height; }
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const W = Math.max(1, Math.round(w * dpr)), Hh = Math.max(1, Math.round(h * dpr));
  const cv = st.el.cv;
  if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; st.ctx = null; }
  st.ctx ||= cv.getContext('2d', { alpha: false });
  st.v = { W, H: Hh, c: W / COLS };
  paint();
}
// Farben aus snake.css lesen (hell/dunkel) und Hintergrund vorzeichnen
function paint() {
  const st = S; if (!st?.v) return;
  const cs = getComputedStyle(st.el.board), col = n => cs.getPropertyValue(n).trim() || '#000';
  const K = { a: col('--sn-a'), b: col('--sn-b'), apple: col('--sn-apple'), leaf: col('--sn-leaf'), head: col('--sn-head'), body: col('--sn-body'), tail: col('--sn-tail') };
  K.pal = Array.from({ length: BANDS }, (_, i) => mix(K.body, K.tail, i / (BANDS - 1)));
  st.k = K;
  const { W, H: Hh, c } = st.v;
  const bg = st.bg || (st.bg = document.createElement('canvas'));
  bg.width = W; bg.height = Hh;
  const x = bg.getContext('2d', { alpha: false });
  x.fillStyle = K.a; x.fillRect(0, 0, W, Hh);
  x.fillStyle = K.b;
  for (let yy = 0; yy < ROWS; yy++) for (let xx = (yy & 1); xx < COLS; xx += 2) x.fillRect(Math.round(xx * c), Math.round(yy * c), Math.round((xx + 1) * c) - Math.round(xx * c), Math.round((yy + 1) * c) - Math.round(yy * c));
}
const near = (a, b) => a && b && Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
function draw(now = performance.now()) {
  const st = S; if (!st) return;
  if (!st.v) measure();
  const x = st.ctx; if (!x) return;
  const { W, H: Hh, c } = st.v, K = st.k, g = st.g;
  // Anteil des laufenden Schritts; ohne laufendes Spiel steht alles auf den Feldern
  // (im Halt vor der Wand steht die Schlange still)
  const t = (st.mode === 'run' || st.mode === 'pause') && !g.stall ? (g.steps ? Math.min(1, st.acc / tickMs(g.score)) : 1) : 1;
  x.drawImage(st.bg, 0, 0);
  // Apfel (neuer Apfel wächst kurz auf)
  if (g.food) {
    if (st.food !== g.food) { st.food = g.food; st.foodT = st.mode === 'run' && g.steps ? now : -1e9; }
    const k = Math.min(1, (now - st.foodT) / 160), sc = k < 1 ? .35 + .65 * (1 - (1 - k) * (1 - k)) : 1;
    const [fx, fy] = g.food, cx = (fx + .5) * c, cy = (fy + .55) * c;
    x.fillStyle = K.apple;
    x.beginPath(); x.arc(cx, cy, c * .38 * sc, 0, Math.PI * 2); x.fill();
    x.fillStyle = K.leaf;
    x.beginPath(); x.ellipse(cx + c * .12 * sc, cy - c * .4 * sc, c * .14 * sc, c * .07 * sc, -.6, 0, Math.PI * 2); x.fill();
  }
  // Schlange als dicke Linie mit runden Ecken durch die Feldmitten
  const body = g.snake, n = body.length;
  const lerp = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const head = t < 1 && near(body[1], body[0]) ? lerp(body[1], body[0], t) : body[0];
  const tail = t < 1 && near(st.pt, body[n - 1]) ? lerp(st.pt, body[n - 1], t) : body[n - 1];
  // Punkte vom Schwanz zum Kopf: Schwanzende, Glieder n-1 … 1, Kopf
  const P = st.P || (st.P = []); P.length = 0;
  P.push(tail); for (let i = n - 1; i >= 1; i--) P.push(body[i]); P.push(head);
  const segs = P.length - 1;
  // Farbstufen wechseln immer mitten in einem geraden Stück (gerade Kante statt Naht); runde Ecken über lineJoin,
  // das runde Schwanzende als Kreis, das Kopfende verdeckt der Kopf
  const X = i => (P[i][0] + .5) * c, Y = i => (P[i][1] + .5) * c;
  const bandOf = i => Math.round((segs > 1 ? 1 - i / (segs - 1) : 0) * (BANDS - 1));
  x.lineCap = 'butt'; x.lineJoin = 'round'; x.lineWidth = c * .8;
  x.fillStyle = K.pal[bandOf(0)];
  x.beginPath(); x.arc(X(0), Y(0), c * .4, 0, Math.PI * 2); x.fill();
  let band = bandOf(0);
  x.strokeStyle = K.pal[band]; x.beginPath(); x.moveTo(X(0), Y(0));
  for (let i = 0; i < segs; i++) {
    // nicht benachbarte Glieder (nur wenn Tests die Schlange versetzen) nicht verbinden
    if (Math.abs(P[i + 1][0] - P[i][0]) + Math.abs(P[i + 1][1] - P[i][1]) > 1.01) { x.moveTo(X(i + 1), Y(i + 1)); continue; }
    const b2 = bandOf(i);
    if (b2 !== band) {
      const mx = (X(i) + X(i + 1)) / 2, my = (Y(i) + Y(i + 1)) / 2;
      x.lineTo(mx, my); x.stroke();
      band = b2; x.strokeStyle = K.pal[band]; x.beginPath(); x.moveTo(mx, my);
    }
    x.lineTo(X(i + 1), Y(i + 1));
  }
  x.stroke();
  // Kopf
  const pad = c * .1, [hx, hy] = head;
  x.fillStyle = K.head;
  rr(x, hx * c + pad, hy * c + pad, c - 2 * pad, c - 2 * pad, c * .3);
  // Augen
  const d = DIRS[g.dir];
  const ex = (hx + .5) * c + d[0] * c * .14, ey = (hy + .5) * c + d[1] * c * .14;
  const px = -d[1] * c * .17, py = d[0] * c * .17;
  x.fillStyle = '#fff'; x.beginPath();
  for (const s of [1, -1]) { x.moveTo(ex + px * s + c * .11, ey + py * s); x.arc(ex + px * s, ey + py * s, c * .11, 0, Math.PI * 2); }
  x.fill();
  x.fillStyle = '#111'; x.beginPath();
  for (const s of [1, -1]) { const qx = ex + px * s + d[0] * c * .04, qy = ey + py * s + d[1] * c * .04; x.moveTo(qx + c * .055, qy); x.arc(qx, qy, c * .055, 0, Math.PI * 2); }
  x.fill();
  if (g.over && st.mode === 'over' && g.score < MAX_SCORE) {
    x.strokeStyle = K.apple; x.lineWidth = Math.max(2, c * .08);
    x.strokeRect(hx * c + pad, hy * c + pad, c - 2 * pad, c - 2 * pad);
  }
}
function rr(x, a, b, w, h, r) {
  x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r);
  x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); x.fill();
}
// zwei Farben (#rrggbb) mischen
function mix(a, b, t) {
  const p = s => { s = s.replace('#', ''); return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) || 0); };
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

// für Tests (tests/smoke/snake.mjs)
export const _state = () => S && { mode: S.mode, g: S.g, best: S.best };
