// Free for All Shooter: Spielregeln (Bewegung, Waffen, Schaden, Heilung, Kisten, Zone, Kills, Rundenende).
// Kein DOM, kein three.js. step() bekommt nur Eingaben pro Person und schreibt in G.ev, was passiert ist (Grafik, Ton, Anzeigen).
// Netzspiel (ffa-net.js), G.role:
//   'host'   Dieses Gerät ist Spielleiter: rechnet Computer-Gegner, Leben, Kills, Kisten, Zone und Neueinstieg. Allein ist das immer so.
//   'client' rechnet nur die eigene Figur (laufen, schießen, nachladen, heilen). Was andere betrifft, landet in G.out und geht an den Spielleiter.
// Figuren anderer Geräte haben net = true: Ihre Bewegung kommt aus dem Netz, hier wird nur geprüft, was der Spielleiter entscheidet.
import { MID, LAND_R, SEA, SY, rng, fits, ray, clear, floorY } from './ffa-world.js';

export const ROUND = 300, RESPAWN = 3, PROTECT = 3, KILL_HP = 50, MAX_HP = 100, MAX_SH = 100;
export const EYE = 1.62, RUN = 6, JUMP = 7.7, GRAV = 23;
export const SHIP = { y: 44, from: 40, time: 9 };          // Luftschiff: Höhe, Startabstand von der Mitte, Flugzeit

// dmg Schaden, head Kopftreffer, rate Schüsse/s, mag Magazin, load Nachladen in s, near/far Entfernung (voller → geringster Schaden), low = Anteil in der Ferne,
// spread Streuung in rad (Hüfte), ads Anteil der Streuung beim Zielen, kick Rückstoß in rad, fov Bildwinkel beim Zielen
export const WEAPONS = {
  pistol:  { t: 'Pistole', hint: 'Schnell gezogen', dmg: 22, head: 33, rate: 4, mag: 12, load: 1.2, near: 22, far: 50, low: .6, spread: .014, ads: .35, kick: .014, fov: 50, res: 4 },
  rifle:   { t: 'Sturmgewehr', hint: 'Stark auf mittlere Entfernung', dmg: 18, head: 27, rate: 8, mag: 30, load: 2, near: 36, far: 70, low: .7, spread: .024, ads: .4, kick: .009, fov: 44, res: 3 },
  shotgun: { t: 'Schrotflinte', hint: 'Stark aus der Nähe', dmg: 11, head: 14, pellets: 8, rate: 1.1, mag: 5, load: 2.5, near: 12, far: 28, low: .25, spread: .058, ads: .8, kick: .045, fov: 54, res: 4 },
  sniper:  { t: 'Scharfschützen\u00ADgewehr', hint: 'Zielfernrohr, stark aus der Ferne', dmg: 75, head: 150, rate: .8, mag: 5, load: 2.8, near: 200, far: 201, low: 1, spread: .06, ads: .01, kick: .05, fov: 15, res: 3, scope: true },
};
export const WKEYS = Object.keys(WEAPONS);
export const HEALS = {
  band:   { t: 'Verbände', hint: '3 Stück, je 35 Leben', n: 3, hp: 35, time: 2 },
  shield: { t: 'Schildtrank', hint: '2 Stück, je 50 Schild', n: 2, sh: 50, time: 2 },
  medi:   { t: 'Medikoffer', hint: '1 Stück, volles Leben', n: 1, hp: 100, time: 5 },
};
// Zone: ab t schrumpft sie in 30 s auf r; draußen gibt es dmg Schaden pro Sekunde
export const ZONE = [{ t: 0, r: 50, dmg: 0 }, { t: 45, r: 34, dmg: 5 }, { t: 120, r: 22, dmg: 8 }, { t: 195, r: 12, dmg: 12 }], SHRINK = 30;
export const COLORS = [0x5B5BF0, 0xE5484D, 0x30A46C, 0xF5A524, 0xE93D9C, 0x12A5C4, 0x8E6C4A, 0x9BA1A6];
const NAMES = ['Klotzi', 'Würfelina', 'Ecki', 'Pixel-Paul', 'Bricky', 'Kanten-Kim', 'Blocko', 'Quadrata', 'Stapel-Sam'];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

