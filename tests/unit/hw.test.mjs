// Prüft das Handschrift-Tool ohne Browser: Textsatz (hw-engine.js), Seitenvorlagen (hw-paper.js),
// PDF (hw-pdf.js) und die .goodnotes-Datei (hw-goodnotes.js). Die .goodnotes-Datei wird mit einem eigenen
// Leser wieder zerlegt und gegen den Aufbau eines echten GoodNotes-Exports geprüft (Ereignisarten und ihre Felder,
// wie in goodnotes-codec tests/test_real_document.py) sowie gegen die Regeln, ohne die GoodNotes sie nicht öffnet.
// Aufruf: node tests/unit/hw.test.mjs [--out <ordner>]   (--out schreibt Beispiel.pdf und Beispiel.goodnotes)
import { inflateRawSync, inflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { layout, encodeGlyph, decodeGlyph, buildFont, fontReport, simplify, progress, PAIRS, ALL_KEYS, rng } from '../../hw-engine.js';
import { geometry, paperOps, SIZES, PATTERNS, pageSize } from '../../hw-paper.js';
import { inkOps, buildPdf } from '../../hw-pdf.js';
import { buildGoodnotes, uuidPlus, keyAfter, SCALE, BALLPOINT } from '../../hw-goodnotes.js';

let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };
const outIdx = process.argv.indexOf('--out'); const OUT = outIdx > 0 ? process.argv[outIdx + 1] : null;

/* ---------- Testschrift: einfache Formen statt echter Handschrift ---------- */
function fakeGlyph(ch, v) {
  const r = rng(ch.charCodeAt(0) * 31 + v), w = ch.length * 0.7;
  const tall = /[A-Zbdfhklt0-9]/.test(ch[0]) ? -1.9 : -1, desc = /[gjpqy]/.test(ch[0]) ? 0.8 : 0;
  const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push([t * w, tall * Math.sin(t * Math.PI) * (0.9 + 0.1 * r()) + desc * t, 0.3 + 0.5 * t, i * 12]); }
  const strokes = [pts];
  if (ch === 'i' || ch === 'j') strokes.push([[0.35, -1.4, 0.5, 200]]);
  return encodeGlyph(strokes);
}
const rows = [];
for (const ch of ALL_KEYS) for (let v = 0; v < 3; v++) { const g = fakeGlyph(ch, v); rows.push({ id: `${ch}-${v}`, ch, ...g }); }
const font = buildFont(rows);

/* ---------- Glyphen speichern ---------- */
const enc = encodeGlyph([[[2, 0, 0.5, 1000], [2.5, -1, 0.7, 1020], [3, 0, 0.9, 1040]], [[2.4, -1.5, 0.4, 1200]]]);
ok(enc.w === 100 && enc.s[0][0] === 0 && enc.s[0][1] === 0 && enc.s[0][3] === 0, 'Glyphe links auf 0, Zeit ab Start');
ok(enc.s[1].length === 4 && enc.s[1][2] === 40, 'Punkt-Strich mit Druck');
const dec = decodeGlyph(enc);
ok(dec.strokes.length === 2 && Math.abs(dec.strokes[0][1][0] - 0.5) < 1e-9 && dec.w === 1, 'Glyphe zurückgelesen');
// Tupfer rechts neben dem „a“ (Stift kurz aufgesetzt): fliegt raus, Breite wie ohne
const aBody = [[0, -1, 0.5, 0], [-0.3, -0.5, 0.5, 10], [0, 0, 0.5, 20], [0.6, -0.9, 0.5, 30], [0.65, 0, 0.5, 40]];
const withDot = encodeGlyph([aBody, [[1.4, -0.4, 0.5, 300], [1.42, -0.41, 0.5, 310]]], 'a');
ok(withDot.s.length === 1 && withDot.w === 95, 'Tupfer neben dem Zeichen entfernt, Breite stimmt');
const iDot = encodeGlyph([[[0, -1, 0.5, 0], [0, 0, 0.5, 20]], [[0.05, -1.5, 0.5, 200]]]);
ok(iDot.s.length === 2, 'i-Punkt über dem Strich bleibt');
ok(encodeGlyph([[[0, -0.5, 0.5, 0]], [[0, 0, 0.5, 9]]]).s.length === 2, 'Doppelpunkt bleibt');
// i, j, l, Satzzeichen, Umlaute: nie etwas entfernen, auch nicht einen kräftigen, zittrigen i-Punkt weit rechts
const jitterDot = Array.from({ length: 40 }, (_, k) => [0.45 + 0.03 * Math.cos(k), -1.55 + 0.03 * Math.sin(k * 1.7), 0.5, 200 + k]);
const iStem = [[0, -0.95, 0.5, 0], [0.02, -0.5, 0.5, 10], [0.05, 0, 0.5, 20]];
ok(encodeGlyph([iStem, jitterDot], 'i').s.length === 2, 'i: Strich und Punkt bleiben (auch zittriger Punkt weit rechts)');
for (const ch of ['i', 'j', 'l', 'ä', 'ü', '.', ',', ':', ';', '!', '?', '"', "'", '-', 'ie', 'ei', 'ill'.slice(0, 2), '1', '%'])
  ok(encodeGlyph([iStem, [[1.4, -0.4, 0.5, 300], [1.42, -0.41, 0.5, 310]]], ch).s.length === 2, `„${ch}“: nie etwas entfernt`);
