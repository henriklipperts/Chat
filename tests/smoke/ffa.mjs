// Headless-Smoke-Test für den Free for All Shooter mit gemocktem supabase-js.  Aufruf:  node tests/smoke/ffa.mjs [--shots <ordner>]
// Prüft: Knopf nur für Site-Admins, 3D-Code erst beim Öffnen, Menü (zwei Waffen, Heilmittel, Gegner), Absprung, Laufen, Schießen, Zielen,
// Waffenwechsel, Heilen mit Tastatur/Maus und mit Touch (auch hochkant gedreht), Tod und Neueinstieg, Pause, Siegerehrung, Schließen.
// Gerendert wird mit SwiftShader (ohne Grafikkarte), die Bildrate sagt also nichts über echte Geräte aus.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8123';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001';
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARL, username: 'carl', color: 260, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [{ id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null }];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL)], messages: [], reactions: [], room_pins: [], games: [] };
  window.__calls = [];
  try { localStorage.setItem('tab', 'games'); localStorage.removeItem('ffa-v1'); } catch {}
  const rpc = {
    is_site_admin: () => sc.admin !== false,
    game_leaderboard: () => [],
    chess_leaderboard: () => [],
    imp_leaderboard: () => [],
    snake_leaderboard: () => [],
  };
  window.__MOCK = { me, presence: {}, db, rpc };
}

async function newPage(browser, sc, vp = { width: 390, height: 844 }, scheme = 'light', opts = { touch: true, mobile: true }) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: process.argv.includes('--scharf') ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  const requested = [];
  page.on('request', r => requested.push(r.url()));
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  // Echte Maussperre bremst den Software-Browser auf 1 Bild pro Sekunde, hier zählt nur, dass sie angefordert wird
  await page.addInitScript(() => { window.__locks = 0; HTMLElement.prototype.requestPointerLock = function () { window.__locks++; return Promise.resolve(); }; });
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  // Einführungs-Touren nicht dazwischen
  await page.evaluate(() => document.querySelectorAll('.tour-ov, .tr-ov').forEach(e => e.remove()));
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') }); };
const GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const st = (page, fn, arg) => page.evaluate(`(${fn})(F._state(), ${JSON.stringify(arg ?? null)})`);
// selbst nachfragen statt waitForFunction: das wertet Text in der Seite aus, was die CSP verbietet
const until = async (page, fn, t = 15000) => { for (const end = Date.now() + t; Date.now() < end; await page.waitForTimeout(40)) if (await st(page, fn)) return true; return false; };
async function openGame(page) {
  await page.waitForSelector('#games .ffa-start'); await page.locator('#games .ffa-start').click();
  await page.waitForSelector('.ffa-panel.menu .ffa-go', { timeout: 30000 }); await page.evaluate(async () => { window.F = await import('./ffa.js'); window.R = await import('./ffa-rules.js'); });
}
// Spielfigur auf den Dorfplatz stellen, Gegner stehen still davor
const arena = page => st(page, `s => { const G = s.G, q = G.players[0]; G.t = 12; q.st = 'alive'; q.prot = 0; q.hp = 100; q.x = 48; q.z = 64; q.y = 5; q.vx = q.vz = 0; s.yaw = 0; s.pitch = 0; s.level = 0;
  G.players.slice(1).forEach((b, i) => { b.bot = false; b.st = 'alive'; b.prot = 0; b.hp = 100; b.x = 48 + i * 1.7; b.z = 58 - i; b.y = 5; b.vx = b.vz = 0; b.yaw = Math.PI; }); }`);

