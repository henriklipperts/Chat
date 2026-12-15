// Headless-Smoke-Test: Bildschirmtastatur (app.js „kb-open“), mit gemocktem supabase-js.
// Headless-Chromium hat keine Bildschirmtastatur. Wie iOS Safari verkleinert sie hier nur den sichtbaren Bereich
// (visualViewport.height), innerHeight bleibt gleich. Geprüft wird auf iPad (quer/hoch) und iPhone (hoch/quer), hell/dunkel:
// Tab-Leiste verschwindet, das Textfeld bleibt sichtbar und wird in seinem Bereich hingescrollt; ohne Tastatur
// (Hardware-Tastatur am iPad) oder nach dem Schließen bleibt bzw. kommt die Tab-Leiste zurück.
// Aufruf:  node tests/smoke/keyboard.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8133';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup() {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const profiles = ['alice', 'bob'].map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 60, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '39000000-0000-0000-0000-00000000000a';
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const room_members = profiles.map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) }));
  const messages = Array.from({ length: 30 }, (_, i) => ({ id: 3900 + i, room_id: G, user_id: profiles[i % 2].id, body: 'Nachricht ' + (i + 1), created_at: iso((30 - i) * 6e4), edited_at: null, deleted_at: null, reply_to: null, media_path: null, media_type: null }));
  window.__calls = [];
  window.__MOCK = { me: id(1), banned: false, presence: {}, db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] }, rpc: {
    is_site_admin: () => false,
    // Schrift: je Kleinbuchstabe ein einfacher Strich, damit „Schreiben“ das Textfeld zeigt
    hw_stamp: () => '26:0',
    hw_font: () => ({ glyphs: [...'abcdefghijklmnopqrstuvwxyz'].map((ch, i) => ({ id: 'g' + i, ch, w: 60, s: [[0, -100, 50, 0, 30, -50, 50, 14, 60, 0, 50, 28]] })), settings: {}, stamp: '26:0' }),
  } };
}

async function newPage(browser, ctxOpts, scheme) {
  const ctx = await browser.newContext({ ...ctxOpts, colorScheme: scheme, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(() => {
    try { localStorage.setItem('tour-off', '1'); localStorage.setItem('hw_view', 'write'); } catch {}
    // Tastatur-Attrappe: visualViewport.height wie bei iOS verkleinern
    let kb = 0; const vv = window.visualViewport, proto = Object.getPrototypeOf(vv);
    const realH = Object.getOwnPropertyDescriptor(proto, 'height').get;
    Object.defineProperty(vv, 'height', { configurable: true, get() { return realH.call(vv) - kb; } });
    window.__kb = h => { kb = h; vv.dispatchEvent(new Event('resize')); };
  });
  await page.addInitScript(setup);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(500);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const kbOpen = page => page.evaluate(() => document.documentElement.classList.contains('kb-open'));
const tabbarShown = page => page.locator('#tabbar').isVisible();
// sichtbarer Teil (px) eines Elements im Bereich über der Tastatur, auch innerhalb seines Scroll-Bereichs
const visiblePx = (page, sel) => page.evaluate(s => {
  const el = document.querySelector(s), r = el.getBoundingClientRect();
  let top = 0, bottom = window.visualViewport.height;
  for (let p = el.parentElement; p; p = p.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden)/.test(cs.overflowY)) { const q = p.getBoundingClientRect(); top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); } }
  return Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
}, sel);
// Tippen ins Feld, dann fährt die Tastatur aus (wie auf dem Gerät: erst Fokus, dann kleiner)
async function typeWithKeyboard(page, sel, kbH) {
  await page.focus(sel);
  await page.evaluate(h => window.__kb(h), kbH);
  await page.waitForTimeout(400);
}
async function closeKeyboard(page) {
  await page.evaluate(() => { document.activeElement.blur(); window.__kb(0); });
  await page.waitForTimeout(300);
}

