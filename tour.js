// Einführungs-Touren („Neu in der App“), wie man sie aus vielen Apps kennt: kurze Karten mit Text und Bild,
// die Schritt für Schritt durch eine neue Funktion führen und dabei Knöpfe der echten App markieren (Spotlight).
//
// Eine Tour liegt in einer eigenen Datei (z. B. tour-videos.js) und meldet sich mit registerTour() an.
// app.js lädt die Dateien aus TOUR_FILES nach dem Start und ruft runTours(): Jede Tour kommt pro Nutzer genau einmal
// (geräteübergreifend über migration-29.sql: tour_seen; fehlt die Migration, merkt sich das Gerät es im localStorage).
//
// registerTour({
//   id: 'videos-links-1',            // eindeutig; neue Version einer Tour = neue ID
//   order: 10,                       // kleinere zuerst (Videos 10, Imposter 20 …)
//   ready: ctx => true,              // optional: nur zeigen, wenn die Funktion schon da ist (z. B. Migration ausgeführt)
//   steps: [{
//     title, text,                   // Text der Karte (text darf \n enthalten)
//     art,                           // optional: HTML-String (nur fester Code, nie Nutzertext) oder Element, oben in der Karte
//     tab: 'vid',                    // optional: vorher zu diesem Tab wechseln
//     before: async ctx => {},       // optional: vorher ausführen (Chat öffnen, Menü aufklappen …)
//     target: '.sel' | ctx => el,    // optional: dieses Element markieren; ohne Ziel steht die Karte in der Mitte
//     wait: 6000,                    // so lange auf das Ziel warten (ms); kommt es nicht, Karte in der Mitte
//     action: 'click',               // optional: weiter erst, wenn das Ziel angetippt wird („Weiter“ tippt es selbst an)
//     after: async ctx => {},        // optional: nach dem Schritt (nur vorwärts)
//     place: 'auto' | 'top' | 'bottom', // Karte über oder unter dem Ziel (auto: wo mehr Platz ist)
//     next: 'Los geht’s',            // optional: Text des Weiter-Knopfs
//   }],
//   end: async (ctx, how) => {},     // optional (auch onEnd): nach Ende ('done') oder Überspringen ('skip'), z. B. Modal schließen
//   Pro Schritt außerdem skip: ctx => bool (Schritt auslassen) und back: false (kein Zurück-Knopf).
//   Ein Klick-Schritt zählt auch, wenn innerhalb des Ziels getippt wird. ready wird bei jedem Startversuch neu gefragt.
// })
//
// Wann nicht: solange die Zustimmung (legal.js), eine Frage vom Admin (fragen.js), ein Anruf (calls.js) oder ein
// Sheet (#modal) offen ist, startet keine Tour. Kommt so etwas während einer Tour dazu (Anruf, Frage), wird die Tour
// ausgeblendet und läuft danach weiter.

let C = null;
const TOURS = new Map();
const T = { run: null, seen: null, seenP: null, srv: true, running: false, queueP: null };
const LS = () => 'tour-seen:' + (C?.me()?.id || '-');

export function initTour(ctx) { C = ctx; }
export function registerTour(def) {
  if (!def?.id || !Array.isArray(def.steps) || !def.steps.length) return;
  TOURS.set(def.id, { order: 50, ...def });
}
export const tours = () => [...TOURS.values()].sort((a, b) => a.order - b.order);
export const isRunning = () => !!T.run;

/* ---------- Schon gesehen ---------- */
const missing = e => /PGRST202|tour_seen|could not find|does not exist|42883|42P01/i.test((e?.code || '') + ' ' + (e?.message || ''));
function localSeen() { try { return new Set(JSON.parse(localStorage.getItem(LS()) || '[]')); } catch { return new Set(); } }
function saveLocal(set) { try { localStorage.setItem(LS(), JSON.stringify([...set].slice(-50))); } catch {} }
async function loadSeen() {
  const set = localSeen();
  if (T.srv) {
    try {
      const { data, error } = await C.sb.rpc('tour_seen_list');
      if (error) { if (missing(error)) T.srv = false; else return null; }   // Netzfehler: lieber jetzt nicht zeigen
      else (Array.isArray(data) ? data : []).forEach(x => set.add(typeof x === 'string' ? x : x?.tour_id));
    } catch { return null; }
  }
  // Auf dem Server gesehen, auf diesem Gerät noch nicht: Gerät merkt es sich auch (spart beim nächsten Mal nichts, schadet nicht)
  saveLocal(set);
  return set;
}
function markSeen(id) {
  const set = localSeen(); set.add(id); saveLocal(set);
  T.seen?.add(id);
  if (!T.srv) return;
  try {
    C.sb.rpc('tour_seen_mark', { p_tour: id }).then(({ error }) => { if (error && missing(error)) T.srv = false; }, () => {});
  } catch {}
}
// Für Tests und „Einführung nochmal ansehen“ (nur auf diesem Gerät, der Server bleibt bei „gesehen“)
export function resetLocal(id) { const s = localSeen(); s.delete(id); saveLocal(s); T.seen?.delete(id); }

