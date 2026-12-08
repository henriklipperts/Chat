// Headless-Smoke-Test für „Meine Belohnungen“ und das Banner in der Chatliste (awards.js, app.js, migration-34.sql).
// Prüft: Banner hinter Privatchat-Zeilen, eigener Zeile oben und Gruppen-Mitgliedern, Lieblings-Abzeichen am Namen
// (Chatliste, Chat-Kopf, Profil), Seite „Meine Belohnungen“ (Banner ändern, Banner in der Liste an/aus, Krone an/aus,
// Lieblings-Abzeichen, Abzeichen ausblenden) mit set_award_prefs, Lesbarkeit (Kontrast) in hell und dunkel,
// ohne migration-34 wie bisher.
// Aufruf:  node tests/smoke/award-prefs.mjs [--shots <ordner>]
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
  try { localStorage.setItem('crown-cheer:' + me, lw); } catch {}   // Glückwunsch testet awards.mjs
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
  // migration-34.sql: Einstellungen und Banner/Lieblings-Abzeichen für die Chatliste
  const prefs = { [id(1)]: { crown: true, list_banner: true, hidden: [], featured: null }, [id(2)]: { crown: true, list_banner: true, hidden: [], featured: 'games' } };
  if (sc.aliceBanner) banners[id(1)] = { c1: '#f7971e', c2: '#ffd200', ang: 120, pat: '⭐', img: null };
  const badgesOf = uid => awards(uid).badges || [];
  const decor = () => {
    const o = {};
    for (const uid of [id(1), id(2)]) {
      const p = prefs[uid], b = p.list_banner ? banners[uid] || null : null;
      const fb = p.featured && !p.hidden.includes(p.featured) && badgesOf(uid).find(x => x.k === p.featured);
      const f = fb ? [fb.k, fb.t, fb.e] : null;
      if (b || f) o[uid] = { b, f };
    }
    return o;
  };
  if (!sc.noMig34 && !sc.noMig) {
    rpc.profile_decor = () => decor();
    rpc.set_award_prefs = ({ p }) => { const cur = prefs[me] ||= { crown: true, list_banner: true, hidden: [], featured: null }; Object.assign(cur, p); if (cur.hidden.includes(cur.featured)) cur.featured = null; window.__prefs = { ...cur }; return { ...cur }; };
  }
  if (!sc.noMig) {
    rpc.rank_crowns = () => sc.noMig34 ? crowns : { ...crowns, me: crowns.u[me] || [], u: Object.fromEntries(Object.entries(crowns.u).filter(([k]) => prefs[k]?.crown !== false)) };
    rpc.profile_awards = ({ p_user }) => {
      const a = awards(p_user), p = prefs[p_user] || { crown: true, list_banner: true, hidden: [], featured: null }, own = p_user === me, m34 = !sc.noMig34;
      const fb = m34 && p.featured && badgesOf(p_user).find(x => x.k === p.featured);
      return { ...a, banner: banners[p_user] || null, ...(m34 ? { featured: fb ? [fb.k, fb.t, fb.e] : null, prefs: own ? { ...p } : null } : {}),
        crown: m34 && !own && !p.crown ? [] : a.crown,
        badges: (a.badges || []).filter(b => own || !m34 || !p.hidden.includes(b.k)).map(b => (m34 && own && p.hidden.includes(b.k) ? { ...b, hidden: true } : b)) };
    };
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


// Kontrast zweier Farben (WCAG), Text auf dem dunkelsten Punkt hinter dem Text geschätzt
const contrastOf = (page, sel) => page.evaluate(sel => {
  const el = document.querySelector(sel); if (!el) return 0;
  const p = c => { const m = c.match(/[\d.]+/g).map(Number); return m; };
  const L = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const fg = p(getComputedStyle(el).color);
  // hellster möglicher Hintergrund: hellste Bannerfarbe (#ffd200 bzw. #d76d77) unter der Abdunklung links (.66)
  const row = el.closest('.bnr'); const bgStyle = row.querySelector('.row-bn').style.backgroundImage;
  const cols = [...bgStyle.matchAll(/rgb\((\d+), (\d+), (\d+)\)|#([0-9a-f]{6})/gi)].map(m => m[4] ? [0, 2, 4].map(i => parseInt(m[4].slice(i, i + 2), 16)) : [m[1], m[2], m[3]].map(Number));
  const a = 0.5;   // Mitte der Zeile, dort ist die Abdunklung am schwächsten unter dem Text
  const worst = cols.map(c => c.map(v => v * (1 - a) + 8 * a)).sort((x, y) => L(y) - L(x))[0];
  const l1 = L(fg), l2 = L(worst);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}, sel);

const browser = await chromium.launch();

// 1) iPad quer, hell, als alice: Banner von bob in der Chatliste, eigenes Banner oben, „Meine Belohnungen“
{
  const { page, ctx } = await newPage(browser, { aliceBanner: true }, undefined, 'light', { seenCheer: ID1 });
  const bobRow = page.locator('#roomlist .ri', { hasText: 'bob' });
  ok(await bobRow.evaluate(e => e.classList.contains('bnr')), 'Chatliste: bobs Zeile mit Banner');
  ok((await bobRow.locator('.row-bn').getAttribute('style')).includes('rgb(58, 28, 113)'), 'Banner-Farben von bob');
  ok(await bobRow.locator('.row-bn .bn-pat').textContent().then(t => t.startsWith('♟️')), 'Emoji-Muster im Banner');
  ok(await bobRow.locator('.fbadge').textContent() === '🎮', 'Lieblings-Abzeichen neben bobs Namen');
  ok(await page.locator('#roomlist .ri', { hasText: 'Klasse 8b' }).evaluate(e => !e.classList.contains('bnr')), 'Gruppen-Zeile ohne Banner');
  ok(await page.locator('#me').evaluate(e => e.classList.contains('bnr')), 'eigene Zeile oben mit eigenem Banner');
  const c1 = await contrastOf(page, '#roomlist .ri.bnr .t');
  ok(c1 >= 4.5, 'Name auf dem Banner gut lesbar (Kontrast ' + c1.toFixed(1) + ')');
  ok((await rpcs(page, 'profile_decor')).length === 1, 'eine Abfrage für alle Banner');
  await shot(page, 'ipad-quer-hell-chatliste-banner');
  // Chat-Kopf
  await openRoomByName(page, 'bob');
  ok(await page.locator('#ch-title .fbadge').textContent() === '🎮', 'Chat-Kopf: Lieblings-Abzeichen');
  // Gruppen-Mitglieder
  await openRoomByName(page, 'Klasse 8b');
  await page.click('#ch-title'); await page.waitForTimeout(400);
  ok(await page.locator('#modal .li.bnr', { hasText: 'bob' }).count() === 1, 'Mitgliederliste: bob mit Banner');
  await shot(page, 'ipad-quer-hell-mitglieder');
  await closeModal(page);
  // Einstellungen → Meine Belohnungen
  await page.click('#btn-set'); await page.waitForTimeout(300);
  const aw = page.locator('#modal .srow', { hasText: 'Meine Belohnungen' });
  ok(await aw.count() === 1, 'Einstellungen: „Meine Belohnungen“');
  await aw.locator('button').click(); await page.waitForSelector('.aw-prefs');
  ok(await page.locator('.aw-rowprev .ri.bnr').count() === 1, 'Vorschau der eigenen Zeile mit Banner');
  ok(await page.locator('.aw-rowprev .crown').count() === 1, 'Vorschau mit Krone');
  ok(await page.locator('.aw-feat').count() === 4, 'Lieblings-Abzeichen: Keins + 3');
  await page.locator('.aw-feat', { hasText: 'Schach' }).click(); await page.waitForTimeout(300);
  ok((await page.evaluate(() => window.__prefs?.featured)) === 'g_chess', 'Lieblings-Abzeichen gespeichert');
  ok(await page.locator('.aw-rowprev .fbadge').textContent() === '♟️', 'Vorschau zeigt Lieblings-Abzeichen');
  await shot(page, 'ipad-quer-hell-belohnungen');
  // Krone aus
  const crownRow = page.locator('.aw-prefs .srow', { hasText: 'Krone' });
  await crownRow.locator('.sw').click(); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__prefs?.crown)) === false, 'Krone ausgeschaltet gespeichert');
  ok(await page.locator('.aw-rowprev .crown').count() === 0, 'Vorschau ohne Krone');
  // Banner aus der Liste
  const blRow = page.locator('.aw-prefs .srow', { hasText: 'Banner in der Chatliste' });
  await blRow.locator('.sw').click(); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__prefs?.list_banner)) === false, 'Banner in der Liste aus');
  ok(await page.locator('.aw-rowprev .ri.bnr').count() === 0, 'Vorschau ohne Banner');
  // Abzeichen ausblenden (Schach): Lieblings-Abzeichen fällt weg
  await page.locator('.aw-brow', { hasText: 'Schach' }).locator('.sw').click(); await page.waitForTimeout(600);
  const pf = await page.evaluate(() => window.__prefs);
  ok(pf.hidden.includes('g_chess') && pf.featured === null, 'Abzeichen ausgeblendet, Lieblings-Abzeichen weg: ' + JSON.stringify(pf));
  ok(await page.locator('.aw-feat').count() === 3, 'ausgeblendetes Abzeichen nicht mehr wählbar');
  await page.click('.aw-prefs .aw-btns .gold'); await page.waitForTimeout(300);
  await closeModal(page); await page.waitForTimeout(600);
  ok(await page.locator('#me').evaluate(e => !e.classList.contains('bnr')), 'eigene Zeile oben ohne Banner');
  ok(await page.locator('#me .crown').count() === 0, 'eigene Krone ausgeblendet');
  // eigenes Profil: ausgeblendetes Abzeichen blass, Krone als ausgeblendet markiert
  await page.click('#btn-set'); await page.waitForTimeout(300);
  await page.locator('#modal .srow', { hasText: 'Meine Belohnungen' }).locator('button').click(); await page.waitForSelector('.aw-prefs');
  await page.locator('.aw-prefs .aw-btns .ghost').click(); await page.waitForTimeout(600);
  ok(await page.locator('.aw-b.aw-hid').count() === 1, 'Profil: ausgeblendetes Abzeichen blass');
  ok(await page.locator('.aw-crown.aw-hid').count() === 1, 'Profil: Krone als ausgeblendet markiert');
  await shot(page, 'ipad-quer-hell-profil-ausgeblendet');
  await ctx.close();
}

