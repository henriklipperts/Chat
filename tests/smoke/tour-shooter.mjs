// Headless-Smoke-Test für das Erklärvideo des Shooters (tour-shooter.js auf tour.js):  node tests/smoke/tour-shooter.mjs [--shots <ordner>]
// Prüft: kommt einmal nach den anderen Einführungen, Spielszenen laden erst mit ihrem Schritt, Steuerung passt zu Finger oder Maus,
// Spiele-Tab mit markiertem Knopf, „gesehen“ gemerkt, Überspringen, weniger Bewegung, Ansehen aus dem Menü des Spiels.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8136';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  const P = (id, username, color) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null });
  const rooms = [{ id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null }];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(D, me), mem(D, BOB)];
  if (!sc.noGroup) { rooms.unshift({ id: STD, name: 'Klasse 8b', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null }); room_members.push(...[me, BOB, CARL, DANA].map(u => mem(STD, u))); }
  const db = { profiles: [P(ALICE, 'alice', 20), P(BOB, 'bob', 140), P(CARL, 'carl', 260), P(DANA, 'dana', 320)], rooms, room_members,
    messages: [{ id: 10, room_id: D, user_id: BOB, body: 'Hi', created_at: iso(6e5), media_path: null, media_type: null, reply_to: null, edited_at: null }],
    reactions: [], room_pins: [], games: [], imp_games: [] };
  window.__calls = [];
  try { localStorage.setItem('tab', 'chats'); ['imp_rounds', 'imp_secs', 'imp_cat'].forEach(k => localStorage.removeItem(k)); } catch {}
  window.__seenSrv = window.__seenSrv || [...(sc.seen || ['videos-links-1', 'imposter-1'])];
  window.__MOCK = {
    me, banned: false, presence: {}, db, tours: true,
    rpc: {
      is_site_admin: () => false,
      game_leaderboard: () => [], imp_leaderboard: () => [],
      imp_categories: () => ['Essen', 'Tiere', 'Schule', 'Gaming'].map(c => ({ category: c, words: 30 })),
      
      tour_seen_list: () => [...window.__seenSrv],
      tour_seen_mark: a => { if (!window.__seenSrv.includes(a.p_tour)) window.__seenSrv.push(a.p_tour); return null; },
    },
  };
  window.__tourDelayMs = 150;
  // „Spiel läuft“: sichtbare Abstimmung im Chat (wie imposter.js sie zeichnet)
  if (sc.playing) addEventListener('DOMContentLoaded', () => { const v = document.createElement('div'); v.className = 'im-vote'; v.id = 'fake-vote'; v.textContent = 'Abstimmung'; document.body.append(v); });
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
async function newPage(sc, vp, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, reducedMotion: opts.calm ? 'reduce' : 'no-preference', serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.log('CONSOLE', m.text()); });
  page.media = []; page.on('request', r => { if (/media-ffa/.test(r.url())) page.media.push(r.url().split('/').pop()); });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(SHOTS ? 1200 : 0); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const card = page => page.locator('.tour .tour-card');
const title = page => card(page).locator('.tour-title').textContent().catch(() => null);
async function step(page, t, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const x = await title(page); if (x && x.includes(t) && !(await page.locator('.tour.busy').count())) return true; await page.waitForTimeout(80); }
  console.log('   (Titel war: ' + (await title(page)) + ')'); return false;
}
// Markierung liegt auf dem Ziel? (Sheets fahren erst hoch, daher kurz nachprüfen)
async function holeOn(page, sel) {
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(250);
    const on = await page.evaluate(sel => {
      const h = document.querySelector('.tour-hole'), t = document.querySelector(sel); if (!h || !t || document.querySelector('.tour.nohole')) return false;
      const a = h.getBoundingClientRect(), b = t.getBoundingClientRect();
      return a.left <= b.left + 1 && a.top <= b.top + 1 && a.right >= b.right - 1 && a.bottom >= b.bottom - 1;
    }, sel);
    if (on) return true;
  }
  return false;
}
const next = page => card(page).locator('.tour-next').click();
const modalOpen = page => page.locator('#modal').evaluate(m => !m.classList.contains('hidden'));
const seen = page => page.evaluate(() => window.__seenSrv.includes('shooter-1'));


