// Handschrift-Engine: getippter Text → Striche in der eigenen Handschrift (rein rechnerisch, ohne DOM, in Node testbar).
//
// Glyphen (selbst geschriebene Zeichen) werden in Einheiten der x-Höhe gespeichert (Höhe von a, e, n = 1),
// Ursprung = linker Rand auf der Grundlinie, y nach unten positiv (Oberlängen sind negativ).
// Gespeichert als ganze Zahlen ×100: s = [[x, y, p, t, x, y, p, t, …], …] mit Druck p 0..100 und Zeit t in ms.
//
// Damit es echt aussieht:
//   * mehrere Varianten je Zeichen, nie zweimal hintereinander dieselbe,
//   * Buchstabenpaare (en, er, ch …) als Ganzes, wenn aufgenommen,
//   * kleine Schwankungen bei Größe, Neigung, Drehung, Grundlinie, Abständen und Form (weiche Verzerrung),
//   * die Zeile wandert leicht nach oben/unten und steht etwas schief, der Zeilenanfang springt ein wenig,
//   * zum Seitenende hin wird die Schrift etwas lockerer.
// Die Stärke all dessen regelt „Unruhe“ (realism 0..1).

export const LOWER = 'abcdefghijklmnopqrstuvwxyz';
export const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const UMLAUT = 'äöüÄÖÜß';
export const DIGITS = '0123456789';
export const PUNCT = '.,!?-:;"\'()/+=&%@€*#';
export const PAIRS = ['en', 'er', 'ch', 'ei', 'ie', 'in', 'te', 'nd', 'un', 'ge', 'de', 'st', 'be', 'es', 'ne', 're', 'an', 'au', 'll', 'ss', 'tt', 'ck', 'sc', 'he'];
// Reihenfolge beim Aufnehmen: zuerst, was am häufigsten vorkommt
export const GROUPS = [
  { k: 'lower', t: 'Kleinbuchstaben', chars: [...LOWER] },
  { k: 'upper', t: 'Großbuchstaben', chars: [...UPPER] },
  { k: 'umlaut', t: 'Umlaute und ß', chars: [...UMLAUT] },
  { k: 'digits', t: 'Ziffern', chars: [...DIGITS] },
  { k: 'punct', t: 'Satzzeichen', chars: [...PUNCT] },
  { k: 'pairs', t: 'Buchstabenpaare', chars: PAIRS },
];
export const ALL_KEYS = GROUPS.flatMap(g => g.chars);
// Zeichen, die es nicht als eigene Glyphe gibt, aber durch eine ähnliche ersetzt werden können
const ALIAS = { '„': '"', '“': '"', '”': '"', '«': '"', '»': '"', '‚': "'", '‘': "'", '’': "'", '´': "'", '`': "'", '–': '-', '—': '-', '‐': '-', '…': '...', '×': 'x', ' ': ' ' };

/* ---------- Zufall (reproduzierbar, damit Vorschau und Export gleich aussehen) ---------- */
export function rng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
const gaussOf = r => () => { let u = 0; while (!u) u = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); };

