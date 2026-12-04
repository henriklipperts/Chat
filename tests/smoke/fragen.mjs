// Headless-Smoke-Test für Fragen vom Admin (migration-21.sql): Pflicht-Popup im Vollbild (beim Start und live),
// alle Arten, nicht schließbar, Admin-Bereich (neue Frage, Vorschau, Ergebnisse, beenden, löschen), ohne Migration still.
// Aufruf:  node tests/smoke/fragen.mjs [--shots <ordner>]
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

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARO = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const G = '6a000000-0000-0000-0000-00000000000a';
  const me = ALICE;
  if (sc.poll) window.__fragenPollMs = 300;
  if (sc.sleep) { window.__sleepAfterMs = 300; try { localStorage.setItem('sound', '0'); } catch {} }
  const prof = (id, username, color, banned) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: banned ? iso(1e6) : null });
  const profiles = [prof(ALICE, 'alice', 20), prof(BOB, 'bob', 140), prof(CARO, 'caro.m', 300), prof(DANA, 'dana', 200), prof('50000000-0000-0000-0000-000000000005', 'emil', 80, true),
    ...['finn', 'greta', 'hanna', 'ida', 'jonas'].map((n, i) => prof(`6${i}000000-0000-0000-0000-000000000000`, n, 40 + i * 50))];
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const mem = (room, user, role = 'member') => ({ room_id: room, user_id: user, role, last_read: iso(0), joined_at: iso(3e9) });
  const messages = [{ id: 10, room_id: G, user_id: BOB, body: 'Morgen Ausflug 🚌', created_at: iso(9e6), media_path: null, media_type: null, reply_to: null, edited_at: null }];
  window.__calls = [];
  const db = { profiles, rooms, room_members: [mem(G, me), mem(G, BOB, 'admin'), mem(G, CARO)], messages, reactions: [], room_pins: [] };
  const Q = {
    poll: { id: 'q1', kind: 'poll', title: 'Wohin geht der Klassenausflug?', body: 'Bitte bis Freitag abstimmen. Der Bus ist schon reserviert.', options: ['Zoo', 'Kletterpark', 'Museum', 'Freizeitbad'], ends_at: new Date(now + 3 * 864e5).toISOString() },
    yesno: { id: 'q2', kind: 'yesno', title: 'Kommst du zum Sommerfest?', body: null, options: null },
    text: { id: 'q3', kind: 'text', title: 'Was wünschst du dir für die App?', body: 'Alles ist erlaubt, ich lese jede Antwort.', options: null },
    stars: { id: 'q4', kind: 'stars', title: 'Wie gefällt dir der neue Chat?', body: null, options: null },
    notice: { id: 'q5', kind: 'notice', title: 'Neue Regeln im Chat', body: 'Bitte bleibt freundlich und schickt keine Kettenbriefe. Danke!', options: null },
  };
  window.__Q = Q;
  const open = (sc.open || []).map(k => Q[k]);
  window.__answers = [];
  const rpc = { is_site_admin: () => !!sc.admin };
  if (!sc.noMig) {
    rpc.my_open_questions = () => window.__MOCK.openQ.filter(q => !window.__answers.some(a => a.p_id === q.id));
    rpc.answer_question = a => {
      if (window.__MOCK.failAnswer) throw new Error('Failed to fetch');
      const q = window.__MOCK.openQ.find(x => x.id === a.p_id);
      if (!q) throw new Error('Diese Frage ist nicht mehr offen');
      if (window.__answers.some(x => x.p_id === a.p_id)) throw new Error('Schon beantwortet');
      window.__answers.push(a); return null;
    };
    const list = [
      { id: 'q1', kind: 'poll', title: 'Wohin geht der Klassenausflug?', created_at: iso(36e5), ends_at: null, closed_at: null, to_all: true, status: 'open', answered: 7, target: 9, seen: 1 },
      { id: 'q3', kind: 'text', title: 'Was wünschst du dir für die App?', created_at: iso(864e5), ends_at: null, closed_at: null, to_all: false, status: 'open', answered: 2, target: 3 },
      { id: 'q5', kind: 'notice', title: 'Neue Regeln im Chat', created_at: iso(3 * 864e5), ends_at: null, closed_at: iso(864e5), to_all: true, status: 'closed', answered: 9, target: 9 },
    ];
    rpc.admin_list_questions = () => ({ total: list.length, items: list });
    rpc.admin_create_question = a => { window.__created = a; return 'neu'; };
    rpc.admin_close_question = () => null;
    rpc.admin_remind_question = () => ({ pending: 2 });
    if (!sc.noSeen) rpc.question_seen = () => null;
    rpc.admin_delete_question = () => null;
    const P = (id, username, color) => ({ user_id: id, username, color, avatar_path: null });
    rpc.admin_question_results = a => a.p_id === 'q3' ? {
      id: 'q3', kind: 'text', title: 'Was wünschst du dir für die App?', body: Q.text.body, options: null, to_all: false, created_at: iso(864e5), ends_at: null, closed_at: null, status: 'open', target: 3, answered: 2,
      counts: [], avg_stars: null,
      answers: [{ ...P(BOB, 'bob', 140), text: 'Mehr Spiele, vor allem Schach-Turniere!', at: iso(5e6) }, { ...P(CARO, 'caro.m', 300), text: 'Einen Kalender für Hausaufgaben 📚', at: iso(2e6) }],
      pending: [P(DANA, 'dana', 200)],
    } : {
      id: 'q1', kind: 'poll', title: 'Wohin geht der Klassenausflug?', body: Q.poll.body, options: Q.poll.options, to_all: true, created_at: iso(36e5), ends_at: Q.poll.ends_at, closed_at: null, status: 'open', target: 9, answered: 7,
      counts: [2, 4, 0, 1], avg_stars: null,
      answers: [[BOB, 'bob', 140, 1], [CARO, 'caro.m', 300, 0], [DANA, 'dana', 200, 1], ['60000000-0000-0000-0000-000000000000', 'finn', 40, 1], ['61000000-0000-0000-0000-000000000000', 'greta', 90, 3], ['62000000-0000-0000-0000-000000000000', 'hanna', 140, 0], ['63000000-0000-0000-0000-000000000000', 'ida', 190, 1]]
        .map(([id, u, c, ch], i) => ({ ...P(id, u, c), choice: ch, text: null, stars: null, at: iso(3e6 - i * 1e5) })),
      ...(sc.noSeen ? {} : { seen: 1, with_push: 6, reminded_at: null }),
      pending: [{ ...P('64000000-0000-0000-0000-000000000000', 'jonas', 240), seen_at: iso(6e5), push: true, last_seen: iso(6e5) }, { ...P(ALICE, 'alice', 20), seen_at: null, push: false, last_seen: iso(2 * 864e5) }],
    };
  }
  window.__MOCK = { me, banned: false, presence: {}, db, rpc, openQ: open };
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
  await page.waitForTimeout(400);
  return { page, ctx };
}
const rpcs = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const ask = page => page.locator('.ask');
const openAdminQ = async page => {
  await page.click('#btn-set'); await page.waitForTimeout(200);
  await page.getByText('Admin-Bereich', { exact: true }).click(); await page.waitForTimeout(300);
  await page.locator('.adm-tabs button', { hasText: 'Fragen' }).click(); await page.waitForTimeout(300);
};

