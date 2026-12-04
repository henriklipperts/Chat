// Headless-Smoke-Test für den Videos-Tab mit gemocktem supabase-js.  Aufruf:  node tests/smoke/videos.mjs [--shots <ordner>]
// Prüft: videos.js wird erst mit dem Tab geladen, Feed (Autoplay stumm, Ton an/aus, Wischen, nur aktuelles + nächstes Video geladen,
// Cache), Gefällt mir (auch Doppeltippen), Speichern, Kommentare mit Antworten, Raster Gespeichert/Meine, Abspieler, Teilen-Link
// (#video=<id>), Melden, eigenes Video löschen, Hochladen mit Verkleinern im Browser (MediaRecorder), Längenlimit, Sperre,
// Pause beim Tab-Wechsel, Admin-Bereich (Videos, Speicherwarnung).
// Die Testvideos (WebM) erzeugt der Test selbst im Browser, es werden keine Dateien oder Werkzeuge gebraucht.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8124';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

// ---------- Testvideos im Browser erzeugen (Canvas + Ton → MediaRecorder → WebM) ----------
async function makeVideo(w, h, sec, hue, bps = 600000) {
  const p = await browser.newPage();
  await p.goto('about:blank');
  const b64 = await p.evaluate(async ({ w, h, sec, hue, bps }) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const st = c.captureStream(30);
    const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination(); o.frequency.value = 330; o.connect(d); o.start();
    d.stream.getAudioTracks().forEach(t => st.addTrack(t));
    const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: bps }), ch = [];
    rec.ondataavailable = e => e.data.size && ch.push(e.data);
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, `hsl(${hue},70%,45%)`); gr.addColorStop(1, `hsl(${hue + 60},70%,25%)`);
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(w / 2 + Math.sin(t * 3) * w / 4, h / 2 + Math.cos(t * 2) * h / 5, Math.min(w, h) / 7, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.font = `bold ${Math.round(w / 9)}px sans-serif`; g.fillText(t.toFixed(1) + ' s', 20, h - 30);
      if (t < sec + 0.3) requestAnimationFrame(draw);
    };
    draw(); rec.start(250);
    await new Promise(r => setTimeout(r, sec * 1000));
    await new Promise(r => { rec.onstop = r; rec.stop(); });
    const buf = new Uint8Array(await new Blob(ch).arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, { w, h, sec, hue, bps });
  await p.close();
  return Buffer.from(b64, 'base64');
}
console.log('Erzeuge Testvideos…');
const [VID_A, VID_B, VID_UP, VID_LONG] = await Promise.all([makeVideo(360, 640, 2, 260), makeVideo(640, 360, 2, 20), makeVideo(480, 854, 3, 140, 6000000), makeVideo(180, 320, 33, 200)]);
const TMP = join(tmpdir(), 'vid-smoke'); mkdirSync(TMP, { recursive: true });
const UP = join(TMP, 'mein-clip.webm'), LONG = join(TMP, 'zu-lang.webm');
writeFileSync(UP, VID_UP); writeFileSync(LONG, VID_LONG);
// Vorschaubild (JPEG) für die Attrappe: einfarbiges SVG reicht dem Browser nicht als JPEG, also ein PNG-Platzhalter per Canvas
const POSTER_SVG = hue => `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,45%)"/><stop offset="1" stop-color="hsl(${hue + 60},70%,25%)"/></linearGradient></defs><rect width="360" height="640" fill="url(#g)"/><circle cx="180" cy="320" r="52" fill="rgba(255,255,255,.9)"/></svg>`;

