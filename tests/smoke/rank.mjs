// Headless-Smoke-Test für den Tab „Rangliste“ (rank.js, migration-26.sql), mit gemocktem supabase-js.
// Prüft: Tab-Knopf, eine Abfrage pro Laden, Heute/Woche/Gesamt, Sieger-Banner, Medaillen und Gleichstand,
// eigene Zeile, alle Mitglieder sichtbar, Video des Tages öffnet das Video, Merken für 60 s, fehlende Migration.
// Aufruf:  node tests/smoke/rank.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8126';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const names = ['alice', 'bob', 'caro.m', 'dana', 'emil', 'finn', 'greta', 'hanna'];
  const me = id(1);
  const profiles = names.map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 45, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '6a000000-0000-0000-0000-00000000000a';
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const room_members = profiles.slice(0, 4).map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) }));
  const messages = [{ id: 1, room_id: G, user_id: id(2), body: 'Wer ist heute vorne?', created_at: iso(6e5), media_path: null, media_type: null, reply_to: null, edited_at: null }];
  window.__calls = [];
  const R = (u, d, w, a, xd = null, xw = null, xa = null) => [id(u), d, w, a, xd, xw, xa];
  const cat = (k, t, e, unit, sub, f, rows) => ({ k, t, e, unit, sub, f, rows });
  const cats = [
    cat('msgs', 'Nachrichten', '💬', 'Nachrichten', null, 'n', [R(1, 42, 180, 2310), R(2, 57, 140, 1980), R(3, 12, 211, 3020), R(4, 0, 30, 400), R(5, 3, 3, 90), R(6, 0, 0, 15)]),
    cat('call', 'Anrufminuten', '📹', 'Min.', null, 'sec', [R(1, 1260, 5400, 41000), R(3, 1260, 2000, 9000), R(2, 0, 600, 12000)]),
    cat('likes', 'Likes erhalten', '❤️', 'Likes', null, 'n', [R(2, 9, 21, 140), R(4, 2, 18, 77), R(1, 1, 5, 30)]),
    cat('follow', 'Neue Follower', '👥', 'Follower', null, 'n', [R(2, 1, 3, 6), R(1, 0, 1, 4)]),
    cat('games', 'Alle Spiele', '🎮', 'Pkt.', 'Siege', 'n', [R(1, 6, 15, 60, 2, 5, 19), R(2, 6, 9, 72, 2, 3, 23), R(5, 1, 4, 20, 0, 1, 6)]),
    cat('g_ttt', 'Tic Tac Toe', '❌', 'Pkt.', 'Siege', 'n', [R(1, 3, 6, 30, 1, 2, 10), R(2, 0, 3, 33, 0, 1, 11)]),
    cat('g_c4', 'Vier gewinnt', '🔴', 'Pkt.', 'Siege', 'n', [R(1, 3, 9, 30, 1, 3, 9), R(2, 6, 6, 39, 2, 2, 12), R(5, 1, 4, 20, 0, 1, 6)]),
    cat('g_chess', 'Schach', '♟️', 'Pkt.', 'Siege', 'n', []),
    cat('elo', 'Schach-Elo', '👑', 'Elo', 'Partien', 'elo', [R(1, -12, 20, 1288, 2, 4, 17), R(2, 12, -20, 1190, 2, 4, 15), R(3, 0, 0, 1240, 0, 0, 3)]),
  ];
  const V = (n, u, likes, total, desc) => ({ id: `7${n}000000-0000-0000-0000-000000000000`, u: id(u), n: likes, total, poster: `${id(u)}/p${n}.jpg`, thumb: null, desc });
  const vids = {
    d: [V(1, 2, 5, 40, 'Salto vom 3-Meter-Brett 🤸'), V(2, 4, 3, 12, 'Katze vs. Gurke'), V(3, 1, 1, 9, 'Mathe-Rap')],
    w: [V(2, 4, 14, 12, 'Katze vs. Gurke'), V(1, 2, 9, 40, 'Salto vom 3-Meter-Brett 🤸')],
    a: [V(1, 2, 40, 40, 'Salto vom 3-Meter-Brett 🤸'), V(2, 4, 12, 12, 'Katze vs. Gurke'), V(3, 1, 9, 9, 'Mathe-Rap'), V(4, 3, 7, 7, null)],
  };
  const board = { at: new Date().toISOString(), d0: iso(36e5), w0: iso(2 * 864e5), cats, vids };
  const rpc = { is_site_admin: () => false };
  if (!sc.noMig) rpc.rank_board = () => board;
  window.__MOCK = { me, banned: false, presence: {}, db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] }, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: vp, deviceScaleFactor: 1 }), colorScheme: scheme, serviceWorkers: 'block', ...(opts.dsf ? { deviceScaleFactor: opts.dsf } : {}) });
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
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).length, name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openRank = async page => { await page.click('#tab-rank'); await page.waitForSelector('.rk-cat'); await page.waitForTimeout(250); };
const per = async (page, label) => { await page.click(`.rk-seg button:has-text("${label}")`); await page.waitForTimeout(150); };
const card = (page, k) => page.locator(`.rk-cat[data-k="${k}"]`);

