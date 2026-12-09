// Headless-Smoke-Test für Snake mit gemocktem supabase-js.  Aufruf:  node tests/smoke/snake.mjs [--shots <ordner>]
// Prüft: Snake-Bereich im Tab „Spiele“, snake.js erst beim Öffnen, Start per Taste/Tippen, Lenken mit Pfeiltasten, Wischen und Knöpfen,
// Apfel = 1 Punkt, Ende an der Wand, Runde geht an die Datenbank, Bestwert, Pause (Leertaste, Tab-Wechsel), Snake-Bestenliste,
// ohne migration-31 nur lokaler Bestwert.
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
  window.__runs = [];
  try { localStorage.setItem('tab', 'games'); if (!sc.keepBest) localStorage.removeItem('snake_best'); ['tour-done', 'games_lb_kind'].forEach(k => localStorage.removeItem(k)); } catch {}
  const rpc = {
    is_site_admin: () => false,
    game_leaderboard: () => [],
    chess_leaderboard: () => [],
    imp_leaderboard: () => [],
    snake_leaderboard: () => {
      const best = Math.max(0, ...window.__runs.map(r => r.p_score));
      const rows = [{ user_id: BOB, best: 31, games: 12, best_at: iso(1e6) }, { user_id: CARL, best: 7, games: 3, best_at: iso(1e6) }];
      if (best) rows.push({ user_id: ALICE, best, games: window.__runs.length, best_at: iso(0) });
      return rows.sort((a, b) => b.best - a.best);
    },
  };
  if (!sc.noMigration) rpc.snake_submit = a => { window.__runs.push(a); const best = Math.max(...window.__runs.map(r => r.p_score)); return { best, record: a.p_score === best }; };
  window.__MOCK = { me, presence: {}, db, rpc };
}

async function newPage(browser, sc, vp = { width: 390, height: 844 }, scheme = 'light', opts = { touch: true, mobile: true }) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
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
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  // Einführungs-Touren nicht dazwischen
  await page.evaluate(() => document.querySelectorAll('.tour-ov, .tr-ov').forEach(e => e.remove()));
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const st = page => page.evaluate(async () => (await import('./snake.js'))._state());
// Spielstand gezielt setzen (Kopf, Richtung, Apfel)
const place = (page, snake, dir, food) => page.evaluate(async ([snake, dir, food]) => { const s = (await import('./snake.js'))._state(); s.g.snake = snake; s.g.dir = dir; s.g.queue.length = 0; s.g.food = food; }, [snake, dir, food]);
const until = async (page, fn, arg, t = 4000) => { await page.evaluate(async () => { window.__sn = await import('./snake.js'); }); return page.waitForFunction(fn, arg, { timeout: t }); };

const browser = await chromium.launch();

