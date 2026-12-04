// Headless-Smoke-Test für den Online-Status: „Jetzt online“-Leiste, grüner Punkt, Kopfzeile („online“ / „zuletzt online …“),
// Personenlisten, Profil, Einstellung „Online-Status zeigen“ (migration-20.sql), mit gemocktem supabase-js.
// Aufruf:  node tests/smoke/online.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8125';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };
const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const G = '6a000000-0000-0000-0000-00000000000a', D = 'd0000000-0000-0000-0000-00000000000d', D2 = 'd2000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  if (sc.hidden) localStorage.setItem('hide-online:' + ALICE, '1');
  const prof = (id, username, color, status) => ({ id, username, color, status, avatar_path: null, created_at: iso(5e9), banned_at: null });
  const profiles = [prof(ALICE, 'alice', 20, 'Lerne gerade'), prof(BOB, 'bob', 140, null), prof(CARO, 'caro.m', 300, 'Mathe!'), prof(DANA, 'dana', 200, null),
    ...['emil', 'finn', 'greta', 'hanna'].map((n, i) => prof(`5${i}000000-0000-0000-0000-000000000000`, n, 40 + i * 50, null))];
  const rooms = [
    { id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
    { id: D2, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(G, me), mem(G, BOB, 'admin'), mem(G, CARO), mem(G, DANA), mem(D, me), mem(D, BOB), mem(D2, me), mem(D2, CARO)];
  const M = (id, room, user, body, ago) => ({ id, room_id: room, user_id: user, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false });
  const messages = [M(10, G, BOB, 'Morgen Ausflug 🚌', 9e6), M(11, G, CARO, 'Ich bin dabei', 8e6), M(2, D, BOB, 'Hi Alice', 18e5), M(3, D2, CARO, 'Hast du Mathe?', 7.2e6)];
  window.__calls = [];
  const user_seen = sc.noMig ? undefined : [{ user_id: CARO, last_seen: iso(3 * 36e5), hidden: false }, { user_id: DANA, last_seen: iso(26 * 36e5), hidden: false }, ...(sc.hidden ? [{ user_id: ALICE, last_seen: null, hidden: true }] : [])];
  const db = { profiles, rooms, room_members, messages, reactions: [], room_pins: [] };
  if (user_seen) db.user_seen = user_seen;
  const rpc = { is_site_admin: () => false };
  if (!sc.noMig) {
    rpc.touch_seen = () => null;
    rpc.set_online_hidden = a => { db.user_seen = db.user_seen.filter(r => r.user_id !== ALICE); db.user_seen.push({ user_id: ALICE, last_seen: a.p_hidden ? null : new Date().toISOString(), hidden: a.p_hidden }); return null; };
  }
  window.__MOCK = { me, banned: false, presence: {}, db, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 1, hasTouch: !!opts.mobile, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx };
}
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const logged = (page, kind) => page.evaluate(k => window.__calls.filter(c => c[0] === k).length, kind);
const presence = (page, ids) => page.evaluate(ids => window.__presence(ids), ids).then(() => page.waitForTimeout(250));
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const sub = page => page.locator('#ch-sub').textContent();

const browser = await chromium.launch();

// 1) Wer online ist: Leiste, Punkte, Kopfzeilen
{
  const { page, ctx } = await newPage(browser, {});
  ok(await page.locator('#roomlist .onl').count() === 0, 'niemand online: keine „Jetzt online“-Leiste');
  ok((await rpcs(page, 'touch_seen')).length === 1, 'beim Start einmal „zuletzt online“ gesetzt');
  ok(await logged(page, 'track') >= 1, 'eigener Status wird im Presence-Kanal gemeldet');
  await presence(page, [ALICE, BOB, DANA]);
  const names = await page.locator('#roomlist .onl .onl-u span:not(.dot)').allTextContents();
  ok(names.join(',') === 'bob,dana', '„Jetzt online“ zeigt bob und dana, nicht mich selbst: ' + names.join(','));
  ok(await page.locator('#roomlist .onl .onl-u .dot').count() === 2, 'grüne Punkte in der Leiste');
  ok(await page.locator('.ri', { hasText: 'bob' }).locator('.dot').count() === 1, 'Privatchat mit bob: grüner Punkt');
  ok(await page.locator('.ri', { hasText: 'caro.m' }).locator('.dot').count() === 0, 'caro offline: kein Punkt');
  await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForTimeout(200);
  ok(/4 Mitglieder · 2 online/.test(await sub(page)), 'Gruppe: „2 online“ in der Kopfzeile: ' + await sub(page));
  await page.locator('.ri', { hasText: 'bob' }).click(); await page.waitForTimeout(200);
  ok((await sub(page)).startsWith('● online'), 'Privatchat: „● online“: ' + await sub(page));
  await shot(page, 'ipad-quer-hell-online');
  await presence(page, [ALICE, DANA]);
  ok((await sub(page)).includes('zuletzt gerade eben'), 'bob geht: „zuletzt gerade eben“: ' + await sub(page));
  ok((await page.locator('#roomlist .onl .onl-u span:not(.dot)').allTextContents()).join() === 'dana', 'bob verschwindet aus der Leiste');
  await page.locator('.ri', { hasText: 'caro.m' }).click(); await page.waitForTimeout(200);
  ok(/^zuletzt (vor|heute|gestern) /.test(await sub(page)) && (await sub(page)).includes('Mathe!'), 'caro: gespeichertes „zuletzt online“ + Status: ' + await sub(page));
  // Profil und Info
  await page.locator('#roomlist .onl .onl-u').first().click(); await page.waitForTimeout(200);
  ok(await page.locator('#box .pf .pf-meta.on').textContent() === '● online', 'Profil aus der Leiste: online');
  ok(await page.locator('#box .pf .avatar.xl .dot').count() === 1, 'Profil: grüner Punkt');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForTimeout(200);
  await page.click('#btn-info'); await page.waitForTimeout(200);
  const rows = page.locator('#box .li', { hasText: 'Mitglied' });
  ok(await page.locator('#box .li', { hasText: 'dana' }).locator('.online').count() === 1, 'Gruppen-Info: dana „● online“');
  ok(/zuletzt online/.test(await page.locator('#box .li', { hasText: 'caro.m' }).locator('.seen').textContent()), 'Gruppen-Info: caro „zuletzt online …“');
  ok(/zuletzt online gerade eben/.test(await page.locator('#box .li', { hasText: 'bob' }).locator('.seen').textContent()), 'Gruppen-Info: bob „zuletzt online gerade eben“');
  await shot(page, 'ipad-quer-hell-gruppe-info');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  // Neuer Chat: Punkt und „online“
  await page.click('#btn-new'); await page.waitForTimeout(300);
  ok(await page.locator('#box .ulist .li', { hasText: 'dana' }).locator('.dot').count() === 1, 'Neuer Chat: dana mit grünem Punkt');
  ok(await page.locator('#box .ulist .li', { hasText: 'bob' }).locator('.dot').count() === 0, 'Neuer Chat: bob ohne Punkt');
  await page.keyboard.press('Escape');
  await ctx.close();
}

// 2) Einstellung „Online-Status zeigen“
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#btn-set'); await page.waitForTimeout(250);
  const sw = page.locator('#box .srow', { hasText: 'Online-Status zeigen' }).locator('button.sw');
  ok(await sw.getAttribute('aria-checked') === 'true', 'Einstellung: standardmäßig an');
  await sw.click(); await page.waitForTimeout(250);
  ok(await sw.getAttribute('aria-checked') === 'false', 'ausgeschaltet');
  const h = await rpcs(page, 'set_online_hidden');
  ok(h.length === 1 && h[0][2].p_hidden === true, 'set_online_hidden(true) gesendet');
  ok(await logged(page, 'untrack') === 1, 'aus dem Presence-Kanal abgemeldet');
  ok(await page.evaluate(() => localStorage.getItem('hide-online:10000000-0000-0000-0000-000000000001')) === '1', 'auf dem Gerät gemerkt');
  await sw.click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'set_online_hidden'))[1]?.[2].p_hidden === false && await logged(page, 'track') >= 2, 'wieder an: gemeldet');
  await ctx.close();
}
// 2b) verborgen von Anfang an: nichts melden, nichts speichern
{
  const { page, ctx } = await newPage(browser, { hidden: true });
  ok(await logged(page, 'track') === 0, 'verborgen: nicht im Presence-Kanal gemeldet');
  ok((await rpcs(page, 'touch_seen')).length === 0, 'verborgen: kein „zuletzt online“ gespeichert');
  await presence(page, [ALICE, BOB]);
  ok(await page.locator('#roomlist .onl .onl-u').count() === 1, 'verborgen: andere sehe ich trotzdem');
  await ctx.close();
}
// 2c) ohne migration-20: nur live „online“, keine Fehler
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  await presence(page, [ALICE, BOB]);
  await page.locator('.ri', { hasText: 'caro.m' }).click(); await page.waitForTimeout(200);
  ok((await sub(page)) === 'Mathe!', 'ohne Migration: kein „zuletzt online“, nur Status: ' + await sub(page));
  await page.locator('.ri', { hasText: 'bob' }).click(); await page.waitForTimeout(200);
  ok((await sub(page)).startsWith('● online'), 'ohne Migration: live online geht');
  await page.click('#btn-set'); await page.waitForTimeout(250);
  await page.locator('#box .srow', { hasText: 'Online-Status zeigen' }).locator('button.sw').click(); await page.waitForTimeout(300);
  ok(/migration-20/.test(await page.locator('#toast, .toast').first().textContent().catch(() => '')), 'ohne Migration: Hinweis auf migration-20.sql');
  await ctx.close();
}

// 3) Screenshots Handy und iPad
if (SHOTS) {
  for (const [vp, name, scheme, mobile] of [[{ width: 390, height: 844 }, 'handy-hell', 'light', true], [{ width: 390, height: 844 }, 'handy-dunkel', 'dark', true], [{ width: 820, height: 1180 }, 'ipad-hoch-dunkel', 'dark', false]]) {
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { dsf: 2, mobile });
    await presence(page, [ALICE, BOB, DANA, '50000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000000']);
    await shot(page, name + '-liste');
    await page.locator('.ri', { hasText: 'bob' }).click(); await page.waitForTimeout(250);
    await shot(page, name + '-privat-online');
    if (mobile) await page.click('#btn-back').catch(() => {});
    await page.waitForTimeout(200);
    await page.locator('.ri', { hasText: 'caro.m' }).click(); await page.waitForTimeout(250);
    await shot(page, name + '-zuletzt');
    if (name === 'handy-hell') { await page.click('#btn-back').catch(() => {}); await page.click('#btn-set'); await page.waitForTimeout(300); await shot(page, name + '-einstellung'); }
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nalles ok');
process.exit(fails ? 1 : 0);
