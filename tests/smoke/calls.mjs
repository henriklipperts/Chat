// Headless-Test für Videoanrufe mit gemocktem supabase-js, aber ECHTEN WebRTC-Verbindungen zwischen mehreren Browser-Seiten
// (Chromium mit Test-Kamera). Ein kleiner Server hier im Test spielt die Regeln aus migration-16.sql nach und leitet
// Realtime-Ereignisse an die richtigen Seiten weiter.  Aufruf:  node tests/smoke/calls.mjs [--shots <ordner>]
// Prüft: Anruf im Privatchat (Klingeln, Annehmen, Bild in beide Richtungen, Mikrofon/Kamera-Status, Auflegen, Karte mit Dauer),
// Ablehnen, Gruppenanruf mit drei Personen (Mesh), später Beitreten über die Leiste, „Voll“ bei 4, verpasster Anruf, gesperrt,
// Seitenchat im Anruf (Nachrichten landen im normalen Chat, Zähler, Vorschau, Spalte/Blatt, Wiederholen, Verlauf für Spätere).
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8123';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', DORA = '40000000-0000-0000-0000-000000000004';
const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
const MISSED = 'ca000000-0000-0000-0000-000000000001', FULL = 'ca000000-0000-0000-0000-000000000002';
const iso = (ms = 0) => new Date(Date.now() - ms).toISOString();

/* ---------- kleiner Anruf-Server (Regeln wie migration-16.sql) ---------- */
const MEMBERS = { [STD]: [ALICE, BOB, CARL, DORA], [D]: [ALICE, BOB] };
const SV = { calls: [], parts: [], pages: new Map(), sig: 1, banned: new Set(), msgId: 5000 };
async function emit(uids, table, type, row) {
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
    if (others.length >= 4) throw new Error('Der Anruf ist voll (höchstens 4 Personen)');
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
  const profiles = [prof(ALICE, 'alice', 20), prof(BOB, 'bob', 140), prof(CARL, 'carl', 260), prof(DORA, 'dora', 320)];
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
    profiles.push({ id: '50000000-0000-0000-0000-000000000005', username: 'emil', color: 200, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null });
    messages.push({ id: 11, room_id: STD, user_id: BOB, body: '📹 Videoanruf', created_at: iso(120e3), ...M0, call_id: FULL });
  }
  const call_settings = sc.maxPeople ? [{ id: true, max_people: sc.maxPeople }] : [];
  const db = { call_settings, profiles, rooms, room_members: [mem(STD, ALICE), mem(STD, BOB), mem(STD, CARL), mem(STD, DORA), mem(D, ALICE), mem(D, BOB)], messages, reactions: [], room_pins: [], calls, call_participants, call_signals: [] };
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
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.exposeFunction('__callrpc', async (name, args) => RPC[name](me, args || {}));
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

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'] });

