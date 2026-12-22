// Free for All Shooter: die Klötzchen-Insel (96 × 96 × 32 Blöcke zu je 1 m).
// - Die Map entsteht auf jedem Gerät aus demselben festen Startwert, sie muss also nie übertragen werden.
// - Zusammenstöße, Schuss-Strahlen (ray) und die Wegsuche der Computer-Gegner (path) rechnen direkt mit den Blöcken.
// - Kein DOM, kein three.js: wird in tests/unit/ffa.test.mjs geprüft.
// Achsen wie in three.js: x nach Osten, y nach oben, z nach Süden. Blickrichtung 0 schaut nach Norden (−z).

export const SX = 96, SY = 32, SZ = 96, MID = 48, SEA = 3;
export const LAND_R = 46.5;                       // so weit vom Mittelpunkt kommt man höchstens (dahinter ist Meer)

// Blockarten: [oben, Seite, Muster]. Muster: 0 Körnung, 1 Ziegel, 2 Bretter, 3 Gras-Kante, 4 Blech, 5 Putz
export const B = { air: 0, grass: 1, dirt: 2, stone: 3, sand: 4, path: 5, plank: 6, log: 7, leaf: 8, brick: 9, white: 10, roofR: 11, roofB: 12, cobble: 13, crate: 14, red: 15, blue: 16, yellow: 17, hay: 18, dark: 19, birch: 20, leaf2: 21, water: 22 };
export const LOOK = {
  1: [0x7CC04B, 0x8A6240, 3], 2: [0x8A6240, 0x8A6240, 0], 3: [0x9A9FA8, 0x8C919B, 0], 4: [0xEAD9A0, 0xDCC98C, 0], 5: [0xC9AE7C, 0xA98B5D, 0],
  6: [0xC79A5E, 0xB98B50, 2], 7: [0xB48A58, 0x6E4E30, 2], 8: [0x4E9E3F, 0x468F38, 0], 9: [0xC2694F, 0xB95F46, 1], 10: [0xF1EBDD, 0xEEE6D5, 5],
  11: [0xC94F3D, 0xB34333, 2], 12: [0x3F6FA8, 0x355F92, 2], 13: [0xA8ACB3, 0x9297A0, 1], 14: [0xD9A858, 0xC79447, 2], 15: [0xD8463C, 0xC93E35, 4],
  16: [0x3B82D0, 0x3373BB, 4], 17: [0xF0B93A, 0xDFA92F, 4], 18: [0xE8C75A, 0xD9B64A, 2], 19: [0x4A4F59, 0x424750, 0], 20: [0xD8CDB6, 0xEDE6D6, 0], 21: [0xE08A3C, 0xCF7A30, 0], 22: [0x6FD0EE, 0x6FD0EE, 4],
};

