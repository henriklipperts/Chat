// Headless-Smoke-Test für die Einführungs-Touren (tour.js, tour-videos.js, migration-29.sql):  node tests/smoke/tour.mjs [--shots <ordner>]
// Prüft: Tour kommt nach dem Start einmal, führt durch die echte App (Videos-Tab, ＋, Link einfügen, Feld, Posten, Feed),
// Tippen aufs markierte Ziel geht weiter, Überspringen, „gesehen“ auf dem Server und im Gerät, nicht über einer Frage vom Admin,
// nicht während eines Anrufs, ohne migration-29.sql nur einmal je Gerät, „Nochmal ansehen“ in den Einstellungen.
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

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

const THUMB = (hue, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},75%,55%)"/><stop offset="1" stop-color="hsl(${hue + 50},70%,28%)"/></linearGradient></defs><rect width="360" height="640" fill="url(#g)"/><circle cx="180" cy="300" r="70" fill="rgba(255,255,255,.85)"/><text x="180" y="470" font-family="sans-serif" font-size="34" font-weight="700" fill="#fff" text-anchor="middle">${label}</text></svg>`;
// Player-Attrappe: zeigt ein Bild und meldet empfangene Befehle (postMessage) an die App-Seite zurück
const PLAYER = (name, hue) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,hsl(${hue},70%,50%),hsl(${hue + 60},70%,22%));color:#fff;font:700 26px sans-serif">
<div style="text-align:center">▶<br>${name}-Player<br><small style="font-weight:400;font-size:15px">(Test-Attrappe)</small></div>
<script>addEventListener('message', e => parent.postMessage({ fakePlayer: ${JSON.stringify(name)}, data: e.data }, '*'));
${name === 'TikTok' ? `// wie der echte TikTok-Player (developers.tiktok.com/docs/en/embed-player): meldet Bereit, Abspielen und Ende
const tt = (type, value) => parent.postMessage({ type, value, 'x-tiktok-player': true }, '*');
window.__end = () => tt('onStateChange', 0);
addEventListener('message', e => { if (e.data && e.data.type === 'play') setTimeout(() => tt('onStateChange', 1), 50); });
addEventListener('load', () => { tt('onPlayerReady'); setTimeout(() => tt('onStateChange', 1), 100); });` : ''}</script></body></html>`;

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const STD = '00000000-0000-0000-0000-000000000001';
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARO, username: 'caro', color: 300, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: DANA, username: 'dana', color: 200, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const L = (n, user, source, ext_id, ext_url, title, likes, agoMs, thumb) => ({ id: `e${n}000000-0000-0000-0000-00000000000${n}`, user_id: user, kind: 'link', source, ext_id, ext_url,
    ext_title: title, ext_thumb: thumb === undefined ? (source === 'youtube' ? `https://i.ytimg.com/vi/${ext_id}/hqdefault.jpg` : null) : thumb, path: null, poster_path: null,
    description: '', duration: null, width: null, height: null, created_at: iso(agoMs), size_bytes: 0, _likes: likes });
  let videos = [
    L(1, BOB, 'youtube', 'AbCdEfGhIjK', 'https://www.youtube.com/shorts/AbCdEfGhIjK', 'Wenn der Lehrer sagt: Nur noch eine Folie', 14, 2 * 36e5),
    L(2, CARO, 'tiktok', '7234567890123456789', 'https://www.tiktok.com/@caro.cool/video/7234567890123456789', 'Tanz-Challenge in der Pause', 3, 5 * 36e5, 'https://p16-sign.tiktokcdn.com/obj/test.jpeg'),
    L(3, DANA, 'instagram', 'C1a2B3c4D5e', 'https://www.instagram.com/reel/C1a2B3c4D5e/', null, 1, 30 * 36e5),
    L(4, BOB, 'youtube', 'ZyXwVuTsRqP', 'https://www.youtube.com/watch?v=ZyXwVuTsRqP', 'Alte Folge Physik', 0, 200 * 36e5),
  ];
  videos[0].description = 'Kennt ihr das? 😂';
  if (sc.noMig25) videos = videos.map(({ kind, source, ext_id, ext_url, ext_title, ext_thumb, ...v }) => ({ ...v, path: v.user_id + '/x.webm', duration: 3 }));
  const likes = [];
  videos.forEach(v => { for (let i = 0; i < v._likes; i++) likes.push({ video_id: v.id, user_id: 'x' + i }); delete v._likes; });
  const follows = sc.following ? [{ follower_id: me, followee_id: BOB, created_at: iso(1e6) }] : [];
  follows.push({ follower_id: CARO, followee_id: me, created_at: iso(1e5) }, { follower_id: DANA, followee_id: me, created_at: iso(2e5) });
  const notifs = [
    { id: 3, user_id: me, kind: 'like', video_id: 'e9000000-0000-0000-0000-000000000009', actor_ids: [CARO, DANA, BOB], actor_count: 3, comment_id: null, body: null, created_at: iso(9e5), updated_at: iso(6e4), read_at: null },
    { id: 2, user_id: me, kind: 'comment', video_id: 'e9000000-0000-0000-0000-000000000009', actor_ids: [BOB], actor_count: 1, comment_id: 77, body: 'Wie hast du das gemacht?', created_at: iso(3e5), updated_at: iso(3e5), read_at: null },
    { id: 1, user_id: me, kind: 'follow', video_id: null, actor_ids: [CARO, DANA], actor_count: 2, comment_id: null, body: null, created_at: iso(5e5), updated_at: iso(5e5), read_at: null },
    { id: 4, user_id: me, kind: 'new_video', video_id: videos[0].id, actor_ids: [BOB], actor_count: 1, comment_id: null, body: null, created_at: iso(2 * 36e5), updated_at: iso(2 * 36e5), read_at: sc.following ? null : iso(1) },
  ];
  // eigenes Video, damit die Mitteilungen ein Vorschaubild haben
  if (!sc.noMig25) videos.push({ ...L(9, me, 'youtube', 'MeinVideo01', 'https://youtu.be/MeinVideo01', 'Mein Skate-Trick', 0, 3 * 864e5), description: 'Kickflip 🛹' });
  const messages = [
    { id: 901, room_id: STD, user_id: BOB, body: `🎬 Kennt ihr das? 😂\n${location.origin}/#video=${videos[0].id}`, created_at: iso(6e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
    { id: 902, room_id: STD, user_id: CARO, body: 'Haha schaut mal https://youtube.com/shorts/NeuesVideo1?si=xyz', created_at: iso(3e5), media_path: null, media_type: null, reply_to: null, edited_at: null },
  ];
  window.__calls = [];
  try { localStorage.setItem('tab', sc.tab || 'chats'); localStorage.removeItem('vid-seen'); } catch {}
  const db = { profiles, rooms: [{ id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null }],
    room_members: [STD].flatMap(r => [ALICE, BOB, CARO].map(u => ({ room_id: r, user_id: u, role: 'member', last_read: iso(0), joined_at: iso(3e9) }))), messages, reactions: [], room_pins: [],
    videos, video_likes: likes, video_saves: [], video_comments: [], video_reports: [], follows, video_notifications: sc.noMig25 ? undefined : notifs };
  const feed = () => db.videos.map(v => ({ ...v, like_count: db.video_likes.filter(l => l.video_id === v.id).length, comment_count: db.video_comments.filter(c => c.video_id === v.id).length,
    liked: db.video_likes.some(l => l.video_id === v.id && l.user_id === me), saved: false, saved_at: null,
    ...(sc.noMig25 ? {} : { following: db.follows.some(f => f.follower_id === me && f.followee_id === v.user_id) }) }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const prefs = { likes: true, comments: true, follows: true, new_videos: true };
  window.__MOCK = {
    me, banned: false, presence: {}, db,
    rpc: {
      is_site_admin: () => false,
      video_feed: a => a.p_id ? feed().filter(v => v.id === a.p_id) : feed(),
      video_quota: () => ({ used_bytes: 120e6, max_bytes: 524288000, max_file_bytes: 15728640 }),
      ...(sc.noMig25 ? {} : {
        video_badge: () => ({ new_videos: db.video_notifications.filter(n => !n.read_at && n.kind === 'new_video').length, activity: db.video_notifications.filter(n => !n.read_at && n.kind !== 'new_video').length }),
        video_notifs_read: a => { let n = 0; db.video_notifications.forEach(x => { if (!x.read_at && (!a.p_kinds || a.p_kinds.includes(x.kind))) { x.read_at = new Date().toISOString(); n++; } }); return n; },
        video_get_prefs: () => ({ ...prefs }),
        video_set_prefs: a => Object.assign(prefs, a.p),
      }),
    },
    functions: {
      'link-preview': b => /vm\.tiktok\.com/.test(b.url)
        ? { ok: true, url: b.url, final_url: 'https://www.tiktok.com/@max.muster/video/7111111111111111111?_r=1', title: 'Max macht Pfannkuchen', image: 'https://p16-sign.tiktokcdn.com/obj/pf.jpeg' }
        : { ok: true, url: b.url, final_url: b.url, title: 'Neues Short: Katze gegen Gurke', image: 'https://evil.example/tracker.jpg', site_name: 'YouTube' },
    },
  };
  window.__playerMsgs = [];
  addEventListener('message', e => { if (e.data?.fakePlayer) window.__playerMsgs.push(e.data); });
  // Touren (tour.js): an, kurze Wartezeit, „gesehen“ auf dem Server (fehlt bei noMig29)
  window.__MOCK.tours = true; window.__tourDelayMs = 150;
  window.__seenSrv = window.__seenSrv || [...(sc.seen || [])];
  // Die Imposter-Tour (tour-imposter.js, eigener Test tour-imposter.mjs) kommt nach dieser; hier gilt sie als gesehen
  for (const t of ['imposter-1', 'shooter-1']) if (!window.__seenSrv.includes(t)) window.__seenSrv.push(t);
  try { const k = 'tour-seen:' + me, l = JSON.parse(localStorage.getItem(k) || '[]'); localStorage.setItem(k, JSON.stringify([...new Set([...l, 'imposter-1', 'shooter-1'])])); } catch {}
  if (!sc.noMig29) {
    window.__MOCK.rpc.tour_seen_list = () => [...window.__seenSrv];
    window.__MOCK.rpc.tour_seen_mark = a => { if (!window.__seenSrv.includes(a.p_tour)) window.__seenSrv.push(a.p_tour); return null; };
  }
  if (sc.question) {
    window.__answered = false;
    window.__MOCK.rpc.my_open_questions = () => window.__answered ? [] : [{ id: 'q9', kind: 'notice', title: 'Neue Regeln im Chat', body: 'Bitte bleibt freundlich.', options: null }];
    window.__MOCK.rpc.answer_question = () => { window.__answered = true; return null; };
  }
}

async function newPage(sc, vp, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) console.log('CONSOLE', m.text()); });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.route('https://i.ytimg.com/**', r => r.fulfill({ contentType: 'image/svg+xml', body: THUMB(/ZyX/.test(r.request().url()) ? 200 : /Neues/.test(r.request().url()) ? 30 : /MeinVideo/.test(r.request().url()) ? 120 : 0, 'YouTube') }));
  await page.route('https://p16-sign.tiktokcdn.com/**', r => r.fulfill({ contentType: 'image/svg+xml', body: THUMB(175, 'TikTok') }));
  await page.route('https://www.youtube-nocookie.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('YouTube', 0) }));
  await page.route('https://www.tiktok.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('TikTok', 175) }));
  await page.route('https://www.instagram.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('Instagram', 320) }));
  await page.route('https://player.vimeo.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('Vimeo', 195) }));
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/' + (opts.hash || ''));
  await page.waitForSelector('#app:not(.hidden)');
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const calls = (page, ...m) => page.evaluate(m => window.__calls.filter(c => m.every((x, i) => x == null || c[i] === x)), m);
const card = page => page.locator('.tour .tour-card');
const title = page => card(page).locator('.tour-title').textContent().catch(() => null);
const tourOn = page => page.evaluate(() => !!document.querySelector('.tour:not(.out):not(.hide)'));
async function step(page, t, ms = 4000) {   // warten, bis die Karte diesen Titel zeigt
  const end = Date.now() + ms;
  while (Date.now() < end) { const x = await title(page); if (x && x.includes(t) && !(await page.locator('.tour.busy').count())) return true; await page.waitForTimeout(80); }
  console.log('   (Titel war: ' + (await title(page)) + ')'); return false;
}
// Markierung liegt auf dem Ziel? (Sheets fahren erst hoch und die Markierung folgt alle 250 ms, daher kurz nachprüfen)
async function holeOn(page, sel) {
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(i ? 250 : 350);
    const on = await page.evaluate(sel => {
      const h = document.querySelector('.tour-hole'), t = document.querySelector(sel); if (!h || !t || document.querySelector('.tour.nohole')) return false;
      const a = h.getBoundingClientRect(), b = t.getBoundingClientRect();
      return a.left <= b.left + 1 && a.top <= b.top + 1 && a.right >= b.right - 1 && a.bottom >= b.bottom - 1;
    }, sel);
    if (on) return true;
  }
  return false;
}
const next = page => card(page).locator('.tour-next').click();

// ================= Handy, hell: ganze Tour, Tippen aufs Ziel =================
{
  const { page, ctx } = await newPage({}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  ok(await step(page, 'TikToks und Shorts'), 'Tour kommt nach dem Start (Ankündigung in der Mitte)');
  ok(await card(page).locator('.tv-art').count() === 1, 'Bild/Animation in der Karte');
  ok(await page.locator('.tour-dots i').count() === 10, '10 Fortschrittspunkte');
  ok(await page.evaluate(() => document.body.dataset.tab) === 'chats', 'noch im Chats-Tab');
  await shot(page, 'handy-hell-start');
  // Klick daneben bewirkt nichts (blockiert)
  await page.mouse.click(30, 30); await page.waitForTimeout(150);
  ok(await tourOn(page), 'Tippen daneben schließt nichts');
  await next(page);
  ok(await step(page, 'Tippe auf das Plus'), 'Weiter: Plus-Schritt');
  ok(await page.evaluate(() => document.body.dataset.tab) === 'vid', 'springt automatisch zum Videos-Tab');
  ok(await holeOn(page, '[data-view="vid"] .vf-up'), 'Plus ist markiert');
  ok(await card(page).locator('.tour-hint').count() === 1, 'Hinweis „Tippe auf das markierte Feld“');
  await shot(page, 'handy-hell-plus');
  await page.locator('[data-view="vid"] .vf-up').tap();   // echtes Tippen durch das Loch
  ok(await step(page, 'Link einfügen'), 'Tippen aufs Plus: nächster Schritt');
  ok(!(await page.locator('#modal').evaluate(m => m.classList.contains('hidden'))), 'Fenster „Video hinzufügen“ ist offen');
  ok(await holeOn(page, '#box .vu-pick button'), '„Link einfügen“ ist markiert');
  ok(await card(page).locator('.tour-back').count() === 0, 'kein Zurück über einen Klick-Schritt');
  await shot(page, 'handy-hell-link-waehlen');
  await next(page);   // Weiter tippt das Ziel selbst an
  ok(await step(page, 'Link reinkopieren'), 'Weiter öffnet „Link einfügen“');
  ok(await holeOn(page, '#box.vl-box .vl-row'), 'Feld ist markiert');
  await page.locator('#box .vl-url').fill('https://www.tiktok.com/@max/video/7299999999999999999');
  await page.waitForTimeout(500);
  ok(await page.locator('#box .vl-prev:not(.hidden)').count() === 1, 'im markierten Feld lässt sich ein Link einfügen (Vorschau)');
  await shot(page, 'handy-hell-feld');
  await next(page);
  ok(await step(page, 'Posten'), 'Posten-Schritt');
  ok(await holeOn(page, '#box.vl-box > button.gold'), 'Posten ist markiert');
  ok(await card(page).locator('.tour-back').count() === 1, 'Zurück möglich');
  await card(page).locator('.tour-back').click();
  ok(await step(page, 'Link reinkopieren'), 'Zurück geht einen Schritt zurück');
  await next(page); ok(await step(page, 'Posten'), 'und wieder vor');
  await next(page);
  ok(await step(page, 'Für dich, Folge ich, Ich'), 'Bereiche-Schritt');
  ok(await page.locator('#modal').evaluate(m => m.classList.contains('hidden')), 'Fenster wieder zu');
  ok(await holeOn(page, '[data-view="vid"] .vf-seg'), 'Bereiche markiert');
  await shot(page, 'handy-hell-bereiche');
  await next(page);
  ok(await step(page, 'Folgen, liken, teilen'), 'Folgen-Schritt');
  ok(!(await page.locator('.tour.nohole').count()), 'Leiste des sichtbaren Videos markiert');
  await shot(page, 'handy-hell-folgen');
  await next(page);
  ok(await step(page, 'Ton an'), 'Ton-Schritt');
  await next(page);
  ok(await step(page, 'Mitteilungen'), 'Glocke-Schritt');
  ok(await holeOn(page, '[data-view="vid"] .vf-bell'), 'Glocke markiert');
  await next(page);
  ok(await step(page, 'Fertig'), 'Abschluss');
  await shot(page, 'handy-hell-fertig');
  await next(page); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()), 'Tour ist zu');
  ok(await page.evaluate(() => window.__seenSrv.includes('videos-links-1')), 'auf dem Server als gesehen gemerkt');
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('tour-seen:10000000-0000-0000-0000-000000000001') || '[]').includes('videos-links-1')), 'auch im Gerät gemerkt');
  // Neu laden: kommt nicht nochmal
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(900);
  ok(!(await page.locator('.tour').count()), 'nach Neuladen keine Tour mehr');
  // Einstellungen → Einführungen → nochmal ansehen
  await page.locator('#btn-set').click();
  const row = page.locator('#box .srow', { hasText: 'Videos per Link' });
  ok(await row.count() === 1, 'Einstellungen: Eintrag „Videos per Link“');
  await row.click();
  ok(await step(page, 'TikToks und Shorts'), 'nochmal ansehen startet die Tour');
  await card(page).locator('.tour-skip').click(); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()), 'Überspringen schließt');
  await ctx.close();
}