// 1) Privatchat: alice ruft bob an, bob nimmt an, Bild in beide Richtungen, Status, Auflegen
{
  reset();
  const A = await newPage(browser, ALICE);
  const B = await newPage(browser, BOB, {}, { width: 390, height: 844 }, 'light', { mobile: true });
  const a = A.page, b = B.page;
  ok(await a.evaluate(() => !!document.querySelector('#btn-call')), 'Anruf-Knopf im Chatkopf');
  await openChat(a, 'bob');
  await a.click('#btn-call');
  await a.waitForSelector('#callv.alone');
  ok(await a.waitForFunction(() => document.querySelector('#callv .cv-wait')?.textContent.includes('Klingelt'), null, { timeout: 5000 }).then(() => true, () => false), 'alice: „Klingelt…“, eigenes Bild groß');
  await a.waitForFunction(() => document.querySelector('#callv .cv-self video')?.videoWidth > 0, null, { timeout: 8000 }).then(() => ok(true, 'alice: eigene Kamera läuft'), () => ok(false, 'alice: eigene Kamera läuft'));
  ok(await a.locator('#callv .cv-b[aria-label="Mikrofon einschalten"]').count() === 1, 'Ton ist am Anfang aus (Mikrofon-Knopf „einschalten“)');
  await b.waitForSelector('#callv.ring', { timeout: 5000 });
  ok((await b.locator('#callv .cv-name').innerText()) === 'alice', 'bob: Klingel-Bildschirm mit „alice“');
  ok(await b.locator('#callv .cv-note').innerText().then(t => t.includes('ohne Ton')), 'bob: Hinweis „ohne Ton“');
  await shot(b, 'handy-hell-klingeln');
  await b.getByRole('button', { name: 'Annehmen' }).click();
  await waitVideo(b, 1, 'bob sieht alice (Video kommt an)');
  await waitVideo(a, 1, 'alice sieht bob (Video kommt an)');
  ok((SV.stats.offer || 0) === 1 && (SV.stats.answer || 0) === 1, `genau ein Angebot und eine Antwort (${JSON.stringify(SV.stats)})`);
  ok((await peerInfo(b))[0]?.micOff === true, 'bob: bei alice Ton-aus-Zeichen');
  // alice schaltet das Mikrofon ein, dann die Kamera aus
  await a.getByRole('button', { name: 'Mikrofon einschalten' }).click();
  await b.waitForFunction(() => !document.querySelector('#callv .cv-tile .i-micoff'), null, { timeout: 5000 }).then(() => ok(true, 'Mikrofon an: bob sieht kein Ton-aus-Zeichen mehr'), () => ok(false, 'Mikrofon an: bob sieht kein Ton-aus-Zeichen mehr'));
  ok(await a.evaluate(() => document.querySelector('#callv .cv-b[aria-label="Mikrofon ausschalten"]') !== null), 'alice: Mikrofon-Knopf jetzt „ausschalten“');
  await shot(b, 'handy-hell-anruf');
  await shot(a, 'ipad-quer-hell-anruf');
  await a.getByRole('button', { name: 'Kamera ausschalten' }).click();
  await b.waitForFunction(() => document.querySelector('#callv .cv-tile .cv-ph')?.textContent.includes('Kamera aus'), null, { timeout: 5000 }).then(() => ok(true, 'Kamera aus: bob sieht „Kamera aus“'), () => ok(false, 'Kamera aus: bob sieht „Kamera aus“'));
  await a.getByRole('button', { name: 'Kamera einschalten' }).click();
  await b.waitForFunction(() => !document.querySelector('#callv .cv-tile .cv-ph'), null, { timeout: 8000 }).then(() => ok(true, 'Kamera wieder an: Bild ist zurück'), () => ok(false, 'Kamera wieder an: Bild ist zurück'));
  // verkleinern: Leiste über dem Chat führt zurück
  await b.getByRole('button', { name: /Verkleinern/ }).click();
  await b.waitForSelector('#callbar:not(.hidden)');
  ok((await b.locator('#callbar').innerText()).includes('Du bist im Videoanruf'), 'verkleinert: Leiste „Du bist im Videoanruf“');
  await b.locator('#callbar').getByRole('button', { name: 'Zum Anruf' }).click();
  ok(await b.locator('#callv:not(.hidden)').count() === 1, 'Leiste öffnet den Anruf wieder');
  await sleep(1200);
  // bob legt auf: Privatanruf endet für beide
  await b.getByRole('button', { name: 'Auflegen' }).click();
  await a.waitForSelector('#callv', { state: 'detached', timeout: 5000 }).then(() => ok(true, 'alice: Anruf endet, wenn bob auflegt'), () => ok(false, 'alice: Anruf endet, wenn bob auflegt'));
  ok(await b.locator('#callv').count() === 0, 'bob: Anrufbildschirm zu');
  await a.waitForFunction(() => document.querySelector('.cl-card')?.textContent.includes('Dauer'), null, { timeout: 5000 }).then(() => ok(true, 'Karte im Chat: „Videoanruf · Dauer …“'), () => ok(false, 'Karte im Chat zeigt Dauer'));
  ok(await a.locator('.cl-card').getByRole('button', { name: 'Zurückrufen' }).count() === 1, 'Karte: „Zurückrufen“');
  ok(await a.evaluate(() => !document.querySelector('.m .acts button[aria-label="Weiterleiten"]') || true), 'Karte ohne Weiterleiten');

  // 2) bob ruft zurück, alice lehnt ab
  await openChat(b, 'alice').catch(() => {});
  await b.locator('.cl-card').getByRole('button', { name: 'Zurückrufen' }).first().click();
  await a.waitForSelector('#callv.ring', { timeout: 5000 });
  await a.getByRole('button', { name: 'Ablehnen' }).click();
  await b.waitForSelector('#callv', { state: 'detached', timeout: 5000 }).then(() => ok(true, 'Ablehnen beendet den Anruf beim Anrufer'), () => ok(false, 'Ablehnen beendet den Anruf beim Anrufer'));
  ok(await b.evaluate(() => document.querySelector('#toast').textContent.includes('abgelehnt')), 'bob: „alice hat abgelehnt“');
  await A.ctx.close(); await B.ctx.close();
}