ok(encodeGlyph([aBody, [[1.4, -0.4, 0.5, 300], [1.42, -0.41, 0.5, 310]]], 'a').s.length === 1, '„a“ mit Tupfer weit rechts: Tupfer weg');
ok(encodeGlyph([aBody, [[0.85, -0.4, 0.5, 300], [0.87, -0.41, 0.5, 310]]], 'a').s.length === 2, '„a“ mit Tupfer nah dran: bleibt (könnte Absicht sein)');
ok(encodeGlyph([aBody, [[0.3, -2.5, 0.5, 300], [0.68, -2.5, 0.5, 310]]], 'a').s.length === 1, '„a“ mit kurzem Wischer oben am Kästchenrand: weg');
ok(encodeGlyph([aBody, [[1.4, -2.6, 0.5, 300], [2.0, -2.62, 0.5, 310]]], 'a').s.length === 2, 'großer Strich wird nie entfernt');
ok(encodeGlyph([[[0, 0, 0.5, 0], [0.4, -1.8, 0.5, 9], [0.8, 0, 0.5, 18]], [[0.2, -0.7, 0.5, 30], [0.6, -0.7, 0.5, 40]]], 'A').s.length === 2, '„A“-Querbalken bleibt');
ok(encodeGlyph([[[0, -1.6, 0.5, 0], [0, 0, 0.5, 9]], [[-0.4, -1, 0.5, 20], [0.4, -1, 0.5, 29]]], 't').s.length === 2, 't-Strich bleibt');
const zz = decodeGlyph({ s: [[0, 0, 50, 0, 10, 0, 50, 5, 0, 0, 50, 6, 10, 0, 50, 7, 20, 0, 50, 9]], w: 20 });
ok(zz.strokes[0].length === 3, 'doppelte Zickzack-Punkte entfernt');
const old = decodeGlyph({ ch: 'a', s: [aBody.flatMap(([x, y, p, t]) => [Math.round((x + 0.3) * 100), y * 100, p * 100, t]), [170, -40, 50, 300]], w: 170 });
ok(old.strokes.length === 1 && Math.abs(old.w - 0.95) < 1e-9 && Math.min(...old.strokes[0].map(q => q[0])) === 0, 'gespeichertes Zeichen mit Tupfer: beim Laden bereinigt');
ok(encodeGlyph([]) === null && encodeGlyph([[[NaN, 1]]]) === null, 'leere Glyphe abgelehnt');
ok(simplify([[0, 0], [1, 0.001], [2, 0], [3, 5]], 0.1).length === 3, 'Punkte vereinfacht');
ok(simplify([[0, 0], [1, 1], [2, 0], [1, -1], [0, 0]], 0.1).length >= 4, 'geschlossener kleiner Kreis (Punkt) bleibt erhalten');

