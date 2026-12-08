// Headless-Smoke-Test für die Wochensieger-Belohnungen (awards.js, migration-32.sql), mit gemocktem supabase-js.
// Prüft: Krone an Profilbildern (Chatliste, Nachrichten, Rangliste), „Du bist Wochensieger!“ einmal pro Woche,
// Abzeichen mit Zähler im Profil, Banner-Editor (Vorlage, Farben, Muster, Bild), Speichern über set_banner,
// Banner im Profil, Hinweis ohne Sieg, „Sieger letzte Woche“ in der Rangliste, ohne migration-32 keine Fehler.
// Aufruf:  node tests/smoke/awards.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8127';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

// 1×1-PNG für den Bild-Upload
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const names = ['alice', 'bob', 'caro.m', 'dana', 'emil'];
  const me = id(sc.me || 1);
  const profiles = names.map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 60, status: i === 1 ? 'Schachkönig' : null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '6b000000-0000-0000-0000-00000000000a', D = '6b000000-0000-0000-0000-00000000000d';
  const rooms = [
    { id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(4e9), avatar_path: null },
  ];
  const room_members = [
    ...profiles.slice(0, 4).map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) })),
    { room_id: D, user_id: id(1), role: 'member', last_read: iso(0), joined_at: iso(3e9) },
    { room_id: D, user_id: id(2), role: 'member', last_read: iso(0), joined_at: iso(3e9) },
  ];
  const messages = [
    { id: 1, room_id: G, user_id: id(2), body: 'Wer hat letzte Woche gewonnen? 👀', created_at: iso(9e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 2, room_id: G, user_id: id(3), body: 'Alice natürlich, schau mal die Krone', created_at: iso(6e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 3, room_id: D, user_id: id(2), body: 'Revanche im Schach?', created_at: iso(3e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
  ];
  window.__calls = [];
  // Montag der letzten Woche (deutsche Zeit) wie in der Datenbank
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7);
  const lw = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const crowns = {
    w: lw,
    u: { [id(1)]: [['msgs', 'Nachrichten', '💬'], ['g_chess', 'Schach', '♟️']], [id(2)]: [['games', 'Alle Spiele', '🎮'], ['call', 'Anrufminuten', '📹']] },
    list: [
      { k: 'msgs', t: 'Nachrichten', e: '💬', unit: 'Nachrichten', f: 'n', val: 412, x: null, u: [id(1)] },
      { k: 'call', t: 'Anrufminuten', e: '📹', unit: 'Min.', f: 'sec', val: 5460, x: null, u: [id(2)] },
      { k: 'games', t: 'Alle Spiele', e: '🎮', unit: 'Pkt.', f: 'n', val: 21, x: 7, u: [id(2)] },
      { k: 'g_chess', t: 'Schach', e: '♟️', unit: 'Pkt.', f: 'n', val: 9, x: 3, u: [id(1)] },
      { k: 'vid', t: 'Video der Woche', e: '🎬', unit: 'Likes', f: 'n', val: 14, x: null, u: [id(4)] },
    ],
  };
  const B = (k, t, e, n) => ({ k, t, e, n, last: lw });
  const banners = { [id(2)]: sc.bobBanner === false ? null : { c1: '#3a1c71', c2: '#d76d77', ang: 135, pat: '♟️', img: null } };
  const awards = uid => ({
    [id(1)]: { wins: 6, crown: crowns.u[id(1)], badges: [B('msgs', 'Nachrichten', '💬', 3), B('g_chess', 'Schach', '♟️', 2), B('g_snake', 'Snake', '🐍', 1)] },
    [id(2)]: { wins: 9, crown: crowns.u[id(2)], badges: [B('games', 'Alle Spiele', '🎮', 5), B('call', 'Anrufminuten', '📹', 3), B('g_ttt', 'Tic Tac Toe', '❌', 1)] },
  }[uid] || { wins: 0, crown: [], badges: [] });
  const rpc = { is_site_admin: () => false };
  if (!sc.noMig) {
    rpc.rank_crowns = () => crowns;
    rpc.profile_awards = ({ p_user }) => ({ ...awards(p_user), banner: banners[p_user] || null });
    rpc.set_banner = ({ p }) => {
      const old = banners[me]?.img || null;
      banners[me] = p ? { ...p } : null;
      window.__banner = banners[me];
      return { banner: banners[me], old_img: old && old !== p?.img ? old : null };
    };
  }
  const cat = (k, t, e, unit, sub, f, rows) => ({ k, t, e, unit, sub, f, rows });
  rpc.rank_board = () => ({ at: new Date().toISOString(), d0: iso(36e5), w0: iso(2 * 864e5), vids: { d: [], w: [], a: [] },
    cats: [cat('msgs', 'Nachrichten', '💬', 'Nachrichten', null, 'n', [[id(1), 4, 40, 900, null, null, null], [id(2), 9, 22, 700, null, null, null]])] });
  window.__MOCK = { me, banned: false, presence: {}, db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] }, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1 }), colorScheme: scheme, serviceWorkers: 'block', ...(opts.dsf ? { deviceScaleFactor: opts.dsf } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  if (opts.seenCheer) await page.addInitScript(me => { try { localStorage.setItem('crown-cheer:' + me, 'x'); } catch {} }, opts.seenCheer);
  if (opts.noTour) await page.addInitScript(() => { try { localStorage.setItem('tour-off', '1'); } catch {} });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(400);
  return { page, ctx };
}
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const modalOpen = page => page.locator('#modal:not(.hidden)').count().then(n => n === 1);
const closeModal = async page => { await page.keyboard.press('Escape'); await page.waitForTimeout(150); };
const ID1 = '10000000-0000-0000-0000-000000000001', ID2 = '20000000-0000-0000-0000-000000000002';
const openRoomByName = async (page, name) => { await page.locator('#roomlist .ri', { hasText: name }).first().click(); await page.waitForTimeout(300); };
const openRankWeek = async page => {
  await page.click('#tab-rank'); await page.waitForSelector('.rk-seg'); await page.click('.rk-seg button:has-text("Woche")'); await page.waitForTimeout(250);
};

