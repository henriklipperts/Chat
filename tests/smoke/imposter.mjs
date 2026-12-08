// Headless-Smoke-Test für Imposter (stummer Modus, imposter.js) mit gemocktem supabase-js.  Aufruf:  node tests/smoke/imposter.mjs [--shots <ordner>]
// Prüft: Karte in der Gruppe, Mitmachen, geheimes Wort (verdeckt bis Tippen), Hinweise reihum mit Eingabe nur für die Person,
// die dran ist, Eingabe bleibt bei Echtzeit-Änderungen erhalten, Zeitablauf meldet imp_tick, Abstimmung, Ergebnis,
// Nochmal, Hinweis melden, Start aus dem Chat (nur Gruppen) und aus dem Spiele-Tab, laufende Spiele, Bestenliste, gesperrt.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8123';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
const I1 = 'ee000000-0000-0000-0000-000000000001';

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', DANA = '40000000-0000-0000-0000-000000000004';
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d', I1 = 'ee000000-0000-0000-0000-000000000001';
  const me = ALICE;
  const P = (id, username, color) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: id === me && sc.banned ? iso(1e5) : null });
  const profiles = [P(ALICE, 'alice', 20), P(BOB, 'bob', 140), P(CARL, 'carl', 260), P(DANA, 'dana', 320)];
  const rooms = [
    { id: STD, name: 'Klasse 8b', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null, game_id: null };
  const imp = (o) => ({ room_id: STD, created_by: CARL, status: 'lobby', players: [CARL, BOB], rounds: 1, secs: 60, cat_pick: null, category: null, round: 0, turn: null, turn_started: null,
    clues: [], polls: [], voted: [], imposter: null, vote_out: null, votes: null, word: null, guess: null, winner: null, reason: null, again_of: null, created_at: iso(5e5), updated_at: iso(5e5), finished_at: null, ...o });
  const imp_games = [imp({ id: I1, message_id: 11 })];
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Wer spielt Imposter?', created_at: iso(6e5), ...M0, imp_id: null },
    { id: 11, room_id: STD, user_id: CARL, body: '🕵️ Imposter', created_at: iso(5e5), ...M0, imp_id: I1 },
  ];
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL), mem(STD, DANA), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [], games: [], imp_games };
  const G = id => db.imp_games.find(g => g.id === id);
  const touch = g => { g.updated_at = new Date().toISOString(); return JSON.parse(JSON.stringify(g)); };
  const next = g => {
    g.turn++; if (g.turn >= g.players.length) { g.turn = 0; g.round++; }
    if (g.round > g.rounds) { g.status = 'vote'; g.turn = null; }
    g.turn_started = new Date().toISOString();
  };
  const create = (room, players, again, cat) => {
    const id = crypto.randomUUID(), mid = Date.now();
    db.imp_games.push(imp({ id, room_id: room, created_by: me, players, again_of: again || null, cat_pick: cat || null, message_id: mid, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
    db.messages.push({ id: mid, room_id: room, user_id: me, body: '🕵️ Imposter', created_at: new Date().toISOString(), ...M0, imp_id: id, reactions: [] });
    return id;
  };
  const WL = [{ id: 1, c: 'Unsere Klasse', w: 'Herr Meier' }, { id: 2, c: 'Unsere Klasse', w: 'Klassenfahrt Prag' }];
  window.__calls = [];
  try { if (sc.tab) localStorage.setItem('tab', sc.tab); else localStorage.removeItem('tab'); ['imp_rounds', 'imp_secs', 'imp_cat', 'games_lb_kind'].forEach(k => localStorage.removeItem(k)); } catch {}
  window.__MOCK = {
    me, banned: !!sc.banned, presence: {}, db,
    rpc: {
      is_site_admin: () => false,
      game_leaderboard: () => [{ user_id: BOB, kind: 'ttt', played: 2, wins: 1, losses: 1, draws: 0, points: 3 }],
      imp_categories: () => ['Essen', 'Tiere', 'Schule', 'Gaming'].map(c => ({ category: c, words: 30 })),
      ...(sc.noCats ? {} : {
        imp_cats: () => [...['Essen', 'Promis', 'Tiere', 'Schule'].map(c => ({ category: c, words: 30 + (c === 'Schule' ? WL.length : 0), custom: c === 'Schule' ? WL.length : 0, mine: 0 })),
          { category: 'Unsere Klasse', words: 4, custom: 4, mine: 2 }, { category: 'Fast leer', words: 2, custom: 2, mine: 0 }],
        imp_word_list: () => ({ mine: WL.slice(), cats: [{ c: 'Fast leer', n: 2, base: false }, { c: 'Unsere Klasse', n: 4, base: false }], total: 6, admin: true }),
        imp_word_add: ({ p_cat, p_words }) => {
          const ws = p_words.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean), skipped = [];
          let added = 0;
          ws.forEach(w => { if (WL.some(x => x.w.toLowerCase() === w.toLowerCase())) skipped.push({ w, why: 'schon' }); else { WL.push({ id: WL.length + 100, c: p_cat, w }); added++; } });
          return { added, skipped, category: p_cat };
        },
        imp_word_del: ({ p_id }) => { const i = WL.findIndex(x => x.id === p_id); if (i >= 0) WL.splice(i, 1); return true; },
        imp_cat_clear: () => 4,
      }),
      imp_create: ({ p_room, p_cat }) => { if (sc.banned) throw new Error('Dein Konto ist gesperrt'); return create(p_room, [me], null, p_cat); },
      imp_join: ({ p_game }) => { const g = G(p_game); if (!g.players.includes(me)) g.players.push(me); return touch(g); },
      imp_leave: ({ p_game }) => { const g = G(p_game); if (g.created_by === me) g.status = 'cancelled'; else g.players = g.players.filter(x => x !== me); return touch(g); },
      imp_start: ({ p_game }) => { const g = G(p_game); Object.assign(g, { status: 'clues', category: 'Tiere', round: 1, turn: 0, turn_started: new Date().toISOString() }); return touch(g); },
      imp_role: () => (sc.imposter ? { player: true, imposter: true, category: 'Tiere', now: new Date().toISOString() } : { player: true, imposter: false, category: 'Tiere', word: 'Pinguin', now: new Date().toISOString() }),
      imp_clue: ({ p_game, p_text }) => {
        const g = G(p_game);
        if (g.players[g.turn] !== me) throw new Error('Du bist nicht dran');
        if (/pinguin/i.test(p_text)) throw new Error('Nicht das Wort selbst verraten! 😉');
        g.clues.push({ u: me, r: g.round, t: p_text.trim() }); next(g); return touch(g);
      },
      imp_vote: ({ p_game, p_target }) => {
        const g = G(p_game);
        if (p_target == null && g.round >= g.rounds) throw new Error('In der letzten Runde kann man nicht überspringen');
        if (!g.voted.includes(me)) g.voted.push(me); (window.__votes ||= {})[p_game] = p_target; return touch(g);
      },
      imp_tick: ({ p_game }) => { const g = G(p_game); g.clues.push({ u: g.players[g.turn], r: g.round, t: null }); next(g); return touch(g); },
      imp_cancel: ({ p_game }) => { const g = G(p_game); g.status = 'cancelled'; return touch(g); },
      imp_again: ({ p_game }) => { const g = G(p_game); const ex = db.imp_games.find(x => x.again_of === p_game); if (ex) return ex.id; const id = create(g.room_id, g.players.slice(), p_game, g.cat_pick); Object.assign(G(id), { status: 'clues', category: 'Tiere', round: 1, turn: 0, turn_started: new Date().toISOString() }); return id; },
      imp_report: () => 'ok',
      imp_guess: ({ p_game, p_text }) => { const g = G(p_game); Object.assign(g, { status: 'done', winner: /pinguin/i.test(p_text) ? 'imposter' : 'crew', reason: /pinguin/i.test(p_text) ? 'guessed' : 'missed', guess: p_text, word: 'Pinguin' }); return touch(g); },
      imp_leaderboard: () => [
        { user_id: CARL, kind: 'imposter', played: 4, wins: 3, losses: 1, draws: 0, points: 9 },
        { user_id: ALICE, kind: 'imposter', played: 4, wins: 2, losses: 2, draws: 0, points: 6 },
      ],
    },
  };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  const requested = [];
  page.on('request', r => requested.push(r.url()));
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const rpcCalls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
// Andere Person handelt: Zeile in der Datenbank ändern und per Echtzeit schicken (Arrays als Postgres-Text wie manchmal bei Realtime)
async function remote(page, id, fn) {
  await page.evaluate(async ([id, src]) => {
    const g = window.__MOCK.db.imp_games.find(x => x.id === id);
    new Function('g', src)(g);
    g.updated_at = new Date(Date.now() + 5).toISOString();
    const row = JSON.parse(JSON.stringify(g));
    window.__emit('imp_games', 'UPDATE', { ...row, players: '{' + row.players.join(',') + '}', voted: '{' + row.voted.join(',') + '}' });
  }, [id, fn]);
  await page.waitForTimeout(120);
}
const card = (page, id) => page.locator(`.im-card[data-imp="${id}"]`);

const browser = await chromium.launch();

// 1) Gruppe: Lobby, Mitmachen, Wort, Hinweise, Abstimmung, Ergebnis, Nochmal, Melden
{
  const { page, ctx, requested } = await newPage(browser, {});
  ok(!requested.some(u => u.endsWith('/imposter.js')), 'imposter.js wird nicht vorab geladen');
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  const c = card(page, I1);
  await c.locator('.im-pls').waitFor();
  ok(requested.some(u => u.endsWith('/imposter.js')), 'imposter.js lädt mit der Karte');
  ok((await c.locator('.gm-st').innerText()).includes('carl sucht Mitspieler'), 'Lobby: carl sucht Mitspieler');
  ok((await c.innerText()).includes('Noch 1 Person'), 'Lobby: noch 1 Person bis zum Start');
  ok(await page.locator('.m:has(.im-card) .acts [title="Bearbeiten"]').count() === 0, 'Karte nicht bearbeitbar');
  await shot(page, 'ipad-quer-hell-lobby');
  await c.getByRole('button', { name: 'Vollbild' }).click();
  await page.locator(`#box.gm-fullbox .im-card.big[data-imp="${I1}"] .im-pls`).waitFor();
  ok(await page.locator('#box .im-card.big').getByRole('button', { name: 'Vollbild' }).count() === 0, 'Vollbild: Imposter-Karte groß, ohne zweiten Knopf');
  await shot(page, 'ipad-quer-hell-vollbild');
  await page.locator('#box .pfx').click(); await page.waitForTimeout(150);
  await c.getByRole('button', { name: 'Mitmachen' }).click(); await page.waitForTimeout(150);
  ok((await page.evaluate(id => window.__MOCK.db.imp_games.find(g => g.id === id).players, I1)).includes(ALICE), 'Mitmachen: ich bin dabei');
  ok(await c.getByRole('button', { name: 'Doch nicht' }).count() === 1, 'Mitspieler kann wieder gehen');
  // carl startet: bob beginnt, dann alice, dann carl
  await remote(page, I1, `Object.assign(g, { status: 'clues', players: ['${BOB}', '${ALICE}', '${CARL}'], category: 'Tiere', round: 1, turn: 0, turn_started: new Date().toISOString() })`);
  await c.locator('.im-secret.tap').waitFor();
  ok((await rpcCalls(page, 'imp_role')).length === 1, 'Rolle einmal geholt');
  ok(!(await c.innerText()).includes('Pinguin'), 'Wort verdeckt, bis man tippt');
  ok((await c.locator('.gm-st').innerText()).includes('bob ist dran') && await c.locator('.im-in').count() === 0, 'bob ist dran: keine Eingabe für mich');
  ok(await c.locator('.im-timer').count() === 1, 'Zeit läuft sichtbar');
  await c.locator('.im-secret.tap').click();
  ok((await c.locator('.im-word').innerText()) === 'Pinguin', 'Tippen zeigt mein Wort');
  await remote(page, I1, `g.clues.push({ u: '${BOB}', r: 1, t: 'Lebt dort, wo es kalt ist' }); g.turn = 1; g.turn_started = new Date().toISOString();`);
  ok((await c.locator('.gm-st').innerText()).includes('Du bist dran'), 'Echtzeit: jetzt bin ich dran');
  ok((await c.locator('.im-clue').first().innerText()).includes('Lebt dort, wo es kalt ist'), 'Hinweis von bob sichtbar');
  const inp = c.locator('.im-in input');
  ok(await inp.getAttribute('maxlength') === '80', 'höchstens 80 Zeichen');
  await inp.fill('Ein Pinguin');
  await c.getByRole('button', { name: 'Senden' }).click(); await page.waitForTimeout(150);
  ok(await inp.inputValue() === 'Ein Pinguin', 'abgelehnter Hinweis bleibt im Feld');
  await inp.fill('Trägt einen Frack');
  // während ich tippe, kommt eine Änderung per Echtzeit: Text und Fokus bleiben
  await remote(page, I1, `g.secs = 60;`);
  ok(await c.locator('.im-in input').inputValue() === 'Trägt einen Frack', 'Eingabe übersteht Neuzeichnen');
  ok(await page.evaluate(() => document.activeElement?.closest('.im-in') != null), 'Fokus bleibt im Feld');
  await shot(page, 'ipad-quer-hell-hinweis');
  await c.locator('.im-in input').press('Enter'); await page.waitForTimeout(150);
  const sent = await rpcCalls(page, 'imp_clue');
  ok(sent.at(-1)?.[2]?.p_text === 'Trägt einen Frack', 'Hinweis gesendet (Enter)');
  ok((await c.locator('.gm-st').innerText()).includes('carl ist dran') && await c.locator('.im-in').count() === 0, 'danach carl dran, Eingabe weg');
  // carl lässt die Zeit ablaufen: imp_tick wird gemeldet
  await remote(page, I1, `g.turn_started = new Date(Date.now() - 70000).toISOString();`);
  await page.waitForFunction(() => window.__calls.some(c => c[0] === 'rpc' && c[1] === 'imp_tick'), null, { timeout: 12000 }).catch(() => {});
  ok((await rpcCalls(page, 'imp_tick')).length >= 1, 'Zeit um: imp_tick gemeldet');
  await page.waitForTimeout(200);
  ok((await c.locator('.gm-st').innerText()).includes('Wer ist der Imposter'), 'nach dem letzten Zug: Abstimmung');
  ok((await c.innerText()).includes('keine Antwort'), 'übersprungener Zug sichtbar');
  ok(await c.locator('.im-vb').count() === 2, 'Abstimmung: zwei andere Personen zur Wahl');
  await c.locator('.im-vb', { hasText: 'carl' }).click(); await page.waitForTimeout(150);
  ok((await rpcCalls(page, 'imp_vote')).at(-1)?.[2]?.p_target === CARL, 'Stimme für carl gesendet');
  ok(await c.locator('.im-vb.on', { hasText: 'carl' }).count() === 1, 'eigene Wahl markiert');
  ok((await c.innerText()).includes('1 von 3 haben abgestimmt'), 'Zähler: 1 von 3');
  await shot(page, 'ipad-quer-hell-abstimmung');
  // Melden
  await c.locator('.im-clue', { hasText: 'Lebt dort' }).locator('.im-flag').click();
  await page.waitForSelector('#box .lg-reasons');
  ok((await page.locator('#box').innerText()).includes('Lebt dort, wo es kalt ist'), 'Melden zeigt den Hinweis');
  await page.locator('#box .lg-reasons button').first().click(); await page.waitForTimeout(150);
  const rep = (await rpcCalls(page, 'imp_report')).at(-1)?.[2];
  ok(rep && rep.p_idx === 0 && rep.p_game === I1, 'Hinweis gemeldet (Spiel und Position)');
  ok(await c.locator('.im-clue', { hasText: 'Trägt einen Frack' }).locator('.im-flag').count() === 0, 'eigener Hinweis ohne Melden-Knopf');
  // Ergebnis
  await remote(page, I1, `Object.assign(g, { status: 'done', winner: 'crew', reason: 'missed', imposter: '${CARL}', vote_out: '${CARL}', word: 'Pinguin', guess: 'Eisbär', votes: { '${ALICE}': '${CARL}', '${BOB}': '${CARL}', '${CARL}': '${BOB}' }, finished_at: new Date().toISOString() })`);
  ok((await c.locator('.gm-st').innerText()).includes('Du hast gewonnen'), 'Ergebnis: ich habe gewonnen');
  const txt = await c.innerText();
  ok(txt.includes('Die Gruppe gewinnt') && txt.includes('falsch geraten („Eisbär“)') && txt.includes('carl: 2 Stimmen'), 'Ergebnis: Grund, geratenes Wort, Stimmen');
  ok((await c.locator('.im-facts .im-word').innerText()) === 'Pinguin', 'Wort aufgedeckt');
  await shot(page, 'ipad-quer-hell-ergebnis');
  await c.getByRole('button', { name: 'Nochmal mit denselben Leuten' }).click(); await page.waitForTimeout(300);
  const nx = await page.evaluate(id => window.__MOCK.db.imp_games.find(g => g.again_of === id), I1);
  ok(nx && nx.players.length === 3 && nx.status === 'clues', 'Nochmal: neues Spiel mit denselben Leuten');
  ok(await card(page, nx?.id).count() === 1, 'neue Karte im Chat');
  ok(await c.getByRole('button', { name: 'Zur neuen Runde' }).count() === 1, 'altes Spiel zeigt „Zur neuen Runde“');
  await ctx.close();
}

// 2) Start aus dem Chat: nur in Gruppen, Einstellungen, Karte
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.waitForSelector('#box .gm-tile');
  ok(await page.locator('#box .gm-tile', { hasText: 'Imposter' }).isDisabled(), 'Privatchat: Imposter nicht wählbar (nur in Gruppen)');
  await page.keyboard.press('Escape');
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.locator('#box .gm-tile', { hasText: 'Imposter' }).click();
  await page.waitForSelector('#box .im-set .chip:has-text("Tiere")');
  await page.locator('#box .im-set .chip', { hasText: '3' }).first().click();
  await page.locator('#box .im-set .chip', { hasText: '45 s' }).click();
  await page.locator('#box .im-set .chip', { hasText: 'Tiere' }).click();
  await shot(page, 'ipad-quer-hell-start');
  await page.locator('#box').getByRole('button', { name: 'Spiel starten' }).click(); await page.waitForTimeout(400);
  const call = (await rpcCalls(page, 'imp_create')).at(-1)?.[2];
  ok(call && call.p_room === STD && call.p_rounds === 3 && call.p_secs === 45 && call.p_cat === 'Tiere', 'Start mit gewählten Einstellungen');
  const ng = await page.evaluate(() => window.__MOCK.db.imp_games.at(-1));
  ok(await card(page, ng.id).count() === 1 && await page.locator('#modal').isHidden(), 'Karte erscheint, Dialog zu');
  ok((await card(page, ng.id).locator('.gm-st').innerText()).includes('Warte auf Mitspieler'), 'eigene Lobby: warte auf Mitspieler');
  ok(await card(page, ng.id).getByRole('button', { name: /Los geht/ }).isDisabled(), 'Start erst ab 3 Leuten');
  ok(await page.evaluate(() => localStorage.getItem('imp_cat')) === 'Tiere', 'Einstellungen gemerkt');
  await ctx.close();
}

// 3) Spiele-Tab: Abschnitt, Gruppe wählen, laufende Spiele, Bestenliste
{
  const { page, ctx } = await newPage(browser, {});
  await page.evaluate(([I1, ALICE]) => { const g = window.__MOCK.db.imp_games.find(x => x.id === I1); g.players.push(ALICE); }, [I1, ALICE]);
  await page.click('#tab-games');
  await page.waitForSelector('#games .gm-sec:has-text("Imposter")');
  await page.waitForSelector('#games .gm-row:has-text("Imposter")');
  ok((await page.locator('#games .gm-row', { hasText: 'Imposter' }).innerText()).includes('wartet auf Mitspieler (3)'), 'laufende Spiele: Imposter-Lobby');
  await page.locator('#games .chip', { hasText: 'Imposter' }).click();
  await page.waitForSelector('#games .gm-tr:not(.gm-th)');
  const lb = await page.locator('#games .gm-tbl').innerText();
  ok(lb.indexOf('carl') >= 0 && lb.indexOf('carl') < lb.indexOf('alice') && !lb.includes('bob'), 'Bestenliste Imposter: carl vor alice, ohne andere Spiele');
  await page.locator('#games .gm-sec', { hasText: 'Imposter' }).first().scrollIntoViewIfNeeded();
  await shot(page, 'ipad-quer-hell-spiele');
  await page.getByRole('button', { name: 'Imposter starten' }).click();
  await page.waitForSelector('#box .im-groups .gm-row');
  ok(await page.locator('#box .im-groups .gm-row').count() === 1 && (await page.locator('#box .im-groups').innerText()).includes('Klasse 8b'), 'Gruppenwahl: nur Gruppen');
  await page.locator('#box .im-groups .gm-row').click();
  await page.waitForSelector('#box .im-set');
  ok(await page.locator('#box').getByRole('button', { name: 'Zurück' }).count() === 1, 'Einstellungen mit Zurück');
  await ctx.close();
}

// 4) Imposter-Sicht und Raten
{
  const { page, ctx } = await newPage(browser, { imposter: true });
  await page.evaluate(([I1, ALICE, BOB, CARL]) => {
    const g = window.__MOCK.db.imp_games.find(x => x.id === I1);
    Object.assign(g, { status: 'guess', players: [BOB, ALICE, CARL], category: 'Tiere', round: 1, turn: null, turn_started: new Date().toISOString(), imposter: ALICE, vote_out: ALICE,
      votes: { [BOB]: ALICE, [CARL]: ALICE, [ALICE]: BOB }, clues: [{ u: BOB, r: 1, t: 'Schwarz und weiß' }, { u: ALICE, r: 1, t: 'Mag Fisch' }, { u: CARL, r: 1, t: 'Watschelt' }] });
  }, [I1, ALICE, BOB, CARL]);
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  const c = card(page, I1);
  await c.locator('.im-secret').waitFor();
  await c.locator('.im-secret.tap').click();
  ok((await c.locator('.im-secret').innerText()).includes('Du bist der Imposter'), 'Imposter sieht nur Rolle und Kategorie');
  ok((await c.locator('.gm-st').innerText()).includes('Rate das Wort') && await c.locator('.im-in input').count() === 1, 'erwischt: Eingabe zum Raten');
  await c.locator('.im-in input').fill('Pinguin');
  await shot(page, 'ipad-quer-hell-raten');
  await c.getByRole('button', { name: 'Raten' }).click(); await page.waitForTimeout(150);
  ok((await rpcCalls(page, 'imp_guess')).length === 1 && (await c.locator('.gm-st').innerText()).includes('Du hast gewonnen'), 'Tipp gesendet, richtig: Imposter gewinnt');
  await ctx.close();
}

// 5) Gesperrt: kein Mitmachen
{
  const { page, ctx } = await newPage(browser, { banned: true });
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  await card(page, I1).locator('.im-pls').waitFor();
  ok(await card(page, I1).getByRole('button', { name: 'Mitmachen' }).count() === 0, 'gesperrt: kein „Mitmachen“');
  await ctx.close();
}

// 6) Abstimmen nach jeder Runde: Überspringen, Ergebnis der Runde, letzte Runde ohne Überspringen
const voteState = (round, rounds) => `Object.assign(g, { status: 'vote', players: ['${BOB}', '${ALICE}', '${CARL}', '${DANA}'], category: 'Tiere', rounds: ${rounds}, round: ${round}, turn: null, voted: ['${BOB}'],
  turn_started: new Date().toISOString(), clues: [{ u: '${BOB}', r: 1, t: 'Lebt dort, wo es kalt ist' }, { u: '${ALICE}', r: 1, t: 'Trägt einen Frack' }, { u: '${CARL}', r: 1, t: 'Kann gut schwimmen' }, { u: '${DANA}', r: 1, t: 'Hat Federn' }]
    .concat(${round} > 1 ? [{ u: '${BOB}', r: 2, t: 'Watschelt' }, { u: '${ALICE}', r: 2, t: 'Mag Fisch' }, { u: '${CARL}', r: 2, t: 'Lebt in der Antarktis' }, { u: '${DANA}', r: 2, t: 'Rutscht auf dem Bauch' }] : []),
  polls: ${round} > 1 ? [{ r: 1, v: { '${BOB}': null, '${ALICE}': null, '${CARL}': '${DANA}' } }] : [] })`;
{
  const { page, ctx } = await newPage(browser, {});
  await page.evaluate(src => new Function('g', src)(window.__MOCK.db.imp_games[0]), voteState(1, 3));
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  const c = card(page, I1);
  await c.locator('.im-vote').waitFor();
  ok((await c.locator('.gm-st').innerText()).includes('Abstimmen oder überspringen'), 'Runde 1 von 3: abstimmen oder überspringen');
  ok((await c.innerText()).includes('Abstimmung nach Runde 1 von 3') && (await c.innerText()).includes('weiter mit Runde 2'.replace('weiter mit', 'mit')), 'Hinweis erklärt Überspringen');
  const sk = c.locator('.im-skipb');
  ok(await sk.count() === 1 && await c.locator('.im-vb:not(.im-skipb)').count() === 3, 'drei Personen und „Überspringen“ zur Wahl');
  await sk.click(); await page.waitForTimeout(150);
  const v1 = (await rpcCalls(page, 'imp_vote')).at(-1)?.[2];
  ok(v1 && v1.p_target === null && v1.p_game === I1, 'Überspringen sendet p_target null');
  ok(await c.locator('.im-skipb.on').count() === 1 && await c.locator('.im-skipb[aria-checked="true"]').count() === 1, 'Überspringen markiert');
  await shot(page, 'ipad-quer-hell-ueberspringen');
  // alle durch: Überspringen gewinnt, Runde 2
  await remote(page, I1, `Object.assign(g, { status: 'clues', round: 2, turn: 0, voted: [], turn_started: new Date().toISOString(), polls: [{ r: 1, v: { '${BOB}': null, '${ALICE}': null, '${CARL}': '${DANA}' } }] })`);
  ok((await c.locator('.gm-st').innerText()).includes('bob ist dran'), 'weiter mit Runde 2');
  const poll = await c.locator('.im-poll').innerText();
  ok(poll.includes('Abstimmung nach Runde 1: übersprungen') && poll.includes('⏭️ Überspringen 2') && poll.includes('dana 1') && poll.includes('1 ohne Stimme') && poll.includes('carl → dana'), 'Ergebnis der Runde offen: ' + poll.replace(/\n/g, ' | '));
  await remote(page, I1, voteState(2, 3).replace("voted: ['" + BOB + "']", 'voted: []'));
  ok(await c.locator('.im-skipb').count() === 1 && await c.locator('.im-vb.on').count() === 0, 'neue Abstimmung: eigene Wahl zurückgesetzt');
  ok(await c.locator('.im-clues .im-poll').count() === 1, 'Ergebnis von Runde 1 zwischen den Runden');
  await remote(page, I1, `g.round = 3; g.voted = [];`);
  ok(await c.locator('.im-skipb').count() === 0 && (await c.innerText()).includes('Letzte Runde'), 'letzte Runde: kein Überspringen');
  ok((await c.locator('.gm-st').innerText()).includes('Wer ist der Imposter'), 'letzte Runde: wer ist der Imposter?');
  await ctx.close();
}

// 7) Eigene Wörter und neue Kategorien im Start-Dialog
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.locator('#box .gm-tile', { hasText: 'Imposter' }).click();
  await page.waitForSelector('#box .im-set .chip:has-text("Promis")');
  ok(await page.locator('#box .im-set .chip', { hasText: 'Unsere Klasse' }).count() === 1 && (await page.locator('#box .im-set .chip', { hasText: 'Unsere Klasse' }).innerText()).includes('✏️'), 'eigene Kategorie mit ✏️');
  ok(await page.locator('#box .im-set .chip', { hasText: 'Fast leer' }).count() === 0, 'Kategorie mit weniger als 3 Wörtern nicht wählbar');
  ok(await page.locator('#box .im-set .chip', { hasText: /^5$/ }).count() === 1, 'bis zu 5 Runden');
  await page.locator('#box .im-set .chip', { hasText: 'Unsere Klasse' }).click();
  await shot(page, 'ipad-quer-hell-start-kategorien');
  await page.locator('#box').getByRole('button', { name: '✏️ Eigene Wörter' }).click();
  await page.waitForSelector('#box .im-wform');
  ok(await page.locator('#box .pfx').count() === 1, 'Schließen-Knopf bleibt');
  const box = page.locator('#box');
  ok((await box.innerText()).includes('Herr Meier') && (await box.innerText()).includes('Deine Wörter (2)'), 'eigene Wörter sichtbar');
  ok((await box.innerText()).includes('Fast leer') && (await box.innerText()).includes('ab 3 spielbar'), 'Kategorien der Gruppe mit Anzahl');
  ok(await box.getByRole('button', { name: 'Leeren' }).count() === 2, 'Admin kann Kategorien leeren');
  await box.locator('.im-wform input').fill('Unsere Klasse');
  await box.locator('.im-wform textarea').fill('Frau Schulz, Herr Meier\nPausenbrot');
  await box.getByRole('button', { name: 'Hinzufügen' }).click();
  await page.waitForSelector('#box .im-note');
  const add = (await rpcCalls(page, 'imp_word_add')).at(-1)?.[2];
  ok(add && add.p_room === STD && add.p_cat === 'Unsere Klasse' && add.p_words.includes('Pausenbrot'), 'Wörter gesendet');
  const note = await box.locator('.im-note').innerText();
  ok(note.includes('2 Wörter') && note.includes('Herr Meier (schon drin)'), 'Rückmeldung: ' + note);
  ok((await box.innerText()).includes('Deine Wörter (4)'), 'Liste aktualisiert');
  await shot(page, 'ipad-quer-hell-eigene-woerter');
  await box.getByRole('button', { name: 'Pausenbrot löschen' }).click(); await page.waitForTimeout(150);
  ok((await rpcCalls(page, 'imp_word_del')).length === 1 && await box.getByRole('button', { name: 'Pausenbrot löschen' }).count() === 0, 'Wort gelöscht');
  await box.getByRole('button', { name: 'Zurück zum Start' }).click();
  await page.waitForSelector('#box .im-set');
  ok(await page.locator('#box .im-set .chip.on', { hasText: 'Unsere Klasse' }).count() === 1, 'zurück im Start-Dialog, Kategorie gemerkt');
  await page.locator('#box').getByRole('button', { name: 'Spiel starten' }).click(); await page.waitForTimeout(300);
  ok((await rpcCalls(page, 'imp_create')).at(-1)?.[2]?.p_cat === 'Unsere Klasse', 'Start mit eigener Kategorie');
  await ctx.close();
}
// 7b) Ohne migration-33: alte Kategorienliste
{
  const { page, ctx } = await newPage(browser, { noCats: true });
  await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.locator('#box .gm-tile', { hasText: 'Imposter' }).click();
  await page.waitForSelector('#box .im-set .chip:has-text("Gaming")');
  ok(true, 'ohne migration-33: Kategorien aus imp_categories');
  await page.locator('#box').getByRole('button', { name: '✏️ Eigene Wörter' }).click();
  await page.waitForSelector('#box .im-hint');
  ok((await page.locator('#box').innerText()).includes('migration-33.sql fehlt'), 'ohne migration-33: Hinweis bei eigenen Wörtern');
  await ctx.close();
}

