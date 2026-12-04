// Leistungsmessung mit gemocktem supabase-js und simulierter Netzlaufzeit.
// Aufruf:  node tests/perf/perf.mjs [--root <ordner mit der App>] [--rtt 80] [--cpu 4] [--runs 3] [--json datei]
// Misst: Zeit bis die Chatliste sichtbar ist (kalt und mit Cache), Datenbank-Anfragen beim Start, Chat öffnen,
// ältere Nachrichten nachladen, Live-Nachrichten pro Sekunde (offener Chat und andere Chats), Fotos: signierte URLs.
// --root erlaubt, eine ältere Fassung der App mit derselben Messung zu vergleichen (Vorher/Nachher).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = resolve(arg('root', join(HERE, '..', '..')));
const RTT = Number(arg('rtt', 80)), CPU = Number(arg('cpu', 4)), RUNS = Number(arg('runs', 3));
const MOCK = readFileSync(join(HERE, '..', 'smoke', 'mock-supabase.js'));
const ORIGIN = 'http://localhost:8125';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function setup(o) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = (p, i) => p + String(i).padStart(12 - p.length, '0');
  const uid = i => '10000000-0000-0000-0000-' + String(i).padStart(12, '0');
  const rid = i => 'a0000000-0000-0000-0000-' + String(i).padStart(12, '0');
  const ME = uid(1);
  const profiles = Array.from({ length: 20 }, (_, i) => ({ id: uid(i + 1), username: 'user' + (i + 1), color: i * 17, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const rooms = [], room_members = [], messages = [];
  for (let r = 0; r < 14; r++) {
    const group = r < 6;
    rooms.push({ id: rid(r + 1), name: group ? 'Gruppe ' + (r + 1) : null, kind: group ? 'group' : 'dm', is_public: false, created_at: iso(9e9), avatar_path: null });
    const mem = group ? profiles.slice(0, 8 + r) : [profiles[0], profiles[r + 1]];
    mem.forEach(p => room_members.push({ room_id: rid(r + 1), user_id: p.id, role: 'member', last_read: iso(36e5), joined_at: iso(5e9) }));
  }
  let mid = 1;
  const words = ['Hallo zusammen', 'Wer kommt morgen mit?', 'Ich bringe Kuchen mit 🍰', 'Treffpunkt ist um 10 am Bahnhof.', 'Hat jemand die Hausaufgaben für Mathe? Ich habe Aufgabe 3 nicht verstanden.', 'Super!', 'ok', 'Bin dabei 😂'];
  // Raum 1: lange Gruppe mit 2000 Nachrichten, davon 40 mit Fotos; die anderen je 30
  for (let r = 0; r < 14; r++) {
    const n = r === 0 ? 2000 : 30, mem = room_members.filter(x => x.room_id === rid(r + 1)).map(x => x.user_id);
    for (let i = 0; i < n; i++) {
      const photo = r === 0 && i % 50 === 7;
      messages.push({ id: mid++, room_id: rid(r + 1), user_id: mem[i % mem.length], body: photo ? '' : words[i % words.length] + ' #' + i,
        created_at: iso((n - i) * 6e4 + r * 1000), media_path: photo ? rid(1) + '/p' + i + '.jpg' : null, media_type: photo ? 'image' : null,
        media: photo ? [{ p: rid(1) + '/p' + i + '.jpg', w: 1200, h: 900 }] : null, reply_to: null, edited_at: null, client_id: null });
    }
  }
  window.__calls = [];
  window.__MOCK = {
    me: ME, banned: false, presence: {}, latency: o.rtt,
    db: { profiles, rooms, room_members, messages, reactions: [], room_pins: [], call_settings: [{ id: 1, max_people: 8 }] },
    rpc: {
      is_site_admin: () => false,
      legal_status: () => ({ version: '2026-12-04b' }),
      my_unread_counts: () => rooms.map(r => ({ room_id: r.id, n: 3 })),
      my_chat_list: () => {
        // gleiche Daten wie migration-19.sql (für die Nachher-Messung)
        const mine = room_members.filter(m => m.user_id === ME);
        const ids = new Set(room_members.filter(x => mine.some(m => m.room_id === x.room_id)).map(x => x.user_id));
        return { profiles: profiles.filter(p => ids.has(p.id)), rooms: mine.map(m => {
          const r = rooms.find(x => x.id === m.room_id), ms = messages.filter(x => x.room_id === r.id);
          const last = ms.reduce((a, b) => (!a || b.created_at > a.created_at ? b : a), null);
          return { room: r, last_read: m.last_read, role: m.role,
            members: room_members.filter(x => x.room_id === r.id).map(x => ({ user_id: x.user_id, role: x.role, last_read: x.last_read })),
            last: last && { id: last.id, room_id: last.room_id, body: last.body, user_id: last.user_id, created_at: last.created_at, media_type: last.media_type },
            unread: ms.filter(x => x.created_at > m.last_read && x.user_id !== ME).length, ment: [] };
        }) };
      },
    },
  };
  window.__mkMsg = (room, i) => ({ id: 900000 + i, room_id: room, user_id: uid(2 + (i % 5)), body: 'Live-Nachricht ' + i, created_at: new Date(Date.now() + i).toISOString(), media_path: null, media_type: null, media: null, reply_to: null, edited_at: null, client_id: null });
  window.__rid = rid;
}

async function measure(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  let assetReqs = 0;
  const serve = async r => { assetReqs++; await sleep(RTT); };
  await page.route('https://cdn.jsdelivr.net/**', async r => { await serve(r); r.fulfill({ contentType: 'text/javascript', body: MOCK }); });
  await page.route(ORIGIN + '/**', async r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    await serve(r);
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: MOCK });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, { rtt: RTT });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const R = {};
  const listTime = async () => {
    await page.waitForSelector('#roomlist .ri', { timeout: 30000 });
    return page.evaluate(() => ({ t: performance.now(), db: window.__calls.filter(c => c[0] === 'from' || c[0] === 'rpc').length }));
  };
  assetReqs = 0;
  await page.goto(ORIGIN + '/');
  const cold = await listTime();
  R.coldList = cold.t; R.coldDb = cold.db;
  await page.waitForTimeout(1500);
  R.startDb = await page.evaluate(() => window.__calls.filter(c => c[0] === 'from' || c[0] === 'rpc').length);
  R.startAssets = assetReqs;
  // Chat öffnen (lange Gruppe)
  R.openRoom = await page.evaluate(async () => {
    const t0 = performance.now();
    [...document.querySelectorAll('#roomlist .ri')].find(e => e.textContent.includes('Gruppe 1 ') || e.querySelector('.t')?.textContent === 'Gruppe 1').click();
    while (document.querySelectorAll('#msgs .m').length < 20) await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    return performance.now() - t0;
  });
  // 5 Seiten ältere Nachrichten nachladen
  R.older = await page.evaluate(async () => {
    const b = document.getElementById('msgs'); const t0 = performance.now(); let busy = 0; const steps = [];
    const po = new PerformanceObserver(l => l.getEntries().forEach(e => { busy += e.duration; })); po.observe({ type: 'longtask', buffered: false });
    for (let k = 0; k < 5; k++) {
      const n = b.querySelectorAll('.m').length; b.dispatchEvent(new Event('wheel')); b.scrollTop = 0; b.dispatchEvent(new Event('scroll'));
      const s = performance.now(); while (b.querySelectorAll('.m').length <= n && performance.now() - s < 8000) await new Promise(r => setTimeout(r, 5));
      steps.push(Math.round(performance.now() - s));
    }
    await new Promise(r => setTimeout(r, 50)); po.disconnect();
    return { ms: performance.now() - t0, longtasks: busy, count: b.querySelectorAll('.m').length, steps };
  });
  // Live-Nachrichten in den offenen Chat
  R.ingestActive = await page.evaluate(async () => {
    const b = document.getElementById('msgs'), n0 = b.querySelectorAll('.m').length, N = 200, t0 = performance.now();
    for (let i = 0; i < N; i++) window.__emit('messages', 'INSERT', window.__mkMsg(window.__rid(1), i));
    while (b.querySelectorAll('.m').length < n0 + N) await new Promise(r => setTimeout(r, 1));
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    return N / ((performance.now() - t0) / 1000);
  });
  // Live-Nachrichten in andere Chats (Chatliste, Zähler)
  R.ingestOther = await page.evaluate(async () => {
    const N = 200, t0 = performance.now();
    for (let i = 0; i < N; i++) window.__emit('messages', 'INSERT', window.__mkMsg(window.__rid(2 + (i % 12)), 10000 + i));
    const want = 'Live-Nachricht ' + (10000 + N - 1);
    while (![...document.querySelectorAll('#roomlist .p')].some(e => e.textContent.includes(want))) await new Promise(r => setTimeout(r, 1));
    await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    return N / ((performance.now() - t0) / 1000);
  });
  // Neu laden (Cache aus dem letzten Start)
  await page.reload();
  const warm = await listTime(); R.warmList = warm.t; R.warmDb = warm.db;
  // Foto-URLs: wie oft wird nach dem Neuladen neu signiert (neue URL = Foto wird neu heruntergeladen)
  await page.evaluate(async () => {
    [...document.querySelectorAll('#roomlist .ri')].find(e => e.querySelector('.t')?.textContent === 'Gruppe 1').click();
    while (document.querySelectorAll('#msgs .m').length < 20) await new Promise(r => requestAnimationFrame(r));
  });
  await page.waitForTimeout(800);
  R.signAfterReload = await page.evaluate(() => window.__calls.filter(c => c[0] === 'signMany' || c[0] === 'sign').reduce((a, c) => a + (c[0] === 'signMany' ? c[2] : 1), 0));
  R.errors = errs;
  if (process.env.PERF_DEBUG) console.error(JSON.stringify(R.older));
  await ctx.close();
  return R;
}

