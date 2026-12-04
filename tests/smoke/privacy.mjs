// Headless-Smoke-Test für Chat-Anfragen, Blockieren, Stummschalten und „Wer darf mich anschreiben?“ (migration-24.sql),
// mit gemocktem supabase-js. Aufruf:  node tests/smoke/privacy.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8126';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };
const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
const EMIL = '50000000-0000-0000-0000-000000000000', FINN = '51000000-0000-0000-0000-000000000000', GRETA = '52000000-0000-0000-0000-000000000000';
const G = '6a000000-0000-0000-0000-00000000000a', D = 'd0000000-0000-0000-0000-00000000000d', D2 = 'd2000000-0000-0000-0000-00000000000d', P = 'd3000000-0000-0000-0000-00000000000d';

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const EMIL = '50000000-0000-0000-0000-000000000000', FINN = '51000000-0000-0000-0000-000000000000', GRETA = '52000000-0000-0000-0000-000000000000';
  const G = '6a000000-0000-0000-0000-00000000000a', D = 'd0000000-0000-0000-0000-00000000000d', D2 = 'd2000000-0000-0000-0000-00000000000d', P = 'd3000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  const prof = (id, username, color, status) => ({ id, username, color, status, avatar_path: null, created_at: iso(5e9), banned_at: null });
  const profiles = [prof(ALICE, 'alice', 20, 'Lerne gerade'), prof(BOB, 'bob', 140, null), prof(CARO, 'caro.m', 300, 'Mathe!'), prof(DANA, 'dana', 200, null),
    prof(EMIL, 'emil', 40, null), prof(FINN, 'finn', 90, 'Fußball ⚽'), prof(GRETA, 'greta', 260, null)];
  const rooms = [
    { id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
    { id: D2, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
    { id: P, name: null, kind: 'dm', is_public: false, created_at: iso(6e5), avatar_path: null },
  ];
  const mem = (room, user, role = 'member', last = 9e6, muted = false) => ({ room_id: room, user_id: user, role, last_read: iso(last), joined_at: iso(3e9), muted });
  const room_members = [mem(G, me, 'member', 9.5e6, true), mem(G, BOB, 'admin'), mem(G, CARO), mem(G, DANA), mem(D, me, 'member', 2e6), mem(D, BOB), mem(D2, me, 'member', 0), mem(D2, CARO), mem(P, me, 'member', 0)];
  const M = (id, room, user, body, ago) => ({ id, room_id: room, user_id: user, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false });
  const messages = [M(10, G, BOB, 'Morgen Ausflug 🚌', 9e6), M(11, G, CARO, 'Ich bin dabei', 8e6), M(12, G, DANA, 'Ich auch', 7e6), M(2, D, BOB, 'Hi Alice', 18e5),
    M(3, D2, CARO, 'Hast du Mathe?', 7.2e6), M(4, P, ALICE, 'Hi Greta, hast du die Hausaufgaben für Deutsch?', 3e5)];
  window.__calls = [];
  const db = { profiles, rooms, room_members, messages, reactions: [], room_pins: [], user_seen: [] };
  const priv = sc.noMig ? null : {
    policy: 'all', blocked: [DANA], hidden: [CARO],
    requests: [
      { id: 'q1', from: EMIL, room_id: 'r-emil', created_at: iso(36e5), updated_at: iso(30e5), messages: [{ id: 91, body: 'Hey, ich bin Emil aus der 8a 👋', created_at: iso(36e5) }, { id: 92, body: 'Kannst du mir die Mathe-Aufgaben schicken?', created_at: iso(30e5) }] },
      { id: 'q2', from: FINN, room_id: 'r-finn', created_at: iso(72e5), updated_at: iso(72e5), messages: [{ id: 93, body: 'Spielst du am Samstag mit?', created_at: iso(72e5) }] },
    ],
  };
  const reqs = sc.noMig ? [] : [{ id: 'q9', room_id: P, to: GRETA }];
  const rpc = { is_site_admin: () => false, touch_seen: () => null };
  if (!sc.noMig) {
    rpc.my_chat_list = () => {
      const mine = db.room_members.filter(m => m.user_id === me);
      return {
        rooms: mine.map(x => {
          const r = db.rooms.find(y => y.id === x.room_id); if (!r) return null;
          const msgs = db.messages.filter(m => m.room_id === r.id).sort((a, b) => a.created_at < b.created_at ? 1 : -1);
          const q = reqs.find(y => y.room_id === r.id);
          return { room: r, last_read: x.last_read, role: x.role, muted: !!x.muted, req: q ? { id: q.id, to: q.to, n: msgs.length } : null,
            members: db.room_members.filter(m => m.room_id === r.id).map(m => ({ user_id: m.user_id, role: m.role, last_read: m.last_read })),
            last: msgs[0] || null, unread: msgs.filter(m => m.created_at > x.last_read && m.user_id !== me).length, ment: [] };
        }).filter(Boolean),
        profiles: db.profiles,
        privacy: window.__MOCK.priv,
      };
    };
    rpc.accept_chat_request = a => {
      const q = priv.requests.find(x => x.id === a.p_id); priv.requests = priv.requests.filter(x => x.id !== a.p_id);
      db.rooms.push({ id: q.room_id, name: null, kind: 'dm', is_public: false, created_at: q.created_at, avatar_path: null });
      db.room_members.push({ room_id: q.room_id, user_id: me, role: 'member', last_read: new Date().toISOString(), joined_at: new Date().toISOString(), muted: false },
        { room_id: q.room_id, user_id: q.from, role: 'member', last_read: q.created_at, joined_at: q.created_at, muted: false });
      q.messages.forEach(m => db.messages.push({ ...m, room_id: q.room_id, user_id: q.from, media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false }));
      return q.room_id;
    };
    rpc.decline_chat_request = a => { const q = priv.requests.find(x => x.id === a.p_id); priv.requests = priv.requests.filter(x => x.id !== a.p_id); if (a.p_block) priv.blocked.push(q.from); return null; };
    rpc.withdraw_chat_request = a => { db.room_members = db.room_members.filter(m => m.room_id !== a.p_room); reqs.length = 0; return null; };
    rpc.block_user = a => { priv.blocked.push(a.p_user); return null; };
    rpc.unblock_user = a => { priv.blocked = priv.blocked.filter(x => x !== a.p_user); return null; };
    rpc.set_dm_policy = a => { priv.policy = a.p_policy; return null; };
    rpc.set_room_muted = a => { db.room_members.find(m => m.room_id === a.p_room && m.user_id === me).muted = a.p_muted; return null; };
  }
  window.__MOCK = { me, banned: false, presence: {}, db, rpc, priv };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 1, hasTouch: !!opts.mobile, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(300);
  return { page, ctx };
}
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).map(c => c[2]), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openChat = async (page, title) => { await page.locator('#roomlist .ri', { hasText: title }).first().click(); await page.waitForTimeout(300); };
const vis = (page, sel) => page.locator(sel).isVisible();

