// Headless-Smoke-Test fürs Soundboard mit gemocktem supabase-js.  Aufruf:  node tests/smoke/sounds.mjs [--shots <ordner>]
// Prüft: Tab-Leiste (und dass sounds.js erst beim Öffnen geladen wird), Raster, Abspielen/Stoppen, Filter, Suche, Favoriten,
// Import (inkl. automatischem Kürzen), Aufnahme mit künstlichem Mikrofon, Details/Rechte, Sound im Chat senden und abspielen.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8123';   // localhost = sicherer Kontext (Mikrofon, crypto.randomUUID)
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

// WAV-Dateien für den Import (Ton, Mono, 16 kHz)
function wav(sec, rate = 16000) {
  const n = Math.round(sec * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 330) * 4000), 44 + i * 2);
  return b;
}
const TMP = join(tmpdir(), 'sb-smoke'); mkdirSync(TMP, { recursive: true });
const SHORT = join(TMP, 'Trompete_kurz.wav'), LONG = join(TMP, 'langes-lied.wav'), BAD = join(TMP, 'notiz.txt');
writeFileSync(SHORT, wav(2)); writeFileSync(LONG, wav(40)); writeFileSync(BAD, 'kein ton');

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002';
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: 'Lerne gerade', avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const S = (n, id, name, emoji, category, by, ms, ago) => ({ id: '5' + String(n).padStart(7, '0') + '-0000-0000-0000-000000000000', name, emoji, category, path: by + '/' + id + '.m4a', mime: 'audio/mp4', size_bytes: 30000, duration_ms: ms, created_by: by, created_at: iso(ago) });
  const sounds = sc.empty ? [] : [
    S(1, 'a', 'Trommelwirbel', '🥁', 'lustig', BOB, 2400, 1e5),
    S(2, 'b', 'Badum-tss', '😂', 'lustig', ALICE, 1300, 2e5),
    S(3, 'c', 'Frosch quakt', '🐸', 'meme', BOB, 900, 3e5),
    S(4, 'd', 'Applaus', '👏', 'effekte', BOB, 4100, 4e5),
    S(5, 'e', 'Hund bellt', '🐶', 'tiere', ALICE, 1800, 5e5),
    S(6, 'f', 'Gong zur Pause', '🔔', 'sonstiges', BOB, 3300, 6e5),
    S(7, 'g', 'Siegermusik mit einem sehr langen Namen', '🎺', 'musik', BOB, 12000, 7e5),
    S(8, 'h', 'Schon wieder Montag', '😴', 'sprueche', ALICE, 2100, 8e5),
  ];
  const messages = [
    { id: 1, room_id: STD, user_id: BOB, body: 'Hört euch das an:', created_at: iso(36e5), media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null },
    { id: 2, room_id: STD, user_id: BOB, body: 'Trommelwirbel', created_at: iso(35e5), media_path: null, media_type: 'sound', reply_to: null, edited_at: null, sound_id: sounds[0]?.id || null },
    { id: 3, room_id: STD, user_id: ALICE, body: 'Alter Witz', created_at: iso(34e5), media_path: null, media_type: 'sound', reply_to: null, edited_at: null, sound_id: null },
  ];
  window.__calls = [];
  try { if (sc.tab) localStorage.setItem('tab', sc.tab); else localStorage.removeItem('tab'); localStorage.removeItem('sb_filter'); } catch {}
  window.__MOCK = {
    me, banned: false, presence: { [BOB]: [{}] },
    db: { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [],
      sounds, sound_favorites: sc.empty ? [] : [{ user_id: ALICE, sound_id: sounds[2].id }] },
    rpc: { is_site_admin: () => !!sc.admin },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile, permissions: ['microphone'] });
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
  await page.waitForTimeout(250);
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const db = (page, t) => page.evaluate(t => window.__MOCK.db[t], t);
const toastText = page => page.locator('#toast').innerText();

// Künstliches Mikrofon (Chromium), damit die Aufnahme headless läuft
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });

