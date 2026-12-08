// Headless-Smoke-Test für Schachuhr und Elo (migration-15.sql) mit gemocktem supabase-js.  Aufruf:  node tests/smoke/chess-clock.mjs [--shots <ordner>]
// Prüft: Uhren in Karte und großem Brett (laufen, stoppen nach dem eigenen Zug), Zeitablauf wird automatisch gemeldet,
// Elo-Änderung nach dem Ende, Bedenkzeit im Start-Dialog und beim Herausfordern, Elo-Rangliste,
// und dass ohne migration-15.sql alles wie vorher funktioniert.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replay, castleText } from '../../chess-rules.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8125';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003';
const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
const G7 = 'cc000000-0000-0000-0000-000000000007', G8 = 'cc000000-0000-0000-0000-000000000008', G9 = 'cc000000-0000-0000-0000-000000000009';
const ago = s => new Date(Date.now() - s * 1000).toISOString();
function row(id, x, o, moves, extra = {}) {
  const r = replay(moves), p = r.pos;
  return {
    id, room_id: D, kind: 'chess', created_by: x, player_x: x, player_o: o, board: p.b, turn: p.turn, status: 'active', winner: null, win_line: null,
    resigned: false, moves: moves.length, last_move: r.last?.to ?? null, last_from: r.last?.from ?? null, rematch_of: null, message_id: null,
    castling: castleText(p.castling), ep: p.ep >= 0 ? p.ep : null, halfmove: p.half, history: moves, draw_offer: null, reason: null,
    tc_base: null, tc_inc: 0, clock_x: null, clock_o: null, turn_started: null, elo_x: null, elo_o: null, elo_dx: null, elo_do: null,
    created_at: ago(4000), updated_at: ago(3000), ...extra,
  };
}
const GAMES = () => [
  // bob (Weiß) gegen alice, 5 Minuten: bob hat e4 gespielt, alice denkt seit 30 s nach
  row(G7, BOB, ALICE, ['e2e4'], { message_id: 31, tc_base: 300, clock_x: 300000, clock_o: 300000, turn_started: ago(30), updated_at: ago(30) }),
  // alice (Weiß) gegen bob, 3 + 2: bob ist dran und hat seit 200 s nicht gezogen (nur 181 s übrig) → abgelaufen
  row(G8, ALICE, BOB, ['d2d4', 'd7d5', 'c2c4'], { message_id: 32, tc_base: 180, tc_inc: 2, clock_x: 172000, clock_o: 181000, turn_started: ago(200), updated_at: ago(200) }),
  // fertig mit Elo: alice hat bob matt gesetzt (ohne Zeitlimit)
  row(G9, ALICE, BOB, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'], { message_id: 30, status: 'won', winner: ALICE, reason: 'checkmate',
    elo_x: 1210, elo_o: 1195, elo_dx: 19, elo_do: -19, finished_at: ago(5000) }),
];

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const [ALICE, BOB, CARL, STD, D] = sc.ids;
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARL, username: 'carl', color: 260, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null };
  const games = sc.games;
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Blitz, wer?', created_at: iso(6e6), ...M0, game_id: null },
    { id: 30, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(9e6), ...M0, game_id: games[2].id },
    { id: 32, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(5e6), ...M0, game_id: games[1].id },
    { id: 31, room_id: D, user_id: BOB, body: '🎮 Schach', created_at: iso(4e6), ...M0, game_id: games[0].id },
  ];
  const chess_ratings = sc.mig15 ? [
    { user_id: ALICE, rating: 1229, games: 12, wins: 7, draws: 2, losses: 3, peak: 1251 },
    { user_id: BOB, rating: 1176, games: 14, wins: 5, draws: 2, losses: 7, peak: 1214 },
    { user_id: CARL, rating: 1288, games: 9, wins: 7, draws: 0, losses: 2, peak: 1288 },
  ] : [];
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [], games, chess_ratings };
  const G = id => db.games.find(g => g.id === id);
  const touch = g => { g.updated_at = new Date().toISOString(); return JSON.parse(JSON.stringify(g)); };
  const rules = () => import('/chess-rules.js');
  const left = g => (g.turn === 1 ? g.clock_x : g.clock_o) - (Date.now() - Date.parse(g.turn_started));
  const create = async (room, kind, x, o, tc) => {
    const id = crypto.randomUUID(), mid = Date.now();
    const R = await rules();
    const g = { id, room_id: room, kind, created_by: me, player_x: x, player_o: o, board: R.START.slice(), turn: 1, status: o ? 'active' : 'waiting', winner: null, win_line: null,
      resigned: false, moves: 0, last_move: null, last_from: null, rematch_of: null, message_id: mid, castling: 'KQkq', ep: null, halfmove: 0, history: [], draw_offer: null, reason: null,
      tc_base: tc ? tc.base : null, tc_inc: tc ? tc.inc : 0, clock_x: tc ? tc.base * 1000 : null, clock_o: tc ? tc.base * 1000 : null, turn_started: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    db.games.push(g);
    db.messages.push({ id: mid, room_id: room, user_id: me, body: '🎮 Schach', created_at: new Date().toISOString(), ...M0, game_id: id, reactions: [] });
    return id;
  };
  const other = room => { const r = db.rooms.find(x => x.id === room); return r.kind === 'dm' ? db.room_members.find(m => m.room_id === room && m.user_id !== me).user_id : null; };
  window.__calls = [];
  try { if (sc.tab) localStorage.setItem('tab', sc.tab); else localStorage.removeItem('tab'); ['chess_tc', 'games_lb_kind'].forEach(k => localStorage.removeItem(k)); } catch {}
  const rpc = {
    is_site_admin: () => false,
    start_dm: () => D,
    game_create: ({ p_room, p_kind }) => create(p_room, p_kind, me, other(p_room), null),
    chess_create: ({ p_room, p_base, p_inc }) => create(p_room, 'chess', me, other(p_room), p_base ? { base: p_base, inc: p_inc } : null),
    chess_move: async ({ p_game, p_from, p_to, p_promo }) => {
      const R = await rules(), g = G(p_game), pc = g.player_x === me ? 1 : 2;
      if (g.status !== 'active') throw new Error('Das Spiel ist schon vorbei');
      if (pc !== g.turn) throw new Error('Du bist nicht am Zug');
      const p = R.fromRow(g), m = R.findMove(p, p_from, p_to, p_promo || undefined);
      if (m < 0) throw new Error('Dieser Zug ist nicht erlaubt');
      if (g.tc_base) {
        const l = (g.turn_started ? left(g) : (pc === 1 ? g.clock_x : g.clock_o)) + g.tc_inc * 1000;
        if (pc === 1) g.clock_x = Math.round(l); else g.clock_o = Math.round(l);
        g.turn_started = new Date().toISOString();
      }
      g.history = [...g.history, R.uci(m)];
      const r = R.replay(g.history), o = R.outcome(r.pos, r.keys);
      Object.assign(g, { board: r.pos.b, turn: r.pos.turn, castling: R.castleText(r.pos.castling), ep: r.pos.ep >= 0 ? r.pos.ep : null, halfmove: r.pos.half,
        last_from: p_from, last_move: p_to, moves: g.moves + 1, draw_offer: null, status: o.status, reason: o.reason, winner: o.status === 'won' ? me : null });
      return touch(g);
    },
    chess_flag: ({ p_game }) => {
      const g = G(p_game);
      if (g.status !== 'active') return touch(g);
      if (left(g) > 0) throw new Error('Die Zeit ist noch nicht abgelaufen');
      Object.assign(g, { status: 'won', reason: 'timeout', winner: g.turn === 1 ? g.player_o : g.player_x, [g.turn === 1 ? 'clock_x' : 'clock_o']: 0,
        elo_x: 1229, elo_o: 1176, elo_dx: g.turn === 1 ? -21 : 21, elo_do: g.turn === 1 ? 21 : -21, finished_at: new Date().toISOString() });
      return touch(g);
    },
    game_resign: ({ p_game }) => { const g = G(p_game); g.status = 'won'; g.resigned = true; g.winner = g.player_x === me ? g.player_o : g.player_x; return touch(g); },
    game_leaderboard: () => [
      { user_id: ALICE, kind: 'chess', played: 12, wins: 7, losses: 3, draws: 2, points: 23 },
      { user_id: BOB, kind: 'chess', played: 14, wins: 5, losses: 7, draws: 2, points: 17 },
      { user_id: BOB, kind: 'ttt', played: 2, wins: 2, losses: 0, draws: 0, points: 6 },
    ],
    chess_leaderboard: () => [...chess_ratings].sort((a, b) => b.rating - a.rating),
  };
  if (!sc.mig15) { delete rpc.chess_create; delete rpc.chess_flag; delete rpc.chess_leaderboard; }
  window.__MOCK = { me, banned: false, presence: { [BOB]: [{}] }, db, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, serviceWorkers: 'block', deviceScaleFactor: SHOTS ? 2 : 1, hasTouch: !!opts.touch, isMobile: !!opts.mobile });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, { mig15: true, ...sc, games: sc.games || GAMES(), ids: [ALICE, BOB, CARL, STD, D] });
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const game = (page, id) => page.evaluate(id => window.__MOCK.db.games.find(g => g.id === id), id);
const lastRpc = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).at(-1)?.[2] || null, name);
const rpcCount = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).length, name);
const sq = n => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
const cell = (card, name) => card.locator(`.cs-sq[aria-label^="${name},"]`);
const secs = t => { const m = /^(\d+):(\d\d)(?:,(\d))?$/.exec(t.trim()); return m ? Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0) : NaN; };