{
  const { page, ctx } = await newPage({}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  ok(await step(page, 'Neu: Free for All'), 'Erklärvideo kommt nach dem Start');
  ok(await page.locator('.tour-dots i').count() === 6, '6 Schritte');
  ok(await card(page).locator('.tour-skip').textContent() === 'Überspringen', 'Knopf „Überspringen“');
  const v = await card(page).locator('video').evaluate(v => [v.muted, v.loop, v.playsInline, !!v.poster, v.getAttribute('src')]);
  ok(v.slice(0, 4).every(Boolean) && /kampf/.test(v[4]), 'Spielszene ohne Ton, in der Seite, mit Standbild');
  ok(page.media.every(m => /^kampf/.test(m)), 'nur die erste Szene geladen');
  ok(await page.evaluate(() => { const r = document.querySelector('.ts-art').getBoundingClientRect(), c = document.querySelector('.tour-card'); return Math.abs(r.width / r.height - 16 / 9) < .05 && c.scrollHeight <= c.clientHeight + 1; }), 'Bild 16:9, Karte ohne Scrollen');
  await shot(page, '1-start'); await next(page);
  ok(await step(page, 'Spring ab') && /absprung/.test(await card(page).locator('video').getAttribute('src')), 'Absprung'); await shot(page, '2-absprung'); await next(page);
  ok(await step(page, 'So steuerst du') && await card(page).locator('.ts-lb').count() === 2, 'Steuerung für Finger'); await shot(page, '3-steuerung'); await next(page);
  ok(await step(page, 'Kisten und Heilung'), 'Kisten'); await shot(page, '4-kisten'); await next(page);
  ok(await step(page, 'Bleib in der Zone'), 'Zone'); await shot(page, '5-zone'); await next(page);
  ok(await step(page, 'Spielt zusammen') && await page.evaluate(() => document.body.dataset.tab) === 'games', 'springt in den Spiele-Tab');
  ok(await holeOn(page, '[data-view="games"] .ffa-start'), '„Shooter spielen“ ist markiert'); await shot(page, '6-zusammen');
  await next(page); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()) && await seen(page), 'zu und als gesehen gemerkt');
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(900);
  ok(!(await page.locator('.tour').count()), 'kommt nicht nochmal');
  // aus dem Menü des Spiels
  await page.locator('#tab-games').click(); await page.locator('#games .ffa-start').click();
  await page.waitForSelector('.ffa-panel.menu .ffa-go', { timeout: 30000 });
  await page.evaluate(() => { document.querySelector('.ffa-more').open = true; document.querySelector('.ffa-tour').click(); });
  ok(await step(page, 'Neu: Free for All'), 'im Menü „Einführung ansehen“');
  ok(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2).closest('.tour')), 'liegt über dem Spiel');
  for (const t of ['Spring ab', 'So steuerst', 'Kisten', 'Bleib', 'Spielt zusammen']) { await next(page); ok(await step(page, t, 2500), 'im Menü: ' + t); }
  await next(page); await page.waitForTimeout(300); ok(await page.locator('.ffa-panel.menu').count() === 1 && !(await page.locator('.tour').count()), 'danach wieder im Menü des Spiels');
  await ctx.close();
}
{
  const { page, ctx } = await newPage({}, { width: 1180, height: 820 }, 'dark');
  await step(page, 'Neu: Free'); await shot(page, 'pc-1'); await next(page); await step(page, 'Spring ab'); await next(page);
  ok(await step(page, 'So steuerst du') && await card(page).locator('.ts-key').count() === 6, 'am Computer: Maus und Tasten'); await shot(page, 'pc-3');
  await card(page).locator('.tour-skip').click(); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()) && await seen(page), 'Überspringen schließt und zählt als gesehen');
  await ctx.close();
}
{
  const { page, ctx } = await newPage({}, { width: 844, height: 390 }, 'light', { touch: true, mobile: true, calm: true });
  ok(await step(page, 'Neu: Free') && await card(page).locator('video').count() === 0 && await card(page).locator('.ts-art img').count() === 1, 'weniger Bewegung: nur das Bild');
  ok(await page.evaluate(() => document.querySelector('.tour-next').getBoundingClientRect().bottom <= innerHeight), 'Handy quer: Knopf ist zu sehen'); await shot(page, 'quer');
  for (let i = 0; i < 5; i++) { await next(page); await page.waitForTimeout(400); }
  await step(page, 'Spielt zusammen'); await page.locator('#games .ffa-start').tap(); await page.waitForSelector('.ffa', { timeout: 30000 }); await page.waitForTimeout(400);
  ok(!(await page.locator('.tour').count()) && await seen(page), 'Tippen auf den Knopf öffnet das Spiel und beendet die Einführung');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
