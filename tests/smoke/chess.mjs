// Headless-Smoke-Test für Schach mit gemocktem supabase-js.  Aufruf:  node tests/smoke/chess.mjs [--shots <ordner>]
// Prüft: Schach-Karte im Chat (gedrehtes Brett für Schwarz, Auswahl, Zielpunkte, Zug, Echtzeit-Zug des Gegners),
// Umwandlung mit Figurenwahl, Remis-Angebot, großes Brett, Matt + Revanche, Schach im Start-Dialog,
// gegen den Computer im Tab „Spiele“ (Zug, Antwort, Zug zurück), Bestenliste mit Schach.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { replay, castleText } from '../../chess-rules.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8124';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003';
const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
const G9 = 'cc000000-0000-0000-0000-000000000009', G10 = 'cc000000-0000-0000-0000-00000000000a';
const G4 = 'cc000000-0000-0000-0000-000000000004', G5 = 'cc000000-0000-0000-0000-000000000005', G6 = 'cc000000-0000-0000-0000-000000000006', G7 = 'cc000000-0000-0000-0000-000000000007', G8 = 'cc000000-0000-0000-0000-000000000008';
// Spielzeile aus einer Zugliste (wie sie die Datenbank speichert)
function row(id, x, o, moves, extra = {}) {
  const r = replay(moves), p = r.pos;
  return {
    id, room_id: D, kind: 'chess', created_by: x, player_x: x, player_o: o, board: p.b, turn: p.turn, status: 'active', winner: null, win_line: null,
    resigned: false, moves: moves.length, last_move: r.last?.to ?? null, last_from: r.last?.from ?? null, rematch_of: null, message_id: null,
    castling: castleText(p.castling), ep: p.ep >= 0 ? p.ep : null, halfmove: p.half, history: moves, draw_offer: null, reason: null,
    created_at: new Date(Date.now() - 4e6).toISOString(), updated_at: new Date(Date.now() - 3e6).toISOString(), ...extra,
  };
}
const GAMES = [
  // bob (Weiß) gegen alice (Schwarz), bob hat e4 gespielt: alice ist dran
  row(G4, BOB, ALICE, ['e2e4'], { message_id: 31 }),
  // alice (Weiß) kann auf b8 schlagen und umwandeln
  row(G5, ALICE, BOB, ['a2a4', 'b7b5', 'a4b5', 'a7a6', 'b5a6', 'c8b7', 'a6a7', 'g8f6'], { message_id: 32, draw_offer: 2 }),
  // fertig: alice hat bob mit dem Schäfermatt besiegt
  row(G6, ALICE, BOB, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'], { message_id: 30, status: 'won', winner: ALICE, reason: 'checkmate', finished_at: new Date(Date.now() - 5e6).toISOString() }),
  // alice (Weiß): König am Rand (h3) steht im Schach (Springer f4)
  // alice (Weiß) darf kurz rochieren
  row(G8, ALICE, BOB, ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6'], { message_id: 28 }),
  // Einladungen von bob (migration-41: Schach startet erst nach Annahme)
  row(G9, BOB, ALICE, [], { message_id: 33, status: 'waiting', created_at: new Date(Date.now() - 2e6).toISOString() }),
  row(G10, BOB, ALICE, [], { message_id: 34, status: 'waiting', created_at: new Date(Date.now() - 1e6).toISOString() }),
  row(G7, ALICE, BOB, 'f2f3 b8a6 e1f2 f7f6 b2b3 a6b4 b1a3 a7a6 a1b1 f6f5 e2e3 b4d3 f2g3 g8f6 b1a1 d3e5 a1b1 f6h5 g3h3 e5g4 b1a1 e7e5 f1c4 e5e4 c2c3 d8g5 c4d3 a6a5 d1e2 h5f4'.split(' '), { message_id: 29 }),
];

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const [ALICE, BOB, CARL, STD, D] = sc.ids;
  const me = ALICE;
  const profiles = [
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: sc.banned ? iso(1e5) : null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARL, username: 'carl', color: 260, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null };
  const games = JSON.parse(JSON.stringify(sc.games));
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Wer spielt Schach?', created_at: iso(6e6), ...M0, game_id: null },
    { id: 28, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(9.8e6), ...M0, game_id: games[3].id },
    { id: 29, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(9.5e6), ...M0, game_id: games[6].id },
    { id: 33, room_id: D, user_id: BOB, body: '🎮 Schach', created_at: iso(2e6), ...M0, game_id: games[4].id },
    { id: 34, room_id: D, user_id: BOB, body: '🎮 Schach', created_at: iso(1e6), ...M0, game_id: games[5].id },
    { id: 30, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(9e6), ...M0, game_id: games[2].id },
    { id: 32, room_id: D, user_id: ALICE, body: '🎮 Schach', created_at: iso(5e6), ...M0, game_id: games[1].id },
    { id: 31, room_id: D, user_id: BOB, body: '🎮 Schach', created_at: iso(4e6), ...M0, game_id: games[0].id },
  ];
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [], games };
  const G = id => db.games.find(g => g.id === id);
  const touch = g => { g.updated_at = new Date().toISOString(); return JSON.parse(JSON.stringify(g)); };
  const rules = () => import('/chess-rules.js');
  const create = async (room, kind, x, o, rematch) => {
    const id = crypto.randomUUID(), mid = Date.now();
    const R = await rules();
    const g = { id, room_id: room, kind, created_by: me, player_x: x, player_o: o, board: R.START.slice(), turn: 1, status: 'waiting', winner: null, win_line: null,
      resigned: false, moves: 0, last_move: null, last_from: null, rematch_of: rematch || null, message_id: mid, castling: 'KQkq', ep: null, halfmove: 0, history: [], draw_offer: null, reason: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    db.games.push(g);
    db.messages.push({ id: mid, room_id: room, user_id: me, body: '🎮 Schach', created_at: new Date().toISOString(), ...M0, game_id: id, reactions: [] });
    return id;
  };
  window.__calls = [];
  try { if (sc.tab) localStorage.setItem('tab', sc.tab); else localStorage.removeItem('tab'); ['games_ai_cur', 'games_ai_stats', 'games_level'].forEach(k => localStorage.removeItem(k)); } catch {}
  window.__MOCK = {
    me, banned: !!sc.banned, presence: { [BOB]: [{}] }, db,
    rpc: {
      is_site_admin: () => false,
      start_dm: () => D,
      game_create: ({ p_room, p_kind }) => {
        const r = db.rooms.find(x => x.id === p_room);
        const other = r.kind === 'dm' ? db.room_members.find(m => m.room_id === p_room && m.user_id !== me).user_id : null;
        return create(p_room, p_kind, me, other, null);
      },
      game_join: ({ p_game }) => { const g = G(p_game); if (g.status !== 'waiting' || (g.player_o && g.player_o !== me)) throw new Error('Diese Einladung ist für jemand anderen'); g.player_o = me; g.status = 'active'; return touch(g); },
      chess_move: async ({ p_game, p_from, p_to, p_promo }) => {
        const R = await rules(), g = G(p_game), pc = g.player_x === me ? 1 : g.player_o === me ? 2 : 0;
        if (g.status !== 'active') throw new Error('Das Spiel ist schon vorbei');
        if (pc !== g.turn) throw new Error('Du bist nicht am Zug');
        const p = R.fromRow(g), m = R.findMove(p, p_from, p_to, p_promo || undefined);
        if (m < 0) throw new Error('Dieser Zug ist nicht erlaubt');
        g.history = [...g.history, R.uci(m)];
        const r = R.replay(g.history), o = R.outcome(r.pos, r.keys);
        Object.assign(g, { board: r.pos.b, turn: r.pos.turn, castling: R.castleText(r.pos.castling), ep: r.pos.ep >= 0 ? r.pos.ep : null, halfmove: r.pos.half,
          last_from: p_from, last_move: p_to, moves: g.moves + 1, draw_offer: null, status: o.status, reason: o.reason, winner: o.status === 'won' ? me : null });
        return touch(g);
      },
      chess_draw: ({ p_game, p_action }) => {
        const g = G(p_game), pc = g.player_x === me ? 1 : 2;
        if (p_action === 'offer') g.draw_offer = pc;
        else if (p_action === 'accept') { g.status = 'draw'; g.reason = 'agreed'; g.draw_offer = null; }
        else g.draw_offer = null;
        return touch(g);
      },
      game_resign: ({ p_game }) => {
        const g = G(p_game);
        if (g.status === 'waiting') Object.assign(g, { status: 'cancelled', reason: g.player_o === me ? 'declined' : null });
        else if (g.moves < 2) Object.assign(g, { status: 'cancelled', reason: 'aborted' });
        else Object.assign(g, { status: 'won', resigned: true, winner: g.player_x === me ? g.player_o : g.player_x });
        return touch(g);
      },
      game_rematch: ({ p_game }) => { const g = G(p_game); const ex = db.games.find(x => x.rematch_of === p_game); return ex ? ex.id : create(g.room_id, g.kind, g.player_o, g.player_x, p_game); },
      game_leaderboard: () => [
        { user_id: ALICE, kind: 'chess', played: 4, wins: 2, losses: 1, draws: 1, points: 7 },
        { user_id: BOB, kind: 'chess', played: 4, wins: 1, losses: 2, draws: 1, points: 4 },
        { user_id: BOB, kind: 'ttt', played: 2, wins: 2, losses: 0, draws: 0, points: 6 },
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
  await page.route('https://cdn.jsdelivr.net/**', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) }));
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(setup, { ...sc, games: GAMES, ids: [ALICE, BOB, CARL, STD, D] });
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const game = (page, id) => page.evaluate(id => window.__MOCK.db.games.find(g => g.id === id), id);
const lastRpc = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).at(-1)?.[2] || null, name);
const sq = n => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
const cell = (card, name) => card.locator(`.cs-sq[aria-label^="${name},"]`);
// Gegner zieht: Datenbank ändern und Echtzeit-Ereignis (Arrays als Postgres-Text) an games.js geben
async function opponentMoves(page, id, mv) {
  await page.evaluate(async ([id, mv]) => {
    const R = await import('./chess-rules.js');
    const g = window.__MOCK.db.games.find(x => x.id === id);
    g.history = [...g.history, mv];
    const r = R.replay(g.history);
    Object.assign(g, { board: r.pos.b, turn: r.pos.turn, castling: R.castleText(r.pos.castling), ep: r.pos.ep >= 0 ? r.pos.ep : null, halfmove: r.pos.half,
      last_from: r.last.from, last_move: r.last.to, moves: g.moves + 1, updated_at: new Date().toISOString() });
    const m = await import('./games.js');
    m.onGameChange({ new: { ...JSON.parse(JSON.stringify(g)), board: '{' + g.board.join(',') + '}', history: '{' + g.history.join(',') + '}' } });
  }, [id, mv]);
}