const browser = await chromium.launch();

// 1) Uhren in der Karte, Zug stoppt die eigene Uhr, Zeitablauf wird gemeldet, Elo-Änderung
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c7 = page.locator(`.gm-card[data-game="${G7}"]`);
  await c7.locator('.cs-board').waitFor();
  ok((await c7.locator('.gm-t').innerText()).toLowerCase().includes('5 min'), 'Karte: Bedenkzeit im Titel (5 Min)');
  const mine = c7.locator('.cs-clk[data-pc="2"]'), his = c7.locator('.cs-clk[data-pc="1"]');
  const t0 = secs(await mine.innerText());
  ok(t0 > 266 && t0 <= 270 && await mine.evaluate(e => e.classList.contains('run')), `meine Uhr läuft (${await mine.innerText()})`);
  ok(await his.innerText() === '5:00' && !(await his.evaluate(e => e.classList.contains('run'))), 'Uhr des Gegners steht (5:00)');
  await page.waitForTimeout(1300);
  ok(secs(await mine.innerText()) < t0, 'Uhr tickt');
  await cell(c7, 'e7').click(); await cell(c7, 'e5').click();
  await page.waitForTimeout(250);
  const g7 = await game(page, G7);
  ok(g7.clock_o > 265000 && g7.clock_o < 271000 && g7.turn === 1, 'nach dem Zug: Restzeit gespeichert');
  ok(!(await mine.evaluate(e => e.classList.contains('run'))) && await his.evaluate(e => e.classList.contains('run')), 'eigene Uhr steht, Uhr des Gegners läuft');
  await shot(page, 'ipad-quer-hell-karte-uhr');

  // G8: bob hat keine Zeit mehr → Karte meldet es selbst, Datenbank bestätigt
  const c8 = page.locator(`.gm-card[data-game="${G8}"]`);
  await page.waitForFunction(id => window.__MOCK.db.games.find(g => g.id === id).status === 'won', G8, { timeout: 4000 }).catch(() => {});
  ok(await rpcCount(page, 'chess_flag') >= 1 && (await lastRpc(page, 'chess_flag'))?.p_game === G8, 'abgelaufene Zeit automatisch gemeldet (chess_flag)');
  await page.waitForTimeout(200);
  ok((await c8.locator('.gm-st').innerText()).includes('Zeit abgelaufen · Du gewinnst'), 'Sieg auf Zeit angezeigt');
  ok((await c8.locator('.cs-clk[data-pc="2"]').innerText()) === '0:00,0' && await c8.locator('.cs-clk.out').count() === 1, 'abgelaufene Uhr: 0:00,0');
  const elo8 = await c8.locator('.cs-elo-res').innerText();
  ok(elo8.includes('1250') && elo8.includes('+21') && elo8.includes('1155') && elo8.includes('−21'), 'Elo-Änderung nach Zeitsieg: ' + elo8.replace(/\s+/g, ' '));
  // G9: fertig ohne Zeitlimit, keine Uhren, Elo-Zeile
  const c9 = page.locator(`.gm-card[data-game="${G9}"]`);
  ok(await c9.locator('.cs-clk').count() === 0 && (await c9.locator('.gm-t').innerText()).trim().toLowerCase() === 'schach', 'ohne Zeitlimit: keine Uhr');
  ok((await c9.locator('.cs-elo-res').innerText()).includes('+19'), 'Elo-Zeile auch nach Matt');
  // großes Brett: Uhren groß, Elo neben dem Namen
  await c7.getByRole('button', { name: 'Vollbild' }).click();
  await page.waitForSelector('#box .cs-side .cs-clk');
  ok(await page.locator('#box .cs-side .cs-clk').count() === 2 && await page.locator('#box .cs-side .cs-clk.run').count() === 1, 'großes Brett: zwei Uhren, eine läuft');
  await page.waitForTimeout(200);
  const pe = await page.locator('#box .cs-pelo').allInnerTexts();
  ok(pe.includes('1250') && pe.includes('1155'), 'großes Brett: aktuelle Elo neben den Namen (' + pe.join(', ') + ')');
  await shot(page, 'ipad-quer-hell-gross-uhr');
  await ctx.close();
}