// ---------- Testdaten ----------
function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001';
  const me = sc.me || ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: sc.banned ? iso(1e5) : null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARO, username: 'caro', color: 300, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const V = (n, user, desc, likes, land, ago) => ({ id: 'a' + n + '000000-0000-0000-0000-00000000000' + n, user_id: user, path: `${user}/v${n}.webm`, poster_path: `${user}/v${n}.jpg`,
    description: desc, duration: 2, width: land ? 640 : 360, height: land ? 360 : 640, created_at: iso(ago), size_bytes: 300000, _likes: likes });
  const videos = sc.empty ? [] : [
    V(1, BOB, 'Erster Schnee auf dem Schulhof ❄️ Wer kommt mit zur Schneeballschlacht nach der sechsten Stunde?', 12, false, 3e5),
    V(2, CARO, 'Physik-Experiment: Mentos + Cola', 3, true, 6e5),
    V(3, ALICE, 'Mein Hund kann jetzt Pfote geben', 7, false, 9e5),
    V(4, BOB, '', 0, false, 12e5),
  ];
  const likes = [], saves = [];
  videos.forEach(v => { for (let i = 0; i < v._likes; i++) likes.push({ video_id: v.id, user_id: 'x' + i }); delete v._likes; });
  if (videos[1]) saves.push({ video_id: videos[1].id, user_id: me, created_at: iso(1e5) });
  const comments = videos[0] ? [
    { id: 501, video_id: videos[0].id, user_id: CARO, parent_id: null, body: 'Bin dabei! 🙋‍♀️', created_at: iso(2e5) },
    { id: 502, video_id: videos[0].id, user_id: BOB, parent_id: 501, body: 'Treffpunkt am Fahrradständer', created_at: iso(1.5e5) },
    { id: 503, video_id: videos[0].id, user_id: ALICE, parent_id: null, body: 'Ich bring Handschuhe mit', created_at: iso(1e5) },
  ] : [];
  window.__calls = [];
  try { localStorage.setItem('tab', sc.tab || 'chats'); localStorage.removeItem('vid-seen'); if (sc.seen) localStorage.setItem('vid-seen', JSON.stringify(sc.seen)); } catch {}
  const db = { profiles, rooms: [{ id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null }],
    room_members: [{ room_id: STD, user_id: me, role: 'member', last_read: iso(0), joined_at: iso(3e9) }], messages: [], reactions: [], room_pins: [], sounds: [], sound_favorites: [],
    videos, video_likes: likes, video_saves: saves, video_comments: comments, video_reports: [] };
  const feed = () => db.videos.map(v => ({ ...v, like_count: db.video_likes.filter(l => l.video_id === v.id).length, comment_count: db.video_comments.filter(c => c.video_id === v.id).length,
    liked: db.video_likes.some(l => l.video_id === v.id && l.user_id === me), saved: db.video_saves.some(s => s.video_id === v.id && s.user_id === me),
    saved_at: db.video_saves.find(s => s.video_id === v.id && s.user_id === me)?.created_at || null }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  window.__MOCK = {
    me, banned: !!sc.banned, presence: {}, db,
    sign: (bucket, path) => bucket === 'videos' ? location.origin + '/__media/' + path : null,
    rpc: {
      is_site_admin: () => !!sc.admin,
      video_feed: () => feed(),
      video_quota: () => ({ used_bytes: sc.full ? 515e6 : 120e6, max_bytes: 524288000, max_file_bytes: 15728640 }),
      admin_stats: () => ({ users_total: 3, users_today: 0, users_7d: 1, active_24h: 2, active_7d: 3, banned: 0, messages_total: 120, messages_today: 4, messages_7d: 40, messages_text: 100, messages_image: 15, messages_audio: 5, reactions_total: 30, groups_public: 1, groups_private: 0, dms: 2, push_devices: 1,
        storage_bytes: { 'chat-media': 412e6, avatars: 3e6, sounds: 25e6, videos: 402e6 }, db_bytes: 31e6, daily: [], top_groups: [], generated_at: new Date().toISOString() }),
      admin_video_stats: () => ({ videos: db.videos.length, video_bytes: 402e6, likes: db.video_likes.length, comments: db.video_comments.length, open_reports: 1, limits: { max_total_bytes: 524288000 } }),
      admin_list_videos: a => {
        const items = db.videos.map(v => ({ ...v, username: profiles.find(p => p.id === v.user_id)?.username, likes: db.video_likes.filter(l => l.video_id === v.id).length,
          comments: db.video_comments.filter(c => c.video_id === v.id).length, open_reports: v.id === db.videos[1]?.id ? 1 : 0 }))
          .filter(v => !a.p_reported || v.open_reports).sort((x, y) => y.open_reports - x.open_reports);
        return { items, total: items.length };
      },
      admin_get_video_reports: () => [{ id: 1, reason: 'Spam', created_at: new Date().toISOString(), reporter: 'alice', comment_id: null }],
      admin_get_audit_log: () => ({ items: [], total: 0 }),
    },
  };
}

async function newPage(sc, vp, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  const media = [];
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.log('CONSOLE', m.text()); });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    if (p.startsWith('/__media/')) {
      media.push(p.slice(9));
      if (p.endsWith('.jpg')) { const n = Number((p.match(/v(\d)\.jpg/) || [])[1] || 1); return r.fulfill({ contentType: 'image/svg+xml', body: POSTER_SVG([260, 20, 140, 200][n - 1] || 90) }); }
      return r.fulfill({ contentType: 'video/webm', body: /v2\.webm/.test(p) ? VID_B : VID_A });
    }
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/' + (opts.hash || ''));
  await page.waitForSelector('#app:not(.hidden)');
  return { page, ctx, media };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const calls = (page, ...m) => page.evaluate(m => window.__calls.filter(c => m.every((x, i) => x == null || c[i] === x)), m);