export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const hash2 = (x, z) => { let h = Math.imul(x, 374761393) + Math.imul(z, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), u = smooth(x - xi), v = smooth(z - zi);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export const HILL = [70, 26], QUARRY = [25, 69], WOOD = [23, 28];
export const PLACES = [['Dorf', 48, 46], ['Wald', 23, 28], ['Turm', 70, 26], ['Steinbruch', 25, 69], ['Hafen', 52, 77]];
const dist = (x, z, c) => Math.hypot(x + .5 - c[0], z + .5 - c[1]);

// Geländehöhe = Anzahl fester Blöcke
function height(x, z) {
  const dc = dist(x, z, [MID, MID]);
  let h = 5 + noise(x / 9 + 20, z / 9 + 7) * 2.6 - .7;
  h = 5 + (h - 5) * smooth((dc - 15) / 6);                                   // Dorfplatz eben
  const dh = dist(x, z, HILL); h += 9 * smooth(1 - (dh - 4) / 14);           // Hügel mit ebener Kuppe
  const dq = dist(x, z, QUARRY);
  if (dq < 18) {                                                             // Steinbruch: Mulde mit Rand und zwei Einfahrten
    const a = Math.atan2(z - QUARRY[1], x - QUARRY[0]), gap = Math.min(Math.abs(a + .75), Math.abs(a - 1.2)) < .32;
    h = h * smooth((dq - 10) / 6) + 4 * (1 - smooth((dq - 10) / 6)) + (gap ? 0 : 5 * Math.max(0, 1 - Math.abs(dq - 12.5) / 4.5));
  }
  if (z > 70 && x > 32 && x < 70) h = 5 + (h - 5) * smooth(Math.max(34 - x, x - 66, 72 - z) / 3);   // Hafen eben
  h -= Math.max(0, h - 1) * smooth((dc - 38) / 8);                           // Strand und Meeresboden
  if (x > 40 && x < 62 && z > 81) h = Math.min(h, 1 + Math.max(0, 83 - z) * 2);                      // Hafenbecken
  return clamp(Math.round(h), 1, 20);
}

export function makeWorld() {
  const d = new Uint8Array(SX * SY * SZ), at = (x, y, z) => (y * SZ + z) * SX + x;
  const get = (x, y, z) => x < 0 || z < 0 || x >= SX || z >= SZ || y >= SY ? 0 : y < 0 ? B.stone : d[at(x, y, z)];
  const set = (x, y, z, b) => { if (x >= 0 && z >= 0 && y >= 0 && x < SX && y < SY && z < SZ) d[at(x, y, z)] = b; };
  const fill = (x, y, z, w, h, l, b) => { for (let j = y; j < y + h; j++) for (let k = z; k < z + l; k++) for (let i = x; i < x + w; i++) set(i, j, k, b); };
  const rnd = rng(20261222), H = new Uint8Array(SX * SZ), hAt = (x, z) => H[clamp(z, 0, SZ - 1) * SX + clamp(x, 0, SX - 1)];

  // Gelände
  for (let z = 0; z < SZ; z++) for (let x = 0; x < SX; x++) {
    const h = height(x, z), dq = dist(x, z, QUARRY); H[z * SX + x] = h;
    const rock = dq < 16.5 || (dist(x, z, HILL) < 13 && noise(x / 4, z / 4 + 40) > .66);
    for (let y = 0; y < h; y++) set(x, y, z, y < h - 3 ? B.stone : rock ? (noise(x / 3, z / 3) > .72 ? B.cobble : B.stone) : h <= 4 ? B.sand : y === h - 1 ? B.grass : B.dirt);
  }
  // Wege: Platz und vier Straßen
  const paveAt = (x, z, b = B.path) => { const h = hAt(x, z); if (h > 4) set(x, h - 1, z, b); };
  for (let z = 42; z < 54; z++) for (let x = 42; x < 54; x++) if (Math.hypot(x - 47.5, z - 47.5) < 6.4) paveAt(x, z, B.cobble);
  const road = (x0, z0, x1, z1) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) * 2); for (let i = 0; i <= n; i++) { const x = Math.round(x0 + (x1 - x0) * i / n + Math.sin(i / 9) * .8), z = Math.round(z0 + (z1 - z0) * i / n); for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) paveAt(x + a, z + b); } };
  road(47, 54, 50, 76); road(42, 47, 30, 32); road(53, 44, 66, 34); road(43, 53, 34, 60);

  // Brunnen
  fill(46, 5, 46, 4, 1, 4, B.cobble); fill(47, 5, 47, 2, 1, 2, B.water); [[46, 46], [49, 46], [46, 49], [49, 49]].forEach(([x, z]) => fill(x, 6, z, 1, 2, 1, B.log)); fill(46, 8, 46, 4, 1, 4, B.roofB); fill(47, 9, 47, 2, 1, 2, B.roofB);

  // Häuser. door: Seite der Tür. Zwei Stockwerke haben innen eine Treppe.
  function house(x, z, w, l, { floors = 1, wall = B.white, roof = B.roofR, door = 's', base = 5 } = {}) {
    fill(x - 1, base, z - 1, w + 2, floors * 4 + 6, l + 2, 0);
    for (let k = z; k < z + l; k++) for (let i = x; i < x + w; i++) { for (let y = hAt(i, k); y < base; y++) set(i, y, k, B.cobble); set(i, base - 1, k, B.plank); }
    for (let f = 0; f < floors; f++) {
      const y = base + f * 4;
      fill(x, y, z, w, 4, l, wall); fill(x + 1, y, z + 1, w - 2, 3, l - 2, 0);
      for (const [i, k] of [[x, z], [x + w - 1, z], [x, z + l - 1], [x + w - 1, z + l - 1]]) fill(i, y, k, 1, 4, 1, B.log);
      fill(x + 1, y + 3, z + 1, w - 2, 1, l - 2, B.plank);
      for (let i = x + 2; i < x + w - 2; i++) if ((i - x) % 3) { set(i, y + 1, z, 0); set(i, y + 1, z + l - 1, 0); }
      for (let k = z + 2; k < z + l - 2; k++) if ((k - z) % 3) { set(x, y + 1, k, 0); set(x + w - 1, y + 1, k, 0); }
    }
    const mx = x + (w >> 1) - 1, mz = z + (l >> 1) - 1;
    if (door === 's' || door === 'n') { const k = door === 's' ? z + l - 1 : z; fill(mx, base, k, 2, 2, 1, 0); set(mx - 1, base + 1, k, wall); set(mx + 2, base + 1, k, wall); }
    else { const i = door === 'e' ? x + w - 1 : x; fill(i, base, mz, 1, 2, 2, 0); set(i, base + 1, mz - 1, wall); set(i, base + 1, mz + 2, wall); }
    for (let f = 0; f + 1 < floors; f++) {                                    // Treppe an der Nordwand
      const y = base + f * 4;
      for (let i = 0; i < 4; i++) { fill(x + 1 + i, y, z + 1, 1, 4, 1, 0); fill(x + 1 + i, y, z + 1, 1, i + 1, 1, B.plank); }
    }
    // Satteldach in Stufen, First entlang der längeren Seite
    const top = base + floors * 4 - 1, alongX = w >= l, n = (alongX ? l : w) + 2;
    for (let s = 0; s * 2 < n; s++) if (alongX) fill(x - 1, top + s, z - 1 + s, w + 2, 1, n - 2 * s, roof); else fill(x - 1 + s, top + s, z - 1, n - 2 * s, 1, l + 2, roof);
    for (let k = z + 1; k < z + l - 1; k++) for (let i = x + 1; i < x + w - 1; i++) set(i, top, k, B.plank);
  }
  house(33, 35, 9, 7, { floors: 2, wall: B.white, roof: B.roofR, door: 's' });
  house(54, 34, 8, 8, { wall: B.brick, roof: B.dark, door: 's' });
  house(33, 50, 7, 9, { wall: B.brick, roof: B.roofB, door: 'e' });
  house(55, 50, 9, 8, { floors: 2, wall: B.white, roof: B.roofB, door: 'w' });
  house(43, 34, 7, 6, { wall: B.birch, roof: B.roofR, door: 's' });
  house(40, 60, 7, 6, { wall: B.plank, roof: B.dark, door: 'e' });
  house(17, 18, 7, 6, { wall: B.log, roof: B.dark, door: 's', base: hAt(20, 21) });               // Waldhütte

  // Turm auf dem Hügel: Treppe außen herum, oben Zinnen
  {
    const [cx, cz] = HILL, g = hAt(cx, cz);
    for (let k = -4; k <= 4; k++) for (let i = -4; i <= 4; i++) { const x = cx + i, z = cz + k; for (let y = Math.min(g, hAt(x, z)); y < g; y++) set(x, y, z, y === g - 1 ? B.grass : B.dirt); for (let y = g; y < SY; y++) set(x, y, z, 0); H[z * SX + x] = g; }
    fill(cx - 2, g, cz - 2, 5, 8, 5, B.cobble);
    const steps = [[-3, 3], [-2, 3], [-1, 3], [0, 3], [1, 3], [2, 3], [3, 3], [3, 2]];
    steps.forEach(([i, k], n) => fill(cx + i, g, cz + k, 1, n + 1, 1, B.cobble));
    for (let k = -2; k <= 2; k++) for (let i = -2; i <= 2; i++) if ((Math.abs(i) === 2 || Math.abs(k) === 2) && !(i === 2 && k > 0)) { set(cx + i, g + 8, cz + k, B.cobble); if ((i + k) % 2 === 0) set(cx + i, g + 9, cz + k, B.cobble); }
    fill(cx, g + 8, cz, 1, 4, 1, B.log); fill(cx + 1, g + 10, cz, 2, 2, 1, B.red);
  }

  // Hafen: Stege, Boot, Container, Kran
  fill(47, 4, 77, 3, 1, 17, B.plank); fill(42, 4, 86, 13, 1, 2, B.plank);
  for (const [x, z] of [[47, 93], [49, 93], [47, 82], [49, 82], [42, 87], [54, 87]]) fill(x, 0, z, 1, 6, 1, B.log);
  fill(56, 2, 85, 4, 1, 7, B.plank); fill(56, 3, 84, 1, 2, 8, B.red); fill(59, 3, 84, 1, 2, 8, B.red); fill(57, 3, 92, 2, 2, 1, B.red); fill(57, 3, 84, 2, 2, 1, B.red); fill(57, 2, 85, 2, 2, 7, B.plank);
  const box = (x, y, z, w, l, b) => { fill(x, y, z, w, 3, l, b); if (w > l) fill(x, y, z + 1, w, 2, l - 2, 0); else fill(x + 1, y, z, w - 2, 2, l, 0); };
  box(37, 5, 74, 7, 4, B.blue); box(55, 5, 73, 7, 4, B.red); box(56, 8, 73, 4, 4, B.yellow); box(63, 5, 70, 4, 7, B.yellow);
  fill(52, 5, 78, 1, 9, 1, B.yellow); fill(46, 13, 78, 10, 1, 1, B.yellow); fill(47, 10, 78, 1, 3, 1, B.dark); fill(46, 9, 77, 3, 1, 3, B.crate);

  // Steinbruch: Pfeiler, Loren und Kisten
  for (const [x, z, h] of [[20, 65, 3], [29, 66, 2], [23, 74, 4], [30, 73, 2], [18, 71, 2]]) fill(x, hAt(x, z), z, 2, h, 2, B.cobble);
  fill(24, hAt(24, 68), 68, 3, 2, 1, B.dark); fill(26, hAt(26, 71), 71, 1, 1, 3, B.crate); fill(21, hAt(21, 68), 69, 1, 2, 1, B.crate);

  // Deckung im Dorf
  for (const [x, z, w, h, l, b] of [[41, 44, 1, 1, 2, B.hay], [41, 45, 1, 2, 1, B.hay], [54, 46, 2, 1, 1, B.crate], [54, 47, 1, 2, 1, B.crate], [45, 56, 3, 1, 1, B.cobble], [51, 57, 1, 2, 2, B.crate], [44, 42, 2, 1, 1, B.crate], [52, 41, 1, 1, 2, B.hay], [30, 46, 1, 2, 4, B.cobble], [65, 45, 1, 2, 4, B.cobble]]) fill(x, 5, z, w, h, l, b);

  // Bäume
  const free = (x, z, r) => { for (let k = z - r; k <= z + r; k++) for (let i = x - r; i <= x + r; i++) { const g = hAt(i, k); if (get(i, g - 1, k) !== B.grass || get(i, g, k)) return false; } return true; };
  function tree(x, z) {
    const g = hAt(x, z), h = 4 + Math.floor(rnd() * 3), birch = rnd() < .25, lf = birch ? B.leaf2 : B.leaf;
    for (let y = g + h - 2; y <= g + h + 1; y++) { const r = y >= g + h ? 1 : 2; for (let k = -r; k <= r; k++) for (let i = -r; i <= r; i++) if (!(Math.abs(i) === r && Math.abs(k) === r && (y === g + h + 1 || rnd() < .6)) && !get(x + i, y, z + k)) set(x + i, y, z + k, lf); }
    fill(x, g, z, 1, h, 1, birch ? B.birch : B.log);
  }
  for (let n = 0, i = 0; n < 27 && i < 900; i++) { const a = rnd() * 7, r = Math.sqrt(rnd()) * 17, x = Math.round(WOOD[0] + Math.cos(a) * r), z = Math.round(WOOD[1] + Math.sin(a) * r); if (free(x, z, 1)) { tree(x, z); n++; } }
  for (let n = 0, i = 0; n < 20 && i < 900; i++) { const x = 8 + Math.floor(rnd() * 80), z = 8 + Math.floor(rnd() * 72); if (Math.hypot(x - 48, z - 48) > 21 && dist(x, z, HILL) > 7 && free(x, z, 2)) { tree(x, z); n++; } }
  // verstreute Deckung: Felsen, Heuballen, Mauerstücke
  for (let n = 0, i = 0; n < 30 && i < 1500; i++) {
    const x = 8 + Math.floor(rnd() * 80), z = 8 + Math.floor(rnd() * 80);
    if (Math.hypot(x - 48, z - 48) < 18 || dist(x, z, HILL) < 7 || !free(x, z, 1)) continue;
    const g = hAt(x, z), t = rnd(); n++;
    if (t < .45) { fill(x, g, z, 2, 1, 2, B.stone); set(x, g + 1, z, B.cobble); } else if (t < .7) { fill(x, g, z, 2, 1, 1, B.hay); set(x, g + 1, z, B.hay); } else if (rnd() < .5) fill(x - 1, g, z, 3, 2, 1, B.cobble); else fill(x, g, z - 1, 1, 2, 3, B.cobble);
  }

  const W = { d, get, solid: (x, y, z) => { const b = get(x, y, z); return b !== 0; }, seed: 20261222 };
  W.chests = chests(W); W.nav = null;
  return W;
}