const browser = await chromium.launch();

// 1) Chatliste: Anfragen-Eintrag, stumme Gruppe, eigene offene Anfrage
{
  const { page, ctx } = await newPage(browser, {});
  const entry = page.locator('#roomlist .req-entry');
  ok(await entry.count() === 1, 'Eintrag „Chat-Anfragen“ in der Chatliste');
  ok((await entry.textContent()).includes('emil, finn möchten dir schreiben'), 'nennt, wer schreiben möchte');
  ok((await entry.locator('.badge').textContent()) === '2', 'kleiner Zähler am Eintrag');
  ok((await page.locator('#tab-badge').textContent()) === '1', 'Tab-Zähler ohne Anfragen und ohne die stumme Gruppe: ' + await page.locator('#tab-badge').textContent());
  const grp = page.locator('#roomlist .ri', { hasText: 'Klasse 8b' });
  ok(await grp.locator('.r-mute').count() === 1 && await grp.locator('.badge.muted').count() === 1, 'stumme Gruppe: Glocke durchgestrichen, grauer Zähler');
  ok((await page.locator('#roomlist .ri', { hasText: 'greta' }).textContent()).includes('Anfrage gesendet'), 'eigene Anfrage an greta in der Liste markiert');
  // Ton bei neuer Nachricht in der stummen Gruppe: nein
  await page.evaluate(() => { window.__beeps = 0; const AC = window.AudioContext; window.AudioContext = function () { window.__beeps++; return new AC(); }; });
  await shot(page, 'ipad-quer-hell-liste');

  // Anfragen ansehen und annehmen
  await entry.click(); await page.waitForTimeout(250);
  ok(await page.locator('#box .rq').count() === 2, 'zwei Anfragen-Karten');
  ok((await page.locator('#box .rq').first().textContent()).includes('Kannst du mir die Mathe-Aufgaben schicken?'), 'Nachrichten der Anfrage sichtbar');
  await shot(page, 'ipad-quer-hell-anfragen');
  await page.locator('#box .rq', { hasText: 'emil' }).locator('button', { hasText: 'Annehmen' }).click();
  await page.waitForTimeout(400);
  ok((await rpcs(page, 'accept_chat_request'))[0]?.p_id === 'q1', 'Annehmen ruft accept_chat_request');
  ok((await page.locator('#ch-title').textContent()).startsWith('emil'), 'nach dem Annehmen öffnet sich der Chat mit emil');
  ok((await page.locator('#msgs').textContent()).includes('Mathe-Aufgaben'), 'mit den Nachrichten');
  ok((await page.locator('#roomlist .req-entry .badge').textContent()) === '1', 'noch eine Anfrage übrig');

  // Ablehnen (mit Rückfrage)
  await page.locator('#roomlist .req-entry').click(); await page.waitForTimeout(200);
  await page.locator('#box .rq', { hasText: 'finn' }).locator('button', { hasText: 'Ablehnen' }).click(); await page.waitForTimeout(150);
  ok((await page.locator('#box h3').first().textContent()).includes('ablehnen?'), 'Rückfrage vor dem Ablehnen');
  await page.locator('#box .cf-btns .gold').click(); await page.waitForTimeout(300);
  const dec = await rpcs(page, 'decline_chat_request');
  ok(dec[0]?.p_id === 'q2' && dec[0]?.p_block === false, 'Ablehnen ruft decline_chat_request ohne Blockieren');
  ok(await page.locator('#box .rq').count() === 0 && (await page.locator('#box').textContent()).includes('Keine offenen Anfragen'), 'Liste leer');
  await page.click('#box .pfx'); await page.waitForTimeout(250);
  ok(await page.locator('#roomlist .req-entry').count() === 0, 'Eintrag verschwindet ohne Anfragen');

  // Live: neue Anfrage kommt an → Liste wird neu geladen
  const before = (await rpcs(page, 'my_chat_list')).length;
  await page.evaluate(() => { window.__MOCK.priv.requests.push({ id: 'q3', from: '52000000-0000-0000-0000-000000000000', room_id: 'r-x', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), messages: [{ id: 99, body: 'Hallo!', created_at: new Date().toISOString() }] }); });
  await page.evaluate(() => window.__emit('chat_requests', 'INSERT', { id: 'q3', from_user: '52000000-0000-0000-0000-000000000000', to_user: '10000000-0000-0000-0000-000000000001', status: 'pending' }));
  await page.waitForTimeout(600);
  ok((await rpcs(page, 'my_chat_list')).length > before && await page.locator('#roomlist .req-entry').count() === 1, 'neue Anfrage erscheint live');
  await page.evaluate(() => window.__emit('chat_requests', 'DELETE', { id: 'fremd' }));
  const n2 = (await rpcs(page, 'my_chat_list')).length; await page.waitForTimeout(500);
  ok((await rpcs(page, 'my_chat_list')).length === n2, 'fremde Löschungen lösen kein Neuladen aus');

  // stumme Gruppe: neue Nachricht ohne Ton
  await page.evaluate(() => { localStorage.setItem('sound', '1'); });
  await page.evaluate(() => window.__emit('messages', 'INSERT', { id: 500, room_id: '6a000000-0000-0000-0000-00000000000a', user_id: '20000000-0000-0000-0000-000000000002', body: 'Ton?', created_at: new Date().toISOString(), media_type: null, reactions: [] }));
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__beeps) === 0, 'stumme Gruppe: kein Ton');
  await page.evaluate(() => window.__emit('messages', 'INSERT', { id: 501, room_id: 'd0000000-0000-0000-0000-00000000000d', user_id: '20000000-0000-0000-0000-000000000002', body: 'Ton!', created_at: new Date().toISOString(), media_type: null, reactions: [] }));
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__beeps) >= 1, 'normaler Chat: Ton');
  await ctx.close();
}