// 1) Tab „Spiele“ → Snake, Tastatur, Fressen, Ende, Bestwert
{
  const { page, ctx, requested } = await newPage(browser, {}, { width: 1180, height: 820 }, 'light', {});
  await page.waitForSelector('#games .sn-start');
  ok(!requested.some(u => u.endsWith('/snake.js')), 'snake.js wird nicht vorab geladen');
  ok((await page.locator('#games .gm-sec:has(.sn-start)').innerText()).includes('Rangliste'), 'Snake-Bereich erklärt die Rangliste');
  await page.click('#games .sn-start');
  await page.waitForSelector('#games .sn-board canvas');
  ok(requested.some(u => u.endsWith('/snake.js')) && requested.some(u => u.endsWith('/snake.css')), 'snake.js und snake.css laden beim Öffnen');
  ok((await page.locator('#games .sn-ov').innerText()).includes('Bereit'), 'Startbild „Bereit?“');
  const box = await page.locator('#games .sn-board').boundingBox();
  ok(box.width > 200 && Math.abs(box.width - box.height) < 2, 'Spielfeld quadratisch (' + Math.round(box.width) + ' px)');
  await shot(page, 'ipad-quer-hell-snake-start');
  await page.keyboard.press('ArrowUp');
  ok((await st(page)).mode === 'run', 'Pfeiltaste startet');
  await until(page, () => window.__sn?._state().g.steps >= 1);
  { const x = await st(page); ok(x.g.dir === 'up', 'und lenkt nach oben (' + x.g.dir + ', ' + x.g.steps + ' Schritte, Kopf ' + x.g.snake[0] + ')'); }
  ok(await page.locator('#games .sn-ov').isHidden(), 'Startbild weg');
  // Apfel direkt vor den Kopf legen
  const s0 = await st(page); const [hx, hy] = s0.g.snake[0];
  await place(page, s0.g.snake, 'up', [hx, hy - 1]);
  await until(page, () => document.querySelector('#games .sn-now')?.textContent === '1');
  ok((await st(page)).g.snake.length === 4, 'Apfel: 1 Punkt, Schlange wächst');
  await page.keyboard.press('d');
  await until(page, () => window.__sn?._state().g.dir === 'right');
  ok(true, 'WASD lenkt');
  // Pause mit Leertaste
  await page.keyboard.press(' ');
  ok((await st(page)).mode === 'pause' && (await page.locator('#games .sn-ov').innerText()).includes('Pause'), 'Leertaste pausiert');
  const steps = (await st(page)).g.steps; await page.waitForTimeout(500);
  ok((await st(page)).g.steps === steps, 'in der Pause bewegt sich nichts');
  await page.keyboard.press(' ');
  ok((await st(page)).mode === 'run', 'Leertaste spielt weiter');
  // Tab wechseln pausiert
  await page.click('#tab-chats'); await page.waitForTimeout(100);
  ok((await st(page)).mode === 'pause', 'Tab-Wechsel pausiert');
  await page.click('#tab-games'); await page.waitForSelector('#games .sn-board');
  ok((await page.locator('#games .sn-ov').innerText()).includes('Pause'), 'zurück im Tab: Pause-Bild');
  await page.locator('#games .sn-board').click();
  ok((await st(page)).mode === 'run', 'Tippen spielt weiter');
  // gegen die Wand
  await place(page, [[16, 5], [15, 5], [14, 5], [13, 5]], 'right', [0, 17]);
  await until(page, () => window.__sn?._state().mode === 'over');
  ok(/Neuer Bestwert/.test(await page.locator('#games .sn-ov').innerText()), 'Wand: vorbei, neuer Bestwert');
  await page.waitForTimeout(200);
  const runs = await page.evaluate(() => window.__runs);
  ok(runs.length === 1 && runs[0].p_score === 1 && runs[0].p_ms >= 70, 'Runde an die Datenbank (1 Punkt, Dauer ' + runs[0]?.p_ms + ' ms)');
  ok(await page.evaluate(() => localStorage.getItem('snake_best')) === '1' && (await page.locator('#games .sn-best').innerText()) === '1', 'Bestwert gemerkt und angezeigt');
  await shot(page, 'ipad-quer-hell-snake-ende');
  // Nochmal
  await page.click('#games .sn-again');
  ok((await st(page)).mode === 'run' && (await page.locator('#games .sn-now').innerText()) === '0', 'Nochmal: neue Runde');
  await place(page, [[16, 5], [15, 5], [14, 5]], 'right', [0, 17]);
  await until(page, () => window.__sn?._state().mode === 'over');
  ok((await page.evaluate(() => window.__runs.length)) === 1, 'Runde ohne Punkte wird nicht gesendet');
  // zurück, Bestenliste
  await page.click('#games .gm-aitop .icon.acc');
  await page.waitForSelector('#games .sn-start');
  ok((await page.locator('#games .gm-sec:has(.sn-start)').innerText()).includes('Dein Bestwert: 1 Punkt'), 'Startseite zeigt den Bestwert');
  await page.locator('#games .gm-filt .chip', { hasText: 'Snake' }).click();
  await page.waitForSelector('#games .sn-tbl');
  const tb = await page.locator('#games .sn-tbl').innerText();
  ok(tb.indexOf('bob') < tb.indexOf('carl') && tb.indexOf('carl') < tb.indexOf('alice') && tb.includes('31'), 'Snake-Bestenliste: bob 31 vor carl 7 vor alice 1');
  ok(await page.locator('#games .sn-tbl .gm-tr.me').count() === 1, 'eigene Zeile hervorgehoben');
  ok((await page.locator('#games .gm-lb .gm-own').innerText()).includes('3'), 'eigener Platz 3');
  await page.locator('#games .gm-lb').scrollIntoViewIfNeeded();
  await shot(page, 'ipad-quer-hell-snake-bestenliste');
  await ctx.close();
}