// oberster begehbarer Platz einer Säule, von yMax abwärts
export function floorY(W, x, z, yMax = SY) {
  x = Math.floor(x); z = Math.floor(z);
  for (let y = Math.min(SY, Math.floor(yMax)); y > 0; y--) if (W.solid(x, y - 1, z) && !W.solid(x, y, z) && !W.solid(x, y + 1, z)) return y;
  return 1;
}
// Kisten: feste Orte (Spalte und Höchsthöhe, damit sie im Haus und nicht auf dem Dach stehen)
function chests(W) {
  return [[39, 38, 8], [40, 40, 12], [59, 36, 8], [35, 56, 8], [61, 52, 8], [58, 56, 12], [45, 36, 8], [42, 62, 8], [21, 20, 9], [71, 27, 30], [25, 65, 12], [27, 77, 14], [40, 76, 7], [48, 92, 9], [58, 74, 7], [30, 37, 7], [78, 48, 14], [66, 62, 14]]
    .map(([x, z, m]) => ({ x: x + .5, y: floorY(W, x, z, m), z: z + .5 }));
}

/* ---------- Zusammenstöße ---------- */
// Passt ein Körper (halbe Breite r, Höhe h) mit den Füßen an diese Stelle?
export function fits(W, x, y, z, r = .3, h = 1.8) {
  const x1 = Math.floor(x + r), z1 = Math.floor(z + r), y1 = Math.floor(y + h - 1e-4);
  for (let j = Math.floor(y + 1e-4); j <= y1; j++) for (let k = Math.floor(z - r); k <= z1; k++) for (let i = Math.floor(x - r); i <= x1; i++) if (W.solid(i, j, k)) return false;
  return true;
}
// Strahl durch die Blöcke: erster fester Block oder null. o, dir: [x,y,z], dir hat Länge 1
export function ray(W, o, dir, max = 200) {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]), t = 0, ax = 0;
  const sx = Math.sign(dir[0]), sy = Math.sign(dir[1]), sz = Math.sign(dir[2]);
  const ix = sx ? Math.abs(1 / dir[0]) : Infinity, iy = sy ? Math.abs(1 / dir[1]) : Infinity, iz = sz ? Math.abs(1 / dir[2]) : Infinity;
  let tx = sx ? (sx > 0 ? x + 1 - o[0] : o[0] - x) * ix : Infinity, ty = sy ? (sy > 0 ? y + 1 - o[1] : o[1] - y) * iy : Infinity, tz = sz ? (sz > 0 ? z + 1 - o[2] : o[2] - z) * iz : Infinity;
  while (t <= max) {
    if (W.solid(x, y, z)) return { t, x, y, z, n: ax === 0 ? [-sx, 0, 0] : ax === 1 ? [0, -sy, 0] : [0, 0, -sz] };
    if (tx <= ty && tx <= tz) { x += sx; t = tx; tx += ix; ax = 0; } else if (ty <= tz) { y += sy; t = ty; ty += iy; ax = 1; } else { z += sz; t = tz; tz += iz; ax = 2; }
    if ((y >= SY && sy >= 0) || y < -1 || x < -40 || z < -40 || x > SX + 40 || z > SZ + 40) return null;
  }
  return null;
}
export function clear(W, a, b) {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...v); if (l < 1e-6) return true;
  return !ray(W, a, v.map(c => c / l), l);
}

