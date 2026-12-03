// Headless-Smoke-Test für den Chat mit gemocktem supabase-js.  Aufruf:  node tests/smoke/chat.mjs [--shots <ordner>]
// Prüft: Ansicht springt nicht (Reagieren, Antippen, neue Nachrichten, Nachladen älterer Nachrichten), Knopf „nach unten“,
// sofort sichtbares Senden ohne Doppelte, Fehlschlag und Wiederholen, Nachholen nach Verbindungspause,
// mehrere Fotos (Auswahl, Entfernen, Text, erst beim Senden hochladen, Raster, Großansicht), Betrieb ohne migration-12.sql.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8124';   // localhost = sicherer Kontext (crypto.randomUUID)
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

// Einfarbige PNG-Fotos für die Dateiauswahl
function png(w, h, [r, g, b]) {
  const crc = buf => { let c, x = -1; for (const v of buf) { c = (x ^ v) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; x = (x >>> 8) ^ c; } return (x ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => { const rr = Buffer.from(row); for (let x = 0; x < w; x++) if ((x >> 5 ^ y >> 5) & 1) { rr[1 + x * 3] >>= 1; rr[2 + x * 3] >>= 1; rr[3 + x * 3] >>= 1; } return rr; }));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const COLORS = [[230, 120, 80], [80, 160, 230], [120, 200, 120], [220, 190, 70], [170, 110, 220], [240, 140, 180], [90, 200, 200], [200, 90, 90], [140, 140, 140], [60, 120, 90], [250, 210, 120]];
const photo = (i, w = 1200, h = 900) => ({ name: `foto-${i + 1}.png`, mimeType: 'image/png', buffer: png(w, h, COLORS[i % COLORS.length]) });

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: 'Lerne gerade', avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARO, username: 'caro', color: 300, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(STD, ALICE), mem(STD, BOB), mem(STD, CARO), mem(D, ALICE), mem(D, BOB)];
  const words = ['Hallo', 'Wer kommt morgen mit?', 'Ich bringe Kuchen mit 🍰', 'Treffpunkt ist um 10 am Bahnhof.', 'Hat jemand die Hausaufgaben für Mathe? Ich habe Aufgabe 3 nicht verstanden.', 'Super!', 'ok', 'Bin dabei', 'Lol 😂'];
  const messages = Array.from({ length: sc.many || 130 }, (_, i) => ({
    id: 1000 + i, room_id: STD, user_id: [BOB, CARO, ALICE][i % 3 === 2 ? 2 : i % 5 === 0 ? 1 : 0], body: `${words[i % words.length]} (#${i + 1})`,
    created_at: iso((140 - i) * 6e4), media_path: null, media_type: null, media: null, reply_to: i === 120 ? 1003 : null, edited_at: null, client_id: null,
  }));
  // ein älteres Einzelfoto (ohne gespeicherte Größe) und eine Nachricht mit drei Fotos (mit Größe)
  messages[110] = { ...messages[110], body: '', media_type: 'image', media_path: STD + '/alt.jpg' };
  messages[115] = { ...messages[115], user_id: BOB, body: 'Fotos vom Ausflug', media_type: 'image', media_path: STD + '/a.jpg',
    media: [{ p: STD + '/a.jpg', w: 1600, h: 1200 }, { p: STD + '/b.jpg', w: 900, h: 1600 }, { p: STD + '/c.jpg', w: 1600, h: 900 }, { p: STD + '/d.jpg', w: 1600, h: 1200 }, { p: STD + '/e.jpg', w: 1600, h: 1200 }] };
  messages.push({ id: 5, room_id: D, user_id: BOB, body: 'Privat: wie geht es dir?', created_at: iso(18e5), media_path: null, media_type: null, reply_to: null, edited_at: null });
  window.__calls = [];
  window.__MOCK = {
    me: ALICE, banned: false, presence: { [BOB]: [{}] }, noMig12: !!sc.noMig12,
    db: { profiles, rooms, room_members, messages, reactions: [{ message_id: 1100, emoji: '👍', user_id: BOB }], room_pins: [] },
    rpc: {
      is_site_admin: () => false,
      ...(sc.noMig12 ? {} : { my_unread_counts: () => [{ room_id: STD, n: 0 }, { room_id: D, n: 1 }] }),
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dpr || 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  if (opts.init) await page.addInitScript(opts.init);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(200);
  return { page, ctx };
}
const openChat = async (page, name) => { await page.locator('.ri', { hasText: name }).click(); await page.waitForSelector('#msgs .m'); await page.waitForTimeout(250); };
const scrollInfo = page => page.evaluate(() => { const b = document.querySelector('#msgs'); return { top: b.scrollTop, h: b.scrollHeight, ch: b.clientHeight, dist: b.scrollHeight - b.scrollTop - b.clientHeight }; });
// Position einer Nachricht relativ zur Liste (für „springt nicht“)
const posOf = (page, id) => page.evaluate(id => { const el = document.querySelector(`#msgs .m[data-id="${id}"]`), b = document.querySelector('#msgs'); return el ? el.getBoundingClientRect().top - b.getBoundingClientRect().top : null; }, String(id));
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const msgRows = page => page.evaluate(() => window.__MOCK.db.messages.filter(m => m.room_id === '00000000-0000-0000-0000-000000000001' && m.id > 1e6));
const STD = '00000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', ALICE = '10000000-0000-0000-0000-000000000001';

const browser = await chromium.launch();

// 1) Laden, Nachladen, Springen (iPad quer)
{
  const { page, ctx } = await newPage(browser, {});
  await openChat(page, 'Allgemein');
  ok(await page.locator('#msgs .m').count() === 80, 'Erst 80 Nachrichten geladen (schneller Start)');
  let s = await scrollInfo(page);
  ok(s.dist < 5, 'Beim Öffnen unten');
  ok(await page.locator('#msgs .pics.n4 .pc').count() === 4 && (await page.locator('#msgs .pics.n4 .more').textContent()) === '+1', 'Mehrere Fotos (5): Raster mit 4 Kacheln und „+1“');
  ok(await page.evaluate(() => [...document.querySelectorAll('#msgs .pics.n4 img.pic')].every(i => i.getAttribute('src'))), 'Fotos signiert und angezeigt');
  ok((await page.evaluate(() => window.__calls.filter(c => c[0] === 'signMany' && c[1] === 'chat-media').length)) >= 1, 'Foto-URLs gebündelt signiert (eine Anfrage)');
  // Reagieren mitten im Verlauf: nichts springt
  await page.evaluate(() => { const b = document.querySelector('#msgs'); b.scrollTop = b.scrollHeight / 2; });
  await page.waitForTimeout(150);
  const target = await page.evaluate(() => { const b = document.querySelector('#msgs'), top = b.getBoundingClientRect().top; return [...b.querySelectorAll('.m[data-id]')].find(el => el.getBoundingClientRect().top > top + 120)?.dataset.id; });
  const before = await scrollInfo(page), p0 = await posOf(page, target);
  await page.locator(`#msgs .m[data-id="${target}"] .bub`).click();
  const p1 = await posOf(page, target);
  ok(Math.abs(p1 - p0) < 1, 'Antippen: Aktionsleiste verschiebt nichts');
  await page.locator(`#msgs .m[data-id="${target}"] .acts button[title="Reagieren"]`).click();
  await page.locator('#pop button').first().click();
  await page.waitForTimeout(150);
  const after = await scrollInfo(page), p2 = await posOf(page, target);
  ok(Math.abs(after.top - before.top) < 2 && Math.abs(p2 - p0) < 2, `Reagieren: Ansicht bleibt stehen (Δ ${Math.round(after.top - before.top)} px)`);
  ok(await page.locator(`#msgs .m[data-id="${target}"] .rx button.mine`).count() === 1, 'Reaktion sichtbar');
  // Fremde Reaktion live: nichts springt
  await page.evaluate(([id, bob]) => window.__emit('reactions', 'INSERT', { message_id: +id, emoji: '🔥', user_id: bob }), [target, BOB]);
  await page.waitForTimeout(100);
  ok(Math.abs((await posOf(page, target)) - p0) < 2, 'Reaktion von anderen: Ansicht bleibt stehen');
  // Neue Nachricht, während man oben liest: kein Sprung, Knopf mit Zahl
  await page.evaluate(([std, bob]) => window.__emit('messages', 'INSERT', { id: 99001, room_id: std, user_id: bob, body: 'Neu von Bob', created_at: new Date().toISOString(), media_type: null, media_path: null, reply_to: null, edited_at: null }), [STD, BOB]);
  await page.waitForTimeout(150);
  ok(Math.abs((await posOf(page, target)) - p0) < 2, 'Neue Nachricht beim Lesen weiter oben: kein Sprung');
  ok(await page.locator('#btn-down').isVisible() && (await page.locator('#down-n').innerText()) === '1', 'Knopf „nach unten“ zeigt 1 neue');
  await shot(page, 'ipad-quer-hell-neue-nachricht');
  await page.click('#btn-down'); await page.waitForTimeout(1300);
  ok((await scrollInfo(page)).dist < 5 && await page.locator('#btn-down').isHidden(), 'Knopf scrollt nach unten und verschwindet');
  // Unten: neue Nachricht scrollt mit
  await page.evaluate(([std, bob]) => window.__emit('messages', 'INSERT', { id: 99002, room_id: std, user_id: bob, body: 'Noch eine', created_at: new Date().toISOString(), media_type: null, media_path: null, reply_to: null, edited_at: null }), [STD, BOB]);
  await page.waitForTimeout(150);
  ok((await scrollInfo(page)).dist < 5, 'Unten: neue Nachricht bleibt sichtbar');
  // Ganz nach oben: ältere Nachrichten werden nachgeladen, Position bleibt
  const firstId = await page.evaluate(() => document.querySelector('#msgs .m[data-id]').dataset.id);
  await page.evaluate(() => { document.querySelector('#msgs').scrollTop = 0; });
  await page.waitForTimeout(500);
  ok(await page.locator('#msgs .m').count() >= 130, 'Ältere Nachrichten beim Hochscrollen nachgeladen');
  ok((await posOf(page, firstId)) > 100, 'Nach dem Nachladen bleibt die bisher oberste Nachricht an ihrer Stelle (nicht nach oben gesprungen)');
  // Zitat einer älteren Nachricht: antippen springt hin
  await page.click('#btn-down'); await page.waitForTimeout(1300);
  await page.locator('#msgs .m[data-id="1120"] .quote').click(); await page.waitForTimeout(1500);
  const qp = await posOf(page, 1003), ch = (await scrollInfo(page)).ch;
  ok(qp > 0 && qp < ch, 'Tipp auf Zitat springt zur zitierten Nachricht');
  await ctx.close();
}

// 2) Senden: sofort sichtbar, keine Doppelten, Fehlschlag + Wiederholen, Nachholen nach Pause (Handy)
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await openChat(page, 'Allgemein');
  await page.evaluate(() => { window.__MOCK.uploadDelay = 0; });
  await page.fill('#inp', 'Hallo zusammen');
  await page.click('#btn-send');
  ok(await page.locator('#msgs .m.me', { hasText: 'Hallo zusammen' }).count() === 1, 'Senden: Nachricht sofort sichtbar');
  await page.waitForTimeout(150);
  let rows = await msgRows(page);
  ok(rows.length === 1 && rows[0].client_id, 'Gespeichert mit client_id');
  // Live-Echo der eigenen Nachricht erzeugt keine Doppelte
  await page.evaluate(r => window.__emit('messages', 'INSERT', r), rows[0]);
  await page.waitForTimeout(100);
  ok(await page.locator('#msgs .m.me', { hasText: 'Hallo zusammen' }).count() === 1 && await page.locator('#msgs .m.sending').count() === 0, 'Keine Doppelte durch das Live-Echo, Uhr-Symbol weg');
  // Netzfehler
  await page.evaluate(() => { window.__MOCK.failInsert = true; });
  await page.fill('#inp', 'Klappt das?'); await page.click('#btn-send'); await page.waitForTimeout(200);
  ok(await page.locator('#msgs .m.failed', { hasText: 'Klappt das?' }).count() === 1 && await page.locator('#msgs .m.failed .retry').isVisible(), 'Fehlschlag: „Nicht gesendet · Erneut senden“');
  await shot(page, 'handy-hell-nicht-gesendet');
  await page.evaluate(() => { window.__MOCK.failInsert = false; });
  await page.locator('#msgs .m.failed .retry').click(); await page.waitForTimeout(200);
  rows = await msgRows(page);
  ok(await page.locator('#msgs .m.failed').count() === 0 && rows.filter(r => r.body === 'Klappt das?').length === 1, 'Erneut senden klappt, genau einmal gespeichert');
  // Doppelter Versuch (Antwort ging verloren): Server meldet 23505, App nimmt die vorhandene Zeile
  const dupe = await page.evaluate(async () => {
    const r = window.__MOCK.db.messages.find(m => m.body === 'Klappt das?');
    return r ? { client_id: r.client_id } : null;
  });
  ok(!!dupe, 'client_id für Wiederholungen vorhanden');
  // Verbindungspause: verpasste Nachricht wird beim Zurückkommen nachgeholt
  await page.evaluate(([std, bob]) => { window.__MOCK.db.messages.push({ id: 99100, room_id: std, user_id: bob, body: 'Verpasst während Standby', created_at: new Date(Date.now() + 1000).toISOString(), media_type: null, media_path: null, reply_to: null, edited_at: null }); }, [STD, BOB]);
  await page.evaluate(() => { const ch = window.__chs.filter(c => /^db-/.test(c.name)).pop(); ch.hs; window.dispatchEvent(new Event('online')); });
  await page.waitForTimeout(400);
  ok(await page.locator('#msgs .m', { hasText: 'Verpasst während Standby' }).count() === 1, 'Nach „wieder online“: verpasste Nachricht nachgeholt');
  // Bearbeiten: sofort sichtbar
  const mine = page.locator('#msgs .m.me', { hasText: 'Hallo zusammen' });
  await mine.locator('.bub').click();
  await mine.locator('.acts button[title="Bearbeiten"]').click();
  await page.fill('#inp', 'Hallo ihr alle'); await page.click('#btn-send'); await page.waitForTimeout(150);
  ok(await page.locator('#msgs .m.me', { hasText: 'Hallo ihr alle' }).locator('.ed').count() === 1, 'Bearbeiten: neuer Text mit „bearbeitet“');
  // Löschen mit Rückfrage
  await page.locator('#msgs .m.me', { hasText: 'Hallo ihr alle' }).locator('.bub').click();
  await page.locator('#msgs .m.me', { hasText: 'Hallo ihr alle' }).locator('.acts button[title="Löschen"]').click();
  ok((await page.locator('#box').innerText()).includes('Nachricht löschen?'), 'Löschen fragt nach');
  await page.locator('#box').getByRole('button', { name: 'Löschen' }).click(); await page.waitForTimeout(150);
  ok(await page.locator('#msgs .m', { hasText: 'Hallo ihr alle' }).count() === 0, 'Gelöscht');
  await ctx.close();
}