// 2) Handy hell und dunkel: Chatliste mit Banner, Belohnungen
for (const scheme of ['light', 'dark']) {
  const tag = scheme === 'light' ? 'hell' : 'dunkel';
  const { page, ctx } = await newPage(browser, { aliceBanner: true }, null, scheme, { device: devices['iPhone 13'], seenCheer: ID1 });
  const bobRow = page.locator('#roomlist .ri', { hasText: 'bob' });
  ok(await bobRow.evaluate(e => e.classList.contains('bnr')), `Handy ${tag}: bob mit Banner`);
  const c = await contrastOf(page, '#roomlist .ri.bnr .p');
  ok(c >= 4.5, `Handy ${tag}: Vorschau lesbar (Kontrast ${c.toFixed(1)})`);
  const col = await bobRow.locator('.t').evaluate(e => getComputedStyle(e).color);
  ok(col === 'rgb(255, 255, 255)', `Handy ${tag}: Name weiß auf dem Banner`);
  await shot(page, `handy-${tag}-chatliste-banner`);
  await page.click('#btn-set'); await page.waitForTimeout(300);
  await page.locator('#modal .srow', { hasText: 'Meine Belohnungen' }).locator('button').click(); await page.waitForSelector('.aw-prefs');
  await shot(page, `handy-${tag}-belohnungen`);
  await page.locator('.aw-prefs .srow', { hasText: 'Banner' }).first().locator('button').click(); await page.waitForTimeout(300);
  ok(await page.locator('.aw-prev').count() === 1, `Handy ${tag}: „Banner ändern“ öffnet den Editor`);
  await page.click('.aw-sw[title="Feuer"]'); await page.click('.aw-btns .gold'); await page.waitForTimeout(500);
  ok(await page.locator('.aw-prefs').count() === 1, `Handy ${tag}: nach dem Speichern zurück bei den Belohnungen`);
  ok((await rpcs(page, 'profile_decor')).length >= 2, `Handy ${tag}: Banner in der Liste wird neu geladen`);
  await ctx.close();
}