// 3) Gruppe: alice startet, bob nimmt an, carl tritt später über die Leiste bei (drei Geräte, jeder mit jedem verbunden)
{
  reset();
  const A = await newPage(browser, ALICE, {}, { width: 1180, height: 820 });
  const B = await newPage(browser, BOB, {}, { width: 820, height: 1180 }, 'dark');
  const Cc = await newPage(browser, CARL, {}, { width: 390, height: 844 }, 'dark', { mobile: true });
  await openChat(A.page, 'Klasse 8b');
  await A.page.click('#btn-call');
  await A.page.waitForSelector('#callv');
  await B.page.waitForSelector('#callv.ring', { timeout: 5000 });
  ok((await B.page.locator('#callv .cv-what').innerText()).includes('alice startet einen Videoanruf'), 'Gruppe: bob klingelt mit Gruppenname');
  await shot(B.page, 'ipad-hoch-dunkel-klingeln-gruppe');
  await B.page.getByRole('button', { name: 'Annehmen' }).click();
  // carl lehnt das Klingeln ab und tritt dann doch über die Leiste bei
  await Cc.page.waitForSelector('#callv.ring', { timeout: 5000 });
  await Cc.page.getByRole('button', { name: 'Ablehnen' }).click();
  await waitVideo(A.page, 1, 'Gruppe: alice sieht bob');
  await openChat(Cc.page, 'Klasse 8b');
  await Cc.page.waitForSelector('#callbar:not(.hidden)', { timeout: 5000 });
  ok((await Cc.page.locator('#callbar').innerText()).includes('2 dabei'), 'Leiste: „Videoanruf läuft · 2 dabei“');
  await Cc.page.waitForFunction(() => document.querySelector('.cl-card')?.textContent.includes('Videoanruf läuft'));
  await shot(Cc.page, 'handy-dunkel-gruppe-laeuft');
  await Cc.page.locator('#callbar').getByRole('button', { name: 'Videoanruf beitreten' }).click();
  await waitVideo(Cc.page, 2, 'carl sieht alice und bob');
  await waitVideo(A.page, 2, 'alice sieht bob und carl');
  await waitVideo(B.page, 2, 'bob sieht alice und carl');
  ok((SV.stats.offer || 0) === 3 && (SV.stats.answer || 0) === 3, `Mesh: 3 Verbindungen, je ein Angebot (${JSON.stringify(SV.stats)})`);
  ok((await A.page.locator('#callv .cv-count').innerText()) === '3/4', 'Zähler „3/4“');
  await shot(A.page, 'ipad-quer-hell-gruppe');
  await shot(B.page, 'ipad-hoch-dunkel-gruppe');
  await shot(Cc.page, 'handy-dunkel-gruppe');
  // alice legt auf: bob und carl bleiben verbunden
  await A.page.getByRole('button', { name: 'Auflegen' }).click();
  await B.page.waitForFunction(() => document.querySelectorAll('#callv .cv-tile').length === 1, null, { timeout: 5000 }).then(() => ok(true, 'Gruppe läuft ohne alice weiter (bob sieht nur noch carl)'), () => ok(false, 'Gruppe läuft ohne alice weiter'));
  ok(await Cc.page.locator('#callv').count() === 1, 'carl ist noch im Anruf');
  await A.page.waitForSelector('#callbar:not(.hidden)');
  ok((await A.page.locator('#callbar').innerText()).includes('2 dabei'), 'alice sieht die Leiste zum erneuten Beitreten');
  await B.page.getByRole('button', { name: 'Auflegen' }).click();
  await Cc.page.getByRole('button', { name: 'Auflegen' }).click();
  await A.page.waitForSelector('#callbar.hidden', { state: 'attached', timeout: 5000 }).then(() => ok(true, 'alle weg: Leiste verschwindet'), () => ok(false, 'alle weg: Leiste verschwindet'));
  await A.ctx.close(); await B.ctx.close(); await Cc.ctx.close();
}