export const dirOf = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
export const eye = p => [p.x, p.y + EYE, p.z];
export const alive = p => p.st === 'alive';
export const noInput = () => ({ mx: 0, mz: 0, yaw: 0, pitch: 0, jump: false, fire: false, ads: false, reload: false, slot: -1, heal: false });

function newPlayer(id, name, color, o = {}) {
  return { id, name, color, bot: false, load: ['rifle', 'shotgun'], healKind: 'band', st: 'ship', x: 0, y: SHIP.y, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, sy: 0, ground: false,
    hp: MAX_HP, sh: 0, cur: 0, ammo: [], heals: { band: 0, shield: 0, medi: 0 }, reload: 0, cool: 0, bloom: 0, ads: false, healing: null, healT: 0, prot: 0, dead: 0,
    kills: 0, deaths: 0, shots: 0, hits: 0, dmgDone: 0, last: null, lastT: -99, open: 0, chest: -1, water: false, walk: 0, off: 0, trig: false, net: false, life: 0, uid: null, ...o };
}
// me: { name, load:[2 Waffen], heal }, bots: Anzahl, level: easy|medium|hard
// roster (Netzspiel): fertige Liste [{ uid, name, load, heal, bot, off }] statt me und bots; meUid = eigene Person
export function newGame(W, { me, bots = 5, roster = null, meUid = null, role = 'host', level = 'medium', seed = (Math.random() * 2 ** 32) >>> 0 } = {}) {
  const rnd = rng(seed), G = { W, rnd, level, t: 0, over: false, ev: [], players: [], chests: W.chests.map(c => ({ ...c, open: 0 })), zone: null, zc: [], ship: null, role, out: [], me: null };
  const a = rnd() * Math.PI * 2; G.ship = { dx: Math.cos(a), dz: Math.sin(a) };
  // Mittelpunkte der Zonen: jede liegt ganz in der vorigen, die letzte nie im Meer
  let cx = MID, cz = MID; G.zc = ZONE.map((z, i) => { if (i) { const b = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * Math.min(ZONE[i - 1].r - z.r, i === 1 ? 7 : 11); cx += Math.cos(b) * r; cz += Math.sin(b) * r; } return [cx, cz]; });
  if (roster) { roster.forEach((r, i) => addPlayer(G, r, i, meUid)); G.zone = zoneAt(G, 0); placeShip(G); return G; }
  G.players.push(newPlayer(0, me?.name || 'Du', COLORS[0], { load: [...(me?.load || ['rifle', 'shotgun'])], healKind: me?.heal || 'band' }));
  const names = [...NAMES];
  for (let i = 1; i <= bots; i++) G.players.push(newPlayer(i, names.splice(Math.floor(rnd() * names.length), 1)[0], COLORS[i % COLORS.length], botKit(rnd)));
  G.me = G.players[0]; G.players.forEach(p => { equip(p); });
  G.zone = zoneAt(G, 0); placeShip(G);
  return G;
}
function botKit(rnd) {
  const w1 = WKEYS[Math.floor(rnd() * 4)], rest = WKEYS.filter(k => k !== w1);
  return { bot: true, load: [w1, rest[Math.floor(rnd() * 3)]], healKind: ['band', 'shield', 'medi'][Math.floor(rnd() * 3)], off: .8 + rnd() * (SHIP.time - 3) };
}
// Computer-Gegner für die Teilnehmerliste eines Netzspiels
export function botRoster(n, rnd = Math.random) {
  const names = [...NAMES]; return Array.from({ length: n }, () => { const k = botKit(rnd); return { uid: null, name: names.splice(Math.floor(rnd() * names.length), 1)[0], bot: true, load: k.load, heal: k.healKind, off: k.off }; });
}
export const okLoad = l => Array.isArray(l) && l.length === 2 && l[0] !== l[1] && l.every(k => WEAPONS[k]);
export function addPlayer(G, r, id, meUid) {
  const p = newPlayer(id, String(r.name || '?').slice(0, 24), COLORS[id % COLORS.length], { uid: r.uid || null, bot: !!r.bot, load: okLoad(r.load) ? [...r.load] : ['rifle', 'shotgun'], healKind: HEALS[r.heal] ? r.heal : 'band', off: +r.off || 2 });
  p.net = p.bot ? G.role !== 'host' : p.uid !== meUid; if (p.uid && p.uid === meUid) G.me = p;
  equip(p); G.players[id] = p; return p;
}
export function equip(p) {
  p.hp = MAX_HP; p.sh = 0; p.cur = 0; p.reload = p.cool = p.bloom = p.healT = p.open = 0; p.healing = null; p.last = null; p.ads = false;
  p.ammo = p.load.map(k => ({ mag: WEAPONS[k].mag, res: WEAPONS[k].mag * WEAPONS[k].res }));
  p.heals = { band: 0, shield: 0, medi: 0 }; p.heals[p.healKind] = HEALS[p.healKind].n;
}
export const weapon = p => WEAPONS[p.load[p.cur]];

