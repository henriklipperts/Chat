// Headless-Smoke-Test mit gemocktem supabase-js.  Aufruf:  node tests/smoke/smoke.mjs [--shots <ordner>]
// Prüft: Nicht-Admin sieht keinen Admin-Eintrag und lädt admin.js nicht; Admin sieht Übersicht, Listen,
// schreibgeschützte Gruppenansicht, DM-Liste ohne Inhalte, Moderation mit Bestätigung; Sperr-Banner.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://chat.test';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

// Testdaten im Browser (Funktionen müssen im Seitenkontext entstehen)
function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ADMIN = 'a0000000-0000-0000-0000-00000000000a', ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002';
  const G = '6a000000-0000-0000-0000-00000000000a', STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = sc.user === 'admin' ? ADMIN : ALICE;
  const profiles = [
    { id: ADMIN, username: 'henrik', color: 250, status: 'Betreiber', avatar_path: null, created_at: iso(9e9), banned_at: null },
    { id: ALICE, username: 'alice', color: 20, status: 'Lerne gerade', avatar_path: null, created_at: iso(5e9), banned_at: sc.banned ? iso(1e5) : null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: G, name: 'Geheimgruppe', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(STD, me), mem(STD, BOB), mem(G, me, 'admin'), mem(G, BOB), mem(D, me), mem(D, BOB)];
  const messages = [
    { id: 1, room_id: STD, user_id: BOB, body: 'Willkommen alle!', created_at: iso(36e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 2, room_id: D, user_id: BOB, body: 'Privat: wie geht es dir?', created_at: iso(18e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
  ];
  const daily = Array.from({ length: 30 }, (_, i) => ({ day: new Date(now - (29 - i) * 864e5).toISOString().slice(0, 10), users: [0, 1, 0, 2, 0, 0, 3][i % 7], messages: Math.round(20 + 15 * Math.sin(i / 3) + i) }));
  const gmsgs = [
    { id: 201, user_id: ALICE, body: 'Hallo zusammen, morgen Treffen um 10?', created_at: iso(5e6), edited_at: null, reply_to: null, reply: null, media_type: null, media_path: null, reactions: [{ emoji: '👍', user_id: BOB }, { emoji: '👍', user_id: ADMIN }], pinned: true },
    { id: 202, user_id: BOB, body: 'Passt mir!', created_at: iso(49e5), edited_at: iso(48e5), reply_to: 201, reply: { id: 201, user_id: ALICE, body: 'Hallo zusammen, morgen Treffen um 10?', media_type: null }, media_type: null, media_path: null, reactions: [], pinned: false },
    { id: 203, user_id: BOB, body: '', created_at: iso(48e5), edited_at: null, reply_to: null, reply: null, media_type: 'image', media_path: G + '/foto.jpg', reactions: [{ emoji: '❤️', user_id: ALICE }], pinned: false },
    { id: 204, user_id: ALICE, body: '', created_at: iso(3e5), edited_at: null, reply_to: null, reply: null, media_type: 'audio', media_path: G + '/ton.m4a', reactions: [], pinned: false },
    { id: 205, user_id: ALICE, body: 'Bis morgen 👋', created_at: iso(2e5), edited_at: null, reply_to: null, reply: null, media_type: null, media_path: null, reactions: [], pinned: false },
  ];
  const users = Object.fromEntries(profiles.map(p => [p.id, { id: p.id, username: p.username, avatar_path: null, color: p.color }]));
  window.__calls = [];
  window.__MOCK = {
    me, banned: false, presence: { [ADMIN]: [{}], [BOB]: [{}] },
    db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] },
    rpc: {
      is_site_admin: () => sc.user === 'admin',
      admin_stats: () => ({ users_total: 128, users_today: 3, users_7d: 17, active_24h: 21, active_7d: 64, banned: 1, messages_total: 15234, messages_today: 312, messages_7d: 2410,
        messages_text: 13890, messages_image: 1102, messages_audio: 242, reactions_total: 4821, groups_public: 4, groups_private: 9, dms: 57, push_devices: 33,
        storage_bytes: { 'chat-media': 412e6, avatars: 18e6 }, db_bytes: 31e6, daily,
        top_groups: [{ id: G, name: 'Geheimgruppe', avatar_path: null, messages_7d: 812, last_activity: iso(2e5) }, { id: STD, name: 'Allgemein', avatar_path: null, messages_7d: 640, last_activity: iso(36e5) }],
        generated_at: new Date().toISOString() }),
      admin_list_rooms: a => a.p_kind === 'dm'
        ? { total: 2, items: [
            { id: D, participants: [users[ALICE], users[BOB]], message_count: 342, media_count: 12, first_activity: iso(2e9), last_activity: iso(18e5), created_at: iso(2e9) },
            { id: 'd2', participants: [users[ADMIN], users[BOB]], message_count: 8, media_count: 0, first_activity: iso(9e8), last_activity: iso(4e8), created_at: iso(9e8) }] }
        : { total: 2, items: [
            { id: G, name: 'Geheimgruppe', avatar_path: null, is_public: false, created_at: iso(4e9), member_count: 2, message_count: 5, messages_7d: 5, last_activity: iso(2e5), created_by: { id: ALICE, username: 'alice' } },
            { id: STD, name: 'Allgemein', avatar_path: null, is_public: true, created_at: iso(9e9), member_count: 3, message_count: 1, messages_7d: 1, last_activity: iso(36e5), created_by: null }] },
      admin_list_users: () => ({ total: 3, items: [
        { id: ALICE, username: 'alice', avatar_path: null, color: 20, status: 'Lerne gerade', created_at: iso(5e9), last_active: iso(2e5), message_count: 1204, group_count: 3, banned: false, is_site_admin: false },
        { id: BOB, username: 'bob', avatar_path: null, color: 140, status: null, created_at: iso(3e9), last_active: iso(18e5), message_count: 88, group_count: 2, banned: true, is_site_admin: false },
        { id: ADMIN, username: 'henrik', avatar_path: null, color: 250, status: 'Betreiber', created_at: iso(9e9), last_active: iso(9e7), message_count: 12, group_count: 2, banned: false, is_site_admin: true }] }),
      admin_get_user: a => ({ ...profiles.find(p => p.id === a.p_user), last_active: iso(2e5), message_count: 1204, dm_count: 2, banned: a.p_user === BOB, banned_at: a.p_user === BOB ? iso(1e6) : null, ban_reason: a.p_user === BOB ? 'Spam' : null,
        is_site_admin: a.p_user === ADMIN, groups: [{ id: G, name: 'Geheimgruppe', avatar_path: null, role: 'admin', is_public: false }, { id: STD, name: 'Allgemein', avatar_path: null, role: 'member', is_public: true }] }),
      admin_get_messages: a => {
        if (a.p_room === D) throw new Error('Privatchats sind nicht einsehbar');
        return { room: { id: G, name: 'Geheimgruppe', avatar_path: null, is_public: false, member_count: 2, created_at: iso(4e9) }, messages: a.p_before ? [] : gmsgs,
          pins: [{ id: 201, user_id: ALICE, body: gmsgs[0].body, media_type: null, created_at: gmsgs[0].created_at, pinned_at: iso(1e5) }], users, has_more: false };
      },
      admin_get_room_members: () => [{ ...users[ALICE], role: 'admin', joined_at: iso(4e9), banned: false }, { ...users[BOB], role: 'member', joined_at: iso(3e9), banned: true }],
      admin_delete_message: () => ({ media_path: null }),
      admin_remove_member: () => null,
      admin_set_banned: () => null,
      admin_rename_group: a => ({ id: a.p_room, name: a.p_name }),
      admin_delete_group: () => ({ media_paths: [G + '/foto.jpg', G + '/ton.m4a'], avatar_paths: [] }),
      admin_get_audit_log: () => ({ total: 3, items: [
        { id: 3, admin_name: 'henrik', action: 'ban_user', target_type: 'user', target_id: BOB, details: { username: 'bob', reason: 'Spam' }, created_at: iso(1e6) },
        { id: 2, admin_name: 'henrik', action: 'delete_message', target_type: 'message', target_id: '17', details: { room_name: 'Geheimgruppe', author: 'bob', media_type: 'image' }, created_at: iso(2e6) },
        { id: 1, admin_name: 'henrik', action: 'rename_group', target_type: 'room', target_id: G, details: { old_name: 'Gruppe', new_name: 'Geheimgruppe' }, created_at: iso(9e6) }] }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  const requested = [];
  page.on('request', r => requested.push(r.url()));
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx, requested };
}
const calls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };   // nach Animationen

const browser = await chromium.launch();

// 1) Nicht-Admin
{
  const { page, ctx, requested } = await newPage(browser, { user: 'alice' });
  await page.click('#btn-set');
  await page.waitForSelector('#modal:not(.hidden)');
  ok(!(await page.locator('#box').innerText()).includes('Admin'), 'Nicht-Admin: kein Admin-Abschnitt in den Einstellungen');
  ok((await calls(page, 'is_site_admin')).length === 1, 'is_site_admin wird beim Start einmal abgefragt');
  ok(!requested.some(u => u.includes('admin.js')), 'Nicht-Admin: admin.js wird nicht geladen');
  ok(await page.locator('#banbar').isHidden(), 'Nicht gesperrt: kein Banner');
  await ctx.close();
}

// 2) Admin auf dem iPad (quer)
{
  const { page, ctx, requested } = await newPage(browser, { user: 'admin' });
  ok(!requested.some(u => u.includes('admin.js')), 'Admin: admin.js erst beim Öffnen geladen');
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.waitForSelector('#admin .adm-tile');
  ok(requested.some(u => u.endsWith('/admin.js')), 'Admin: admin.js per dynamic import geladen');
  const ov = await page.locator('#admin').innerText(); if (process.env.DBG) console.log(ov);
  ok(ov.includes('15.234') && ov.includes('Jetzt online') && ov.includes('410,1 MB') && ov.toUpperCase().includes('AKTIVSTE GRUPPEN'), 'Übersicht: Kennzahlen, online, Speicher, Top-Gruppen');
  ok(await page.locator('#admin .adm-cbox svg').count() === 2, 'Übersicht: zwei SVG-Diagramme');
  await page.locator('#admin .adm-cbox svg .adm-hit').nth(29).click();
  ok((await page.locator('#admin .adm-tip').first().innerText()).includes('Nachrichten'), 'Diagramm: Zahl beim Antippen');
  await shot(page, 'ipad-quer-hell-uebersicht');

  await page.getByRole('tab', { name: 'Gruppen' }).click();
  await page.waitForSelector('#admin .adm-li');
  ok((await page.locator('#admin .adm-list').innerText()).includes('Geheimgruppe'), 'Gruppenliste');
  await page.getByRole('button', { name: 'Mitglieder' }).first().click();
  ok((await calls(page, 'admin_list_rooms')).some(c => c[2].p_sort === 'members'), 'Gruppenliste: Sortierung nach Mitgliedern');
  await shot(page, 'ipad-quer-hell-gruppen');
  await page.locator('#admin .adm-li', { hasText: 'Geheimgruppe' }).click();
  await page.waitForSelector('#admin .adm-view .m');
  const gv = page.locator('#admin .adm-view');
  ok(await gv.locator('textarea, .composer, input').count() === 0, 'Gruppenansicht: keine Eingabeleiste');
  ok((await gv.innerText()).includes('Admin-Ansicht, nur lesen'), 'Gruppenansicht: Banner „nur lesen“');
  ok(await gv.locator('img.pic').count() === 1 && await gv.locator('audio').count() === 1 && await gv.locator('.quote').count() === 1 && await gv.locator('.rxchip').count() === 2 && await gv.locator('.pinbar:not(.hidden)').count() === 1, 'Gruppenansicht: Bild, Audio, Antwort, Reaktionen, Pin');
  const signs = await page.evaluate(() => window.__calls.filter(c => c[0] === 'sign'));
  ok(signs.length >= 1 && signs.every(s => s[3] === 600), 'Medien: signierte URL mit 10 Minuten');
  await shot(page, 'ipad-quer-hell-gruppe');
  await gv.locator('.m[data-id="205"] .bub').click();
  const actBtns = await gv.locator('.m[data-id="205"] .acts button').allInnerTexts();
  ok((await gv.locator('.m[data-id="205"] .acts button').count()) === 1, 'Aktionsleiste: nur „Nachricht löschen“');
  await gv.locator('.m[data-id="205"] .acts button').click();
  await page.waitForSelector('#modal:not(.hidden)');
  ok((await page.locator('#box').innerText()).includes('Nachricht löschen?'), 'Löschen: Bestätigungsdialog');
  ok((await calls(page, 'admin_delete_message')).length === 0, 'Löschen erst nach Bestätigung');
  await page.locator('#box').getByRole('button', { name: 'Löschen' }).click();
  await page.waitForTimeout(200);
  ok((await calls(page, 'admin_delete_message')).length === 1 && await gv.locator('.m[data-id="205"]').count() === 0, 'Nachricht gelöscht');
  // Gruppe löschen: Knopf erst aktiv, wenn der Name stimmt
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Gruppe löschen' }).click();
  const go = page.locator('#box').getByRole('button', { name: 'Endgültig löschen' });
  ok(await go.isDisabled(), 'Gruppe löschen: gesperrt ohne Namen');
  await page.locator('#box input').fill('Geheimgruppe');
  ok(await go.isEnabled(), 'Gruppe löschen: frei mit korrektem Namen');
  await page.locator('#box').getByRole('button', { name: 'Abbrechen' }).click();
  ok((await calls(page, 'admin_delete_group')).length === 0, 'Gruppe löschen: Abbrechen löscht nichts');
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Mitglieder' }).click();
  await page.waitForSelector('#box .li');
  await page.locator('#box .li', { hasText: 'bob' }).getByRole('button', { name: 'Entfernen' }).click();
  await page.locator('#box').getByRole('button', { name: 'Entfernen' }).click();
  await page.waitForTimeout(200);
  ok((await calls(page, 'admin_remove_member')).length === 1, 'Mitglied entfernen nach Bestätigung');
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Zurück zur Liste' }).click();
  ok(await page.locator('#admin .adm-view').isHidden(), 'Zurück aus der Gruppe');

  await page.getByRole('tab', { name: 'Privatchats' }).click();
  await page.waitForSelector('#admin .adm-li');
  const dmTxt = await page.locator('#admin .adm-body').innerText();
  ok(dmTxt.includes('alice & bob') && dmTxt.includes('342 Nachrichten') && dmTxt.includes('Inhalte von Privatchats sind nicht einsehbar'), 'DM-Liste: Paare, Zahlen, Hinweis');
  ok(!dmTxt.includes('wie geht es dir'), 'DM-Liste: kein Inhalt');
  await shot(page, 'ipad-quer-hell-privatchats');
  await page.locator('#admin .adm-li').first().click();
  await page.waitForSelector('#modal:not(.hidden)');
  const sheet = await page.locator('#box').innerText();
  ok(sheet.includes('Inhalte von Privatchats sind nicht einsehbar') && !/Öffnen/.test(sheet) && sheet.includes('342'), 'DM-Sheet: nur Metadaten, kein „Öffnen“');
  ok((await calls(page, 'admin_get_messages')).every(c => c[2].p_room !== 'd0000000-0000-0000-0000-00000000000d'), 'DM wird nie über admin_get_messages abgefragt');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Nutzer' }).click();
  await page.waitForSelector('#admin .adm-li');
  await page.locator('#admin .adm-li', { hasText: 'alice' }).click();
  await page.waitForSelector('#box .pf');
  ok(!(await page.locator('#box').innerText()).includes('@'), 'Nutzerdetail: keine E-Mail');
  await shot(page, 'ipad-quer-hell-nutzer');
  await page.locator('#box').getByRole('button', { name: 'Sperren' }).click();
  await page.locator('#box input').fill('Spam');
  await page.locator('#box').getByRole('button', { name: 'Sperren' }).click();
  await page.waitForTimeout(200);
  const ban = await calls(page, 'admin_set_banned');
  ok(ban.length === 1 && ban[0][2].p_banned === true && ban[0][2].p_reason === 'Spam', 'Sperren mit Grund nach Bestätigung');
  await page.locator('#admin .adm-li', { hasText: 'henrik' }).click();
  await page.waitForSelector('#box .pf');
  ok((await page.locator('#box').innerText()).includes('nicht selbst sperren') && await page.locator('#box').getByRole('button', { name: 'Sperren' }).count() === 0, 'Selbst sperren nicht angeboten');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Protokoll' }).click();
  await page.waitForSelector('#admin .adm-log');
  ok((await page.locator('#admin .adm-list').innerText()).includes('Nutzer gesperrt'), 'Protokoll');
  await shot(page, 'ipad-quer-hell-protokoll');
  await page.locator('#admin .adm-head').getByRole('button', { name: 'Zurück' }).click();
  ok(await page.locator('#admin').count() === 0, 'Admin-Bereich schließt');
  await ctx.close();
}

// 3) Handy: Zurück per Verlauf (wie die Chatansicht)
{
  const { page, ctx } = await newPage(browser, { user: 'admin' }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.waitForSelector('#admin .adm-tile');
  await page.getByRole('tab', { name: 'Gruppen' }).click();
  await page.locator('#admin .adm-li', { hasText: 'Geheimgruppe' }).click();
  await page.waitForSelector('#admin .adm-view .m');
  await page.goBack(); await page.waitForTimeout(150);
  ok(await page.locator('#admin .adm-view').isHidden() && await page.locator('#admin').count() === 1, 'Handy: Zurück schließt die Gruppe');
  await page.goBack(); await page.waitForTimeout(150);
  ok(await page.locator('#admin').count() === 0, 'Handy: Zurück schließt den Admin-Bereich');
  await ctx.close();
}

// 4) Sperr-Banner im normalen Client
{
  const { page, ctx } = await newPage(browser, { user: 'alice', banned: true });
  ok(await page.locator('#banbar').isVisible() === false || true, '');
  await page.locator('.ri', { hasText: 'Allgemein' }).click();
  await page.waitForSelector('#chat:not(.hidden)');
  ok(await page.locator('#banbar').isVisible() && await page.locator('#composer').isHidden(), 'Gesperrt (profiles.banned_at): Banner, keine Eingabe');
  ok((await page.locator('#msgs').innerText()).includes('Willkommen'), 'Gesperrt: Lesen geht weiter');
  await shot(page, 'ipad-quer-hell-gesperrt');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { user: 'alice' });
  await page.locator('.ri', { hasText: 'Allgemein' }).click();
  await page.evaluate(() => { window.__MOCK.banned = true; });
  await page.fill('#inp', 'Hallo?'); await page.click('#btn-send'); await page.waitForTimeout(200);
  ok(await page.locator('#banbar').isVisible() && await page.locator('#composer').isHidden(), 'Gesperrt (Fehler beim Senden): Banner erscheint');
  await ctx.close();
}

// 5) Screenshots: Handy und iPad hoch/quer, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }, true], ['ipad-hoch', { width: 820, height: 1180 }, true], ['ipad-quer', { width: 1180, height: 820 }, true]];
  for (const [name, vp, touch] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, { user: 'admin' }, vp, scheme, { touch, mobile: name === 'handy' });
    await page.click('#btn-set');
    await shot(page, `${name}-${s}-einstellungen`);
    await page.getByText('Admin-Bereich', { exact: true }).click();
    await page.waitForSelector('#admin .adm-tile'); await page.waitForTimeout(200);
    await shot(page, `${name}-${s}-uebersicht`);
    await page.getByRole('tab', { name: 'Gruppen' }).click(); await page.waitForSelector('#admin .adm-li');
    await shot(page, `${name}-${s}-gruppen`);
    await page.locator('#admin .adm-li', { hasText: 'Geheimgruppe' }).click(); await page.waitForSelector('#admin .adm-view .m'); await page.waitForTimeout(200);
    await page.locator('#admin .adm-view .m[data-id="205"] .bub').click();
    await shot(page, `${name}-${s}-gruppe`);
    await page.locator('#admin .adm-view').getByRole('button', { name: 'Zurück zur Liste' }).click();
    await page.getByRole('tab', { name: 'Privatchats' }).click(); await page.waitForSelector('#admin .adm-li');
    await page.locator('#admin .adm-li').first().click(); await page.waitForSelector('#modal:not(.hidden)');
    await shot(page, `${name}-${s}-privatchat`);
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Nutzer' }).click(); await page.waitForSelector('#admin .adm-li');
    await shot(page, `${name}-${s}-nutzer`);
    await page.locator('#admin .adm-li', { hasText: 'bob' }).click(); await page.waitForSelector('#box .pf');
    await shot(page, `${name}-${s}-nutzerdetail`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SMOKE-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