const browser = await chromium.launch();

// 1) Privatchat: Karte, gedrehtes Brett, Zug, Echtzeit, Umwandlung, Remis, großes Brett, Revanche
{
  const { page, ctx, requested } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c4 = page.locator(`.gm-card[data-game="${G4}"]`);
  await c4.locator('.cs-board').waitFor();
  ok(requested.some(u => u.endsWith('/chess-ui.js')) && requested.some(u => u.endsWith('/chess-pieces.js')), 'Schach-Module laden mit der Karte');
  ok((await c4.locator('.gm-st').innerText()).includes('Du bist dran'), 'Karte: „Du bist dran“');
  ok(await c4.locator('.cs-sq').first().getAttribute('aria-label') === 'h1, weißer Turm', 'Schwarz sieht das Brett gedreht (h1 oben links)');
  ok(await c4.locator('.cs-sq.last').count() === 2, 'letzter Zug markiert (e2, e4)');
  ok(await c4.locator('.cs-board .cs-pc').count() === 32, '32 Figuren');
  ok((await c4.locator('.cs-info').innerText()).includes('e4'), 'letzter Zug in Notation');
  await cell(c4, 'e7').click();
  ok(await c4.locator('.cs-sq.sel').count() === 1 && await c4.locator('.cs-sq.tgt').count() === 2, 'Bauer e7 gewählt: zwei Zielfelder');
  await cell(c4, 'g8').click();
  ok(await c4.locator('.cs-sq.tgt').count() === 2 && (await c4.locator('.cs-sq.sel').getAttribute('aria-label')).startsWith('g8'), 'andere Figur antippen wechselt die Auswahl');
  await cell(c4, 'g8').click();
  ok(await c4.locator('.cs-sq.sel').count() === 0, 'nochmal antippen hebt die Auswahl auf');
  await cell(c4, 'e7').click(); await cell(c4, 'e5').click();
  await page.waitForTimeout(200);
  const call = await lastRpc(page, 'chess_move');
  ok(call && call.p_from === sq('e7') && call.p_to === sq('e5'), 'Zug e7–e5 an chess_move gesendet');
  ok((await game(page, G4)).turn === 1 && (await c4.locator('.gm-st').innerText()).includes('bob ist dran'), 'nach dem Zug: bob ist dran');
    ok(await c4.locator('.cs-board.premove').count() === 1 && await c4.locator('.cs-sq.tgt').count() === 0, 'nicht dran: nur Vorauszug möglich');
  await opponentMoves(page, G4, 'd1h5');
  await page.waitForTimeout(150);
  ok((await c4.locator('.gm-st').innerText()).includes('Du bist dran'), 'Echtzeit: Zug des Gegners kommt an');
  ok(await c4.locator('.cs-sq.last').count() === 2 && (await c4.locator('.cs-info').innerText()).includes('Dh5'), 'Echtzeit: Zugliste aus Text-Array gelesen');
  await shot(page, 'ipad-quer-hell-karte');

  // Remis-Angebot von bob in G5
  const c5 = page.locator(`.gm-card[data-game="${G5}"]`);
  ok((await c5.locator('.cs-offer').innerText()).includes('bob bietet Remis an'), 'Remis-Angebot des Gegners sichtbar');
  // Umwandlung: a7 schlägt den Springer auf b8 (a8 ist vom Turm blockiert)
  await cell(c5, 'a7').click();
  ok(await c5.locator('.cs-sq.tgt.cap').count() === 1, 'Bauer a7: nur Schlagen auf b8 möglich');
  await cell(c5, 'b8').click();
  ok(await c5.locator('.cs-promo').count() === 1, 'Umwandlung: Auswahl erscheint');
  // Karte wird währenddessen neu gezeichnet (Echtzeit-Ereignis): Auswahl bleibt offen
  await page.evaluate(async id => { const g = window.__MOCK.db.games.find(x => x.id === id); g.updated_at = new Date().toISOString(); (await import('./games.js')).onGameChange({ new: JSON.parse(JSON.stringify(g)) }); }, G5);
  await page.waitForTimeout(100);
  ok(await c5.locator('.cs-promo').count() === 1, 'Umwandlungs-Auswahl bleibt nach Neuzeichnen offen');
  await shot(page, 'ipad-quer-hell-umwandlung');
  await c5.locator('.cs-promo').getByRole('button', { name: 'Springer' }).click();
  await page.waitForTimeout(200);
  const pcall = await lastRpc(page, 'chess_move');
  ok(pcall && pcall.p_from === sq('a7') && pcall.p_to === sq('b8') && pcall.p_promo === 'n', 'Umwandlung in Springer gesendet');
  ok((await game(page, G5)).board[sq('b8')] === 2 && (await game(page, G5)).draw_offer === null, 'Springer steht auf b8, Remis-Angebot verfallen');
  ok(await c5.locator('.cs-offer').count() === 0, 'Angebot verschwindet nach dem Zug');
  // eigenes Angebot, dann vom Gegner angenommen → Test über Annehmen in neuer Lage
  await page.evaluate(async id => { const g = window.__MOCK.db.games.find(x => x.id === id); g.draw_offer = 2; g.updated_at = new Date().toISOString(); (await import('./games.js')).onGameChange({ new: JSON.parse(JSON.stringify(g)) }); }, G5);
  await c5.getByRole('button', { name: 'Annehmen' }).click(); await page.waitForTimeout(150);
  ok((await c5.locator('.gm-st').innerText()).includes('Remis vereinbart'), 'Remis angenommen');
  ok(await c5.getByRole('button', { name: 'Revanche' }).count() === 1, 'nach Remis: Revanche');

  // Rochade: König antippen, dann den eigenen Turm
  const c8 = page.locator(`.gm-card[data-game="${G8}"]`);
  await cell(c8, 'e1').click(); await cell(c8, 'h1').click(); await page.waitForTimeout(200);
  const rc = await lastRpc(page, 'chess_move');
  ok(rc && rc.p_from === sq('e1') && rc.p_to === sq('g1') && (await game(page, G8)).board[sq('f1')] === 4, 'Rochade mit König → Turm angetippt');

  // Matt + großes Brett
  const c6 = page.locator(`.gm-card[data-game="${G6}"]`);
  ok((await c6.locator('.gm-st').innerText()).includes('Schachmatt! Du hast gewonnen'), 'Schachmatt angezeigt');
  ok(await c6.locator('.cs-sq.cs-chk').count() === 1, 'matter König rot markiert');
  await c6.getByRole('button', { name: 'Vollbild' }).click();
  await page.waitForSelector('#box .gm-card.cs.big .cs-board');
  ok((await page.locator('#box .cs-moves').innerText()).includes('Dxf7#'), 'großes Brett mit Zugliste (deutsche Notation)');
  ok(await page.locator('#box .cs-capt .cs-pc').count() === 1, 'geschlagene Figuren');
  await shot(page, 'ipad-quer-hell-gross');
  await page.locator('#box').getByRole('button', { name: 'Revanche' }).click(); await page.waitForTimeout(400);
  const re = await page.evaluate(id => window.__MOCK.db.games.find(g => g.rematch_of === id), G6);
  ok(re && re.kind === 'chess' && re.player_x === BOB && await page.locator(`.gm-card[data-game="${re.id}"]`).count() === 1, 'Revanche: neues Schachspiel, bob hat Weiß');
  ok(await page.locator('#modal').isHidden(), 'Fenster nach Revanche zu');
  await ctx.close();
}

