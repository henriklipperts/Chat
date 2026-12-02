// Headless-Smoke-Test für Umfragen, Sprachnachrichten-Player, geteilte Medien, Wischen zum Antworten, Weiterleiten
// und @-Erwähnungen, mit gemocktem supabase-js.  Aufruf:  node tests/smoke/extras.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8124';   // localhost = sicherer Kontext (crypto.randomUUID, Mikrofon)
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001', G = '6a000000-0000-0000-0000-00000000000a', D = 'd0000000-0000-0000-0000-00000000000d';
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: 'Lerne gerade', avatar_path: null, created_at: iso(5e9), banned_at: sc.banned ? iso(1e5) : null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARO, username: 'caro.m', color: 300, status: 'Mathe!', avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const room_members = [mem(STD, me), mem(STD, BOB), mem(G, me, sc.groupAdmin ? 'admin' : 'member'), mem(G, BOB, 'admin'), mem(G, CARO), mem(D, me), mem(D, BOB)];
  const M = (id, room, user, body, ago, extra = {}) => ({ id, room_id: room, user_id: user, body, created_at: iso(ago), media_path: null, media_type: null, reply_to: null, edited_at: null, forwarded: false, ...extra });
  const wave = Array.from({ length: 48 }, (_, i) => Math.round(18 + 70 * Math.abs(Math.sin(i / 4)) * (0.5 + (i % 5) / 10)));
  const messages = [
    M(10, G, BOB, 'Hallo 8b! Morgen Ausflug 🚌', 9e6),
    M(11, G, BOB, '📊 Wohin soll der Ausflug gehen?', 8e6),
    M(12, G, CARO, '', 7e6, { media_type: 'image', media_path: G + '/a1.jpg' }),
    M(13, G, BOB, '', 6e6, { media_type: 'audio', media_path: G + '/v1.m4a', media_duration: 14.2, waveform: wave }),
    M(14, G, CARO, 'Infos hier: https://www.zoo-berlin.de/de/besuch und www.schule.de/plan', 5e6),
    M(15, G, BOB, '@alice kannst du die Liste mitbringen? @caro.m du die Karten.', 4e6),
    M(16, G, ALICE, '📊 Was essen wir?', 3e6),
    M(17, G, CARO, '', 2e6, { media_type: 'image', media_path: G + '/a2.jpg' }),
    M(18, G, ALICE, '', 1e6, { media_type: 'audio', media_path: G + '/v2.m4a' }),
    M(19, G, CARO, 'Weitergeleitet aus dem Lehrerzimmer: Treffpunkt 8 Uhr', 5e5, { forwarded: true }),
    M(9, G, BOB, 'Klassenfoto', 40 * 864e5, { media_type: 'image', media_path: G + '/b1.jpg', media: [{ p: G + '/b1.jpg', w: 800, h: 600 }, { p: G + '/b2.jpg', w: 800, h: 600 }, { p: G + '/b3.jpg', w: 800, h: 600 }] }),
    M(1, STD, BOB, 'Willkommen alle!', 36e5),
    M(2, D, BOB, 'Hi Alice', 18e5),
  ];
  const P1 = 'p1000000-0000-0000-0000-000000000001', P2 = 'p2000000-0000-0000-0000-000000000002';
  const polls = [
    { id: P1, message_id: 11, room_id: G, created_by: BOB, question: 'Wohin soll der Ausflug gehen?', options: ['Zoo', 'Museum', 'Kletterpark'], multi: false, closed_at: null, created_at: iso(8e6) },
    { id: P2, message_id: 16, room_id: G, created_by: ALICE, question: 'Was essen wir?', options: ['Pizza', 'Döner', 'Salat', 'Pommes'], multi: true, closed_at: null, created_at: iso(3e6) },
  ];
  const poll_votes = [
    { poll_id: P1, user_id: BOB, option_idx: 0 }, { poll_id: P1, user_id: CARO, option_idx: 2 },
    { poll_id: P2, user_id: BOB, option_idx: 0 }, { poll_id: P2, user_id: BOB, option_idx: 3 }, { poll_id: P2, user_id: CARO, option_idx: 0 },
  ];
  window.__calls = [];
  const db = { profiles, rooms, room_members, messages, reactions: [], room_pins: [], polls, poll_votes };
  const banned = () => { if (window.__MOCK.banned || sc.banned) throw new Error('Dein Konto ist gesperrt'); };
  window.__MOCK = {
    me, banned: false, presence: { [BOB]: [{}] }, db,
    rpc: {
      is_site_admin: () => false,
      create_poll: a => {
        banned();
        const opts = a.p_options.map(o => o.trim()).filter(Boolean);
        if (opts.length < 2) throw new Error('Mindestens 2 Antworten');
        const msg = M(Date.now(), a.p_room, me, '📊 ' + a.p_question.trim(), 0); delete msg.reactions;
        db.messages.push(msg);
        const poll = { id: crypto.randomUUID(), message_id: msg.id, room_id: a.p_room, created_by: me, question: a.p_question.trim(), options: opts, multi: !!a.p_multi, closed_at: null, created_at: msg.created_at };
        db.polls.push(poll);
        return { message: msg, poll };
      },
      vote_poll: a => {
        banned();
        const p = db.polls.find(x => x.id === a.p_poll); if (p.closed_at) throw new Error('Die Umfrage ist beendet');
        db.poll_votes = db.poll_votes.filter(v => !(v.poll_id === a.p_poll && v.user_id === me));
        a.p_options.forEach(i => db.poll_votes.push({ poll_id: a.p_poll, user_id: me, option_idx: i }));
        return null;
      },
      close_poll: a => { const p = db.polls.find(x => x.id === a.p_poll); p.closed_at = a.p_closed ? new Date().toISOString() : null; return { ...p }; },
      delete_poll: a => { const p = db.polls.find(x => x.id === a.p_poll); db.polls = db.polls.filter(x => x !== p); db.messages = db.messages.filter(x => x.id !== p.message_id); return null; },
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: opts.dsf || 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  const requested = [];
  page.on('request', r => requested.push(r.url()));
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx, requested };
}
const calls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openGroup = async page => { await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForSelector('#msgs .m[data-id="19"]'); };

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });

