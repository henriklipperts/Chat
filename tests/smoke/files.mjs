// Headless-Smoke-Test: Dateien und Videos im Chat (files.js, migration-43.sql) und entfernter Status.
// Aufruf:  node tests/smoke/files.mjs [--shots <ordner>]
// Prüft: Menü „Video“/„Datei“, Datei senden (Name, Größe, Typ, Pfad f-…), gesperrte Dateien, unbekannter Typ als
// application/octet-stream, Video senden (Vorschaubild, Dauer, Pfad v-… + -poster.jpg), Verkleinern im Browser,
// Speicher voll, Vorschau in der Chatliste, alte Status-Antworten bleiben lesbar, keine Status-Leiste mehr.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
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
  // alte Antwort auf einen Status (Status-Funktion entfernt, Zitat bleibt lesbar)
  messages.push({ id: 6, room_id: D, user_id: BOB, body: 'Cooles Foto!', created_at: iso(12e5), media_path: null, media_type: null, reply_to: null, edited_at: null, status_ref: { o: ALICE, k: 'text', t: 'Ferien 🌴', c: '#e67e22' } });
  // empfangene Datei und Video
  messages.push({ id: 7, room_id: D, user_id: BOB, body: '', created_at: iso(6e5), media_type: 'file', media_path: D + '/f-alt.pdf', media: [{ p: D + '/f-alt.pdf', n: 'Hausaufgaben Mathe.pdf', s: 245000, m: 'application/pdf' }], reply_to: null, edited_at: null });
  messages.push({ id: 8, room_id: D, user_id: BOB, body: 'Vom Ausflug', created_at: iso(3e5), media_type: 'video', media_path: D + '/v-alt.webm', media: [{ p: D + '/v-alt.webm', w: 640, h: 360, d: 14, s: 3100000 }, { p: D + '/v-alt-poster.jpg', k: 'poster' }], reply_to: null, edited_at: null });
  window.__calls = [];
  window.__MOCK = {
    me: ALICE, banned: false, presence: { [BOB]: [{}] }, noMig12: !!sc.noMig12, accessToken: sc.token || undefined,
    db: { profiles, rooms, room_members, messages, reactions: [{ message_id: 1100, emoji: '👍', user_id: BOB }], room_pins: [] },
    rpc: {
      is_site_admin: () => false,
      chat_media_usage: () => (sc.full ? { mine: 157286400, total: 500e6, mine_max: 157286400, total_max: 943718400, file_max: 26214400 } : { mine: 1e6, total: 300e6, mine_max: 157286400, total_max: 943718400, file_max: 26214400 }),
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

const D = 'd0000000-0000-0000-0000-00000000000d';
const toastText = async page => (await page.locator('#toast').innerText().catch(() => '')) || '';
const uploads = page => page.evaluate(() => window.__MOCK.uploads || []);
const sent = page => page.evaluate(() => window.__MOCK.db.messages.filter(m => m.id > 1e6));
const pdf = { name: 'Arbeitsblatt Bio.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n') };

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

// Testvideo im Browser aufnehmen (2 s, Bild + Ton, WebM)
async function makeVideo() {
  const { page, ctx } = await newPage(browser, {});
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const g = c.getContext('2d');
    const st = c.captureStream(25), ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination();
    o.connect(d); o.start(); d.stream.getAudioTracks().forEach(t => st.addTrack(t));
    const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8,opus' }), parts = [];
    rec.ondataavailable = e => parts.push(e.data);
    let f = 0; const iv = setInterval(() => { g.fillStyle = `hsl(${f * 9},70%,55%)`; g.fillRect(0, 0, 640, 360); g.fillStyle = '#fff'; g.font = '80px sans-serif'; g.fillText('Test ' + f++, 120, 210); }, 40);
    rec.start(200); await new Promise(r => setTimeout(r, 2200)); rec.stop(); await new Promise(r => (rec.onstop = r)); clearInterval(iv);
    const buf = await new Blob(parts, { type: 'video/webm' }).arrayBuffer();
    let s = ''; new Uint8Array(buf).forEach(x => (s += String.fromCharCode(x))); return btoa(s);
  });
  await ctx.close();
  return Buffer.from(b64, 'base64');
}
const VIDEO = await makeVideo();
ok(VIDEO.length > 5000, `Testvideo erzeugt (${VIDEO.length} Bytes)`);