/* ---------- Glyphen speichern und laden ---------- */
// strokes: [[[x, y, p, t], …], …] in x-Höhen-Einheiten (vom Aufnahmefeld), wird links auf 0 geschoben
// Versehentliche Striche entfernen: ein kleiner Strich (Stift kurz aufgesetzt oder beim Ansetzen über den Kästchenrand
// gewischt) abseits des Zeichens würde sonst mitgedruckt und die Breite aufblähen (Lücke mitten im Wort, z. B. „Sa nd“).
// Vorsichtig, damit nie ein echter Teil verloren geht:
//   * nur bei Buchstaben ohne Punkte: nie bei i, j, l, Umlauten, ß, Ziffern, Satzzeichen oder Paaren mit i/j/l,
//   * nur kleine Striche (kürzer als 0,45 x-Höhe in jede Richtung); große Teile wie t-Strich oder Querbalken bleiben immer,
//   * nur wenn sie den Hauptteil (Rahmen aller großen Striche, 0,25 x-Höhe Luft) nicht berühren.
const STRAY_OK = /^[a-hkm-zA-HK-Z]{1,2}$/;
export function dropStray(strokes, ch) {
  if (strokes.length < 2 || ch == null || !STRAY_OK.test(ch)) return strokes;   // Zeichen unbekannt: nichts anfassen
  const box = s => { let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity; for (const [x, y] of s) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y); } return [a, b, c, d]; };
  const boxes = strokes.map(box);
  const small = boxes.map(([a, b, c, d]) => Math.max(b - a, d - c) < 0.45);
  if (small.every(Boolean)) return strokes;
  let lo = Infinity, hi = -Infinity, top = Infinity, bot = -Infinity;
  boxes.forEach((bx, i) => { if (!small[i]) { lo = Math.min(lo, bx[0]); hi = Math.max(hi, bx[1]); top = Math.min(top, bx[2]); bot = Math.max(bot, bx[3]); } });
  const m = 0.25;
  return strokes.filter((_, i) => !small[i] || (boxes[i][0] <= hi + m && boxes[i][1] >= lo - m && boxes[i][2] <= bot + m && boxes[i][3] >= top - m));
}
// Doppelte Messpunkte (A, B, A, B – manche Browser liefern Zwischenpunkte doppelt) machen den Strich zittrig
function dedupe(st) {
  const out = [];
  for (const pt of st) {
    const l1 = out[out.length - 1], l2 = out[out.length - 2];
    if (l1 && pt[0] === l1[0] && pt[1] === l1[1]) continue;
    if (l2 && pt[0] === l2[0] && pt[1] === l2[1]) { out.pop(); continue; }
    out.push(pt);
  }
  return out;
}
export function encodeGlyph(strokes, ch) {
  const clean = dropStray(strokes.map(s => dedupe(s.filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1])))).filter(s => s.length), ch);
  if (!clean.length) return null;
  let minX = Infinity, maxX = -Infinity;
  for (const s of clean) for (const [x] of s) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  const t0 = Math.min(...clean.map(s => s[0][3] || 0));
  const q = v => Math.round(v * 100);
  const s = clean.map(st => {
    const out = []; let last = null;
    for (const [x, y, p = 0.5, t = 0] of st) {
      const pt = [q(x - minX), q(y), Math.max(0, Math.min(100, Math.round(p * 100))), Math.max(0, Math.round(t - t0))];
      if (last && pt[0] === last[0] && pt[1] === last[1]) continue;
      out.push(...pt); last = pt;
    }
    return out;
  });
  return { s, w: q(maxX - minX) };
}
export function decodeGlyph(g) {
  const raw = (g.s || []).map(a => { const out = []; for (let i = 0; i + 3 < a.length; i += 4) out.push([a[i] / 100, a[i + 1] / 100, a[i + 2] / 100, a[i + 3]]); return out; }).filter(s => s.length);
  const strokes = dropStray(raw.map(dedupe), g.ch);
  if (strokes.length === raw.length) return { strokes, w: (g.w || 0) / 100, id: g.id };
  // schon gespeicherte Zeichen mit Tupfer: Breite aus den übrigen Strichen neu, links wieder auf 0
  let minX = Infinity, maxX = -Infinity;
  for (const s of strokes) for (const [x] of s) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
  return { strokes: strokes.map(s => s.map(([x, y, p, t]) => [x - minX, y, p, t])), w: maxX - minX, id: g.id, cleaned: raw.length - strokes.length };
}
// rows: [{ id, ch, s, w }] aus der Datenbank → { ch: [Glyphe, …] }
export function buildFont(rows) {
  return fontReport(rows).font;
}
// Welche gespeicherten Varianten werden benutzt? Gibt { font, report: { Zeichen: { saved, used, why: { id: Grund } } } }.
// Nicht benutzt wird eine Variante, wenn sie
//   * leer ist (keine Striche),
//   * beim Bereinigen Striche verloren hat und es unberührte Varianten desselben Zeichens gibt,
//   * viel breiter ist als die anderen (≥ 3 Varianten),
//   * ein Buchstabenpaar ist, das deutlich schmaler ist als seine zwei Einzelbuchstaben zusammen (dann fehlt meist ein
//     Buchstabe, z. B. das i in „ie“); dann setzt die App die zwei Einzelbuchstaben.
export function fontReport(rows) {
  const all = {}, report = {};
  const why = (ch, id, t) => { (report[ch] ||= { saved: 0, used: 0, why: {} }).why[id] = t; };
  for (const r of rows || []) {
    (report[r.ch] ||= { saved: 0, used: 0, why: {} }).saved++;
    const g = decodeGlyph({ ...r });
    if (!g.strokes.length || !(g.w >= 0)) { why(r.ch, r.id, 'leer'); continue; }
    (all[r.ch] ||= []).push(g);
  }
  const font = {};
  for (const [ch, vs0] of Object.entries(all)) {
    let vs = vs0;
    const clean = vs.filter(g => !g.cleaned);
    if (clean.length && clean.length < vs.length) { vs.filter(g => g.cleaned).forEach(g => why(ch, g.id, 'bereinigt')); vs = clean; }
    if (vs.length >= 3) {
      const med = vs.map(g => g.w).sort((a, b) => a - b)[vs.length >> 1];
      const ok = vs.filter(g => g.w <= med * 1.5 + 0.15);
      if (ok.length && ok.length < vs.length) { vs.filter(g => !ok.includes(g)).forEach(g => why(ch, g.id, 'zu breit')); vs = ok; }
    }
    font[ch] = vs;
  }
  const medW = ch => { const v = font[ch]; return v?.length ? v.map(g => g.w).sort((a, b) => a - b)[v.length >> 1] : null; };
  for (const ch of Object.keys(font)) {
    if ([...ch].length !== 2) continue;
    const a = medW(ch[0]), b = medW(ch[1]);
    if (a == null || b == null) continue;
    // fehlt ein Buchstabe (z. B. das schmale i), ist das Paar kaum breiter als der breitere Einzelbuchstabe
    const min = Math.max(0.7 * (a + b), Math.max(a, b) + 0.4 * Math.min(a, b));
    const ok = font[ch].filter(g => g.w >= min);
    font[ch].filter(g => !ok.includes(g)).forEach(g => why(ch, g.id, 'Paar zu schmal'));
    if (ok.length) font[ch] = ok; else delete font[ch];
  }
  for (const [ch, rep] of Object.entries(report)) rep.used = font[ch]?.length || 0;
  return { font, report };
}