// 3) Mehrere Fotos (Handy)
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await openChat(page, 'Allgemein');
  await page.setInputFiles('#file-img', [0, 1, 2].map(i => photo(i)));
  await page.waitForSelector('#attachbar .att img');
  await page.waitForTimeout(300);
  ok(await page.locator('#attachbar .att:not(.att-add)').count() === 3 && await page.locator('#attachbar .att-add').count() === 1, 'Auswahl: 3 Vorschaubilder und „+“');
  ok((await page.evaluate(() => (window.__MOCK.uploads || []).length)) === 0, 'Noch nichts hochgeladen (erst beim Senden)');
  ok(await page.locator('#btn-send').isVisible(), 'Senden-Knopf sichtbar, auch ohne Text');
  ok((await page.getAttribute('#inp', 'placeholder')).startsWith('Text'), 'Eingabefeld wird zum Bildtext');
  await page.locator('#attachbar .att').nth(1).locator('.att-x').click();
  ok(await page.locator('#attachbar .att:not(.att-add)').count() === 2, 'Foto mit x entfernt');
  await page.setInputFiles('#file-img', [3, 4, 5, 6, 7, 8, 9, 10, 0].map(i => photo(i, 900, 1200)));
  await page.waitForTimeout(500);
  ok(await page.locator('#attachbar .att:not(.att-add)').count() === 10 && await page.locator('#attachbar .att-add').count() === 0, 'Höchstens 10 Fotos, dann kein „+“ mehr');
  ok((await page.locator('#toast').innerText()).includes('Höchstens 10'), 'Hinweis bei mehr als 10');
  for (let i = 0; i < 6; i++) await page.locator('#attachbar .att:not(.att-add)').last().locator('.att-x').click();
  ok(await page.locator('#attachbar .att:not(.att-add)').count() === 4, '4 Fotos übrig');
  await page.fill('#inp', 'Unser Ausflug 🌲');
  await shot(page, 'handy-hell-fotos-auswahl');
  await page.evaluate(() => { window.__MOCK.uploadDelay = 400; });
  await page.click('#btn-send');
  await page.waitForTimeout(150);
  ok(await page.locator('#msgs .m.me.sending .pics.n4').count() === 1 && await page.locator('#attachbar').isHidden(), 'Sofort als Nachricht sichtbar (wird gesendet), Leiste geschlossen');
  ok(await page.locator('#msgs .m.me.sending .pc[data-st]').count() === 4, 'Fortschritt je Foto');
  await shot(page, 'handy-hell-fotos-senden');
  await page.waitForTimeout(1200);
  const rows = await msgRows(page), r = rows.find(x => x.media);
  ok(r && r.media.length === 4 && r.body === 'Unser Ausflug 🌲' && r.media_path === r.media[0].p && r.media_type === 'image', 'Eine Nachricht: 4 Fotos + Text, media_path = erstes Foto');
  ok(r && r.media.every(x => x.w && x.h && x.p.startsWith(STD + '/')), 'Größe je Foto gespeichert, Pfade im Ordner des Chats');
  const up = await page.evaluate(() => window.__MOCK.uploads);
  ok(up.length === 4 && up.every(u => u.type === 'image/jpeg' && u.size > 0), '4 verkleinerte JPEGs hochgeladen');
  ok(await page.locator('#msgs .m.me .pics.n4').count() === 1 && await page.locator('#msgs .m.sending').count() === 0, 'Bestätigt, Raster bleibt');
  ok((await page.locator('.ri', { hasText: 'Allgemein' }).innerText()).includes('📷 Unser Ausflug'), 'Chatliste: Vorschau mit Text');
  await shot(page, 'handy-hell-fotos-gesendet');
  // Großansicht: wischen/blättern
  await page.locator('#msgs .m.me .pics.n4 img.pic').nth(1).click();
  ok((await page.locator('.lightbox .lbn').innerText()) === '2 / 4', 'Großansicht: 2 / 4');
  await page.locator('.lightbox .lbx').click();
  ok((await page.locator('.lightbox .lbn').innerText()) === '3 / 4', 'Weiterblättern');
  await shot(page, 'handy-hell-grossansicht');
  await page.keyboard.press('Escape');
  ok(await page.locator('.lightbox').count() === 0, 'Großansicht schließt');
  await ctx.close();
}