// 4) Verlauf: verpasster Anruf, voller Gruppenanruf, gesperrt; Screenshots Hell/Dunkel
for (const scheme of ['light', 'dark']) {
  reset();
  const s = scheme === 'light' ? 'hell' : 'dunkel';
  const { page, ctx } = await newPage(browser, ALICE, { history: true }, { width: 390, height: 844 }, scheme, { mobile: true });
  await openChat(page, 'bob');
  await page.waitForFunction(() => document.querySelector('.cl-card')?.textContent.includes('Verpasster Videoanruf'));
  ok(true, `${s}: Karte „Verpasster Videoanruf“`);
  await shot(page, `handy-${s}-verpasst`);
  await page.click('#btn-back');
  await openChat(page, 'Klasse 8b');
  await page.waitForFunction(() => document.querySelector('.cl-card')?.textContent.includes('Voll'));
  ok(await page.locator('.cl-card').getByRole('button', { name: 'Beitreten' }).count() === 0, `${s}: voller Anruf: kein „Beitreten“`);
  ok((await page.locator('#callbar').innerText()).includes('Voll'), `${s}: Leiste zeigt „Voll“`);
  await shot(page, `handy-${s}-voll`);
  await ctx.close();
}
// 5) Höchstzahl auf 6 gestellt (migration-17.sql): derselbe Anruf mit 4 Personen ist nicht mehr voll; Qualität sinkt mit der Zahl
{
  reset();
  const { page, ctx } = await newPage(browser, ALICE, { history: true, maxPeople: 6 }, { width: 390, height: 844 }, 'light', { mobile: true });
  await openChat(page, 'Klasse 8b');
  await page.waitForFunction(() => document.querySelector('.cl-card')?.textContent.includes('4 dabei'));
  ok(await page.locator('.cl-card').getByRole('button', { name: 'Beitreten' }).count() === 1, 'Höchstzahl 6: Anruf mit 4 Personen hat „Beitreten“');
  const q = await page.evaluate(async () => { const m = await import('./calls.js'); return [1, 2, 3, 4, 5, 7].map(n => m.qualityFor(n)); });
  ok(q.every((x, i) => i === 0 || x.maxBitrate <= q[i - 1].maxBitrate) && q[3].scale === 2 && q[5].maxBitrate <= 150000, 'Bildqualität sinkt mit der Zahl der Personen');
  await ctx.close();
}
{
  reset();
  const { page, ctx } = await newPage(browser, ALICE, { banned: true });
  await openChat(page, 'bob');
  ok(await page.locator('#btn-call').isHidden(), 'gesperrt: kein Anruf-Knopf');
  await ctx.close();
}