// ================= anderes Gerät, schon auf dem Server gesehen =================
{
  const { page, ctx } = await newPage({ seen: ['videos-links-1'] }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForTimeout(1000);
  ok(!(await page.locator('.tour').count()), 'auf dem Server gesehen: keine Tour auf anderem Gerät');
  await ctx.close();
}

// ================= Frage vom Admin zuerst, dann Tour; iPad quer, dunkel =================
{
  const { page, ctx } = await newPage({ question: true }, { width: 1180, height: 820 }, 'dark');
  await page.waitForSelector('.ask'); await page.waitForTimeout(900);
  ok(!(await tourOn(page)), 'keine Tour über einer offenen Frage vom Admin');
  await page.locator('.ask .ask-go').click();
  ok(await step(page, 'TikToks und Shorts'), 'nach „Verstanden“ kommt die Tour');
  await shot(page, 'ipad-quer-dunkel-start');
  await next(page); ok(await step(page, 'Tippe auf das Plus'), 'iPad: Plus-Schritt');
  ok(await holeOn(page, '[data-view="vid"] .vf-up'), 'iPad: Plus markiert');
  const inView = await page.evaluate(() => { const b = document.querySelector('.tour-card').getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; });
  ok(inView, 'Karte ganz im Bild');
  await shot(page, 'ipad-quer-dunkel-plus');
  // Frage kommt während der Tour: Tour wird ausgeblendet, danach weiter
  await page.evaluate(() => { const d = document.createElement('div'); d.className = 'ask'; d.id = 'fake-ask'; document.body.append(d); });
  await page.waitForTimeout(400);
  ok(await page.locator('.tour.hide').count() === 1, 'Frage während der Tour: Tour ausgeblendet');
  await page.evaluate(() => document.getElementById('fake-ask').remove()); await page.waitForTimeout(400);
  ok(await tourOn(page), 'danach wieder da');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  ok(!(await page.locator('.tour').count()), 'Escape überspringt');
  ok(await page.evaluate(() => window.__seenSrv.includes('videos-links-1')), 'Überspringen zählt als gesehen');
  await ctx.close();
}

// ================= iPad hoch, hell: Link-Schritt =================
{
  const { page, ctx } = await newPage({}, { width: 820, height: 1180 }, 'light');
  ok(await step(page, 'TikToks und Shorts'), 'iPad hoch: Tour');
  await next(page); await step(page, 'Tippe auf das Plus'); await next(page);
  ok(await step(page, 'Link einfügen'), 'iPad hoch: Weiter tippt das Plus an');
  await shot(page, 'ipad-hoch-hell-link-waehlen');
  await ctx.close();
}

// ================= ohne migration-29.sql: einmal je Gerät, keine Fehler =================
{
  const { page, ctx } = await newPage({ noMig29: true }, { width: 390, height: 844 }, 'dark', { touch: true, mobile: true });
  ok(await step(page, 'TikToks und Shorts'), 'ohne migration-29: Tour kommt trotzdem');
  await shot(page, 'handy-dunkel-start');
  await card(page).locator('.tour-skip').click(); await page.waitForTimeout(300);
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(900);
  ok(!(await page.locator('.tour').count()), 'ohne migration-29: nach Neuladen nicht nochmal');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nalles ok');
process.exit(fails ? 1 : 0);