const browser = await chromium.launch();

// 1) Grundfunktionen (iPad quer)
{
  const { page, ctx } = await newPage(browser, {});
  ok(await page.locator('#tab-rank').isVisible(), 'Tab „Rangliste“ in der Leiste');
  ok(await rpcs(page, 'rank_board') === 0, 'vor dem Öffnen keine Abfrage');
  await openRank(page);
  ok(await rpcs(page, 'rank_board') === 1, 'eine Abfrage für die ganze Rangliste');
  ok(await page.locator('.rk-seg button.on').textContent() === 'Heute', 'Start: Heute');
  ok((await page.locator('.rk-win-h h2').textContent()) === 'Tagessieger', 'Banner: Tagessieger');
  const msgs = await card(page, 'msgs').locator('.rk-row .rk-nm b').allTextContents();
  ok(msgs.join(',') === 'bob,alice (du),caro.m,emil', 'Nachrichten heute sortiert, ohne Nullen: ' + msgs.join(','));
  ok((await card(page, 'msgs').locator('.rk-row').first().locator('.rk-rk').textContent()) === '🥇', 'Platz 1 mit Goldmedaille');
  ok(await card(page, 'msgs').locator('.rk-mine').textContent() === 'Du: Platz 2', 'eigener Platz im Kopf');
  ok(await card(page, 'msgs').locator('.rk-row.me').count() === 1, 'eigene Zeile hervorgehoben');
  // Gleichstand: alice und caro je 21 Min. → beide Platz 1, beide im Banner
  const callRk = await card(page, 'call').locator('.rk-rk').allTextContents();
  ok(callRk.join(',') === '🥇,🥇', 'Anrufminuten: Gleichstand = zweimal Platz 1');
  ok((await card(page, 'call').locator('.rk-val').first().textContent()) === '21 Min.', 'Sekunden als Minuten');
  const callWin = page.locator('.rk-wc', { hasText: 'Anrufminuten' });
  ok((await callWin.locator('.rk-wc-name').textContent()) === 'alice & caro.m', 'Banner nennt beide Sieger');
  ok(await page.locator('.rk-wc.me').count() >= 1, 'eigener Sieg im Banner markiert');
  ok(await page.locator('.rk-wc', { hasText: 'Schach-Elo' }).count() === 1 && (await page.locator('.rk-wc', { hasText: 'Schach-Elo' }).locator('small').textContent()) === '+12 Elo', 'Elo heute mit Vorzeichen');
  ok(await page.locator('.rk-wc', { hasText: 'Schach' }).filter({ hasText: /^♟️/ }).count() === 0, 'leere Kategorie ohne Banner-Sieger');
  ok((await card(page, 'g_chess').locator('.rk-none').textContent()) === 'Heute noch niemand.', 'leere Kategorie: Hinweis');
  ok((await card(page, 'games').locator('.rk-row').first().locator('small').textContent()) === '2 Siege', 'Spiele: Siege als Zusatz');
  ok(await card(page, 'follow').count() === 1, 'Follower-Kategorie, wenn die Datenbank sie liefert');
  // Alle Mitglieder sichtbar
  await shot(page, 'ipad-quer-hell-heute');
  const more = card(page, 'msgs').locator('.rk-more');
  ok(/Alle Mitglieder anzeigen \(\+4\)/.test(await more.textContent()), 'Knopf für alle Mitglieder: ' + await more.textContent());
  await more.click(); await page.waitForTimeout(120);
  const zero = await card(page, 'msgs').locator('.rk-zn').allTextContents();
  ok(zero.join(',') === 'dana,finn,greta,hanna', 'Mitglieder ohne Nachrichten heute sichtbar: ' + zero.join(','));
  // Video des Tages
  ok((await page.locator('.rk-vid h2').textContent()).includes('Video des Tages'), 'Video des Tages');
  ok((await page.locator('.rk-vhero .rk-vlikes').textContent()) === '❤️ 5 Likes heute', 'Likes heute am Video');
  ok(await page.locator('.rk-vsmall').count() === 2, 'Plätze 2 und 3 klein daneben');
  ok((await card(page, 'likes').locator('.rk-val').last().textContent()) === '1 Like', 'Einzahl: 1 Like');
  // Woche und Gesamt
  await per(page, 'Woche');
  ok((await page.locator('.rk-win-h h2').textContent()) === 'Wochensieger', 'Banner: Wochensieger');
  ok((await card(page, 'msgs').locator('.rk-row .rk-nm b').first().textContent()) === 'caro.m', 'Woche: caro vorne');
  ok((await page.locator('.rk-vid h2').textContent()).includes('Video der Woche'), 'Video der Woche');
  ok((await card(page, 'call').locator('.rk-val').first().textContent()) === '1 Std. 30 Min.', 'Stunden und Minuten');
  await per(page, 'Gesamt');
  ok((await page.locator('.rk-win-h h2').textContent()) === 'All-Time-Sieger', 'Banner: All-Time-Sieger');
  ok((await page.locator('.rk-vid h2').textContent()).includes('All-Time-Video'), 'All-Time-Video');
  ok((await card(page, 'elo').locator('.rk-val').first().textContent()) === '1288 Elo', 'Elo gesamt = Elo-Zahl');
  ok((await card(page, 'games').locator('.rk-row .rk-nm b').first().textContent()) === 'bob', 'Spiele gesamt: bob vorne');
  await shot(page, 'ipad-quer-hell-gesamt');
  // Zeitraum wird gemerkt, Tab-Wechsel innerhalb einer Minute lädt nicht neu
  await page.click('#tab-chats'); await page.waitForTimeout(100); await openRank(page);
  ok(await rpcs(page, 'rank_board') === 1, 'innerhalb einer Minute keine neue Abfrage');
  ok(await page.locator('.rk-seg button.on').textContent() === 'Gesamt', 'Zeitraum bleibt');
  await page.click('.rk-reload'); await page.waitForTimeout(200);
  ok(await rpcs(page, 'rank_board') === 2, 'Neu laden fragt neu ab');
  // Profil öffnen
  await card(page, 'msgs').locator('.rk-row').first().click(); await page.waitForTimeout(200);
  ok(await page.locator('#modal:not(.hidden)').count() === 1, 'Tippen auf eine Person öffnet das Profil');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  // Video öffnen
  await page.locator('.rk-vhero').click(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.body.dataset.tab) === 'vid', 'Video tippen öffnet den Videos-Tab');
  await ctx.close();
}

