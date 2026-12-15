// Tab „Schrift“: Getippten Text in die eigene Handschrift verwandeln (wie Conwrite).
//   * „Meine Handschrift“: Jedes Zeichen 3 bis 5 Mal schreiben (Finger oder Apple Pencil), dazu Buchstabenpaare.
//     Gespeichert werden die Striche mit Druck und Zeit, privat nur für einen selbst (migration-38.sql).
//     Ohne migration-38 bleibt die Handschrift nur auf diesem Gerät (localStorage).
//   * „Schreiben“: Text eintippen, Seitenvorlage und Stift wählen, Vorschau aller Seiten, Export aufs Gerät:
//     PDF (sieht überall gleich aus) und .goodnotes (jeder Strich ist echte, radierbare Tinte in GoodNotes).
//     Nichts davon wird im Chat geteilt.
//   * „KI-Hilfe“ (hw-ki.js, migration-39.sql): Aufgabe per Text oder Foto, Google Gemini schreibt die Lösung,
//     nach dem Bearbeiten geht sie mit „In Handschrift“ ins Textfeld.
// Rechnen: hw-engine.js (Textsatz), hw-paper.js (Vorlagen), hw-pdf.js, hw-goodnotes.js. Wird erst beim Öffnen geladen.
import { GROUPS, ALL_KEYS, LOWER, fontReport, encodeGlyph, decodeGlyph, layout, progress, DEFAULTS } from './hw-engine.js';
import { SIZES, PATTERNS, SPACINGS, PAPERS, DEFAULT_PAGE, geometry, paperOps, drawPaper } from './hw-paper.js';
import { inkOps, buildPdf } from './hw-pdf.js';
import { buildGoodnotes, SCALE } from './hw-goodnotes.js';
import { kiCard } from './hw-ki.js';

let C = null, root = null;
const INKS = {
  blue: { t: 'Blau', rgb: [0.1, 0.24, 0.66] }, navy: { t: 'Dunkelblau', rgb: [0.06, 0.11, 0.36] }, black: { t: 'Schwarz', rgb: [0.11, 0.11, 0.13] },
  red: { t: 'Rot', rgb: [0.76, 0.12, 0.14] }, green: { t: 'Grün', rgb: [0.06, 0.45, 0.22] }, purple: { t: 'Lila', rgb: [0.42, 0.18, 0.62] },
};
const PENS = { fine: { t: 'Fein', w: 0.6 }, medium: { t: 'Mittel', w: 0.85 }, bold: { t: 'Dick', w: 1.2 } };
const SET0 = { ...DEFAULT_PAGE, ink: 'blue', pen: 'medium', sizeK: 1, realism: 0.6, slant: 0, letter: DEFAULTS.letter, word: DEFAULTS.word, pressure: 0.6, seed: 1, target: 3 };
const H = {
  view: 'write', rows: [], font: {}, set: { ...SET0 }, stamp: null, loaded: false, local: false, page: 0, group: 'lower',
  result: null, resultKey: '', busy: false,
};

let cssP = null;
function loadCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="hw.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'hw.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

export async function show(ctx, el) {
  C = ctx; root = el;
  await loadCss();
  if (!root.dataset.ready) build();
  if (!H.loaded) { readCache(); draw(); await load(); }
  draw();
}
export function hide() { closeRecorder(); }

