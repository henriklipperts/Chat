// Smoke-Test Anzeigenamen mit Emoji, Leerzeichen und Sonderzeichen (migration-36.sql).  Aufruf:  node tests/smoke/names.mjs [--shots <ordner>]
// Prüft: Name-ändern-Blatt mit neuen Regeln (Zähler zählt Emoji als eins, @ und zu kurz abgelehnt, frei/vergeben,
// Speichern), Benutzername zum Anmelden in den Einstellungen ansehen und ändern, @-Erwähnungen von Namen mit
// Leerzeichen und Emoji (hervorheben, vorschlagen, übernehmen), ganzes Emoji als Profilbild-Buchstabe,
// ohne migration-36 die alten Regeln.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8136';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', MAX = '20000000-0000-0000-0000-000000000002', ZOE = '30000000-0000-0000-0000-000000000003', FIRE = '40000000-0000-0000-0000-000000000004';
  const STD = '00000000-0000-0000-0000-000000000001', G = '6a000000-0000-0000-0000-00000000000a';
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: 'Lerne gerade', avatar_path: null, created_at: iso(5e9), banned_at: null, username_changed_at: null },
    { id: MAX, username: 'Max 🔥 Mustermann', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: ZOE, username: 'Zoë (8b)', color: 300, status: 'Mathe!', avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: FIRE, username: '🦊 Fuchs', color: 30, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: G, name: '🎒 Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(STD, me), mem(STD, MAX), mem(G, me), mem(G, MAX, 'admin'), mem(G, ZOE), mem(G, FIRE)];
  const M = (id, room, user, body, ago) => ({ id, room_id: room, user_id: user, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false });
  const messages = [
    M(10, G, MAX, 'Wer kommt morgen mit ins Kino? 🍿', 9e6),
    M(11, G, ZOE, '@Max 🔥 Mustermann ich! Und @alice auch.', 8e6),
    M(12, G, FIRE, '@Zoë (8b). Super, dann sind wir drei. @Max ohne Nachnamen zählt nicht.', 7e6),
    M(13, G, ALICE, 'Klar, @🦊 Fuchs kommst du auch?', 6e6),
    M(1, STD, MAX, 'Willkommen alle!', 36e5),
  ];
  const login = { name: 'alice', changed_at: null };
  window.__calls = [];
  window.__MOCK = {
    me, presence: { [MAX]: [{}] }, db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [] },
    rpc: {
      is_site_admin: () => false,
      username_free: a => !profiles.some(p => p.username.toLowerCase() === a.p.toLowerCase()),
      set_username: a => {
        const p = profiles.find(x => x.id === me);
        if (sc.noMig && !/^[A-Za-z0-9_.-]{3,20}$/.test(a.p_name)) throw new Error('Name darf nur Buchstaben, Zahlen, _ . - enthalten (keine Leerzeichen oder Umlaute)');
        p.username = a.p_name; p.username_changed_at = new Date().toISOString(); return { ...p };
      },
      ...(sc.noMig ? {} : {
        my_login_name: () => ({ ...login }),
        login_name_free: a => !['max', 'zoe', 'alice'].includes(a.p.toLowerCase()),
        set_login_name: a => { login.name = a.p_name; login.changed_at = new Date().toISOString(); return { ...login }; },
      }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(() => { try { localStorage.setItem('tour-seen', JSON.stringify({ all: 1 })); } catch {} });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  await page.evaluate(() => document.querySelectorAll('.tour-root, .tour').forEach(e => e.remove()));
  return { page, ctx };
}
const calls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openGroup = async page => { await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForSelector('#msgs .m[data-id="13"]'); };
const openNameSheet = async page => {
  await page.click('#btn-set'); await page.waitForSelector('#box .srow');
  await page.locator('#box button.pen[aria-label="Namen ändern"]').click();
  await page.waitForSelector('#box input[aria-label="Neuer Name"]');
};
const stat = page => page.locator('#name-stat').textContent();

const browser = await chromium.launch();

// 1) iPad quer, hell: Erwähnungen mit Leerzeichen und Emoji, Vorschläge, Profilbild-Buchstabe
{
  const { page, ctx } = await newPage(browser, {});
  await openGroup(page);
  const m11 = page.locator('#msgs .m[data-id="11"]');
  ok(await m11.locator('.mention').count() === 2 && (await m11.locator('.mention').first().innerText()) === '@Max 🔥 Mustermann', 'Erwähnung mit Leerzeichen und Emoji hervorgehoben');
  ok(await m11.locator('.mention.me').count() === 1, 'eigene Erwähnung stärker');
  const m12 = page.locator('#msgs .m[data-id="12"]');
  ok(await m12.locator('.mention').count() === 1 && (await m12.locator('.mention').innerText()) === '@Zoë (8b)', 'Name mit Umlaut und Klammern, Punkt danach gehört nicht dazu; halber Name zählt nicht');
  ok((await page.locator('#msgs .m[data-id="13"] .mention').innerText()) === '@🦊 Fuchs', 'Name, der mit Emoji beginnt');
  const av = await page.locator('#msgs .m[data-id="12"] .avatar').first().textContent().catch(() => null);
  ok(av === null || av === '🦊', 'Profilbild-Buchstabe: ganzes Emoji');
  ok((await page.locator('.ri', { hasText: 'Klasse 8b' }).locator('.avatar').textContent()) === '🎒', 'Gruppenbild-Buchstabe: ganzes Emoji');
  // Vorschläge: „@Max “ mit Leerzeichen sucht weiter
  await page.click('#inp'); await page.keyboard.type('Hey @Max ');
  await page.waitForSelector('.mlist');
  ok((await page.locator('.mlist').innerText()).includes('Max 🔥 Mustermann'), 'Vorschlag findet Namen mit Leerzeichen');
  await shot(page, 'ipad-quer-hell-erwaehnen');
  await page.keyboard.press('Enter');
  ok(await page.inputValue('#inp') === 'Hey @Max 🔥 Mustermann ', 'Enter übernimmt den ganzen Namen');
  await page.keyboard.type('kommst du?');
  ok(await page.locator('.mlist').count() === 0, 'danach keine Vorschläge mehr');
  await page.fill('#inp', ''); await page.keyboard.type('@🦊');
  await page.waitForSelector('.mlist');
  ok((await page.locator('.mlist button').count()) === 1, 'Vorschlag auch mit Emoji getippt');
  await page.keyboard.press('Escape');
  await page.fill('#inp', '');
  await shot(page, 'ipad-quer-hell-chat');
  await ctx.close();
}

// 2) Handy hell: Name ändern mit Emoji, Benutzername in den Einstellungen
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.click('#btn-set'); await page.waitForSelector('#box .ln-row button:not([disabled])');
  const lr = await page.locator('#box .ln-row').innerText();
  ok(lr.includes('Benutzername') && lr.includes('alice') && lr.includes('sieht sonst niemand'), 'Einstellungen: Benutzername zum Anmelden sichtbar');
  await page.locator('#box button.pen[aria-label="Namen ändern"]').click();
  await page.waitForSelector('#box input[aria-label="Neuer Name"]');
  ok((await page.locator('#box p').first().textContent()).includes('Emoji'), 'Hinweis nennt Emoji');
  await page.fill('#box input[aria-label="Neuer Name"]', 'a@b'); await page.waitForTimeout(50);
  ok((await stat(page)).includes('Kein @') && await page.locator('#box .nbtns .gold').isDisabled(), '@ abgelehnt');
  await page.fill('#box input[aria-label="Neuer Name"]', 'x'); await page.waitForTimeout(50);
  ok((await stat(page)).includes('Mindestens 2'), 'zu kurz');
  await page.fill('#box input[aria-label="Neuer Name"]', 'x'.repeat(25)); await page.waitForTimeout(50);
  ok((await stat(page)).includes('Höchstens 24'), 'zu lang');
  await page.fill('#box input[aria-label="Neuer Name"]', 'zoë (8B)'); await page.waitForTimeout(500);
  ok((await stat(page)).includes('vergeben'), 'vergebener Name (Groß-/Kleinschreibung egal)');
  await page.fill('#box input[aria-label="Neuer Name"]', '  Alice   🦄 W. '); await page.waitForTimeout(500);
  ok((await stat(page)) === 'Frei.' && (await page.locator('#box .ncnt').textContent()) === '10/24', 'frei, Zähler zählt Emoji als ein Zeichen');
  await shot(page, 'handy-hell-name-aendern');
  await page.locator('#box .nbtns .gold').click(); await page.waitForTimeout(300);
  ok((await calls(page, 'set_username'))[0]?.[2].p_name === 'Alice 🦄 W.', 'gespeichert: Leerzeichen aufgeräumt');
  await page.waitForSelector('#box .ln-row');
  ok((await page.locator('#box').innerText()).includes('Alice 🦄 W.'), 'neuer Name in den Einstellungen');
  // Benutzername ändern
  await page.locator('#box .ln-row button').click();
  await page.waitForSelector('#box input[aria-label="Neuer Benutzername"]');
  await page.fill('#box input[aria-label="Neuer Benutzername"]', 'ali ce'); await page.waitForTimeout(50);
  ok((await stat(page)).includes('keine Leerzeichen'), 'Benutzername: keine Leerzeichen');
  await page.fill('#box input[aria-label="Neuer Benutzername"]', 'Max'); await page.waitForTimeout(500);
  ok((await stat(page)).includes('vergeben'), 'Benutzername: vergeben');
  await page.fill('#box input[aria-label="Neuer Benutzername"]', 'alice_w'); await page.waitForTimeout(500);
  ok((await stat(page)) === 'Frei.', 'Benutzername: frei');
  await shot(page, 'handy-hell-benutzername');
  await page.locator('#box .nbtns .gold').click(); await page.waitForTimeout(300);
  ok((await calls(page, 'set_login_name'))[0]?.[2].p_name === 'alice_w', 'Benutzername gespeichert');
  await page.waitForSelector('#box .ln-row button:not([disabled])');
  ok((await page.locator('#box .ln-row').innerText()).includes('alice_w') && (await page.locator('#box .ln-row').innerText()).includes('änderbar in 24 Stunden'), 'neuer Benutzername, Sperre 24 Stunden');
  await page.locator('#box .ln-row').scrollIntoViewIfNeeded(); await page.waitForTimeout(2500);   // Toast abwarten
  await shot(page, 'handy-hell-einstellungen');
  await ctx.close();
}

// 3) Handy dunkel und iPad hoch dunkel: Chat mit Erwähnungen, Name-ändern-Blatt
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'dark', { touch: true, mobile: true });
  await openGroup(page);
  await shot(page, 'handy-dunkel-chat');
  await page.click('#inp'); await page.keyboard.type('@Zo');
  await page.waitForSelector('.mlist');
  await shot(page, 'handy-dunkel-erwaehnen');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, {}, { width: 820, height: 1180 }, 'dark');
  await openNameSheet(page);
  await page.fill('#box input[aria-label="Neuer Name"]', 'Alice ✨🎧'); await page.waitForTimeout(500);
  ok((await stat(page)) === 'Frei.', 'iPad hoch dunkel: Emoji-Name frei');
  await shot(page, 'ipad-hoch-dunkel-name-aendern');
  await ctx.close();
}

// 4) Ohne migration-36: alte Regeln, kein Benutzername-Eintrag
{
  const { page, ctx } = await newPage(browser, { noMig: true }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.click('#btn-set'); await page.waitForSelector('#box .srow'); await page.waitForTimeout(200);
  ok(await page.locator('#box .ln-row').count() === 0, 'ohne migration-36: keine Benutzername-Zeile');
  await page.locator('#box button.pen[aria-label="Namen ändern"]').click();
  await page.waitForSelector('#box input[aria-label="Neuer Name"]');
  await page.fill('#box input[aria-label="Neuer Name"]', 'Alice 🦄'); await page.waitForTimeout(50);
  ok((await stat(page)).includes('keine Leerzeichen'), 'ohne migration-36: alte Regeln');
  ok((await page.locator('#box .ncnt').textContent()).endsWith('/20'), 'ohne migration-36: Zähler bis 20');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE NAMEN-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