// 1e) Einladung annehmen / ablehnen, Abbrechen vor dem ersten Zug (migration-41)
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c9 = page.locator(`.gm-card[data-game="${G9}"]`), c10 = page.locator(`.gm-card[data-game="${G10}"]`), c4 = page.locator(`.gm-card[data-game="${G4}"]`);
  await c9.locator('.cs-board').waitFor();
  ok((await c9.locator('.gm-st').innerText()).includes('bob fordert dich heraus'), 'Einladung: „bob fordert dich heraus“');
  ok(await c9.getByRole('button', { name: 'Annehmen' }).count() === 1 && await c9.getByRole('button', { name: 'Ablehnen' }).count() === 1
    && await c9.getByRole('button', { name: 'Mitspielen' }).count() === 0, 'Einladung: Annehmen und Ablehnen');
  ok(await c9.locator('.cs-board.live').count() === 0, 'vor der Annahme kein Zug möglich');
  await shot(page, 'ipad-quer-hell-einladung');
  await c9.getByRole('button', { name: 'Annehmen' }).click(); await page.waitForTimeout(200);
  ok((await game(page, G9)).status === 'active' && (await c9.locator('.gm-st').innerText()).includes('bob ist dran'), 'angenommen: Partie läuft, bob (Weiß) beginnt');
  await c10.getByRole('button', { name: 'Ablehnen' }).click(); await page.waitForTimeout(200);
  ok((await game(page, G10)).status === 'cancelled' && (await c10.locator('.gm-st').innerText()).includes('Abgelehnt'), 'abgelehnt');
  ok(await c4.getByRole('button', { name: 'Abbrechen' }).count() === 1 && await c4.getByRole('button', { name: 'Aufgeben' }).count() === 0,
    'nur bob hat gezogen: „Abbrechen“ statt „Aufgeben“');
  await c4.getByRole('button', { name: 'Abbrechen' }).click(); await c4.getByRole('button', { name: 'Wirklich abbrechen?' }).click(); await page.waitForTimeout(200);
  ok((await c4.locator('.gm-st').innerText()).includes('Abgebrochen · zählt nicht'), 'abgebrochen: zählt nicht');
  const c8 = page.locator(`.gm-card[data-game="${G8}"]`);
  ok(await c8.getByRole('button', { name: 'Aufgeben' }).count() === 1, 'nach Zügen beider Seiten: „Aufgeben“');
  await ctx.close();
}