/* ---------- Wann darf eine Tour laufen ---------- */
const MODAL_OPEN = () => { const m = document.getElementById('modal'); return !!m && !m.classList.contains('hidden'); };
const blocker = () => !!document.querySelector('.ask, .lg-gate, .lg-view, .callv:not(.hidden), .ffa[data-mode=play], .ffa[data-mode=lobby], .ffa[data-mode=load]') || !!C?.busy?.() || document.hidden;
const appReady = () => { const a = document.getElementById('app'); return !!C?.me() && !!a && !a.classList.contains('hidden'); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Alle angemeldeten Touren der Reihe nach, die dieser Nutzer noch nicht gesehen hat. Mehrfach aufrufen schadet nicht.
export function runTours({ delay = 1200 } = {}) {
  if (window.__toursOff) return Promise.resolve();   // Smoke-Tests ohne Tour (Attrappe setzt das, außer der Test will Touren)
  if (T.queueP) return T.queueP;
  T.queueP = (async () => {
    await sleep(window.__tourDelayMs ?? delay);   // Fragen vom Admin und Zustimmung zuerst aufgehen lassen
    T.seen = await loadSeen();
    if (!T.seen) return;
    for (const def of tours()) {
      if (T.seen.has(def.id)) continue;
      try { if (def.ready && !(await def.ready(C))) continue; } catch { continue; }
      // Warten, bis nichts anderes offen ist (höchstens 10 min, sonst beim nächsten Start)
      const until = Date.now() + 600e3;
      while ((!appReady() || blocker() || MODAL_OPEN()) && Date.now() < until) await sleep(500);
      if (Date.now() >= until || !C.me()) return;
      await startTour(def.id);
    }
  })().finally(() => { T.queueP = null; });
  return T.queueP;
}

/* ---------- Ablauf ---------- */
// Startet eine Tour (auch erneut, z. B. aus den Einstellungen). Ergebnis: 'done' | 'skip' | 'busy'
export function startTour(id, { replay = false } = {}) {
  const def = TOURS.get(id);
  if (!def || T.run) return Promise.resolve('busy');
  return new Promise(resolve => {
    const r = T.run = { def, i: -1, replay, resolve, seq: 0, el: null, off: [] };
    loadTourCss().then(() => { if (T.run !== r) return; build(); go(0); });
  });
}
// Beenden (Überspringen oder fertig); markiert die Tour als gesehen
async function finish(how) {
  const r = T.run; if (!r || !r.el) return;
  T.run = null;
  r.seq++;
  r.off.forEach(f => f()); r.off = [];
  clearInterval(r.tick);
  r.el?.classList.add('out');
  setTimeout(() => r.el?.remove(), 200);
  if (!r.replay || how === 'done') markSeen(r.def.id);
  try { await (r.def.end || r.def.onEnd)?.(C, how); } catch {}
  r.resolve(how);
}

async function go(i) {
  const r = T.run; if (!r) return;
  const def = r.def, steps = def.steps;
  if (i >= steps.length) return finish('done');
  const fwd = i > r.i;
  r.i = i; const my = ++r.seq;
  const s = steps[i];
  // skip: ctx => true lässt den Schritt aus (vorwärts wie rückwärts)
  let skipIt = false; try { skipIt = !!(await s.skip?.(C)); } catch {}
  if (T.run !== r || r.seq !== my) return;
  if (skipIt) return i === 0 || fwd ? go(i + 1) : go(i - 1);
  r.target = null;
  r.el.classList.add('busy');
  try {
    if (s.tab) await C.setTab?.(s.tab);
    await s.before?.(C);
  } catch {}
  if (T.run !== r || r.seq !== my) return;
  let el = null;
  if (s.target) {
    const end = Date.now() + (s.wait ?? 6000);
    while (!(el = find(s.target)) && Date.now() < end) { await sleep(100); if (T.run !== r || r.seq !== my) return; }
    if (el) { try { const b = el.getBoundingClientRect(); if (b.bottom < 0 || b.top > innerHeight) el.scrollIntoView({ block: 'center' }); } catch {} }
  }
  if (T.run !== r || r.seq !== my) return;
  r.target = el;
  r.el.classList.remove('busy');
  card(s, i, steps.length, el);
  place();
}
function find(t) {
  try {
    const el = typeof t === 'function' ? t(C) : document.querySelector(t);
    if (!el || !el.isConnected) return null;
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 ? el : null;
  } catch { return null; }
}
async function next() {
  const r = T.run; if (!r || r.nexting) return;
  r.nexting = true;
  try { await r.def.steps[r.i]?.after?.(C); } catch {}
  r.nexting = false;
  if (T.run === r) go(r.i + 1);
}
const back = () => { const r = T.run; if (r && r.i > 0) go(r.i - 1); };
function nextOrTap() {
  const r = T.run; if (!r) return;
  const s = r.def.steps[r.i];
  // Klick-Schritt: „Weiter“ tippt das markierte Ziel selbst an (z. B. öffnet das ＋ den Dialog), dann der nächste Schritt
  if (s.action === 'click' && r.target?.isConnected) { r.auto = true; r.target.click(); r.auto = false; setTimeout(next, 30); }
  else next();
}

/* ---------- Oberfläche ---------- */
function build() {
  const r = T.run;
  const root = r.el = mk('div', 'tour busy');
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-live', 'polite');
  // Vier Flächen um das Ziel fangen Tipper ab; das Ziel selbst bleibt frei antippbar
  r.blk = ['t', 'r', 'b', 'l'].map(k => { const b = mk('div', 'tour-blk tour-blk-' + k); root.append(b); return b; });
  r.hole = mk('div', 'tour-hole'); r.ring = mk('div', 'tour-ring');
  r.cardEl = mk('div', 'tour-card');
  root.append(r.hole, r.ring, r.cardEl);
  root.addEventListener('click', e => { if (e.target.classList?.contains('tour-blk')) r.cardEl.classList.remove('nudge'), void r.cardEl.offsetWidth, r.cardEl.classList.add('nudge'); });
  document.body.append(root);
  // Tippen auf das Ziel: weiter (nach dem eigenen Klick des Ziels, damit z. B. der Dialog schon aufgeht)
  const onClick = e => {
    const run = T.run; if (!run || run.auto) return;
    const s = run.def.steps[run.i];
    if (s?.action === 'click' && run.target && (run.target === e.target || run.target.contains(e.target))) setTimeout(next, 30);
  };
  document.addEventListener('click', onClick, true);
  const onKey = e => {
    if (!T.run || root.classList.contains('hide')) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); finish('skip'); }
    else if ((e.key === 'ArrowRight' || e.key === 'Enter') && !/input|textarea/i.test(e.target?.tagName || '')) { e.preventDefault(); nextOrTap(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (r.cardEl.querySelector('.tour-back')) back(); }
  };
  document.addEventListener('keydown', onKey, true);
  const onRs = () => place();
  addEventListener('resize', onRs); visualViewport?.addEventListener('resize', onRs);
  r.off.push(() => { document.removeEventListener('click', onClick, true); document.removeEventListener('keydown', onKey, true); removeEventListener('resize', onRs); visualViewport?.removeEventListener('resize', onRs); });
  // Ziel kann sich bewegen (Tastatur, Scrollen, Dialog geht auf); Anruf oder Frage blendet die Tour aus
  r.tick = setInterval(place, 250);
}