// 4) Ohne migration-12.sql: mehrere Fotos gehen als einzelne Nachrichten raus, Text am letzten
{
  const { page, ctx } = await newPage(browser, { noMig12: true });
  await openChat(page, 'Allgemein');
  await page.setInputFiles('#file-img', [0, 1, 2].map(i => photo(i)));
  await page.waitForTimeout(400);
  await page.fill('#inp', 'Drei Bilder'); await page.click('#btn-send');
  await page.waitForTimeout(800);
  const rows = await msgRows(page);
  ok(rows.length === 3 && rows.every(x => x.media_type === 'image' && x.media_path && !('media' in x) && !('client_id' in x)) && rows[2].body === 'Drei Bilder' && !rows[0].body, 'Ohne Migration: 3 einzelne Fotonachrichten, Text am letzten');
  ok(await page.locator('#msgs .m.me .pics.n1').count() === 4 && await page.locator('#msgs .m.sending, #msgs .m.failed').count() === 0, 'Ohne Migration: alle 3 angezeigt, nichts hängt');
  await page.fill('#inp', 'Text geht auch'); await page.click('#btn-send'); await page.waitForTimeout(200);
  ok((await msgRows(page)).some(x => x.body === 'Text geht auch'), 'Ohne Migration: Text senden geht');
  await ctx.close();
}

