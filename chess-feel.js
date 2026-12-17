// Schach-Spielgefühl: Einstellungen (Brettfarbe, Töne, Koordinaten, Animation), eigene Töne (Web Audio, keine Dateien),
// gleitende Figuren und Pfeile/Markierungen auf dem Brett. Wird von chess-ui.js benutzt.

/* ---------- Einstellungen (nur auf diesem Gerät) ---------- */
const PREF_KEY = 'chess_prefs';
export const THEMES = [
  ['holz', 'Holz', '#EEDDBF', '#B88A64'],
  ['gruen', 'Grün', '#EBECD0', '#739552'],
  ['blau', 'Blau', '#DEE3E6', '#8CA2AD'],
  ['grau', 'Grau', '#E6E6E6', '#9A9A9A'],
  ['lila', 'Lila', '#EFE6F5', '#9B7BB8'],
  ['nacht', 'Nacht', '#9AA7B8', '#4E5D73'],
];
const DEF = { theme: 'holz', sound: true, coords: true, anim: true };
let prefs = null;
export function getPrefs() {
  if (!prefs) { try { prefs = { ...DEF, ...(JSON.parse(localStorage.getItem(PREF_KEY) || 'null') || {}) }; } catch { prefs = { ...DEF }; } }
  return prefs;
}
export function setPref(k, v) {
  getPrefs()[k] = v;
  try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {}
  applyPrefs();
}
// Brettfarbe und Koordinaten über Attribute am <html>, damit alle Bretter (Karte, Vollbild, Computer) gleich aussehen
export function applyPrefs() {
  const p = getPrefs(), de = document.documentElement;
  de.dataset.csTheme = THEMES.some(t => t[0] === p.theme) ? p.theme : 'holz';
  de.classList.toggle('cs-nocoords', !p.coords);
}
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const animOn = () => getPrefs().anim && !reduced();