// 2) Eigene offene Anfrage, blockiert, wurde blockiert
{
  const { page, ctx } = await newPage(browser, {});
  await openChat(page, 'greta');
  ok(await vis(page, '#reqbar') && (await page.locator('#reqbar').textContent()).includes('Anfrage gesendet'), 'offene Anfrage: Hinweis über dem Eingabefeld');
  ok(!(await vis(page, '#btn-attach')) && !(await vis(page, '#btn-call')) && await vis(page, '#inp'), 'offene Anfrage: nur Text, kein Anruf');
  await shot(page, 'ipad-quer-hell-anfrage-gesendet');
  await page.locator('#reqbar button', { hasText: 'Zurückziehen' }).click(); await page.waitForTimeout(150);
  await page.locator('#box .cf-btns .gold').click(); await page.waitForTimeout(300);
  ok((await rpcs(page, 'withdraw_chat_request')).length === 1 && await page.locator('#roomlist .ri', { hasText: 'greta' }).count() === 0, 'Anfrage zurückziehen entfernt den Chat');
  ok(await page.locator('#chat').isHidden(), 'Chat geschlossen');
  // caro hat mich blockiert: kein Online-Status, kein Schreiben
  await page.evaluate(ids => window.__presence(ids), [ALICE, BOB, CARO]); await page.waitForTimeout(300);
  const strip = await page.locator('#roomlist .onl').textContent().catch(() => '');
  ok(strip.includes('bob') && !strip.includes('caro'), 'wer mich blockiert hat, erscheint nicht als online');
  await openChat(page, 'caro.m');
  ok((await page.locator('#ch-sub').textContent()).indexOf('online') < 0, 'Kopfzeile ohne Online-Status');
  ok(await page.locator('#composer').isHidden() && (await page.locator('#reqbar').textContent()).includes('keine Nachrichten mehr'), 'blockiert: Eingabefeld weg, Hinweis da');
  // Profil: blockieren
  await page.click('#btn-back').catch(() => {});
  await openChat(page, 'bob');
  await page.click('#btn-info'); await page.waitForTimeout(200);
  ok(await page.locator('#box .mg-entry', { hasText: 'Stumm schalten' }).count() === 1, 'Info: Stumm schalten');
  await page.locator('#box .mg-entry', { hasText: 'Stumm schalten' }).click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'set_room_muted'))[0]?.p_muted === true && await page.locator('#ch-title .t-mute').count() === 1, 'stumm geschaltet, Symbol in der Kopfzeile');
  await page.locator('#box button', { hasText: 'bob blockieren' }).click(); await page.waitForTimeout(150);
  ok((await page.locator('#box').textContent()).includes('sieht nicht, wann du online bist'), 'Rückfrage erklärt Blockieren');
  await shot(page, 'ipad-quer-hell-blockieren');
  await page.locator('#box .cf-btns .gold').click(); await page.waitForTimeout(400);
  ok((await rpcs(page, 'block_user'))[0]?.p_user === BOB, 'block_user aufgerufen');
  ok((await page.locator('#reqbar').textContent()).includes('Du hast bob blockiert') && await page.locator('#composer').isHidden(), 'Chat zeigt: blockiert');
  await page.click('#box .pfx').catch(() => {});
  await page.locator('#reqbar button', { hasText: 'Entsperren' }).click(); await page.waitForTimeout(300);
  ok((await rpcs(page, 'unblock_user'))[0]?.p_user === BOB && await page.locator('#composer').isVisible(), 'Entsperren im Chat');
  await ctx.close();
}