const browser = await chromium.launch();

// 1) iPad quer, hell: Krone überall, „Du bist Wochensieger!“, Profil, Editor, Speichern
{
  const { page, ctx } = await newPage(browser, {});
  await page.waitForSelector('.aw-cheer', { timeout: 5000 }).catch(() => {});
  ok(await page.locator('.aw-cheer').count() === 1, '„Du bist Wochensieger!“ erscheint');
  ok((await page.locator('.aw-chip').allTextContents()).join(',') === '💬 Nachrichten,♟️ Schach', 'gewonnene Kategorien im Glückwunsch');
  ok((await rpcs(page, 'rank_crowns')).length === 1, 'eine Abfrage für alle Kronen');
  await shot(page, 'ipad-quer-hell-glueckwunsch');
  await page.click('.aw-cheer .ghost'); await page.waitForTimeout(500);
  // eigenes Profil
  ok(await page.locator('.pf .avatar.xl .crown').count() === 1, 'Krone am großen Profilbild');
  ok((await page.locator('.aw-crown span').textContent()) === '💬 Nachrichten · ♟️ Schach', 'Profil: Wochensieger letzte Woche');
  const badges = await page.locator('.aw-b .aw-bt').allTextContents();
  ok(badges[0] === '3× NachrichtenWochensieger' && badges.length === 3, 'Abzeichen mit Zähler: ' + badges.join(' | '));
  ok((await page.locator('.aw-badges h4').textContent()) === 'Abzeichen (6)', 'Abzeichen insgesamt');
  ok(await page.locator('.aw-edit').textContent() === '🎨 Banner gestalten', 'Knopf „Banner gestalten“');
  ok(await page.locator('.pf.has-banner').count() === 0, 'noch kein Banner');
  // Editor
  await page.click('.aw-edit'); await page.waitForTimeout(300);
  ok(await page.locator('.aw-prev .aw-banner').count() === 1 && await page.locator('.aw-sw').count() === 12, 'Editor mit Vorschau und 12 Vorlagen');
  await page.click('.aw-sw[title="Ozean"]');
  await page.click('.aw-pt[data-p="⭐"]'); await page.waitForTimeout(100);
  ok(await page.locator('.aw-prev .aw-pat span').first().textContent() === '⭐', 'Muster in der Vorschau');
  ok((await page.locator('.aw-prev .aw-banner').getAttribute('style')).includes('rgb(33, 147, 176)'), 'Vorlage färbt die Vorschau');
  await page.locator('.aw-ang input').fill('45'); await page.waitForTimeout(80);
  ok(await page.locator('.aw-angv').textContent() === '45°', 'Richtung einstellbar');
  await shot(page, 'ipad-quer-hell-editor');
  await page.click('.aw-btns .gold'); await page.waitForTimeout(500);
  const sb = (await rpcs(page, 'set_banner')).pop()?.[2]?.p;
  ok(sb && sb.c1 === '#2193b0' && sb.c2 === '#6dd5ed' && sb.ang === 45 && sb.pat === '⭐' && sb.img === null, 'set_banner mit Farben, Richtung, Muster: ' + JSON.stringify(sb));
  ok(await page.locator('.pf.has-banner .aw-banner').count() === 1, 'zurück im Profil: Banner sichtbar');
  ok(await page.locator('.aw-edit').textContent() === '🎨 Banner ändern', 'danach „Banner ändern“');
  await shot(page, 'ipad-quer-hell-profil-banner');
  // Bild hochladen
  await page.click('.aw-edit'); await page.waitForTimeout(300);
  await page.locator('.aw-imgrow input[type=file]').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.aw-imgrow .danger:not(.hidden)', { timeout: 3000 }).catch(() => {});
  ok(await page.locator('.aw-imgrow .danger:not(.hidden)').count() === 1, 'Bild gewählt: „Bild entfernen“ erscheint');
  await page.click('.aw-btns .gold'); await page.waitForTimeout(500);
  const up = await page.evaluate(() => window.__MOCK.uploads || []);
  ok(up.length === 1 && up[0].bucket === 'avatars' && new RegExp(`^${ID1}/banner-\\d+\\.jpg$`).test(up[0].path) && up[0].type === 'image/jpeg', 'Bild als JPEG im eigenen Ordner: ' + up[0]?.path);
  ok((await page.evaluate(() => window.__banner?.img)) === up[0]?.path, 'set_banner bekommt den Bildpfad');
  // Bild wieder entfernen: alte Datei wird gelöscht
  await page.click('.aw-edit'); await page.waitForTimeout(300);
  await page.click('.aw-imgrow .danger'); await page.click('.aw-btns .gold'); await page.waitForTimeout(500);
  const rm = await page.evaluate(() => window.__calls.filter(c => c[0] === 'remove'));
  ok(rm.length === 1 && rm[0][2][0] === up[0]?.path, 'altes Bild wird aus dem Speicher gelöscht');
  await closeModal(page);
  // Kronen in der Chatliste und im Chat
  const dmRow = page.locator('#roomlist .ri', { hasText: 'bob' });
  ok(await dmRow.locator('.avatar .crown').count() === 1, 'Chatliste: Krone an bobs Profilbild');
  ok(await page.locator('#me .avatar .crown').count() === 1, 'eigenes Profilbild unten links mit Krone');
  await openRoomByName(page, 'Klasse 8b');
  const bobMsgAv = page.locator('#msgs .avatar', { has: page.locator('.crown') });
  ok(await bobMsgAv.count() >= 1, 'Nachrichten: Krone am Profilbild von bob');
  ok((await bobMsgAv.first().getAttribute('title')) === 'Wochensieger: Alle Spiele, Anrufminuten', 'Tooltip nennt die Kategorien');
  await shot(page, 'ipad-quer-hell-chat-krone');
  // Rangliste: Sieger letzte Woche
  await openRankWeek(page);
  ok(await page.locator('.rk-last').count() === 1, 'Woche: „Sieger letzte Woche“');
  const lwNames = await page.locator('.rk-last .rk-nm b').allTextContents();
  ok(lwNames.join(',') === 'alice (du),bob,bob,alice (du),dana', 'Sieger je Kategorie: ' + lwNames.join(','));
  ok((await page.locator('.rk-last .rk-val').nth(1).textContent()) === '1 Std. 31 Min.', 'Anrufminuten formatiert');
  ok(await page.locator('.rk-cat .rk-row .avatar .crown').count() >= 2, 'Krone auch in der Rangliste');
  await shot(page, 'ipad-quer-hell-rangliste');
  // bobs Profil: Banner, Abzeichen, kein Bearbeiten
  await page.locator('.rk-last .rk-row', { hasText: 'Anrufminuten' }).click(); await page.waitForTimeout(500);
  ok(await page.locator('.pf .pf-name').textContent() === 'bob', 'bobs Profil geöffnet');
  ok(await page.locator('.pf.has-banner .aw-pat span').first().textContent() === '♟️', 'bobs Banner mit Muster');
  ok(await page.locator('.aw-b.aw-t5').count() === 1, '5× Abzeichen glänzt golden');
  ok(await page.locator('.aw-edit').count() === 0, 'fremdes Profil: kein Bearbeiten');
  await shot(page, 'ipad-quer-hell-profil-bob');
  await closeModal(page);
  // neu geladen: Glückwunsch kommt in derselben Woche nicht nochmal
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(1200);
  ok(await page.locator('.aw-cheer').count() === 0, 'Glückwunsch nur einmal pro Woche');
  ok(await page.locator('#roomlist .ri', { hasText: 'bob' }).locator('.crown').count() === 1, 'Kronen nach Neuladen sofort da (gemerkt)');
  await ctx.close();
}