// 2) Bedenkzeit im Start-Dialog, Herausfordern, Elo-Rangliste
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'Allgemein' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.waitForSelector('#box .gm-tile');
  const tiles = await page.locator('#box .gm-tile').count();
  await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
  await page.waitForSelector('#box .cs-tcb');
  ok(await page.locator('#box .cs-tcb').count() === 5 && await page.locator('#box .cs-tcb.on').innerText() === '∞\nOhne Limit', 'Start-Dialog: 5 Bedenkzeiten, ohne Limit vorgewählt');
  await page.locator('#box .cs-tcb', { hasText: '3 + 2' }).click();
  await shot(page, 'ipad-quer-hell-bedenkzeit');
  await page.locator('#box').getByRole('button', { name: 'Zurück' }).click();
  ok(await page.locator('#box .gm-tile').count() === tiles && tiles >= 4, 'Zurück zur Spielauswahl');
  await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
  ok((await page.locator('#box .cs-tcb.on').innerText()).includes('3 + 2'), 'letzte Wahl gemerkt');
  await page.locator('#box').getByRole('button', { name: 'Schach starten' }).click(); await page.waitForTimeout(400);
  const c = await lastRpc(page, 'chess_create');
  ok(c && c.p_base === 180 && c.p_inc === 2 && c.p_room === STD, 'chess_create mit 3 Minuten + 2 Sekunden');
  const ng = await page.evaluate(() => window.__MOCK.db.games.at(-1));
  const card = page.locator(`.gm-card[data-game="${ng.id}"]`);
  ok((await card.innerText()).includes('3 + 2') && await card.locator('.cs-clk').count() === 0, 'neue Gruppenpartie: 3 + 2, Uhren erst mit Gegner');
  // ohne Limit geht weiter über game_create
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
  await page.locator('#box .cs-tcb', { hasText: 'Ohne Limit' }).click();
  await page.locator('#box').getByRole('button', { name: 'Schach starten' }).click(); await page.waitForTimeout(300);
  ok((await lastRpc(page, 'game_create'))?.p_kind === 'chess', 'ohne Limit: game_create wie bisher');

  // Herausfordern: Bedenkzeit nur bei Schach
  await page.click('#tab-games'); await page.waitForSelector('#games .gm-tile');
  await page.locator('#games').getByRole('button', { name: 'Jemanden herausfordern' }).click();
  await page.waitForSelector('#box .gm-seg');
  ok(await page.locator('#box .cs-tcs:not(.rps-bests)').isHidden(), 'Herausfordern: Tic Tac Toe ohne Bedenkzeit');
  await page.locator('#box .chip', { hasText: 'Schach' }).click();
  ok(await page.locator('#box .cs-tcs:not(.rps-bests)').isVisible(), 'Herausfordern: Schach mit Bedenkzeit');
  await page.locator('#box .cs-tcb', { hasText: '10 Min' }).click();
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);

  // Elo-Rangliste
  await page.locator('#games .chip', { hasText: 'Schach' }).click();
  await page.waitForSelector('#games .cs-elotbl');
  const rows = await page.locator('#games .cs-elotbl .gm-tr:not(.gm-th)').allInnerTexts();
  ok(rows.length === 3 && rows[0].includes('carl') && rows[0].includes('1288') && rows[1].includes('alice') && rows[2].includes('bob'), 'Elo-Rangliste nach Elo sortiert');
  ok((await page.locator('#games .gm-own').innerText()).includes('1229') && (await page.locator('#games .gm-own').innerText()).includes('1251'), 'eigene Elo und Bestwert');
  await shot(page, 'ipad-quer-hell-elo');
  await page.locator('#games .chip', { hasText: 'Alle' }).first().click();
  ok(await page.locator('#games .cs-elotbl').count() === 0 && (await page.locator('#games .gm-tbl').innerText()).toLowerCase().includes('pkt'), '„Alle“: Punkte wie bisher');
  await ctx.close();
}