const activeIdx = page => page.evaluate(() => { const f = document.querySelector('.vf-player .vf-feed') || document.querySelector('#vid > .vf-body .vf-feed'); return f ? Math.round(f.scrollTop / f.clientHeight) : -1; });
const activeVideo = (page, sel = '#vid > .vf-body') => page.evaluate(sel => {
  const f = document.querySelector(sel + ' .vf-feed'); const i = Math.round(f.scrollTop / f.clientHeight); const it = f.children[i];
  const v = it?.querySelector('video'); return { id: it?.dataset.id, has: !!v, paused: v ? v.paused : null, muted: v ? v.muted : null, time: v ? v.currentTime : 0, playing: it?.classList.contains('playing') };
}, sel);
async function swipe(page, dir = 1) {
  await page.evaluate(d => { const f = document.querySelector('.vf-player .vf-feed') || document.querySelector('#vid > .vf-body .vf-feed'); f.scrollBy({ top: d * f.clientHeight }); }, dir);
  await page.waitForTimeout(900);
}

// ================= Handy, hell =================
{
  const { page, ctx, media } = await newPage({ seen: ['a1000000-0000-0000-0000-000000000001'] }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  ok(await page.locator('#tab-vid').isVisible(), 'Tab „Videos“ in der Tab-Leiste');
  ok(!(await page.evaluate(() => performance.getEntriesByType('resource').some(e => /\/videos\.(js|css)/.test(e.name)))), 'videos.js/videos.css erst beim Öffnen geladen');
  await page.click('#tab-vid');
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  ok(await page.evaluate(() => document.body.dataset.tab === 'vid' && document.querySelector('link[href="videos.css"]') != null), 'Tab offen, Stylesheet geladen');
  const order = await page.$$eval('#vid .vf-item[data-id]', els => els.map(e => e.dataset.id));
  ok(order.length === 4 && order[3] === 'a1000000-0000-0000-0000-000000000001', 'Zufällige Reihenfolge, schon gesehenes Video zuletzt');
  let a = await activeVideo(page);
  ok(a.has && !a.paused && a.muted, 'Erstes Video spielt automatisch, stumm');
  ok(await page.locator('.vf-item').first().evaluate(e => e.classList.contains('muted')), 'Stumm-Symbol sichtbar');
  ok(media.filter(m => m.endsWith('.webm')).length <= 2, 'Nur aktuelles und nächstes Video geladen (' + media.filter(m => m.endsWith('.webm')).length + ')');
  await page.waitForTimeout(1000);
  ok(media.filter(m => m.endsWith('.webm')).length === 2, 'Nächstes Video vorgeladen');
  ok(await page.evaluate(async () => (await (await caches.open('vid-media-v1')).keys()).length === 2), 'Videos im Cache gespeichert');
  await shot(page, 'videos-handy-hell-feed');

  // Ton an per Tippen
  await page.locator('.vf-item').first().locator('.vf-tap').click({ position: { x: 150, y: 300 } });
  await page.waitForTimeout(500);
  a = await activeVideo(page);
  ok(!a.muted && !a.paused, 'Tippen schaltet den Ton an');
  // Gefällt mir
  const first = page.locator('.vf-item').first();
  const likeTxt = async () => first.locator('.vf-rb[aria-label="Gefällt mir"] span').textContent();
  const before = Number(await likeTxt());
  await first.locator('.vf-rb[aria-label="Gefällt mir"]').click();
  await page.waitForTimeout(200);
  ok(Number(await likeTxt()) === before + 1 && (await calls(page, 'from', 'video_likes', 'insert')).length === 1, 'Gefällt mir: Zähler +1, gespeichert');
  await first.locator('.vf-rb[aria-label="Gefällt mir"]').click(); await page.waitForTimeout(200);
  ok(Number(await likeTxt()) === before && (await calls(page, 'from', 'video_likes', 'delete')).length === 1, 'Gefällt mir zurückgenommen');
  // Doppeltippen
  await first.locator('.vf-tap').dblclick({ position: { x: 200, y: 400 } });
  await page.waitForTimeout(300);
  ok(Number(await likeTxt()) === before + 1 && await first.locator('.vf-heart.pop').count() === 1, 'Doppeltippen: Herz und Gefällt mir');
  ok(!(await activeVideo(page)).muted, 'Doppeltippen schaltet den Ton nicht um');
  await shot(page, 'videos-handy-hell-like');

  // Wischen
  const id0 = (await activeVideo(page)).id;
  await swipe(page, 1);
  a = await activeVideo(page);
  ok(a.id !== id0 && a.has && !a.paused && !a.muted, 'Wischen: nächstes Video spielt (mit Ton, weil Ton an)');
  ok(await page.evaluate(id => { const v = document.querySelector(`.vf-item[data-id="${id}"] video`); return !v || v.paused; }, id0), 'Vorheriges Video angehalten');

  // Ton: Wischen schaltet nie um, nur kurzes Tippen ohne Bewegung; Zustand wird gemerkt; Lautsprecher-Knopf
  {
    const cur = () => page.locator(`.vf-item[data-id="${a.id}"]`);
    const box = await cur().locator('.vf-tap').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx, cy - 60, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(500);
    ok(!(await activeVideo(page)).muted, 'Wisch-Bewegung auf dem Video schaltet den Ton nicht um');
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();
    await page.waitForTimeout(500);
    ok(!(await activeVideo(page)).muted, 'Langes Drücken schaltet den Ton nicht um');
    // Tippen und sofort wischen: das angefangene Tippen wird verworfen
    await page.mouse.click(cx, cy);
    await page.evaluate(() => { const f = document.querySelector('#vid .vf-feed'); f.scrollBy({ top: 30 }); });
    await page.waitForTimeout(500);
    ok(!(await activeVideo(page)).muted, 'Tippen mit gleich folgendem Scrollen schaltet den Ton nicht um');
    await page.evaluate(() => { const f = document.querySelector('#vid .vf-feed'); f.scrollBy({ top: -30 }); }); await page.waitForTimeout(700);
    ok(await page.evaluate(() => localStorage.getItem('vid-sound')) === '1', 'Ton an wird gemerkt');
    ok(await cur().locator('.vf-snd').getAttribute('aria-label') === 'Ton aus', 'Lautsprecher-Knopf zeigt „Ton an“-Zustand');
    await cur().locator('.vf-snd').click(); await page.waitForTimeout(300);
    ok((await activeVideo(page)).muted && await page.evaluate(() => localStorage.getItem('vid-sound')) === '0', 'Lautsprecher-Knopf: stumm, gemerkt');
    await cur().locator('.vf-snd').click(); await page.waitForTimeout(300);
    ok(!(await activeVideo(page)).muted && await page.evaluate(() => localStorage.getItem('vid-sound')) === '1', 'Lautsprecher-Knopf: Ton wieder an');
    // Browser verweigert Ton (wie iOS ohne Berührung): Video läuft stumm, der Wunsch „Ton an“ bleibt
    await page.evaluate(() => {
      const orig = HTMLMediaElement.prototype.play; window.__allowSound = false;
      HTMLMediaElement.prototype.play = function () { if (!this.muted && !window.__allowSound) return Promise.reject(new DOMException('blockiert', 'NotAllowedError')); return orig.call(this); };
    });
    await swipe(page, 1);
    const b = await activeVideo(page);
    const bi = page.locator(`.vf-item[data-id="${b.id}"]`);
    ok(b.muted && !b.paused && await bi.evaluate(e => e.classList.contains('blocked')), 'Ton verweigert: Video läuft stumm, Knopf zeigt „Ton an“');
    ok(await page.evaluate(() => localStorage.getItem('vid-sound')) === '1', 'Ton verweigert: gemerkter Wunsch bleibt an (kein Rückfall auf stumm)');
    await page.evaluate(() => { window.__allowSound = true; });
    await bi.locator('.vf-snd').click(); await page.waitForTimeout(300);
    const b2 = await activeVideo(page);
    ok(!b2.muted && !(await bi.evaluate(e => e.classList.contains('blocked'))) && await page.evaluate(() => localStorage.getItem('vid-sound')) === '1', 'Ein Tippen auf den Knopf gibt Ton frei, Wunsch bleibt an');
    await swipe(page, -1);
    ok(!(await activeVideo(page)).muted, 'Zurückwischen: weiter mit Ton');
  }

  // Kommentare (am Video von bob mit Kommentaren, durch „gesehen“ an letzter Stelle)
  const c1 = page.locator('.vf-item[data-id="a1000000-0000-0000-0000-000000000001"]');
  await page.evaluate(() => { const f = document.querySelector('#vid .vf-feed'); f.scrollTop = f.children[3].offsetTop; });
  await page.waitForTimeout(900);
  await c1.locator('.vf-rb[aria-label="Kommentare"]').click();
  await page.waitForSelector('.vc-row');
  ok(await page.locator('.vc-row').count() === 3 && await page.locator('.vc-row.reply').count() === 1, 'Kommentare mit Antwort (eingerückt)');
  ok(await page.locator('.vc-row.me').count() === 1, 'Eigener Kommentar als eigene Blase');
  ok(await page.locator('.vc-tag').count() === 1, 'Ersteller markiert');
  await page.locator('.vc-row').first().locator('.vc-act', { hasText: 'Antworten' }).click();
  ok(await page.locator('.vc-reply:not(.hidden)').textContent().then(t => t.includes('caro')), 'Antworten: „Antwort an caro“');
  await page.fill('.vc-form textarea', 'Ich auch!');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const ins = await page.evaluate(() => window.__MOCK.db.video_comments.find(c => c.body === 'Ich auch!'));
  ok(ins && ins.parent_id === 501, 'Antwort gespeichert (parent_id)');
  ok(await page.locator('.vc-row').count() === 4 && (await page.locator('.box h3').textContent()).includes('4 Kommentare'), 'Liste und Zähler aktualisiert');
  await shot(page, 'videos-handy-hell-kommentare');
  // Eigenen Kommentar löschen (zweimal tippen)
  const mineRow = page.locator('.vc-row.me').first();
  await mineRow.locator('.vc-act', { hasText: 'Löschen' }).click();
  ok(await mineRow.locator('.vc-act.danger').textContent().then(t => /Wirklich|Mit Antworten/.test(t)), 'Löschen fragt nach');
  await mineRow.locator('.vc-act.danger').click(); await page.waitForTimeout(400);
  ok((await calls(page, 'from', 'video_comments', 'delete')).length === 1, 'Kommentar gelöscht');
  // Kommentar melden
  await page.locator('.vc-row:not(.me)').first().locator('.vc-act', { hasText: 'Melden' }).click();
  await page.locator('.vf-mbtn', { hasText: 'Spam' }).click(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__MOCK.db.video_reports.some(r => r.comment_id === 501 && r.reason === 'Spam')), 'Kommentar gemeldet');
  ok(await page.locator('#modal').evaluate(e => e.classList.contains('hidden')), 'Sheet geschlossen');
  await page.waitForTimeout(400);
  ok(Number(await c1.locator('.vf-rb[aria-label="Kommentare"] span').textContent()) === 3, 'Kommentarzähler im Feed aktualisiert');

  // Speichern
  await c1.locator('.vf-rb[aria-label="Speichern"]').click(); await page.waitForTimeout(300);
  ok(await c1.locator('.vf-rb[aria-label="Speichern"]').evaluate(e => e.classList.contains('on')), 'Gespeichert (Lesezeichen gefüllt)');
  ok(await page.locator('#toast').textContent() === 'Gespeichert', 'Hinweis „Gespeichert“');

  // Teilen-Link (kein navigator.share im Headless-Chromium → Zwischenablage)
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await c1.locator('.vf-rb[aria-label="Teilen"]').click(); await page.waitForTimeout(200);
  ok(await page.locator('.vf-mbtn', { hasText: 'In einen Chat senden' }).count() === 1, 'Teilen: In einen Chat senden angeboten');
  await page.locator('.vf-mbtn', { hasText: /Link kopieren|Teilen/ }).click(); await page.waitForTimeout(200);
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  ok(/#video=a\d000000-/.test(clip), 'Teilen: Link mit #video=<id>');

  // Tab-Wechsel hält an
  await page.click('#tab-chats'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => [...document.querySelectorAll('#vid video')].every(v => v.paused)), 'Tab-Wechsel: Video angehalten');
  await page.click('#tab-vid'); await page.waitForTimeout(800);
  ok(!(await activeVideo(page)).paused, 'Zurück im Tab: spielt weiter');

  // Gespeichert
  await page.click('.vf-seg button[data-k="mine"]');
  await page.waitForSelector('.vg-sub');
  await page.locator('.vg-sub button', { hasText: 'Gespeichert' }).click();
  await page.waitForSelector('.vg-cell');
  ok(await page.locator('.vg-cell').count() === 2, 'Gespeichert: 2 Videos im Raster');
  ok(await page.evaluate(() => [...document.querySelectorAll('#vid video')].length === 0), 'Feed beim Wechsel aufgeräumt');
  await shot(page, 'videos-handy-hell-gespeichert');
  await page.locator('.vg-cell').nth(1).click();
  await page.waitForSelector('.vf-player .vf-item.playing', { timeout: 8000 });
  ok(await page.locator('.vf-player .vf-item').count() === 2 && await activeIdx(page) === 1, 'Abspieler startet beim angetippten Video');
  await shot(page, 'videos-handy-hell-abspieler');
  await page.click('.vf-back'); await page.waitForTimeout(300);
  ok(await page.locator('.vf-player').count() === 0 && await page.locator('.vg-cell').count() === 2, 'Zurück zum Raster');

  // Meine
  await page.locator('.vg-sub button', { hasText: 'Meine Videos' }).click();
  await page.waitForSelector('.vg-info');
  ok((await page.locator('.vg-info').textContent()).includes('1 Video'), 'Meine: 1 Video');
  // Eigenes Video löschen
  await page.locator('.vg-cell').first().click();
  await page.waitForSelector('.vf-player .vf-item');
  await page.locator('.vf-player .vf-rb[aria-label="Mehr"]').click();
  ok(await page.locator('.vf-mbtn', { hasText: 'Video melden' }).count() === 0, 'Eigenes Video: kein Melden');
  await page.locator('.vf-mbtn', { hasText: 'Video löschen' }).click();
  await page.locator('.box .gold.danger-fill').click(); await page.waitForTimeout(500);
  ok(await page.evaluate(() => !window.__MOCK.db.videos.some(v => v.id.startsWith('a3'))), 'Eigenes Video gelöscht');
  const rm = await calls(page, 'remove', 'videos');
  ok(rm.length === 1 && rm[0][2].length === 2, 'Datei und Vorschaubild aus dem Speicher entfernt');
  ok(await page.locator('.vf-player').count() === 0 && (await page.locator('.vg-info').textContent()).includes('0 Videos'), 'Meine: jetzt 0 Videos');

  // Hochladen: zu lang
  await page.click('.vf-up');
  await page.waitForSelector('.vu-pick');
  ok(await page.locator('.vu-pick button', { hasText: 'Link einfügen' }).count() === 1, 'Plus: Link einfügen oder hochladen');
  await page.locator('.vu-pick button', { hasText: 'Video hochladen' }).click();
  await page.waitForSelector('.vu-pick button >> text=Aus Galerie wählen');
  ok((await page.locator('.box').textContent()).includes('Noch 386 MB von 500 MB'), 'Hochladen: freier Videospeicher angezeigt');
  await shot(page, 'videos-handy-hell-hochladen');
  let fc = page.waitForEvent('filechooser');
  await page.locator('.vu-pick button').first().click();
  await (await fc).setFiles(LONG);
  await page.waitForTimeout(1200);
  const lt = await page.locator('#toast').textContent();
  ok(/öchstens 30/.test(lt), 'Zu langes Video abgelehnt (' + lt + ')');
  // Hochladen: passt
  fc = page.waitForEvent('filechooser');
  await page.locator('.vu-pick button').first().click();
  await (await fc).setFiles(UP);
  await page.waitForSelector('.vu-prev');
  await page.fill('.vu-desc', 'Mein neues Video 🎬');
  ok((await page.locator('.vu-count').textContent()).startsWith('19 /') || (await page.locator('.vu-count').textContent()).startsWith('20 /'), 'Zeichenzähler');
  await shot(page, 'videos-handy-hell-hochladen-vorschau');
  await page.click('.box .gold');
  await page.waitForTimeout(1200);
  const st = await page.locator('.vu-status').textContent().catch(() => '');
  ok(/verkleinert/.test(st), 'Verkleinern läuft mit Fortschritt (' + st.trim() + ')');
  await shot(page, 'videos-handy-hell-verkleinern');
  await page.waitForFunction(() => (window.__MOCK.uploads || []).some(u => u.bucket === 'videos' && u.type === 'image/jpeg'), null, { timeout: 15000 });
  await page.waitForTimeout(600);
  const ups = await page.evaluate(() => window.__MOCK.uploads.filter(u => u.bucket === 'videos'));
  const vUp = ups.find(u => u.type !== 'image/jpeg');
  ok(vUp && /^10000000-0000-0000-0000-000000000001\/[0-9a-f-]+\.(webm|mp4)$/.test(vUp.path), 'Video in eigenen Ordner hochgeladen (' + vUp?.path.split('/')[1] + ', ' + vUp?.type + ')');
  ok(vUp && vUp.size < VID_UP.length, `Verkleinert: ${VID_UP.length} → ${vUp?.size} Bytes`);
  const row = await page.evaluate(() => window.__MOCK.db.videos.find(v => v.description === 'Mein neues Video 🎬'));
  ok(row && row.poster_path?.endsWith('.jpg') && row.duration > 2 && row.duration <= 4 && row.width === 480, 'Videozeile mit Vorschaubild, Länge und Größe angelegt');
  ok(await page.locator('.vg-cell').count() === 1 && (await page.locator('.vg-info').textContent()).includes('1 Video'), 'Danach unter „Meine“ sichtbar');
  await ctx.close();
}

