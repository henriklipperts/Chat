// Headless-Smoke-Test für die Flammen in Privatchats (streaks.js, migration-35.sql), mit gemocktem supabase-js.
// Prüft: 🔥 mit Zahl in der Chatliste und im Chat-Kopf (ab 3 Tagen), ⌛ wenn heute noch jemand fehlt, 💯 ab 100,
// keine Flamme in Gruppen und unter 3 Tagen, eigene Nachricht und Live-Nachricht machen den Tag voll,
// Erklärung beim Tippen, gemerkt nach Neuladen, ohne migration-35 keine Fehler.
// Aufruf:  node tests/smoke/streaks.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8128';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const names = ['alice', 'bob', 'caro', 'dana', 'emil', 'finn'];
  const me = id(1);
  const profiles = names.map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 60, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '35000000-0000-0000-0000-00000000000a';
  const D = n => `35000000-0000-0000-0000-0000000000d${n}`;
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const room_members = profiles.slice(0, 4).map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) }));
  for (let n = 2; n <= 6; n++) {
    rooms.push({ id: D(n), name: null, kind: 'dm', is_public: false, created_at: iso(4e9), avatar_path: null });
    room_members.push({ room_id: D(n), user_id: me, role: 'member', last_read: iso(0), joined_at: iso(3e9) },
      { room_id: D(n), user_id: id(n), role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  }
  const msg = (i, room, u, body, ago) => ({ id: i, room_id: room, user_id: u, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null });
  const messages = [
    msg(1, G, id(2), 'Hat jemand die Hausaufgaben?', 9e5),
    msg(2, D(2), me, 'Kommst du nachher mit?', 2.4e6),
    msg(3, D(3), id(3), 'haha ja genau 😂', 6e5),
    msg(4, D(3), me, 'Bis morgen!', 3e5),
    msg(5, D(4), id(4), 'Schick mal das Foto', 1.2e6),
    msg(6, D(5), id(5), 'Danke dir', 8e6),
    msg(7, D(6), id(6), 'Ok', 9e6),
  ];
  window.__calls = [];
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const rpc = { is_site_admin: () => false };
  // bob: 5 Tage, heute nur ich → 5🔥⌛ · caro: 120 Tage, heute beide → 121🔥💯 · dana: 2 Tage, heute dana → erst mit meiner Nachricht 3🔥
  // emil: 12 Tage, heute noch keiner → 12🔥⌛ · finn: nichts
  if (!sc.noMig) rpc.my_streaks = () => ({ day: sc.day || day, s: { [D(2)]: [5, 1], [D(3)]: [120, 3], [D(4)]: [2, 2], [D(5)]: [12, 0] } });
  window.__MOCK = { me, banned: false, presence: {}, db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] }, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1 }), colorScheme: scheme, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(() => { try { localStorage.setItem('tour-off', '1'); } catch {} });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(700);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const row = (page, name) => page.locator('#roomlist .ri', { has: page.locator('.t', { hasText: new RegExp('^' + name + '$') }) });
const flame = async (page, name) => { const l = row(page, name).locator('.streak'); return (await l.count()) ? l.textContent() : null; };
const ID4 = '40000000-0000-0000-0000-000000000004', ID2 = '20000000-0000-0000-0000-000000000002';

const browser = await chromium.launch();