const browser = await chromium.launch();

// 1) Beim Start: zwei offene Fragen, nacheinander, nicht schließbar
{
  const { page, ctx } = await newPage(browser, { open: ['poll', 'text'] });
  ok(await ask(page).count() === 1, 'offene Frage erscheint beim Start als Vollbild');
  ok(await ask(page).locator('.ask-title').textContent() === 'Wohin geht der Klassenausflug?', 'zuerst die ältere Frage');
  ok(await ask(page).locator('.ask-n').textContent() === '1 von 2', 'Zähler „1 von 2“');
  ok((await rpcs(page, 'question_seen')).some(c => c[2].p_ids[0] === 'q1'), 'gesehen an den Admin gemeldet (question_seen)');
  ok(/nur der Admin/.test(await ask(page).locator('.ask-note').textContent()), 'Hinweis: Antwort sieht nur der Admin');
  const box = await ask(page).boundingBox();
  ok(box.width === 1180 && box.height === 820, 'Vollbild: ganze Fläche bedeckt');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  ok(await ask(page).count() === 1, 'Escape schließt nicht');
  await page.mouse.click(40, 400); await page.waitForTimeout(150);
  ok(await ask(page).count() === 1, 'Klick daneben schließt nicht');
  ok(await ask(page).locator('.ask-go').isDisabled(), 'Senden erst nach Auswahl');
  await ask(page).locator('.ask-opt', { hasText: 'Kletterpark' }).click();
  ok(!(await ask(page).locator('.ask-go').isDisabled()), 'nach Auswahl: Senden aktiv');
  await shot(page, 'ipad-quer-hell-umfrage');
  // Netzfehler: Popup bleibt, Hinweis
  await page.evaluate(() => { window.__MOCK.failAnswer = true; });
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(200);
  ok(await ask(page).count() === 1 && /Keine Verbindung/.test(await ask(page).locator('.ask-msg').textContent()), 'Netzfehler: Frage bleibt, Hinweis');
  await page.evaluate(() => { window.__MOCK.failAnswer = false; });
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  const a1 = (await rpcs(page, 'answer_question')).at(-1)?.[2];
  ok(a1?.p_id === 'q1' && a1.p_choice === 1, 'Umfrage: answer_question mit Index 1');
  ok(await ask(page).locator('.ask-title').textContent() === 'Was wünschst du dir für die App?', 'danach die zweite Frage');
  ok(await ask(page).locator('.ask-n').textContent() === '', 'letzte Frage: kein Zähler');
  await ask(page).locator('textarea').fill('Mehr Spiele bitte!');
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'answer_question')).at(-1)?.[2].p_text === 'Mehr Spiele bitte!', 'Freitext gesendet');
  ok(await ask(page).count() === 0, 'alles beantwortet: Popup weg');
  // Beim Zurückkommen in die App: keine Frage doppelt
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(200);
  ok(await ask(page).count() === 0, 'beantwortete Fragen kommen nicht wieder');
  await ctx.close();
}