// 1) Tab-Leiste, Raster, Abspielen, Filter, Suche, Favoriten
{
  const { page, ctx, requested } = await newPage(browser, {});
  ok(await page.locator('#tabbar').isVisible() && (await page.locator('#tabbar').innerText()).includes('Soundboard'), 'Tab-Leiste mit Chats und Soundboard');
  ok(await page.locator('#side').isVisible() && await page.locator('#sb').isHidden(), 'Start: Chats sichtbar, Soundboard nicht');
  ok(!requested.some(u => u.endsWith('/sounds.js')), 'sounds.js wird nicht vorab geladen');
  await page.click('#tab-sb');
  await page.waitForSelector('#sb .sbt');
  ok(requested.some(u => u.endsWith('/sounds.js')), 'sounds.js beim Öffnen des Tabs geladen');
  ok(await page.locator('#side').isHidden() && await page.locator('#main').isHidden(), 'Soundboard: Chatliste und Chat ausgeblendet');
  ok(await page.locator('#sb .sbt').count() === 8, 'Raster: alle 8 Sounds');
  ok(await page.evaluate(() => localStorage.getItem('tab')) === 'sb', 'Tab wird gemerkt');
  ok((await page.evaluate(() => window.__calls.filter(c => c[0] === 'signMany').length)) >= 1, 'Sound-URLs vorab geholt (iOS: Abspielen direkt im Tipp)');
  // Abspielen und Stoppen
  const t1 = page.locator('#sb .sbt', { hasText: 'Trommelwirbel' });
  await t1.locator('.sbt-play').click(); await page.waitForTimeout(150);
  ok(await t1.evaluate(e => e.classList.contains('playing')), 'Tippen spielt (Kachel markiert)');
  ok(await page.evaluate(() => [...document.querySelectorAll('audio')].length === 0), 'kein sichtbares Audio-Element nötig');
  await t1.locator('.sbt-play').click(); await page.waitForTimeout(100);
  ok(!(await t1.evaluate(e => e.classList.contains('playing'))), 'nochmal Tippen stoppt');
  await page.locator('#sb .sbt', { hasText: 'Applaus' }).locator('.sbt-play').click(); await page.waitForTimeout(100);
  await page.locator('#sb .sbt', { hasText: 'Frosch' }).locator('.sbt-play').click(); await page.waitForTimeout(100);
  ok(await page.locator('#sb .sbt.playing').count() === 1 && await page.locator('#sb .sbt.playing', { hasText: 'Frosch' }).count() === 1, 'immer nur ein Sound gleichzeitig');
  await page.waitForTimeout(1100);
  ok(await page.locator('#sb .sbt.playing').count() === 0, 'nach dem Ende nicht mehr markiert');
  await shot(page, 'ipad-quer-hell-soundboard');
  // Filter
  await page.locator('#sb .chip', { hasText: 'Favoriten' }).click();
  ok(await page.locator('#sb .sbt').count() === 1, 'Filter Favoriten');
  await page.locator('#sb .chip', { hasText: 'Meine' }).click();
  ok(await page.locator('#sb .sbt').count() === 3, 'Filter Meine');
  await page.locator('#sb .chip', { hasText: 'Lustig' }).click();
  ok(await page.locator('#sb .sbt').count() === 2, 'Filter Kategorie Lustig');
  await page.locator('#sb .chip', { hasText: 'Alle' }).click();
  await page.fill('#sb input[type=search]', 'hund');
  ok(await page.locator('#sb .sbt').count() === 1, 'Suche nach Name');
  await page.fill('#sb input[type=search]', 'bob');
  ok(await page.locator('#sb .sbt').count() === 5, 'Suche nach Ersteller');
  await page.fill('#sb input[type=search]', 'xyz');
  ok((await page.locator('#sb .sb-note').innerText()).includes('Nichts gefunden'), 'Suche ohne Treffer: Hinweis');
  await page.fill('#sb input[type=search]', '');
  // Favorit setzen
  await page.locator('#sb .sbt', { hasText: 'Applaus' }).locator('.sbt-fav').click(); await page.waitForTimeout(100);
  ok((await db(page, 'sound_favorites')).length === 2, 'Stern speichert Favorit');
  await page.locator('#sb .sbt', { hasText: 'Applaus' }).locator('.sbt-fav').click(); await page.waitForTimeout(100);
  ok((await db(page, 'sound_favorites')).length === 1, 'Stern nochmal: Favorit entfernt');
  // Details: fremder Sound ohne Bearbeiten, eigener mit
  await page.locator('#sb .sbt', { hasText: 'Trommelwirbel' }).locator('.sbt-more').click();
  ok((await page.locator('#box').innerText()).includes('von bob') && await page.locator('#box .leave').count() === 0, 'Fremder Sound: Details ohne Löschen');
  await page.keyboard.press('Escape');
  await page.locator('#sb .sbt', { hasText: 'Badum' }).locator('.sbt-more').click();
  ok(await page.locator('#box .leave').count() === 1 && await page.locator('#box input[type=text]').inputValue() === 'Badum-tss', 'Eigener Sound: Bearbeiten und Löschen');
  await page.fill('#box input[type=text]', 'Ba-dum-tss!');
  await page.locator('#box .sb-emo', { hasText: '🎉' }).click();
  await page.locator('#box .chip', { hasText: 'Meme' }).click();
  await page.locator('#box .sb-save').click(); await page.waitForTimeout(100);
  const s2 = (await db(page, 'sounds')).find(s => s.name === 'Ba-dum-tss!');
  ok(s2 && s2.emoji === '🎉' && s2.category === 'meme', 'Umbenennen, Emoji und Kategorie gespeichert');
  await page.locator('#sb .sbt', { hasText: 'Montag' }).locator('.sbt-more').click();
  await page.locator('#box .leave').click();
  ok((await page.locator('#box .leave').innerText()).includes('Wirklich'), 'Löschen fragt nach');
  await page.locator('#box .leave').click(); await page.waitForTimeout(100);
  ok(!(await db(page, 'sounds')).some(s => s.name === 'Schon wieder Montag') && await page.locator('#sb .sbt').count() === 7, 'Sound gelöscht');
  ok(await page.evaluate(() => window.__calls.some(c => c[0] === 'remove' && c[1] === 'sounds')), 'Datei im Speicher mitgelöscht');
  await ctx.close();
}