/* ---------- Zone ---------- */
export function zoneAt(G, t) {
  let i = 0; while (i + 1 < ZONE.length && t >= ZONE[i + 1].t) i++;
  const z = ZONE[i], prev = ZONE[Math.max(0, i - 1)], k = i ? clamp((t - z.t) / SHRINK, 0, 1) : 1, c0 = G.zc[Math.max(0, i - 1)], c1 = G.zc[i], n = ZONE[i + 1];
  const shrinking = i > 0 && k < 1, tgt = shrinking ? i : i + 1;
  return { r: prev.r + (z.r - prev.r) * k, x: c0[0] + (c1[0] - c0[0]) * k, z: c0[1] + (c1[1] - c0[1]) * k, dmg: z.dmg, stage: i, shrinking,
    next: ZONE[tgt] ? { x: G.zc[tgt][0], z: G.zc[tgt][1], r: ZONE[tgt].r } : null, wait: shrinking ? z.t + SHRINK - t : n ? n.t - t : 0 };
}
export const outside = (G, p) => Math.hypot(p.x - G.zone.x, p.z - G.zone.z) > G.zone.r;

/* ---------- Bewegung ---------- */
function placeShip(G) {
  const k = clamp(G.t / SHIP.time, 0, 1) * 2 - 1; G.ship.x = MID + G.ship.dx * SHIP.from * k; G.ship.z = MID + G.ship.dz * SHIP.from * k;
  G.players.forEach((p, i) => { if (p.st === 'ship') { const s = (i % 4 - 1.5) * 1.1, r = i < 4 ? -.7 : .7; p.x = G.ship.x + G.ship.dx * s - G.ship.dz * r; p.z = G.ship.z + G.ship.dz * s + G.ship.dx * r; p.y = SHIP.y; } });
}
function move(W, p, dt) {
  const was = p.ground, stepTo = (nx, nz) => {
    if (fits(W, nx, p.y, nz)) { p.x = nx; p.z = nz; return true; }
    if (!p.ground) return false;
    const ny = Math.floor(p.y + 1e-3) + 1;                                  // Stufe von einem Block einfach hochlaufen
    if (!fits(W, p.x, ny, p.z) || !fits(W, nx, ny, nz)) return false;
    p.sy -= ny - p.y; p.y = ny; p.x = nx; p.z = nz; return true;
  };
  if (!stepTo(p.x + p.vx * dt, p.z)) p.vx = 0;
  if (!stepTo(p.x, p.z + p.vz * dt)) p.vz = 0;
  const dx = p.x - MID, dz = p.z - MID, d = Math.hypot(dx, dz); if (d > LAND_R) { const nx = MID + dx / d * LAND_R, nz = MID + dz / d * LAND_R; if (fits(W, nx, p.y, nz)) { p.x = nx; p.z = nz; } }
  const ny = p.y + p.vy * dt; p.ground = false;
  if (fits(W, p.x, ny, p.z)) {
    if (was && p.vy <= 0 && fits(W, p.x, p.y - 1, p.z) && !fits(W, p.x, p.y - 1.05, p.z)) { p.sy += 1; p.y -= 1; p.ground = true; p.vy = 0; } else p.y = ny;   // Stufe hinunter: am Boden bleiben
  } else if (p.vy <= 0) { p.y = Math.max(Math.floor(ny + 1e-6) + 1, 1); p.ground = true; p.vy = 0; } else p.vy = 0;
  p.sy *= Math.exp(-14 * dt);
}
export const eyeSmooth = p => p.y + EYE + clamp(p.sy, -1.2, 1.2);