function card(s, i, n, el) {
  const r = T.run, c = r.cardEl;
  c.replaceChildren();
  c.classList.remove('nudge');
  c.classList.toggle('center', !el);
  const top = mk('div', 'tour-top');
  const dots = mk('div', 'tour-dots'); dots.setAttribute('aria-label', `Schritt ${i + 1} von ${n}`);
  for (let k = 0; k < n; k++) dots.append(mk('i', k === i ? 'on' : k < i ? 'done' : ''));
  const skip = mk('button', 'tour-skip', i === n - 1 ? 'Schließen' : 'Überspringen'); skip.type = 'button';
  skip.onclick = () => finish('skip');
  top.append(dots, skip);
  c.append(top);
  if (s.art && !el) {
    const a = mk('div', 'tour-art');
    if (typeof s.art === 'string') a.innerHTML = s.art; else a.append(s.art);
    c.append(a);
  }
  const h = mk('h2', 'tour-title', s.title || ''); h.id = 'tour-t'; r.el.setAttribute('aria-labelledby', 'tour-t');
  c.append(h);
  if (s.text) c.append(mk('p', 'tour-text', s.text));
  if (s.action === 'click' && el) c.append(mk('p', 'tour-hint', 'Tippe auf das markierte Feld'));
  const bar = mk('div', 'tour-bar');
  if (i > 0 && s.back !== false && r.def.steps[i - 1]?.action !== 'click') {
    const b = mk('button', 'ghost tour-back', 'Zurück'); b.type = 'button'; b.onclick = back; bar.append(b);
  } else bar.append(mk('span'));
  const go = mk('button', 'gold tour-next', s.next || (i === n - 1 ? 'Fertig' : 'Weiter')); go.type = 'button';
  go.onclick = nextOrTap;
  bar.append(go);
  c.append(bar);
  c.classList.remove('in'); void c.offsetWidth; c.classList.add('in');
  setTimeout(() => { try { go.focus({ preventScroll: true }); } catch {} }, 50);
}