// 3) Einstellungen: Wer darf mich anschreiben, Blockierte
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#btn-set'); await page.waitForTimeout(250);
  const pol = page.locator('#box .pol-row');
  ok(await pol.count() === 1 && (await pol.locator('button.on').textContent()) === 'Alle', 'Einstellung „Wer darf mich anschreiben?“ (Alle)');
  await pol.locator('button', { hasText: 'Kontakte' }).click(); await page.waitForTimeout(200);
  ok((await rpcs(page, 'set_dm_policy'))[0]?.p_policy === 'contacts', 'Kontakte gespeichert');
  ok((await pol.locator('small').textContent()).includes('privaten Gruppe'), 'Erklärung passt sich an');
  await shot(page, 'ipad-quer-hell-einstellungen');
  await page.locator('#box .srow', { hasText: 'Blockierte Personen' }).click(); await page.waitForTimeout(200);
  ok((await page.locator('#box').textContent()).includes('dana'), 'Liste der Blockierten');
  await page.locator('#box .li', { hasText: 'dana' }).locator('button', { hasText: 'Entsperren' }).click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'unblock_user'))[0]?.p_user === DANA && await page.locator('#box .li', { hasText: 'dana' }).count() === 0, 'dana entsperrt');
  await ctx.close();
}

// 4) Ohne migration-24.sql: alles wie vorher
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  ok(await page.locator('#roomlist .req-entry').count() === 0, 'ohne Migration: kein Anfragen-Eintrag');
  await page.click('#btn-set'); await page.waitForTimeout(200);
  ok(await page.locator('#box .pol-row').count() === 0, 'ohne Migration: keine Einstellung');
  await page.click('#box .pfx');
  await openChat(page, 'bob');
  ok(await page.locator('#reqbar').isHidden() && await page.locator('#composer').isVisible(), 'ohne Migration: Chat normal');
  await ctx.close();
}