function walk(G, p, inp, dt) {
  const W = G.W, w = weapon(p), l = Math.hypot(inp.mx, inp.mz), k = l > 1 ? 1 / l : 1, mx = inp.mx * k, mz = inp.mz * k;
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw), wx = -s * mz + c * mx, wz = -c * mz - s * mx;
  if (p.st === 'drop') {
    const h = p.y - floorY(W, p.x, p.z, p.y + .5), glide = h < 11; p.glide = glide;
    p.vx += (wx * 12 - p.vx) * Math.min(1, dt * 3); p.vz += (wz * 12 - p.vz) * Math.min(1, dt * 3);
    p.vy += ((glide ? -6 : -16) - p.vy) * Math.min(1, dt * (glide ? 5 : 1.6));
    move(W, p, dt); p.sy = 0;
    if (p.ground) { p.st = 'alive'; p.prot = PROTECT; p.vx *= .3; p.vz *= .3; G.ev.push({ e: 'land', p }); }
    return;
  }
  p.water = p.y < SEA - .8;
  const sp = RUN * (p.water ? .55 : 1) * (p.ads ? (w.scope ? .45 : .65) : 1) * (p.healing ? .55 : 1) * (mz < -.1 ? .85 : 1), acc = Math.min(1, dt * (p.ground ? 13 : 4));
  p.vx += (wx * sp - p.vx) * acc; p.vz += (wz * sp - p.vz) * acc;
  if (inp.jump && p.ground) { p.vy = JUMP; p.ground = false; G.ev.push({ e: 'jump', p }); }
  const air = !p.ground, fall = p.vy; p.vy = Math.max(-30, p.vy - GRAV * dt); if (p.water && p.vy < -3) p.vy = -3;
  move(W, p, dt);
  if (air && p.ground && fall < -9) G.ev.push({ e: 'thud', p });
  if (p.ground) { const v = Math.hypot(p.vx, p.vz) * dt, a = Math.floor(p.walk / 2.2); p.walk += v; if (Math.floor(p.walk / 2.2) !== a) G.ev.push({ e: 'step', p }); }
}