const PAD = 6, GAP = 14, M = 12;
function place() {
  const r = T.run; if (!r?.el) return;
  const hide = blocker();
  r.el.classList.toggle('hide', hide);
  if (hide) return;
  const s = r.def.steps[r.i];
  let el = r.target;
  if (el && !el.isConnected && s?.target) el = r.target = find(s.target);   // neu gezeichnet: wieder suchen
  const W = innerWidth, H = visualViewport?.height || innerHeight;
  const sz = (e, x, y, w, h) => { e.style.left = x + 'px'; e.style.top = y + 'px'; e.style.width = Math.max(0, w) + 'px'; e.style.height = Math.max(0, h) + 'px'; };
  if (!el) {
    r.el.classList.add('nohole');
    sz(r.blk[0], 0, 0, W, H); [1, 2, 3].forEach(k => sz(r.blk[k], 0, 0, 0, 0));
    r.cardEl.style.left = r.cardEl.style.top = '';
    return;
  }
  r.el.classList.remove('nohole');
  const b = el.getBoundingClientRect();
  const x = Math.max(0, b.left - PAD), y = Math.max(0, b.top - PAD);
  const x2 = Math.min(W, b.right + PAD), y2 = Math.min(H, b.bottom + PAD);
  sz(r.hole, x, y, x2 - x, y2 - y); sz(r.ring, x, y, x2 - x, y2 - y);
  sz(r.blk[0], 0, 0, W, y); sz(r.blk[2], 0, y2, W, H - y2);
  sz(r.blk[3], 0, y, x, y2 - y); sz(r.blk[1], x2, y, W - x2, y2 - y);
  // Karte: über oder unter dem Ziel, waagerecht an ihm ausgerichtet, nie aus dem Bild
  const c = r.cardEl, cw = c.offsetWidth, ch = c.offsetHeight;
  const below = H - y2, above = y;
  let pos = s?.place === 'top' ? 'top' : s?.place === 'bottom' ? 'bottom' : (below >= ch + GAP + M || below >= above ? 'bottom' : 'top');
  let cy = pos === 'bottom' ? y2 + GAP : y - GAP - ch;
  cy = Math.min(Math.max(cy, M), Math.max(M, H - ch - M));
  let cx = (x + x2) / 2 - cw / 2;
  cx = Math.min(Math.max(cx, M), Math.max(M, W - cw - M));
  c.style.left = cx + 'px'; c.style.top = cy + 'px';
}

const mk = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

// Stylesheet erst laden, wenn eine Tour kommt
let cssP = null;
export function loadTourCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="tour.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'tour.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}