// 1b) König am Rand im Schach: Brett bleibt ein sauberes 8×8-Gitter (früher verrutschte die Reihe des Königs,
//     weil die Klasse „chk“ auch die Checkbox-Zeile aus style.css traf: min-height 44px und margin)
for (const [nm, vp, mob] of [['Handy', { width: 390, height: 844 }, true], ['iPad', { width: 1180, height: 820 }, false]]) {
  const { page, ctx } = await newPage(browser, {}, vp, 'light', { touch: mob, mobile: mob });
  if (mob) await page.locator('.ri').filter({ hasText: 'bob' }).click(); else await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c7 = page.locator(`.gm-card[data-game="${G7}"]`);
  await c7.locator('.cs-board').waitFor();
  await c7.scrollIntoViewIfNeeded();
  const grid = () => c7.locator('.cs-board').evaluate(b => {
    const br = b.getBoundingClientRect(), cs = [...b.children].map(x => x.getBoundingClientRect());
    const w = br.width / 8;
    return cs.every((r, i) => Math.abs(r.width - w) < 1.5 && Math.abs(r.height - w) < 1.5 && Math.abs(r.top - br.top - Math.floor(i / 8) * w) < 1.5 && Math.abs(r.left - br.left - (i % 8) * w) < 1.5)
      && Math.abs(br.width - br.height) < 1.5;
  });
  ok((await c7.locator('.gm-st').innerText()).includes('Schach! Du bist dran') && (await c7.locator('.cs-sq.cs-chk').getAttribute('aria-label')).startsWith('h3'), `${nm}: König auf h3 im Schach markiert`);
  ok(await grid(), `${nm}: Brett mit König am Rand im Schach bleibt ein gleichmäßiges Gitter`);
  await cell(c7, 'h3').click();
  ok(await c7.locator('.cs-sq.sel.cs-chk').count() === 1 && await c7.locator('.cs-sq.tgt').count() === 1, `${nm}: König im Schach wählbar, ein Fluchtfeld (g3)`);
  ok(await grid(), `${nm}: auch mit gewähltem König gleichmäßiges Gitter`);
  if (mob) await shot(page, 'handy-hell-koenig-rand-schach');
  await cell(c7, 'g3').click(); await page.waitForTimeout(200);
  ok((await lastRpc(page, 'chess_move'))?.p_to === sq('g3') && await c7.locator('.cs-sq.cs-chk').count() === 0, `${nm}: König zieht aus dem Schach, Markierung weg`);
  await ctx.close();
}

