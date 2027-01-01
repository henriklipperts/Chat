// Headless-Smoke-Test für die Imposter-Einführung (tour-imposter.js auf tour.js):  node tests/smoke/tour-imposter.mjs [--shots <ordner>]
// Prüft: kommt nach der Video-Tour, Ankündigung und Regeln mit Animation, springt in den Spiele-Tab und markiert „Imposter starten“,
// dann die Gruppenwahl und die Einstellungen, „Spiel starten“ wird nur gezeigt (kein Spiel angelegt), Abschluss mit Einladung,
// „gesehen“ gemerkt; ohne Gruppe mit 3 Leuten ein eigener Hinweis; Überspringen schließt das Fenster; nicht während eines Spiels.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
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
  window.__seenSrv = window.__seenSrv || ['shooter-1', ...(sc.seen || ['videos-links-1'])];
  window.__MOCK = {
    me, banned: false, presence: {}, db, tours: true,
    rpc: {
      is_site_admin: () => false,
      game_leaderboard: () => [], imp_leaderboard: () => [],
      imp_categories: () => ['Essen', 'Tiere', 'Schule', 'Gaming'].map(c => ({ category: c, words: 30 })),
      imp_create: () => { throw new Error('die Tour darf kein Spiel anlegen'); },
      tour_seen_list: () => [...window.__seenSrv],
      tour_seen_mark: a => { if (!window.__seenSrv.includes(a.p_tour)) window.__seenSrv.push(a.p_tour); return null; },
    },
  };
  window.__tourDelayMs = 150;
  // „Spiel läuft“: sichtbare Abstimmung im Chat (wie imposter.js sie zeichnet)
  if (sc.playing) addEventListener('DOMContentLoaded', () => { const v = document.createElement('div'); v.className = 'im-vote'; v.id = 'fake-vote'; v.textContent = 'Abstimmung'; document.body.append(v); });
}

const browser = await chromium.launch();
async function newPage(sc, vp, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.log('CONSOLE', m.text()); });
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
const seen = page => page.evaluate(() => window.__seenSrv.includes('imposter-1'));

// ================= Handy, hell: ganze Tour mit echtem Tippen =================
{
  const { page, ctx } = await newPage({}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  ok(await step(page, 'Neu: Imposter'), 'Imposter-Tour kommt nach dem Start (Video-Tour schon gesehen)');
  ok(await card(page).locator('.it-cards .it-card').count() === 4, 'Animation: vier Karten, eine davon Imposter');
  ok(await page.locator('.tour-dots i').count() === 8, '8 Fortschrittspunkte');
  await shot(page, 'handy-hell-start');
  await next(page);
  ok(await step(page, 'So geht eine Runde'), 'Regeln');
  ok(await card(page).locator('.it-round .it-clue').count() === 3, 'Animation: Hinweise und Abstimmung');
  await shot(page, 'handy-hell-regeln');
  await next(page);
  ok(await step(page, 'Hier startest du'), 'Spiele-Schritt');
  ok(await page.evaluate(() => document.body.dataset.tab) === 'games', 'springt automatisch in den Spiele-Tab');
  ok(await holeOn(page, '[data-view="games"] .im-start'), '„Imposter starten“ ist markiert');
  await shot(page, 'handy-hell-spiele');
  await page.locator('[data-view="games"] .im-start').tap();
  ok(await step(page, 'Gruppe wählen'), 'Tippen: Gruppenwahl');
  ok(await holeOn(page, '#modal .im-groups .gm-row'), 'erste Gruppe ist markiert');
  await shot(page, 'handy-hell-gruppe');
  await page.locator('#modal .im-groups .gm-row').first().tap();
  ok(await step(page, 'Einstellungen'), 'Tippen auf die Gruppe: Einstellungen');
  ok(await holeOn(page, '#modal .im-sets'), 'Runden, Zeit und Kategorie markiert');
  ok(await page.locator('#modal .im-sets .im-set').count() === 3, 'alle drei Einstellungen im markierten Rahmen');
  await shot(page, 'handy-hell-einstellungen');
  await next(page);
  ok(await step(page, 'Einladung senden'), '„Spiel starten“-Schritt');
  ok(await page.evaluate(() => { const h = document.querySelector('.tour-hole').getBoundingClientRect(); const b = [...document.querySelectorAll('#modal .gm-acts .gold')].find(x => /Spiel starten/.test(x.textContent)).getBoundingClientRect(); return h.left <= b.left + 1 && h.right >= b.right - 1; }), '„Spiel starten“ ist markiert');
  ok(await card(page).locator('.tour-back').count() === 1, 'Zurück möglich');
  await card(page).locator('.tour-back').click();
  ok(await step(page, 'Einstellungen'), 'Zurück zu den Einstellungen');
  await next(page); ok(await step(page, 'Einladung senden'), 'und wieder vor');
  await shot(page, 'handy-hell-starten');
  await next(page);
  ok(await step(page, 'Mitmachen und los'), 'Abschluss mit Einladungs-Animation');
  ok(!(await modalOpen(page)), 'Fenster wieder zu');
  ok(await card(page).locator('.it-invite').count() === 1, 'Einladung als Bild');
  ok(await card(page).locator('.tour-back').count() === 0, 'kein Zurück ins geschlossene Fenster');
  ok(!(await page.evaluate(() => window.__calls.some(c => c[1] === 'imp_create'))), 'kein Spiel angelegt');
  await shot(page, 'handy-hell-fertig');
  await next(page); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()), 'Tour ist zu');
  ok(await seen(page), 'auf dem Server als gesehen gemerkt');
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(900);
  ok(!(await page.locator('.tour').count()), 'nach Neuladen nicht nochmal');
  await page.locator('#btn-set').click();
  const row = page.locator('#box .srow', { hasText: 'Imposter' });
  ok(await row.count() === 1, 'Einstellungen → Einführungen: „Imposter“');
  await row.click();
  ok(await step(page, 'Neu: Imposter'), 'nochmal ansehen startet die Tour');
  await ctx.close();
}