// 8) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }]];
  for (const [nm, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: true, mobile: nm === 'handy' });
    await page.evaluate(([I1, ALICE, BOB, CARL, DANA]) => {
      const g = window.__MOCK.db.imp_games.find(x => x.id === I1);
      Object.assign(g, { status: 'clues', players: [BOB, CARL, DANA, ALICE], rounds: 2, category: 'Tiere', round: 2, turn: 3, turn_started: new Date().toISOString(),
        clues: [{ u: BOB, r: 1, t: 'Lebt dort, wo es kalt ist' }, { u: CARL, r: 1, t: 'Kann gut schwimmen' }, { u: DANA, r: 1, t: null }, { u: ALICE, r: 1, t: 'Trägt einen Frack' },
          { u: BOB, r: 2, t: 'Watschelt' }, { u: CARL, r: 2, t: 'Mag Fisch, glaube ich' }, { u: DANA, r: 2, t: 'Ist schwarz und weiß' }] });
    }, [I1, ALICE, BOB, CARL, DANA]);
    await page.locator('.ri').filter({ hasText: 'Klasse 8b' }).click();
    const c = card(page, I1);
    await c.locator('.im-secret.tap').waitFor();
    await c.locator('.im-secret.tap').click();
    await c.locator('.im-in input').fill('Kann nicht fliegen');
    await c.locator('.im-in').scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-hinweis`);
    await remote(page, I1, `Object.assign(g, { status: 'done', winner: 'imposter', reason: 'guessed', imposter: '${DANA}', vote_out: '${DANA}', word: 'Pinguin', guess: 'Pinguin', votes: { '${ALICE}': '${DANA}', '${BOB}': '${DANA}', '${CARL}': '${ALICE}', '${DANA}': '${BOB}' } })`);
    await c.locator('.im-res').scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-ergebnis`);
    await remote(page, I1, voteState(2, 3).replace("status: 'vote'", "status: 'vote', imposter: null, winner: null, reason: null, word: null, votes: null, vote_out: null"));
    await c.locator('.im-skipb').scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-ueberspringen`);
    await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
    await page.locator('#box .gm-tile', { hasText: 'Imposter' }).click();
    await page.locator('#box').getByRole('button', { name: '✏️ Eigene Wörter' }).click();
    await page.waitForSelector('#box .im-wform');
    await page.locator('#box .im-wform textarea').fill('Frau Schulz, Pausenbrot');
    await shot(page, `${nm}-${s}-eigene-woerter`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE IMPOSTER-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