// ================= Geteilter Link, dunkel, Handy =================
{
  const { page, ctx } = await newPage({ tab: 'chats' }, { width: 390, height: 844 }, 'dark', { touch: true, mobile: true, hash: '#video=a2000000-0000-0000-0000-000000000002' });
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  ok(await page.evaluate(() => document.body.dataset.tab) === 'vid', 'Link #video=…: Videos-Tab geöffnet');
  ok((await activeVideo(page)).id === 'a2000000-0000-0000-0000-000000000002', 'Link: geteiltes Video zuerst');
  ok(await page.locator('.vf-item').first().locator('.vf-frame').evaluate(e => e.classList.contains('land')), 'Querformat wird eingepasst, nicht beschnitten');
  ok(!(await page.evaluate(() => location.hash)), 'Hash entfernt');
  await shot(page, 'videos-handy-dunkel-quer');
  // Melden (fremdes Video)
  await page.locator('.vf-item').first().locator('.vf-rb[aria-label="Mehr"]').click();
  await page.locator('.vf-mbtn', { hasText: 'Video melden' }).click();
  await shot(page, 'videos-handy-dunkel-melden');
  await page.locator('.vf-mbtn', { hasText: 'Unangemessen' }).click(); await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__MOCK.db.video_reports.some(r => r.video_id.startsWith('a2') && !r.comment_id)), 'Video gemeldet');
  // Ende des Feeds
  for (let i = 0; i < 4; i++) await swipe(page, 1);
  ok(await page.locator('.vf-end').isVisible(), 'Ende: „Du hast alle Videos gesehen“');
  ok(await page.evaluate(() => [...document.querySelectorAll('#vid video')].every(v => v.paused)), 'Am Ende spielt nichts');
  await shot(page, 'videos-handy-dunkel-ende');
  await page.click('.vf-seg button[data-k="mine"]'); await page.waitForSelector('.vg-cell');
  await shot(page, 'videos-handy-dunkel-meine');
  await ctx.close();
}