// echte Schreibschrift (Hershey, tests/smoke/fixtures): kein Buchstabe verliert durch die Bereinigung einen Strich,
// und das ganze Alphabet erscheint im Text
{
  const src = readFileSync(new URL('../smoke/fixtures/hershey-scripts.jhf', import.meta.url), 'latin1').replace(/\r?\n/g, '');
  const gl = []; let p = 0;
  while (p < src.length) { const c = parseInt(src.slice(p + 5, p + 8), 10); if (!c) break; gl.push(src.slice(p + 8, p + 8 + c * 2)); p += 8 + c * 2; }
  const rowsH = [];
  for (const ch of ALL_KEYS.filter(k => k.length === 1 && k.charCodeAt(0) < 127)) {
    const body = gl[ch.charCodeAt(0) - 32]; const st = []; let cur = [];
    for (let i = 2; i < body.length; i += 2) { if (body[i] === ' ' && body[i + 1] === 'R') { if (cur.length) st.push(cur); cur = []; continue; } cur.push([(body.charCodeAt(i) - 82) / 9, (body.charCodeAt(i + 1) - 82 - 9) / 9, 0.5, i * 10]); }
    if (cur.length) st.push(cur);
    const g = encodeGlyph(st, ch);
    ok(g && g.s.length === st.length, `Hershey „${ch}“: alle ${st.length} Striche behalten`);
    rowsH.push({ id: ch, ch, ...g });
  }
  const fH = buildFont(rowsH);
  ok(rowsH.every(r => fH[r.ch]?.[0].strokes.length === r.s.length), 'beim Laden auch nichts entfernt');
  const alpha = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 die Finder Zeigefinger';
  const lay = layout(alpha, fH, geometry({}), { pairs: 0 });
  ok(lay.missing.length === 0 && lay.units.length === alpha.replace(/ /g, '').length, 'ganzes Alphabet im Text vorhanden, auch jedes i');
}

/* ---------- Seitenvorlagen ---------- */
for (const size of Object.keys(SIZES)) for (const pattern of Object.keys(PATTERNS)) for (const landscape of [false, true]) {
  const g = geometry({ size, pattern, landscape, spacing: 8 });
  ok(g.lines.length >= 8 && g.lines.every(y => y > 0 && y < g.h) && g.left < g.right && g.right < g.w, `Geometrie ${size} ${pattern} ${landscape ? 'quer' : 'hoch'}`);
  ok(landscape ? g.w > g.h : g.w < g.h, `Ausrichtung ${size} ${landscape}`);
}
ok(Math.abs(pageSize({ size: 'a4' })[0] - 595.28) < 0.01, 'A4 = 595,28 pt breit');
const ruled = geometry({ pattern: 'ruled', spacing: 8 });
ok(Math.abs(ruled.step - 8 * 72 / 25.4) < 1e-9 && Math.abs(ruled.lines[1] - ruled.lines[0] - ruled.step) < 1e-9, 'Zeilenabstand 8 mm');
ok(paperOps({ pattern: 'squared' }).length > 100 && paperOps({ pattern: 'blank' }).length === 1, 'Papier-Befehle');