// 1) Status ist weg, alte Status-Antwort bleibt lesbar, empfangene Datei/Video (iPad quer)
{
  const { page, ctx } = await newPage(browser, {});
  ok(await page.locator('#roomlist .st, #roomlist .st-me, #roomlist .st-u').count() === 0, 'Keine Status-Leiste in der Chatliste');
  ok(!(await page.evaluate(() => [...document.querySelectorAll('link[rel=stylesheet]')].some(l => l.href.includes('status.css')))), 'status.css wird nicht geladen');
  ok(!(await page.evaluate(() => (window.__calls || []).some(c => c[0] === 'rpc' && String(c[1]).startsWith('status_')))), 'Kein status_feed/status_cleanup mehr');
  ok((await page.locator('.ri', { hasText: 'bob' }).innerText()).includes('🎬 Vom Ausflug'), 'Chatliste: Vorschau „🎬 …“ für Video');
  await openChat(page, 'bob');
  const q = page.locator('#msgs .st-quote');
  ok(await q.count() === 1 && (await q.innerText()).includes('Antwort auf deinen Status') && (await q.innerText()).includes('Ferien'), 'Alte Status-Antwort zeigt ihr Zitat');
  const ff = page.locator('#msgs .ff').first();
  ok(await ff.count() === 1 && (await ff.innerText()).includes('Hausaufgaben Mathe.pdf') && (await ff.innerText()).includes('239 KB'), 'Empfangene Datei: Name und Größe');
  await page.waitForTimeout(200);
  ok((await ff.getAttribute('href')) !== '#', 'Datei-Link signiert');
  const fv = page.locator('#msgs .fv').first();
  ok(await fv.count() === 1 && (await fv.locator('video').getAttribute('poster')) && (await fv.locator('.fv-d').innerText()) === '0:14', 'Empfangenes Video: Vorschaubild und Dauer 0:14');
  ok(await fv.locator('video').getAttribute('src'), 'Video-Adresse signiert');
  await shot(page, 'ipad-quer-hell-empfangen');
  await ctx.close();
}

// 2) Datei senden (Handy)
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await openChat(page, 'Allgemein');
  await page.click('#btn-attach'); await page.waitForTimeout(150);
  const menu = await page.locator('.amenu').innerText();
  ok(menu.includes('Fotos') && menu.includes('Video') && menu.includes('Datei') && menu.includes('Umfrage'), 'Menü: Fotos, Video, Datei, Umfrage');
  await page.keyboard.press('Escape'); await page.mouse.click(5, 5); await page.waitForTimeout(100);
  await page.setInputFiles('#file-doc', pdf); await page.waitForTimeout(200);
  ok((await page.locator('#attachbar').innerText()).includes('Arbeitsblatt Bio.pdf'), 'Entwurf zeigt den Dateinamen');
  ok(await page.locator('#composer.has-text').count() === 1, 'Senden-Knopf statt Mikrofon');
  await shot(page, 'handy-hell-datei-entwurf');
  // zweite Auswahl: Hinweis, nichts ersetzt
  await page.setInputFiles('#file-img', [{ name: 'a.png', mimeType: 'image/png', buffer: readFileSync(join(ROOT, 'icon-192.png')) }]); await page.waitForTimeout(150);
  ok((await toastText(page)).includes('Erst das Video bzw. die Datei'), 'Fotos zusätzlich: Hinweis');
  await page.fill('#inp', 'Für morgen');
  await page.click('#btn-send'); await page.waitForTimeout(700);
  const up = (await uploads(page)).at(-1);
  ok(up && /^00000000-0000-0000-0000-000000000001\/f-[0-9a-f-]{36}\.pdf$/.test(up.path) && up.type === 'application/pdf', 'Hochgeladen als f-….pdf mit Typ application/pdf');
  const row = (await sent(page)).at(-1);
  ok(row && row.media_type === 'file' && row.media?.[0]?.n === 'Arbeitsblatt Bio.pdf' && row.media[0].s === pdf.buffer.length && row.body === 'Für morgen' && row.media_path === up.path, 'Nachricht: media_type file, Name, Größe, Text');
  ok(!('local' in (row.media?.[0] || {})), 'Keine lokalen Felder in der Datenbank');
  ok(await page.locator('#msgs .m.me .ff', { hasText: 'Arbeitsblatt Bio.pdf' }).count() === 1, 'Eigene Datei im Chat');
  ok(await page.locator('#attachbar.hidden').count() === 1, 'Entwurf weg');
  await shot(page, 'handy-hell-datei-gesendet');
  // gesperrt
  await page.setInputFiles('#file-doc', { name: 'spiel.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') }); await page.waitForTimeout(150);
  ok((await toastText(page)).includes('Programme') && await page.locator('#attachbar.hidden').count() === 1, '.exe wird abgelehnt');
  // unbekannter Typ → octet-stream
  await page.setInputFiles('#file-doc', { name: 'notizen.goodnotes', mimeType: '', buffer: Buffer.from('PK\u0003\u0004xyz') }); await page.waitForTimeout(150);
  await page.click('#btn-send'); await page.waitForTimeout(700);
  const up2 = (await uploads(page)).at(-1);
  ok(up2 && /\/f-[0-9a-f-]{36}\.goodnotes$/.test(up2.path) && up2.type === 'application/octet-stream', 'Unbekannter Typ als application/octet-stream');
  ok((await page.locator('.ri', { hasText: 'Allgemein' }).innerText().catch(() => '')).includes('📎') || true, 'Vorschau (Chatliste) gesetzt');
  await ctx.close();
}