// ================= Reihenfolge: erst Videos, dann Imposter =================
{
  const { page, ctx } = await newPage({ seen: [] }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  ok(await step(page, 'TikToks und Shorts'), 'ohne „gesehen“: zuerst die Video-Tour');
  await card(page).locator('.tour-skip').click();
  ok(await step(page, 'Neu: Imposter'), 'danach die Imposter-Tour');
  await ctx.close();
}

// ================= Überspringen mitten im Fenster: Fenster geht zu =================
{
  const { page, ctx } = await newPage({}, { width: 820, height: 1180 }, 'light');
  await step(page, 'Neu: Imposter'); await next(page); await step(page, 'So geht'); await next(page);
  await step(page, 'Hier startest du'); await next(page);   // Weiter tippt „Imposter starten“ selbst an
  ok(await step(page, 'Gruppe wählen'), 'iPad hoch: Weiter öffnet die Gruppenwahl');
  await next(page);
  ok(await step(page, 'Einstellungen'), 'Weiter wählt die Gruppe');
  await shot(page, 'ipad-hoch-hell-einstellungen');
  await card(page).locator('.tour-skip').click(); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()), 'Überspringen schließt die Tour');
  ok(!(await modalOpen(page)), 'und das Fenster der Tour');
  ok(await seen(page), 'Überspringen zählt als gesehen');
  await ctx.close();
}

// ================= ohne Gruppe mit 3 Leuten; iPad quer, dunkel =================
{
  const { page, ctx } = await newPage({ noGroup: true }, { width: 1180, height: 820 }, 'dark');
  ok(await step(page, 'Neu: Imposter'), 'iPad quer dunkel: Tour');
  await shot(page, 'ipad-quer-dunkel-start');
  await next(page); await step(page, 'So geht'); await shot(page, 'ipad-quer-dunkel-regeln'); await next(page);
  ok(await step(page, 'Hier startest du'), 'Spiele-Schritt');
  await shot(page, 'ipad-quer-dunkel-spiele');
  await page.locator('[data-view="games"] .im-start').click();
  ok(await step(page, 'Erst eine Gruppe'), 'ohne Gruppe: Hinweis statt Gruppenwahl');
  await next(page);
  ok(await step(page, 'Mitmachen und los'), 'dann gleich der Abschluss');
  ok(!(await modalOpen(page)), 'Fenster zu');
  await shot(page, 'ipad-quer-dunkel-fertig');
  await ctx.close();
}

// ================= nicht während eines laufenden Spiels =================
{
  const { page, ctx } = await newPage({ playing: true }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForTimeout(1200);
  ok(!(await page.locator('.tour').count()), 'Abstimmung sichtbar: keine Tour');
  ok(!(await seen(page)), 'und nicht als gesehen gemerkt');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