/* ---------- Textsatz ---------- */
const text = 'Hallo Klasse 8b!\nDas ist ein Test, ob die Handschrift echt aussieht: Ärger, Größe, Straße…';
const a = layout(text, font, ruled, { seed: 5 }), b = layout(text, font, ruled, { seed: 5 }), c = layout(text, font, ruled, { seed: 6 });
ok(JSON.stringify(a.pages) === JSON.stringify(b.pages), 'gleicher Startwert → gleiches Bild (Vorschau = Export)');
ok(JSON.stringify(a.pages) !== JSON.stringify(c.pages), 'anderer Startwert → andere Handschrift');
ok(a.missing.length === 0, 'alle Zeichen vorhanden (… wird zu ..., Umlaute vorhanden)');
const allPts = a.pages.flatMap(p => p.strokes.flatMap(s => s.pts));
ok(allPts.every(([x, y]) => x > ruled.left - 5 && x < ruled.right + ruled.xh * 1.5 && y > 0 && y < ruled.h), 'alle Punkte auf der Seite und im Rand');
ok(allPts.every(p => p[2] >= 0 && p[2] <= 1), 'Druck zwischen 0 und 1');
ok(a.units.some(u => u.key.length === 2), 'Buchstabenpaare werden benutzt');
const perLine = {}; a.units.forEach(u => (perLine[Math.round(u.y / ruled.step)] ||= []).push(u));
ok(Object.keys(perLine).length >= 2, 'Absatz → neue Zeile');
// nie zweimal hintereinander dieselbe Variante desselben Zeichens
const many = layout('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', font, ruled, { seed: 2, pairs: 0 });
ok(many.pages[0].strokes.length === 30, 'eine Glyphe je Buchstabe');
const firstPts = many.pages[0].strokes.map(s => s.pts.length + ':' + s.pts[0][2].toFixed(3));
ok(new Set(firstPts).size > 1, 'Varianten wechseln');
// ohne Unruhe: alle Buchstaben gleich groß und auf der Linie
const calm = layout('nnnn nnnn', { n: [decodeGlyph(fakeGlyph('n', 0))] }, ruled, { realism: 0, seed: 1 });
const ys = calm.pages[0].strokes.map(s => s.pts[0][1]);
ok(ys.every(y => Math.abs(y - ruled.lines[0]) < 0.01), 'ohne Unruhe genau auf der Grundlinie');
const wild = layout('nnnn nnnn', { n: [decodeGlyph(fakeGlyph('n', 0))] }, ruled, { realism: 1, seed: 1 });
ok(wild.pages[0].strokes.some(s => Math.abs(s.pts[0][1] - ruled.lines[0]) > 0.05), 'mit Unruhe Grundlinie schwankt');
// fehlende Zeichen werden gemeldet, Großbuchstabe fällt auf klein zurück
const part = layout('Hallo Welt ✓', { h: [decodeGlyph(fakeGlyph('h', 0))], a: [decodeGlyph(fakeGlyph('a', 0))], l: [decodeGlyph(fakeGlyph('l', 0))], o: [decodeGlyph(fakeGlyph('o', 0))] }, ruled, {});
ok(part.missing.includes('H') && part.missing.includes('W') && part.missing.includes('✓') && !part.missing.includes('a'), 'fehlende Zeichen gemeldet');
// Umlaut aus Grundbuchstabe + zwei Punkten
const um = layout('ä', { a: [decodeGlyph(fakeGlyph('a', 0))] }, ruled, {});
ok(um.pages[0].strokes.length === 3 && um.missing.length === 0, 'ä aus a gebaut');
// viel Text → mehrere Seiten
const long = layout(Array(500).fill('Wort').join(' '), font, ruled, { seed: 3 });
ok(long.pages.length >= 2, 'langer Text → mehrere Seiten');
const wideF = buildFont([0, 1, 2, 3].map(v => ({ id: 'w' + v, ch: 'n', w: v === 3 ? 220 : 90, s: [[0, 0, 50, 0, v === 3 ? 220 : 90, -100, 50, 30]] })));
ok(wideF.n.length === 3 && wideF.n.every(g => g.w < 1), 'viel zu breite Variante wird nicht benutzt');
// Paar „ie“: i bleibt erhalten; Paar ohne i (kaputt aufgenommen) wird nicht benutzt, dann Einzelbuchstaben
const eBody = [[0.6, -0.4, 0.5, 0], [1.2, -0.5, 0.5, 10], [0.9, -1, 0.5, 20], [0.6, -0.3, 0.5, 30], [1.25, 0, 0.5, 40]];
const ieG = encodeGlyph([iStem, [[0.08, -1.5, 0.5, 100]], eBody], 'ie');
ok(ieG.s.length === 3 && decodeGlyph({ ...ieG, ch: 'ie' }).strokes.length === 3, 'Paar „ie“ behält i-Strich und i-Punkt');
const single = ch => ({ id: ch, ch, ...encodeGlyph(ch === 'i' ? [iStem, [[0.05, -1.5, 0.5, 90]]] : ch === 'e' ? [eBody.map(([x, y, p, t]) => [x - 0.6, y, p, t])] : [aBody], ch) });
const brokenPair = { id: 'ie-kaputt', ch: 'ie', ...encodeGlyph([eBody], 'ie') };
const fr = fontReport([single('i'), single('e'), single('d'), brokenPair]);
ok(!fr.font.ie && fr.report.ie.saved === 1 && fr.report.ie.used === 0 && fr.report.ie.why['ie-kaputt'] === 'Paar zu schmal', 'Paar ohne i wird nicht benutzt, mit Grund');
const die = layout('die', fr.font, ruled, {});
ok(die.units.map(u => u.key).join('') === 'die', '„die“ dann aus Einzelbuchstaben, i vorhanden');
const goodPair = { id: 'ie-gut', ch: 'ie', ...ieG };
ok(fontReport([single('i'), single('e'), goodPair]).font.ie.length === 1, 'vollständiges Paar wird benutzt');
const cleanedRow = { id: 'a-tupfer', ch: 'a', s: [aBody.flatMap(([x, y, p, t]) => [Math.round((x + 0.3) * 100), y * 100, p * 100, t]), [170, -40, 50, 300]], w: 170 };
const frA = fontReport([cleanedRow, { ...single('a'), id: 'a-ok' }]);
ok(frA.font.a.length === 1 && frA.font.a[0].id === 'a-ok' && frA.report.a.why['a-tupfer'] === 'bereinigt', 'bereinigte Variante nur, wenn es keine unberührte gibt');
ok(fontReport([{ id: 'leer', ch: 'x', s: [], w: 0 }]).report.x.why.leer === 'leer', 'leere Variante gemeldet');
ok(progress(font).ready && progress({}).basic === 0, 'Fortschritt');
ok(PAIRS.every(p => p.length === 2), 'Paare haben zwei Zeichen');