/* ---------- Töne ---------- */
// Kurze, selbst erzeugte Klänge: Holz-Klick beim Ziehen, dumpferer Klang beim Schlagen, zwei Töne bei Schach, Akkord am Ende.
let ac = null;
export function unlockAudio() {
  if (!getPrefs().sound) return;
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch { ac = null; }
}
function noise(t0, freq, q, gain, dur) {
  const n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
  const src = ac.createBufferSource(); src.buffer = buf;
  const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = ac.createGain(); g.gain.value = gain;
  src.connect(f); f.connect(g); g.connect(ac.destination);
  src.start(t0);
}
function tone(t0, freq, gain, dur, type = 'sine') {
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(ac.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}
// kind: 'move' | 'capture' | 'check' | 'castle' | 'end' | 'premove' | 'illegal'
export function play(kind) {
  if (!getPrefs().sound || !ac || ac.state !== 'running') return;
  try {
    const t = ac.currentTime + 0.005;
    if (kind === 'move') { noise(t, 1900, 1.2, 0.9, 0.06); tone(t, 220, 0.05, 0.05, 'triangle'); }
    else if (kind === 'castle') { noise(t, 1900, 1.2, 0.8, 0.05); noise(t + 0.09, 1700, 1.2, 0.8, 0.05); }
    else if (kind === 'capture') { noise(t, 900, 0.9, 1.4, 0.09); tone(t, 140, 0.09, 0.08, 'triangle'); }
    else if (kind === 'check') { noise(t, 1600, 1.2, 0.8, 0.05); tone(t + 0.02, 784, 0.05, 0.14); tone(t + 0.12, 988, 0.05, 0.18); }
    else if (kind === 'premove') noise(t, 2600, 2, 0.4, 0.035);
    else if (kind === 'illegal') tone(t, 180, 0.05, 0.12, 'square');
    else if (kind === 'end') { tone(t, 523, 0.06, 0.5); tone(t + 0.1, 659, 0.06, 0.5); tone(t + 0.2, 784, 0.06, 0.7); }
  } catch {}
}
// Ton zum letzten Zug aus der Notation (x = Schlagen, + / # = Schach, O-O = Rochade)
export function soundFor(san, over) {
  if (over) return 'end';
  if (!san) return 'move';
  if (/[+#]/.test(san)) return 'check';
  if (san.includes('x')) return 'capture';
  if (san.startsWith('O-O')) return 'castle';
  return 'move';
}

/* ---------- Gleitende Figuren ---------- */
// Nach dem Zeichnen: Figur auf „to“ (und bei der Rochade den Turm) vom Ausgangsfeld herübergleiten lassen
export function slide(board, from, to, flip) {
  if (!animOn() || from == null || to == null) return;
  const cell = sq => board.querySelector(`.cs-sq[data-sq="${sq}"]`);
  const go = (f, t) => {
    const a = cell(f), b = cell(t), pc = b?.querySelector('.cs-pc');
    if (!a || !b || !pc) return;
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const dx = ra.left - rb.left, dy = ra.top - rb.top;
    if (!dx && !dy) return;
    pc.style.transition = 'none';
    pc.style.transform = `translate(${dx}px,${dy}px)`;
    pc.style.zIndex = '4';
    pc.getBoundingClientRect();
    requestAnimationFrame(() => {
      pc.style.transition = 'transform .17s cubic-bezier(.3,.7,.4,1)';
      pc.style.transform = '';
      setTimeout(() => { pc.style.zIndex = ''; pc.style.transition = ''; }, 200);
    });
  };
  go(from, to);
  // Rochade: König zieht zwei Felder, der Turm kommt mit
  const v = cell(to)?.querySelector('.cs-pc')?.dataset.v;
  if ((v === '6' || v === '12') && Math.abs(to - from) === 2) go(to > from ? from + 3 : from - 4, to > from ? from + 1 : from - 1);
}

/* ---------- Pfeile und Markierungen (rechte Maustaste) ---------- */
const SVGNS = 'http://www.w3.org/2000/svg';
// marks: { circles: Set(sq), arrows: [[from, to, color]] }; Farben: 'g' (grün, Hinweis), 'o' (orange, eigene), 'b' (blau, bester Zug)
export function drawMarks(wrap, marks, flip) {
  wrap.querySelector('.cs-marks')?.remove();
  if (!marks || (!marks.circles?.size && !marks.arrows?.length)) return;
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'cs-marks'); svg.setAttribute('viewBox', '0 0 8 8'); svg.setAttribute('aria-hidden', 'true');
  const xy = sq => { const s = flip ? 63 - sq : sq; return [(s & 7) + 0.5, (s >> 3) + 0.5]; };
  const defs = document.createElementNS(SVGNS, 'defs');
  for (const c of ['g', 'o', 'b', 'r']) {
    const m = document.createElementNS(SVGNS, 'marker');
    m.setAttribute('id', 'csa-' + c); m.setAttribute('viewBox', '0 0 10 10'); m.setAttribute('refX', '3'); m.setAttribute('refY', '5');
    m.setAttribute('markerWidth', '2.6'); m.setAttribute('markerHeight', '2.6'); m.setAttribute('orient', 'auto');
    const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', 'M0,0 L10,5 L0,10 z'); p.setAttribute('class', 'csa-h ' + c);
    m.append(p); defs.append(m);
  }
  svg.append(defs);
  for (const sq of marks.circles || []) {
    const [x, y] = xy(sq), c = document.createElementNS(SVGNS, 'circle');
    c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', '0.44'); c.setAttribute('class', 'csm-c');
    svg.append(c);
  }
  for (const [f, t, col = 'o'] of marks.arrows || []) {
    const [x1, y1] = xy(f), [x2, y2] = xy(t), len = Math.hypot(x2 - x1, y2 - y1), k = (len - 0.32) / len;
    const l = document.createElementNS(SVGNS, 'line');
    l.setAttribute('x1', x1); l.setAttribute('y1', y1); l.setAttribute('x2', x1 + (x2 - x1) * k); l.setAttribute('y2', y1 + (y2 - y1) * k);
    l.setAttribute('class', 'csm-a ' + col); l.setAttribute('marker-end', `url(#csa-${col})`);
    svg.append(l);
  }
  wrap.append(svg);
}

/* ---------- Einstellungs-Feld ---------- */
// mk und btn kommen aus der App (H.C.mk, H.btn)
export function prefsPanel(mk, btn, onChange) {
  const p = getPrefs();
  const box = mk('div', 'cs-prefs');
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Brett-Einstellungen');
  box.append(mk('b', 'cs-prefs-t', 'Brett'));
  const sw = mk('div', 'cs-swatches');
  THEMES.forEach(([k, t, l, d]) => {
    const b = btn('cs-sw' + (p.theme === k ? ' on' : ''), null, () => { setPref('theme', k); onChange?.(); });
    b.style.setProperty('--l', l); b.style.setProperty('--d', d);
    b.title = t; b.setAttribute('aria-label', 'Brettfarbe ' + t); b.setAttribute('aria-pressed', String(p.theme === k));
    sw.append(b);
  });
  box.append(sw);
  const row = (k, label) => {
    const b = btn('chip' + (p[k] ? ' on' : ''), label, () => { setPref(k, !getPrefs()[k]); if (k === 'sound') unlockAudio(); onChange?.(); });
    b.setAttribute('aria-pressed', String(!!p[k]));
    return b;
  };
  const chips = mk('div', 'cs-prefs-row');
  chips.append(row('sound', 'Töne'), row('anim', 'Animation'), row('coords', 'Koordinaten'));
  box.append(chips);
  return box;
}