/* ---------- Speicher: Datenbank (migration-38) oder nur dieses Gerät ---------- */
const cacheKey = () => 'hw-font-v1:' + C.me.id;
const localKey = () => 'hw-local-v1:' + C.me.id;
const missingFn = e => /hw_|PGRST202|function|schema cache/i.test((e?.code || '') + ' ' + (e?.message || ''));
function readCache() {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey()) || 'null');
    if (c?.rows) { H.rows = c.rows; H.stamp = c.stamp; H.set = { ...SET0, ...(c.settings || {}) }; setFont(); }
  } catch {}
}
function writeCache() {
  try { localStorage.setItem(cacheKey(), JSON.stringify({ rows: H.rows, stamp: H.stamp, settings: H.set })); }
  catch { try { localStorage.removeItem(cacheKey()); } catch {} }   // zu groß für den Speicher: dann eben ohne Zwischenspeicher
}
function readLocal() { try { return JSON.parse(localStorage.getItem(localKey()) || 'null') || { rows: [], settings: {} }; } catch { return { rows: [], settings: {} }; } }
function writeLocal() {
  try { localStorage.setItem(localKey(), JSON.stringify({ rows: H.rows, settings: H.set })); return true; }
  catch { C.toast('Kein Platz mehr auf diesem Gerät. Bitte migration-38 ausführen lassen.'); return false; }
}
async function load() {
  try {
    const st = await C.sb.rpc('hw_stamp', {});
    if (st.error) throw st.error;
    if (st.data !== H.stamp || !H.rows.length && !H.loaded) {
      const { data, error } = await C.sb.rpc('hw_font', {});
      if (error) throw error;
      H.rows = data?.glyphs || []; H.stamp = data?.stamp ?? st.data;
      H.set = { ...SET0, ...(data?.settings || {}) };
      setFont();
      writeCache();
    }
    H.local = false;
  } catch (e) {
    if (missingFn(e)) {
      H.local = true;
      const l = readLocal(); H.rows = l.rows || []; H.set = { ...SET0, ...(l.settings || {}) }; setFont();
    } else if (!H.rows.length) C.toast('Handschrift konnte nicht geladen werden: ' + (e.message || e));
  }
  H.loaded = true; H.result = null;
}
async function addGlyph(ch, g) {
  if (H.local) {
    const row = { id: crypto.randomUUID(), ch, ...g };
    H.rows.push(row);
    if (!writeLocal()) { H.rows.pop(); throw new Error('Kein Platz'); }
    return row;
  }
  const { data, error } = await C.sb.rpc('hw_glyph_add', { p_ch: ch, p_s: g.s, p_w: g.w });
  if (error) throw error;
  const row = { id: data, ch, ...g };
  H.rows.push(row);
  return row;
}
async function deleteGlyph(id) {
  if (!H.local) { const { error } = await C.sb.rpc('hw_glyph_delete', { p_id: id }); if (error) throw error; }
  H.rows = H.rows.filter(r => r.id !== id);
  if (H.local) writeLocal();
}
async function clearAll() {
  if (!H.local) { const { error } = await C.sb.rpc('hw_glyph_clear', { p_ch: null }); if (error) throw error; }
  H.rows = [];
  if (H.local) writeLocal();
}
function setFont() { const f = fontReport(H.rows); H.font = f.font; H.report = f.report; }
function fontChanged() { setFont(); H.stamp = null; H.result = null; if (!H.local) writeCache(); }
let setT = null;
function saveSettings() {
  H.result = null;
  clearTimeout(setT);
  setT = setTimeout(() => {
    if (H.local) { writeLocal(); return; }
    writeCache();
    C.sb.rpc('hw_settings_set', { p: H.set }).then(({ error }) => { if (error && !missingFn(error)) console.warn(error); }, () => {});
  }, 1200);
}

