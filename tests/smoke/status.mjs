// Headless-Smoke-Test für den Status (status.js, migration-37.sql) mit gemocktem supabase-js:
// Leiste in der Chatliste, Ansehen (weiter/zurück, gesehen, Antwort als Privatnachricht), eigene Status (Aufrufe, löschen),
// Posten (Text und Foto, verkleinert), Einstellung „Wer sieht meinen Status?“, Aufräumen, Zitat im Chat, ohne Migration.
// Aufruf:  node tests/smoke/status.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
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
const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003';

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString(), fut = ms => new Date(now + ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const G = '6a000000-0000-0000-0000-00000000000a', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  const prof = (id, username, color) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null });
  const profiles = [prof(ALICE, 'alice', 20), prof(BOB, 'bob', 140), prof(CARO, 'caro.m', 300), prof(DANA, 'dana', 200)];
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null }];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(G, me), mem(G, BOB, 'admin'), mem(G, CARO), mem(G, DANA), mem(D, me), mem(D, BOB)];
  const M = (id, room, user, body, ago, extra = {}) => ({ id, room_id: room, user_id: user, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false, ...extra });
  const messages = [M(10, G, BOB, 'Morgen Ausflug 🚌', 9e6), M(2, D, BOB, 'Hi Alice', 18e5),
    M(3, D, BOB, 'Wie schön!', 9e5, { status_ref: { o: ALICE, k: 'text', t: 'Endlich Ferien ☀️', c: '#11998e' } })];
  const st = (id, user, ago, x) => ({ id, user_id: user, kind: 'text', body: null, bg: 0, font: 0, photo: null, w: null, h: null, created_at: iso(ago), expires_at: fut(864e5 - ago), seen: false, views: null, ...x });
  const items = sc.noStatus ? [] : [
    st('s-a1', ALICE, 3e6, { body: 'Endlich Ferien ☀️', bg: 2, seen: true, views: 2 }),
    st('s-c1', CARO, 2e6, { body: 'Mathe geschafft!', bg: 8, seen: true }),
    st('s-b1', BOB, 5e6, { body: 'Wer kommt mit ins Kino heute Abend? 🍿', bg: 1, font: 2 }),
    st('s-b2', BOB, 1e6, { kind: 'photo', photo: BOB + '/foto-ausflug.jpg', w: 720, h: 960, body: 'Ausflug 🚌' }),
  ];
  window.__calls = [];
  const db = { profiles, rooms, room_members, messages, reactions: [], room_pins: [] };
  const S = { items, policy: 'all' };
  const rpc = { is_site_admin: () => false };
  if (!sc.noMig) Object.assign(rpc, {
    status_feed: () => ({ policy: S.policy, items: S.items }),
    status_seen: a => { const s = S.items.find(x => x.id === a.p_id); if (s) s.seen = true; return null; },
    status_viewers: a => a.p_id === 's-a1' ? [{ user_id: BOB, seen_at: iso(6e5) }, { user_id: CARO, seen_at: iso(18e5) }] : [],
    status_delete: a => { const s = S.items.find(x => x.id === a.p_id); S.items = S.items.filter(x => x.id !== a.p_id); return s?.photo || null; },
    status_set_policy: a => (S.policy = a.p_policy),
    status_cleanup: () => [BOB + '/alt-1.jpg', CARO + '/alt-2.jpg'],
    status_post: a => { const p = a.p, r = { id: 's-new-' + S.items.length, user_id: ALICE, kind: p.kind, body: p.body || null, bg: p.bg || 0, font: p.font || 0, photo: p.photo || null, w: p.w || null, h: p.h || null, created_at: new Date().toISOString(), expires_at: fut(864e5), seen: true, views: 0 }; S.items.push(r); return r; },
    start_dm: a => a.p_username === 'bob' ? D : 'd9000000-0000-0000-0000-00000000000d',
  });
  window.__MOCK = { me, banned: false, presence: {}, db, rpc, images: { [BOB + '/foto-ausflug.jpg']: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#6dd5ed"/><stop offset=".6" stop-color="#2193b0"/><stop offset=".6" stop-color="#3a7d44"/><stop offset="1" stop-color="#1e5128"/></linearGradient></defs><rect width="720" height="960" fill="url(#g)"/><circle cx="560" cy="180" r="80" fill="#ffd200"/><rect x="180" y="520" width="360" height="160" rx="24" fill="#f7971e"/><circle cx="260" cy="690" r="34" fill="#222"/><circle cx="460" cy="690" r="34" fill="#222"/></svg>') } };
  window.__S = S;
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1 }), colorScheme: scheme, serviceWorkers: 'block' });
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
  await page.waitForTimeout(700);
  return { page, ctx };
}
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const calls = (page, kind) => page.evaluate(k => window.__calls.filter(c => c[0] === k), kind);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const names = page => page.locator('#roomlist .st .st-n').allTextContents();
const curId = page => page.locator('.stv').getAttribute('data-id');
const tapRight = async page => { const b = await page.locator('.stv-tap').boundingBox(); await page.mouse.click(b.x + b.width * 0.8, b.y + b.height / 2); await page.waitForTimeout(250); };
const tapLeft = async page => { const b = await page.locator('.stv-tap').boundingBox(); await page.mouse.click(b.x + b.width * 0.1, b.y + b.height / 2); await page.waitForTimeout(250); };