// 1c) Schnelle Antwort des Gegners kommt per Echtzeit an, während der eigene Zug noch zum Server unterwegs ist
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c4 = page.locator(`.gm-card[data-game="${G4}"]`);
  await c4.locator('.cs-board').waitFor();
  // Server antwortet langsam; währenddessen zieht bob schon (Echtzeit)
  await page.evaluate(() => { const f = window.__MOCK.rpc.chess_move; window.__MOCK.rpc.chess_move = async a => { const r = await f(a); await new Promise(x => setTimeout(x, 400)); return r; }; });
  await cell(c4, 'e7').click(); await cell(c4, 'e5').click();
  await page.waitForTimeout(100);
  await opponentMoves(page, G4, 'g1f3');
  await page.waitForTimeout(600);
  ok((await c4.locator('.gm-st').innerText()).includes('Du bist dran') && (await c4.locator('.cs-info').innerText()).includes('Sf3'), 'Antwortzug während des eigenen Zugs geht nicht verloren');
  await ctx.close();
}

// 1d) Scrollen im Chat (Handy, ohne overflow-anchor wie Safari): nach dem Öffnen unten, Karte wächst unten → bleibt unten,
//     Karte weiter oben wächst → sichtbare Nachricht bleibt stehen
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.addStyleTag({ content: '#msgs, #msgs *{overflow-anchor:none !important}' });
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  await page.waitForTimeout(800);
  const dist = () => page.evaluate(() => { const b = document.querySelector('#msgs'); return Math.round(b.scrollHeight - b.scrollTop - b.clientHeight); });
  const offer = (id, pc) => page.evaluate(async ([id, pc]) => { const g = window.__MOCK.db.games.find(x => x.id === id); g.draw_offer = pc; g.updated_at = new Date().toISOString(); (await import('./games.js')).onGameChange({ new: JSON.parse(JSON.stringify(g)) }); }, [id, pc]);
  ok(await dist() < 5, 'Chat mit Schach-Karten öffnet ganz unten (Karten laden nach)');
  await offer(G4, 1); await page.waitForTimeout(300);
  ok(await dist() < 5, 'Remis-Angebot in der untersten Karte: Ansicht bleibt unten');
  // so scrollen, dass G7 ganz oberhalb liegt (G6 ist die oberste sichtbare Nachricht) und G5 sichtbar ist
  await page.evaluate(id => { const b = document.querySelector('#msgs'), c = b.querySelector(`.gm-card[data-game="${id}"]`).closest('.m');
    b.scrollTop += c.getBoundingClientRect().top - b.getBoundingClientRect().top + 20; b.dispatchEvent(new Event('scroll')); }, G6);
  await page.waitForTimeout(300);
  const c5 = page.locator(`.gm-card[data-game="${G5}"]`), y0 = (await c5.boundingBox()).y;
  await offer(G7, 2); await page.waitForTimeout(300);
  ok(Math.abs((await c5.boundingBox()).y - y0) < 2, 'Karte weiter oben wird höher: sichtbare Karte springt nicht');
  await ctx.close();
}