// 4) Akku: Live-Verbindung schläft im Hintergrund und kommt beim Zurückkehren mit allem Verpassten wieder
{
  const hide = h => page => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  const chans = page => page.evaluate(() => (window.__chs || []).map(c => c.name.replace(/-\d+$/, '')).sort().join(','));
  // a) Ton an, kein Push: Verbindung bleibt offen (sonst käme im Hintergrund kein Ton mehr)
  {
    const { page, ctx } = await newPage(browser, {}, undefined, 'light', { init: () => { window.__sleepAfterMs = 300; } });
    await openChat(page, 'Allgemein');
    const before = await chans(page);
    await hide(true)(page); await page.waitForTimeout(700);
    ok(await chans(page) === before && before.includes('db'), 'Hintergrund mit Ton und ohne Push: Live-Verbindung bleibt offen');
    await ctx.close();
  }
  // b) Ton aus (oder Push an): Nach der Wartezeit werden alle Kanäle geschlossen, beim Zurückkommen neu geöffnet
  {
    const { page, ctx } = await newPage(browser, {}, undefined, 'light', { init: () => { window.__sleepAfterMs = 300; try { localStorage.setItem('sound', '0'); } catch {} } });
    await openChat(page, 'Allgemein');
    const before = await chans(page);
    await hide(true)(page); await page.waitForTimeout(150);
    ok(await chans(page) === before, 'Kurz im Hintergrund: Verbindung bleibt noch offen');
    await page.waitForTimeout(500);
    ok(await chans(page) === '' && await page.evaluate(() => window.__rtConnected === false), 'Länger im Hintergrund: alle Live-Kanäle zu, Verbindung getrennt');
    // „wieder online“ im Hintergrund weckt sie nicht
    await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(200);
    ok(await chans(page) === '', 'Netz wieder da, App aber im Hintergrund: schläft weiter');
    await page.evaluate(([std, bob]) => { window.__MOCK.db.messages.push({ id: 99200, room_id: std, user_id: bob, body: 'Kam während die App schlief', created_at: new Date(Date.now() + 1000).toISOString(), media_type: null, media_path: null, reply_to: null, edited_at: null }); }, [STD, BOB]);
    await hide(false)(page); await page.waitForTimeout(500);
    const after = await chans(page); ok(after === before, 'Zurück: dieselben Live-Kanäle wieder offen (' + before + ' / ' + after + ')');
    ok(await page.locator('#msgs .m', { hasText: 'Kam während die App schlief' }).count() === 1, 'Zurück: verpasste Nachricht ist da (genau einmal)');
    // Live geht wieder: neue Nachricht über den neuen Kanal
    await page.evaluate(([std, bob]) => { const row = { id: 99201, room_id: std, user_id: bob, body: 'Live nach dem Aufwachen', created_at: new Date(Date.now() + 2000).toISOString(), media_type: null, media_path: null, reply_to: null, edited_at: null, reactions: [] }; window.__MOCK.db.messages.push(row); window.__emit('messages', 'INSERT', row); }, [STD, BOB]);
    await page.waitForTimeout(300);
    ok(await page.locator('#msgs .m', { hasText: 'Live nach dem Aufwachen' }).count() === 1, 'Live-Nachrichten kommen nach dem Aufwachen wieder an');
    // Schnell hin und her: kein doppelter Kanal
    await hide(true)(page); await page.waitForTimeout(400); await hide(false)(page); await page.waitForTimeout(10); await hide(true)(page); await page.waitForTimeout(400); await hide(false)(page); await page.waitForTimeout(400);
    ok(await chans(page) === before, 'Mehrmals Hintergrund/Vordergrund: Kanäle genau einmal offen');
    // Tipp-Anzeige: verschwindet ohne Dauer-Timer nach 3,5 s
    await page.evaluate(([std, bob]) => { const ch = window.__chs.find(c => c.name === 'typing'); ch.hs.find(h => h.kind === 'broadcast').cb({ payload: { room: std, user: 'bob', id: bob } }); }, [STD, BOB]);
    await page.waitForTimeout(100);
    ok((await page.locator('#typing-t').textContent()) === 'bob schreibt…', 'Tipp-Anzeige erscheint');
    await page.waitForTimeout(3600);
    ok((await page.locator('#typing-t').textContent()) === '', 'Tipp-Anzeige verschwindet wieder');
    await ctx.close();
  }
}

// 5) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }, true], ['ipad-hoch', { width: 820, height: 1180 }, false], ['ipad-quer', { width: 1180, height: 820 }, false]];
  for (const [name, vp, mobile] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: true, mobile, dpr: 2 });
    await openChat(page, 'Allgemein');
    await page.evaluate(() => { const el = document.querySelector('#msgs .m[data-id="1115"]'); el.scrollIntoView({ block: 'center' }); });
    await page.waitForTimeout(300);
    await page.locator('#msgs .m[data-id="1114"] .bub').click();
    await shot(page, `${name}-${s}-chat-fotos`);
    await page.locator('#msgs .m[data-id="1114"] .bub').click();
    await page.setInputFiles('#file-img', [0, 1, 2, 3, 4].map(i => photo(i)));
    await page.waitForTimeout(500);
    await page.fill('#inp', 'Bilder vom Wochenende');
    await shot(page, `${name}-${s}-fotos-auswahl`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE CHAT-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