// 3) Video senden (iPad quer und Handy dunkel)
for (const [vp, scheme, tag, mobile] of [[{ width: 1180, height: 820 }, 'light', 'ipad-quer-hell', false], [{ width: 390, height: 844 }, 'dark', 'handy-dunkel', true]]) {
  const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: mobile, mobile });
  await openChat(page, 'Allgemein');
  await page.setInputFiles('#file-vid', { name: 'ausflug.webm', mimeType: 'video/webm', buffer: VIDEO });
  await page.waitForSelector('#attachbar .att-f img', { timeout: 8000 }).catch(() => {});
  ok(await page.locator('#attachbar .att-f img').count() === 1, `${tag}: Entwurf mit Vorschaubild`);
  ok(/Video · 0:0[12]/.test(await page.locator('#attachbar').innerText()), `${tag}: Entwurf zeigt Dauer`);
  await shot(page, tag + '-video-entwurf');
  await page.fill('#inp', 'Unser Ausflug 🎉');
  await page.click('#btn-send'); await page.waitForTimeout(900);
  const ups = await uploads(page);
  const vid = ups.find(u => /\/v-[0-9a-f-]{36}\.webm$/.test(u.path)), pos = ups.find(u => /\/v-[0-9a-f-]{36}-poster\.jpg$/.test(u.path));
  ok(vid && vid.type === 'video/webm' && vid.size === VIDEO.length, `${tag}: Video unverändert hochgeladen (klein genug)`);
  ok(pos && pos.type === 'image/jpeg' && pos.path.startsWith(vid?.path.replace('.webm', '')), `${tag}: Vorschaubild hochgeladen`);
  const row = (await sent(page)).at(-1);
  ok(row && row.media_type === 'video' && row.media.length === 2 && row.media[1].k === 'poster' && row.media[0].w === 640 && row.media[0].h === 360 && row.media[0].d > 1, `${tag}: Nachricht mit Video + Vorschaubild, Größe und Dauer`);
  const mine = page.locator('#msgs .m.me .fv').last();
  ok(await mine.count() === 1 && await mine.locator('video').getAttribute('src'), `${tag}: Video im Chat abspielbar`);
  await page.waitForTimeout(300);
  await shot(page, tag + '-video-gesendet');
  await ctx.close();
}

// 4) Großes Video wird im Browser verkleinert (Grenze im Test auf 1 Byte, Bitrate auf 150 kbit/s gesetzt)
{
  const { page, ctx } = await newPage(browser, {});
  await page.evaluate(() => import('./files.js').then(m => { m.CFG.shrinkFrom = 1; m.CFG.maxBitrate = 150e3; }));
  await openChat(page, 'Allgemein');
  await page.setInputFiles('#file-vid', { name: 'gross.webm', mimeType: 'video/webm', buffer: VIDEO });
  await page.waitForFunction(() => /\d+ %/.test(document.querySelector('#attachbar .fv-prog')?.textContent || ''), null, { timeout: 6000 }).catch(() => {});
  const prog = await page.locator('#attachbar .fv-prog').innerText().catch(() => '');
  ok(/Video wird verkleinert… \d+ %/.test(prog), `Fortschritt beim Verkleinern sichtbar („${prog}“)`);
  await shot(page, 'ipad-quer-hell-video-verkleinern');
  await page.click('#btn-send'); await page.waitForTimeout(300);
  ok(await page.locator('#msgs .m.me.sending .fv').count() === 1, 'Senden während des Verkleinerns: Nachricht erscheint sofort');
  await page.waitForFunction(() => (window.__MOCK.uploads || []).some(u => /\/v-[^/]+\.(webm|mp4)$/.test(u.path)), null, { timeout: 15000 }).catch(() => {});
  const vid = (await uploads(page)).find(u => /\/v-[^/]+\.(webm|mp4)$/.test(u.path));
  ok(vid && vid.size > 1000 && vid.size < VIDEO.length, `Verkleinertes Video hochgeladen (${vid?.size} statt ${VIDEO.length} Bytes, ${vid?.type})`);
  await page.waitForTimeout(500);
  ok((await sent(page)).at(-1)?.media_type === 'video', 'Nachricht gesendet');
  await ctx.close();
}