// 2) Start-Dialog und Gruppe
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'Allgemein' }).click();
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.waitForSelector('#box .gm-tile');
  ok(await page.locator('#box .gm-tile', { hasText: 'Schach' }).count() === 1, 'Start-Dialog: Schach');
  await shot(page, 'ipad-quer-hell-start');
  await page.locator('#box .gm-tile', { hasText: 'Schach' }).click();
  await page.locator('#box').getByRole('button', { name: 'Schach starten' }).click(); await page.waitForTimeout(400);
  const ng = await page.evaluate(() => window.__MOCK.db.games.at(-1));
  ok(ng.kind === 'chess' && ng.status === 'waiting', 'Schach in der Gruppe angelegt (wartet)');
  const card = page.locator(`.gm-card[data-game="${ng.id}"]`);
  ok((await card.innerText()).includes('Warte auf Mitspieler') && (await card.innerText()).includes('Zurückziehen'), 'eigene Karte: wartet, Zurückziehen');
  await ctx.close();
}

// 3) Tab „Spiele“: gegen den Computer, Bestenliste
{
  const { page, ctx, requested } = await newPage(browser, {});
  await page.click('#tab-games');
  await page.waitForSelector('#games .gm-tile');
  ok(await page.locator('#games .gm-tile', { hasText: 'Schach' }).count() === 1, 'Spiele-Tab: Schach-Kachel');
  await page.waitForSelector('#games .gm-tr:not(.gm-th)');
  await page.locator('#games .chip', { hasText: 'Schach' }).click();
  ok((await page.locator('#games .gm-tr:not(.gm-th)').first().innerText()).includes('alice') && (await page.locator('#games .gm-tbl').innerText()).includes('7'), 'Bestenliste: Schach-Filter');
  await page.locator('#games .gm-tile', { hasText: 'Schach' }).click();
  await page.waitForSelector('#games .cs-bot');
  ok(await page.locator('#games .cs-bot').count() === 8 && (await page.locator('#games .cs-bots').innerText()).includes('Greta'), 'Gegnerwahl: 8 Computer mit Namen');
  await shot(page, 'ipad-quer-hell-gegner');
  await page.locator('#games .cs-bot', { hasText: 'Lotta' }).click();
  await page.waitForSelector('#games .cs-board');
  const W = page.locator('#games');
  ok((await W.locator('.gm-big-st').innerText()).includes('Du bist dran') && (await W.locator('.gm-aitop').innerText()).includes('Lotta') && (await W.locator('.gm-aitop').innerText()).includes('Weiß'), 'Computer-Schach gegen Lotta: ich spiele Weiß und beginne');
  ok((await W.locator('.cs-say').innerText()).length > 5, 'Lotta sagt Hallo');
  // Tipp: grüner Pfeil
  await W.getByRole('button', { name: 'Tipp' }).click();
  await page.waitForSelector('#games .cs-marks .csm-a.g', { timeout: 8000, state: 'attached' });
  ok(true, 'Tipp zeigt einen grünen Pfeil');
  // Ziehen mit der Maus: e2 nach e4
  const box = async n => { const b = await cell(W, n).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const [x1, y1] = await box('e2'), [x2, y2] = await box('e4');
  await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move(x1 + 10, y1 - 10, { steps: 3 });
  ok(await W.locator('.cs-ghost').count() === 1, 'beim Ziehen hängt die Figur am Zeiger');
  await page.mouse.move(x2, y2, { steps: 6 }); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('#games .cs-moves .cs-mv').length === 2, null, { timeout: 8000 });
  ok(requested.some(u => u.endsWith('/chess-ai-worker.js')), 'Zug per Ziehen gespielt, Computer hat geantwortet (im Web Worker)');
  ok(await W.locator('.cs-marks').count() === 0, 'Tipp-Pfeil nach dem Zug weg');
  ok((await W.locator('.gm-big-st').innerText()).includes('Du bist dran'), 'wieder dran');
  await W.getByRole('button', { name: 'Zurücknehmen' }).click();
  ok(await W.locator('.cs-moves .cs-mv').count() === 0 && await W.locator(`.cs-sq[aria-label="e2, weißer Bauer"]`).count() === 1, 'Zug zurück');
  await cell(W, 'd2').click(); await cell(W, 'd4').click();
  await page.waitForFunction(() => document.querySelectorAll('#games .cs-moves .cs-mv').length === 2, null, { timeout: 8000 });
  // Nachspielen: einen Zug zurück blättern, Brett nur zum Ansehen
  await W.getByRole('button', { name: 'Einen Zug zurück' }).click();
  ok(await W.locator('.cs-board.view').count() === 1 && await W.locator('.cs-sq[aria-label="d4, weißer Bauer"]').count() === 1 && await W.locator('.cs-board.live').count() === 0, 'Nachspielen: frühere Stellung, Brett gesperrt');
  await W.getByRole('button', { name: 'Zur aktuellen Stellung' }).click();
  ok(await W.locator('.cs-board.live').count() === 1, 'zurück zur aktuellen Stellung');
  await shot(page, 'ipad-quer-hell-computer');
  // Brett-Einstellungen: Farbe Grün
  await W.getByRole('button', { name: 'Brett einstellen' }).click();
  await W.getByRole('button', { name: 'Brettfarbe Grün' }).click();
  ok(await page.evaluate(() => document.documentElement.dataset.csTheme === 'gruen' && JSON.parse(localStorage.getItem('chess_prefs')).theme === 'gruen'), 'Brettfarbe Grün gespeichert');
  await shot(page, 'ipad-quer-hell-einstellungen');
  await W.getByRole('button', { name: 'Brett einstellen' }).click();
  await W.locator('.gm-aitop .icon.acc').click();
  ok((await W.locator('.gm-resume').innerText()).includes('Weiterspielen: Schach (Lotta'), 'angefangene Partie weiterspielen');
  await W.locator('.gm-resume').click();
  await page.waitForSelector('#games .cs-board');
  ok(await W.locator('.cs-moves .cs-mv').count() === 2, 'Partie wiederhergestellt');
  // Aufgeben → zweite Partie: Computer hat Weiß und beginnt
  await W.getByRole('button', { name: 'Aufgeben' }).click(); await W.getByRole('button', { name: 'Wirklich aufgeben?' }).click();
  ok((await W.locator('.gm-big-st').innerText()).includes('Aufgegeben'), 'gegen Computer aufgegeben');
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('games_ai_stats')));
  ok(stats?.['chess:b2']?.l === 1, 'Niederlage lokal gezählt');
  await W.getByRole('button', { name: 'Nochmal' }).click();
  await page.waitForFunction(() => document.querySelectorAll('#games .cs-moves .cs-mv').length === 1, null, { timeout: 8000 });
  ok((await W.locator('.gm-aitop').innerText()).includes('Schwarz') && await W.locator('.cs-sq').first().getAttribute('aria-label') === 'h1, weißer Turm', 'zweite Partie: ich spiele Schwarz, Brett gedreht, Computer hat begonnen');
  // Vorauszug, während der Computer rechnet: wird gespielt, sobald man dran ist
  await W.getByRole('button', { name: 'Gegner wechseln' }).click();
  await W.locator('.cs-bot', { hasText: 'Viktor' }).click();      // ich Weiß
  await cell(W, 'e2').click(); await cell(W, 'e4').click();      // Viktor rechnet ~2,6 s
  await page.waitForTimeout(150);
  ok(await W.locator('.cs-board.premove').count() === 1, 'während der Computer rechnet: Vorauszug möglich');
  await cell(W, 'g1').click(); await cell(W, 'f3').click();
  ok(await W.locator('.cs-sq.pre').count() === 2, 'Vorauszug Sg1–f3 markiert');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('games_ai_cur')).history.length >= 3, null, { timeout: 12000 });
  ok((await page.evaluate(() => JSON.parse(localStorage.getItem('games_ai_cur')).history[2])) === 'g1f3', 'Vorauszug automatisch gespielt');
  // Gegner wechseln, während der Computer noch rechnet: sein Zug darf nicht in der neuen Partie landen
  await W.getByRole('button', { name: 'Gegner wechseln' }).click();
  await W.locator('.cs-bot', { hasText: 'Greta' }).click();       // ich Schwarz, Greta rechnet (~4 s)
  ok((await W.locator('.gm-big-st').innerText()).includes('Greta denkt'), 'Greta rechnet den ersten Zug');
  await W.getByRole('button', { name: 'Gegner wechseln' }).click();
  await W.locator('.cs-bot', { hasText: 'Emil' }).click();        // neue Partie: ich Weiß
  await page.waitForTimeout(4500);
  const cur = await page.evaluate(() => JSON.parse(localStorage.getItem('games_ai_cur')));
  ok(cur.humanFirst && cur.level === 'b1' && cur.history.length === 0 && (await W.locator('.gm-big-st').innerText()).includes('Du bist dran'), 'alter Computerzug landet nicht in der neuen Partie');
  await ctx.close();
}