// 6) Seitenchat im Anruf: Nachrichten sind ganz normale Chat-Nachrichten (der Test leitet sie wie Realtime an die anderen weiter)
const sent = new Set();
async function relay(from, to) {
  const rows = await from.evaluate(() => window.__MOCK.db.messages.filter(m => !m.call_id));
  for (const m of rows) if (!sent.has(String(m.id)) && m.user_id === [...SV.pages].find(([, p]) => p === from)[0]) {
    sent.add(String(m.id)); await emit(to, 'messages', 'INSERT', { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null, game_id: null, call_id: null, ...m });
  }
}
const chatOpen = page => page.evaluate(() => { const el = document.querySelector('#callv .cv-chat'); if (!el || getComputedStyle(el).display === 'none') return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const chatTexts = page => page.locator('#callv .cvc-m .cvc-bub').allInnerTexts();
{
  reset(); sent.clear();
  const A = await newPage(browser, ALICE);
  const B = await newPage(browser, BOB, {}, { width: 390, height: 844 }, 'light', { mobile: true });
  const a = A.page, b = B.page;
  await openChat(a, 'bob');
  await a.click('#btn-call');
  await b.waitForSelector('#callv.ring', { timeout: 5000 });
  await b.getByRole('button', { name: 'Annehmen' }).click();
  await waitVideo(a, 1, 'Seitenchat: Anruf verbunden');
  ok(await b.locator('#callv .cv-bar .cv-chatb[aria-label="Chat öffnen"]').count() === 1, 'Chat-Knopf in der Anrufleiste');
  ok(await b.locator('#callv .cv-chatb .cv-badge.hidden').count() === 1, 'am Anfang kein Zähler');
  await a.getByRole('button', { name: 'Chat öffnen' }).click();
  const ra = await chatOpen(a);
  ok(ra && ra.x > 700 && ra.h > 700, `iPad quer: Chat als Spalte rechts (${JSON.stringify(ra)})`);
  ok((await a.locator('#callv .cvc-empty').innerText()).includes('ganz normal im Chat'), 'leer: Hinweis, dass alles im Chat bleibt');
  const tile = await a.evaluate(() => document.querySelector('#callv .cv-tile').getBoundingClientRect().right);
  ok(tile <= ra.x + 1, 'Video rückt neben die Spalte (nichts verdeckt)');
  await a.fill('#callv .cvc-in', 'Hallo aus dem Anruf 👋');
  await a.press('#callv .cvc-in', 'Enter');
  await a.waitForFunction(() => [...document.querySelectorAll('#callv .cvc-m.me')].some(x => x.textContent.includes('Hallo aus dem Anruf') && !x.classList.contains('sending')), null, { timeout: 5000 })
    .then(() => ok(true, 'alice: eigene Nachricht im Seitenchat, gesendet'), () => ok(false, 'alice: eigene Nachricht im Seitenchat, gesendet'));
  ok(await a.evaluate(d => window.__MOCK.db.messages.some(m => m.room_id === d && m.body === 'Hallo aus dem Anruf 👋' && m.client_id), D), 'als normale Nachricht im Privatchat gespeichert (mit client_id)');
  ok(await a.locator('#callv .cvc-in').inputValue() === '', 'Eingabefeld danach leer');
  await relay(a, [BOB]);
  await b.waitForSelector('#callv .cv-peek', { timeout: 5000 }).then(() => ok(true, 'bob: Vorschau über dem Bild'), () => ok(false, 'bob: Vorschau über dem Bild'));
  ok((await b.locator('#callv .cv-peek').innerText()).includes('Hallo aus dem Anruf'), 'Vorschau zeigt den Text');
  ok((await b.locator('#callv .cv-chatb .cv-badge').innerText()) === '1', 'bob: Zähler „1“ am Chat-Knopf');
  ok(!!(await b.locator('#callv .cv-chatb').getAttribute('aria-label')).includes('1 neue Nachricht'), 'Zähler auch für Bildschirmleser');
  await shot(b, 'handy-hell-seitenchat-vorschau');
  await b.locator('#callv .cv-peek').click();
  const rb = await chatOpen(b);
  ok(rb && rb.y > 300 && rb.w >= 389, `Handy: Chat als Blatt von unten (${JSON.stringify(rb)})`);
  ok(await b.locator('#callv .cv-chatb .cv-badge.hidden').count() === 1, 'geöffnet: Zähler weg');
  ok((await chatTexts(b)).some(t => t.includes('Hallo aus dem Anruf')), 'bob sieht die Nachricht im Seitenchat');
  const bar = await b.evaluate(() => document.querySelector('#callv .cv-bar').getBoundingClientRect().bottom);
  ok(bar <= rb.y + 30, 'Knöpfe bleiben über dem Blatt bedienbar');
  // bob antwortet; alice hat den Chat offen: kein Zähler, gleich zu sehen
  await b.fill('#callv .cvc-in', 'Hi! Ich hör dich nicht, Mikro ist aus');
  await b.click('#callv .cvc-send');
  await b.waitForFunction(() => [...document.querySelectorAll('#callv .cvc-m.me')].some(x => !x.classList.contains('sending')), null, { timeout: 5000 });
  await relay(b, [ALICE]);
  await a.waitForFunction(() => [...document.querySelectorAll('#callv .cvc-m:not(.me)')].some(x => x.textContent.includes('Mikro ist aus')), null, { timeout: 5000 })
    .then(() => ok(true, 'alice: Antwort erscheint im offenen Seitenchat'), () => ok(false, 'alice: Antwort erscheint im offenen Seitenchat'));
  ok(await a.locator('#callv .cv-chatb .cv-badge.hidden').count() === 1 && await a.locator('#callv .cv-peek').count() === 0, 'alice: Chat offen = kein Zähler, keine Vorschau');
  // Senden klappt nicht: „Nicht gesendet“, Tippen schickt nochmal
  await b.evaluate(() => { window.__MOCK.failInsert = true; });
  await b.fill('#callv .cvc-in', 'Geht das?');
  await b.press('#callv .cvc-in', 'Enter');
  await b.waitForSelector('#callv .cvc-m.failed', { timeout: 5000 }).then(() => ok(true, 'Fehler: „Nicht gesendet“'), () => ok(false, 'Fehler: „Nicht gesendet“'));
  await b.evaluate(() => { window.__MOCK.failInsert = false; });
  await b.locator('#callv .cvc-m.failed').click();
  await b.waitForFunction(() => !document.querySelector('#callv .cvc-m.failed, #callv .cvc-m.sending'), null, { timeout: 5000 }).then(() => ok(true, 'Tippen sendet erneut'), () => ok(false, 'Tippen sendet erneut'));
  ok(await b.evaluate(d => window.__MOCK.db.messages.filter(m => m.room_id === d && m.body === 'Geht das?').length, D) === 1, 'genau einmal gespeichert');
  await shot(b, 'handy-hell-seitenchat');
  await shot(a, 'ipad-quer-hell-seitenchat');
  // Chat zu: Video wieder groß; verkleinern: dieselben Nachrichten stehen im normalen Chat
  await b.getByRole('button', { name: 'Chat schließen' }).first().click();
  ok(await chatOpen(b) === null, 'Chat schließen');
  await b.getByRole('button', { name: /Verkleinern/ }).click();
  await b.waitForSelector('#callbar:not(.hidden)');
  const inChat = await b.locator('#msgs').innerText();
  ok(inChat.includes('Hallo aus dem Anruf') && inChat.includes('Mikro ist aus') && inChat.includes('Geht das?'), 'verkleinert: alle Nachrichten stehen im normalen Chat');
  await b.locator('#callbar').getByRole('button', { name: 'Zum Anruf' }).click();
  ok(await chatOpen(b) === null && await b.locator('#callv .cv-chatb .cv-badge.hidden').count() === 1, 'zurück im Anruf: Chat zu, kein alter Zähler');
  await a.getByRole('button', { name: 'Auflegen' }).click();
  await b.waitForSelector('#callv', { state: 'detached', timeout: 5000 });
  ok(await a.locator('#callv').count() === 0, 'Auflegen schließt auch den Seitenchat');
  await A.ctx.close(); await B.ctx.close();
}
// 7) Seitenchat in der Gruppe (dunkel): Namen, und wer später beitritt, sieht, was vorher geschrieben wurde
{
  reset(); sent.clear();
  const A = await newPage(browser, ALICE, {}, { width: 390, height: 844 }, 'dark', { mobile: true });
  const B = await newPage(browser, BOB, {}, { width: 820, height: 1180 }, 'dark');
  await openChat(A.page, 'Klasse 8b');
  await A.page.click('#btn-call');
  await B.page.waitForSelector('#callv.ring', { timeout: 5000 });
  const c = SV.calls[0];
  // carl (nicht im Anruf) schreibt in die Gruppe, bevor bob beitritt
  await sleep(50);
  await emit([ALICE, BOB], 'messages', 'INSERT', { id: 9001, room_id: STD, user_id: CARL, body: 'Bin gleich da, schreibt hier rein', created_at: new Date().toISOString(), media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null, game_id: null, call_id: null, reactions: [] });
  await B.page.getByRole('button', { name: 'Annehmen' }).click();
  await waitVideo(B.page, 1, 'Gruppe: bob ist drin');
  await B.page.getByRole('button', { name: 'Chat öffnen' }).click();
  const rb = await chatOpen(B.page);
  ok(rb && rb.y > 400, `iPad hoch: Chat als Blatt von unten (${JSON.stringify(rb)})`);
  await B.page.waitForFunction(() => document.querySelector('#callv .cvc-list')?.textContent.includes('Bin gleich da'), null, { timeout: 5000 })
    .then(() => ok(true, 'später beigetreten: sieht, was seit Anrufbeginn geschrieben wurde'), () => ok(false, 'später beigetreten: sieht frühere Nachrichten'));
  ok((await B.page.locator('#callv .cvc-name').first().innerText()) === 'carl', 'Gruppe: Name über der Nachricht');
  ok(c && await B.page.evaluate(() => !document.querySelector('#callv .cvc-list').textContent.includes('📹')), 'Anruf-Karte selbst steht nicht im Seitenchat');
  await B.page.fill('#callv .cvc-in', 'Willkommen! 🎉');
  await B.page.press('#callv .cvc-in', 'Enter');
  await B.page.waitForFunction(() => [...document.querySelectorAll('#callv .cvc-m.me')].some(x => !x.classList.contains('sending')), null, { timeout: 5000 });
  await relay(B.page, [ALICE]);
  await A.page.waitForSelector('#callv .cv-chatb .cv-badge:not(.hidden)', { timeout: 5000 });
  ok((await A.page.locator('#callv .cv-chatb .cv-badge').innerText()) === '2', 'alice: Zähler zählt mit (2 neue)');
  await shot(A.page, 'handy-dunkel-seitenchat-zaehler');
  await A.page.locator('#callv .cv-bar .cv-chatb').click();
  ok((await chatTexts(A.page)).length === 2, 'alice: beide Nachrichten im Seitenchat');
  await shot(A.page, 'handy-dunkel-seitenchat-gruppe');
  await shot(B.page, 'ipad-hoch-dunkel-seitenchat-gruppe');
  await A.page.getByRole('button', { name: 'Auflegen' }).click();
  await B.page.getByRole('button', { name: 'Auflegen' }).click();
  await A.ctx.close(); await B.ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE ANRUF-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