/* ---------- Umlaute aus Grundbuchstaben bauen, falls nicht aufgenommen ---------- */
function withDots(g) {
  let minY = 0; for (const s of g.strokes) for (const p of s) if (p[1] < minY) minY = p[1];
  const y = Math.min(-1.25, minY - 0.3), w = Math.max(0.3, g.w);
  const dot = x => [[x, y, 0.6, 0], [x + 0.05, y + 0.06, 0.6, 40]];
  return { strokes: [...g.strokes, dot(w * 0.3), dot(w * 0.72)], w: g.w, synth: true };
}
const UML = { 'ä': 'a', 'ö': 'o', 'ü': 'u', 'Ä': 'A', 'Ö': 'O', 'Ü': 'U' };

/* ---------- Text setzen ---------- */
export const DEFAULTS = { size: 1, slant: 0, letter: 0.16, word: 0.62, realism: 0.6, seed: 1, pairs: 0.85 };

// geom: aus hw-paper.js geometry() – { w, h, left, right, lines: [Grundlinien-y], xh }
// Rückgabe: { pages: [{ strokes: [{ pts: [[x, y, p], …] }] }], missing: [Zeichen ohne Glyphe], units }
export function layout(text, font, geom, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const R = Math.max(0, Math.min(1, o.realism));
  const r = rng(o.seed), g = gaussOf(r);
  const xh = geom.xh * o.size;
  const lastVar = {}, missing = new Set();

  function variants(key) {
    if (font[key]?.length) return font[key];
    if (UML[key] && font[UML[key]]?.length) return font[UML[key]].map(withDots);
    return null;
  }
  function pick(key) {
    const vs = variants(key); if (!vs) return null;
    let i = Math.floor(r() * vs.length);
    if (vs.length > 1 && i === lastVar[key]) i = (i + 1 + Math.floor(r() * (vs.length - 1))) % vs.length;
    lastVar[key] = i;
    return vs[i];
  }
  // ein Wort → Einheiten (Glyphe oder Lücke) mit festen Zufallswerten, damit Messen und Zeichnen übereinstimmen
  function planWord(word) {
    const units = [], chars = [...word];
    for (let i = 0; i < chars.length; i++) {
      let c = ALIAS[chars[i]] ?? chars[i];
      if (c.length > 1) { chars.splice(i + 1, 0, ...c.slice(1)); c = c[0]; }
      let glyph = null, key = c;
      const pair = c + (ALIAS[chars[i + 1]] ?? chars[i + 1] ?? '');
      if (pair.length === 2 && font[pair]?.length && r() < o.pairs) { glyph = pick(pair); key = pair; i++; }
      if (!glyph) glyph = pick(c);
      if (!glyph && c === 'ß' && variants('s')) { units.push(...planWord('ss')); continue; }
      if (!glyph) { const sw = c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(); if (sw !== c && variants(sw)) { glyph = pick(sw); if (c !== 'ß') missing.add(c); } }
      if (!glyph) { missing.add(c); units.push({ gap: 0.55 }); continue; }
      units.push({
        glyph, key,
        k: 1 + g() * 0.045 * R,
        slant: (o.slant + g() * 2.4 * R) * Math.PI / 180,
        rot: g() * 0.9 * R * Math.PI / 180,
        dy: g() * 0.045 * R,
        sp: o.letter * (1 + g() * 0.38 * R),
        warp: [g() * 0.035 * R, g() * 0.035 * R, r() * 6.283, r() * 6.283, 1.2 + r() * 1.6],
        pw: 1 + g() * 0.12 * R,   // Druck je Zeichen leicht anders
      });
    }
    return units;
  }
  const unitW = (u, f = 1) => u.gap != null ? u.gap * xh : (u.glyph.w * u.k + Math.max(0.03, u.sp * f)) * xh;

  // Absätze → Wörter → Zeilen → Seiten
  const pages = [], units = [];
  let page = null, li = geom.lines.length, x = 0, base = 0, drift = 0, tilt = 0, lineStartX = 0;
  const nextLine = () => {
    li++;
    if (!page || li >= geom.lines.length) { page = { strokes: [] }; pages.push(page); li = 0; }
    const fat = 1 + 0.45 * li / Math.max(1, geom.lines.length);
    base = geom.lines[li]; drift = g() * 0.04 * R * xh; tilt = g() * 0.0045 * R * fat;
    x = lineStartX = geom.left + Math.abs(g()) * 0.28 * R * xh;
    return fat;
  };
  let fat = nextLine(), first = true;
  const paragraphs = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (let pi = 0; pi < paragraphs.length; pi++) {
    if (pi > 0) { fat = nextLine(); first = true; }
    const words = paragraphs[pi].split(/[ \t]+/).filter(Boolean);
    for (const word of words) {
      const plan = planWord(word);
      const ww = plan.reduce((s, u) => s + unitW(u, fat), 0);
      const space = o.word * xh * (1 + g() * 0.28 * R * fat);
      if (!first && x + space + ww > geom.right) { fat = nextLine(); first = true; }
      if (!first) x += space;
      for (const u of plan) {
        if (!first && u.glyph && x + unitW(u, fat) > geom.right + xh * 0.2 && x > lineStartX + xh) { fat = nextLine(); }   // Wort länger als die Zeile
        first = false;
        if (u.glyph) {
          drift = drift * 0.9 + g() * 0.018 * R * xh * fat;
          const y0 = base + drift + (x - lineStartX) * tilt + u.dy * xh * fat;
          page.strokes.push(...place(u, x, y0, xh, fat));
          units.push({ key: u.key, x, y: y0, page: pages.length - 1 });
        }
        x += unitW(u, fat);
      }
    }
  }
  return { pages, missing: [...missing], units };
}