// 2) Live: Frage kommt, während die App offen ist; Ankündigung, Ja/Nein, Sterne; gelöscht = verschwindet
{
  const { page, ctx } = await newPage(browser, {});
  ok(await ask(page).count() === 0, 'nichts offen: kein Popup');
  ok(await page.evaluate(() => (window.__chs || []).some(c => c.name === 'fragen')), 'Live-Kanal „fragen“ abonniert');
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.notice); window.__emit('site_questions', 'INSERT', { id: 'q5' }); });
  await page.waitForTimeout(300);
  ok(await ask(page).count() === 1 && await ask(page).locator('.ask-tag').textContent() === 'Ankündigung', 'live: Ankündigung erscheint sofort');
  ok(await ask(page).locator('.ask-go').textContent() === 'Verstanden', 'Knopf „Verstanden“');
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'answer_question')).at(-1)?.[2].p_id === 'q5' && await ask(page).count() === 0, 'Verstanden gespeichert, Popup weg');
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.yesno, window.__Q.stars); window.__emit('site_questions', 'INSERT', { id: 'q2' }); });
  await page.waitForTimeout(300);
  await ask(page).locator('.ask-opt', { hasText: 'Nein' }).click();
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'answer_question')).at(-1)?.[2].p_choice === 1, 'Ja/Nein: Nein = 1');
  await ask(page).locator('.ask-star').nth(3).click();
  ok(await ask(page).locator('.ask-star.on').count() === 4 && await ask(page).locator('.ask-starlbl').textContent() === 'Gut', 'Sterne: 4 markiert, „Gut“');
  await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  ok((await rpcs(page, 'answer_question')).at(-1)?.[2].p_stars === 4, 'Sterne: 4 gesendet');
  // Admin löscht eine offene Frage: sie verschwindet
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.text); window.__emit('site_questions', 'INSERT', { id: 'q3' }); });
  await page.waitForTimeout(300);
  ok(await ask(page).count() === 1, 'neue Frage da');
  await page.evaluate(() => { window.__MOCK.openQ = window.__MOCK.openQ.filter(q => q.id !== 'q3'); window.__emit('site_questions', 'DELETE', { id: 'q3' }); });
  await page.waitForTimeout(200);
  ok(await ask(page).count() === 0, 'gelöschte Frage verschwindet');
  await ctx.close();
}
// 2b) Akku: Live-Kanal schläft im Hintergrund; beim Zurückkommen wieder auf und eine verpasste Frage erscheint
{
  const { page, ctx } = await newPage(browser, { sleep: true });
  const hide = h => page.evaluate(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  const hasCh = () => page.evaluate(() => (window.__chs || []).filter(c => c.name === 'fragen').length);
  ok(await hasCh() === 1, 'Kanal offen');
  await hide(true); await page.waitForTimeout(600);
  ok(await hasCh() === 0, 'im Hintergrund: Kanal zu (Akku)');
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.poll); });   // kam, während die App schlief
  await hide(false); await page.waitForTimeout(500);
  ok(await hasCh() === 1, 'zurück: Kanal genau einmal wieder offen');
  ok(await ask(page).count() === 1, 'verpasste Frage erscheint beim Zurückkommen');
  await ctx.close();
}
// 2c) Sicherheitsnetz: Live-Kanal hängt still. Solange sichtbar, holt der Poll die Frage; im Hintergrund kein Poll.
{
  const { page, ctx } = await newPage(browser, { poll: true });
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.yesno); });   // kein Live-Ereignis
  await page.waitForTimeout(800);
  ok(await ask(page).count() === 1, 'ohne Live-Ereignis: Poll zeigt die Frage nach kurzer Zeit');
  await ask(page).locator('.ask-opt').first().click(); await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); });
  await page.waitForTimeout(200);
  const n0 = (await rpcs(page, 'my_open_questions')).length;
  await page.waitForTimeout(1000);
  ok((await rpcs(page, 'my_open_questions')).length === n0, 'im Hintergrund: kein Poll (Akku)');
  await ctx.close();
}
// 2d) Zurückkommen per Fokus (iOS meldet manchmal nur das) und Netz wieder da
{
  const { page, ctx } = await newPage(browser, {});
  await page.waitForTimeout(3200);
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.stars); window.dispatchEvent(new Event('focus')); });
  await page.waitForTimeout(300);
  ok(await ask(page).count() === 1, 'Fokus: neue Frage erscheint');
  await ask(page).locator('.ask-star').nth(2).click(); await ask(page).locator('.ask-go').click(); await page.waitForTimeout(250);
  await page.evaluate(() => { window.__MOCK.openQ.push(window.__Q.notice); window.dispatchEvent(new Event('online')); });
  await page.waitForTimeout(300);
  ok(await ask(page).count() === 1 && await ask(page).locator('.ask-tag').textContent() === 'Ankündigung', 'Netz wieder da: neue Frage erscheint');
  await ctx.close();
}
// 2e) Ohne migration-27 (question_seen fehlt): Popup klappt trotzdem, kein Fehler
{
  const { page, ctx } = await newPage(browser, { open: ['notice'], noSeen: true });
  ok(await ask(page).count() === 1, 'ohne migration-27: Popup trotzdem da');
  await ctx.close();
}
// 3) Ohne migration-21: nichts passiert, kein Fehler
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  ok(await ask(page).count() === 0, 'ohne Migration: kein Popup');
  ok(!(await page.evaluate(() => (window.__chs || []).some(c => c.name === 'fragen'))), 'ohne Migration: kein Live-Kanal');
  await ctx.close();
}

