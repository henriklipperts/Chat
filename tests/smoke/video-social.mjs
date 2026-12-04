// Headless-Smoke-Test für migration-25.sql im Videos-Tab:  node tests/smoke/video-social.mjs [--shots <ordner>]
// Prüft: Link-Videos (YouTube Shorts, TikTok, Instagram) im Feed mit offiziellem Player (nur das sichtbare Video hat einen Player,
// Ton per Player-Befehl), Reihenfolge (beliebt + neu), Link einfügen mit Vorschau und Kurzlink, Folgen (Plus am Profilbild,
// "Folge ich", Profil), Mitteilungen (Glocke, rote Zahlen am Tab), Push-Einstellungen, Video in einen Chat senden,
// Video-Karte im Chat, "In Videos posten" aus dem Chat, Verhalten ohne migration-25.sql.
// Die Player von YouTube/TikTok/Instagram sind im Test Attrappen (keine echten Seiten), die empfangene Befehle zurückmelden.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8125';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
// Verhalten der TikTok-Attrappe (wird beim Laden des Players gelesen): ok | nosound | noautoplay | gone
let TT = 'ok';
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

const THUMB = (hue, label) => `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},75%,55%)"/><stop offset="1" stop-color="hsl(${hue + 50},70%,28%)"/></linearGradient></defs><rect width="360" height="640" fill="url(#g)"/><circle cx="180" cy="300" r="70" fill="rgba(255,255,255,.85)"/><text x="180" y="470" font-family="sans-serif" font-size="34" font-weight="700" fill="#fff" text-anchor="middle">${label}</text></svg>`;
// Player-Attrappe: zeigt ein Bild und meldet empfangene Befehle (postMessage) an die App-Seite zurück
const PLAYER = (name, hue, mode = 'ok') => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,hsl(${hue},70%,50%),hsl(${hue + 60},70%,22%));color:#fff;font:700 26px sans-serif">
<div style="text-align:center">▶<br>${name}-Player<br><small style="font-weight:400;font-size:15px">(Test-Attrappe)</small></div>
<script>addEventListener('message', e => parent.postMessage({ fakePlayer: ${JSON.stringify(name)}, data: e.data }, '*'));
${name === 'TikTok' ? `// wie der echte TikTok-Player (developers.tiktok.com/docs/en/embed-player, am 2026-12-04 im echten Player
// nachgeprüft): meldet Bereit, startet trotz autoplay=1 erst auf „play“, meldet am Ende 2 und dann 0.
const MODE = ${JSON.stringify(mode)}, OWN = /controls=1/.test(location.search);
const tt = (type, value) => parent.postMessage({ type, value, 'x-tiktok-player': true }, '*');
let playing = false;
window.__end = () => { playing = false; tt('onStateChange', 2); tt('onStateChange', 0); };
addEventListener('message', e => {
  const t = e.data && e.data.type;
  if (t === 'play' && !playing) {
    if (MODE === 'noautoplay' && !OWN) return tt('onPlayerError', { errorCode: 3002, errorType: 'AUTOPLAY_ERROR' });
    setTimeout(() => { playing = true; tt('onStateChange', 3); tt('onStateChange', 1); }, 50);
  }
  if (t === 'seekTo') playing = false;
  if (t === 'unMute' && MODE === 'nosound' && playing) setTimeout(() => { playing = false; tt('onStateChange', 2); }, 30);   // wie iOS: Ton ohne Berührung → Pause
});
addEventListener('load', () => {
  if (MODE === 'gone') { tt('onError', 1); return tt('onPlayerError', { errorCode: 1001, errorType: 'INVALID_VIDEO' }); }
  tt('onPlayerReady');
});` : ''}</script></body></html>`;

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
  await page.route('https://www.tiktok.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('TikTok', 175, TT) }));
  await page.route('https://www.instagram.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('Instagram', 320) }));
  await page.route('https://player.vimeo.com/**', r => r.fulfill({ contentType: 'text/html', body: PLAYER('Vimeo', 195) }));
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/' + (opts.hash || ''));
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const calls = (page, ...m) => page.evaluate(m => window.__calls.filter(c => m.every((x, i) => x == null || c[i] === x)), m);
const activeItem = page => page.evaluate(() => {
  const f = document.querySelector('.vf-player .vf-feed') || document.querySelector('#vid > .vf-body .vf-feed'); if (!f) return null;
  const it = f.children[Math.round(f.scrollTop / f.clientHeight)];
  return { id: it?.dataset.id, iframe: it?.querySelector('iframe')?.src || null, frames: document.querySelectorAll('#vid iframe').length, playing: it?.classList.contains('playing') };
});
async function swipe(page, dir = 1) {
  await page.evaluate(d => { const f = document.querySelector('.vf-player .vf-feed') || document.querySelector('#vid > .vf-body .vf-feed'); f.scrollBy({ top: d * f.clientHeight }); }, dir);
  await page.waitForTimeout(900);
}
const E = n => `e${n}000000-0000-0000-0000-00000000000${n}`;

// ================= Handy, hell: Feed, Player, Folgen, Link einfügen, Teilen =================
{
  const { page, ctx } = await newPage({}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForTimeout(400);
  ok(await page.locator('#tab-vid-badge').textContent() === '3' && await page.locator('#tab-vid-badge').isVisible(), 'Rote Zahl am Videos-Tab schon vor dem Öffnen (3 Mitteilungen)');
  // Chat: geteiltes Video als Karte, YouTube-Link mit "In Videos posten"
  await page.locator('.ri', { hasText: 'Allgemein' }).click(); await page.waitForSelector('#msgs .m');
  await page.waitForSelector('.vcard', { timeout: 5000 });
  ok((await page.locator('.vcard').textContent()).includes('Kennt ihr das?') && (await page.locator('.vcard').textContent()).includes('bob'), 'Chat: geteiltes Video als Karte mit Text und Name');
  ok(await page.locator('.m .lpc').count() === 0 || !(await page.locator('.m', { hasText: 'Kennt ihr das' }).locator('.lpc').count()), 'Chat: keine Link-Vorschau für eigene Video-Links');
  await shot(page, 'handy-hell-chat-videokarte');
  await page.locator('.m[data-id="902"] .time').click();
  await page.waitForTimeout(200);
  const postBtn = page.locator('.m[data-id="902"] .acts').getByRole('button', { name: 'In Videos posten' });
  ok(await postBtn.count() === 1, 'Chat: YouTube-Link hat „In Videos posten“');
  await postBtn.click();
  await page.waitForSelector('.vl-prev:not(.hidden)', { timeout: 5000 });
  ok(await page.locator('.vl-url').inputValue() === 'https://www.youtube.com/shorts/NeuesVideo1', 'In Videos posten: Link übernommen (ohne Tracking-Parameter)');
  await page.waitForFunction(() => document.querySelector('.vl-prev b')?.textContent.includes('Katze'));
  ok(await page.locator('.vl-th').evaluate(e => e.style.backgroundImage.includes('i.ytimg.com')), 'Vorschau: Bild von YouTube, nicht vom fremden Server');
  await page.fill('.vu-desc', 'Aus dem Chat 😹');
  await shot(page, 'handy-hell-link-aus-chat');
  await page.locator('.box .gold', { hasText: 'Posten' }).click();
  await page.waitForTimeout(600);
  const posted = await page.evaluate(() => window.__MOCK.db.videos.find(v => v.ext_id === 'NeuesVideo1'));
  ok(posted && posted.kind === 'link' && posted.source === 'youtube' && posted.ext_url === 'https://www.youtube.com/shorts/NeuesVideo1' && posted.ext_title === 'Neues Short: Katze gegen Gurke'
    && posted.ext_thumb === 'https://i.ytimg.com/vi/NeuesVideo1/hqdefault.jpg' && posted.description === 'Aus dem Chat 😹', 'Link-Video gespeichert (Quelle, Kennung, Titel, Vorschaubild)');
  ok(await page.evaluate(() => document.body.dataset.tab) === 'chats', 'Aus dem Chat gepostet: Chat bleibt offen');
  // Karte öffnet das Video im Videos-Tab
  await page.locator('.vcard').click();
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  let a = await activeItem(page);
  ok(await page.evaluate(() => document.body.dataset.tab) === 'vid' && a.id === E(1), 'Karte im Chat öffnet das Video im Videos-Tab');
  ok(a.iframe?.startsWith('https://www.youtube-nocookie.com/embed/AbCdEfGhIjK?autoplay=1&mute=1') && a.frames === 1, 'YouTube Short im offiziellen Player (ohne Cookies, stumm), nur ein Player');
  await page.waitForTimeout(1500);
  const cmds = await page.evaluate(() => window.__playerMsgs.map(m => (typeof m.data === 'string' ? JSON.parse(m.data).func : m.data?.type)));
  ok(cmds.includes('mute'), 'Player bekommt „stumm“');
  ok((await page.locator('.vf-item.playing .vf-open').getAttribute('href')) === 'https://www.youtube.com/shorts/AbCdEfGhIjK' && (await page.locator('.vf-item.playing .vf-open').textContent()).includes('Auf YouTube öffnen'), 'Knopf „Auf YouTube öffnen“');
  ok((await page.locator('.vf-item.playing .vf-src').textContent()).includes('YouTube'), 'Quelle angezeigt');
  await shot(page, 'handy-hell-feed-youtube');
  // Ton an: Befehl an den Player
  await page.locator('.vf-item.playing .vf-tap').click({ position: { x: 150, y: 300 } });
  await page.waitForTimeout(700);
  ok(await page.evaluate(() => window.__playerMsgs.some(m => typeof m.data === 'string' && JSON.parse(m.data).func === 'unMute')), 'Tippen: Ton an per Player-Befehl');
  // Reihenfolge "Für dich": die beliebteste neue zuerst (nach dem Sprung steht E1 vorn, danach Rang)
  const order = await page.$$eval('#vid .vf-feed > .vf-item[data-id]', els => els.map(e => e.dataset.id));
  ok(order.indexOf(E(2)) < order.indexOf(E(4)), 'Rang: neue beliebte (TikTok, 3 Likes, 5 h) vor alter (YouTube, 0 Likes, 8 Tage)');
  // Wischen: TikTok-Player, alter Player entfernt
  await swipe(page, 1);
  a = await activeItem(page);
  ok(a.id !== E(1) && a.iframe && !a.iframe.includes('AbCdEfGhIjK') && a.frames === 1, 'Wischen: nächster Player, vorheriger entfernt (Akku)');
  for (let i = 0; i < 6 && (await activeItem(page)).id !== E(2); i++) await swipe(page, 1);
  a = await activeItem(page);
  ok(a.id === E(2) && a.iframe?.startsWith('https://www.tiktok.com/player/v1/7234567890123456789') && a.frames === 1, 'TikTok im offiziellen Player');
  ok(/music_info=0/.test(a.iframe) && /description=0/.test(a.iframe) && /rel=0/.test(a.iframe), 'TikTok: ohne Musik-, Beschreibungs- und Vorschlags-Einblendungen');
  await page.waitForFunction(id => document.querySelector(`.vf-item[data-id="${id}"]`)?.classList.contains('playing'), E(2), { timeout: 4000 });
  ok(true, 'TikTok: Player erscheint, sobald er spielt');
  {
    const tkFrame = page.frames().find(f => f.url().includes('tiktok.com/player'));
    await page.evaluate(() => { window.__ttCmds = []; window.addEventListener('message', e => { if (e.data?.fakePlayer === 'TikTok') window.__ttCmds.push(e.data.data); }); });
    // Am Ende zeigt TikTok seine eigene Ansicht („More videos“): die App verdeckt den Player und startet von vorn
    const hidden = page.waitForFunction(id => !document.querySelector(`.vf-item[data-id="${id}"]`).classList.contains('playing'), E(2), { timeout: 3000, polling: 10 });
    await tkFrame.evaluate(() => window.__end());
    await hidden;
    ok(true, 'TikTok-Ende: Player verdeckt (keine fremde End-Ansicht über unseren Knöpfen)');
    await page.waitForTimeout(400);
    const got = await page.evaluate(() => window.__ttCmds);
    ok(got.some(c => c?.type === 'seekTo' && c.value === 0) && got.some(c => c?.type === 'play'), 'TikTok-Ende: von vorn gestartet');
    ok(await page.locator(`.vf-item[data-id="${E(2)}"]`).evaluate(e => e.classList.contains('playing')), 'TikTok: läuft wieder und ist sichtbar');
    // Player liegt unter der Kopfzeile, nicht dahinter
    const top = await page.evaluate(id => { const f = document.querySelector(`.vf-item[data-id="${id}"] iframe`).getBoundingClientRect(); const h = document.querySelector('#vid .vf-seg').getBoundingClientRect(); return f.top >= h.bottom - 2; }, E(2));
    ok(top, 'TikTok-Player beginnt unter „Für dich / Folge ich / Ich“');
    await shot(page, 'tiktok-unter-kopfzeile');
    const ttTypes = () => page.evaluate(() => window.__playerMsgs.filter(m => m.fakePlayer === 'TikTok').map(m => m.data?.type));
    const item2 = page.locator(`.vf-item[data-id="${E(2)}"]`);
    const cls = c => item2.evaluate((e, c) => e.classList.contains(c), c);
    const reload = async () => { await page.evaluate(() => { window.__playerMsgs.length = 0; }); await page.click('#tab-chats'); await page.waitForTimeout(200); await page.click('#tab-vid'); };
    {
      const t = await ttTypes();
      ok(t.indexOf('mute') >= 0 && t.indexOf('play') > t.indexOf('mute'), 'TikTok: startet stumm per „play“ (autoplay=1 allein startet nicht)');
      ok(t.includes('unMute') && t.indexOf('unMute') > t.indexOf('play'), 'TikTok: Ton (gewünscht) erst, wenn er spielt');
    }
    // Browser verweigert Ton (iOS): TikTok pausiert → stumm weiter, Lautsprecher zeigt „Ton an“
    TT = 'nosound'; await reload();
    await page.waitForFunction(id => document.querySelector(`.vf-item[data-id="${id}"]`)?.classList.contains('blocked'), E(2), { timeout: 4000 });
    await page.waitForTimeout(400);
    { const t = await ttTypes(); ok(t.lastIndexOf('mute') > t.indexOf('unMute') && t.lastIndexOf('play') > t.indexOf('unMute'), 'TikTok: Ton verweigert → stumm weiter abgespielt'); }
    ok(await cls('playing') && await item2.locator('.vf-snd').getAttribute('aria-label') === 'Ton an', 'TikTok: läuft stumm, Knopf zeigt „Ton an“');
    // Browser verweigert jeden Start (AUTOPLAY_ERROR): Player selbst bedienen
    TT = 'noautoplay'; await reload();
    await page.waitForFunction(id => document.querySelector(`.vf-item[data-id="${id}"]`)?.classList.contains('own'), E(2), { timeout: 4000 });
    a = await activeItem(page);
    ok(/controls=1/.test(a.iframe) && /play_button=1/.test(a.iframe) && !/muted=1/.test(a.iframe) && a.frames === 1, 'TikTok: Start verweigert → Player mit eigenem Abspiel-Knopf und Ton');
    ok(await cls('playing') && await item2.locator('.vf-ownbar').isVisible() && !(await item2.locator('.vf-tap').isVisible()), 'TikTok selbst bedient: sichtbar, Hinweis, keine Tipp-Fläche darüber');
    await shot(page, 'handy-hell-tiktok-selbst-bedienen');
    TT = 'ok';
    await item2.locator('.vf-ownbar button').click();
    await page.waitForFunction(id => { const e = document.querySelector(`.vf-item[data-id="${id}"]`); return e.classList.contains('playing') && !e.classList.contains('own'); }, E(2), { timeout: 4000 });
    a = await activeItem(page);
    ok(/controls=0/.test(a.iframe), 'Fertig: zurück zur normalen Steuerung, spielt wieder');
    // Menü: Im TikTok-Player bedienen (z. B. für TikToks Cookie-Frage)
    await item2.locator('.vf-rb[aria-label="Mehr"]').click();
    await page.locator('.vf-mbtn', { hasText: 'Im TikTok-Player bedienen' }).click();
    await page.waitForFunction(id => document.querySelector(`.vf-item[data-id="${id}"]`)?.classList.contains('own'), E(2), { timeout: 3000 });
    ok(true, 'Menü: Im TikTok-Player bedienen');
    await item2.locator('.vf-ownbar button').click(); await page.waitForTimeout(300);
    // Video gibt es nicht mehr: Hinweis mit Link statt endlosem Laden
    TT = 'gone'; await reload();
    await page.waitForFunction(id => document.querySelector(`.vf-item[data-id="${id}"]`)?.classList.contains('failed'), E(2), { timeout: 4000 });
    ok(/gibt es nicht mehr/.test(await item2.locator('.vf-fail').textContent()) && await item2.locator('.vf-fail a').getAttribute('href') === 'https://www.tiktok.com/@caro.cool/video/7234567890123456789' && !(await cls('loading')), 'TikTok gelöscht/privat: Hinweis mit Link zu TikTok');
    TT = 'ok'; await reload();
    await page.waitForFunction(id => { const e = document.querySelector(`.vf-item[data-id="${id}"]`); return e.classList.contains('playing') && !e.classList.contains('failed'); }, E(2), { timeout: 4000 });
    ok(true, 'TikTok: läuft nach erneutem Laden wieder');
  }
  // Folgen über das Plus am Profilbild
  const item = page.locator(`.vf-item[data-id="${a.id}"]`);
  const uid = await page.evaluate(id => window.__MOCK.db.videos.find(v => v.id === id).user_id, a.id);
  await item.locator('.vf-fol').click(); await page.waitForTimeout(300);
  ok(await page.evaluate(u => window.__MOCK.db.follows.some(f => f.follower_id === '10000000-0000-0000-0000-000000000001' && f.followee_id === u), uid), 'Plus am Profilbild: gefolgt');
  ok(await item.locator('.vf-fol').evaluate(e => e.classList.contains('hidden')) && /Du folgst jetzt/.test(await page.locator('#toast').textContent()), 'Plus verschwindet, Hinweis');
  // Instagram: erst nach Tippen
  while ((await activeItem(page)).id !== E(3)) await swipe(page, 1);
  a = await activeItem(page);
  ok(!a.iframe && await page.locator('.vf-item.playing, .vf-item[data-id="' + E(3) + '"] .vf-play').count() >= 1, 'Instagram: kein Player, bis man tippt');
  await page.locator(`.vf-item[data-id="${E(3)}"] .vf-play`).click(); await page.waitForTimeout(400);
  a = await activeItem(page);
  ok(a.iframe?.startsWith('https://www.instagram.com/reel/C1a2B3c4D5e/embed') && await page.locator(`.vf-item[data-id="${E(3)}"]`).evaluate(e => e.classList.contains('free')), 'Instagram: Player nach Tippen, Bedienung im Player');
  // Tab-Wechsel: Player weg
  await page.click('#tab-chats'); await page.waitForTimeout(300);
  ok(await page.locator('#vid iframe').count() === 0, 'Tab-Wechsel: kein Player läuft weiter');
  await page.click('#tab-vid'); await page.waitForTimeout(600);

  // Teilen in einen Chat
  await swipe(page, -1); await page.waitForTimeout(300);
  a = await activeItem(page);
  await page.locator(`.vf-item[data-id="${a.id}"] .vf-rb[aria-label="Teilen"]`).click();
  await page.locator('.vf-mbtn', { hasText: 'In einen Chat senden' }).click();
  await page.locator('.fw-row', { hasText: 'Allgemein' }).locator('input').check();
  await shot(page, 'handy-hell-in-chat-senden');
  await page.locator('.box .gold', { hasText: 'Senden' }).click(); await page.waitForTimeout(400);
  const sent = await page.evaluate(() => window.__MOCK.db.messages.at(-1));
  ok(sent.room_id === '00000000-0000-0000-0000-000000000001' && sent.body.startsWith('🎬 ') && sent.body.includes('#video=' + a.id), 'In einen Chat gesendet (Text + Link #video=…)');

  // Link einfügen über Plus: TikTok-Kurzlink wird aufgelöst, ungültiger Link abgelehnt, doppelter erkannt
  await page.click('.vf-up'); await page.locator('.vu-pick button', { hasText: 'Link einfügen' }).click();
  await page.waitForSelector('.vl-url');
  await page.fill('.vl-url', 'https://example.com/irgendwas'); await page.waitForTimeout(500);
  ok(/kein unterstützter/.test(await page.locator('.vl-msg').textContent()) && await page.locator('.box .gold').isDisabled(), 'Ungültiger Link: Hinweis, Posten aus');
  await page.fill('.vl-url', 'https://youtu.be/AbCdEfGhIjK'); await page.waitForTimeout(500);
  ok(/schon im Feed/.test(await page.locator('.vl-msg').textContent()) && await page.locator('.box .gold').isDisabled(), 'Doppelter Link erkannt');
  await page.fill('.vl-url', 'https://vm.tiktok.com/ZMabc123/'); await page.waitForTimeout(800);
  await page.waitForFunction(() => document.querySelector('.vl-prev b')?.textContent.includes('Pfannkuchen'));
  ok((await page.locator('.vl-src').textContent()) === 'TikTok' && await page.locator('.box .gold').isEnabled(), 'TikTok-Kurzlink aufgelöst, Vorschau');
  await shot(page, 'handy-hell-link-einfuegen');
  await page.locator('.box .gold').click(); await page.waitForTimeout(800);
  const tk = await page.evaluate(() => window.__MOCK.db.videos.find(v => v.ext_id === '7111111111111111111'));
  ok(tk && tk.ext_url === 'https://www.tiktok.com/@max.muster/video/7111111111111111111' && tk.ext_thumb === 'https://p16-sign.tiktokcdn.com/obj/pf.jpeg', 'TikTok mit langem Link und Vorschaubild gespeichert');
  ok((await activeItem(page)).id === tk?.id, 'Nach dem Posten: neues Video im Feed');

  // Profil öffnen, Follower-Liste
  await page.locator('.vf-item.playing .vf-user').click();
  await page.waitForSelector('.vp-box');
  ok((await page.locator('.vp-box h3').textContent()) === 'alice' && await page.locator('.vp-box .vf-follow').count() === 0, 'Eigenes Profil: ohne Folgen-Knopf');
  await page.locator('.vp-box .vg-stat2', { hasText: 'Follower' }).click();
  await page.waitForSelector('.vfo-row');
  ok(await page.locator('.vfo-row').count() === 2 && await page.locator('.vfo-row .vf-follow').count() === 2, 'Follower-Liste mit Folgen-Knöpfen');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);

  // Ich: Kopf mit Zahlen
  await page.click('.vf-seg button[data-k="mine"]'); await page.waitForSelector('.vg-me');
  ok(/2\s*Follower/.test(await page.locator('.vg-me').innerText()), 'Ich: Follower-Zahl');
  await shot(page, 'handy-hell-ich');

  // Einstellungen → Mitteilungen → Videos
  await page.click('#tab-chats'); await page.click('#btn-set'); await page.waitForTimeout(300);
  await page.locator('.srow', { hasText: 'Likes, Kommentare, Follower' }).click();
  await page.waitForSelector('.box .sw');
  ok(await page.locator('.box .sw').count() === 4 && await page.locator('.box .sw.on').count() === 4, 'Push-Einstellungen: 4 Schalter, alle an');
  await page.locator('.box .srow', { hasText: 'Likes auf meine Videos' }).locator('.sw').click(); await page.waitForTimeout(300);
  ok((await calls(page, 'rpc', 'video_set_prefs')).some(c => c[2].p.likes === false) && await page.locator('.box .sw.on').count() === 3, 'Likes-Push ausgeschaltet');
  await shot(page, 'handy-hell-push-einstellungen');
  await ctx.close();
}

// ================= Handy, dunkel: Glocke, Folge ich =================
{
  const { page, ctx } = await newPage({ following: true, tab: 'vid' }, { width: 390, height: 844 }, 'dark', { touch: true, mobile: true });
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  ok(await page.locator('#tab-vid-badge').textContent() === '4', 'Rote Zahl: 3 Mitteilungen + 1 neues Video');
  ok(await page.locator('.vf-bell .vf-badge').textContent() === '3' && await page.locator('.vf-seg .vf-dot').textContent() === '1', 'Glocke 3, „Folge ich“ 1');
  await shot(page, 'handy-dunkel-feed-zahlen');
  await page.click('.vf-bell'); await page.waitForSelector('.vn-row');
  const txt = await page.locator('.vn-list').innerText();
  ok(/Dein Video gefällt caro und 2 weiteren/.test(txt) && /bob hat dein Video kommentiert/.test(txt) && /„Wie hast du das gemacht\?“/.test(txt) && /caro und 1 weitere Person folgen dir jetzt/.test(txt), 'Mitteilungen gebündelt und verständlich');
  ok(await page.locator('.vn-row .vf-follow', { hasText: 'Zurückfolgen' }).count() === 1, 'Neuer Follower: Zurückfolgen');
  await page.waitForTimeout(400);
  ok((await calls(page, 'rpc', 'video_notifs_read')).length === 1 && await page.locator('.vf-bell .vf-badge').evaluate(e => e.classList.contains('hidden')), 'Geöffnet: als gelesen markiert, Glocke ohne Zahl');
  ok(await page.locator('#tab-vid-badge').evaluate(e => e.classList.contains('hidden')), 'Rote Zahl am Tab weg');
  await shot(page, 'handy-dunkel-mitteilungen');
  // Kommentar-Mitteilung öffnet Video + Kommentare
  await page.locator('.vn-row', { hasText: 'kommentiert' }).click();
  await page.waitForSelector('.vc-box', { timeout: 5000 });
  ok((await activeItem(page)).id === 'e9000000-0000-0000-0000-000000000009', 'Mitteilung öffnet das Video samt Kommentaren');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  // Folge ich
  await page.click('.vf-seg button[data-k="follow"]'); await page.waitForTimeout(800);
  const ids = await page.$$eval('#vid .vf-feed > .vf-item[data-id]', els => els.map(e => e.dataset.id));
  ok(ids.length === 2 && ids[0] === E(1), 'Folge ich: nur Videos von bob, neuestes zuerst');
  await shot(page, 'handy-dunkel-folge-ich');
  await ctx.close();
}

// ================= iPad quer, hell: Folge ich leer mit Vorschlägen, Profil =================
{
  const { page, ctx } = await newPage({ tab: 'vid' }, { width: 1180, height: 820 }, 'light');
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  await shot(page, 'ipad-quer-hell-feed-youtube');
  await page.click('.vf-seg button[data-k="follow"]'); await page.waitForSelector('.vfo-row');
  ok((await page.locator('#vid .vf-empty').textContent()).includes('Du folgst noch niemandem') && await page.locator('#vid .vfo-row').count() === 3, 'Folge ich leer: Vorschläge (3 Personen)');
  await shot(page, 'ipad-quer-hell-folge-ich-vorschlaege');
  await page.locator('#vid .vfo-row', { hasText: 'bob' }).locator('.vf-follow').click(); await page.waitForTimeout(300);
  ok(await page.locator('#vid .vfo-row', { hasText: 'bob' }).locator('.vf-follow').textContent() === 'Gefolgt', 'Vorschlag: gefolgt');
  await page.locator('#vid .vfo-row', { hasText: 'caro' }).locator('.vfo-who').click();
  await page.waitForSelector('.vp-box .vg-cell');
  ok(await page.locator('.vp-box .vg-cell').count() === 1 && (await page.locator('.vp-box .vf-follow').textContent()) === 'Folgen', 'Profil: Videos und Folgen-Knopf');
  await shot(page, 'ipad-quer-hell-profil');
  await page.locator('.vp-box .vg-cell').first().click();
  await page.waitForSelector('.vf-player iframe', { timeout: 5000 }).catch(() => {});
  ok((await activeItem(page))?.iframe?.includes('tiktok.com/player'), 'Profil: Video im Abspieler');
  await ctx.close();
}

// ================= iPad hoch, dunkel: Link einfügen =================
{
  const { page, ctx } = await newPage({ tab: 'vid' }, { width: 820, height: 1180 }, 'dark');
  await page.waitForSelector('.vf-item.playing', { timeout: 8000 });
  await page.click('.vf-up'); await page.waitForSelector('.vu-pick');
  await shot(page, 'ipad-hoch-dunkel-hinzufuegen');
  await page.locator('.vu-pick button', { hasText: 'Link einfügen' }).click();
  await page.fill('.vl-url', 'https://www.instagram.com/reel/Xy12Ab34Cd5/?igsh=abc'); await page.waitForTimeout(600);
  ok((await page.locator('.vl-src').textContent()) === 'Instagram', 'Instagram-Link erkannt');
  await shot(page, 'ipad-hoch-dunkel-link-einfuegen');
  await ctx.close();
}

// ================= Ohne migration-25.sql =================
{
  const { page, ctx } = await newPage({ noMig25: true, tab: 'vid' }, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.waitForSelector('.vf-item', { timeout: 8000 });
  await page.waitForTimeout(500);
  ok(await page.locator('#tab-vid-badge').evaluate(e => e.classList.contains('hidden')), 'Ohne migration-25: keine rote Zahl');
  ok(await page.locator('.vf-fol').count() === 0, 'Ohne migration-25: kein Folgen-Plus');
  await page.click('.vf-up'); await page.waitForSelector('.vu-pick');
  ok(await page.locator('.vu-pick button', { hasText: 'Link einfügen' }).isDisabled() && (await page.locator('.box').textContent()).includes('migration-25.sql'), 'Ohne migration-25: Link einfügen aus, mit Hinweis');
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  await page.click('.vf-seg button[data-k="follow"]'); await page.waitForTimeout(300);
  ok((await page.locator('#vid .vf-empty').textContent()).includes('migration-25.sql'), 'Ohne migration-25: Folge ich mit Hinweis');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE VIDEO-LINK/FOLGEN-TESTS BESTANDEN');
process.exit(fails ? 1 : 0);
