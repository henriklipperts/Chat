// Free for All Shooter: Computer-Gegner. think() liefert jeden Schritt eine Eingabe wie von einem Menschen;
// Bots haben keine Sonderrechte (gleiche Waffen, gleiche Streuung, sie sehen nur, was in ihrem Blickfeld und nicht verdeckt ist).
import { path, floorY, MID } from './ffa-world.js';
import { WEAPONS, weapon, outside, canSee, pickHeal, noInput } from './ffa-rules.js';

// react Reaktionszeit s, err Zielfehler am Anfang (rad), min bleibender Fehler, turn Drehtempo rad/s, view Sichtweite m, rest Pause zwischen Feuerstößen s
export const LEVEL = {
  easy:   { react: .95, err: .16, min: .05, turn: 3, view: 34, rest: .9, move: .7 },
  medium: { react: .55, err: .10, min: .026, turn: 5, view: 46, rest: .5, move: .9 },
  hard:   { react: .28, err: .06, min: .012, turn: 9, view: 60, rest: .22, move: 1 },
};
const BEST = { pistol: 14, rifle: 22, shotgun: 6, sniper: 40 };
const wrap = a => { a = (a + Math.PI) % (Math.PI * 2); return (a < 0 ? a + Math.PI * 2 : a) - Math.PI; };
const toward = (a, b, m) => { const d = wrap(b - a); return a + Math.max(-m, Math.min(m, d)); };

