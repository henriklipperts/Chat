// Schach-Spielbericht: Der Computer bewertet jede Stellung einer fertigen Partie, daraus werden Genauigkeit (in Prozent),
// Zug-Einstufungen (Bester Zug … Patzer) und eine Bewertungskurve. Alles läuft auf dem Gerät (Web Worker), nichts geht
// an einen Server. Ergebnisse werden in localStorage gemerkt (cs-review-v1, höchstens 25 Partien).
import { winPct } from './chess-rules.js';

const KEY = 'cs-review-v1';
export const CLASSES = {
  best:  { t: 'Bester Zug', sym: '★', c: 'best' },
  great: { t: 'Sehr gut', sym: '!', c: 'great' },
  good:  { t: 'Gut', sym: '✓', c: 'good' },
  inacc: { t: 'Ungenau', sym: '?!', c: 'inacc' },
  mist:  { t: 'Fehler', sym: '?', c: 'mist' },
  blund: { t: 'Patzer', sym: '??', c: 'blund' },
  forced:{ t: 'Einziger Zug', sym: '□', c: 'forced' },
};
const ORDER = ['best', 'great', 'good', 'inacc', 'mist', 'blund'];

function all() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } }
export function cached(id, history) {
  const e = all()[id];
  return e && e.h === history.join(' ') ? e.res : null;
}
export function store(id, history, res) {
  const a = all();
  a[id] = { h: history.join(' '), res, t: Date.now() };
  const ids = Object.keys(a).sort((x, y) => a[y].t - a[x].t);
  for (const k of ids.slice(25)) delete a[k];
  try { localStorage.setItem(KEY, JSON.stringify(a)); } catch {}
}

// Wert aus Sicht von Weiß in Centipawns (Matt = ±10000 minus Züge)
export const cpOf = r => r.mate != null ? (r.mate > 0 ? 10000 - r.mate * 10 : r.mate < 0 ? -10000 - r.mate * 10 : (r.score > 0 ? 10000 : -10000)) : r.score;
// Text für die Bewertungsleiste
export function evalText(r) {
  if (!r) return '';
  if (r.mate != null) return r.mate === 0 ? '#' : (r.mate > 0 ? 'M' : '−M') + Math.abs(r.mate);
  const v = r.score / 100;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1);
}

// res[i] = Bewertung der Stellung vor Halbzug i (res[n] = Endstellung). history = UCI-Züge, legalCount[i] = Zahl der erlaubten Züge
// Gibt { moves: [{ cls, loss, acc }], acc: { 1, 2 }, counts: { 1: {...}, 2: {...} } } zurück.
export function classify(res, history, legalCount = []) {
  const moves = [], accs = { 1: [], 2: [] }, counts = { 1: {}, 2: {} };
  for (let i = 0; i < history.length && i + 1 < res.length; i++) {
    const side = i % 2 === 0 ? 1 : 2, sgn = side === 1 ? 1 : -1;
    const before = winPct(cpOf(res[i])), after = winPct(cpOf(res[i + 1]));
    // Verlust an Gewinnchance aus Sicht der ziehenden Seite (0–100)
    const loss = Math.max(0, sgn * (before - after));
    const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
    let cls;
    if (legalCount[i] === 1) cls = 'forced';
    else if (res[i].best && res[i].best === history[i]) cls = 'best';
    else if (loss < 2) cls = 'great';
    else if (loss < 5) cls = 'good';
    else if (loss < 10) cls = 'inacc';
    else if (loss < 20) cls = 'mist';
    else cls = 'blund';
    // Matt verpasst/zugelassen wiegt immer schwer
    if (res[i + 1].mate != null && Math.sign(res[i + 1].mate) === -sgn && !(res[i].mate != null && Math.sign(res[i].mate) === -sgn)) cls = 'blund';
    moves.push({ cls, loss, acc });
    accs[side].push(acc);
    counts[side][cls] = (counts[side][cls] || 0) + 1;
  }
  // Genauigkeit: Mittel aus gewichtetem und harmonischem Mittel (große Fehler zählen stärker)
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const harm = a => a.length ? a.length / a.reduce((x, y) => x + 1 / Math.max(y, 5), 0) : null;
  const acc = s => accs[s].length ? Math.round(((mean(accs[s]) + harm(accs[s])) / 2) * 10) / 10 : null;
  return { moves, acc: { 1: acc(1), 2: acc(2) }, counts };
}

// Bewertungskurve (SVG). onPick(ply) beim Antippen. cur = gezeigter Halbzug.
export function graph(mk, res, cur, onPick) {
  const NS = 'http://www.w3.org/2000/svg', n = res.length, W = 300, Hh = 70;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'cs-graph'); svg.setAttribute('viewBox', `0 0 ${W} ${Hh}`); svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Bewertungskurve der Partie');
  const x = i => n <= 1 ? 0 : i / (n - 1) * W, y = r => Hh - winPct(cpOf(r)) / 100 * Hh;
  let d = `M0 ${Hh} `; res.forEach((r, i) => { d += `L${x(i).toFixed(1)} ${y(r).toFixed(1)} `; }); d += `L${W} ${Hh} Z`;
  const area = document.createElementNS(NS, 'path'); area.setAttribute('d', d); area.setAttribute('class', 'cs-g-w');
  const mid = document.createElementNS(NS, 'line'); mid.setAttribute('x1', 0); mid.setAttribute('x2', W); mid.setAttribute('y1', Hh / 2); mid.setAttribute('y2', Hh / 2); mid.setAttribute('class', 'cs-g-m');
  svg.append(area, mid);
  if (cur != null) {
    const c = document.createElementNS(NS, 'line'); c.setAttribute('x1', x(cur)); c.setAttribute('x2', x(cur)); c.setAttribute('y1', 0); c.setAttribute('y2', Hh); c.setAttribute('class', 'cs-g-c');
    svg.append(c);
  }
  svg.addEventListener('click', e => {
    const r = svg.getBoundingClientRect(); const i = Math.round((e.clientX - r.left) / r.width * (n - 1));
    onPick(Math.max(0, Math.min(n - 1, i)));
  });
  return svg;
}

// Zusammenfassung: Genauigkeit beider Seiten und Zahl der Züge je Einstufung
export function summary(mk, cl, names) {
  const box = mk('div', 'cs-rv-sum');
  const head = mk('div', 'cs-rv-acc');
  [1, 2].forEach(s => {
    const c = mk('div', 'cs-rv-p');
    c.append(mk('small', null, names[s]), mk('b', null, cl.acc[s] == null ? '–' : cl.acc[s].toLocaleString('de-DE') + ' %'), mk('small', 'cs-rv-l', 'Genauigkeit'));
    head.append(c);
  });
  box.append(head);
  const tbl = mk('div', 'cs-rv-tbl');
  for (const k of ORDER) {
    const a = cl.counts[1][k] || 0, b = cl.counts[2][k] || 0;
    const row = mk('div', 'cs-rv-row');
    row.append(mk('span', 'cs-rv-n', String(a)), mk('span', 'cs-rv-k ' + CLASSES[k].c, `${CLASSES[k].sym} ${CLASSES[k].t}`), mk('span', 'cs-rv-n', String(b)));
    tbl.append(row);
  }
  box.append(tbl);
  return box;
}