// 1) Umfragen
{
  const { page, ctx } = await newPage(browser, {});
  await openGroup(page);
  const p1 = page.locator('.m[data-id="11"] .poll');
  ok(await p1.count() === 1 && await page.locator('.m[data-id="16"] .poll').count() === 2 - 1, 'Umfragen: Karte statt Text');
  ok((await p1.innerText()).includes('Wohin soll der Ausflug gehen?') && !(await p1.innerText()).includes('📊'), 'Umfrage: Frage ohne 📊');
  ok((await p1.locator('.popt').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim()).join('|') === 'Zoo 1|Museum 0|Kletterpark 1', 'Umfrage: Antworten mit Zahlen');
  ok((await p1.locator('.poll-foot').innerText()).includes('2 Personen haben abgestimmt'), 'Umfrage: Zahl der Abstimmenden');
  ok(await p1.getByRole('button', { name: 'Beenden' }).count() === 0, 'Fremde Umfrage, kein Admin: kein „Beenden“');
  await p1.locator('.popt').nth(1).click(); await page.waitForTimeout(100);
  let v = await calls(page, 'vote_poll');
  ok(v.length === 1 && JSON.stringify(v[0][2].p_options) === '[1]', 'Abstimmen (Einfachauswahl)');
  ok(await page.locator('.m[data-id="11"] .popt.mine').count() === 1 && (await page.locator('.m[data-id="11"] .popt').nth(1).innerText()).includes('1'), 'Eigene Stimme markiert, Zahl erhöht');
  ok(!(await page.locator('.m[data-id="11"]').getAttribute('class')).includes('sel'), 'Tippen in der Umfrage öffnet nicht das Nachrichtenmenü');
  await page.locator('.m[data-id="11"] .popt').nth(2).click(); await page.waitForTimeout(100);
  v = await calls(page, 'vote_poll');
  ok(JSON.stringify(v[1][2].p_options) === '[2]' && await page.locator('.m[data-id="11"] .popt.mine').count() === 1, 'Stimme wechseln (nur eine)');
  await page.locator('.m[data-id="11"] .popt').nth(2).click(); await page.waitForTimeout(100);
  v = await calls(page, 'vote_poll');
  ok(JSON.stringify(v[2][2].p_options) === '[]' && await page.locator('.m[data-id="11"] .popt.mine').count() === 0, 'Nochmal tippen zieht die Stimme zurück');
  // Mehrfachauswahl, eigene Umfrage
  const p2 = page.locator('.m[data-id="16"] .poll');
  ok((await p2.innerText()).includes('Mehrere Antworten möglich') && await p2.getByRole('button', { name: 'Beenden' }).count() === 1, 'Eigene Umfrage: Mehrfachauswahl und „Beenden“');
  await p2.locator('.popt').nth(1).click(); await page.waitForTimeout(80);
  await page.locator('.m[data-id="16"] .popt').nth(2).click(); await page.waitForTimeout(80);
  v = await calls(page, 'vote_poll');
  ok(JSON.stringify(v.at(-1)[2].p_options) === '[1,2]' && await page.locator('.m[data-id="16"] .popt.mine').count() === 2, 'Mehrfachauswahl: zwei Stimmen');
  await shot(page, 'umfrage-ipad-quer-hell');
  await page.locator('.m[data-id="16"] .poll').getByRole('button', { name: /abgestimmt/ }).click();
  await page.waitForSelector('#modal:not(.hidden)');
  const vt = await page.locator('#box').innerText();
  ok(vt.includes('Pizza') && vt.includes('2 Stimmen') && vt.includes('bob') && vt.includes('caro.m') && vt.includes('Du'), 'Stimmen ansehen: Namen je Antwort');
  await page.keyboard.press('Escape');
  await page.locator('.m[data-id="16"] .poll').getByRole('button', { name: 'Beenden' }).click(); await page.waitForTimeout(100);
  ok((await calls(page, 'close_poll')).length === 1 && await page.locator('.m[data-id="16"] .poll.closed').count() === 1 && await page.locator('.m[data-id="16"] .popt:disabled').count() === 4, 'Beenden: Karte gesperrt');
  ok(await page.locator('.m[data-id="16"] .poll').getByRole('button', { name: 'Wieder öffnen' }).count() === 1, 'Beendet: „Wieder öffnen“');
  // Neue Umfrage über das Anhängen-Menü
  await page.click('#btn-attach');
  ok(await page.locator('.amenu').isVisible() && (await page.locator('.amenu').innerText()).includes('Umfrage'), 'Gruppe: Anhängen-Menü mit Foto und Umfrage');
  await page.locator('.amenu').getByText('Umfrage').click();
  await page.waitForSelector('#box .pn-opts');
  const go = page.locator('#box').getByRole('button', { name: 'Umfrage senden' });
  ok(await go.isDisabled(), 'Neue Umfrage: Senden gesperrt ohne Frage');
  await page.fill('#box input[aria-label="Frage"]', 'Welcher Tag passt?');
  await page.fill('#box input[aria-label="Antwort 1"]', 'Montag');
  await page.fill('#box input[aria-label="Antwort 2"]', 'montag');
  ok(await go.isDisabled() && (await page.locator('#box .pn-hint').innerText()).includes('nur einmal'), 'Neue Umfrage: doppelte Antwort erkannt');
  await page.fill('#box input[aria-label="Antwort 2"]', 'Dienstag');
  await page.locator('#box').getByRole('button', { name: /Antwort hinzufügen/ }).click();
  await page.fill('#box input[aria-label="Antwort 3"]', 'Freitag');
  await page.locator('#box label.chk').click();
  await shot(page, 'umfrage-neu-ipad-quer-hell');
  await go.click(); await page.waitForTimeout(200);
  const cp = await calls(page, 'create_poll');
  ok(cp.length === 1 && cp[0][2].p_multi === true && cp[0][2].p_options.filter(Boolean).length === 3, 'Neue Umfrage gesendet (Mehrfachauswahl, 3 Antworten)');
  ok(await page.locator('#modal').isHidden() && (await page.locator('#msgs .m').last().innerText()).includes('Welcher Tag passt?') && await page.locator('#msgs .m').last().locator('.poll').count() === 1, 'Neue Umfrage erscheint als Karte');
  ok((await page.locator('.ri', { hasText: 'Klasse 8b' }).innerText()).includes('📊 Welcher Tag passt?'), 'Chatliste: „📊 Frage“');
  // Privatchat: kein Menü
  await page.locator('.ri', { hasText: 'bob' }).click(); await page.waitForTimeout(150);
  await page.click('#btn-attach'); await page.waitForTimeout(80);
  const dmMenu = await page.locator('.amenu').innerText();
  ok(dmMenu.includes('Foto') && dmMenu.includes('Spiel') && !dmMenu.includes('Umfrage'), 'Privatchat: Anhängen-Menü mit Foto und Spiel, ohne Umfrage');
  await page.keyboard.press('Escape');
  await ctx.close();
}
// Gruppen-Admin darf fremde Umfrage löschen; gesperrt: Abstimmen abgelehnt
{
  const { page, ctx } = await newPage(browser, { groupAdmin: true });
  await openGroup(page);
  await page.locator('.m[data-id="11"] .bub').click({ position: { x: 5, y: 5 } });
  ok(await page.locator('.m[data-id="11"] .poll').getByRole('button', { name: 'Beenden' }).count() === 1, 'Gruppen-Admin: fremde Umfrage beenden');
  await page.locator('.m[data-id="11"] .acts').getByRole('button', { name: 'Umfrage löschen' }).click(); await page.waitForTimeout(150);
  ok((await calls(page, 'delete_poll')).length === 1 && await page.locator('.m[data-id="11"]').count() === 0, 'Gruppen-Admin: Umfrage gelöscht');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { banned: true });
  await openGroup(page);
  await page.locator('.m[data-id="11"] .popt').first().click(); await page.waitForTimeout(100);
  ok((await calls(page, 'vote_poll')).length === 0 && (await page.locator('#toast').innerText()).includes('gesperrt'), 'Gesperrt: Abstimmen nicht möglich');
  await ctx.close();
}