export function think(G, b, dt) {
  const L = LEVEL[G.level] || LEVEL.medium, R = G.rnd, a = (b.ai ||= { look: 0, tgt: null, seen: 0, first: 0, path: null, pi: 0, plan: 0, goal: null, ex: 0, ey: 0, eT: 0, strafe: 1, sT: 0, burst: 0, stuck: 0, lx: 0, lz: 0, know: null, roam: 0 }), inp = noInput();
  inp.yaw = b.yaw; inp.pitch = b.pitch;
  if (b.st === 'dead') { a.tgt = a.path = a.goal = a.know = null; return inp; }
  if (b.st === 'ship') { inp.jump = G.t >= b.off; return inp; }
  if (b.st === 'drop') {                                                       // zu einer Kiste oder einem Platz in der Zone steuern
    if (!a.goal) a.goal = spot(G, b, true);
    const dx = a.goal[0] - b.x, dz = a.goal[2] - b.z, d = Math.hypot(dx, dz); inp.yaw = toward(b.yaw, Math.atan2(-dx, -dz), 5 * dt); inp.pitch = -.4; inp.mz = Math.min(1, d / 6);
    a.path = null; a.plan = 0; return inp;
  }

  // Umsehen: etwa viermal pro Sekunde
  if ((a.look -= dt) <= 0) {
    a.look = .22 + R() * .08; let best = null, bs = Infinity;
    for (const q of G.players) {
      if (q === b || (q.st !== 'alive' && q.st !== 'drop') || q.prot > .6) continue;
      const dx = q.x - b.x, dz = q.z - b.z, d = Math.hypot(dx, dz), ang = Math.abs(wrap(Math.atan2(-dx, -dz) - b.yaw)), fresh = b.last === q && G.t - b.lastT < 2;
      if (d > L.view || (ang > 1.15 && d > 4 && !fresh) || !canSee(G, b, q)) continue;
      const s = d * (q === a.tgt ? .6 : 1) * (fresh ? .5 : 1); if (s < bs) { bs = s; best = q; }
    }
    if (best) { if (a.tgt !== best) { a.tgt = best; a.first = G.t; a.seen = G.t; } a.seen = G.t; a.know = [best.x, best.y, best.z]; }
    else if (a.tgt && G.t - a.seen > .9) { a.tgt = null; a.plan = 0; }
    if (!a.tgt && b.last && G.t - b.lastT < 1.2) { a.know = [b.last.x, b.last.y, b.last.z]; a.plan = Math.min(a.plan, .1); }
  }
  const t = a.tgt && (a.tgt.st === 'alive' || a.tgt.st === 'drop') ? a.tgt : null; if (!t) a.tgt = null;
  const safe = !t && G.t - b.lastT > 2.5, out = outside(G, b), zn = G.zone, soon = zn.next && (zn.shrinking || zn.wait < 8) && Math.hypot(b.x - zn.next.x, b.z - zn.next.z) > zn.next.r - 1;

  let gx = 0, gz = 0, run = false;
  if (t) {
    const dx = t.x - b.x, dy = t.y + 1.15 - (b.y + 1.62), dz = t.z - b.z, d = Math.hypot(dx, dz);
    // passende Waffe
    const other = 1 - b.cur, fit = i => Math.abs(Math.log((d + 2) / (BEST[b.load[i]] + 2))) + (b.ammo[i].mag + b.ammo[i].res ? 0 : 9);
    if (!b.reload && b.cool <= 0 && fit(other) + .45 < fit(b.cur)) inp.slot = other;
    const w = weapon(b), track = G.t - a.first;
    if ((a.eT -= dt) <= 0) { a.eT = .25 + R() * .3; const e = L.min + L.err * Math.exp(-track / 1.1), f = R() * 6.28; a.ex = Math.cos(f) * e; a.ey = Math.sin(f) * e * .6; }
    const wy = Math.atan2(-dx, -dz) + a.ex, wp = Math.atan2(dy, d) + a.ey;
    inp.yaw = toward(b.yaw, wy, L.turn * dt); inp.pitch = toward(b.pitch, wp, L.turn * dt);
    inp.ads = d > 16 && w !== WEAPONS.shotgun;
    const aim = Math.abs(wrap(inp.yaw - wy)) < Math.max(.03, .5 / Math.max(d, 1)) && G.t - a.seen < .35, inRange = w !== WEAPONS.shotgun || d < 20;
    if (a.burst > 0) { a.burst -= dt; if (a.burst <= 0) a.burst = -L.rest * (.6 + R()); } else if (a.burst < 0) { a.burst += dt; if (a.burst >= 0) a.burst = 0; }
    if (track > L.react && aim && inRange && a.burst >= 0) { inp.fire = true; if (a.burst === 0) a.burst = w.rate > 5 ? .5 + R() * .7 : .3 + R() * .5; }
    // Abstand halten und seitlich ausweichen
    if ((a.sT -= dt) <= 0) { a.sT = .5 + R() * 1.1; a.strafe = R() < .15 ? 0 : R() < .5 ? 1 : -1; if (R() < .16 * L.move && b.ground) inp.jump = true; }
    const want = BEST[b.load[b.cur]], fw = d > want * 1.35 ? 1 : d < want * .5 ? -1 : 0, ux = dx / (d || 1), uz = dz / (d || 1);
    gx = ux * fw - uz * a.strafe * L.move; gz = uz * fw + ux * a.strafe * L.move;
    if (out || (fw > 0 && d > 12)) run = true;
  } else {
    if (safe && !out && !b.healing && pickHeal(b) && (b.hp < 80 || b.sh < 50)) inp.heal = true;
    const am = b.ammo[b.cur]; if (safe && am.mag < weapon(b).mag * .5 && am.res) inp.reload = true;
    run = true;
  }

  // Weg gehen
  if (run) {
    a.plan -= dt;
    const arrived = a.goal && Math.hypot(a.goal[0] - b.x, a.goal[2] - b.z) < 1.2;
    if (a.plan <= 0 || arrived || !a.path) {
      const chase = t ? [t.x, t.y, t.z] : a.know && !out && !soon ? a.know : null;
      a.goal = out || soon ? spot(G, b) : chase || spot(G, b); if (!t) a.know = null;
      a.path = path(G.W, [b.x, b.y, b.z], a.goal, t ? 2500 : 7000); a.pi = 1; a.plan = t ? 1.2 + R() * .5 : 5 + R() * 3;
      if (a.path?.length) a.goal = a.path.at(-1);
    }
    const p = a.path; while (p && a.pi < p.length && Math.hypot(p[a.pi][0] - b.x, p[a.pi][2] - b.z) < .45) a.pi++;
    if (p && a.pi < p.length) {
      const dx = p[a.pi][0] - b.x, dz = p[a.pi][2] - b.z, d = Math.hypot(dx, dz) || 1; gx = dx / d; gz = dz / d;
      if (!t) { const q = p[Math.min(p.length - 1, a.pi + 3)]; inp.yaw = toward(b.yaw, Math.atan2(-(q[0] - b.x), -(q[2] - b.z)) + Math.sin(G.t * 1.3 + b.id * 2) * .5, L.turn * .7 * dt); inp.pitch = toward(b.pitch, 0, 2 * dt); }
    } else a.plan = Math.min(a.plan, .4);
    // hängt fest: springen, dann neuer Weg
    a.stuck += dt; if (a.stuck > .7) { if (Math.hypot(b.x - a.lx, b.z - a.lz) < .5 && Math.hypot(gx, gz) > .2) { inp.jump = true; a.plan = Math.min(a.plan, .5); if (R() < .4) { a.path = null; a.goal = null; } } a.lx = b.x; a.lz = b.z; a.stuck = 0; }
  }
  // Weltrichtung in „vor/seitlich“ umrechnen
  const s = Math.sin(inp.yaw), c = Math.cos(inp.yaw); inp.mz = -(gx * s + gz * c); inp.mx = gx * c - gz * s;
  return inp;
}
// Ziel: nahe volle Kiste oder ein zufälliger Platz in der (nächsten) Zone
function spot(G, b, dropping) {
  const z = G.zone.next && (G.zone.shrinking || G.zone.wait < 20) ? G.zone.next : G.zone, R = G.rnd;
  const cs = G.chests.filter(c => c.open <= 0 && Math.hypot(c.x - z.x, c.z - z.z) < z.r - 1).map(c => ({ c, d: Math.hypot(c.x - b.x, c.z - b.z) + R() * 18 })).sort((p, q) => p.d - q.d);
  if (cs.length && R() < (dropping ? .7 : .45) && cs[0].d < 45) return [cs[0].c.x, cs[0].c.y, cs[0].c.z];
  for (let i = 0; i < 12; i++) { const f = R() * 6.283, r = Math.sqrt(R()) * Math.min(z.r * .8, 36), x = z.x + Math.cos(f) * r, y = z.z + Math.sin(f) * r, h = floorY(G.W, x, y, 12); if (h >= 4 && Math.hypot(x - MID, y - MID) < 41) return [x, h, y]; }
  return [z.x, floorY(G.W, z.x, z.z, 12), z.z];
}