const browser = await chromium.launch();

// 1) Leiste, Ansehen, Antworten, Aufräumen (iPad quer)
{
  const { page, ctx } = await newPage(browser, {});
  ok(await page.locator('#roomlist .st').count() === 1, 'Status-Leiste oben in der Chatliste');
  ok((await names(page)).join(',') === 'Mein Status,bob,caro.m', 'Reihenfolge: Mein Status, dann Neues (bob), dann Gesehenes (caro): ' + (await names(page)).join(','));
  ok(await page.locator('#roomlist .st-u.unseen').count() === 1, 'nur bob hat Neues');
  ok(await page.locator('#roomlist .st-u', { hasText: 'bob' }).locator('circle.new').count() === 2, 'bob: Ring mit 2 farbigen Abschnitten');
  ok(await page.locator('#roomlist .st-u', { hasText: 'caro.m' }).locator('circle.seen').count() === 1, 'caro: grauer Ring');
  const st = await page.locator('#roomlist .st').boundingBox(), first = await page.locator('#roomlist .ri').first().boundingBox();
  ok(st && first && st.y < first.y, 'Leiste steht über den Chats');
  await shot(page, 'ipad-quer-hell-liste');
  // Aufräumen beim Start: abgelaufene Fotos aus dem Speicher löschen
  await page.waitForTimeout(4300);
  ok((await rpcs(page, 'status_cleanup')).length === 1, 'Aufräumen einmal beim Start');
  const rm = (await calls(page, 'remove')).filter(c => c[1] === 'status');
  ok(rm.length === 1 && rm[0][2].length === 2, 'abgelaufene Status-Fotos aus dem Speicher gelöscht');

  await page.locator('#roomlist .st-u', { hasText: 'bob' }).click(); await page.waitForTimeout(300);
  ok(await page.locator('.stv').count() === 1, 'Antippen öffnet den Status im Vollbild');
  ok(await curId(page) === 's-b1', 'beginnt beim ersten ungesehenen');
  ok(await page.locator('.stv-bar').count() === 2, 'zwei Balken oben');
  ok((await page.locator('.stv-text p').textContent()).includes('Kino'), 'Text-Status sichtbar');
  ok((await rpcs(page, 'status_seen')).some(c => c[2].p_id === 's-b1'), 'als gesehen gemeldet');
  await page.locator('.stv-reply input').click();
  await page.waitForTimeout(400);
  await shot(page, 'ipad-quer-hell-ansehen-text');
  await page.locator('.stv-reply input').fill('Ich komme mit!');
  await page.locator('.stv-send').click(); await page.waitForTimeout(400);
  const dm = await rpcs(page, 'start_dm');
  ok(dm.length === 1 && dm[0][2].p_username === 'bob', 'Antwort: Privatchat mit bob');
  const sent = await page.evaluate(() => window.__MOCK.db.messages.find(m => m.body === 'Ich komme mit!'));
  ok(sent && sent.status_ref?.o === '20000000-0000-0000-0000-000000000002' && sent.status_ref.k === 'text' && sent.status_ref.t.includes('Kino') && sent.status_ref.c === '#ff512f', 'Nachricht mit Zitat „Status“ gesendet');
  ok(await page.locator('.stv').count() === 1, 'Status bleibt nach dem Antworten offen');
  await tapRight(page);
  ok(await curId(page) === 's-b2', 'Tippen rechts: nächster Status (Foto)');
  ok(await page.locator('.stv-photo img').count() === 1 && (await page.locator('.stv-cap').textContent()).includes('Ausflug'), 'Foto mit Bildunterschrift');
  ok((await calls(page, 'sign')).concat(await calls(page, 'signMany')).some(c => c[1] === 'status'), 'Foto über signierten Link aus dem Speicher „status“');
  await shot(page, 'ipad-quer-hell-ansehen-foto');
  await tapLeft(page);
  ok(await curId(page) === 's-b1', 'Tippen links: zurück');
  await tapRight(page); await tapRight(page);
  ok(await curId(page) === 's-c1', 'nach bobs letztem Status geht es mit caro weiter');
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  ok(await page.locator('.stv').count() === 0, 'Escape schließt');
  ok(await page.locator('#roomlist .st-u.unseen').count() === 0, 'bob jetzt gesehen: grauer Ring');
  ok((await names(page)).join(',') === 'Mein Status,bob,caro.m', 'alles gesehen: zuletzt gepostet zuerst: ' + (await names(page)).join(','));
  // automatisch weiter
  await page.locator('#roomlist .st-u', { hasText: 'bob' }).click(); await page.waitForTimeout(300);
  ok(await curId(page) === 's-b1', 'alles gesehen: beginnt beim ersten Status');
  await page.waitForTimeout(5600);
  ok(await page.locator('.stv').count() === 1 && await curId(page) === 's-b2', 'läuft nach ein paar Sekunden von selbst weiter');
  await page.keyboard.press('Escape');

  // Zitat im Chat
  await page.locator('#roomlist .ri', { hasText: 'bob' }).click(); await page.waitForTimeout(300);
  const q = page.locator('#msgs .st-quote').first();
  ok(await q.count() === 1 && (await q.textContent()).includes('Antwort auf deinen Status') && (await q.textContent()).includes('Ferien'), 'Antwort auf meinen Status: Zitat in der Nachricht');
  await shot(page, 'ipad-quer-hell-antwort-im-chat');
  await ctx.close();
}