/* ---------- PDF ---------- */
const size = [ruled.w, ruled.h];
const pdfPages = long.pages.map(p => ({ ops: [...paperOps(ruled.p), ...inkOps(p.strokes, ruled.h, { pressure: 0.7 })] }));
const pdf = await buildPdf(pdfPages, size, { title: 'Test (1)' });
const pdfText = new TextDecoder('latin1').decode(pdf);
ok(pdfText.startsWith('%PDF-1.7') && pdfText.trimEnd().endsWith('%%EOF'), 'PDF Kopf und Ende');
ok((pdfText.match(/\/Type \/Page /g) || []).length === long.pages.length, 'eine PDF-Seite je Seite');
// xref-Versätze zeigen auf die Objekte
const xref = +pdfText.match(/startxref\n(\d+)/)[1];
ok(pdfText.slice(xref, xref + 4) === 'xref', 'startxref zeigt auf xref');
const offs = pdfText.slice(xref).split('\n').slice(3).filter(l => / n $/.test(l)).map(l => +l.slice(0, 10));
ok(offs.every((o, i) => pdfText.slice(o).startsWith(`${i + 1} 0 obj`)), 'alle xref-Versätze stimmen');
// Inhalt entpacken: Striche mit unterschiedlicher Breite
const m = pdfText.match(/\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/);
const start = m.index + m[0].length, content = new TextDecoder().decode(inflateSync(pdf.subarray(start, start + +m[1])));
ok(/ w .* m .* l/.test(content) && new Set(content.match(/[\d.]+ w/g)).size > 2, 'Strichbreite folgt dem Druck');