// 2) Handy: Wischen und Knöpfe
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#games .sn-start');
  await page.waitForSelector('#games .sn-board canvas');
  const vb = await page.locator('#games .sn-board').boundingBox(), pad = await page.locator('#games .sn-pad').boundingBox();
  ok(vb.y + vb.height <= pad.y && pad.y + pad.height <= 844 - 50, 'Handy: Spielfeld und Knöpfe passen auf den Bildschirm (' + Math.round(vb.width) + ' px Feld)');
  await shot(page, 'handy-hell-snake-start');
  // Vollbild: ohne Kopfzeile und Tab-Leiste, Feld größer, Knöpfe passen weiter
  await page.click('#games .gm-aitop .gm-fsb'); await page.waitForTimeout(150);
  const fb = await page.locator('#games .sn-board').boundingBox(), fp = await page.locator('#games .sn-pad').boundingBox();
  ok(await page.locator('#games.gm-fs').count() === 1 && fb.width >= vb.width && fb.y < vb.y && fp.y + fp.height <= 844, `Snake im Vollbild: Feld ${Math.round(vb.width)} → ${Math.round(fb.width)} px, Knöpfe passen`);
  ok((await st(page)).mode === 'ready', 'Vollbild-Knopf startet die Runde nicht');
  await shot(page, 'handy-hell-snake-vollbild');
  await page.click('#games .gm-aitop .gm-fsb'); await page.waitForTimeout(150);
  await page.locator('#games .sn-key.sn-down').dispatchEvent('pointerdown');
  ok((await st(page)).mode === 'run', 'Knopf startet');
  await until(page, () => window.__sn?._state().g.dir === 'down');
  ok(true, 'Knopf „Runter“ lenkt');
  // Wischen nach links (Zeiger-Ereignisse wie bei einem Finger)
  const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
  await page.evaluate(([cx, cy]) => {
    const el = document.querySelector('#games .sn-board');
    const ev = (t, x, y) => el.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', bubbles: true }));
    ev('pointerdown', cx, cy); ev('pointermove', cx - 15, cy + 2); ev('pointermove', cx - 40, cy + 4); ev('pointerup', cx - 40, cy + 4);
  }, [cx, cy]);
  await until(page, () => window.__sn?._state().g.dir === 'left');
  ok(true, 'Wischen nach links lenkt');
  // Wischen lenkt schon beim Bewegen (ohne Loslassen), ab 12 px
  await page.evaluate(([cx, cy]) => {
    const el = document.querySelector('#games .sn-board');
    const ev = (t, x, y) => el.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, pointerId: 8, pointerType: 'touch', bubbles: true }));
    ev('pointerdown', cx, cy); ev('pointermove', cx + 1, cy - 13);
    window.__snDir = window.__sn._state().g.queue.at(-1) || window.__sn._state().g.dir;
    ev('pointerup', cx + 1, cy - 13);
  }, [cx, cy]);
  ok(await page.evaluate(() => window.__snDir) === 'up', 'Wischen lenkt sofort beim Bewegen, nicht erst beim Loslassen');
  await page.waitForTimeout(400);
  await shot(page, 'handy-hell-snake');
  // Knopf „Hoch“, dann sofort „Rechts“ (zwei Wünsche im Voraus)
  await page.locator('#games .sn-key.sn-up').dispatchEvent('pointerdown');
  await page.locator('#games .sn-key.sn-right').dispatchEvent('pointerdown');
  await until(page, () => window.__sn?._state().g.dir === 'right');
  ok(true, 'zwei schnelle Knopfdrücke werden nacheinander ausgeführt');
  await ctx.close();
}