// 3) Ohne migration-15.sql: Karten ohne Uhr, Rangliste mit Punkten, verständliche Meldung bei Zeitlimit
{
  const old = GAMES().map(g => { const r = { ...g }; ['tc_base', 'tc_inc', 'clock_x', 'clock_o', 'turn_started', 'elo_x', 'elo_o', 'elo_dx', 'elo_do'].forEach(k => delete r[k]); return r; });
  const { page, ctx } = await newPage(browser, { mig15: false, games: old });
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  await page.locator(`.gm-card[data-game="${G7}"] .cs-board`).waitFor();
  ok(await page.locator('.cs-clk').count() === 0 && await page.locator('.cs-elo-res').count() === 0, 'alte Datenbank: keine Uhren, keine Elo-Zeile');
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
  await page.locator('#box .cs-tcb', { hasText: '5 Min' }).click();
  await page.locator('#box').getByRole('button', { name: 'Schach starten' }).click(); await page.waitForTimeout(300);
  ok((await page.locator('#toast').innerText()).includes('migration-15.sql'), 'Zeitlimit ohne migration-15.sql: Hinweis');
  await page.keyboard.press('Escape');
  if (await page.locator('#btn-back').isVisible()) await page.click('#btn-back');
  await page.click('#tab-games'); await page.waitForSelector('#games .gm-tr:not(.gm-th)');
  await page.locator('#games .chip', { hasText: 'Schach' }).click();
  ok((await page.locator('#games .gm-lb').innerText()).includes('migration-15.sql fehlt') && (await page.locator('#games .gm-tbl').innerText()).includes('23'), 'Schach-Filter ohne Elo: Punkte + Hinweis');
  await ctx.close();
}