// 2) Eigene Status: Aufrufe, löschen, Posten mit Text und Foto, Einstellung (Handy)
for (const scheme of ['light', 'dark']) {
  const tag = scheme === 'light' ? 'hell' : 'dunkel';
  const { page, ctx } = await newPage(browser, {}, null, scheme, { device: devices['iPhone 13'] });
  ok(await page.locator('#roomlist .st').count() === 1, `Handy ${tag}: Status-Leiste`);
  await shot(page, `handy-${tag}-liste`);
  await page.locator('#roomlist .st-me .st-av > .avatar').click(); await page.waitForTimeout(300);
  ok(await page.locator('.stv.own').count() === 1, `Handy ${tag}: „Mein Status“ zeigt die eigenen Status`);
  ok((await page.locator('.stv-views').textContent()).includes('2 Aufrufe'), `Handy ${tag}: Zahl der Aufrufe`);
  await page.locator('.stv-views').click(); await page.waitForTimeout(400);
  ok((await page.locator('.stv-vr b').allTextContents()).join(',') === 'bob,caro.m', `Handy ${tag}: wer hat gesehen`);
  await shot(page, `handy-${tag}-aufrufe`);
  await page.locator('.stv-sh button').click(); await page.waitForTimeout(150);
  if (scheme === 'light') {
    await page.locator('.stv-head button[title="Mehr"]').click(); await page.waitForTimeout(200);
    await page.locator('.stv-del').click(); await page.waitForTimeout(400);
    ok((await rpcs(page, 'status_delete')).some(c => c[2].p_id === 's-a1'), 'eigenen Status gelöscht');
    ok(await page.locator('.stv').count() === 0, 'danach geschlossen (keiner mehr da)');
    ok(await page.locator('#roomlist .st-me circle.seen').count() === 0, 'Ring bei „Mein Status“ weg');
  } else await page.keyboard.press('Escape');
  // Neuer Text-Status
  await page.locator('#roomlist .st-me .st-plus').click(); await page.waitForTimeout(300);
  ok(await page.locator('.stc textarea').count() === 1, `Handy ${tag}: ＋ öffnet „Neuer Status“`);
  await page.locator('.stc textarea').fill('Wer hat Lust auf Schach? ♟️');
  await page.locator('.stc-tool[title="Farbe ändern"]').click();
  await page.locator('.stc-font').click();
  await page.locator('.stc textarea').evaluate(t => t.blur());
  await shot(page, `handy-${tag}-neu-text`);
  await page.locator('.stc-aud').click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'status_set_policy')).at(-1)?.[2].p_policy === 'contacts', `Handy ${tag}: „Nur Kontakte“ gespeichert`);
  ok((await page.locator('.stc-aud').textContent()) === 'Nur Kontakte', `Handy ${tag}: Knopf zeigt „Nur Kontakte“`);
  await page.locator('.stc-send').click(); await page.waitForTimeout(400);
  const post = (await rpcs(page, 'status_post')).at(-1)?.[2].p;
  ok(post?.kind === 'text' && post.body === 'Wer hat Lust auf Schach? ♟️' && post.font === 1 && Number.isInteger(post.bg), `Handy ${tag}: Text-Status gepostet (Farbe, Schrift)`);
  ok(await page.locator('.stc').count() === 0 && await page.locator('#roomlist .st-me circle').count() >= 1, `Handy ${tag}: Composer zu, Ring bei „Mein Status“`);
  // Foto-Status
  await page.locator('#roomlist .st-me .st-plus').click(); await page.waitForTimeout(300);
  await page.locator('.stc input[type=file]').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: readFileSync(join(ROOT, 'icon-512.png')) });
  await page.waitForTimeout(300);
  ok(await page.locator('.stc-stage.photo img').count() === 1, `Handy ${tag}: Foto-Vorschau`);
  await page.locator('.stc-cap').fill('Neues Profilbild?');
  await shot(page, `handy-${tag}-neu-foto`);
  await page.locator('.stc-send').click(); await page.waitForTimeout(800);
  const up = await page.evaluate(() => (window.__MOCK.uploads || []).filter(u => u.bucket === 'status'));
  ok(up.length === 1 && up[0].type === 'image/jpeg' && up[0].size < 180e3 && /^10000000-0000-0000-0000-000000000001\/[0-9a-f-]{36}\.jpg$/.test(up[0].path), `Handy ${tag}: Foto verkleinert als JPEG in den eigenen Ordner (${up[0]?.size} Bytes)`);
  const pp = (await rpcs(page, 'status_post')).at(-1)?.[2].p;
  ok(pp?.kind === 'photo' && pp.photo === up[0]?.path && pp.body === 'Neues Profilbild?' && pp.w > 0 && pp.h > 0, `Handy ${tag}: Foto-Status gepostet`);
  // bob ansehen (Handy)
  await page.locator('#roomlist .st-u', { hasText: 'bob' }).click(); await page.waitForTimeout(400);
  await page.locator('.stv-tap').dispatchEvent('pointerdown'); await page.waitForTimeout(2800);   // Toast abwarten
  await shot(page, `handy-${tag}-ansehen`);
  await page.keyboard.press('Escape');
  await ctx.close();
}