// 2) Neuer Sound: Import und Aufnahme
{
  const { page, ctx } = await newPage(browser, { tab: 'sb' });
  await page.waitForSelector('#sb .sbt');
  ok(await page.locator('#sb').isVisible(), 'Gemerkter Tab Soundboard nach Neuladen');
  await page.click('#sb .sb-head .icon');
  await page.waitForSelector('#box .sb-rec');
  ok(await page.locator('#box .sb-save').isDisabled(), 'Speichern erst nach Aufnahme/Datei möglich');
  // Aufnahme mit künstlichem Mikrofon
  await page.click('#box .sb-rec'); await page.waitForTimeout(1600);
  ok(await page.locator('#box .sb-rec.on').count() === 1, 'Aufnahme läuft');
  await page.click('#box .sb-rec'); await page.waitForSelector('#box .sb-prev:not(.hidden)', { timeout: 4000 }).catch(() => {});
  const recOk = await page.locator('#box .sb-prev:not(.hidden)').count() === 1;
  ok(recOk, 'Aufnahme beendet: Vorschau erscheint');
  if (recOk) ok(/0:0[12]/.test(await page.locator('#box .sb-prev').innerText()), 'Vorschau zeigt die Länge');
  await shot(page, 'ipad-quer-hell-aufnahme');
  // Import: falsches Format, kurze Datei, zu lange Datei
  await page.getByRole('button', { name: 'Datei importieren' }).click();
  await page.setInputFiles('#box input[type=file]', BAD);
  await page.waitForTimeout(200);
  ok((await page.locator('#box .sb-panel').innerText()).includes('Nur mp3'), 'Import: falsches Format abgelehnt');
  await page.setInputFiles('#box input[type=file]', SHORT);
  await page.waitForSelector('#box .sb-prev:not(.hidden)');
  ok((await page.locator('#box .sb-prev').innerText()).includes('0:02'), 'Import: Länge erkannt');
  ok(await page.locator('#box input[type=text]').inputValue() === 'Trompete kurz', 'Import: Name aus dem Dateinamen');
  await page.click('#box .sb-pplay'); await page.waitForTimeout(150);
  ok(await page.locator('#box .sb-pplay.playing').count() === 1, 'Vorschau spielt');
  await page.setInputFiles('#box input[type=file]', LONG);
  await page.waitForFunction(() => /gekürzt/.test(document.querySelector('#box .sb-prev')?.innerText || ''), null, { timeout: 8000 }).catch(() => {});
  const pv = await page.locator('#box .sb-prev').innerText();
  ok(pv.includes('0:30') && pv.includes('gekürzt'), 'Import: 40 s wird auf 30 s gekürzt');
  await page.fill('#box input[type=text]', 'Langes Lied');
  await page.locator('#box .chip', { hasText: 'Musik' }).click();
  await page.locator('#box .sb-emo', { hasText: '🎸' }).click();
  await shot(page, 'ipad-quer-hell-neu');
  await page.click('#box .sb-save'); await page.waitForTimeout(300);
  const up = await page.evaluate(() => window.__MOCK.uploads || []);
  const row = (await db(page, 'sounds')).find(s => s.name === 'Langes Lied');
  ok(up.length === 1 && up[0].bucket === 'sounds' && up[0].type === 'audio/wav' && up[0].size < 2 * 1024 * 1024 && /^1000.*\/[0-9a-f-]+\.wav$/.test(up[0].path), 'Upload in den eigenen Ordner, WAV unter 2 MB');
  ok(row && row.duration_ms === 30000 && row.category === 'musik' && row.emoji === '🎸' && row.mime === 'audio/wav', 'Sound-Zeile mit Länge, Kategorie, Emoji');
  ok(await page.locator('#modal').isHidden() && await page.locator('#sb .sbt', { hasText: 'Langes Lied' }).count() === 1, 'Neuer Sound erscheint im Raster');
  await ctx.close();
}