/* ---------- Schießen und Schaden ---------- */
// Trifft ein Strahl den Quader? Entfernung oder Infinity
function slab(o, d, x0, y0, z0, x1, y1, z1) {
  let a = 0, b = Infinity; const lo = [x0, y0, z0], hi = [x1, y1, z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return Infinity; continue; }
    let t0 = (lo[i] - o[i]) / d[i], t1 = (hi[i] - o[i]) / d[i]; if (t0 > t1) [t0, t1] = [t1, t0];
    a = Math.max(a, t0); b = Math.min(b, t1); if (a > b) return Infinity;
  }
  return a;
}
export function hitPlayer(o, d, p) {
  const head = slab(o, d, p.x - .26, p.y + 1.38, p.z - .26, p.x + .26, p.y + 1.9, p.z + .26), body = slab(o, d, p.x - .36, p.y, p.z - .36, p.x + .36, p.y + 1.4, p.z + .36);
  return head < Infinity ? { t: head, head: true } : body < Infinity ? { t: body, head: false } : null;
}
export function trace(G, shooter, o, d, max = 160) {
  const b = ray(G.W, o, d, max); let t = b ? b.t : max, who = null, head = false;
  for (const q of G.players) { if (q === shooter || (q.st !== 'alive' && q.st !== 'drop')) continue; const h = hitPlayer(o, d, q); if (h && h.t < t) { t = h.t; who = q; head = h.head; } }
  return { t, who, head, block: who ? null : b, at: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] };
}
export const falloff = (w, t) => t <= w.near ? 1 : t >= w.far ? w.low : 1 - (1 - w.low) * (t - w.near) / (w.far - w.near);
export function spreadOf(p) {
  const w = weapon(p), v = Math.hypot(p.vx, p.vz) / RUN;
  return (p.ads ? w.spread * w.ads : w.spread) * (1 + v * (p.ads ? .5 : .7) + (p.ground ? 0 : 1.2)) + p.bloom;
}
function shoot(G, p) {
  const w = weapon(p), a = p.ammo[p.cur], o = eye(p), s = spreadOf(p), ends = [], sum = new Map();
  a.mag--; p.cool = 1 / w.rate; p.shots++;
  if (p.prot > 0) { p.prot = 0; G.ev.push({ e: 'unprotect', p }); }
  for (let i = 0; i < (w.pellets || 1); i++) {
    const r = s * Math.sqrt(G.rnd()), f = G.rnd() * Math.PI * 2, d = dirOf(p.yaw + Math.cos(f) * r / Math.max(.2, Math.cos(p.pitch)), p.pitch + Math.sin(f) * r), h = trace(G, p, o, d);
    ends.push({ at: h.at, n: h.block?.n || null, b: h.block ? G.W.get(h.block.x, h.block.y, h.block.z) : 0, who: h.who });
    if (h.who) { const x = sum.get(h.who) || { d: 0, head: false, at: h.at }; x.d += (h.head ? w.head : w.dmg) * falloff(w, h.t); x.head ||= h.head; sum.set(h.who, x); }
  }
  p.bloom = Math.min(.03, p.bloom + w.kick * .35);
  G.ev.push({ e: 'shot', p, w: p.load[p.cur], o, ends });
  if (sum.size) p.hits++;
  sum.forEach((x, q) => {
    const n = Math.round(x.d); if (G.role !== 'client') return hurt(G, q, n, p, { head: x.head, at: x.at });
    if (q.prot > 0) { G.ev.push({ e: 'blocked', p: q, by: p, at: x.at }); return; }
    G.ev.push({ e: 'hurt', p: q, by: p, n, head: x.head, at: x.at, zone: false, kill: false }); G.out.push({ e: 'hit', p: q.id, n, head: x.head, at: x.at });   // sofort anzeigen, der Spielleiter zieht das Leben ab
  });
}
// größter möglicher Schaden eines Schusses (Prüfung beim Spielleiter)
export const maxHit = k => { const w = WEAPONS[k]; return w ? w.head * (w.pellets || 1) : 0; };
export function hurt(G, q, n, by, { head = false, at = null, zone = false } = {}) {
  if (q.st !== 'alive' && q.st !== 'drop') return 0;
  if (!zone && q.prot > 0) { G.ev.push({ e: 'blocked', p: q, by, at }); return 0; }
  const real = Math.min(n, q.hp + (zone ? 0 : q.sh)); let left = n;
  if (!zone) { const s = Math.min(q.sh, left); q.sh -= s; left -= s; }       // die Zone geht am Schild vorbei
  q.hp = Math.max(0, q.hp - left);
  if (by && by !== q) { q.last = by; q.lastT = G.t; by.dmgDone += real; }
  G.ev.push({ e: 'hurt', p: q, by, n, head, at, zone, kill: q.hp <= 0 });
  if (q.hp <= 0) kill(G, q, by && by !== q ? by : q.last && G.t - q.lastT < 10 ? q.last : null, { head, zone });
  return real;
}
export const killAmmo = p => p.ammo.forEach((a, i) => { a.res += WEAPONS[p.load[i]].mag; });
function kill(G, q, by, { head, zone }) {
  q.st = 'dead'; q.dead = RESPAWN; q.deaths++; q.ads = false; q.healing = null; q.vx = q.vy = q.vz = 0;
  if (by) {
    by.kills++; by.lastKill = G.t;
    if (by.st === 'alive' || by.st === 'drop') { const all = by.hp + KILL_HP; by.hp = Math.min(MAX_HP, all); by.sh = Math.min(MAX_SH, by.sh + Math.max(0, all - MAX_HP)); if (!by.net) killAmmo(by); }
  }
  G.ev.push({ e: 'kill', p: q, by, head, zone, w: by && !zone ? by.load[by.cur] : null });
}
export function placeDrop(p, x, z, yaw) { equip(p); p.st = 'drop'; p.x = x; p.z = z; p.y = SY + 4; p.vx = p.vz = 0; p.vy = -6; p.prot = 1; p.yaw = yaw; p.pitch = -.5; p.ground = false; p.glide = false; p.sy = 0; }
// Nach dem Tod: neuer Absprung in der Zone, möglichst weit weg von den anderen
export function respawn(G, p) {
  let best = null; const z = G.zone.next && G.zone.shrinking ? G.zone.next : G.zone;
  for (let i = 0; i < 14; i++) {
    const a = G.rnd() * Math.PI * 2, r = Math.sqrt(G.rnd()) * Math.min(z.r * .85, 38); let x = z.x + Math.cos(a) * r, y = z.z + Math.sin(a) * r;
    const d = Math.hypot(x - MID, y - MID); if (d > 40) { x = MID + (x - MID) / d * 40; y = MID + (y - MID) / d * 40; }
    let near = 99; G.players.forEach(q => { if (q !== p && q.st === 'alive') near = Math.min(near, Math.hypot(q.x - x, q.z - y)); });
    if (!best || near > best.near) best = { x, z: y, near };
  }
  placeDrop(p, best.x, best.z, Math.atan2(best.x - z.x, best.z - z.z)); p.life++;
  G.ev.push({ e: 'spawn', p });
}