// 4) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [nm, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const games = GAMES(); games[0].turn_started = ago(285);   // alice hat nur noch ~15 s: rote Uhr
    const { page, ctx } = await newPage(browser, { games }, vp, scheme, { touch: true, mobile: nm === 'handy' });
    await page.locator('.ri').filter({ hasText: 'bob' }).click();
    const c7 = page.locator(`.gm-card[data-game="${G7}"]`);
    await c7.locator('.cs-board').waitFor();
    await page.waitForTimeout(600);
    await page.locator(`.gm-card[data-game="${G8}"]`).scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-zeit-abgelaufen`);
    await c7.scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-uhr`);
    await c7.getByRole('button', { name: 'Vollbild' }).click();
    await page.waitForSelector('#box .cs-side .cs-clk');
    await shot(page, `${nm}-${s}-grosses-brett-uhr`);
    await page.keyboard.press('Escape');
    await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
    await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
    await page.locator('#box .cs-tcb', { hasText: '5 Min' }).click();
    await shot(page, `${nm}-${s}-bedenkzeit`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    if (nm === 'handy') { await page.click('#btn-back'); await page.waitForTimeout(300); }
    await page.click('#tab-games'); await page.waitForSelector('#games .gm-tile');
    await page.locator('#games .chip', { hasText: 'Schach' }).click();
    await page.waitForSelector('#games .cs-elotbl');
    await page.locator('#games .gm-lb').scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-elo`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SCHACHUHR-/ELO-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