// 5) Bildschirmfotos: Handy und iPad, hell und dunkel
if (SHOTS) {
  for (const [vp, name, scheme, mobile] of [[{ width: 390, height: 844 }, 'handy-hell', 'light', true], [{ width: 390, height: 844 }, 'handy-dunkel', 'dark', true],
    [{ width: 820, height: 1180 }, 'ipad-hoch-dunkel', 'dark', false], [{ width: 1180, height: 820 }, 'ipad-quer-dunkel', 'dark', false]]) {
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { dsf: 2, mobile });
    await shot(page, name + '-liste');
    await page.locator('#roomlist .req-entry').click(); await page.waitForTimeout(250); await shot(page, name + '-anfragen');
    await page.click('#box .pfx'); await page.waitForTimeout(200);
    await openChat(page, 'greta'); await shot(page, name + '-anfrage-gesendet');
    if (mobile) await page.click('#btn-back').catch(() => {});
    await openChat(page, 'caro.m'); await shot(page, name + '-blockiert');
    if (mobile) await page.click('#btn-back').catch(() => {});
    await page.click('#btn-set'); await page.waitForTimeout(250);
    await page.locator('#box .pol-row').scrollIntoViewIfNeeded(); await shot(page, name + '-einstellungen');
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} Fehler` : '\nAlles ok');
process.exit(fails ? 1 : 0);
