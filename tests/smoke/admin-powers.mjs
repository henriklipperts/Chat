// Headless-Test für die zusätzlichen Admin-Rechte (migration-22.sql).  Aufruf:  node tests/smoke/admin-powers.mjs [--shots <ordner>]
// Prüft: Name/Status ändern, Profilbild löschen (auch die Datei), zu Gruppe hinzufügen, überall abmelden,
// alle Gruppennachrichten löschen (nur mit eingetipptem Namen), Gruppen-Admin ernennen, Gruppenbild entfernen,
// Protokoll-Texte, Hinweis bei fehlender Migration und die Zwangsabmeldung im normalen Client.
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

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ADMIN = 'a0000000-0000-0000-0000-00000000000a', ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002';
  const G = '6a000000-0000-0000-0000-00000000000a', G2 = '6b000000-0000-0000-0000-00000000000b', STD = '00000000-0000-0000-0000-000000000001';
  const me = sc.user === 'admin' ? ADMIN : ALICE;
  const profiles = [
    { id: ADMIN, username: 'henrik', color: 250, status: 'Betreiber', avatar_path: null, created_at: iso(9e9), banned_at: null },
    { id: ALICE, username: 'alice', color: 20, status: 'Ich bin die Beste 💅', avatar_path: ALICE + '/1.jpg', created_at: iso(5e9), banned_at: null, logout_at: sc.logoutAt || null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: 'groups/' + G + '/g.jpg' },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const P = id => profiles.find(p => p.id === id);
  const st = { members: [{ id: ALICE, role: 'admin' }, { id: BOB, role: 'member' }], groupAvatar: 'groups/' + G + '/g.jpg', inG2: false, log: [] };
  const L = (action, details) => st.log.unshift({ id: st.log.length + 10, admin_name: 'henrik', action, target_type: 'user', target_id: '', details, created_at: new Date().toISOString() });
  window.__calls = [];
  window.__MOCK = {
    me, banned: false, presence: {}, accessToken: sc.token,
    db: { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(G, me), mem(G, BOB)], messages: [
      { id: 1, room_id: STD, user_id: BOB, body: 'Willkommen alle!', created_at: iso(36e5), media_path: null, media_type: null, reply_to: null, edited_at: null }], reactions: [], room_pins: [] },
    rpc: {
      is_site_admin: () => sc.user === 'admin',
      admin_stats: () => ({ users_total: 3, users_today: 0, users_7d: 1, active_24h: 2, active_7d: 3, banned: 0, messages_total: 12, messages_today: 2, messages_7d: 12,
        messages_text: 10, messages_image: 2, messages_audio: 0, reactions_total: 1, groups_public: 1, groups_private: 2, dms: 1, push_devices: 1,
        storage_bytes: {}, db_bytes: 1e6, daily: [], top_groups: [], generated_at: new Date().toISOString() }),
      admin_list_users: () => ({ total: 3, items: profiles.map(p => ({ ...p, last_active: iso(2e5), message_count: 40, group_count: 2, banned: false, is_site_admin: p.id === ADMIN })) }),
      admin_get_user: a => ({ ...P(a.p_user), last_active: iso(2e5), message_count: 40, group_message_count: a.p_user === ALICE ? 37 : 3, dm_count: 2, banned: false, banned_at: null,
        is_site_admin: a.p_user === ADMIN, logout_at: P(a.p_user).logout_at || null,
        groups: [{ id: G, name: 'Klasse 8b', avatar_path: st.groupAvatar, role: 'member', is_public: false }, { id: STD, name: 'Allgemein', avatar_path: null, role: 'member', is_public: true }]
          .concat(st.inG2 ? [{ id: G2, name: 'Theater-AG', avatar_path: null, role: 'member', is_public: false }] : []) }),
      admin_list_rooms: () => ({ total: 3, items: [
        { id: G, name: 'Klasse 8b', avatar_path: st.groupAvatar, is_public: false, created_at: iso(4e9), member_count: 2, message_count: 5, messages_7d: 5, last_activity: iso(2e5) },
        { id: G2, name: 'Theater-AG', avatar_path: null, is_public: false, created_at: iso(3e9), member_count: 6, message_count: 50, messages_7d: 9, last_activity: iso(3e5) },
        { id: STD, name: 'Allgemein', avatar_path: null, is_public: true, created_at: iso(9e9), member_count: 3, message_count: 1, messages_7d: 1, last_activity: iso(36e5) }] }),
      admin_set_username: a => {
        const n = a.p_name.trim();
        if (!/^[A-Za-z0-9_.-]{3,20}$/.test(n)) throw new Error('Name darf nur Buchstaben, Zahlen, _ . - enthalten (keine Leerzeichen oder Umlaute)');
        if (profiles.some(p => p.id !== a.p_user && p.username.toLowerCase() === n.toLowerCase())) throw new Error('Name ist schon vergeben');
        L('rename_user', { old_name: P(a.p_user).username, new_name: n }); P(a.p_user).username = n; return { id: a.p_user, username: n };
      },
      admin_set_status: a => { L(a.p_status ? 'set_status' : 'clear_status', { username: P(a.p_user).username, old_status: P(a.p_user).status, new_status: a.p_status }); P(a.p_user).status = a.p_status; return { id: a.p_user, status: a.p_status }; },
      admin_clear_avatar: a => { const p = P(a.p_user).avatar_path; P(a.p_user).avatar_path = null; L('clear_avatar', { username: P(a.p_user).username }); return { paths: [p, a.p_user + '/alt.jpg'] }; },
      admin_clear_group_avatar: () => { const p = st.groupAvatar; st.groupAvatar = null; L('clear_group_avatar', { room_name: 'Klasse 8b' }); return { paths: [p] }; },
      admin_add_member: a => { st.inG2 = true; L('add_member', { username: P(a.p_user).username, room_name: 'Theater-AG' }); return null; },
      admin_set_member_role: a => { st.members.find(m => m.id === a.p_user).role = a.p_role; L(a.p_role === 'admin' ? 'make_group_admin' : 'remove_group_admin', { username: P(a.p_user).username, room_name: 'Klasse 8b' }); return null; },
      admin_delete_user_messages: a => { L('delete_user_messages', { username: P(a.p_user).username, messages: 37, files: 2 }); return { deleted: 37, media_paths: [G + '/a.jpg', G + '/b.jpg'] }; },
      admin_sign_out_user: a => { P(a.p_user).logout_at = new Date().toISOString(); L('sign_out_user', { username: P(a.p_user).username }); return { sessions_deleted: true, push_devices: 1 }; },
      admin_get_messages: () => ({ room: { id: G, name: 'Klasse 8b', avatar_path: st.groupAvatar, is_public: false, member_count: 2, created_at: iso(4e9) },
        messages: [{ id: 301, user_id: ALICE, body: 'Morgen Sport fällt aus!', created_at: iso(5e6), edited_at: null, reply_to: null, reply: null, media_type: null, media_path: null, reactions: [], pinned: false }],
        pins: [], users: Object.fromEntries(profiles.map(p => [p.id, { id: p.id, username: p.username, avatar_path: p.avatar_path, color: p.color }])), has_more: false }),
      admin_get_room_members: () => st.members.map(m => ({ id: m.id, username: P(m.id).username, avatar_path: P(m.id).avatar_path, color: P(m.id).color, role: m.role, joined_at: iso(4e9), banned: false })),
      admin_get_audit_log: () => ({ total: st.log.length, items: st.log }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dpr || 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  const signOuts = [];   // signOut lädt die Seite neu (und leert __calls), deshalb nach außen melden
  await ctx.exposeBinding('__so', (_, o) => { signOuts.push(o); });
  await page.addInitScript(setup, sc);
  await page.addInitScript(() => { const c = window.__calls, p = c.push.bind(c); c.push = (...a) => { a.forEach(x => { if (x[0] === 'signOut') window.__so(x[1] ?? null); }); return p(...a); }; });
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx, signOuts };
}
const calls = (page, name, kind = 'rpc') => page.evaluate(([n, k]) => window.__calls.filter(c => c[0] === k && (n == null || c[1] === n)), [name, kind]);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const box = page => page.locator('#box');
async function openAdminUser(page, name) {
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.waitForSelector('#admin .adm-tile');
  await page.getByRole('tab', { name: 'Nutzer' }).click();
  await page.waitForSelector('#admin .adm-li');
  await page.locator('#admin .adm-li', { hasText: name }).click();
  await page.waitForSelector('#box .pf');
}
const act = (page, text) => box(page).locator('.adm-act', { hasText: text });
const waitSheet = async (page, text) => { await page.waitForFunction(t => document.querySelector('#box')?.textContent.includes(t), text); await page.waitForTimeout(100); };
const jwt = iat => 'x.' + Buffer.from(JSON.stringify({ iat })).toString('base64url') + '.y';

const browser = await chromium.launch();

// 1) Admin auf dem iPad: alle neuen Aktionen
{
  const { page, ctx } = await newPage(browser, { user: 'admin' });
  await openAdminUser(page, 'alice');
  const t = await box(page).textContent();
  ok(t.includes('Profil bearbeiten') && t.includes('Name ändern') && t.includes('Profilbild löschen') && t.includes('Status löschen') && t.includes('Auf allen Geräten abmelden') && t.includes('37 Nachrichten in Gruppen'), 'Nutzerdetail: neue Aktionen');

  // Name ändern
  await act(page, 'Name ändern').click();
  ok(await box(page).locator('input').inputValue() === 'alice', 'Name ändern: Feld mit altem Namen');
  await box(page).locator('input').fill('bob');
  await box(page).getByRole('button', { name: 'Speichern' }).click(); await page.waitForTimeout(200);
  ok((await page.locator('#toast').innerText()).includes('schon vergeben') && await box(page).locator('input').count() === 1, 'Name vergeben: Fehler, Dialog bleibt offen');
  await box(page).locator('input').fill('Alicia');
  await box(page).getByRole('button', { name: 'Speichern' }).click();
  await waitSheet(page, 'Profil bearbeiten');
  const ren = await calls(page, 'admin_set_username');
  ok(ren.at(-1)[2].p_name === 'Alicia' && (await box(page).locator('.pf-name').innerText()) === 'Alicia', 'Name geändert, Detail neu geladen');

  // Status löschen
  await act(page, 'Status löschen').click();
  ok((await calls(page, 'admin_set_status')).length === 0, 'Status löschen erst nach Bestätigung');
  await box(page).getByRole('button', { name: 'Löschen' }).click();
  await waitSheet(page, 'Status setzen');
  ok((await calls(page, 'admin_set_status'))[0][2].p_status === null, 'Status gelöscht');

  // Profilbild löschen: Funktion und Datei
  await act(page, 'Profilbild löschen').click();
  await shot(page, 'ipad-quer-hell-profilbild-loeschen');
  await box(page).getByRole('button', { name: 'Löschen' }).click();
  await waitSheet(page, 'Profil bearbeiten');
  const rm = await calls(page, 'avatars', 'remove');
  ok((await calls(page, 'admin_clear_avatar')).length === 1 && rm.length === 1 && rm[0][2].length === 2, 'Profilbild gelöscht, Dateien aus dem Speicher entfernt');
  ok(await act(page, 'Profilbild löschen').count() === 0, 'Ohne Bild: keine Löschen-Zeile mehr');

  // Zu Gruppe hinzufügen
  await act(page, 'Zu einer Gruppe hinzufügen').click();
  await waitSheet(page, 'hinzufügen zu');
  const gl = await box(page).innerText();
  ok(gl.includes('Theater-AG') && !gl.includes('Klasse 8b'), 'Gruppenauswahl: nur Gruppen ohne die Person');
  await box(page).locator('.li', { hasText: 'Theater-AG' }).click();
  await box(page).getByRole('button', { name: 'Hinzufügen' }).click();
  await waitSheet(page, 'Theater-AG');
  ok((await calls(page, 'admin_add_member')).length === 1 && (await box(page).textContent()).includes('Gruppen (3)'), 'Zur Gruppe hinzugefügt');

  // Überall abmelden
  await act(page, 'Auf allen Geräten abmelden').click();
  await box(page).getByRole('button', { name: 'Abmelden' }).click();
  await waitSheet(page, 'Zuletzt abgemeldet');
  ok((await calls(page, 'admin_sign_out_user')).length === 1, 'Auf allen Geräten abgemeldet');

  // Alle Gruppennachrichten löschen: nur mit eingetipptem Namen
  await act(page, 'Alle Gruppennachrichten löschen').click();
  const go = box(page).getByRole('button', { name: 'Endgültig löschen' });
  ok(await go.isDisabled(), 'Massenlöschung gesperrt ohne Namen');
  await box(page).locator('input').fill('Alicia');
  await shot(page, 'ipad-quer-hell-alle-nachrichten');
  ok(await go.isEnabled(), 'Massenlöschung frei mit Namen');
  await go.click();
  await waitSheet(page, 'Profil bearbeiten');
  ok((await calls(page, 'admin_delete_user_messages')).length === 1 && (await calls(page, 'chat-media', 'remove'))[0][2].length === 2, 'Gruppennachrichten und ihre Dateien gelöscht');
  await page.keyboard.press('Escape');

  // Eigenes Profil: nicht abmelden, nicht alles löschen
  await page.locator('#admin .adm-li', { hasText: 'henrik' }).click();
  await waitSheet(page, 'Profil bearbeiten');
  ok(await act(page, 'abmelden').count() === 0 && await act(page, 'Alle Gruppennachrichten').count() === 0 && await act(page, 'Name ändern').count() === 1, 'Eigenes Profil: Name ja, Abmelden/Massenlöschung nein');
  await page.keyboard.press('Escape');

  // Fehlende Migration: klarer Hinweis
  await page.evaluate(() => { window.__MOCK.rpc.admin_set_status = () => { throw new Error('Could not find the function public.admin_set_status(p_status, p_user) in the schema cache'); }; });
  await page.locator('#admin .adm-li', { hasText: 'bob' }).click();
  await waitSheet(page, 'Status setzen');
  await act(page, 'Status setzen').click();
  await box(page).locator('input').fill('Hallo');
  await box(page).getByRole('button', { name: 'Speichern' }).click(); await page.waitForTimeout(200);
  ok((await page.locator('#toast').innerText()).includes('migration-22.sql'), 'Ohne migration-22: Hinweis auf die Migration');
  await page.keyboard.press('Escape');

  // Gruppe: Admin ernennen, Gruppenbild entfernen
  await page.getByRole('tab', { name: 'Gruppen' }).click();
  await page.locator('#admin .adm-li', { hasText: 'Klasse 8b' }).click();
  await page.waitForSelector('#admin .adm-view .m');
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Mitglieder' }).click();
  await page.waitForSelector('#box .li');
  ok(await box(page).getByRole('button', { name: 'Admin entziehen' }).count() === 0, 'Einziger Gruppen-Admin: kein „Admin entziehen“');
  await box(page).locator('.li', { hasText: 'bob' }).getByRole('button', { name: 'Zum Admin' }).click();
  await box(page).getByRole('button', { name: 'Zum Admin machen' }).click();
  await waitSheet(page, 'Admin entziehen');
  ok((await calls(page, 'admin_set_member_role'))[0][2].p_role === 'admin' && await box(page).getByRole('button', { name: 'Admin entziehen' }).count() === 2, 'Bob ist Gruppen-Admin, beide können zurückgestuft werden');
  await shot(page, 'ipad-quer-hell-mitglieder');
  await page.keyboard.press('Escape');
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Gruppe bearbeiten' }).click();
  await waitSheet(page, 'Gruppenbild entfernen');
  await shot(page, 'ipad-quer-hell-gruppe-bearbeiten');
  await act(page, 'Gruppenbild entfernen').click();
  await box(page).getByRole('button', { name: 'Entfernen' }).click(); await page.waitForTimeout(200);
  ok((await calls(page, 'admin_clear_group_avatar')).length === 1 && (await calls(page, 'avatars', 'remove')).length === 2, 'Gruppenbild entfernt, Datei gelöscht');
  await page.locator('#admin .adm-view').getByRole('button', { name: 'Zurück zur Liste' }).click();

  // Protokoll
  await page.getByRole('tab', { name: 'Protokoll' }).click();
  await page.waitForSelector('#admin .adm-log');
  const lg = await page.locator('#admin .adm-list').innerText();
  ok(['Name geändert', '„alice“ → „Alicia“', 'Status gelöscht', 'Profilbild gelöscht', 'Zu Gruppe hinzugefügt', 'Überall abgemeldet', 'Alle Gruppennachrichten gelöscht', '37 Nachrichten', 'Zum Gruppen-Admin gemacht', 'Gruppenbild entfernt'].every(x => lg.includes(x)), 'Protokoll: alle neuen Aktionen lesbar');
  await shot(page, 'ipad-quer-hell-protokoll');
  await ctx.close();
}

// 2) Zwangsabmeldung im normalen Client
{
  const t0 = Math.floor(Date.now() / 1000) - 600;
  const { page, ctx, signOuts } = await newPage(browser, { user: 'alice', token: jwt(t0) });
  // logout_at vor der Anmeldung: nichts passiert
  await page.evaluate(t => window.__emit('profiles', 'UPDATE', { id: '10000000-0000-0000-0000-000000000001', username: 'alice', logout_at: new Date((t - 60) * 1000).toISOString() }), t0);
  await page.waitForTimeout(300);
  ok(signOuts.length === 0, 'Alte Abmeldung (vor dem Login): bleibt angemeldet');
  await page.evaluate(() => window.__emit('profiles', 'UPDATE', { id: '10000000-0000-0000-0000-000000000001', username: 'alice', logout_at: new Date().toISOString() }));
  await page.waitForTimeout(300);
  ok((await page.locator('#toast').innerText()).includes('vom Admin abgemeldet'), 'Abgemeldet: Hinweis');
  await page.waitForTimeout(1600);
  ok(signOuts.length === 1 && signOuts[0]?.scope === 'local', 'Abgemeldet: signOut auf diesem Gerät');
  await ctx.close();
}
{
  // App wird nach der Abmeldung geöffnet (Zugangs-Token noch gültig): meldet sich gleich ab
  const t0 = Math.floor(Date.now() / 1000) - 600;
  const { page, ctx, signOuts } = await newPage(browser, { user: 'alice', token: jwt(t0), logoutAt: new Date().toISOString() });
  await page.waitForTimeout(1900);
  ok(signOuts.length === 1, 'Beim Start nach Zwangsabmeldung: abgemeldet');
  await ctx.close();
}
{
  const t0 = Math.floor(Date.now() / 1000) - 60;
  const { page, ctx, signOuts } = await newPage(browser, { user: 'alice', token: jwt(t0), logoutAt: new Date(Date.now() - 3600e3).toISOString() });
  await page.waitForTimeout(1900);
  ok(signOuts.length === 0, 'Neu angemeldet nach der Abmeldung: bleibt angemeldet');
  await ctx.close();
}

// 3) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [name, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, { user: 'admin' }, vp, scheme, { touch: true, mobile: name === 'handy', dpr: 2 });
    await openAdminUser(page, 'alice');
    await box(page).locator('h4', { hasText: 'Profil bearbeiten' }).evaluate(e => e.scrollIntoView({ block: 'start' }));
    await shot(page, `${name}-${s}-nutzerdetail`);
    await act(page, 'Name ändern').click();
    await box(page).locator('input').fill('Alicia');
    await shot(page, `${name}-${s}-name-aendern`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE ADMIN-RECHTE-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