// 3) iPad hoch dunkel und iPad quer hell: Ansehen und Neuer Status
{
  const { page, ctx } = await newPage(browser, {}, { width: 820, height: 1180 }, 'dark');
  await shot(page, 'ipad-hoch-dunkel-liste');
  await page.locator('#roomlist .st-u', { hasText: 'bob' }).click(); await page.waitForTimeout(300);
  await tapRight(page); await page.locator('.stv-tap').dispatchEvent('pointerdown'); await page.waitForTimeout(300);
  await shot(page, 'ipad-hoch-dunkel-ansehen-foto');
  await page.keyboard.press('Escape');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('#roomlist .st-me .st-plus').click(); await page.waitForTimeout(300);
  await page.locator('.stc textarea').fill('Morgen keine Schule 🎉');
  await shot(page, 'ipad-quer-hell-neu-text');
  ok(await page.locator('.stc textarea').evaluate(t => document.activeElement === t), 'iPad/PC: Textfeld hat sofort den Fokus');
  await page.keyboard.press('Escape');
  ok(await page.locator('.stc').count() === 0, 'Escape schließt „Neuer Status“');
  await ctx.close();
}

// 4) Ohne Status: „Mein Status“ mit ＋ öffnet direkt „Neuer Status“
{
  const { page, ctx } = await newPage(browser, { noStatus: true });
  ok((await names(page)).join(',') === 'Mein Status', 'ohne Status: nur „Mein Status“');
  await page.locator('#roomlist .st-me').click(); await page.waitForTimeout(300);
  ok(await page.locator('.stc').count() === 1, 'ohne eigenen Status: Antippen öffnet „Neuer Status“');
  await page.locator('.stc-send').click(); await page.waitForTimeout(200);
  ok((await rpcs(page, 'status_post')).length === 0, 'leerer Status wird nicht gesendet');
  await ctx.close();
}

// 5) Ohne migration-37.sql: keine Leiste, keine Fehler
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  await page.waitForTimeout(300);
  ok(await page.locator('#roomlist .st').count() === 0, 'ohne Migration: keine Status-Leiste');
  ok(await page.locator('#roomlist .ri').count() === 2, 'Chatliste normal');
  ok((await rpcs(page, 'status_cleanup')).length === 0, 'ohne Migration: kein Aufräumen');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen bestanden');
process.exit(fails ? 1 : 0);