// 2) Handy hell und dunkel: Glückwunsch, Profil mit Banner, Editor
for (const scheme of ['light', 'dark']) {
  const { page, ctx } = await newPage(browser, {}, null, scheme, { device: devices['iPhone 13'] });
  const tag = scheme === 'light' ? 'hell' : 'dunkel';
  await page.waitForSelector('.aw-cheer', { timeout: 5000 }).catch(() => {});
  ok(await page.locator('.aw-cheer').count() === 1, `Handy ${tag}: Glückwunsch`);
  await shot(page, `handy-${tag}-glueckwunsch`);
  await page.click('.aw-cheer .gold'); await page.waitForTimeout(400);
  ok(await page.locator('.aw-prev').count() === 1, `Handy ${tag}: „Banner gestalten“ öffnet den Editor`);
  await page.click('.aw-sw[title="Galaxie"]'); await page.click('.aw-pt[data-p="👑"]');
  await shot(page, `handy-${tag}-editor`);
  await page.click('.aw-btns .gold'); await page.waitForTimeout(500);
  ok(await page.locator('.pf.has-banner').count() === 1, `Handy ${tag}: Profil mit Banner`);
  await shot(page, `handy-${tag}-profil`);
  await closeModal(page);
  const box = await page.locator('#roomlist .ri', { hasText: 'bob' }).locator('.avatar').boundingBox();
  const cr = await page.locator('#roomlist .ri', { hasText: 'bob' }).locator('.crown').boundingBox();
  ok(box && cr && cr.y < box.y + 4 && cr.x + cr.width > box.x + box.width - 4, `Handy ${tag}: Krone sitzt oben rechts am Profilbild`);
  if (scheme === 'light') { await shot(page, 'handy-hell-chatliste'); await openRankWeek(page); await shot(page, 'handy-hell-rangliste'); }
  await ctx.close();
}

