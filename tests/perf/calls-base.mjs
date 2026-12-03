// (Kopie des Aufbaus aus tests/smoke/calls.mjs) Headless-Test für Videoanrufe mit gemocktem supabase-js, aber ECHTEN WebRTC-Verbindungen zwischen mehreren Browser-Seiten
// (Chromium mit Test-Kamera). Ein kleiner Server hier im Test spielt die Regeln aus migration-16.sql nach und leitet
// Realtime-Ereignisse an die richtigen Seiten weiter.  Aufruf:  node tests/smoke/calls.mjs [--shots <ordner>]
// Prüft: Anruf im Privatchat (Klingeln, Annehmen, Bild in beide Richtungen, Mikrofon/Kamera-Status, Auflegen, Karte mit Dauer),
// Ablehnen, Gruppenanruf mit drei Personen (Mesh), später Beitreten über die Leiste, „Voll“ bei 4, verpasster Anruf, gesperrt.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = argv('root', join(HERE, '..', '..'));
const MOCK = readFileSync(join(HERE, '..', 'smoke', 'mock-supabase.js'));
const RTT = Number(argv('rtt', 80));
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8126';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { if (!c) { console.log('FAIL ' + what); fails++; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', DORA = '40000000-0000-0000-0000-000000000004';
const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
const MISSED = 'ca000000-0000-0000-0000-000000000001', FULL = 'ca000000-0000-0000-0000-000000000002';
const iso = (ms = 0) => new Date(Date.now() - ms).toISOString();