const browser = await chromium.launch();
const all = [];
for (let i = 0; i < RUNS; i++) all.push(await measure(browser));
await browser.close();
const med = k => { const v = all.map(r => (typeof r[k] === 'object' ? r[k].ms : r[k])).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const out = {
  root: ROOT, rtt: RTT, cpu: CPU, runs: RUNS,
  'Chatliste sichtbar (kalt, ms)': Math.round(med('coldList')),
  'DB-Anfragen bis Chatliste': med('coldDb'),
  'DB-Anfragen Start gesamt': med('startDb'),
  'Datei-Anfragen Start': med('startAssets'),
  'Chatliste sichtbar (erneut, ms)': Math.round(med('warmList')),
  'DB-Anfragen bis Chatliste (erneut)': med('warmDb'),
  'Chat öffnen (ms)': Math.round(med('openRoom')),
  '5 Seiten ältere Nachrichten (ms)': Math.round(med('older')),
  'davon Hauptthread blockiert (ms)': Math.round(all.map(r => r.older.longtasks).sort((a, b) => a - b)[Math.floor(RUNS / 2)]),
  'Live-Nachrichten/s offener Chat': Math.round(med('ingestActive')),
  'Live-Nachrichten/s andere Chats': Math.round(med('ingestOther')),
  'Foto-URLs neu signiert nach Neuladen': med('signAfterReload'),
  Fehler: [...new Set(all.flatMap(r => r.errors))],
};
console.log(JSON.stringify(out, null, 2));
const jf = arg('json'); if (jf) writeFileSync(jf, JSON.stringify(out, null, 2));