/* ---------- Heilen, Nachladen, Kisten ---------- */
export function pickHeal(p) {
  const h = p.heals;
  if (h.medi && p.hp <= 35) return 'medi'; if (h.band && p.hp < MAX_HP) return 'band';
  if (h.medi && p.hp < 75) return 'medi'; if (h.shield && p.sh < MAX_SH) return 'shield'; if (h.medi && p.hp < MAX_HP) return 'medi';
  return null;
}
export function applyHeal(p, kind) { const h = HEALS[kind]; p.hp = Math.min(MAX_HP, p.hp + (h.hp || 0)); p.sh = Math.min(MAX_SH, p.sh + (h.sh || 0)); }
export const healCount = p => p.heals.band + p.heals.shield + p.heals.medi;
function startReload(G, p) { const a = p.ammo[p.cur], w = weapon(p); if (p.reload > 0 || a.mag >= w.mag || a.res <= 0) return; p.reload = w.load; p.healing = null; G.ev.push({ e: 'reload', p }); }
function act(G, p, inp, dt) {
  const w = weapon(p), a = p.ammo[p.cur];
  p.cool = Math.max(0, p.cool - dt); p.bloom = Math.max(0, p.bloom - dt * .06); p.prot = Math.max(0, p.prot - dt);
  if (inp.slot >= 0 && inp.slot < p.load.length && inp.slot !== p.cur) { p.cur = inp.slot; p.reload = 0; p.cool = .35; p.bloom = 0; p.healing = null; p.ads = false; G.ev.push({ e: 'swap', p }); return; }
  p.ads = !!inp.ads && !p.reload && !p.healing;
  if (p.healing) {
    if (inp.fire && !p.trig) { p.healing = null; G.ev.push({ e: 'healstop', p }); }
    else if ((p.healT -= dt) <= 0) { p.heals[p.healing]--; if (G.role === 'client') G.out.push({ e: 'healed', kind: p.healing }); else applyHeal(p, p.healing); G.ev.push({ e: 'healed', p, kind: p.healing }); p.healing = null; }
  } else if (inp.heal && !p.healing) { const k = pickHeal(p); if (k) { p.healing = k; p.healT = HEALS[k].time; p.reload = 0; p.ads = false; G.ev.push({ e: 'heal', p, kind: k }); } else G.ev.push({ e: 'noheal', p }); }
  if (p.reload > 0) { if ((p.reload -= dt) <= 0) { p.reload = 0; const n = Math.min(w.mag - a.mag, a.res); a.mag += n; a.res -= n; G.ev.push({ e: 'reloaded', p }); } }
  else if (inp.reload) startReload(G, p);
  if (inp.fire && !p.reload && !p.healing && p.cool <= 0) { if (a.mag > 0) shoot(G, p); else if (a.res > 0) startReload(G, p); else if (!p.trig) { p.cool = .3; G.ev.push({ e: 'empty', p }); } }
  else if (a.mag === 0 && a.res > 0 && !p.reload && !p.healing && p.cool <= 0) startReload(G, p);
  p.trig = !!inp.fire; nearChest(G, p, dt);
}
// Kiste: kurz daneben stehen
function nearChest(G, p, dt) {
  const c = G.chests.findIndex(c => c.open <= 0 && Math.abs(c.y - p.y) < 1.5 && Math.hypot(c.x - p.x, c.z - p.z) < 1.9);
  if (c !== p.chest) { p.chest = c; p.open = 0; }
  if (c >= 0 && (p.open += dt) >= .7) { if (G.role === 'client') p.open = .7; else openChest(G, p, c); }
}
export function chestGift(p, kind) {
  if (kind === 'band') p.heals.band += 2; else if (kind !== 'ammo') p.heals[kind]++;
  p.ammo.forEach((a, k) => { a.res += WEAPONS[p.load[k]].mag * (kind === 'ammo' ? 3 : 1); });
}
function openChest(G, p, i) {
  const c = G.chests[i], r = G.rnd(); let kind = r < .36 ? 'band' : r < .7 ? 'shield' : r < .82 ? 'medi' : 'ammo';
  c.open = 45; p.chest = -1; p.open = 0;
  if (!p.net) chestGift(p, kind);
  G.ev.push({ e: 'chest', p, i, kind });
}