// ================= Gesperrt =================
{
  const { page, ctx } = await newPage({ banned: true, tab: 'vid' }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  await page.locator('.vf-item').first().locator('.vf-rb[aria-label="Gefällt mir"]').click();
  ok((await page.locator('#toast').textContent()).includes('gesperrt') && (await calls(page, 'from', 'video_likes', 'insert')).length === 0, 'Gesperrt: kein Gefällt mir');
  await page.click('.vf-up'); await page.waitForTimeout(200);
  ok(await page.locator('#modal').evaluate(e => e.classList.contains('hidden')) && (await page.locator('#toast').textContent()).includes('gesperrt'), 'Gesperrt: kein Hochladen');
  await page.locator('.vf-item').first().locator('.vf-rb[aria-label="Kommentare"]').click();
  await page.waitForSelector('.vc-form');
  ok(await page.locator('.vc-form textarea').isDisabled(), 'Gesperrt: Kommentarfeld aus');
  await ctx.close();
}

// ================= Speicher voll =================
{
  const { page, ctx } = await newPage({ full: true, tab: 'vid' }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  await page.click('.vf-up'); await page.waitForSelector('.vu-pick');
  await page.locator('.vu-pick button', { hasText: 'Video hochladen' }).click(); await page.waitForTimeout(300);
  ok((await page.locator('.box').textContent()).includes('Speicher für Videos ist voll') && await page.locator('.vu-pick').count() === 0, 'Speicher voll: kein Hochladen, Hinweis');
  await shot(page, 'videos-handy-hell-speicher-voll');
  await ctx.close();
}

// ================= Keine Videos =================
{
  const { page, ctx } = await newPage({ empty: true, tab: 'vid' }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForSelector('.vf-empty');
  ok((await page.locator('.vf-empty').textContent()).includes('Noch keine Videos'), 'Leerer Feed mit Hinweis');
  await shot(page, 'videos-handy-hell-leer');
  await ctx.close();
}

// ================= iPad quer, Admin =================
{
  const { page, ctx } = await newPage({ admin: true, tab: 'vid' }, { width: 1180, height: 820 }, 'light');
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  const w = await page.locator('.vf-frame').first().evaluate(e => e.getBoundingClientRect().width);
  ok(w < 600, 'iPad quer: Video im Hochformat mittig (' + Math.round(w) + ' px breit)');
  ok(!(await page.evaluate(() => document.querySelector('#vid').scrollWidth > document.querySelector('#vid').clientWidth)), 'Kein seitliches Scrollen');
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(900);
  ok(await activeIdx(page) === 1, 'Pfeiltaste ↓: nächstes Video');
  await shot(page, 'videos-ipad-quer-hell-feed');
  // Fremdes Video als Admin löschen
  await page.locator('.vf-item[data-id^="a1"]').locator('.vf-rb[aria-label="Mehr"]').click();
  ok(await page.locator('.vf-mbtn', { hasText: 'Als Admin löschen' }).count() === 1, 'Admin: „Als Admin löschen“ im Menü');
  await page.keyboard.press('Escape');
  // Admin-Bereich
  await page.click('#tab-chats');
  await page.click('#btn-set'); await page.waitForTimeout(300);
  const adminRow = page.locator('text=Admin-Bereich').first();
  if (await adminRow.count()) {
    await adminRow.click();
    await page.waitForSelector('.adm-tiles');
    await page.waitForTimeout(400);
    const tileTxt = await page.locator('.adm-tile', { hasText: 'Speicher' }).first().textContent();
    ok(/Fast voll/.test(tileTxt) && await page.locator('.adm-tile.warn', { hasText: 'Speicher' }).count() === 1, 'Admin: Speicherwarnung ab 800 MB');
    ok(/Videos/.test(tileTxt), 'Admin: Speicher nach Bereichen inkl. Videos');
    await shot(page, 'videos-admin-uebersicht');
    await page.locator('.adm-tabs button', { hasText: 'Videos' }).click();
    await page.waitForSelector('.adm-vthumb');
    ok(await page.locator('.adm-li').count() === 1 && (await page.locator('.adm-li').textContent()).includes('gemeldet'), 'Admin: gemeldete Videos');
    await page.locator('.adm-li').first().click();
    await page.waitForSelector('.adm-video');
    ok((await page.locator('.box').textContent()).includes('Spam'), 'Admin: Meldung mit Grund');
    await shot(page, 'videos-admin-video');
  } else ok(false, 'Admin-Bereich nicht gefunden');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE VIDEO-SMOKE-TESTS BESTANDEN');
process.exit(fails ? 1 : 0);
