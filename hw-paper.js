// Seitenvorlagen für das Handschrift-Tool: Format, Ausrichtung, Muster, Papierfarbe.
// Liefert die Zeilen, auf die geschrieben wird, und das Papier als PDF-Zeichenbefehle
// (für den PDF-Export und als Hintergrund in der .goodnotes-Datei). Alle Maße in PDF-Punkten, Ursprung oben links.

const MM = 72 / 25.4;
export const SIZES = {
  a4: { t: 'A4', w: 210 * MM, h: 297 * MM },
  a5: { t: 'A5', w: 148 * MM, h: 210 * MM },
  letter: { t: 'US Letter', w: 612, h: 792 },
};
export const PATTERNS = {
  ruled: { t: 'Liniert' },
  ruled_margin: { t: 'Liniert mit Rand' },
  squared: { t: 'Kariert' },
  dotted: { t: 'Punkte' },
  blank: { t: 'Blanko' },
};
export const SPACINGS = [6, 7, 8, 9, 10];   // Zeilenabstand in mm (liniert/blanko); kariert/Punkte: Kästchen 5 mm, Zeile = 2 Kästchen
export const PAPERS = {
  white: { t: 'Weiß', bg: [1, 1, 1], line: [0.74, 0.8, 0.9], dot: [0.62, 0.67, 0.75] },
  cream: { t: 'Gelblich', bg: [0.985, 0.968, 0.91], line: [0.72, 0.76, 0.84], dot: [0.6, 0.62, 0.68] },
  gray: { t: 'Grau', bg: [0.93, 0.93, 0.94], line: [0.7, 0.72, 0.76], dot: [0.55, 0.57, 0.6] },
};
export const DEFAULT_PAGE = { size: 'a4', landscape: false, pattern: 'ruled', spacing: 8, paper: 'white' };

export function pageSize(p) {
  const s = SIZES[p.size] || SIZES.a4;
  return p.landscape ? [s.h, s.w] : [s.w, s.h];
}

// Geometrie einer Seite: Größe, Ränder und die Grundlinien (y), auf denen die Schrift sitzt
export function geometry(p0) {
  const p = { ...DEFAULT_PAGE, ...p0 };
  const [w, h] = pageSize(p);
  const grid = 5 * MM;
  const sq = p.pattern === 'squared' || p.pattern === 'dotted';
  const step = sq ? 2 * grid : (SPACINGS.includes(+p.spacing) ? +p.spacing : 8) * MM;
  const left = p.pattern === 'ruled_margin' ? 25 * MM + 4 : sq ? 3 * grid : 15 * MM;
  const right = w - (sq ? 2 * grid : 12 * MM);
  // erste Zeile: liniert wie Schulpapier etwa 2,5 cm vom oberen Rand, kariert auf einer Gitterlinie
  const first = sq ? Math.ceil((22 * MM) / grid) * grid : 22 * MM + step;
  const lines = [];
  for (let y = first; y <= h - 12 * MM; y += step) lines.push(y);
  // x-Höhe (Höhe von a, e, n …): etwa ein Drittel des Zeilenabstands
  return { w, h, step, left, right, lines, xh: step * 0.34, grid, p };
}

const n = v => (Math.round(v * 100) / 100).toString();
const rgb = c => c.map(v => n(v)).join(' ');
// PDF-Befehle fürs Papier (y im PDF wächst nach oben, darum h - y)
export function paperOps(p0) {
  const g = geometry(p0), p = g.p, col = PAPERS[p.paper] || PAPERS.white, { w, h } = g;
  const ops = [`${rgb(col.bg)} rg 0 0 ${n(w)} ${n(h)} re f`];
  const lw = 0.45;
  if (p.pattern === 'ruled' || p.pattern === 'ruled_margin') {
    ops.push(`${rgb(col.line)} rg`);
    for (const y of g.lines) ops.push(`0 ${n(h - y - lw / 2)} ${n(w)} ${lw} re f`);
    if (p.pattern === 'ruled_margin') ops.push(`0.93 0.55 0.55 rg ${n(25 * MM)} 0 0.6 ${n(h)} re f`);
  } else if (p.pattern === 'squared') {
    ops.push(`${rgb(col.line)} rg`);
    for (let y = g.grid; y < h; y += g.grid) ops.push(`0 ${n(h - y - 0.2)} ${n(w)} 0.4 re f`);
    for (let x = g.grid; x < w; x += g.grid) ops.push(`${n(x - 0.2)} 0 0.4 ${n(h)} re f`);
  } else if (p.pattern === 'dotted') {
    ops.push(`${rgb(col.dot)} rg`);
    const r = 0.55;
    for (let y = g.grid; y < h; y += g.grid) for (let x = g.grid; x < w; x += g.grid) ops.push(`${n(x - r)} ${n(h - y - r)} ${n(2 * r)} ${n(2 * r)} re f`);
  }
  return ops;
}

// Für die Vorschau im Browser: Papier auf ein Canvas (Maßstab k Pixel je Punkt)
export function drawPaper(ctx, p0, k) {
  const g = geometry(p0), p = g.p, col = PAPERS[p.paper] || PAPERS.white;
  const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`;
  ctx.fillStyle = css(col.bg); ctx.fillRect(0, 0, g.w * k, g.h * k);
  ctx.fillStyle = css(p.pattern === 'dotted' ? col.dot : col.line);
  const lw = Math.max(0.6, 0.45 * k);
  if (p.pattern === 'ruled' || p.pattern === 'ruled_margin') {
    for (const y of g.lines) ctx.fillRect(0, y * k - lw / 2, g.w * k, lw);
    if (p.pattern === 'ruled_margin') { ctx.fillStyle = 'rgb(237,140,140)'; ctx.fillRect(25 * MM * k, 0, Math.max(0.8, 0.6 * k), g.h * k); }
  } else if (p.pattern === 'squared') {
    for (let y = g.grid; y < g.h; y += g.grid) ctx.fillRect(0, y * k - lw / 2, g.w * k, lw);
    for (let x = g.grid; x < g.w; x += g.grid) ctx.fillRect(x * k - lw / 2, 0, lw, g.h * k);
  } else if (p.pattern === 'dotted') {
    const r = Math.max(0.7, 0.55 * k);
    for (let y = g.grid; y < g.h; y += g.grid) for (let x = g.grid; x < g.w; x += g.grid) ctx.fillRect(x * k - r, y * k - r, 2 * r, 2 * r);
  }
  return g;
}