/* ---------- kleiner Anruf-Server (Regeln wie migration-16.sql) ---------- */
const MEMBERS = { [STD]: [ALICE, BOB, CARL, DORA, '50000000-0000-0000-0000-000000000005'], [D]: [ALICE, BOB] };
const SV = { calls: [], parts: [], pages: new Map(), sig: 1, banned: new Set(), msgId: 5000 };
async function emit(uids, table, type, row) {
  await sleep(RTT / 2);   // Realtime-Zustellung
  await Promise.all([...SV.pages].filter(([u]) => uids.includes(u)).map(([, p]) => p.evaluate(([t, e, r]) => {
    const db = window.__MOCK.db, rows = db[t] ||= [];
    if (t !== 'call_signals') {
      const key = t === 'call_participants' ? x => x.call_id === r.call_id && x.user_id === r.user_id : x => x.id === r.id;
      const i = rows.findIndex(key); if (i >= 0) rows[i] = r; else rows.push(r);
    } else rows.push(r);
    window.__emit(t, e, r);
  }, [table, type, row]).catch(() => {})));
}
const C = id => SV.calls.find(c => c.id === id);
const P = (cid, u) => SV.parts.find(p => p.call_id === cid && p.user_id === u);
const members = c => MEMBERS[c.room_id];
async function setPart(c, u, fields, type = 'UPDATE') {
  let p = P(c.id, u);
  if (!p) { p = { call_id: c.id, user_id: u, state: 'invited', joined_at: null, left_at: null, seen_at: iso() }; SV.parts.push(p); type = 'INSERT'; }
  Object.assign(p, fields);
  await emit(members(c), 'call_participants', type, { ...p });
}
async function endCall(c) {
  for (const p of SV.parts.filter(p => p.call_id === c.id && p.state === 'joined')) await setPart(c, p.user_id, { state: 'left', left_at: iso() });
  c.status = 'ended'; c.ended_at = iso();
  await emit(members(c), 'calls', 'UPDATE', { ...c });
}
const joinedOf = c => SV.parts.filter(p => p.call_id === c.id && p.state === 'joined').map(p => p.user_id);
const RPC = {
  async call_start(me, { p_room }) {
    if (SV.banned.has(me)) throw new Error('Dein Konto ist gesperrt');
    const run = SV.calls.find(c => c.room_id === p_room && c.status === 'active');
    if (run) return run.id;
    const c = { id: randomUUID(), room_id: p_room, started_by: me, status: 'active', created_at: iso(), answered_at: null, ended_at: null, message_id: ++SV.msgId };
    SV.calls.push(c);
    await emit(members(c), 'calls', 'INSERT', { ...c });
    await setPart(c, me, { state: 'joined', joined_at: iso() });
    for (const u of members(c)) if (u !== me && !SV.banned.has(u)) await setPart(c, u, { state: 'invited' });
    await emit(members(c), 'messages', 'INSERT', { id: c.message_id, room_id: p_room, user_id: me, body: '📹 Videoanruf', created_at: iso(), media_path: null, media_type: null, reply_to: null, edited_at: null, call_id: c.id, reactions: [] });
    return c.id;
  },
  async call_join(me, { p_call }) {
    if (SV.banned.has(me)) throw new Error('Dein Konto ist gesperrt');
    const c = C(p_call); if (!c) throw new Error('Anruf nicht gefunden');
    if (c.status !== 'active') return null;
    const others = joinedOf(c).filter(u => u !== me);
    if (others.length >= 7) throw new Error('Der Anruf ist voll (höchstens 4 Personen)');
    await setPart(c, me, { state: 'joined', joined_at: P(c.id, me)?.joined_at || iso(), left_at: null, seen_at: iso() });
    if (others.length && !c.answered_at) { c.answered_at = iso(); await emit(members(c), 'calls', 'UPDATE', { ...c }); }
    return others;
  },
  async call_decline(me, { p_call }) {
    const c = C(p_call); await setPart(c, me, { state: 'declined', left_at: iso() });
    if (c.room_id === D && !c.answered_at) await endCall(c);
  },
  async call_leave(me, { p_call }) {
    const c = C(p_call); if (P(c.id, me)?.state === 'joined') await setPart(c, me, { state: 'left', left_at: iso() });
    if (c.status === 'active' && (c.room_id === D || !joinedOf(c).length)) await endCall(c);
  },
  async call_heartbeat(me, { p_call }) { const c = C(p_call); return !!c && c.status === 'active' && P(c.id, me)?.state === 'joined'; },
  async call_signal(me, { p_call, p_to, p_kind, p_payload }) {
    const c = C(p_call);
    if (!c || c.status !== 'active') throw new Error('Der Anruf ist schon vorbei');
    if (P(c.id, me)?.state !== 'joined') throw new Error('Du bist nicht in diesem Anruf');
    if (P(c.id, p_to)?.state !== 'joined') throw new Error('Diese Person ist nicht im Anruf');
    SV.stats[p_kind] = (SV.stats[p_kind] || 0) + 1;
    await emit([p_to], 'call_signals', 'INSERT', { id: SV.sig++, call_id: p_call, from_user: me, to_user: p_to, kind: p_kind, payload: p_payload, created_at: iso() });
  },
};
SV.stats = {};