// 2) Sprachnachrichten
{
  const { page, ctx } = await newPage(browser, {});
  await openGroup(page);
  ok(await page.locator('#msgs audio').count() === 0 && await page.locator('#msgs .vp').count() === 2, 'Sprachnachrichten: eigener Player statt Audio-Leiste');
  const v1 = page.locator('.m[data-id="13"] .vp');
  ok(await v1.locator('.vp-wave i').count() === 40 && !(await v1.locator('.vp-wave').getAttribute('class')).includes('est'), 'Player: 40 Balken aus der gespeicherten Wellenform');
  ok((await v1.locator('.vp-t').innerText()) === '0:14', 'Player: Dauer aus der Datenbank, ohne Download');
  ok((await page.locator('.m[data-id="18"] .vp-wave').getAttribute('class')).includes('est'), 'Ohne Wellenform: Ersatzmuster');
  ok(await page.evaluate(() => window.__calls.filter(c => (c[0] === 'sign' && /\.m4a$/.test(c[2])) || (c[0] === 'signMany' && (c[4] || []).some(p => /\.m4a$/.test(p)))).length) >= 1, 'Signierte URL vorab geholt');
  await v1.locator('.vp-rate').click();
  ok((await v1.locator('.vp-rate').innerText()) === '1,5×' && (await page.locator('.m[data-id="18"] .vp-rate').innerText()) === '1,5×', 'Tempo 1,5× (für alle Player)');
  await v1.locator('.vp-rate').click();
  ok((await v1.locator('.vp-rate').innerText()) === '2×' && await page.evaluate(() => localStorage.getItem('voice_rate')) === '2', 'Tempo 2×, gemerkt');
  await v1.locator('.vp-play').click();
  await page.waitForTimeout(250);
  ok((await v1.getAttribute('class')).includes('playing') && (await v1.locator('.vp-play').getAttribute('aria-label')) === 'Pause', 'Abspielen');
  ok(!(await page.locator('.m[data-id="13"]').getAttribute('class')).includes('sel'), 'Player-Tipp öffnet nicht das Nachrichtenmenü');
  await page.locator('.m[data-id="18"] .vp-play').click(); await page.waitForTimeout(150);
  ok(!(await v1.getAttribute('class')).includes('playing') && (await page.locator('.m[data-id="18"] .vp').getAttribute('class')).includes('playing'), 'Nur eine Sprachnachricht gleichzeitig');
  await page.locator('.m[data-id="18"] .vp-play').click(); await page.waitForTimeout(100);
  const w = page.locator('.m[data-id="13"] .vp-wave'); await w.scrollIntoViewIfNeeded(); const bb = await w.boundingBox();
  await page.mouse.move(bb.x + bb.width * 0.2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width * 0.6, bb.y + bb.height / 2, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(200);
  const on = await page.locator('.m[data-id="13"] .vp-wave i.on').count();
  if (process.env.DBG) console.log(await page.locator('.m[data-id="13"] .vp-wave').getAttribute('aria-valuetext'), JSON.stringify(bb));
  ok(on >= 20 && on <= 28, 'Spulen per Wischen über die Wellenform (' + on + ' von 40)');
  // Neuzeichnen der Liste stoppt die Wiedergabe nicht
  await page.locator('.m[data-id="13"] .vp-play').click(); await page.waitForTimeout(100);
  await page.evaluate(() => { document.querySelector('.m[data-id="10"] .bub').click(); });
  await page.waitForTimeout(60);
  ok(await page.locator('.m[data-id="13"] .vp.playing').count() === 1, 'Wiedergabe läuft über ein Neuzeichnen hinweg');
  await shot(page, 'sprache-ipad-quer-hell');
  // Aufnahme mit künstlichem Mikrofon: Dauer und Wellenform werden mitgesendet
  await page.click('#btn-mic'); await page.waitForTimeout(1600);
  ok(await page.locator('#recbar .rec-wave i').count() > 10, 'Aufnahme: Live-Pegel');
  await page.click('#btn-mic'); await page.waitForTimeout(500);
  const ins = await page.evaluate(() => window.__MOCK.db.messages.filter(m => m.media_type === 'audio').at(-1));
  ok(ins && ins.media_duration >= 1 && ins.media_duration < 3 && Array.isArray(ins.waveform) && ins.waveform.length === 48 && ins.waveform.every(x => x >= 0 && x <= 100), 'Aufnahme: Dauer und 48 Wellenform-Werte gespeichert');
  ok(await page.locator('#msgs .m').last().locator('.vp').count() === 1, 'Neue Sprachnachricht mit Player');
  await ctx.close();
}

// 3) Geteilte Medien
{
  const { page, ctx, requested } = await newPage(browser, {});
  await openGroup(page);
  ok(!requested.some(u => u.endsWith('/media.js')), 'Medien: media.js erst beim Öffnen geladen');
  const signedBefore = await page.evaluate(() => window.__calls.length);
  await page.click('#btn-media');
  await page.waitForSelector('#media .mg-tile');
  ok(requested.some(u => u.endsWith('/media.js')), 'Medien: per dynamic import geladen');
  ok(await page.locator('#media .mg-tile').count() === 5, 'Fotos: alle Fotos, auch die einer Mehrfoto-Nachricht (5)');
  ok(await page.locator('#media .mg-month').count() === 2 && await page.locator('#media .mg-multi').count() === 1, 'Fotos: nach Monaten, Kennzeichen für mehrere Fotos');
  const sm = await page.evaluate(n => window.__calls.slice(n).filter(c => c[0] === 'signMany'), signedBefore);
  ok(sm.length <= 1, 'Fotos: fehlende signierte URLs in einem Aufruf, schon im Chat geladene wiederverwendet');
  await page.waitForTimeout(300);
  ok(await page.locator('#media .mg-tile.bad').count() === 0, 'Fotos: Vorschaubilder geladen');
  await shot(page, 'medien-ipad-quer-hell');
  await page.locator('#media .mg-tile').first().click();
  await page.waitForSelector('#media .mg-viewer');
  ok((await page.locator('.mg-cnt').innerText()) === '1 / 5' && (await page.locator('.mg-vinfo b').innerText()) === 'caro.m', 'Vollbild: Zähler und Absender');
  await page.keyboard.press('ArrowRight');
  ok((await page.locator('.mg-cnt').innerText()) === '2 / 5', 'Vollbild: Pfeiltaste blättert');
  await shot(page, 'medien-vollbild-ipad-quer');
  await page.keyboard.press('Escape');
  ok(await page.locator('#media .mg-viewer').count() === 0 && await page.locator('#media').count() === 1, 'Escape schließt erst das Vollbild');
  await page.getByRole('tab', { name: 'Links' }).click();
  await page.waitForSelector('#media .mg-link');
  const links = await page.locator('#media .mg-link').evaluateAll(as => as.map(a => a.href));
  ok(links.length === 2 && links[0].includes('zoo-berlin.de') && links[1] === 'https://www.schule.de/plan', 'Links: alle Links aus den Nachrichten');
  ok(await page.locator('#media .mg-link[target=_blank][rel*=noopener]').count() === 2, 'Links öffnen in neuem Tab (noopener)');
  await page.getByRole('tab', { name: 'Sprachnachrichten' }).click();
  await page.waitForSelector('#media .mg-voice');
  ok(await page.locator('#media .mg-voice .vp').count() === 2, 'Sprachnachrichten: Liste mit Player');
  await shot(page, 'medien-sprache-ipad-quer-hell');
  await page.locator('#media .mg-voice').first().getByRole('button', { name: 'Im Chat zeigen' }).click();
  await page.waitForTimeout(200);
  ok(await page.locator('#media').count() === 0 && await page.locator('#msgs .m.flash').count() === 1, '„Im Chat zeigen“ springt zur Nachricht');
  // Eintrag im Info-Sheet
  await page.click('#btn-info');
  await page.locator('#box .mg-entry').click();
  await page.waitForSelector('#media .mg-tile');
  ok(await page.locator('#modal').isHidden(), 'Info-Sheet: Eintrag öffnet die Medien');
  await ctx.close();
}
// Handy: Zurück-Geste schließt erst das Vollbild, dann die Medien
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.locator('.ri', { hasText: 'Klasse 8b' }).click(); await page.waitForSelector('#msgs .m[data-id="19"]');
  await page.click('#btn-media'); await page.waitForSelector('#media .mg-tile');
  await page.locator('#media .mg-tile').nth(2).click(); await page.waitForSelector('.mg-viewer');
  await page.goBack(); await page.waitForTimeout(150);
  ok(await page.locator('.mg-viewer').count() === 0 && await page.locator('#media').count() === 1, 'Handy: Zurück schließt das Vollbild');
  await page.goBack(); await page.waitForTimeout(150);
  ok(await page.locator('#media').count() === 0 && await page.evaluate(() => document.body.classList.contains('in-chat')), 'Handy: Zurück schließt die Medien, Chat bleibt offen');
  await ctx.close();
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE EXTRAS-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