/* ---------- Ein Schritt ---------- */
// inputs: Map id → Eingabe (siehe noInput). dt in Sekunden, wird in Teilschritte von höchstens 1/60 s zerlegt.
export function step(G, dt, inputs) {
  if (G.over) return;
  const n = Math.max(1, Math.ceil(dt * 60 - 1e-6)); for (let i = 0; i < n && !G.over; i++) tick(G, dt / n, inputs, i === 0);
}
function tick(G, dt, inputs, first) {
  G.t += dt; const stage = G.zone.stage; G.zone = zoneAt(G, G.t); if (G.zone.stage !== stage) G.ev.push({ e: 'zone', stage: G.zone.stage });
  placeShip(G);
  G.chests.forEach(c => { if (c.open > 0 && (c.open -= dt) <= 0) c.open = 0; });
  for (const p of G.players) {
    if (p.st === 'gone') continue; if (p.net) { if (G.role !== 'client') guard(G, p, dt); continue; }
    const raw = inputs.get(p.id); if (!raw) continue;
    const inp = first ? raw : { ...raw, slot: -1, heal: false, reload: false };
    if (p.st === 'dead') { if ((p.dead -= dt) <= 0) { if (G.role === 'client') p.dead = 0; else respawn(G, p); } continue; }
    p.yaw = inp.yaw; p.pitch = clamp(inp.pitch, -1.54, 1.54);
    if (p.st === 'ship') { if (inp.jump || G.t >= SHIP.time) { p.st = 'drop'; p.y = SHIP.y - 1.5; p.vx = G.ship.dx * 6; p.vz = G.ship.dz * 6; p.vy = -3; G.ev.push({ e: 'leave', p }); } continue; }
    walk(G, p, inp, dt);
    if (p.st !== 'alive') continue;
    act(G, p, inp, dt);
    if (G.role !== 'client') burn(G, p, dt);
  }
  if (G.t >= ROUND && G.role === 'client') G.t = ROUND;            // das Ende meldet der Spielleiter
  else if (G.t >= ROUND) { G.t = ROUND; G.over = true; G.ev.push({ e: 'end', rank: ranking(G) }); }
}
function burn(G, p, dt) {
    if (G.zone.dmg && outside(G, p)) { p.zoneT = (p.zoneT || 0) + dt; if (p.zoneT >= .5) { p.zoneT -= .5; hurt(G, p, G.zone.dmg / 2, null, { zone: true }); } } else p.zoneT = 0;
}
// Spielleiter: Figur eines anderen Geräts (Bewegung kommt aus dem Netz)
function guard(G, p, dt) {
  if (p.st === 'dead') { if ((p.dead -= dt) <= 0) respawn(G, p); return; }
  if (p.st !== 'alive') return;
  p.prot = Math.max(0, p.prot - dt); nearChest(G, p, dt); burn(G, p, dt);
}
// Meiste Kills, dann weniger Tode, dann mehr Schaden
export const ranking = G => G.players.filter(p => !(p.bot && p.st === 'gone')).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.dmgDone - a.dmgDone || a.id - b.id);
export const canSee = (G, p, q) => clear(G.W, eye(p), [q.x, q.y + 1.5, q.z]) || clear(G.W, eye(p), [q.x, q.y + .8, q.z]);