// 2b) Am Rand: Wer abbiegt, sobald der Kopf im Randfeld zu sehen ist, fährt weiter (Regression: starb vorher sofort)
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#games .sn-start');
  await page.waitForSelector('#games .sn-board canvas');
  await page.locator('#games .sn-board').click();
  await place(page, [[15, 5], [14, 5], [13, 5]], 'right', [0, 17]);
  await until(page, () => window.__sn?._state().g.stall);
  { const x = await st(page); ok(x.mode === 'run' && !x.g.over && x.g.snake[0][0] === 17, 'Kopf im Randfeld: Halt, noch nicht vorbei'); }
  await page.locator('#games .sn-key.sn-down').dispatchEvent('pointerdown');
  { const x = await st(page); ok(x.mode === 'run' && x.g.snake[0][0] === 17 && x.g.snake[0][1] === 6 && !x.g.stall, 'im Halt abbiegen: sofort am Rand entlang'); }
  await until(page, () => window.__sn?._state().g.snake[0][1] >= 9);
  ok((await st(page)).mode === 'run', 'fährt am Rand weiter');
  // ohne Kurve: nach dem Halt vorbei
  await place(page, [[15, 2], [14, 2], [13, 2]], 'right', [0, 17]);
  await until(page, () => window.__sn?._state().mode === 'over');
  ok((await st(page)).g.snake[0][0] === 17, 'ohne Kurve: vorbei, Kopf im Randfeld');
  await ctx.close();
}

// 3) ohne migration-31: Bestwert nur lokal, Hinweis
{
  const { page, ctx } = await newPage(browser, { noMigration: true });
  await page.click('#games .sn-start');
  await page.waitForSelector('#games .sn-board canvas');
  await page.locator('#games .sn-board').click();
  const s0 = await st(page); const [hx, hy] = s0.g.snake[0];
  await place(page, [[16, hy], [15, hy], [14, hy]], 'right', [17, hy]);
  await until(page, () => window.__sn?._state().mode === 'over');
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => localStorage.getItem('snake_best')) === '1', 'ohne Migration: Bestwert lokal');
  ok((await page.locator('#games .sn-hint').textContent()).includes('migration-31.sql'), 'Hinweis auf fehlende migration-31.sql');
  await page.click('#games .gm-aitop .icon.acc');
  await page.locator('#games .gm-filt .chip', { hasText: 'Snake' }).click();
  await page.waitForTimeout(200);
  ok((await page.locator('#games .gm-lb').innerText()).length > 0, 'Bestenliste ohne Fehler');
  await ctx.close();
}

// 4) Screenshots dunkel
if (SHOTS) {
  for (const [nm, vp, o] of [['handy', { width: 390, height: 844 }, { touch: true, mobile: true }], ['ipad-hoch', { width: 820, height: 1180 }, { touch: true }]]) {
    const { page, ctx } = await newPage(browser, {}, vp, 'dark', o);
    await page.click('#games .sn-start');
    await page.waitForSelector('#games .sn-board canvas');
    await page.locator('#games .sn-board').click();
    await place(page, [[9, 6], [9, 7], [9, 8], [8, 8], [7, 8], [7, 9], [7, 10], [8, 10]], 'up', [9, 3]);
    await page.keyboard.press(' ');
    await shot(page, `${nm}-dunkel-snake-pause`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
