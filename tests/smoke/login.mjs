// Smoke-Test Anmelden ohne E-Mail (login.js, migration-23.sql).  Aufruf:  node tests/smoke/login.mjs [--shots <ordner>]
// Prüft: Anmeldeseite ohne E-Mail-Feld, Auge im Passwortfeld, Fehlermeldungen, Anmelden per Benutzername (interne
// Kennung), ältere Konten mit E-Mail (Umstellung + Code-Angebot), Registrieren mit Wiederherstellungscode,
// Passwort vergessen mit Code, Passwort ändern und neuer Code in den Einstellungen, Admin setzt Passwort zurück,
// ohne Internet beim Start nicht abgemeldet, Hinweise ohne migration-23.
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
const DOMAIN = new URL(readFileSync(join(ROOT, 'config.js'), 'utf8').match(/SUPABASE_URL = '([^']+)'/)[1]).hostname;
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ADMIN = 'a0000000-0000-0000-0000-00000000000a', ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', NEU = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001';
  const me = sc.user === 'admin' ? ADMIN : sc.user === 'alice' ? ALICE : null;
  const profiles = [
    { id: ADMIN, username: 'admin', color: 250, status: null, avatar_path: null, created_at: iso(9e9), banned_at: null },
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const neu = { id: NEU, username: 'neuling', color: 60, status: null, avatar_path: null, created_at: iso(1e3), banned_at: null };
  const mem = (user) => ({ room_id: STD, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const accounts = { alice: { id: ALICE, email: 'u' + '1'.repeat(32) + '@' + sc.domain, pw: 'richtig1' }, bob: { id: BOB, email: 'bob@echt.de', pw: 'bobpass' } };
  const S = window.__ST = { hasCode: !!sc.hasCode, sessionFail: sc.sessionFail || 0 };
  window.__calls = [];
  window.__MOCK = {
    me, presence: {},
    accessToken: 'x.' + btoa(JSON.stringify({ iat: Math.floor(now / 1000) })) + '.y',
    db: { profiles, rooms: [{ id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null }], room_members: [ALICE, BOB, NEU, ADMIN].map(mem),
      messages: [{ id: 1, room_id: STD, user_id: BOB, body: 'Hallo zusammen', created_at: iso(6e5), media_path: null, media_type: null, reply_to: null, edited_at: null }], reactions: [], room_pins: [], sounds: [], sound_favorites: [] },
    signIn: o => {
      const a = Object.values(accounts).find(x => x.email === o.email);
      if (!a || a.pw !== o.password) return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } };
      window.__MOCK.me = a.id; return { data: { user: { id: a.id }, session: { access_token: 't' } }, error: null };
    },
    signUp: o => { profiles.push(neu); window.__MOCK.me = NEU; return { data: { user: { id: NEU }, session: { access_token: 't' } }, error: null }; },
    rpc: {
      is_site_admin: () => window.__MOCK.me === ADMIN,
      username_free: a => !profiles.some(p => p.username.toLowerCase() === a.p.toLowerCase()),
      legal_status: () => ({ version: '2026-12-04b', age_group: '16+', parent_consent: false, accepted_at: iso(9e8) }),
      accept_terms: () => new Date().toISOString(),
      my_unread_counts: () => [],
      ...(sc.noMig ? {} : {
        login_email: a => { const n = a.p_username.trim().toLowerCase(); const acc = accounts[n]; if (!acc) return null; return acc.email.startsWith('u') ? acc.email : 'email'; },
        use_username_login: a => { accounts.bob.email = 'u' + '2'.repeat(32) + '@' + a.p_domain; return accounts.bob.email; },
        has_recovery_code: () => S.hasCode,
        new_recovery_code: () => { S.hasCode = true; return 'ABCD-EFGH-JKMN-PQRS'; },
        reset_password_with_code: a => {
          if (a.p_code.replace(/-/g, '') !== 'WXYZ2345WXYZ2345') return { ok: false, error: 'Benutzername oder Code stimmt nicht.' };
          accounts.alice.pw = a.p_password; return { ok: true, email: accounts.alice.email, code: 'NEUE-CODE-2345-6789' };
        },
        admin_reset_password: a => ({ username: profiles.find(p => p.id === a.p_user).username, password: 'kmpt-wrsa-47' }),
      }),
      admin_stats: () => ({ users_total: 4, users_today: 1, users_7d: 1, active_24h: 2, active_7d: 3, banned: 0, messages_total: 1, messages_today: 1, messages_7d: 1, messages_text: 1, messages_image: 0, messages_audio: 0,
        reactions_total: 0, groups_public: 1, groups_private: 0, dms: 0, push_devices: 0, storage_bytes: {}, db_bytes: 1e6, daily: [], top_groups: [], generated_at: new Date().toISOString() }),
      admin_list_users: () => ({ total: 4, items: profiles.map(p => ({ ...p, last_active: iso(2e5), message_count: 4, group_count: 1, banned: false, is_site_admin: p.id === ADMIN })) }),
      admin_get_user: a => ({ ...profiles.find(p => p.id === a.p_user), last_active: iso(2e5), message_count: 4, group_message_count: 4, dm_count: 0, banned: false, is_site_admin: a.p_user === ADMIN, logout_at: null, groups: [] }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 390, height: 844 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 2, hasTouch: !!opts.touch, isMobile: !!opts.mobile, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (/Content.Security.Policy|Refused to/i.test(m.text())) { console.log('CSP', m.text()); fails++; } });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') {
      // Attrappe + Sitzung, die beim Start ein paar Mal „kein Internet“ meldet
      const mock = readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js'), 'utf8').replace(
        "getSession: async () => ({",
        "getSession: async () => (window.__ST?.sessionFail > 0 && window.__ST.sessionFail-- ? { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } } : {");
      return r.fulfill({ contentType: 'text/javascript', body: mock });
    }
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, { domain: DOMAIN, ...sc });
  await page.goto(ORIGIN + '/');
  await page.waitForTimeout(300);
  return { page, ctx };
}
const calls = (page, kind, name) => page.evaluate(([k, n]) => window.__calls.filter(c => c[0] === k && (n == null || c[1] === n)), [kind, name]);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(350); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const msg = page => page.locator('#a-msg').innerText();
const box = page => page.locator('#box');
async function submit(page) { await page.click('#a-go'); await page.waitForTimeout(150); }