// Glyphe an Stelle (x, y) setzen: Verzerrung, Schräge, Drehung, Größe
function place(u, x, y, xh, fat) {
  const k = u.k * xh, sl = Math.tan(u.slant * fat), c = Math.cos(u.rot), s = Math.sin(u.rot);
  const [ax, ay, p1, p2, f] = u.warp;
  return u.glyph.strokes.map(st => {
    const pts = st.map(([gx, gy, p]) => {
      const wx = gx + ax * fat * Math.sin(gy * f + p1), wy = gy + ay * fat * Math.sin(gx * f + p2);
      let X = (wx - wy * sl) * k, Y = wy * k;
      [X, Y] = [X * c - Y * s, X * s + Y * c];
      return [x + X, y + Y, Math.max(0, Math.min(1, p * u.pw))];
    });
    return { pts: simplify(pts, 0.08) };
  });
}

// Ramer-Douglas-Peucker: unnötige Punkte weg (Toleranz in pt), Druck bleibt am behaltenen Punkt
export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = pts[a], [x2, y2] = pts[b], dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      // geschlossene Schleife (Anfang = Ende, z. B. ein Punkt als kleiner Kreis): Abstand zum Anfang
      const d = len < 1e-6 ? Math.hypot(pts[i][0] - x1, pts[i][1] - y1) : Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Fortschritt beim Aufnehmen: wie viele Zeichen haben genug Varianten
export function progress(font, target = 3) {
  const count = k => font[k]?.length || 0;
  const groups = GROUPS.map(gr => ({ k: gr.k, t: gr.t, total: gr.chars.length, done: gr.chars.filter(c => count(c) >= target).length, started: gr.chars.filter(c => count(c) > 0).length }));
  const basic = [...LOWER].filter(c => count(c) > 0).length;
  return { groups, ready: basic >= 26, basic };
}