/* ---------- Wegsuche ---------- */
// Knoten = Plätze, auf denen man stehen kann (Boden fest, zwei Blöcke Luft). Eine Stufe hoch, hinunter beliebig tief (es gibt keinen Fallschaden).
export function buildNav(W) {
  if (W.nav) return W.nav;
  const id = new Int32Array(SX * SY * SZ).fill(-1), nodes = [];
  for (let z = 1; z < SZ - 1; z++) for (let x = 1; x < SX - 1; x++) {
    if (Math.hypot(x + .5 - MID, z + .5 - MID) > LAND_R - 1.5) continue;
    for (let y = 1; y < SY - 1; y++) if (W.solid(x, y - 1, z) && !W.solid(x, y, z) && !W.solid(x, y + 1, z)) { id[(y * SZ + z) * SX + x] = nodes.length; nodes.push([x, y, z]); }
  }
  return (W.nav = { id, nodes, stamp: new Int32Array(nodes.length), cost: new Float32Array(nodes.length), from: new Int32Array(nodes.length), run: 0 });
}
const nodeAt = (N, x, y, z) => x < 0 || z < 0 || x >= SX || z >= SZ || y < 0 || y >= SY ? -1 : N.id[(y * SZ + z) * SX + x];
export function nearNode(W, x, y, z) {
  const N = buildNav(W); x = Math.floor(x); y = Math.floor(y + .3); z = Math.floor(z);
  for (let r = 0; r < 5; r++) for (let k = -r; k <= r; k++) for (let i = -r; i <= r; i++) if (Math.max(Math.abs(i), Math.abs(k)) === r) for (const j of [0, 1, -1, -2, 2, -3, -4]) { const n = nodeAt(N, x + i, y + j, z + k); if (n >= 0) return n; }
  return -1;
}
const FALL = [0, 1, ...Array.from({ length: 16 }, (_, i) => -1 - i)];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
// Liste von Wegpunkten [x,y,z] (Blockmitte) oder null
export function path(W, a, b, maxIter = 7000) {
  const N = buildNav(W), s = nearNode(W, ...a), e = nearNode(W, ...b); if (s < 0 || e < 0) return null;
  const run = ++N.run, [ex, ey, ez] = N.nodes[e], est = n => { const [x, y, z] = N.nodes[n]; return Math.hypot(x - ex, z - ez) + Math.abs(y - ey) * .5; };
  const heap = [], push = (f, n) => { let i = heap.length; heap.push([f, n]); while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return r; };
  N.stamp[s] = run; N.cost[s] = 0; N.from[s] = -1; push(est(s), s);
  let best = s, bestE = est(s), it = 0;
  while (heap.length && it++ < maxIter) {
    const [f, n] = pop(), g = N.cost[n], h = est(n); if (f > g + h + 1e-3) continue;
    if (h < bestE) { bestE = h; best = n; }
    if (n === e) { best = n; break; }
    const [x, y, z] = N.nodes[n];
    for (const [i, k] of DIRS) {
      let m = -1, dy = 0;
      for (const j of FALL) {
        m = nodeAt(N, x + i, y + j, z + k); if (m < 0) continue; dy = j; break;
      }
      if (m < 0) continue;
      if (dy > 0 && W.solid(x, y + 2, z)) continue;
      if (dy < 0) { let open = true; for (let q = dy + 2; q < 2; q++) if (W.solid(x + i, y + q, z + k)) open = false; if (!open) continue; }
      if (i && k) { const t = y + Math.max(0, dy); if (dy > 0 || W.solid(x + i, t, z) || W.solid(x + i, t + 1, z) || W.solid(x, t, z + k) || W.solid(x, t + 1, z + k)) continue; }
      const c = g + (i && k ? 1.42 : 1) + (dy > 0 ? .4 : dy < -1 ? .8 : 0) + (y < SEA ? 1.5 : 0);
      if (N.stamp[m] !== run || c < N.cost[m] - 1e-4) { N.stamp[m] = run; N.cost[m] = c; N.from[m] = n; push(c + est(m), m); }
    }
  }
  const out = []; for (let n = best; n >= 0; n = N.from[n]) { const [x, y, z] = N.nodes[n]; out.push([x + .5, y, z + .5]); }
  return out.reverse();
}