// 4) Admin: Liste, neue Frage, Vorschau, Ergebnisse
{
  const { page, ctx } = await newPage(browser, { admin: true });
  await openAdminQ(page);
  ok(await page.locator('.adm-list .adm-li').count() === 3, 'Admin: 3 Fragen in der Liste');
  ok(/7 von 9 beantwortet \(78 %\)/.test(await page.locator('.adm-li').first().textContent()), 'Admin: „7 von 9 beantwortet (78 %)“');
  ok(/1 gesehen/.test(await page.locator('.adm-li').first().textContent()), 'Admin-Liste: „1 gesehen“');
  await shot(page, 'ipad-quer-hell-admin-liste');
  await page.getByText('Neue Frage', { exact: true }).click(); await page.waitForTimeout(200);
  ok(await page.locator('#box .adm-btns .gold').isDisabled(), 'Senden ohne Titel gesperrt');
  await page.locator('#box input[aria-label="Titel"]').fill('Wann ist das nächste Treffen?');
  await page.locator('#box input[aria-label="Antwort 1"]').fill('Freitag');
  await page.locator('#box input[aria-label="Antwort 2"]').fill('Samstag');
  await page.getByText('+ Antwort hinzufügen').click();
  await page.locator('#box input[aria-label="Antwort 3"]').fill('Sonntag');
  await page.locator('#box .tabs button', { hasText: 'Ausgewählte' }).click(); await page.waitForTimeout(300);
  ok(await page.locator('#box .adm-quser').count() === 8, 'Personenauswahl: alle außer mir und Gesperrten (8)');
  ok(await page.locator('#box .adm-btns .gold').isDisabled(), 'ohne Auswahl gesperrt');
  await page.locator('#box .adm-quser', { hasText: 'bob' }).click();
  await page.locator('#box .adm-quser', { hasText: 'dana' }).click();
  ok(/2 Personen ausgewählt/.test(await page.locator('#box .adm-qhint').last().textContent()) || await page.getByText('2 Personen ausgewählt').count() === 1, '2 Personen ausgewählt');
  await shot(page, 'ipad-quer-hell-admin-neu');
  // Vorschau
  await page.locator('#box .adm-btns .ghost', { hasText: 'Vorschau' }).click(); await page.waitForTimeout(200);
  ok(await ask(page).count() === 1 && await ask(page).locator('.ask-n').textContent() === 'Vorschau', 'Vorschau im Vollbild');
  ok(await ask(page).locator('.ask-opt').count() === 3, 'Vorschau: 3 Antworten');
  await ask(page).locator('.ask-x').click(); await page.waitForTimeout(150);
  ok(await ask(page).count() === 0 && (await rpcs(page, 'answer_question')).length === 0, 'Vorschau schließt, nichts gespeichert');
  await page.locator('#box .adm-btns .gold').click(); await page.waitForTimeout(200);
  ok(/bei 2 Personen/.test(await page.locator('#box p').first().textContent()), 'Bestätigung nennt 2 Personen');
  await page.locator('#box .adm-btns .gold').click(); await page.waitForTimeout(250);
  const c = await page.evaluate(() => window.__created);
  ok(c && c.p_kind === 'poll' && c.p_title === 'Wann ist das nächste Treffen?' && c.p_options.join() === 'Freitag,Samstag,Sonntag' && c.p_audience.length === 2 && c.p_ends_at === null, 'admin_create_question mit Art, Titel, Antworten, 2 Personen');
  // Ergebnisse
  await page.locator('.adm-li').first().click(); await page.waitForTimeout(250);
  ok(/7 von 9 haben geantwortet · 78 %/.test(await page.locator('#box .adm-card h4').first().textContent()), 'Ergebnis: Fortschritt');
  const vals = await page.locator('#box .adm-qres .v').allTextContents();
  ok(vals.join('|') === '2 · 29 %|4 · 57 %|0 · 0 %|1 · 14 %', 'Ergebnis: Anzahl und Prozent je Antwort: ' + vals.join('|'));
  ok((await page.locator('#box .adm-qreach b').allTextContents()).join('|') === '7|1|1', 'Reichweite: 7 beantwortet, 1 gesehen, 1 nicht gesehen');
  ok(/6 von 9 haben Push/.test(await page.locator('#box .adm-card').first().textContent()), 'Reichweite: 6 von 9 mit Push');
  await page.locator('#box summary', { hasText: 'Noch nicht geantwortet' }).click();
  ok(/gesehen vor/.test(await page.locator('#box .adm-qrow', { hasText: 'jonas' }).locator('.stat').textContent()), 'offen: jonas „gesehen vor …“');
  ok(/nicht gesehen · zuletzt online .* · kein Push/.test(await page.locator('#box .adm-qrow', { hasText: 'alice' }).locator('.stat').textContent()), 'offen: alice nicht gesehen, zuletzt online, kein Push');
  await page.locator('#box summary', { hasText: 'Wer hat was' }).click();
  ok(await page.locator('#box .adm-qrow', { hasText: 'greta' }).locator('.stat').textContent() === 'Freizeitbad', 'Wer hat was: greta → Freizeitbad');
  await shot(page, 'ipad-quer-hell-admin-ergebnis');
  await page.locator('#box .adm-btns .ghost', { hasText: 'Erinnern' }).click(); await page.waitForTimeout(150);
  ok(/Alle 2, die noch nicht geantwortet haben/.test(await page.locator('#box p').first().textContent()), 'Erinnern: Rückfrage nennt 2 Offene');
  await page.locator('#box .adm-btns .gold').click(); await page.waitForTimeout(200);
  ok((await rpcs(page, 'admin_remind_question')).length === 1, 'Erinnerung geschickt (admin_remind_question)');
  await page.locator('.adm-li').first().click(); await page.waitForTimeout(250);
  await page.locator('#box .adm-btns .ghost', { hasText: 'Frage beenden' }).click(); await page.waitForTimeout(150);
  await page.locator('#box .adm-btns .gold').click(); await page.waitForTimeout(200);
  ok((await rpcs(page, 'admin_close_question')).length === 1, 'Frage beenden');
  // Freitext-Ergebnis
  await page.locator('.adm-li', { hasText: 'Was wünschst' }).click(); await page.waitForTimeout(250);
  ok(await page.locator('#box .adm-qans').count() === 2 && /bob/.test(await page.locator('#box .adm-qans').first().textContent()), 'Freitext: Antworten mit Namen');
  ok(/Noch nicht geantwortet \(1\)/.test(await page.locator('#box summary').last().textContent()), 'Freitext: wer fehlt');
  await page.locator('#box .adm-btns .ghost', { hasText: 'Löschen' }).click(); await page.waitForTimeout(150);
  await page.locator('#box .adm-btns .gold').click(); await page.waitForTimeout(200);
  ok((await rpcs(page, 'admin_delete_question')).length === 1, 'Frage löschen');
  ok(await ask(page).count() === 0, 'Admin bekommt selbst kein Popup');
  await ctx.close();
}
// 4b) Admin ohne migration-21: Hinweis
{
  const { page, ctx } = await newPage(browser, { admin: true, noMig: true });
  await openAdminQ(page);
  ok(/migration-21\.sql/.test(await page.locator('.adm-list').textContent()), 'Admin ohne Migration: Hinweis auf migration-21.sql');
  await ctx.close();
}