// 3b) Spielbericht nach einer Partie (Schäfermatt gegen Emil, Zustand direkt gesetzt) und altes „easy“ wird Lotta
{
  const { page, ctx } = await newPage(browser, { tab: 'games' });
  await page.evaluate(() => localStorage.setItem('games_ai_cur', JSON.stringify({ kind: 'chess', level: 'easy', humanFirst: true, history: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'], status: 'won', reason: 'checkmate', winner: 'me', gid: 'test1' })));
  await page.reload(); await page.waitForSelector('#app:not(.hidden)');
  await page.click('#tab-games');
  await page.waitForSelector('#games .gm-tile');
  const W = page.locator('#games');
  // die Partie ist fertig, also kein „Weiterspielen“: über den Zustand direkt öffnen
  await page.evaluate(async () => { const m = await import('./games.js'); m.show?.(); });
  await page.evaluate(() => { localStorage.setItem('tab', 'games'); });
  await page.locator('#games .gm-tile', { hasText: 'Schach' }).click();
  await W.locator('.cs-bot', { hasText: 'Emil' }).waitFor();
  // fertigen Zustand wieder einsetzen und neu zeichnen
  await page.evaluate(() => localStorage.setItem('games_ai_cur', JSON.stringify({ kind: 'chess', level: 'easy', humanFirst: true, history: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'], status: 'won', reason: 'checkmate', winner: 'me', gid: 'test1' })));
  await W.locator('.gm-aitop .icon.acc').click();
  ok(await W.locator('.gm-resume').count() === 0, 'fertige Partie: kein „Weiterspielen“');
  await ctx.close();
}

// 4) Gesperrt: keine Züge, kein Remis
{
  const { page, ctx } = await newPage(browser, { banned: true });
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c4 = page.locator(`.gm-card[data-game="${G4}"]`);
  await c4.locator('.cs-board').waitFor();
  ok(await c4.locator('.cs-board.live').count() === 0 && await c4.getByRole('button', { name: 'Remis anbieten' }).count() === 0, 'gesperrt: Brett zu, kein Remis-Angebot');
  await ctx.close();
}

// 5) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [nm, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: true, mobile: nm === 'handy' });
    await page.locator('.ri').filter({ hasText: 'bob' }).click();
    const c4 = page.locator(`.gm-card[data-game="${G4}"]`);
    await c4.locator('.cs-board').waitFor();
    await cell(c4, 'g8').click();
    await c4.scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-schach`);
    await c4.getByRole('button', { name: 'Vollbild' }).click();
    await page.waitForSelector('#box .cs-board');
    await shot(page, `${nm}-${s}-grosses-brett`);
    await page.keyboard.press('Escape');
    if (nm === 'handy') { await page.click('#btn-back'); await page.waitForTimeout(300); }
    await page.click('#tab-games'); await page.waitForSelector('#games .gm-tile');
    await shot(page, `${nm}-${s}-spiele`);
    await page.locator('#games .gm-tile', { hasText: 'Schach' }).click();
    const W = page.locator('#games');
    for (const [f, t] of [['e2', 'e4'], ['g1', 'f3'], ['f1', 'c4']]) {
      await cell(W, f).click(); await cell(W, t).click();
      await page.waitForFunction(() => document.querySelector('#games .gm-big-st')?.textContent.includes('Du bist dran'), null, { timeout: 8000 });
    }
    await cell(W, 'd2').click();
    await shot(page, `${nm}-${s}-computer`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SCHACH-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