const browser = await chromium.launch();
const IPAD_Q = { viewport: { width: 1180, height: 640 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true };   // Safari mit Tableiste
const IPAD_H = { viewport: { width: 820, height: 1050 }, deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: true };

// 1) iPad quer, hell, Tab „Schrift“: genau der gemeldete Fall
{
  const { page, ctx } = await newPage(browser, IPAD_Q, 'light');
  await page.click('#tab-hw'); await page.waitForSelector('#hw .hw-text');
  ok(await tabbarShown(page), 'iPad quer: Tab-Leiste ohne Tastatur da');
  // Hardware-Tastatur: Fokus, aber sichtbarer Bereich bleibt gleich groß
  await page.focus('#hw .hw-text'); await page.evaluate(() => window.__kb(50)); await page.waitForTimeout(300);
  ok(!(await kbOpen(page)) && await tabbarShown(page), 'nur Kurzbefehl-Leiste (Hardware-Tastatur): Tab-Leiste bleibt');
  await closeKeyboard(page);
  await typeWithKeyboard(page, '#hw .hw-text', 400);
  ok(await kbOpen(page), 'Tastatur erkannt (kb-open)');
  ok(!(await tabbarShown(page)), 'Tab-Leiste mit Tastatur ausgeblendet');
  ok(!(await page.locator('#hw .hw-head').isVisible()) && await page.locator('#hw .hw-seg').isVisible(), 'große Überschrift weg, Umschalter bleibt');
  const v = await visiblePx(page, '#hw .hw-text');
  ok(v >= 100, `Textfeld sichtbar über der Tastatur (${Math.round(v)} px)`);
  await page.keyboard.type('Hallo');
  await shot(page, 'ipad-quer-hell-schrift-tastatur');
  await closeKeyboard(page);
  ok(!(await kbOpen(page)) && await tabbarShown(page) && await page.locator('#hw .hw-head').isVisible(), 'Tastatur zu: Tab-Leiste und Überschrift wieder da');
  // Feld weiter unten: hinscrollen
  await page.evaluate(() => { const s = document.querySelector('#hw .hw-scroll'); s.scrollTop = s.scrollHeight; });
  await typeWithKeyboard(page, '#hw .hw-text', 400);
  const v2 = await visiblePx(page, '#hw .hw-text');
  ok(v2 >= 100, `weggescrolltes Textfeld wird hingescrollt (${Math.round(v2)} px)`);
  await closeKeyboard(page);
  // Chat auf dem iPad quer: Eingabeleiste über der Tastatur, Tab-Leiste weg
  await page.click('#tab-chats'); await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForSelector('#msgs .m');
  await typeWithKeyboard(page, '#inp', 400);
  ok(!(await tabbarShown(page)), 'Chat: Tab-Leiste mit Tastatur ausgeblendet');
  const box = await page.locator('#composer').boundingBox(), vh = await page.evaluate(() => visualViewport.height);
  ok(box.y + box.height <= vh + 1 && box.y > vh - 90, 'Chat: Eingabeleiste direkt über der Tastatur');
  await page.keyboard.type('Bin gleich da');
  await shot(page, 'ipad-quer-hell-chat-tastatur');
  await ctx.close();
}

// 2) iPad hoch, dunkel: Schrift und Chat
{
  const { page, ctx } = await newPage(browser, IPAD_H, 'dark');
  await page.click('#tab-hw'); await page.waitForSelector('#hw .hw-text');
  await typeWithKeyboard(page, '#hw .hw-text', 380);
  ok(await kbOpen(page) && !(await tabbarShown(page)) && await visiblePx(page, '#hw .hw-text') >= 120, 'iPad hoch: Textfeld sichtbar, Tab-Leiste weg');
  await shot(page, 'ipad-hoch-dunkel-schrift-tastatur');
  await closeKeyboard(page);
  ok(await tabbarShown(page), 'iPad hoch: Tab-Leiste wieder da');
  await ctx.close();
}

// 3) iPhone hoch (hell) und quer (dunkel)
for (const [name, dev, scheme, kbH] of [['handy-hell', devices['iPhone 13'], 'light', 336], ['handy-quer-dunkel', devices['iPhone 13 landscape'], 'dark', 200]]) {
  const { page, ctx } = await newPage(browser, dev, scheme);
  await page.click('#tab-hw'); await page.waitForSelector('#hw .hw-text');
  await typeWithKeyboard(page, '#hw .hw-text', kbH);
  const v = await visiblePx(page, '#hw .hw-text');
  ok(await kbOpen(page) && !(await tabbarShown(page)) && v >= 60, `${name}: Schrift-Textfeld sichtbar (${Math.round(v)} px), Tab-Leiste weg`);
  await shot(page, name + '-schrift-tastatur');
  await closeKeyboard(page);
  ok(await tabbarShown(page), `${name}: Tab-Leiste wieder da`);
  await page.click('#tab-chats'); await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForSelector('#msgs .m'); await page.waitForTimeout(300);
  await typeWithKeyboard(page, '#inp', kbH);
  const box = await page.locator('#composer').boundingBox(), vh = await page.evaluate(() => visualViewport.height);
  ok(box.y + box.height <= vh + 1 && box.y + box.height > vh - 12, `${name}: Chat-Eingabe direkt über der Tastatur (ohne Abstand für den Home-Balken)`);
  await shot(page, name + '-chat-tastatur');
  await closeKeyboard(page);
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