// 2) Handy, hell und dunkel; letzter Stand kommt sofort aus dem Speicher
for (const scheme of ['light', 'dark']) {
  const { page, ctx } = await newPage(browser, {}, null, scheme, { device: devices['iPhone 13'] });
  await openRank(page);
  await shot(page, `handy-${scheme === 'light' ? 'hell' : 'dunkel'}-heute`);
  await page.locator('.rk-cat[data-k="games"]').scrollIntoViewIfNeeded();
  await shot(page, `handy-${scheme === 'light' ? 'hell' : 'dunkel'}-spiele`);
  if (scheme === 'dark') {
    await per(page, 'Woche');
    await shot(page, 'handy-dunkel-woche');
    const tabs = await page.locator('#tabbar button').evaluateAll(bs => bs.map(b => b.scrollWidth <= b.clientWidth + 1));
    ok(tabs.every(Boolean), 'fünf Tabs passen aufs Handy');
    // neu laden der Seite: Ranglisten sofort sichtbar, auch bevor die Abfrage zurück ist
    await page.evaluate(() => { window.__MOCK.latency = 1500; });
    await page.reload(); await page.waitForSelector('#app:not(.hidden)');
    await page.evaluate(() => { window.__MOCK.latency = 1500; });
    await page.click('#tab-rank'); await page.waitForTimeout(250);
    ok(await page.locator('.rk-cat').count() > 0, 'letzter Stand sofort aus dem Speicher');
  }
  await ctx.close();
}

// 3) iPad hoch, dunkel
{
  const { page, ctx } = await newPage(browser, {}, { width: 820, height: 1180 }, 'dark');
  await openRank(page);
  await per(page, 'Gesamt');
  await shot(page, 'ipad-hoch-dunkel-gesamt');
  await ctx.close();
}

// 4) ohne migration-26
{
  const { page, ctx } = await newPage(browser, { noMig: true }, { width: 390, height: 844 });
  await page.click('#tab-rank'); await page.waitForTimeout(400);
  ok((await page.locator('.rk-empty p').textContent()).includes('migration-26.sql fehlt'), 'Hinweis ohne migration-26');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nAlle Rangliste-Prüfungen bestanden');
process.exit(fails ? 1 : 0);