// 5) Screenshots Handy und iPad, hell und dunkel
if (SHOTS) {
  const sets = [
    [{ width: 390, height: 844 }, 'handy-hell', 'light', true, ['poll', 'stars', 'text', 'yesno', 'notice']],
    [{ width: 390, height: 844 }, 'handy-dunkel', 'dark', true, ['poll', 'stars', 'text']],
    [{ width: 820, height: 1180 }, 'ipad-hoch-dunkel', 'dark', false, ['poll', 'stars']],
    [{ width: 820, height: 1180 }, 'ipad-hoch-hell', 'light', false, ['text']],
    [{ width: 1180, height: 820 }, 'ipad-quer-dunkel', 'dark', false, ['yesno']],
  ];
  for (const [vp, name, scheme, mobile, kinds] of sets) {
    const { page, ctx } = await newPage(browser, { open: kinds }, vp, scheme, { dsf: 2, mobile });
    for (const k of kinds) {
      if (k === 'poll') await ask(page).locator('.ask-opt').nth(1).click();
      if (k === 'stars') await ask(page).locator('.ask-star').nth(4).click();
      if (k === 'text') await ask(page).locator('textarea').fill('Ein Kalender für Hausaufgaben wäre super, und Dark Mode für alles 🙂');
      if (k === 'yesno') await ask(page).locator('.ask-opt').first().click();
      await shot(page, `${name}-${k === 'poll' ? 'umfrage' : k === 'stars' ? 'sterne' : k === 'text' ? 'freitext' : k === 'yesno' ? 'janein' : 'ankuendigung'}`);
      await ask(page).locator('.ask-go').click(); await page.waitForTimeout(300);
    }
    await ctx.close();
  }
  for (const [vp, name, scheme, mobile] of [[{ width: 390, height: 844 }, 'handy-dunkel', 'dark', true], [{ width: 390, height: 844 }, 'handy-hell', 'light', true], [{ width: 820, height: 1180 }, 'ipad-hoch-dunkel', 'dark', false]]) {
    const { page, ctx } = await newPage(browser, { admin: true }, vp, scheme, { dsf: 2, mobile });
    await openAdminQ(page);
    await shot(page, name + '-admin-liste');
    await page.getByText('Neue Frage', { exact: true }).click(); await page.waitForTimeout(200);
    await page.locator('#box .adm-qkind', { hasText: 'Sterne' }).click();
    await page.locator('#box input[aria-label="Titel"]').fill('Wie gefällt dir der neue Chat?');
    await shot(page, name + '-admin-neu');
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    await page.locator('.adm-li').first().click(); await page.waitForTimeout(250);
    await shot(page, name + '-admin-ergebnis');
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nalles ok');
process.exit(fails ? 1 : 0);