const tests = {
  // 1) Computer: Menü, Tastatur, Maus
  async computer() {
    const { page, ctx, requested } = await newPage(browser, {}, { width: 1100, height: 700 }, 'light', {});
    ok(!requested.some(u => /ffa(-gfx|-rules|-net|-link)?\.(js|css)|three|media-ffa/.test(u)), 'Shooter und three.js werden nicht vorab geladen');
    await openGame(page); ok(requested.some(u => u.endsWith('/vendor/three.js')), 'three.js lädt erst beim Öffnen');
    ok(await page.locator('.ffa-pick .ffa-card.on').count() === 2, 'zwei Waffen vorausgewählt');
    await page.locator('.ffa-pick .ffa-card', { hasText: 'Pistole' }).click();
    ok((await page.locator('.ffa-pick .ffa-card.on b').allTextContents()).join() === 'Pistole,Schrotflinte', 'dritte Waffe ersetzt die zuerst gewählte, es bleiben zwei');
    await page.locator('.ffa-heals .ffa-card', { hasText: 'Schildtrank' }).click(); await page.locator('.ffa-seg .chip', { hasText: /^3$/ }).click(); await page.locator('.ffa-seg .chip', { hasText: 'Leicht' }).click();
    await shot(page, 'computer-hell-menue');
    await page.click('.ffa-go'); ok(await st(page, `s => s.mode === 'play' && s.G.players.length === 4 && s.G.level === 'easy' && s.G.players[0].heals.shield === 2`), 'Runde startet mit der Auswahl aus dem Menü');
    ok(await st(page, `s => s.G.players[0].st === 'ship'`), 'alle starten im Luftschiff'); await page.waitForTimeout(400); await shot(page, 'computer-hell-luftschiff');
    await page.keyboard.press('Space', { delay: 150 }); ok(await until(page, `s => s.G.players[0].st === 'drop'`), 'Leertaste: Absprung'); await page.waitForTimeout(1200); await shot(page, 'computer-hell-absprung');
    ok(await until(page, `s => s.G.players[0].st === 'alive'`, 30000), 'landet nach dem Fallen'); ok(await st(page, `s => s.G.players[0].prot > 0`), 'nach der Landung geschützt');
    await arena(page); await page.waitForTimeout(300); const z0 = await st(page, `s => s.G.players[0].z`); await page.keyboard.down('KeyW'); await page.waitForTimeout(500); await page.keyboard.up('KeyW'); ok(await st(page, `s => s.G.players[0].z`) < z0 - .8, 'W läuft nach vorn');
    ok(await page.evaluate(() => document.body.dataset.tab) === 'games', 'Tasten lösen in der App nichts aus');
    await arena(page); await page.mouse.move(550, 350); await page.mouse.down(); await until(page, `s => s.G.players[0].shots >= 2`); await page.mouse.up(); ok(await st(page, `s => s.G.players[0].hits > 0`), 'linke Maustaste schießt und trifft'); ok(await page.evaluate(() => window.__locks > 0), 'Maussperre wird angefordert'); await shot(page, 'computer-hell-kampf');
    await page.mouse.down({ button: 'right' }); ok(await until(page, `s => s.G.players[0].ads`), 'rechte Maustaste zielt'); await page.mouse.up({ button: 'right' });
    await page.keyboard.press('Digit2', { delay: 60 }); ok(await until(page, `s => s.G.players[0].cur === 1`), 'Taste 2 wechselt die Waffe');
    await page.keyboard.press('KeyH', { delay: 60 }); ok(await until(page, `s => s.G.players[0].healing === 'shield'`), 'H trinkt den Schildtrank'); ok(await until(page, `s => s.G.players[0].sh === 50`), 'Schild 50');
    await st(page, `s => { const [a, b] = s.G.players; b.hp = 10; R.hurt(s.G, b, 50, a); }`); ok(await until(page, `s => document.querySelector('.ffa-fd.mine')`) && (await page.locator('.ffa-rank').textContent()).includes('1 Kill'), 'Kill in der Anzeige und oben rechts');
    await st(page, `s => { const [a, , c] = s.G.players; R.hurt(s.G, a, 999, c); }`); ok(await until(page, `s => document.querySelector('.ffa-dead')`), 'Tod: Anzeige mit Zähler'); await page.locator('.ffa-dead .ffa-card', { hasText: 'Sturmgewehr' }).click(); await page.waitForTimeout(200); await shot(page, 'computer-hell-tot');
    ok(await until(page, `s => s.G.players[0].st === 'drop'`) && await st(page, `s => s.G.players[0].load.includes('rifle') && !document.querySelector('.ffa-dead')`), 'neuer Absprung mit neu gewählter Waffe');
    await page.keyboard.press('Escape'); ok(await until(page, `s => s.mode === 'pause'`), 'Esc: Pause'); const t0 = await st(page, `s => s.G.t`); await page.waitForTimeout(300); ok(await st(page, `s => s.G.t`) === t0, 'in der Pause steht die Zeit'); await shot(page, 'computer-hell-pause');
    await page.click('.ffa-go'); ok(await st(page, `s => s.mode === 'play'`), 'weiterspielen');
    await page.evaluate(() => document.body.classList.add('in-call')); ok(await until(page, `s => s.mode === 'pause'`), 'Videoanruf hält das Spiel an'); await page.evaluate(() => document.body.classList.remove('in-call')); await page.click('.ffa-go');
    await st(page, `s => { s.G.players[0].kills = 9; s.G.t = 299.9; }`); ok(await until(page, `s => s.mode === 'end'`), 'nach 5 Minuten: Siegerehrung'); ok((await page.locator('.ffa-panel').innerText()).includes('Du hast gewonnen') && await page.locator('.ffa-tr2').count() === 5, 'Tabelle mit allen, Sieger stimmt'); await shot(page, 'computer-hell-ende');
    ok(await page.evaluate(() => { const p = JSON.parse(localStorage.getItem('ffa-v1')); return p.rounds === 1 && p.wins === 1 && p.best === 9; }), 'Statistik auf dem Gerät gemerkt');
    await page.locator('.ffa-acts button', { hasText: 'Schließen' }).click(); ok(await page.locator('.ffa').count() === 0 && await page.locator('#games .ffa-start').isVisible(), 'Schließen führt zurück in den Spiele-Tab'); await openGame(page); ok(await page.locator('.ffa-panel.menu').innerText().then(t => t.includes('Gewonnen: 1')), 'lässt sich erneut öffnen'); await ctx.close();
  },
  // 2) Handy hochkant: Spiel liegt quer, Joystick und Knöpfe
  async handy() {
    const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'dark'); await openGame(page); await shot(page, 'handy-dunkel-menue');
    ok(await page.evaluate(() => { const r = document.querySelector('.ffa-panel .ffa-go').getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth && document.querySelector('.ffa-ov').scrollWidth <= innerWidth; }), 'Menü passt auf das Handy');
    await page.tap('.ffa-go'); ok(await st(page, `s => s.rot && s.w === 844 && s.h === 390`), 'hochkant gehalten: Spiel liegt quer'); await page.waitForTimeout(300); await shot(page, 'handy-dunkel-luftschiff');
    const ev = (t, x, y, id, sel = '.ffa-cv') => page.evaluate(([t, x, y, id, sel]) => document.querySelector(sel).dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true })), [t, x, y, id, sel]);
    await ev('pointerdown', 100, 700, 1, '.ffa-b-jump'); ok(await until(page, `s => s.G.players[0].st === 'drop'`), 'Knopf: Absprung'); await ev('pointerup', 100, 700, 1, '.ffa-b-jump');
    await arena(page); await page.waitForTimeout(200); let a = await st(page, `s => [s.G.players[0].x, s.G.players[0].z]`);
    // „nach oben“ im Spiel ist auf dem hochkant gehaltenen Gerät „nach rechts“
    await ev('pointerdown', 100, 150, 2); await ev('pointermove', 150, 150, 2); await page.waitForTimeout(450); let b = await st(page, `s => [s.G.players[0].x, s.G.players[0].z]`); ok(b[1] < a[1] - .6 && Math.abs(b[0] - a[0]) < .3, 'Joystick nach oben läuft nach vorn'); await ev('pointerup', 150, 150, 2); ok(await st(page, `s => !s.joy`), 'Joystick loslassen: stehen bleiben');
    const y0 = await st(page, `s => s.yaw`); await ev('pointerdown', 200, 600, 3); await ev('pointermove', 200, 640, 3); await ev('pointerup', 200, 640, 3); ok(await st(page, `s => s.yaw`) < y0 - .1, 'rechts wischen dreht nach rechts');
    await arena(page); await ev('pointerdown', 100, 700, 4, '.ffa-b-fire'); ok(await until(page, `s => s.G.players[0].hits > 0`), 'Schießen-Knopf schießt und trifft'); const p0 = await st(page, `s => s.yaw`); await ev('pointermove', 100, 690, 4); ok(Math.abs(await st(page, `s => s.yaw`) - p0) > .01, 'dabei weiter zielen'); await shot(page, 'handy-dunkel-kampf'); await ev('pointerup', 100, 690, 4); ok(await st(page, `s => !s.roles.size`), 'loslassen: Feuer aus');
    await ev('pointerdown', 0, 0, 5, '.ffa-slot[data-act=w1]'); ok(await until(page, `s => s.G.players[0].cur === 1`), 'auf die Waffe tippen wechselt'); await ev('pointerdown', 0, 0, 6, '.ffa-b-ads'); ok(await until(page, `s => s.G.players[0].ads`), 'Zielen-Knopf schaltet um');
    await page.evaluate(() => F.hide()); ok(await st(page, `s => s.mode === 'pause'`), 'Tab-Wechsel oder Hintergrund: Pause'); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(400); ok(await st(page, `s => !s.rot && s.w === 844`), 'Handy quer: keine Drehung nötig');
    await st(page, `s => { s.G.players[0].load[0] = 'sniper'; s.G.players[0].cur = 0; s.G.players[0].ammo[0].mag = 5; }`); await page.locator('.ffa-go').tap(); await arena(page); await st(page, `s => { s.adsOn = true; }`); ok(await until(page, `s => document.querySelector('.ffa-scope.on')`), 'Zielfernrohr'); await shot(page, 'handy-dunkel-zielfernrohr');
    ok(await page.evaluate(() => { const r = [...document.querySelectorAll('.ffa-pad .ffa-btn, .ffa-slot, .ffa-ib, .ffa-map')].map(e => e.getBoundingClientRect()); return r.every(a => a.left >= 0 && a.top >= 0 && a.right <= innerWidth && a.bottom <= innerHeight) && r.every((a, i) => r.every((b, j) => j <= i || a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top)); }), 'Knöpfe überlappen nicht und liegen auf dem Bildschirm'); await ctx.close();
  },
  // 3) iPad, echte Runde mit Computer-Gegnern, und: der Knopf ist für alle da
  async ipad() {
    const { page, ctx } = await newPage(browser, {}, { width: 820, height: 1180 }, 'light', { touch: true }); await openGame(page); await page.tap('.ffa-go'); ok(await st(page, `s => !s.rot`), 'iPad hochkant spielt hochkant');
    await st(page, `s => { s.G.t = 8.9; }`); await page.waitForTimeout(12000); ok(await st(page, `s => s.G.t > 15 && s.G.players.slice(1).some(p => p.st === 'alive')`), 'Computer-Gegner landen und spielen'); await shot(page, 'ipad-hoch-hell-spiel'); await ctx.close();
    const x = await newPage(browser, { admin: false }, { width: 390, height: 844 }); await x.page.waitForSelector('#games .sn-start'); await x.page.waitForTimeout(1800); ok(await x.page.locator('#games .ffa-start').count() === 1, 'auch ohne Admin-Recht: Shooter-Knopf da'); await x.ctx.close();
  },
};
const browser = await chromium.launch({ args: GL });
const onlyI = process.argv.indexOf('--only'), only = onlyI > 0 ? process.argv[onlyI + 1] : null;
for (const k in tests) if (!only || only === k) { console.log('— ' + k); try { await tests[k](); } catch (e) { console.log('FAIL ' + k + ': ' + e.message.split('\n')[0]); fails++; } }
await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
