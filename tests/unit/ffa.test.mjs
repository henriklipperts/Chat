// Prüft Map, Regeln und Computer-Gegner des Shooters (ffa-world.js, ffa-rules.js, ffa-bots.js) ohne Browser.
// Aufruf: node tests/unit/ffa.test.mjs
import * as W from '../../ffa-world.js';
import * as R from '../../ffa-rules.js';
import { think } from '../../ffa-bots.js';
let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };
const near = (a, b, e = .01) => Math.abs(a - b) <= e;

/* Map */
const w = W.makeWorld(), w2 = W.makeWorld();
ok(w.d.every((b, i) => b === w2.d[i]), 'die Map ist auf jedem Gerät gleich');
const nav = W.buildNav(w), mid = [48.5, 5, 43.5], reach = (a, b) => { const p = W.path(w, a, b, 20000), l = p?.at(-1); return !!l && Math.hypot(l[0] - Math.floor(b[0]) - .5, l[2] - Math.floor(b[2]) - .5) < 1.1 && Math.abs(l[1] - b[1]) < 1.1; };
ok(w.chests.length === 18 && w.chests.every(c => W.fits(w, c.x, c.y, c.z) && w.solid(Math.floor(c.x), c.y - 1, Math.floor(c.z))), '18 Kisten stehen auf festem Boden');
ok(w.chests.every(c => reach(mid, [c.x, c.y, c.z]) && reach([c.x, c.y, c.z], mid)), 'jede Kiste ist zu Fuß erreichbar, und man kommt wieder zurück');
const trapped = nav.nodes.filter(([x, y, z], i) => i % 7 === 0 && !reach([x + .5, y, z + .5], mid));
ok(trapped.length === 0, 'nirgends gefangen: von überall führt ein Weg ins Dorf ' + JSON.stringify(trapped.slice(0, 5)));
{ const h = W.ray(w, [48, 25, 40], [0, -1, 0], 60); ok(h && h.n[1] === 1, 'Strahl nach unten trifft den Boden von oben'); ok(!W.clear(w, [30, 6.5, 38], [48, 6.5, 38]) , 'Haus verdeckt die Sicht'); }

/* Hilfen */
const game = (o = {}) => { const G = R.newGame(w, { bots: 1, seed: 5, me: { name: 'Ich', load: ['rifle', 'pistol'], heal: 'band' }, ...o }); G.players.forEach((p, i) => { p.st = 'alive'; p.x = 48; p.z = 58 - i * 10; p.y = 5; p.ground = true; p.prot = 0; }); return G; };
const run = (G, s, inp = {}, bots = {}) => { for (let i = 0; i < Math.round(s * 60); i++) R.step(G, 1 / 60, new Map(G.players.map(p => [p.id, { ...R.noInput(), yaw: p.yaw, ...(p.id ? bots : inp) }]))); };