/* ---------- Seiten ---------- */
function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const [ALICE, BOB, CARL, DORA, STD, D, MISSED, FULL] = sc.ids;
  const prof = (id, username, color) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: sc.banned && id === sc.me ? iso(1e5) : null });
  const profiles = [prof(ALICE, 'alice', 20), prof(BOB, 'bob', 140), prof(CARL, 'carl', 260), prof(DORA, 'dora', 320), prof('50000000-0000-0000-0000-000000000005', 'emil', 200)];
  const rooms = [
    { id: STD, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null, game_id: null, call_id: null };
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Wer ist heute Abend da?', created_at: iso(9e6), ...M0 },
    { id: 20, room_id: D, user_id: BOB, body: 'Hey, hast du kurz Zeit?', created_at: iso(8e6), ...M0 },
  ];
  const calls = [], call_participants = [];
  if (sc.history) {
    // verpasster Anruf von bob (alice war nicht dabei) und ein voller Gruppenanruf
    calls.push({ id: MISSED, room_id: D, started_by: BOB, status: 'ended', created_at: iso(7e6), answered_at: null, ended_at: iso(7e6 - 60e3), message_id: 21 });
    call_participants.push({ call_id: MISSED, user_id: BOB, state: 'left', joined_at: iso(7e6), left_at: iso(7e6 - 60e3), seen_at: iso(7e6) }, { call_id: MISSED, user_id: ALICE, state: 'invited', joined_at: null, left_at: null, seen_at: iso(7e6) });
    messages.push({ id: 21, room_id: D, user_id: BOB, body: '📹 Videoanruf', created_at: iso(7e6), ...M0, call_id: MISSED });
    calls.push({ id: FULL, room_id: STD, started_by: BOB, status: 'active', created_at: iso(120e3), answered_at: iso(110e3), ended_at: null, message_id: 11 });
    for (const u of [BOB, CARL, DORA, '50000000-0000-0000-0000-000000000005']) call_participants.push({ call_id: FULL, user_id: u, state: 'joined', joined_at: iso(110e3), left_at: null, seen_at: iso(3e3) });
    call_participants.push({ call_id: FULL, user_id: ALICE, state: 'invited', joined_at: null, left_at: null, seen_at: iso(120e3) });
    messages.push({ id: 11, room_id: STD, user_id: BOB, body: '📹 Videoanruf', created_at: iso(120e3), ...M0, call_id: FULL });
  }
  const call_settings = sc.maxPeople ? [{ id: true, max_people: sc.maxPeople }] : [];
  const db = { call_settings, profiles, rooms, room_members: [mem(STD, ALICE), mem(STD, BOB), mem(STD, CARL), mem(STD, DORA), mem(STD, '50000000-0000-0000-0000-000000000005'), mem(D, ALICE), mem(D, BOB)], messages, reactions: [], room_pins: [], calls, call_participants, call_signals: [] };
  try { localStorage.removeItem('tab'); } catch {}
  const fwd = name => args => window.__callrpc(name, args);
  window.__MOCK = {
    me: sc.me, banned: !!sc.banned, presence: {}, db,
    rpc: {
      is_site_admin: () => false,
      ...(sc.history ? {} : Object.fromEntries(['call_start', 'call_join', 'call_decline', 'call_leave', 'call_heartbeat', 'call_signal'].map(n => [n, fwd(n)]))),
    },
  };
}
const IDS = [ALICE, BOB, CARL, DORA, STD, D, MISSED, FULL];

async function newPage(browser, me, sc = {}, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.mobile, isMobile: !!opts.mobile, permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', me.slice(0, 2), e.message); fails++; });
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404/.test(m.text())) console.log('console', me.slice(0, 2), m.text()); });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: MOCK }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: MOCK });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.exposeFunction('__callrpc', async (name, args) => { await sleep(RTT); return RPC[name](me, args || {}); });
  await page.addInitScript(setup, { me, ids: IDS, ...sc });
  SV.pages.set(me, page);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openChat = async (page, name) => { await page.locator('.ri').filter({ hasText: name }).first().click(); await page.waitForSelector('#chat:not(.hidden)'); };
// verbundene Gegenstellen und ob von ihnen wirklich Bild ankommt
const peerInfo = page => page.evaluate(() => [...document.querySelectorAll('#callv .cv-tile')].map(t => {
  const v = t.querySelector('video'); return { uid: t.dataset.uid, w: v?.videoWidth || 0, conn: !t.querySelector('.cv-conn'), micOff: !!t.querySelector('.cv-lab .i-micoff'), camOff: !!t.querySelector('.cv-ph') };
}));
async function waitVideo(page, n, what) {
  try {
    await page.waitForFunction(n => { const t = [...document.querySelectorAll('#callv .cv-tile')]; return t.length === n && t.every(x => (x.querySelector('video')?.videoWidth || 0) > 0 && !x.querySelector('.cv-conn')); }, n, { timeout: 15000 });
    ok(true, what);
  } catch { ok(false, what + ' ' + JSON.stringify(await peerInfo(page))); }
}
function reset() { SV.calls = []; SV.parts = []; SV.pages.clear(); SV.stats = {}; SV.banned.clear(); }

export { newPage, reset, SV, ALICE, BOB, CARL, DORA, STD, D, sleep, openChat, ORIGIN, RTT, ROOT };