// 3) iPad hoch dunkel als bob: eigenes Profil mit Lieblings-Abzeichen und Knopf
{
  const { page, ctx } = await newPage(browser, { me: 2, aliceBanner: true }, { width: 820, height: 1180 }, 'dark', { seenCheer: '20000000-0000-0000-0000-000000000002' });
  ok(await page.locator('#roomlist .ri', { has: page.locator('.t:text-is("alice")') }).evaluate(e => e.classList.contains('bnr')), 'iPad hoch: alice mit Banner');
  await shot(page, 'ipad-hoch-dunkel-chatliste-banner');
  await page.locator('#roomlist .ri', { has: page.locator('.t:text-is("alice")') }).locator('.avatar').click(); await page.waitForTimeout(500);
  ok(await page.locator('.pf .pf-name .fbadge').count() === 0, 'alice ohne Lieblings-Abzeichen');
  await closeModal(page);
  await page.click('#btn-set'); await page.waitForTimeout(300);
  await page.locator('#modal .srow', { hasText: 'Meine Belohnungen' }).locator('button').click(); await page.waitForSelector('.aw-prefs');
  await page.locator('.aw-prefs .aw-btns .ghost').click(); await page.waitForTimeout(600);
  ok(await page.locator('.pf .pf-name .fbadge').textContent() === '🎮', 'eigenes Profil: Lieblings-Abzeichen am Namen');
  ok(await page.locator('.aw-edit', { hasText: 'Belohnungen einstellen' }).count() === 1, 'Profil: „Belohnungen einstellen“');
  await shot(page, 'ipad-hoch-dunkel-profil');
  await ctx.close();
}

// 4) Ohne migration-34: kein Banner in der Liste, Belohnungen-Seite nur mit Banner-Knopf, keine Fehler
{
  const { page, ctx } = await newPage(browser, { noMig34: true }, undefined, 'light', { seenCheer: ID1 });
  ok(await page.locator('.bnr').count() === 0, 'ohne Migration kein Banner in der Liste');
  await page.click('#btn-set'); await page.waitForTimeout(300);
  await page.locator('#modal .srow', { hasText: 'Meine Belohnungen' }).locator('button').click(); await page.waitForSelector('.aw-prefs');
  ok(await page.locator('.aw-prefs .sw').count() === 0 && await page.locator('.aw-prefs .srow', { hasText: 'Banner' }).count() === 1, 'ohne Migration: nur Banner änderbar');
  const n = (await rpcs(page, 'profile_decor')).length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(200);
  ok((await rpcs(page, 'profile_decor')).length === n, 'fehlende Funktion wird nicht ständig neu gefragt');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