/* Bewegung */
{
  const G = game(), p = G.players[0]; p.x = 50; p.z = 70; p.y = W.floorY(w, 50, 70); p.yaw = 0; const z0 = p.z; run(G, 1, { mz: 1 });
  ok(z0 - p.z > 5 && z0 - p.z < 6.1, 'läuft etwa 6 m pro Sekunde nach vorn (' + (z0 - p.z).toFixed(2) + ')');
  const y0 = p.y; let top = 0; for (let i = 0; i < 50; i++) { run(G, 1 / 60, { jump: i === 0 }); top = Math.max(top, p.y - y0); } ok(top > 1.1 && top < 1.45 && p.ground, 'springt über einen Block, nicht über zwei (' + top.toFixed(2) + ')');
  // Turmtreppe hinauf: nur laufen, ohne Springen
  const [tx, tz] = W.HILL, g = W.floorY(w, tx - 4, tz + 3, 20); p.x = tx - 3.6; p.z = tz + 3.5; p.y = g; p.yaw = -Math.PI / 2; run(G, 1.4, { mz: 1 }); ok(p.y - g >= 6.9, 'läuft die Turmtreppe ohne Springen hinauf (' + (p.y - g) + ')');
  p.x = 48; p.z = 90; p.y = 6; p.yaw = Math.PI; run(G, 6, { mz: 1, jump: true }); ok(Math.hypot(p.x - 48, p.z - 48) <= W.LAND_R + .01, 'das Meer begrenzt die Insel');
}
/* Waffen */
const aim = (G, d) => { const [a, b] = G.players; a.x = 48; a.z = 76; a.y = b.y = 5; b.x = 48; b.z = 76 - d; a.yaw = 0; b.hp = 100; b.sh = 0; };
{
  for (const [k, head, want] of [['rifle', false, 18], ['rifle', true, 27], ['pistol', false, 22], ['pistol', true, 33], ['sniper', false, 75], ['sniper', true, 100]]) {
    const G = game({ me: { load: [k, k === 'rifle' ? 'pistol' : 'rifle'] } }), [a, b] = G.players; aim(G, 8); const y = head ? 1.62 : 1; run(G, 1 / 60, { fire: true, ads: true, pitch: Math.atan2(y - 1.62, 8) });
    ok(100 - b.hp === want, `${k} ${head ? 'Kopf' : 'Körper'}: ${want} Schaden (${100 - b.hp})`); ok(a.ammo[0].mag === R.WEAPONS[k].mag - 1, k + ': ein Schuss weniger im Magazin');
  }
  const G = game({ me: { load: ['shotgun', 'rifle'] } }), b = G.players[1]; aim(G, 3); run(G, 1 / 60, { fire: true, pitch: Math.atan2(-.62, 3) }); const close = 100 - b.hp; aim(G, 24); G.players[0].cool = 0; run(G, 1 / 60, { fire: true, pitch: Math.atan2(-.6, 24) }); ok(close >= 60 && 100 - b.hp < close / 3, `Schrotflinte: nah ${close}, weit ${100 - b.hp}`);
  const H = game(), p = H.players[0]; aim(H, 8); H.players[1].x = 60; run(H, 4, { fire: true }); ok(p.shots === 30 || p.shots === 31, 'Sturmgewehr: 30 Schuss in knapp 4 s, dann Nachladen (' + p.shots + ')'); run(H, 2.2); ok(p.ammo[0].mag >= 29 && p.ammo[0].res === 60, 'lädt von selbst nach');
}
/* Kill, Leben, Schutz */
{
  const G = game(), [a, b] = G.players; a.hp = 80; R.hurt(G, b, 999, a); ok(a.kills === 1 && b.deaths === 1 && b.st === 'dead', 'Kill und Tod gezählt'); ok(a.hp === 100 && a.sh === 30, 'Kill gibt 50 Leben, der Rest wird Schild');
  G.t = 130; run(G, R.RESPAWN + .1); ok(b.st === 'drop' && b.hp === 100 && Math.hypot(b.x - G.zone.x, b.z - G.zone.z) < G.zone.r, 'nach 3 s neuer Absprung in der Zone');
  let i = 0; while (b.st === 'drop' && i++ < 900) run(G, 1 / 60); ok(b.st === 'alive' && b.prot > 2.9, 'nach der Landung 3 s Schutz'); R.hurt(G, b, 50, a); ok(b.hp === 100, 'geschützt: kein Schaden');
  R.step(G, 1 / 60, new Map([[1, { ...R.noInput(), fire: true }]])); ok(b.prot === 0, 'wer schießt, verliert den Schutz');
  b.sh = 30; R.hurt(G, b, 50, a); ok(b.sh === 0 && b.hp === 80, 'Schild fängt Schaden zuerst ab');
}
/* Heilen und Kisten */
{
  const G = game(), p = G.players[0]; p.hp = 40; run(G, 1 / 60, { heal: true }); run(G, 2.05); ok(p.hp === 75 && p.heals.band === 2, 'Verband: 35 Leben nach 2 s'); p.hp = 100; run(G, 1 / 60, { heal: true }); ok(!p.healing, 'gesund: nichts zu heilen');
  p.hp = 50; run(G, 1 / 60, { heal: true }); run(G, .2, { fire: true }); ok(!p.healing && p.hp === 50 && p.heals.band === 2, 'Schießen bricht das Heilen ab, der Verband bleibt');
  const c = G.chests[17], had = R.healCount(p) + p.ammo[0].res; p.x = c.x + 1; p.z = c.z; p.y = c.y; run(G, .9); ok(c.open > 0 && R.healCount(p) + p.ammo[0].res > had, 'Kiste öffnet sich beim Danebenstehen'); p.x = 48; p.z = 58; p.y = 5; run(G, 45); ok(c.open === 0, 'nach 45 s ist sie wieder voll');
}
/* Zone */
{
  for (let seed = 1; seed < 40; seed++) { const G = R.newGame(w, { seed, bots: 0 }); for (let i = 1; i < 4; i++) ok(Math.hypot(G.zc[i][0] - G.zc[i - 1][0], G.zc[i][1] - G.zc[i - 1][1]) + R.ZONE[i].r <= R.ZONE[i - 1].r + 1e-6, 'neue Zone liegt in der alten'); }
  const G = game(), r = t => R.zoneAt(G, t).r; ok(r(44) === 50 && near(r(60), 42) && r(80) === 34 && r(160) === 22 && r(299) === 12, 'Zone schrumpft wie im Bauplan'); ok(R.zoneAt(G, 10).dmg === 0 && R.zoneAt(G, 100).dmg === 5 && R.zoneAt(G, 250).dmg === 12, 'Schaden außerhalb: 0, 5, 12');
  const p = G.players[0]; G.t = 250; const z = R.zoneAt(G, 250), a = Math.atan2(48 - z.z, 48 - z.x); p.x = z.x + Math.cos(a) * 20; p.z = z.z + Math.sin(a) * 20; p.y = W.floorY(w, p.x, p.z); p.sh = 50; run(G, 2.02); ok(near(p.hp, 76, 6.1) && p.sh === 50, 'Zone zieht Leben ab, nicht den Schild (' + p.hp + ')');
}
/* Rangfolge */
{ const G = game({ bots: 2 }), [a, b, c] = G.players; a.kills = 3; b.kills = 3; a.deaths = 2; b.deaths = 1; c.kills = 1; ok(R.ranking(G).map(p => p.id).join() === '1,0,2', 'Gleichstand: weniger Tode gewinnt'); G.t = 299.99; run(G, .05); ok(G.over && G.ev.some(e => e.e === 'end'), 'nach 5 Minuten ist Schluss'); }
/* Ganze Runden nur mit Computer-Gegnern */
const score = {};
for (const level of ['easy', 'medium', 'hard']) {
  const G = R.newGame(w, { bots: 7, level, seed: 11, me: { load: ['rifle', 'pistol'], heal: 'medi' } }); G.players[0].bot = true; G.players[0].off = 2; let kills = 0, chests = 0;
  while (!G.over) {
    R.step(G, 1 / 30, new Map(G.players.map(p => [p.id, think(G, p, 1 / 30)])));
    for (const e of G.ev) { if (e.e === 'kill') kills++; if (e.e === 'chest') chests++; } G.ev.length = 0;
    for (const p of G.players) if (!Number.isFinite(p.x + p.y + p.z + p.hp) || p.hp < 0 || p.hp > 100 || p.sh < 0 || p.sh > 100 || (p.st === 'alive' && !W.fits(w, p.x, p.y, p.z))) ok(false, 'ungültiger Zustand ' + JSON.stringify([p.st, p.x, p.y, p.z, p.hp, p.sh]));
  }
  score[level] = kills; ok(kills > 20 && chests > 2 && G.players.every(p => p.kills + p.deaths > 0), `Runde ${level}: ${kills} Kills, ${chests} Kisten, alle kämpfen mit`);
  ok(G.players.reduce((s, p) => s + p.deaths, 0) === kills, 'Tode = gemeldete Kills');
}
console.log(`alles ok (${n} Prüfungen), Kills je Runde: ${JSON.stringify(score)}`);