const browser = await chromium.launch();

// 1) Anmeldeseite und Anmelden mit Benutzername
{
  const { page, ctx } = await newPage(browser, { hasCode: true });
  await page.waitForSelector('#auth:not(.hidden)');
  ok(await page.locator('#a-mail').count() === 0 && !(await page.locator('#auth').innerText()).includes('E-Mail\n'), 'kein E-Mail-Feld mehr');
  const ph = await page.locator('#a-user').getAttribute('placeholder');
  ok(ph === 'dein_name' && !/henrik/i.test(await page.locator('#auth').innerHTML()), 'Platzhalter neutral (dein_name), nirgends „Henrik“');
  ok(await page.locator('#a-user').getAttribute('autocomplete') === 'username' && await page.locator('#a-pass').getAttribute('autocomplete') === 'current-password', 'autocomplete für Passwort-Manager');
  await page.fill('#a-pass', 'geheim');
  await page.click('#a-eye');
  ok(await page.locator('#a-pass').getAttribute('type') === 'text' && await page.locator('#a-eye').getAttribute('aria-pressed') === 'true', 'Auge zeigt das Passwort');
  await page.click('#a-eye');
  ok(await page.locator('#a-pass').getAttribute('type') === 'password', 'Auge versteckt es wieder');
  await shot(page, 'handy-hell-anmelden');
  // Fehlermeldungen
  await page.fill('#a-user', ''); await submit(page);
  ok((await msg(page)).includes('Benutzernamen ein'), 'leerer Name: Hinweis');
  await page.fill('#a-user', 'gibtsnicht'); await submit(page);
  ok((await msg(page)).includes('„gibtsnicht“ gibt es nicht'), 'unbekannter Name: verständlicher Hinweis');
  await page.fill('#a-user', 'alice'); await page.fill('#a-pass', 'falsch1'); await submit(page);
  ok((await msg(page)) === 'Benutzername oder Passwort stimmt nicht.', 'falsches Passwort: deutsche Meldung');
  await page.fill('#a-pass', 'richtig1'); await page.click('#a-eye');
  await shot(page, 'handy-hell-fehler');
  await page.fill('#a-user', 'bob'); await submit(page);
  ok((await msg(page)).includes('einmal mit der E-Mail an'), 'älteres Konto per Name: Hinweis auf E-Mail');
  await page.fill('#a-user', ' Alice '); await page.fill('#a-pass', 'richtig1'); await submit(page);
  await page.waitForSelector('#app:not(.hidden)');
  const si = await calls(page, 'signIn');
  ok(si.at(-1)[1].email === 'u' + '1'.repeat(32) + '@' + DOMAIN, 'Anmelden mit Benutzername nutzt die interne Kennung');
  ok((await calls(page, 'rpc', 'use_username_login')).length === 0, 'neues Konto: keine Umstellung nötig');
  await page.waitForTimeout(300);
  ok(await page.locator('#modal').isHidden(), 'mit Code: kein Code-Angebot');
  await ctx.close();
}