// 3) iPad hoch, dunkel: als bob (Profil mit Banner) und Rangliste
{
  const { page, ctx } = await newPage(browser, { me: 2 }, { width: 820, height: 1180 }, 'dark');
  await page.waitForSelector('.aw-cheer', { timeout: 5000 }).catch(() => {});
  await page.click('.aw-cheer .ghost'); await page.waitForTimeout(500);
  ok(await page.locator('.pf.has-banner').count() === 1 && await page.locator('.aw-edit').textContent() === '🎨 Banner ändern', 'iPad hoch dunkel: eigenes Banner, „Banner ändern“');
  await shot(page, 'ipad-hoch-dunkel-profil');
  await closeModal(page);
  await openRankWeek(page);
  await shot(page, 'ipad-hoch-dunkel-rangliste');
  await ctx.close();
}

// 4) Ohne Sieg: Hinweis statt Knopf, keine Krone, kein Glückwunsch
{
  const { page, ctx } = await newPage(browser, { me: 3 });
  await page.waitForTimeout(800);
  ok(await page.locator('.aw-cheer').count() === 0, 'ohne Sieg kein Glückwunsch');
  await openRankWeek(page);
  await page.locator('.rk-cat .rk-more').first().click().catch(() => {});
  await page.evaluate(() => document.querySelector('#me')?.click());
  await page.waitForTimeout(300);
  await closeModal(page);
  // eigenes Profil über den Namen in der Rangliste („Alle Mitglieder“)
  const zn = page.locator('.rk-zn.me');
  if (await zn.count()) { await zn.first().click(); await page.waitForTimeout(500); }
  ok(await page.locator('.aw-hint').count() === 1 && await page.locator('.aw-edit').count() === 0, 'ohne Sieg: Hinweis, wie man Wochensieger wird');
  ok(await page.locator('.pf .avatar.xl .crown').count() === 0, 'ohne Sieg keine Krone');
  await shot(page, 'ipad-quer-hell-ohne-sieg');
  await ctx.close();
}

// 5) Ohne migration-32: nichts kaputt, keine Kronen, Profil wie bisher
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  await page.waitForTimeout(800);
  ok(await page.locator('.crown').count() === 0, 'ohne Migration keine Kronen');
  ok(await page.locator('.aw-cheer').count() === 0, 'ohne Migration kein Glückwunsch');
  await openRankWeek(page);
  ok(await page.locator('.rk-last').count() === 0, 'ohne Migration keine „Sieger letzte Woche“');
  await page.locator('.rk-cat .rk-row').first().click(); await page.waitForTimeout(500);
  ok(await modalOpen(page) && await page.locator('.aw-badges, .aw-hint, .aw-edit').count() === 0, 'Profil ohne Abzeichen-Teil');
  const n = (await rpcs(page, 'rank_crowns')).length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(200);
  ok((await rpcs(page, 'rank_crowns')).length === n, 'fehlende Funktion wird nicht ständig neu gefragt');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