// 1) iPad quer, hell: Chatliste, Chat-Kopf, eigene Nachricht, Live-Nachricht, Neuladen
{
  const { page, ctx } = await newPage(browser, {});
  ok(await flame(page, 'bob') === '5🔥⌛', 'bob: 5🔥⌛ (heute fehlt bob)');
  ok(await flame(page, 'caro') === '121🔥💯', 'caro: 121🔥💯 (heute schon beide)');
  ok(await flame(page, 'emil') === '12🔥⌛', 'emil: 12🔥⌛');
  ok(await flame(page, 'dana') === null, 'dana: 2 Tage + heute nur dana = keine Flamme');
  ok(await flame(page, 'finn') === null, 'finn: keine Flamme');
  ok(await row(page, 'Klasse 8b').locator('.streak').count() === 0, 'Gruppe: keine Flamme');
  ok((await page.evaluate(() => window.__calls.filter(c => c[0] === 'rpc' && c[1] === 'my_streaks').length)) === 1, 'eine Abfrage für alle Flammen');
  ok((await row(page, 'bob').locator('.streak').getAttribute('title')) === '5 Tage hintereinander geschrieben · Heute fehlt noch eine Nachricht von bob', 'Erklärung bob');
  ok((await row(page, 'emil').locator('.streak').getAttribute('title')).endsWith('Heute habt ihr beide noch nicht geschrieben'), 'Erklärung emil');
  await shot(page, 'ipad-quer-hell-liste');
  // Chat mit dana: Kopf ohne Flamme, nach meiner Nachricht 3🔥
  await row(page, 'dana').click(); await page.waitForTimeout(300);
  ok(await page.locator('#ch-title .streak').count() === 0, 'dana-Chat: noch keine Flamme im Kopf');
  await page.fill('#inp', 'Hier ist es 📸'); await page.click('#btn-send'); await page.waitForTimeout(600);
  ok(await page.locator('#ch-title .streak').textContent() === '3🔥', 'nach eigener Nachricht: 3🔥 im Kopf');
  ok(await flame(page, 'dana') === '3🔥', 'und in der Chatliste');
  // bob schreibt live: ⌛ verschwindet, 6🔥
  await page.evaluate(id => window.__emit('messages', 'INSERT', { id: 99, room_id: '35000000-0000-0000-0000-0000000000d2', user_id: id, body: 'Ja klar!', created_at: new Date().toISOString(), media_path: null, media_type: null, reply_to: null, edited_at: null }), ID2);
  await page.waitForTimeout(400);
  ok(await flame(page, 'bob') === '6🔥', 'bob schreibt live: 6🔥 ohne ⌛');
  await row(page, 'caro').click(); await page.waitForTimeout(300);
  ok(await page.locator('#ch-title .streak').textContent() === '121🔥💯', 'caro-Chat: 121🔥💯 im Kopf');
  await page.click('#ch-title .streak'); await page.waitForTimeout(200);
  ok((await page.locator('#toast').textContent()) === '🔥 121 Tage hintereinander geschrieben', 'Tippen erklärt die Flamme');
  ok(await page.locator('#modal:not(.hidden)').count() === 0, 'Tippen auf die Flamme öffnet nicht das Profil');
  await shot(page, 'ipad-quer-hell-chat');
  // Neuladen: sofort da (gemerkt), auch bevor die Abfrage zurück ist
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(50);
  ok(await flame(page, 'caro') === '121🔥💯', 'nach Neuladen sofort da (gemerkt)');
  await ctx.close();
}

// 2) alter Tag im Speicher (gestern geladen): neu abfragen statt alte Flammen zeigen
{
  const { page, ctx } = await newPage(browser, { day: '2000-01-01' });
  ok(await page.locator('#roomlist .streak').count() === 0, 'Antwort von einem anderen Tag: keine Flammen');
  await ctx.close();
}

// 3) ohne migration-35: keine Flammen, keine Fehler
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  ok(await page.locator('#roomlist .streak').count() === 0, 'ohne Migration: keine Flammen');
  ok(await page.evaluate(() => window.__calls.filter(c => c[0] === 'rpc' && c[1] === 'my_streaks').length) === 1, 'ohne Migration: nur ein Versuch');
  await ctx.close();
}

// 4) Screenshots Handy und iPad hoch
if (SHOTS) {
  for (const scheme of ['light', 'dark']) {
    const tag = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, null, scheme, { device: devices['iPhone 13'] });
    await shot(page, `handy-${tag}-liste`);
    await row(page, 'caro').click(); await page.waitForTimeout(400);
    await shot(page, `handy-${tag}-chat`);
    await ctx.close();
  }
  const { page, ctx } = await newPage(browser, {}, null, 'dark', { device: devices['iPad Mini'] });
  await row(page, 'bob').click(); await page.waitForTimeout(400);
  await shot(page, 'ipad-hoch-dunkel-chat');
  await ctx.close();
  const q = await newPage(browser, {}, { width: 1180, height: 820 }, 'dark');
  await shot(q.page, 'ipad-quer-dunkel-liste');
  await q.ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nAlles ok');
process.exit(fails ? 1 : 0);