// 2) Älteres Konto mit E-Mail: einmal mit E-Mail, dann umgestellt, Code wird angeboten (dunkel)
{
  const { page, ctx } = await newPage(browser, { hasCode: false }, undefined, 'dark');
  await page.fill('#a-user', 'Bob@Echt.de'); await page.fill('#a-pass', 'bobpass'); await submit(page);
  await page.waitForSelector('#app:not(.hidden)');
  ok((await calls(page, 'signIn')).at(-1)[1].email === 'bob@echt.de', 'E-Mail-Anmeldung klappt noch (klein geschrieben)');
  const u = await calls(page, 'rpc', 'use_username_login');
  ok(u.length === 1 && u[0][2].p_domain === DOMAIN, 'danach auf Benutzername umgestellt');
  await page.waitForSelector('#box .rc-box, #box.rc-box');
  ok((await box(page).innerText()).includes('Neu: Anmelden ohne E-Mail'), 'Code wird angeboten');
  await shot(page, 'handy-dunkel-umstellung');
  await box(page).getByRole('button', { name: 'Code erstellen' }).click();
  await page.waitForSelector('#box .rc-code');
  ok((await page.locator('#box .rc-code').innerText()) === 'ABCD-EFGH-JKMN-PQRS', 'Code wird angezeigt');
  await shot(page, 'handy-dunkel-code');
  await ctx.close();
}

// 3) Registrieren ohne E-Mail, Code erscheint einmal
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#auth-tabs button[data-m="signup"]');
  ok(await page.locator('.lg-consent').isVisible() && await page.locator('#a-forgot').isHidden(), 'Registrieren: Zustimmung sichtbar, kein „Passwort vergessen“');
  ok(await page.locator('#a-pass').getAttribute('autocomplete') === 'new-password', 'Registrieren: new-password');
  await page.fill('#a-user', 'Mit Leerzeichen'); await page.fill('#a-pass', 'geheim123'); await submit(page);
  ok((await msg(page)).includes('keine Leerzeichen'), 'ungültiger Name: Hinweis');
  await page.fill('#a-user', 'bob'); await page.fill('#a-pass', 'geheim123');
  await page.click('.lg-age button[data-age="16+"]'); await page.check('#lg-terms'); await submit(page);
  ok((await msg(page)).includes('„bob“ ist schon vergeben'), 'vergebener Name: Hinweis');
  await page.fill('#a-user', 'neuling'); await page.fill('#a-pass', '123'); await submit(page);
  ok((await msg(page)).includes('mindestens 6'), 'zu kurzes Passwort: Hinweis');
  await page.fill('#a-pass', 'geheim123');
  await shot(page, 'handy-hell-registrieren');
  await submit(page);
  await page.waitForSelector('#box .rc-code');
  const su = (await calls(page, 'signUp'))[0][1];
  ok(new RegExp('^u[0-9a-f]{32}@' + DOMAIN.replace(/\./g, '\\.') + '$').test(su.email) && su.options.data.username === 'neuling', 'signUp mit zufälliger interner Kennung und Benutzername');
  ok(await box(page).getByRole('button', { name: 'Fertig' }).isDisabled(), 'Fertig erst nach dem Häkchen');
  await page.check('#rc-ok');
  ok(await box(page).getByRole('button', { name: 'Fertig' }).isEnabled(), 'Häkchen gibt Fertig frei');
  await shot(page, 'handy-hell-code');
  await box(page).getByRole('button', { name: 'Fertig' }).click();
  ok(await page.locator('#modal').isHidden(), 'Fertig schließt');
  await ctx.close();
}

// 4) Passwort vergessen mit Code (iPad)
{
  const { page, ctx } = await newPage(browser, { hasCode: true }, { width: 820, height: 1180 });
  await page.click('#a-forgot');
  ok(await page.locator('#lbl-code').isVisible() && await page.locator('#auth-tabs').isHidden() && (await page.locator('#a-pass-t').innerText()) === 'Neues Passwort', 'Passwort vergessen: Code und neues Passwort');
  await page.fill('#a-user', 'alice');
  await page.locator('#a-code').pressSequentially('wxyz2345wxyz');
  ok((await page.locator('#a-code').inputValue()) === 'WXYZ-2345-WXYZ', 'Code wird beim Tippen gegliedert');
  await page.fill('#a-pass', 'neuespw1'); await submit(page);
  ok((await msg(page)).includes('16 Zeichen'), 'zu kurzer Code: Hinweis');
  await page.fill('#a-code', 'AAAA-AAAA-AAAA-AAAA'); await submit(page);
  ok((await msg(page)) === 'Benutzername oder Code stimmt nicht.', 'falscher Code: Meldung vom Server');
  await page.fill('#a-code', 'WXYZ-2345-WXYZ-2345');
  await shot(page, 'ipad-hoch-hell-passwort-vergessen');
  await submit(page);
  await page.waitForSelector('#box .rc-code');
  ok((await calls(page, 'signIn')).at(-1)[1].password === 'neuespw1', 'danach mit neuem Passwort angemeldet');
  ok((await box(page).innerText()).includes('Der alte Code gilt nicht mehr') && (await page.locator('#box .rc-code').innerText()) === 'NEUE-CODE-2345-6789', 'neuer Code wird gezeigt');
  await ctx.close();
}