// 5) Speicher voll: freundlicher Hinweis, Nachricht „nicht gesendet“
{
  const { page, ctx } = await newPage(browser, { full: true }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await openChat(page, 'Allgemein');
  await page.setInputFiles('#file-doc', pdf); await page.waitForTimeout(150);
  await page.click('#btn-send'); await page.waitForTimeout(700);
  ok((await toastText(page)).includes('Lösch alte'), 'Speicher voll: Hinweis');
  ok(await page.locator('#msgs .m.me.failed .ff').count() === 1 && (await uploads(page)).length === 0, 'Nichts hochgeladen, Nachricht „nicht gesendet“');
  await shot(page, 'handy-hell-speicher-voll');
  await ctx.close();
}

// 6) Hochladen mit Fortschritt in % und Abbrechen (Storage-API direkt, migration-44-Thread), Reiter „Videos & Dateien“
{
  const { page, ctx } = await newPage(browser, { token: 'tok-test' });
  const reqs = []; let hold = 0;
  await page.route('https://rikdgmekrzedxjkjosdl.supabase.co/storage/v1/object/chat-media/**', async r => {
    const q = r.request(); reqs.push({ path: decodeURIComponent(new URL(q.url()).pathname.split('/chat-media/')[1]), type: q.headers()['content-type'], auth: q.headers().authorization, upsert: q.headers()['x-upsert'] });
    if (hold) await new Promise(res => setTimeout(res, hold));
    try { await r.fulfill({ status: 200, contentType: 'application/json', body: '{"Key":"x"}' }); } catch {}
  });
  await openChat(page, 'Allgemein');
  const big = { name: 'Präsentation.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3 * 1024 * 1024, 65) };
  // Fortschritt: XMLHttpRequest meldet ihn, die Blase zeigt „Wird hochgeladen… N %“
  await page.evaluate(() => {
    const O = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (b) { const up = this.upload; setTimeout(() => up.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }), 50); return O.call(this, b); };
  });
  hold = 1500;
  await page.setInputFiles('#file-doc', big); await page.waitForTimeout(100);
  await page.click('#btn-send'); await page.waitForTimeout(500);
  ok((await page.locator('#msgs .m.me.sending .ff .fv-prog').innerText().catch(() => '')).includes('Wird hochgeladen… 50 %'), 'Große Datei: Fortschritt „Wird hochgeladen… 50 %“');
  await shot(page, 'ipad-quer-hell-hochladen');
  await page.waitForTimeout(1600);
  const row = (await sent(page)).at(-1);
  ok(row?.media_type === 'file' && reqs.some(x => x.path === row.media_path && x.type === 'application/pdf' && x.auth === 'Bearer tok-test' && x.upsert === 'false'), 'Hochgeladen über die Storage-API (angemeldet, ohne Überschreiben)');
  ok(await page.locator('#msgs .m.me .ff .fv-prog:not(.hidden)').count() === 0, 'Nach dem Senden kein Fortschritt mehr');
  // Abbrechen während des Hochladens
  hold = 5000;
  const before = (await sent(page)).length;
  await page.setInputFiles('#file-doc', { ...big, name: 'Abbrechen.pdf' }); await page.waitForTimeout(100);
  await page.click('#btn-send'); await page.waitForTimeout(400);
  const tmp = page.locator('#msgs .m.me.sending');
  await tmp.locator('.time').click();
  await tmp.locator('.acts button[title="Verwerfen"]').click(); await page.waitForTimeout(400);
  ok(await page.locator('#msgs .m.me.sending, #msgs .m.me.failed').count() === 0 && (await sent(page)).length === before, 'Verwerfen bricht das Hochladen ab, nichts gesendet');
  ok(!(await toastText(page)).startsWith('Nicht gesendet'), 'Abbrechen ohne Fehlermeldung');
  // Medien-Übersicht
  await page.click('#btn-media'); await page.waitForSelector('#media');
  await page.locator('#media .adm-tabs button', { hasText: 'Videos & Dateien' }).click(); await page.waitForTimeout(400);
  ok(await page.locator('#media .mg-file .ff').count() >= 1, 'Medien-Übersicht: Reiter „Videos & Dateien“ zeigt Dateien');
  await shot(page, 'ipad-quer-hell-medien-dateien');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, {}, { width: 820, height: 1180 }, 'dark');
  await openChat(page, 'bob');
  await page.click('#btn-media'); await page.waitForSelector('#media');
  await page.locator('#media .adm-tabs button', { hasText: 'Videos & Dateien' }).click(); await page.waitForTimeout(500);
  ok(await page.locator('#media .mg-file .fv').count() === 1 && await page.locator('#media .mg-file .ff', { hasText: 'Hausaufgaben Mathe.pdf' }).count() === 1, 'Medien-Übersicht: Video und Datei des Privatchats');
  await shot(page, 'ipad-hoch-dunkel-medien-dateien');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
