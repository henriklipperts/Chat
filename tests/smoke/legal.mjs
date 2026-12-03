// Smoke-Test Rechtliches (legal.js, migration-18.sql).  Aufruf:  node tests/smoke/legal.mjs [--shots <ordner>]
// Prüft: Links und Texte ohne Anmeldung (#impressum), Pflichtangaben bei der Registrierung, Zustimmungs-Dialog für
// bestehende Konten, Melden (Nachricht, Person, Sound), Daten herunterladen, Konto löschen, Admin-Reiter „Meldungen“,
// keine Verstöße gegen die Content-Security-Policy.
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
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = sc.user === 'none' ? null : sc.user === 'admin' ? ADMIN : ALICE;
  const profiles = [
    { id: ADMIN, username: 'henrik', color: 250, status: 'Betreiber', avatar_path: null, created_at: iso(9e9), banned_at: null },
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = me ? [mem(STD, me), mem(STD, BOB), mem(D, me), mem(D, BOB)] : [];
  const messages = [
    { id: 11, room_id: STD, user_id: BOB, body: 'Willkommen alle!', created_at: iso(36e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 12, room_id: D, user_id: BOB, body: 'Du bist so dumm, echt.', created_at: iso(18e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 13, room_id: D, user_id: me, body: 'Hör auf damit', created_at: iso(17e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
  ];
  window.__calls = [];
  window.__files = [];
  window.__MOCK = {
    me, presence: {},
    db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [], sounds: [], sound_favorites: [] },
    rpc: {
      is_site_admin: () => sc.user === 'admin',
      username_free: () => true,
      legal_status: () => sc.consent === 'none' ? null : sc.consent === 'old' ? { version: '2020-01-01', age_group: '16+', parent_consent: false, accepted_at: iso(9e8) } : { version: '2026-12-03', age_group: '16+', parent_consent: false, accepted_at: iso(9e8) },
      accept_terms: () => new Date().toISOString(),
      report_content: () => 'ok',
      export_my_data: () => ({ konto: { id: me }, nachrichten: [{ text: 'Hör auf damit' }] }),
      my_storage_files: () => [{ bucket: 'chat-media', name: D + '/a.jpg' }, { bucket: 'avatars', name: me + '/av.jpg' }],
      delete_my_account: () => null,
      my_unread_counts: () => [],
      admin_stats: () => ({ users_total: 3, users_today: 0, users_7d: 1, active_24h: 2, active_7d: 3, banned: 0, messages_total: 3, messages_today: 1, messages_7d: 3, messages_text: 3, messages_image: 0, messages_audio: 0,
        reactions_total: 0, groups_public: 1, groups_private: 0, dms: 1, push_devices: 0, storage_bytes: {}, db_bytes: 1e6, daily: [], top_groups: [], generated_at: new Date().toISOString() }),
      admin_list_reports: a => a.p_open === false ? { total: 0, items: [] } : { total: 3, items: [
        { src: 'r', id: 1, kind: 'message', target: '12', reason: 'Beleidigung oder Mobbing', created_at: iso(6e5), resolved_at: null, reporter: 'alice', target_user: BOB, target_name: 'bob', room_kind: 'dm', room_name: null, snapshot: 'Du bist so dumm, echt.', still_there: true, open_same: 2 },
        { src: 'r', id: 2, kind: 'user', target: BOB, reason: 'Spam oder Betrug', created_at: iso(9e5), resolved_at: null, reporter: 'alice', target_user: BOB, target_name: 'bob', snapshot: 'bob', still_there: true, open_same: 1 },
        { src: 'v', id: 7, kind: 'comment', target: 'v1', reason: 'Spam', created_at: iso(2e6), resolved_at: null, reporter: 'bob', target_user: ALICE, target_name: 'alice', snapshot: 'Kauft hier billig', video_id: 'v1', still_there: true, open_same: 1 },
      ] },
      admin_resolve_report: () => ({ path: null, kind: 'message' }),
      admin_get_user: a => ({ ...profiles.find(p => p.id === a.p_user), last_active: iso(2e5), message_count: 4, dm_count: 1, banned: false, is_site_admin: false, groups: [] }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (/Content.Security.Policy|Refused to/i.test(m.text())) { console.log('CSP', m.text()); fails++; } });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/' + (opts.hash || ''));
  await page.waitForTimeout(400);
  return { page, ctx };
}
const calls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const PHONE = { width: 390, height: 844 };

const browser = await chromium.launch();

// 1) Ohne Anmeldung: Links, Registrierung mit Pflichtangaben, Impressum per Link
{
  const { page, ctx } = await newPage(browser, { user: 'none' }, PHONE, 'light', { mobile: true, touch: true, dsf: 2 });
  await page.waitForSelector('#auth:not(.hidden)');
  ok(await page.locator('#auth .lg-links a').count() === 4, 'Login: vier Links zu den Rechtstexten');
  ok(await page.locator('.lg-consent').isHidden(), 'Anmelden: keine Zustimmungsfelder');
  await page.click('#auth-tabs button[data-m="signup"]');
  ok(await page.locator('.lg-consent').isVisible(), 'Registrieren: Alter und Zustimmung sichtbar');
  await page.fill('#a-user', 'neuling'); await page.fill('#a-mail', 'n@test.de'); await page.fill('#a-pass', 'geheim123');
  await page.click('#a-go');
  ok((await page.locator('#a-msg').innerText()).includes('wie alt'), 'ohne Alter: Hinweis');
  await page.click('.lg-age button[data-age="13-"]');
  ok(await page.locator('.lg-under').isVisible(), 'unter 13: Hinweis „erst ab 13“');
  await page.click('.lg-age button[data-age="13-15"]');
  await page.check('#lg-terms'); await page.click('#a-go');
  ok((await page.locator('#a-msg').innerText()).includes('Eltern'), '13–15 ohne Eltern-Häkchen: Hinweis');
  await page.check('#lg-parent');
  await shot(page, 'handy-hell-registrierung');
  await page.click('#a-go');
  await page.waitForTimeout(200);
  const su = await page.evaluate(() => window.__calls.find(c => c[0] === 'signUp'));
  ok(su && su[1].options.data.legal_version === '2026-12-03' && su[1].options.data.age_group === '13-15' && su[1].options.data.parent_consent === true, 'signUp schickt Version, Altersgruppe und Eltern-Zustimmung mit');
  await page.click('#auth .lg-links a:has-text("Impressum")');
  await page.waitForSelector('.lg-view:not(.hidden)');
  ok((await page.locator('.lg-text').innerText()).includes('§ 5 Digitale-Dienste-Gesetz'), 'Impressum öffnet sich ohne Anmeldung');
  ok(await page.locator('.lg-text mark.lg-ph').count() >= 3, 'offene Platzhalter sind markiert');
  await shot(page, 'handy-hell-impressum');
  await page.click('.lg-tabs button[data-k="datenschutz"]');
  const ds = await page.locator('.lg-text').innerText();
  ok(ds.includes('Supabase') && ds.includes('Privatchats kann er nicht lesen') && ds.includes('Art. 15') && ds.includes('Cloudflare'), 'Datenschutz: Anbieter, Admin-Grenzen, Rechte');
  await page.keyboard.press('Escape');
  ok(await page.locator('.lg-view').isHidden(), 'Esc schließt die Texte');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { user: 'none' }, { width: 820, height: 1180 }, 'dark', { hash: '#datenschutz', dsf: 2 });
  await page.waitForSelector('.lg-view:not(.hidden)');
  ok((await page.locator('.lg-tabs button.on').innerText()).includes('Datenschutz'), '#datenschutz öffnet direkt die Datenschutzerklärung');
  await shot(page, 'ipad-hoch-dunkel-datenschutz');
  await ctx.close();
}

// 2) Bestehendes Konto ohne Zustimmung: Dialog blockiert, bis zugestimmt ist
{
  const { page, ctx } = await newPage(browser, { user: 'alice', consent: 'none' }, PHONE, 'dark', { mobile: true, touch: true, dsf: 2 });
  await page.waitForSelector('.lg-gate');
  ok(await page.locator('#app').isHidden(), 'App startet erst nach Zustimmung');
  await shot(page, 'handy-dunkel-zustimmung');
  await page.click('.lg-gate .lg-age button[data-age="16+"]');
  await page.click('.lg-gate .gold');
  ok((await page.locator('.lg-gate .msg-line').innerText()).includes('akzeptiere'), 'ohne Häkchen: Hinweis');
  await page.check('.lg-gate #lg-terms'); await page.click('.lg-gate .gold');
  await page.waitForSelector('#app:not(.hidden)');
  const ac = await calls(page, 'accept_terms');
  ok(ac.length === 1 && ac[0][2].p_version === '2026-12-03' && ac[0][2].p_age === '16+', 'accept_terms mit Version und Alter');
  ok(await page.locator('.lg-gate').count() === 0, 'Dialog verschwindet');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { user: 'alice', consent: 'old' }, { width: 1180, height: 820 });
  await page.waitForSelector('.lg-gate');
  ok((await page.locator('.lg-gate h2').innerText()).includes('Neue'), 'ältere Version: „Neue Nutzungsbedingungen“');
  await ctx.close();
}

// 3) Melden, Daten, Konto löschen (iPad quer)
{
  const { page, ctx } = await newPage(browser, { user: 'alice', consent: 'ok' }, { width: 1180, height: 820 }, 'light', { dsf: 2 });
  await page.waitForSelector('#app:not(.hidden)');
  ok(await page.locator('.lg-gate').count() === 0, 'aktuelle Zustimmung: kein Dialog');
  await page.locator('.ri', { hasText: 'bob' }).first().click();
  await page.waitForSelector('.m[data-id="12"]');
  await page.locator('.m[data-id="12"] .bub').click();
  ok(await page.locator('.m[data-id="13"] .acts button[title="Melden"]').count() === 0, 'eigene Nachricht: kein Melden');
  await page.locator('.m[data-id="12"] .acts button[title="Melden"]').click();
  await page.waitForSelector('.lg-reasons');
  ok((await page.locator('#box').innerText()).includes('nur diese, nicht den restlichen Privatchat'), 'Privatchat: Hinweis, dass nur diese Nachricht übermittelt wird');
  await shot(page, 'ipad-quer-hell-melden');
  await page.click('.lg-reasons button:has-text("Beleidigung")');
  const rc = await calls(page, 'report_content');
  ok(rc.length === 1 && rc[0][2].p_kind === 'message' && rc[0][2].p_target === '12', 'report_content(message, 12)');
  await page.click('#ch-av');
  await page.waitForSelector('.pf .lg-rep');
  await page.click('.pf .lg-rep'); await page.click('.lg-reasons button:has-text("Spam")');
  ok((await calls(page, 'report_content')).some(c => c[2].p_kind === 'user' && c[2].p_target === '20000000-0000-0000-0000-000000000002'), 'Person melden');

  await page.click('#btn-set');
  const set = await page.locator('#box').innerText();
  ok(set.includes('RECHTLICHES UND DATEN') || set.includes('Rechtliches und Daten'), 'Einstellungen: Abschnitt Rechtliches und Daten');
  await shot(page, 'ipad-quer-hell-einstellungen');
  const dl = page.waitForEvent('download');
  await page.locator('.srow', { hasText: 'Meine Daten' }).locator('button').click();
  const d = await dl;
  ok(/chat-meine-daten-\d{4}-\d\d-\d\d\.json/.test(d.suggestedFilename()), 'Export als JSON-Datei');
  await page.locator('.srow', { hasText: 'Datenschutzerklärung' }).click();
  ok(await page.locator('.lg-view').isVisible(), 'Einstellungen öffnen die Texte');
  await page.click('.lg-x');
  ok(await page.locator('#box .srow', { hasText: 'Konto löschen' }).isVisible(), 'nach dem Schließen sind die Einstellungen wieder da');
  await page.locator('.srow', { hasText: 'Konto löschen' }).locator('button').click();
  await page.waitForSelector('.lg-del');
  const go = page.locator('.lg-del .gold');
  ok(await go.isDisabled(), 'Löschen erst nach Eintippen des Namens');
  await page.fill('.lg-del input', 'ALICE');
  ok(await go.isEnabled(), 'Name ohne Groß-/Kleinschreibung bestätigt');
  await shot(page, 'ipad-quer-hell-konto-loeschen');
  await go.click();
  await page.waitForTimeout(400);
  const rem = await page.evaluate(() => window.__calls.filter(c => c[0] === 'remove'));
  const del = await calls(page, 'delete_my_account');
  ok(rem.length === 2 && del.length === 1 && del[0][2].p_confirm === 'ALICE', 'erst Dateien (Storage-API), dann Konto gelöscht');
  ok((await page.locator('.lg-del .msg-line').innerText()).includes('gelöscht'), 'Bestätigung „Konto gelöscht“');
  await ctx.close();
}

// 4) Admin: Reiter Meldungen
for (const [vp, scheme, name, mob] of [[{ width: 1180, height: 820 }, 'light', 'ipad-quer-hell-admin-meldungen', false], [PHONE, 'dark', 'handy-dunkel-admin-meldungen', true]]) {
  const { page, ctx } = await newPage(browser, { user: 'admin', consent: 'ok' }, vp, scheme, { mobile: mob, touch: mob, dsf: 2 });
  await page.waitForSelector('#app:not(.hidden)');
  if (mob) await page.waitForTimeout(100);
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.getByRole('tab', { name: 'Meldungen' }).click();
  await page.waitForSelector('#admin .adm-rep');
  const txt = await page.locator('#admin .adm-list').innerText();
  ok(txt.includes('Du bist so dumm') && txt.includes('Privatchat') && txt.includes('2× gemeldet') && txt.includes('Video-Kommentar'), 'Meldungen: Text, Privatchat, Anzahl, Videos');
  await shot(page, name);
  if (!mob) {
    await page.locator('#admin .adm-rep').first().locator('button:has-text("Löschen")').click();
    await page.click('#box .gold.danger-fill');
    await page.waitForTimeout(200);
    const r = await calls(page, 'admin_resolve_report');
    ok(r.length === 1 && r[0][2].p_id === 1 && r[0][2].p_delete === true, 'gemeldete Nachricht löschen');
    await page.locator('#admin .adm-rep').nth(1).locator('button:has-text("Erledigt")').click();
    await page.waitForTimeout(200);
    ok((await calls(page, 'admin_resolve_report')).some(c => c[2].p_id === 2 && c[2].p_delete === false), 'Meldung als erledigt');
    ok(!(await page.locator('#box').innerText()).includes('Impressum fehlen'), 'kein Admin-Hinweis im Admin-Bereich');
  }
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE RECHTLICHES-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