/* ---------- Aufbau ---------- */
const $ = s => root.querySelector(s);
const ib = (name, title, fn) => { const b = C.iconBtn(name, title, fn); b.classList.add('icon'); return b; };
function build() {
  root.dataset.ready = '1';
  const head = C.mk('div', 'side-head hw-head');
  head.append(C.mk('h1', 'side-title', 'Schrift'));
  const seg = C.mk('div', 'tabs hw-seg'); seg.setAttribute('role', 'tablist');
  [['write', 'Schreiben'], ['record', 'Meine Handschrift']].forEach(([k, t]) => {
    const b = C.mk('button', null, t); b.type = 'button'; b.dataset.v = k; b.setAttribute('role', 'tab');
    b.onclick = () => { H.view = k; C.lsSet('hw_view', k); draw(); $('.hw-scroll').scrollTop = 0; };
    seg.append(b);
  });
  const segWrap = C.mk('div', 'hw-segwrap'); segWrap.append(seg);
  root.append(head, segWrap, C.mk('div', 'hw-scroll'));
  H.view = C.lsGet('hw_view', 'write') === 'record' ? 'record' : 'write';
}
function draw() {
  if (!root) return;
  root.querySelectorAll('.hw-seg button').forEach(b => { const on = b.dataset.v === H.view; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  const sc = $('.hw-scroll'); sc.replaceChildren();
  const wrap = C.mk('div', 'hw-wrap'); sc.append(wrap);
  if (!H.loaded && !H.rows.length) { wrap.append(C.mk('p', 'hw-mut hw-center', 'Lädt …')); return; }
  if (H.view === 'record') drawRecord(wrap); else drawWrite(wrap);
}
function card(title, cls) {
  const c = C.mk('section', 'hw-card' + (cls ? ' ' + cls : ''));
  if (title) c.append(C.mk('h2', null, title));
  return c;
}
function btn(cls, text, fn, icon) {
  const b = C.mk('button', cls); b.type = 'button';
  if (icon) b.append(C.ico(icon));
  b.append(C.mk('span', null, text)); b.onclick = fn; return b;
}
function select(label, value, options, onChange) {
  const l = C.mk('label', 'hw-field'); l.append(C.mk('span', null, label));
  const s = C.mk('select');
  for (const [k, t] of options) { const o = C.mk('option', null, t); o.value = k; if (String(k) === String(value)) o.selected = true; s.append(o); }
  s.onchange = () => onChange(s.value);
  l.append(s); return l;
}
function slider(label, value, min, max, step, fmt, onChange) {
  const l = C.mk('label', 'hw-field hw-range'); const head = C.mk('span'); const v = C.mk('b', null, fmt(value));
  head.append(label + ' ', v); l.append(head);
  const r = C.mk('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = value;
  r.oninput = () => { v.textContent = fmt(+r.value); onChange(+r.value, false); };
  r.onchange = () => onChange(+r.value, true);
  l.append(r); return l;
}

/* ---------- Schreiben ---------- */
function drawWrite(wrap) {
  const pr = progress(H.font, 1);
  if (!pr.ready) {
    const c = card(null, 'hw-start');
    c.append(C.mk('h2', null, 'Zuerst deine Handschrift aufnehmen'));
    c.append(C.mk('p', 'hw-mut', pr.basic ? `Du hast ${pr.basic} von 26 Kleinbuchstaben. Für einen Text brauchst du mindestens alle Kleinbuchstaben, besser auch Großbuchstaben, Ziffern und Satzzeichen.`
      : 'Schreib jeden Buchstaben ein paar Mal mit dem Finger oder Stift. Daraus setzt die App dann jeden getippten Text in deiner Schrift.'));
    c.append(btn('gold', pr.basic ? 'Weiter aufnehmen' : 'Handschrift aufnehmen', () => { H.view = 'record'; draw(); }, 'edit'));
    wrap.append(c);
    if (!pr.basic) return;
  }
  // KI-Hilfe (hw-ki.js, migration-39): fertiger Text landet im Textfeld unten
  wrap.append(kiCard(C, { card, btn, select, onUse: (text, paper) => {
    C.lsSet('hw-text', text); H.result = null; H.page = 0;
    if (paper && H.set.pattern !== paper) { H.set.pattern = paper; saveSettings(); }
    draw();
    requestAnimationFrame(() => root.querySelector('.hw-prev')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    C.toast('In deiner Handschrift: unten ansehen und speichern');
  } }));
  // Text
  const tc = card('Text');
  const ta = C.mk('textarea', 'hw-text'); ta.rows = 6; ta.maxLength = 20000; ta.placeholder = 'Hier deinen Text eintippen oder einfügen …';
  ta.value = C.lsGet('hw-text', ''); ta.setAttribute('aria-label', 'Text');
  let t = null;
  ta.oninput = () => { C.lsSet('hw-text', ta.value); clearTimeout(t); t = setTimeout(() => { H.result = null; H.page = 0; renderPreview(); }, 350); };
  tc.append(ta);
  wrap.append(tc);

  // Seite und Stift
  const s = H.set, oc = card(null, 'hw-opts');
  const grid = C.mk('div', 'hw-grid');
  const upd = (k, conv = v => v) => v => { s[k] = conv(v); saveSettings(); if (k === 'pattern') draw(); else { H.page = Math.min(H.page, 99); renderPreview(); } };
  grid.append(
    select('Vorlage', s.pattern, Object.entries(PATTERNS).map(([k, v]) => [k, v.t]), upd('pattern')),
    select('Format', s.size, Object.entries(SIZES).map(([k, v]) => [k, v.t]), upd('size')),
    select('Ausrichtung', s.landscape ? '1' : '0', [['0', 'Hochformat'], ['1', 'Querformat']], upd('landscape', v => v === '1')),
  );
  if (s.pattern === 'ruled' || s.pattern === 'ruled_margin' || s.pattern === 'blank') grid.append(select('Zeilenabstand', s.spacing, SPACINGS.map(m => [m, m + ' mm']), upd('spacing', Number)));
  grid.append(
    select('Papier', s.paper, Object.entries(PAPERS).map(([k, v]) => [k, v.t]), upd('paper')),
    select('Tinte', s.ink, Object.entries(INKS).map(([k, v]) => [k, v.t]), upd('ink')),
    select('Stift', s.pen, Object.entries(PENS).map(([k, v]) => [k, v.t]), upd('pen')),
  );
  oc.append(grid);
  const sl = C.mk('div', 'hw-grid hw-sliders');
  const live = (k) => (v, done) => { s[k] = v; if (done) { saveSettings(); renderPreview(); } };
  sl.append(
    slider('Größe', s.sizeK ?? 1, 0.6, 1.5, 0.05, v => Math.round(v * 100) + ' %', live('sizeK')),
    slider('Unruhe', s.realism, 0, 1, 0.05, v => Math.round(v * 100) + ' %', live('realism')),
    slider('Neigung', s.slant, -12, 12, 1, v => (v > 0 ? '+' : '') + v + '°', live('slant')),
    slider('Buchstabenabstand', s.letter, 0, 0.5, 0.02, v => Math.round(v * 100), live('letter')),
    slider('Wortabstand', s.word, 0.3, 1.4, 0.05, v => Math.round(v * 100), live('word')),
    slider('Druck im PDF', s.pressure, 0, 1, 0.1, v => v ? Math.round(v * 100) + ' %' : 'aus', live('pressure')),
  );
  oc.append(sl);
  const det = C.mk('details', 'hw-more'); const sum = C.mk('summary', null, 'Seite und Stift anpassen');
  det.append(sum, oc.querySelector('.hw-grid'), sl);
  det.open = C.lsGet('hw-opts-open', '0') === '1';
  det.ontoggle = () => C.lsSet('hw-opts-open', det.open ? '1' : '0');
  oc.replaceChildren(det);
  wrap.append(oc);

  // Vorschau
  const pc = card(null, 'hw-prev');
  const ph = C.mk('div', 'hw-prevh');
  ph.append(C.mk('h2', null, 'Vorschau'));
  const nav = C.mk('div', 'hw-nav');
  const prev = ib('back', 'Vorherige Seite', () => { H.page--; renderPreview(); });
  const lbl = C.mk('span', 'hw-pg');
  const next = ib('chev', 'Nächste Seite', () => { H.page++; renderPreview(); });
  const dice = btn('ghost sm hw-dice', 'Neu würfeln', () => { s.seed = (s.seed % 100000) + 1 + Math.floor(Math.random() * 1000); saveSettings(); renderPreview(); }, 'refresh');
  dice.title = 'Gleicher Text, andere Varianten und Schwankungen';
  nav.append(prev, lbl, next);
  ph.append(nav, dice);
  const cv = C.mk('canvas', 'hw-canvas'); cv.setAttribute('aria-label', 'Vorschau der Seite');
  const miss = C.mk('p', 'hw-miss hidden');
  pc.append(ph, C.mk('div', 'hw-paperbox'), miss);
  pc.querySelector('.hw-paperbox').append(cv);
  wrap.append(pc);

  // Export
  const ec = card('Aufs Gerät speichern', 'hw-export');
  ec.append(C.mk('p', 'hw-mut', 'Die Dateien landen nur auf diesem Gerät (Dateien/Downloads). Im Chat wird nichts geteilt.'));
  const row = C.mk('div', 'hw-exrow');
  row.append(
    btn('gold hw-ex-gn', 'Für GoodNotes (.goodnotes)', () => exportFile('goodnotes'), 'upload'),
    btn('ghost hw-ex-pdf', 'Als PDF', () => exportFile('pdf'), 'upload'),
  );
  ec.append(row);
  ec.append(C.mk('p', 'hw-hint', 'GoodNotes: In der .goodnotes-Datei ist jeder Strich echte Kugelschreiber-Tinte. Du kannst einzelne Striche radieren, verschieben und umfärben. Öffnen: Datei in GoodNotes importieren (Teilen → GoodNotes oder in GoodNotes: + → Importieren). Das PDF sieht überall gleich aus, in GoodNotes ist es aber ein Hintergrund und nicht radierbar.'));
  wrap.append(ec);

  requestAnimationFrame(renderPreview);
}
function currentLayout() {
  const s = H.set;
  const text = C.lsGet('hw-text', '');
  const key = JSON.stringify([text, s, H.rows.length, H.stamp]);
  if (H.result && H.resultKey === key) return H.result;
  const g = geometry(s);
  const res = layout(text || ' ', H.font, g, { size: s.sizeK ?? 1, slant: s.slant, letter: s.letter, word: s.word, realism: s.realism, seed: s.seed });
  if (!res.pages.length) res.pages.push({ strokes: [] });
  H.result = { ...res, g }; H.resultKey = key;
  return H.result;
}
function inkCss() { return `rgb(${INKS[H.set.ink]?.rgb.map(v => Math.round(v * 255)).join(',') || '20,40,160'})`; }
function renderPreview() {
  const cv = root?.querySelector('.hw-canvas'); if (!cv) return;
  const res = currentLayout(), g = res.g;
  H.page = Math.max(0, Math.min(H.page, res.pages.length - 1));
  const box = cv.parentElement, cssW = Math.max(200, Math.min(box.clientWidth || 600, 900));
  const k = cssW / g.w, dpr = Math.min(3, window.devicePixelRatio || 1);
  cv.style.width = cssW + 'px'; cv.style.height = Math.round(g.h * k) + 'px';
  cv.width = Math.round(cssW * dpr); cv.height = Math.round(g.h * k * dpr);
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawPaper(ctx, H.set, k);
  drawStrokes(ctx, res.pages[H.page].strokes, k, (PENS[H.set.pen] || PENS.medium).w, H.set.pressure, inkCss());
  const lbl = root.querySelector('.hw-pg'); if (lbl) lbl.textContent = `Seite ${H.page + 1} von ${res.pages.length}`;
  const [prev, , next] = root.querySelector('.hw-nav').children;
  prev.disabled = H.page === 0; next.disabled = H.page >= res.pages.length - 1;
  const miss = root.querySelector('.hw-miss');
  miss.classList.toggle('hidden', !res.missing.length);
  if (res.missing.length) {
    miss.replaceChildren(document.createTextNode(`Diese Zeichen hast du noch nicht geschrieben: ${res.missing.slice(0, 30).join(' ')} `));
    const a = btn('ghost sm', 'Jetzt aufnehmen', () => openRecorder(res.missing.find(c => ALL_KEYS.includes(c)) || res.missing[0]));
    miss.append(a);
  }
}
function drawStrokes(ctx, strokes, k, width, pressure, color) {
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const wf = p => 1 + pressure * ((p ?? 0.5) - 0.5) * 1.2;
  for (const s of strokes) {
    const pts = s.pts;
    if (pts.length === 1) { ctx.lineWidth = width * k; ctx.beginPath(); ctx.moveTo(pts[0][0] * k, pts[0][1] * k); ctx.lineTo(pts[0][0] * k + 0.01, pts[0][1] * k); ctx.stroke(); continue; }
    for (let i = 1; i < pts.length; i++) {
      ctx.lineWidth = Math.max(0.6, width * k * wf((pts[i - 1][2] + pts[i][2]) / 2));
      ctx.beginPath(); ctx.moveTo(pts[i - 1][0] * k, pts[i - 1][1] * k); ctx.lineTo(pts[i][0] * k, pts[i][1] * k); ctx.stroke();
    }
  }
}

/* ---------- Export ---------- */
async function exportFile(kind) {
  if (H.busy) return;
  const text = C.lsGet('hw-text', '').trim();
  if (!text) return C.toast('Tipp zuerst einen Text ein.');
  H.busy = true; root.classList.add('hw-busy');
  try {
    const res = currentLayout(), g = res.g, s = H.set;
    const rgb = (INKS[s.ink] || INKS.blue).rgb, w = (PENS[s.pen] || PENS.medium).w, size = [g.w, g.h];
    const name = 'Handschrift ' + new Date().toLocaleDateString('de-DE').replace(/\./g, '-');
    let bytes, file;
    if (kind === 'pdf') {
      bytes = await buildPdf(res.pages.map(p => ({ ops: [...paperOps(s), ...inkOps(p.strokes, g.h, { rgb, width: w, pressure: s.pressure })] })), size, { title: name });
      file = new File([bytes], name + '.pdf', { type: 'application/pdf' });
    } else {
      const paper = await buildPdf([{ ops: paperOps(s) }], size, { title: 'Papier' });
      bytes = await buildGoodnotes(res.pages, paper, { title: name, sizePt: size, color: [...rgb, 1], thickness: w * SCALE });
      file = new File([bytes], name + '.goodnotes', { type: 'application/octet-stream' });
    }
    await saveFile(file);
  } catch (e) {
    C.toast('Export fehlgeschlagen: ' + (e.message || e));
  } finally { H.busy = false; root.classList.remove('hw-busy'); }
}
// Erst über das Teilen-Menü des Geräts (iPad: „In GoodNotes öffnen“, „In Dateien sichern“), sonst als Download
async function saveFile(file) {
  if (window.__hwSaved) { window.__hwSaved(file); return; }   // Test-Haken
  const touch = matchMedia('(pointer:coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  C.toast('Gespeichert: ' + file.name);
}

/* ---------- Meine Handschrift ---------- */
const byCh = () => { const m = {}; for (const r of H.rows) (m[r.ch] ||= []).push(r); return m; };   // gespeicherte Varianten (auch ungenutzte)
const count = k => H.rows.reduce((n, r) => n + (r.ch === k), 0);
function drawRecord(wrap) {
  const tgt = H.set.target || 3;
  if (H.local) {
    const n = card(null, 'hw-note');
    n.append(C.mk('p', null, 'Die Datenbank ist noch nicht bereit (migration-38.sql fehlt). Deine Handschrift wird vorerst nur auf diesem Gerät gespeichert.'));
    wrap.append(n);
  }
  const pr = progress(byCh(), tgt);
  const top = card('Deine Handschrift');
  top.append(C.mk('p', 'hw-mut', 'Schreib jedes Zeichen mehrmals, jedes Mal in ein eigenes Kästchen. Je mehr Varianten, desto echter wirkt der Text, weil sich nie zwei gleiche Buchstaben wiederholen. Buchstabenpaare (en, er, ch …) machen die Verbindungen natürlicher. Nur du kannst deine Handschrift sehen.'));
  const row = C.mk('div', 'hw-toprow');
  row.append(select('Varianten je Zeichen', tgt, [[3, '3'], [4, '4'], [5, '5']], v => { H.set.target = +v; saveSettings(); draw(); }));
  const nextKey = ALL_KEYS.find(k => count(k) < tgt);
  if (nextKey) row.append(btn('gold hw-go', `Weiter mit „${nextKey}“`, () => openRecorder(nextKey), 'edit'));
  else row.append(C.mk('p', 'hw-done', 'Alle Zeichen fertig 🎉'));
  top.append(row);
  const bars = C.mk('div', 'hw-bars');
  for (const gr of pr.groups) {
    const b = C.mk('button', 'hw-bar' + (gr.k === H.group ? ' on' : '')); b.type = 'button';
    b.append(C.mk('span', null, gr.t), C.mk('small', null, `${gr.done}/${gr.total}`));
    const m = C.mk('i'); m.style.width = Math.round(100 * gr.done / gr.total) + '%'; b.append(m);
    b.onclick = () => { H.group = gr.k; draw(); };
    bars.append(b);
  }
  top.append(bars);
  wrap.append(top);

  const gr = GROUPS.find(g => g.k === H.group) || GROUPS[0];
  const gc = card(gr.t);
  const tiles = C.mk('div', 'hw-tiles' + (gr.k === 'pairs' ? ' pairs' : ''));
  for (const ch of gr.chars) {
    const n = count(ch), t = C.mk('button', 'hw-tile' + (n >= tgt ? ' full' : n ? ' part' : '')); t.type = 'button';
    t.setAttribute('aria-label', `${ch}: ${n} Varianten`);
    const rep = H.report?.[ch], bad = rep ? rep.saved - rep.used : 0;
    t.append(C.mk('b', null, ch), C.mk('small', null, n ? String(n) + (bad ? ` · ${bad} ⚠` : '') : '–'));
    if (bad) { t.classList.add('warn'); t.title = `${bad} von ${n} Varianten werden nicht benutzt (antippen für Details)`; }
    t.onclick = () => openRecorder(ch);
    tiles.append(t);
  }
  gc.append(tiles);
  wrap.append(gc);

  if (H.rows.length) {
    const dc = card(null, 'hw-danger');
    dc.append(btn('ghost danger', 'Ganze Handschrift löschen', () => C.openModal(box => {
      box.append(C.mk('h3', null, 'Ganze Handschrift löschen?'));
      box.append(C.mk('p', null, `Alle ${H.rows.length} geschriebenen Zeichen werden gelöscht. Das kann man nicht rückgängig machen.`));
      const r = C.mk('div', 'row');
      r.append(btn('ghost', 'Abbrechen', C.closeModal), btn('ghost danger', 'Löschen', async () => {
        try { await clearAll(); fontChanged(); C.closeModal(); draw(); C.toast('Handschrift gelöscht'); }
        catch (e) { C.toast('Löschen fehlgeschlagen: ' + (e.message || e)); }
      }));
      box.append(r);
    }), 'trash'));
    wrap.append(dc);
  }
}

/* ---------- Aufnahme eines Zeichens (Vollbild über der App) ---------- */
let REC = null;
function closeRecorder() {
  if (!REC) return;
  REC.el.remove(); window.removeEventListener('resize', REC.onResize);
  REC = null; document.body.classList.remove('hw-recording');
  if (root?.classList.contains('on')) draw();
}
function openRecorder(ch) {
  closeRecorder();
  const el = C.mk('div', 'hw-rec'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Zeichen aufnehmen');
  REC = { el, ch, cells: [], strokes: [], cur: null, penSeen: C.lsGet('hw-pen', '0') === '1', onResize: null };
  document.body.append(el); document.body.classList.add('hw-recording');
  REC.onResize = () => { if (REC) layoutPad(); };
  window.addEventListener('resize', REC.onResize);
  buildRecorder();
}
function buildRecorder() {
  const { el, ch } = REC, tgt = H.set.target || 3;
  el.replaceChildren();
  const head = C.mk('div', 'hw-rech');
  head.append(ib('close', 'Schließen', closeRecorder));
  const title = C.mk('div', 'hw-rect');
  const big = C.mk('b', 'hw-big', ch);
  title.append(big, C.mk('span', null, ch.length === 2 ? `Schreib „${ch}“ zusammen, wie du es in einem Wort schreibst, einmal pro Kästchen.`
    : `Schreib „${ch}“ in jedes Kästchen, jedes Mal ein bisschen natürlich anders. Sitzt auf der dicken Linie.`));
  head.append(title);
  const nav = C.mk('div', 'hw-recnav');
  const i = ALL_KEYS.indexOf(ch);
  nav.append(ib('back', 'Vorheriges Zeichen', () => { REC.ch = ALL_KEYS[(i - 1 + ALL_KEYS.length) % ALL_KEYS.length]; resetPad(); buildRecorder(); }));
  nav.append(ib('chev', 'Nächstes Zeichen', () => { REC.ch = ALL_KEYS[(i + 1) % ALL_KEYS.length]; resetPad(); buildRecorder(); }));
  head.append(nav);
  el.append(head);

  // schon gespeicherte Varianten
  const have = H.rows.filter(r => r.ch === ch);
  const saved = C.mk('div', 'hw-saved');
  const rep = H.report?.[ch];
  saved.append(C.mk('span', 'hw-mut', have.length ? `Gespeichert: ${have.length} · benutzt: ${rep?.used ?? 0}` : 'Noch keine Variante gespeichert'));
  for (const r of have) {
    const t = C.mk('div', 'hw-mini'), why = rep?.why?.[r.id];
    if (why) { t.classList.add('unused'); t.title = 'Wird nicht benutzt: ' + why + '. Am besten löschen und neu schreiben.'; t.append(C.mk('span', 'hw-why', why)); }
    t.append(miniCanvas(decodeGlyph(r)));
    const x = ib('close', 'Diese Variante löschen', async () => {
      try { await deleteGlyph(r.id); fontChanged(); buildRecorder(); } catch (e) { C.toast('Löschen fehlgeschlagen: ' + (e.message || e)); }
    });
    t.append(x); saved.append(t);
  }
  el.append(saved);

  const pad = C.mk('div', 'hw-pad');
  const cv = C.mk('canvas', 'hw-padcv'); cv.setAttribute('aria-label', 'Schreibfeld');
  pad.append(cv); el.append(pad);
  REC.cv = cv; REC.need = Math.max(1, tgt - have.length);
  if (REC.need < 1) REC.need = 1;
  const foot = C.mk('div', 'hw-recf');
  const tip = C.mk('p', 'hw-hint hw-pentip', REC.penSeen ? 'Apple Pencil erkannt: Deine Hand darf aufliegen, Finger zeichnen nicht.' : 'Tipp: Mit Apple Pencil oder Stift wird es am echtesten.');
  foot.append(tip);
  const r = C.mk('div', 'hw-recbtns');
  r.append(
    btn('ghost', 'Rückgängig', () => { REC.strokes.pop(); paint(); }, 'reply'),
    btn('ghost', 'Leeren', () => { REC.strokes = []; paint(); }, 'trash'),
    btn('gold hw-save', 'Speichern und weiter', saveCells, 'check'),
  );
  foot.append(r);
  el.append(foot);
  bindPad(cv);
  layoutPad();
}
function resetPad() { REC.strokes = []; REC.cur = null; }
function miniCanvas(g) {
  const cv = document.createElement('canvas'), W = 56, Hh = 56, dpr = Math.min(3, window.devicePixelRatio || 1);
  cv.width = W * dpr; cv.height = Hh * dpr; cv.style.width = W + 'px'; cv.style.height = Hh + 'px';
  const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const u = 15, ox = (W - g.w * u) / 2, by = 38;
  ctx.strokeStyle = 'rgba(128,128,140,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(4, by); ctx.lineTo(W - 4, by); ctx.stroke();
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--ink') || '#222'; ctx.lineWidth = 1.6; ctx.lineCap = ctx.lineJoin = 'round';
  for (const s of g.strokes) { ctx.beginPath(); s.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](ox + x * u, by + y * u)); if (s.length === 1) ctx.lineTo(ox + s[0][0] * u + 0.5, by + s[0][1] * u); ctx.stroke(); }
  return cv;
}
// Kästchen anordnen: Breite passt sich an (Handy 2–3 nebeneinander, iPad 4–5), Höhe aus der Breite
function layoutPad() {
  const pad = REC.cv.parentElement, W = pad.clientWidth || 360, pair = REC.ch.length === 2;
  const minW = pair ? 210 : 120, cols = Math.max(1, Math.min(REC.need, Math.floor(W / minW))), rows = Math.ceil(REC.need / cols);
  const cw = W / cols, availH = Math.max(160, (pad.clientHeight || 400));
  const ch = Math.min(cw * (pair ? 0.75 : 1.15), availH / rows, 420);
  REC.cells = [];
  for (let i = 0; i < REC.need; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const U = ch / 3.7;
    REC.cells.push({ x: c * cw, y: r * ch, w: cw, h: ch, U, base: r * ch + 2.55 * U, left: c * cw + 0.45 * U });
  }
  const H2 = rows * ch, dpr = Math.min(3, window.devicePixelRatio || 1);
  REC.cv.style.width = W + 'px'; REC.cv.style.height = H2 + 'px';
  REC.cv.width = Math.round(W * dpr); REC.cv.height = Math.round(H2 * dpr); REC.dpr = dpr;
  paint();
}
function paint() {
  const cv = REC.cv, ctx = cv.getContext('2d');
  ctx.setTransform(REC.dpr, 0, 0, REC.dpr, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink').trim() || '#15151a', acc = css.getPropertyValue('--accent').trim() || '#5b5bf0';
  for (const c of REC.cells) {
    ctx.strokeStyle = 'rgba(128,128,150,.28)'; ctx.lineWidth = 1; ctx.setLineDash([]);
    ctx.strokeRect(c.x + 3.5, c.y + 3.5, c.w - 7, c.h - 7);
    const line = (y, dash, w, col) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(c.x + 8, y); ctx.lineTo(c.x + c.w - 8, y); ctx.stroke(); };
    line(c.base - 2 * c.U, [4, 5], 1, 'rgba(128,128,150,.35)');   // Oberlänge / Großbuchstaben
    line(c.base - c.U, [4, 5], 1, 'rgba(128,128,150,.55)');       // x-Höhe
    line(c.base, [], 2, acc);                                    // Grundlinie
    line(c.base + 0.9 * c.U, [4, 5], 1, 'rgba(128,128,150,.35)'); // Unterlänge
  }
  ctx.setLineDash([]);
  // Vorlage blass im ersten leeren Kästchen
  const used = new Set(REC.strokes.map(s => s.cell));
  const free = REC.cells.findIndex((_, i) => !used.has(i));
  if (free >= 0 && !REC.cur) {
    const c = REC.cells[free];
    ctx.fillStyle = 'rgba(128,128,150,.16)'; ctx.font = `${c.U * 1.45}px ui-serif, Georgia, serif`; ctx.textBaseline = 'alphabetic';
    ctx.fillText(REC.ch, c.left + c.U * 0.3, c.base);
  }
  ctx.strokeStyle = ink; ctx.lineCap = ctx.lineJoin = 'round';
  for (const s of [...REC.strokes, REC.cur].filter(Boolean)) {
    const U = REC.cells[s.cell].U;
    for (let i = 1; i < s.pts.length; i++) {
      ctx.lineWidth = Math.max(1, U * 0.05 * (0.6 + 0.8 * (s.pts[i][2] ?? 0.5)));
      ctx.beginPath(); ctx.moveTo(s.pts[i - 1][0], s.pts[i - 1][1]); ctx.lineTo(s.pts[i][0], s.pts[i][1]); ctx.stroke();
    }
    if (s.pts.length === 1) { ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(s.pts[0][0], s.pts[0][1], U * 0.035, 0, 7); ctx.fill(); }
  }
}
function bindPad(cv) {
  const pos = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType === 'pen' && !REC.penSeen) { REC.penSeen = true; C.lsSet('hw-pen', '1'); const t = REC.el.querySelector('.hw-pentip'); if (t) t.textContent = 'Apple Pencil erkannt: Deine Hand darf aufliegen, Finger zeichnen nicht.'; }
    if (REC.penSeen && e.pointerType === 'touch') return;   // Handballen ignorieren
    if (REC.cur) return;
    const [x, y] = pos(e);
    const cell = REC.cells.findIndex(c => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h);
    if (cell < 0) return;
    e.preventDefault(); try { cv.setPointerCapture?.(e.pointerId); } catch {}
    REC.cur = { cell, id: e.pointerId, pen: e.pointerType === 'pen', pts: [[x, y, e.pointerType === 'pen' ? e.pressure : 0.5, e.timeStamp]] };
    paint();
  });
  cv.addEventListener('pointermove', e => {
    const s = REC?.cur; if (!s || e.pointerId !== s.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents?.(); 
    for (const ev of (evs?.length ? evs : [e])) {
      const last = s.pts[s.pts.length - 1];
      if (ev.timeStamp < last[3]) continue;   // manche Browser liefern Zwischenpunkte doppelt oder rückwärts
      const [x, y] = pos(ev);
      if (x === last[0] && y === last[1]) continue;
      s.pts.push([x, y, s.pen ? ev.pressure : 0.5, ev.timeStamp]);
    }
    paint();
  });
  const end = e => {
    const s = REC?.cur; if (!s || e.pointerId !== s.id) return;
    REC.cur = null;
    if (!s.pen) synthPressure(s.pts);
    REC.strokes.push(s); paint();
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('touchstart', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });   // kein Scrollen/Zoomen beim Schreiben
}
// Finger/Maus haben keinen Druck: langsamer = mehr Druck, an Anfang und Ende etwas leichter (wie ein echter Stift)
function synthPressure(pts) {
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const v = Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1, b[3] - a[3]);   // px/ms
    const edge = Math.min(1, Math.min(i, pts.length - 1 - i) / 3);
    pts[i][2] = Math.max(0.2, Math.min(0.9, 0.78 - v * 0.18)) * (0.75 + 0.25 * edge);
  }
}
async function saveCells() {
  if (!REC || REC.saving) return;
  const byCell = new Map();
  for (const s of REC.strokes) { if (!byCell.has(s.cell)) byCell.set(s.cell, []); byCell.get(s.cell).push(s); }
  if (!byCell.size) {   // nichts geschrieben: einfach zum nächsten Zeichen
    const tgt = H.set.target || 3, nk = ALL_KEYS.find(k => k !== REC.ch && count(k) < tgt);
    if (nk) { REC.ch = nk; resetPad(); buildRecorder(); } else closeRecorder();
    return;
  }
  REC.saving = true; REC.el.classList.add('hw-busy');
  const ch = REC.ch;
  try {
    for (const [ci, strokes] of [...byCell].sort((a, b) => a[0] - b[0])) {
      const c = REC.cells[ci];
      const g = encodeGlyph(strokes.map(s => s.pts.map(([x, y, p, t]) => [(x - c.left) / c.U, (y - c.base) / c.U, p, t])), ch);
      if (g) await addGlyph(ch, g);
    }
    fontChanged();
    const tgt = H.set.target || 3;
    const nk = count(ch) < tgt ? ch : ALL_KEYS.find((k, i) => i > ALL_KEYS.indexOf(ch) && count(k) < tgt) || ALL_KEYS.find(k => count(k) < tgt);
    REC.saving = false; REC.el.classList.remove('hw-busy');
    if (nk) { REC.ch = nk; resetPad(); buildRecorder(); C.toast(`„${ch}“ gespeichert`); }
    else { closeRecorder(); C.toast('Alle Zeichen fertig 🎉'); }
  } catch (e) {
    fontChanged();
    REC.saving = false; REC.el.classList.remove('hw-busy');
    C.toast('Speichern fehlgeschlagen: ' + (e.message || e));
    buildRecorder();
  }
}
// für Tests
export const _state = () => ({ H, REC });