// 3) Sound im Chat senden und abspielen
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri', { hasText: 'Allgemein' }).click();
  await page.waitForSelector('#msgs .sndmsg');
  ok(await page.locator('#msgs .sndmsg').count() === 2, 'Sound-Nachrichten im Chat');
  ok((await page.locator('#msgs .sndmsg').nth(0).innerText()).includes('Trommelwirbel') && (await page.locator('#msgs .sndmsg').nth(0).innerText()).includes('0:02'), 'Sound-Nachricht mit Name und Länge');
  ok(await page.locator('#msgs .sndmsg').nth(1).isDisabled() && (await page.locator('#msgs .sndmsg').nth(1).innerText()).includes('gelöscht'), 'Gelöschter Sound: Nachricht bleibt, nicht abspielbar');
  await page.locator('#msgs .sndmsg').nth(0).click(); await page.waitForTimeout(150);
  ok(await page.locator('#msgs .sndmsg.playing').count() === 1, 'Sound-Nachricht spielt');
  ok(await page.locator('#msgs .m.sel').count() === 0, 'Tipp auf den Sound öffnet nicht das Nachrichtenmenü');
  await page.click('#btn-snd');
  await page.waitForSelector('#box .sb-li');
  ok((await page.locator('#box h3').innerText()) === 'Sound senden', 'Sound-Knopf öffnet die Auswahl');
  ok(await page.locator('#box .sb-li').count() === 1, 'Auswahl startet mit Favoriten');
  await page.locator('#box .chip', { hasText: 'Alle' }).click();
  ok(await page.locator('#box .sb-li').count() === 8, 'Auswahl: alle Sounds');
  await shot(page, 'ipad-quer-hell-auswahl');
  await page.locator('#box .sb-li', { hasText: 'Applaus' }).locator('.sb-send').click(); await page.waitForTimeout(200);
  const sent = (await db(page, 'messages')).find(m => m.media_type === 'sound' && m.body === 'Applaus');
  ok(sent && sent.sound_id && sent.room_id === '00000000-0000-0000-0000-000000000001', 'Gesendet: Nachricht mit sound_id');
  ok(await page.locator('#modal').isHidden() && await page.locator('#msgs .m.me .sndmsg', { hasText: 'Applaus' }).count() === 1, 'Gesendeter Sound erscheint im Chat');
  ok((await page.locator('.ri', { hasText: 'Allgemein' }).innerText()).includes('🔊 Applaus'), 'Chatliste: Vorschau „🔊 Name“');
  await page.click('#tab-sb'); await page.waitForSelector('#sb .sbt');
  await page.click('#tab-chats');
  ok(await page.locator('#chat').isVisible(), 'Zurück zu Chats: offener Chat bleibt');
  await shot(page, 'ipad-quer-hell-chat');
  await ctx.close();
}

// 4) Leeres Soundboard, gesperrtes Konto
{
  const { page, ctx } = await newPage(browser, { empty: true, tab: 'sb' });
  await page.waitForSelector('#sb .sb-note:not(.hidden)');
  ok((await page.locator('#sb .sb-note').innerText()).includes('Noch keine Sounds'), 'Leer: Hinweis zum ersten Sound');
  await page.evaluate(() => { document.body.classList.add('banned'); });
  await ctx.close();
}

// 5) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [name, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, { tab: 'sb' }, vp, scheme, { touch: true, mobile: name === 'handy' });
    await page.waitForSelector('#sb .sbt');
    await page.locator('#sb .sbt', { hasText: 'Applaus' }).locator('.sbt-play').click(); await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS, `${name}-${s}-soundboard.png`) });
    await page.click('#sb .sb-head .icon'); await page.waitForSelector('#box .sb-rec');
    await page.getByRole('button', { name: 'Datei importieren' }).click();
    await page.setInputFiles('#box input[type=file]', SHORT); await page.waitForSelector('#box .sb-prev:not(.hidden)');
    await shot(page, `${name}-${s}-neu`);
    await page.keyboard.press('Escape');
    await page.click('#tab-chats');
    await page.locator('.ri', { hasText: 'Allgemein' }).click(); await page.waitForSelector('#msgs .sndmsg');
    await page.click('#btn-snd'); await page.waitForSelector('#box .sb-li');
    await shot(page, `${name}-${s}-auswahl`);
    await page.locator('#box .chip', { hasText: 'Alle' }).click();
    await page.locator('#box .sb-li', { hasText: 'Hund' }).locator('.sb-send').click(); await page.waitForTimeout(250);
    await shot(page, `${name}-${s}-chat`);
    if (name === 'handy') { await page.click('#btn-back'); await page.waitForTimeout(300); await shot(page, `${name}-${s}-chatliste`); }
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SOUNDBOARD-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