// 5) Einstellungen: Passwort ändern, neuer Code
{
  const { page, ctx } = await newPage(browser, { user: 'alice', hasCode: true });
  await page.waitForSelector('#app:not(.hidden)');
  await page.click('#btn-set');
  await page.waitForFunction(() => document.querySelector('#box')?.textContent.includes('Neu erstellen'));
  ok((await box(page).innerText()).includes('Wiederherstellungscode') && (await box(page).innerText()).includes('Vorhanden'), 'Einstellungen: Code vorhanden');
  await box(page).locator('.srow', { hasText: 'Passwort' }).first().getByRole('button', { name: 'Ändern' }).click();
  const pw = box(page).locator('input[autocomplete="new-password"]');
  await pw.nth(0).fill('neu12345'); await pw.nth(1).fill('neu1234');
  await box(page).getByRole('button', { name: 'Speichern' }).click();
  ok((await box(page).innerText()).includes('nicht gleich'), 'Passwörter ungleich: Hinweis');
  await pw.nth(1).fill('neu12345');
  await box(page).locator('.pw-eye').first().click();
  await shot(page, 'handy-hell-passwort-aendern');
  await box(page).getByRole('button', { name: 'Speichern' }).click();
  await page.waitForTimeout(200);
  const uu = await calls(page, 'updateUser');
  ok(uu.length === 1 && uu[0][1].password === 'neu12345', 'Passwort über Supabase geändert');
  await page.click('#btn-set');
  await page.waitForFunction(() => document.querySelector('#box')?.textContent.includes('Neu erstellen'));
  await box(page).getByRole('button', { name: 'Neu erstellen' }).click();
  ok((await box(page).innerText()).includes('gilt dann nicht mehr'), 'neuer Code: Rückfrage');
  await box(page).getByRole('button', { name: 'Neuen Code erstellen' }).click();
  await page.waitForSelector('#box .rc-code');
  ok((await calls(page, 'rpc', 'new_recovery_code')).length === 1, 'neuer Code erstellt');
  await ctx.close();
}

// 6) Admin setzt Passwort zurück (iPad quer)
{
  const { page, ctx } = await newPage(browser, { user: 'admin', hasCode: true }, { width: 1180, height: 820 });
  await page.waitForSelector('#app:not(.hidden)');
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.waitForSelector('#admin .adm-tile');
  await page.getByRole('tab', { name: 'Nutzer' }).click();
  await page.waitForSelector('#admin .adm-li');
  await page.locator('#admin .adm-li', { hasText: 'alice' }).click();
  await page.waitForSelector('#box .pf');
  await box(page).locator('.adm-act', { hasText: 'Passwort zurücksetzen' }).click();
  await box(page).getByRole('button', { name: 'Zurücksetzen' }).click();
  await page.waitForSelector('#box .rc-pw');
  const r = await calls(page, 'rpc', 'admin_reset_password');
  ok(r.length === 1 && r[0][2].p_domain === DOMAIN, 'admin_reset_password mit Domain aufgerufen');
  ok((await page.locator('#box .rc-pw').innerText()) === 'kmpt-wrsa-47', 'vorläufiges Passwort wird angezeigt');
  await shot(page, 'ipad-quer-hell-admin-passwort');
  await ctx.close();
}

// 7) Kein Internet beim Start: nicht abgemeldet, sondern weiter versuchen
{
  const { page, ctx } = await newPage(browser, { user: 'alice', hasCode: true, sessionFail: 1 });
  ok((await msg(page)).includes('Du bleibst angemeldet'), 'ohne Internet: Hinweis statt Abmeldung');
  await page.waitForSelector('#app:not(.hidden)', { timeout: 6000 });
  ok(true, 'danach automatisch weiter in die App');
  await ctx.close();
}

// 8) Ohne migration-23: verständliche Hinweise, E-Mail-Anmeldung geht weiter
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  await page.fill('#a-user', 'alice'); await page.fill('#a-pass', 'richtig1'); await submit(page);
  ok((await msg(page)).includes('migration-23.sql'), 'ohne Migration: Hinweis');
  await page.fill('#a-user', 'Bob@echt.de'); await page.fill('#a-pass', 'bobpass'); await submit(page);
  await page.waitForSelector('#app:not(.hidden)');
  ok(true, 'ohne Migration: Anmelden mit E-Mail klappt');
  await page.waitForTimeout(300);
  ok(await page.locator('#modal').isHidden(), 'ohne Migration: kein Code-Fenster');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE ANMELDE-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