/* ---------- .goodnotes ---------- */
function unzip(bytes) {
  const b = Buffer.from(bytes), out = new Map();
  let e = b.length - 22; while (b.readUInt32LE(e) !== 0x06054b50) e--;
  let p = b.readUInt32LE(e + 16);
  for (let i = 0; i < b.readUInt16LE(e + 10); i++) {
    ok(b.readUInt32LE(p) === 0x02014b50, 'ZIP-Zentralverzeichnis');
    const method = b.readUInt16LE(p + 10), cs = b.readUInt32LE(p + 20), us = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), lo = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nl).toString();
    ok(b.readUInt32LE(lo) === 0x04034b50, 'ZIP-Eintrag ' + name);
    const st = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28);
    let d = b.subarray(st, st + cs); if (method === 8) d = inflateRawSync(d);
    ok(d.length === us, 'ZIP-Größe ' + name);
    out.set(name, d); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
function rv(b, p) { let r = 0n, s = 0n; for (;;) { const x = b[p++]; r |= BigInt(x & 0x7f) << s; if (!(x & 0x80)) return [r, p]; s += 7n; } }
function parse(b) {
  const f = []; let p = 0;
  while (p < b.length) {
    let t; [t, p] = rv(b, p); t = Number(t); const num = t >> 3, wt = t & 7; let v;
    if (wt === 0) [v, p] = rv(b, p);
    else if (wt === 2) { let l; [l, p] = rv(b, p); l = Number(l); v = b.subarray(p, p + l); p += l; }
    else if (wt === 5) { v = b.subarray(p, p + 4); p += 4; }
    else if (wt === 1) { v = b.subarray(p, p + 8); p += 8; }
    else throw new Error('Wire-Typ ' + wt);
    f.push([num, wt, v]);
  }
  ok(p === b.length, 'Protobuf vollständig gelesen');
  return f;
}
const records = b => { const o = []; let p = 0; while (p < b.length) { let l; [l, p] = rv(b, p); l = Number(l); o.push(b.subarray(p, p + l)); p += l; } ok(p === b.length, 'Datensätze vollständig'); return o; };
const get = (f, k) => f.find(x => x[0] === k)?.[2];
const str = v => Buffer.from(v).toString();

const thePages = long.pages.slice(0, 3);
const paperPdf = await buildPdf([{ ops: paperOps(ruled.p) }], size);
const gn = await buildGoodnotes(thePages, paperPdf, { title: 'Test', sizePt: size, color: [0.05, 0.1, 0.35, 1], thickness: 1.6 });
const files = unzip(gn);
ok(['schema.pb', 'document.info.pb', 'index.notes.pb', 'index.attachments.pb', 'index.events.pb'].every(k => files.has(k)), 'Pflichtdateien im ZIP');
ok(get(parse(records(Buffer.concat([Buffer.from([2]), files.get('schema.pb')]))[0]), 1) === 24n, 'Schema-Version 24');
const events = records(files.get('index.events.pb')).map(parse);
const kindOf = e => e.find(x => x[0] !== 1)[0];
const bodyOf = e => parse(e.find(x => x[0] !== 1)[2]);
// Aufbau eines echten GoodNotes-6-Exports (gn-mac-mixed-pens.goodnotes aus goodnotes-codec): Ereignisart → Felder
const REAL = { 2: [1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 15, 16, 17, 18, 19, 21], 6: [1, 2, 5, 6, 10, 11, 12, 14, 15, 16], 10: [1, 2, 3, 10, 11, 13, 14, 15],
  30: [1, 2, 3, 6, 7, 9, 10, 11, 13, 14, 17, 18, 19, 20], 54: [1, 2, 3, 4, 10, 11, 13, 14, 15, 17], 102: [1, 10, 11, 13, 14, 15, 16],
  104: [1, 2, 10, 11, 13, 14, 15, 17, 18, 19], 105: [1, 2, 4, 6, 10, 11, 13, 14, 15] };
const mine = {}; for (const e of events) { const k = kindOf(e); (mine[k] ||= new Set()); bodyOf(e).forEach(x => mine[k].add(x[0])); }
ok(Object.keys(REAL).every(k => mine[k]) && Object.keys(mine).every(k => REAL[k]), 'gleiche Ereignisarten wie ein echter Export');
for (const k in REAL) ok(REAL[k].every(f => mine[k].has(f)), `Ereignis ${k} hat alle Felder des echten Exports`);
// Regeln aus goodnotes-codec Document.problems()
const docEv = events.find(e => kindOf(e) === 30), did = str(get(bodyOf(docEv), 1));
ok(str(get(docEv, 1)) === did && /^[0-9A-F-]{36}$/.test(did), 'Dokument-Ereignis mit ID');
const pageEvs = events.filter(e => kindOf(e) === 54).map(bodyOf);
ok(pageEvs.length === thePages.length, 'ein Seiten-Ereignis je Seite');
const keys = pageEvs.map(pe => str(get(parse(get(pe, 4)), 1)));
ok(new Set(keys).size === keys.length && [...keys].sort().join() === keys.join(), 'Seitenschlüssel eindeutig und aufsteigend');
const indexed = records(files.get('index.notes.pb')).map(r => str(get(parse(r), 1)));
const layerEv = bodyOf(events.find(e => kindOf(e) === 2)), layerId = str(get(layerEv, 2)), aid = str(get(layerEv, 4));
const sz = parse(get(layerEv, 8));
ok(Math.abs(Buffer.from(get(sz, 1)).readFloatLE(0) - size[0] * SCALE) < 0.01 && Math.abs(Buffer.from(get(sz, 2)).readFloatLE(0) - size[1] * SCALE) < 0.01, 'Seitengröße in GoodNotes-Einheiten');
ok(!layerEv.some(x => x[0] === 9), 'eigenes Papier ohne eingebauten Vorlagennamen');
for (const pe of pageEvs) {
  ok(str(get(parse(get(pe, 3)), 1)) === layerId, 'Seite zeigt auf die Papier-Ebene');
  ok(indexed.includes(uuidPlus(str(get(pe, 2)))), 'Striche der Seite in notes/<Seiten-ID + 1> und im Index');
}
ok(files.has('attachments/' + aid) && records(files.get('index.attachments.pb')).some(r => str(get(parse(r), 1)) === aid), 'Papier-PDF im ZIP und im Anhang-Index');
const attEv = events.find(e => kindOf(e) === 6);
ok(str(get(attEv, 1)) === aid && get(bodyOf(attEv), 5) === BigInt(paperPdf.length), 'Anhang-Ereignis mit Größe');
ok(str(files.get('attachments/' + aid).subarray(0, 5)) === '%PDF-', 'Hintergrund ist ein PDF');
// Notizversionen: jede Seite mit Strichen bekommt 105/104 mit derselben Version
for (const nid of indexed) {
  const v105 = events.filter(e => kindOf(e) === 105 && str(get(e, 1)) === nid).map(e => get(bodyOf(e), 5)).filter(Boolean);
  const v104 = events.filter(e => kindOf(e) === 104 && str(get(e, 1)) === nid).map(e => get(bodyOf(e), 12)).filter(Boolean);
  ok(v105.length === 1 && v104.length === 1 && v105[0] === v104[0], 'Notizversion für Seite mit Strichen');
}
// Striche zurücklesen und mit dem Textsatz vergleichen
function lz4(src, size) { const o = new Uint8Array(size); let s = 0, d = 0; while (s < src.length) { const tok = src[s++]; let ll = tok >> 4; if (ll === 15) { let x; do { x = src[s++]; ll += x; } while (x === 255); } o.set(src.subarray(s, s + ll), d); s += ll; d += ll; if (s >= src.length) break; const off = src[s] | (src[s + 1] << 8); s += 2; let ml = (tok & 15) + 4; if ((tok & 15) === 15) { let x; do { x = src[s++]; ml += x; } while (x === 255); } for (let i = 0; i < ml; i++, d++) o[d] = o[d - off]; } return o.subarray(0, d); }
function unblob(b) { b = Buffer.from(b); const parts = []; let p = 0; while (b.subarray(p, p + 4).toString() === 'bv41') { const raw = b.readUInt32LE(p + 4), sz2 = b.readUInt32LE(p + 8); parts.push(lz4(b.subarray(p + 12, p + 12 + sz2), raw)); p += 12 + sz2; } ok(b.subarray(p).toString() === 'bv4$', 'bv41-Ende'); return Buffer.concat(parts); }
let seenStrokes = 0;
const pageNids = pageEvs.map(pe => uuidPlus(str(get(pe, 2))));
pageNids.forEach((nid, pi) => {
  const recs = records(files.get('notes/' + nid)).map(parse);
  ok(recs.length === thePages[pi].strokes.length * 2, `Seite ${pi + 1}: zwei Datensätze je Strich`);
  for (let i = 0; i < recs.length; i += 2) {
    const meta = recs[i], ink = parse(get(recs[i + 1], 7));
    ok(str(get(meta, 1)) === str(get(ink, 1)) && get(meta, 14) === 5381n && get(meta, 16) === 24n && get(meta, 8) > 0n, 'Metadaten des Strichs');
    ok(!ink.some(x => x[0] === 3), 'Stift 0 = Kugelschreiber (Feld fehlt)');
    ok(Buffer.from(get(parse(get(ink, 4)), 4)).readFloatLE(0) === 1, 'Farbe mit Deckkraft 1');
    const body = unblob(get(ink, 2)), end = body.indexOf(0, 8);
    ok(body.subarray(0, 4).toString() === 'tpl\0' && body.readUInt32LE(4) === body.length && body.subarray(8, end).toString() === BALLPOINT, 'Kugelschreiber-Schema');
    let o = end + 1; ok(body.readUInt16LE(o) === 2 && Math.abs(body.readFloatLE(o + 2) - 1.6) < 1e-6, 'Version 2 und Dicke'); o += 6;
    const nk = body.readUInt32LE(o); const kinds = []; o += 4; for (let k = 0; k < nk; k++, o += 2) kinds.push(body.readUInt16LE(o));
    const nm = body.readUInt32LE(o); o += 4; const mx = body.readFloatLE(o), my = body.readFloatLE(o + 4); o += 8 * nm;
    const nq = body.readUInt32LE(o); o += 4 + 16 * nq;
    ok(body.readUInt16LE(o) === 1 && body.readUInt32LE(o + 2) === 0 && o + 6 === body.length, 'Schluss 1 und leere Breitenliste');
    ok(kinds[0] === 0 && kinds.filter(k => k === 0).length === nm && kinds.filter(k => k === 1).length === nq, 'Befehlsarten passen');
    const p0 = thePages[pi].strokes[i / 2].pts[0];
    ok(Math.abs(mx - p0[0] * SCALE) < 0.01 && Math.abs(my - p0[1] * SCALE) < 0.01, 'Strichanfang an der richtigen Stelle');
    seenStrokes++;
  }
});
ok(seenStrokes === thePages.reduce((s, p) => s + p.strokes.length, 0), 'alle Striche in der Datei');
ok(uuidPlus('00000000-0000-0000-0000-0000000000FF') === '00000000-0000-0000-0000-000000000100' && keyAfter(null) === '40' && keyAfter('40') === '41' && keyAfter('4~') === '5-', 'IDs und Seitenschlüssel wie GoodNotes');
// leere Seite (ohne Striche) bleibt gültig
const empty = unzip(await buildGoodnotes([{ strokes: [] }], paperPdf, { sizePt: size }));
ok(empty.size === 7, 'leeres Notizbuch: 7 Dateien');

if (OUT) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(OUT + '/Beispiel.pdf', pdf); writeFileSync(OUT + '/Beispiel.goodnotes', gn);
}
console.log(`hw.test: ${n} Prüfungen ok`);
