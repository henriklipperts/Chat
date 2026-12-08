// Headless-Smoke-Test für die Spiele mit gemocktem supabase-js.  Aufruf:  node tests/smoke/games.mjs [--shots <ordner>]
// Prüft: games.js wird erst bei Bedarf geladen, Spiel im Chat starten, Spiel-Karte mit Zügen, gesperrtes Brett, wenn man nicht dran ist,
// Mitspielen in Gruppen, Sieg/Revanche, Echtzeit-Zug des Gegners, Tab „Spiele“ (Computer, laufende Spiele, Bestenliste), Herausfordern.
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

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003';
  const STD = '00000000-0000-0000-0000-000000000001', D = 'd0000000-0000-0000-0000-00000000000d';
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
  const SPEC = { ttt: [3, 3, 3, false, 'Tic Tac Toe'], c4: [6, 7, 4, true, 'Vier gewinnt'] };
  const G1 = 'aa000000-0000-0000-0000-000000000001', G2 = 'aa000000-0000-0000-0000-000000000002', G3 = 'aa000000-0000-0000-0000-000000000003';
  const games = [
    // Gruppe: carl wartet auf Mitspieler (Vier gewinnt)
    { id: G1, room_id: STD, kind: 'c4', created_by: CARL, player_x: CARL, player_o: null, board: Array(42).fill(0), turn: 1, status: 'waiting', winner: null, win_line: null, resigned: false, moves: 0, last_move: null, rematch_of: null, message_id: 11, created_at: iso(5e6), updated_at: iso(5e6) },
    // Privatchat: bob gegen alice, bob ist dran
    { id: G2, room_id: D, kind: 'c4', created_by: BOB, player_x: BOB, player_o: ALICE, board: [...Array(35).fill(0), 0, 0, 2, 1, 1, 0, 0], turn: 1, status: 'active', winner: null, win_line: null, resigned: false, moves: 3, last_move: 39, rematch_of: null, message_id: 21, created_at: iso(4e6), updated_at: iso(3e6) },
    // fertig: alice hat gegen bob gewonnen
    { id: G3, room_id: D, kind: 'ttt', created_by: ALICE, player_x: ALICE, player_o: BOB, board: [1, 1, 1, 2, 2, 0, 0, 0, 0], turn: 1, status: 'won', winner: ALICE, win_line: [0, 1, 2], resigned: false, moves: 5, last_move: 2, rematch_of: null, message_id: 20, created_at: iso(9e6), updated_at: iso(8e6), finished_at: iso(8e6) },
  ];
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null };
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Wer hat Lust auf eine Runde?', created_at: iso(6e6), ...M0, game_id: null },
    { id: 11, room_id: STD, user_id: CARL, body: '🎮 Vier gewinnt', created_at: iso(5e6), ...M0, game_id: G1 },
    { id: 20, room_id: D, user_id: ALICE, body: '🎮 Tic Tac Toe', created_at: iso(9e6), ...M0, game_id: G3 },
    { id: 21, room_id: D, user_id: BOB, body: '🎮 Vier gewinnt', created_at: iso(4e6), ...M0, game_id: G2 },
  ];
  // vereinfachte Spiellogik wie in migration-13.sql
  const lineOf = (b, [R, Cc, N], pc) => {
    for (let r = 0; r < R; r++) for (let c = 0; c < Cc; c++) for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const l = []; for (let k = 0; k < N; k++) { const rr = r + dr * k, cc = c + dc * k; if (rr < 0 || rr >= R || cc < 0 || cc >= Cc || b[rr * Cc + cc] !== pc) break; l.push(rr * Cc + cc); }
      if (l.length === N) return l;
    }
    return null;
  };
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [], games };
  const G = id => db.games.find(g => g.id === id);
  const touch = g => { g.updated_at = new Date().toISOString(); return JSON.parse(JSON.stringify(g)); };
  const create = (room, kind, x, o, rematch) => {
    const s = SPEC[kind], id = crypto.randomUUID(), mid = Date.now();
    const g = { id, room_id: room, kind, created_by: me, player_x: x, player_o: o, board: Array(s[0] * s[1]).fill(0), turn: 1, status: o ? 'active' : 'waiting', winner: null, win_line: null, resigned: false, moves: 0, last_move: null, rematch_of: rematch || null, message_id: mid, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    db.games.push(g);
    db.messages.push({ id: mid, room_id: room, user_id: me, body: '🎮 ' + s[4], created_at: new Date().toISOString(), ...M0, game_id: id, reactions: [] });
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
        if (sc.banned) throw new Error('Dein Konto ist gesperrt');
        const r = db.rooms.find(x => x.id === p_room);
        const other = r.kind === 'dm' ? db.room_members.find(m => m.room_id === p_room && m.user_id !== me).user_id : null;
        return create(p_room, p_kind, me, other, null);
      },
      game_join: ({ p_game }) => { const g = G(p_game); if (g.status !== 'waiting') throw new Error('Hier spielt schon jemand mit'); g.player_o = me; g.status = 'active'; return touch(g); },
      game_move: ({ p_game, p_cell }) => {
        const g = G(p_game), s = SPEC[g.kind], pc = g.player_x === me ? 1 : g.player_o === me ? 2 : 0;
        if (g.status !== 'active') throw new Error('Das Spiel ist schon vorbei');
        if (pc !== g.turn) throw new Error('Du bist nicht am Zug');
        let idx = -1;
        if (s[3]) { for (let r = s[0] - 1; r >= 0; r--) if (!g.board[r * s[1] + p_cell]) { idx = r * s[1] + p_cell; break; } } else if (!g.board[p_cell]) idx = p_cell;
        if (idx < 0) throw new Error('Das Feld ist schon belegt');
        g.board[idx] = pc; g.moves++; g.last_move = idx;
        const l = lineOf(g.board, s, pc);
        if (l) { g.status = 'won'; g.winner = me; g.win_line = l; } else if (!g.board.includes(0)) g.status = 'draw'; else g.turn = 3 - pc;
        return touch(g);
      },
      game_resign: ({ p_game }) => { const g = G(p_game); if (g.status === 'waiting') g.status = 'cancelled'; else { g.status = 'won'; g.resigned = true; g.winner = g.player_x === me ? g.player_o : g.player_x; } return touch(g); },
      game_rematch: ({ p_game }) => { const g = G(p_game); const ex = db.games.find(x => x.rematch_of === p_game); return ex ? ex.id : create(g.room_id, g.kind, g.player_o, g.player_x, p_game); },
      game_leaderboard: ({ p_room }) => [
        { user_id: ALICE, kind: 'ttt', played: 5, wins: 3, losses: 1, draws: 1, points: 10 },
        { user_id: BOB, kind: 'ttt', played: 5, wins: 1, losses: 3, draws: 1, points: 4 },
        { user_id: BOB, kind: 'c4', played: 3, wins: 3, losses: 0, draws: 0, points: 9 },
        ...(p_room ? [] : [{ user_id: CARL, kind: 'c4', played: 3, wins: 0, losses: 3, draws: 0, points: 0 }]),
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
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx, requested };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(450); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const game = (page, id) => page.evaluate(id => window.__MOCK.db.games.find(g => g.id === id), id);
const rpcCalls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).length, name);
const G1 = 'aa000000-0000-0000-0000-000000000001', G2 = 'aa000000-0000-0000-0000-000000000002', G3 = 'aa000000-0000-0000-0000-000000000003';
// Gegner zieht (Datenbank ändern und Echtzeit-Ereignis an games.js geben)
async function opponentMoves(page, id, cell) {
  await page.evaluate(async ([id, cell]) => {
    const g = window.__MOCK.db.games.find(x => x.id === id);
    g.board[cell] = g.turn; g.last_move = cell; g.moves++; g.turn = 3 - g.turn; g.updated_at = new Date().toISOString();
    const m = await import('./games.js');
    // Realtime liefert Arrays manchmal als Text
    m.onGameChange({ new: { ...JSON.parse(JSON.stringify(g)), board: '{' + g.board.join(',') + '}' } });
  }, [id, cell]);
}

const browser = await chromium.launch();

// 1) Privatchat: Karten, nicht dran, Gegner zieht, eigener Zug, Revanche
{
  const { page, ctx, requested } = await newPage(browser, {});
  ok(await page.locator('#tab-games').isVisible(), 'Tab „Spiele“ in der Tab-Leiste');
  ok(!requested.some(u => u.endsWith('/games.js')), 'games.js wird nicht vorab geladen');
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  await page.waitForSelector(`.gm-card[data-game="${G2}"] .gm-board`);
  ok(requested.some(u => u.endsWith('/games.js')) && requested.some(u => u.endsWith('/game-rules.js')), 'games.js lädt, sobald eine Spiel-Karte erscheint');
  const c2 = page.locator(`.gm-card[data-game="${G2}"]`);
  ok((await c2.locator('.gm-st').innerText()).includes('bob ist dran'), 'Karte: „bob ist dran“');
  ok(await c2.locator('.gm-c:not([disabled])').count() === 0, 'nicht dran: Brett gesperrt');
  ok(await c2.locator('.gm-disc').count() >= 3, 'Steine werden gezeigt');
  const c3 = page.locator(`.gm-card[data-game="${G3}"]`);
  ok((await c3.locator('.gm-st').innerText()).includes('Du hast gewonnen'), 'fertiges Spiel: Sieg angezeigt');
  ok(await c3.locator('.gm-c.win').count() === 3, 'Gewinnreihe markiert');
  ok(await page.locator(`.m:has(.gm-card[data-game="${G3}"]) .acts [title="Bearbeiten"]`).count() === 0, 'Spiel-Karte nicht bearbeitbar');
  await opponentMoves(page, G2, 38);
  await page.waitForTimeout(100);
  ok((await c2.locator('.gm-st').innerText()).includes('Du bist dran'), 'Echtzeit: nach dem Zug des Gegners bin ich dran');
  ok(await c2.locator('.gm-disc.drop').count() === 1, 'neuer Stein fällt (Animation)');
  await shot(page, 'ipad-quer-hell-privatchat');
  // Zug: Spalte 3 (unterste freie Reihe: 31, weil 38 belegt)
  await c2.locator('.gm-c[data-i="3"]').click();
  await page.waitForTimeout(150);
  const g2 = await game(page, G2);
  ok(g2.board[31] === 2 && g2.turn === 1, 'Tipp auf Spalte: Stein fällt nach unten, Server bestätigt');
  ok(await rpcCalls(page, 'game_move') === 1, 'genau ein Zug gesendet');
  ok(await c2.locator('.gm-c:not([disabled])').count() === 0, 'nach dem Zug wieder gesperrt');
  // Revanche
  await c3.getByRole('button', { name: 'Revanche' }).click();
  await page.waitForTimeout(300);
  const re = await page.evaluate(id => window.__MOCK.db.games.find(g => g.rematch_of === id), G3);
  ok(re && re.player_x === '20000000-0000-0000-0000-000000000002' && re.status === 'active', 'Revanche: neues Spiel, bob beginnt');
  ok(await page.locator(`.gm-card[data-game="${re?.id}"]`).count() === 1, 'Revanche-Karte erscheint im Chat');
  ok(await c3.getByRole('button', { name: 'Zur Revanche' }).count() === 1, 'altes Spiel zeigt „Zur Revanche“');
  // Aufgeben braucht zwei Tipps
  await c2.getByRole('button', { name: 'Aufgeben' }).click();
  ok(await c2.getByRole('button', { name: 'Wirklich aufgeben?' }).count() === 1 && await rpcCalls(page, 'game_resign') === 0, 'Aufgeben fragt erst nach');
  await c2.getByRole('button', { name: 'Wirklich aufgeben?' }).click(); await page.waitForTimeout(150);
  ok((await c2.locator('.gm-st').innerText()).includes('Du hast aufgegeben'), 'Aufgeben: Spiel beendet');
  await ctx.close();
}

// 2) Gruppe: Mitspielen und neues Spiel starten
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'Allgemein' }).click();
  const c1 = page.locator(`.gm-card[data-game="${G1}"]`);
  await c1.locator('.gm-board').waitFor();
  ok((await c1.locator('.gm-st').innerText()).includes('carl sucht einen Gegner'), 'Gruppe: wartet auf Mitspieler');
  await c1.getByRole('button', { name: 'Mitspielen' }).click(); await page.waitForTimeout(150);
  ok((await game(page, G1)).player_o === '10000000-0000-0000-0000-000000000001', 'Mitspielen: ich bin Gegner');
  ok((await c1.locator('.gm-st').innerText()).includes('carl ist dran'), 'nach dem Beitreten: carl beginnt');
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.waitForSelector('#box .gm-tile');
  ok((await page.locator('#box').innerText()).includes('Mitspielen'), 'Start-Dialog erklärt das Mitspielen in Gruppen');
  await shot(page, 'ipad-quer-hell-start');
  await page.locator('#box .gm-tile', { hasText: 'Tic Tac Toe' }).click(); await page.waitForTimeout(300);
  const ng = await page.evaluate(() => window.__MOCK.db.games.at(-1));
  ok(ng.kind === 'ttt' && ng.status === 'waiting' && ng.room_id === '00000000-0000-0000-0000-000000000001', 'neues Spiel in der Gruppe angelegt');
  ok(await page.locator(`.gm-card[data-game="${ng.id}"]`).count() === 1 && await page.locator('#modal').isHidden(), 'Karte erscheint, Dialog zu');
  ok((await page.locator(`.gm-card[data-game="${ng.id}"]`).innerText()).includes('Zurückziehen'), 'eigenes wartendes Spiel: Zurückziehen');
  await ctx.close();
}

// 3) Tab „Spiele“: Computer, laufende Spiele, Bestenliste, Herausfordern
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#tab-games');
  await page.waitForSelector('#games .gm-tile');
  ok(await page.locator('#side').isHidden() && await page.locator('#games').isVisible(), 'Tab „Spiele“ offen');
  await page.waitForSelector('#games .gm-row');
  ok(await page.locator('#games .gm-row').count() === 1 && /Vier gewinnt\s+gegen bob/.test(await page.locator('#games .gm-row').innerText()), 'laufende Spiele: das Spiel gegen bob');
  await page.waitForSelector('#games .gm-tr:not(.gm-th)');
  const lb = await page.locator('#games .gm-tbl').innerText();
  ok(lb.indexOf('bob') < lb.indexOf('alice') && lb.includes('13') && lb.includes('10'), 'Bestenliste: bob (13 Punkte) vor alice (10)');
  ok(await page.locator('#games .gm-tr.me').count() === 1, 'eigene Zeile hervorgehoben');
  await page.locator('#games .gm-lb').scrollIntoViewIfNeeded();
  await shot(page, 'ipad-quer-hell-spiele');
  await page.locator('#games .chip', { hasText: 'Tic Tac Toe' }).last().click();
  ok((await page.locator('#games .gm-tbl').innerText()).split('\n').some(l => l.includes('alice')) && (await page.locator('#games .gm-tr:not(.gm-th)').first().innerText()).includes('alice'), 'Filter Tic Tac Toe: alice vorn');
  await page.selectOption('#games .gm-sel', '00000000-0000-0000-0000-000000000001'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => window.__calls.filter(c => c[0] === 'rpc' && c[1] === 'game_leaderboard').at(-1)[2].p_room) === '00000000-0000-0000-0000-000000000001', 'Bestenliste pro Chat');
  // Computer: Tic Tac Toe schwer
  await page.locator('#games .chip', { hasText: 'Schwer' }).click();
  await page.locator('#games .gm-tile', { hasText: 'Tic Tac Toe' }).click();
  await page.waitForSelector('#games .gm-board.big');
  ok((await page.locator('#games .gm-big-st').innerText()).includes('Du bist dran'), 'Computer-Spiel: ich beginne');
  await page.locator('#games .gm-board.big .gm-c[data-i="0"]').click();
  ok((await page.locator('#games .gm-big-st').innerText()).includes('Computer denkt'), 'Computer denkt…');
  await page.waitForFunction(() => document.querySelector('#games .gm-big-st')?.textContent.includes('Du bist dran'));
  ok(await page.locator('#games .gm-board.big .gm-mark.p2').count() === 1, 'Computer hat gezogen');
  ok(await page.locator('#games .gm-board.big .gm-c[data-i="4"] .gm-mark.p2').count() === 1, 'schwer: Computer nimmt die Mitte gegen eine Ecke');
  // weiterspielen bis zum Ende (immer erstes freies Feld)
  for (let i = 0; i < 5; i++) {
    const st = await page.locator('#games .gm-big-st').innerText(); if (!st.includes('Du bist dran')) break;
    await page.locator('#games .gm-board.big .gm-c:not([disabled])').first().click();
    await page.waitForFunction(() => !document.querySelector('#games .gm-big-st')?.textContent.includes('denkt'), null, { timeout: 3000 });
  }
  const end = await page.locator('#games .gm-big-st').innerText();
  ok(/Computer hat gewonnen|Unentschieden/.test(end), 'schwer: man kann nicht gewinnen (' + end + ')');
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('games_ai_stats')));
  ok(stats && stats['ttt:hard'] && (stats['ttt:hard'].l + stats['ttt:hard'].d) === 1, 'Ergebnis lokal gezählt');
  await shot(page, 'ipad-quer-hell-computer');
  // Vier gewinnt gegen Computer, zweites Spiel: Computer beginnt
  await page.locator('#games .gm-aitop .icon.acc').click();
  await page.locator('#games .gm-tile', { hasText: 'Vier gewinnt' }).click();
  await page.locator('#games .gm-board.big .gm-c[data-i="3"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#games .gm-board.big .gm-disc').length === 2);
  ok(await page.locator('#games .gm-board.big .gm-c[data-i="38"] .gm-disc.p1').count() === 1, 'Vier gewinnt gegen Computer: Stein unten in Spalte 4');
  await page.locator('#games .gm-aitop .icon.acc').click();
  ok((await page.locator('#games .gm-resume').innerText()).includes('Weiterspielen'), 'angefangenes Spiel kann weitergespielt werden');
  // Herausfordern
  await page.getByRole('button', { name: 'Jemanden herausfordern' }).click();
  await page.waitForSelector('#box input');
  await page.locator('#box .chip', { hasText: 'Vier gewinnt' }).click();
  await page.waitForTimeout(400);
  const li = page.locator('#box .li', { hasText: 'bob' });
  if (await li.count()) {
    await li.first().click(); await page.waitForTimeout(500);
    const cg = await page.evaluate(() => window.__MOCK.db.games.at(-1));
    ok(cg.kind === 'c4' && cg.room_id === 'd0000000-0000-0000-0000-00000000000d' && cg.status === 'active', 'Herausfordern: Spiel im Privatchat gestartet');
    ok(await page.locator('#chat').isVisible() && await page.locator(`.gm-card[data-game="${cg.id}"]`).count() === 1, 'Herausfordern: Chat offen, Karte sichtbar');
  } else ok(false, 'Herausfordern: Personensuche zeigt bob');
  await ctx.close();
}

// 4) Gesperrt: kein Mitspielen, keine Züge
{
  const { page, ctx } = await newPage(browser, { banned: true });
  await page.locator('.ri').filter({ hasText: 'Allgemein' }).click();
  await page.locator(`.gm-card[data-game="${G1}"] .gm-board`).waitFor();
  ok(await page.locator(`.gm-card[data-game="${G1}"]`).getByRole('button', { name: 'Mitspielen' }).count() === 0, 'gesperrt: kein „Mitspielen“');
  ok(await page.locator('#btn-attach').isHidden(), 'gesperrt: kein Anhängen-Menü (also auch kein Spiel starten)');
  await ctx.close();
}

// 4b) Vollbild: jede Spiel-Karte im Chat und jedes Spiel im Tab „Spiele“
{
  const { page, ctx } = await newPage(browser, {}, { width: 390, height: 844 }, 'light', { touch: true, mobile: true });
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c2 = page.locator(`#msgs .gm-card[data-game="${G2}"]`);
  await c2.locator('.gm-board').waitFor();
  ok(await c2.getByRole('button', { name: 'Vollbild' }).count() === 1, 'Vier gewinnt im Chat: Knopf „Vollbild“');
  ok(await page.locator(`#msgs .gm-card[data-game="${G3}"]`).getByRole('button', { name: 'Vollbild' }).count() === 1, 'Tic Tac Toe im Chat: Knopf „Vollbild“');
  await c2.getByRole('button', { name: 'Vollbild' }).click();
  const big = page.locator(`#box.gm-fullbox .gm-card.big[data-game="${G2}"]`);
  await big.locator('.gm-board.big').waitFor();
  const r = await page.evaluate(() => { const b = document.querySelector('#box').getBoundingClientRect(), d = document.querySelector('#box .gm-board').getBoundingClientRect(); return { bw: b.width, bh: b.height, dw: d.width }; });
  ok(Math.abs(r.bw - 390) < 2 && Math.abs(r.bh - 844) < 2, `Vollbild füllt den ganzen Bildschirm (${Math.round(r.bw)}×${Math.round(r.bh)})`);
  ok(r.dw > 330, `Vollbild: Brett groß (${Math.round(r.dw)} px breit)`);
  ok(await big.getByRole('button', { name: 'Vollbild' }).count() === 0, 'im Vollbild kein zweiter Vollbild-Knopf');
  await opponentMoves(page, G2, 38); await page.waitForTimeout(150);
  ok((await big.locator('.gm-st').innerText()).includes('Du bist dran'), 'Vollbild aktualisiert sich mit (Zug des Gegners)');
  await shot(page, 'handy-hell-vollbild-viergewinnt');
  await big.locator('.gm-c[data-i="2"]').click(); await page.waitForTimeout(150);
  ok((await game(page, G2)).board[30] === 2 && await rpcCalls(page, 'game_move') === 1, 'Zug im Vollbild wird gesendet (Spalte 3, Stein fällt auf den Stein darunter)');
  ok((await c2.locator('.gm-st').innerText()).includes('bob ist dran'), 'Karte im Chat zeigt denselben Stand');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  ok(await page.locator('#modal').isHidden(), 'Esc schließt das Vollbild');
  await page.locator(`#msgs .gm-card[data-game="${G3}"]`).getByRole('button', { name: 'Vollbild' }).click();
  await page.locator('#box .gm-card.big .gm-board.gm-ttt.big').waitFor();
  ok((await page.locator('#box .gm-board.gm-ttt').boundingBox()).width > 330, 'Tic Tac Toe im Vollbild groß');
  await shot(page, 'handy-hell-vollbild-tictactoe');
  await page.locator('#box .pfx').click(); await page.waitForTimeout(150);
  ok(await page.locator('#modal').isHidden(), '✕ schließt das Vollbild');

  // Tab „Spiele“: gegen den Computer im Vollbild (ohne Kopfzeile und Tab-Leiste)
  await page.click('#btn-back'); await page.waitForTimeout(300);
  await page.click('#tab-games'); await page.waitForSelector('#games .gm-tile');
  await page.locator('#games .gm-tile', { hasText: 'Vier gewinnt' }).click();
  await page.waitForSelector('#games .gm-board.big');
  const w0 = (await page.locator('#games .gm-board.big').boundingBox()).width;
  const fsb = page.locator('#games .gm-aitop .gm-fsb');
  ok(await fsb.getAttribute('aria-label') === 'Vollbild', 'Computer-Spiel: Vollbild-Knopf oben');
  await fsb.click(); await page.waitForTimeout(150);
  ok(await page.locator('#games.gm-fs').count() === 1 && await page.locator('#tabbar').evaluate(el => { const r = el.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !el.contains(t); }), 'Vollbild verdeckt die Tab-Leiste');
  ok(await page.locator('#games > .side-head').isHidden(), 'Vollbild: Kopfzeile „Spiele“ weg');
  const w1 = (await page.locator('#games .gm-board.big').boundingBox()).width;
  ok(w1 >= w0, `Vollbild: Brett mindestens so groß (${Math.round(w0)} → ${Math.round(w1)} px)`);
  ok(await page.locator('#games .gm-fsb').getAttribute('aria-label') === 'Vollbild beenden', 'Knopf heißt jetzt „Vollbild beenden“');
  await page.locator('#games .gm-board.big .gm-c[data-col="3"]:not([disabled])').first().click();
  await page.waitForFunction(() => document.querySelector('#games .gm-big-st')?.textContent.includes('Du bist dran'));
  ok(await page.locator('#games.gm-fs').count() === 1, 'Vollbild bleibt beim Spielen an');
  await shot(page, 'handy-hell-vollbild-computer');
  await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  ok(await page.locator('#games.gm-fs').count() === 0, 'Esc beendet das Vollbild');
  await page.locator('#games .gm-fsb').click();
  await page.locator('#games .gm-aitop .icon.acc').click(); await page.waitForSelector('#games .gm-tile');
  ok(await page.locator('#games.gm-fs').count() === 0 && await page.locator('#tabbar').isVisible(), 'Zurück zu den Spielen beendet das Vollbild');
  // Schach und Schere, Stein, Papier gegen den Computer haben den Knopf auch
  for (const t of ['Schach', 'Schere, Stein, Papier']) {
    await page.locator('#games .gm-tile', { hasText: t }).first().click();
    await page.waitForSelector('#games .gm-aitop .gm-fsb');
    await page.locator('#games .gm-fsb').click(); await page.waitForTimeout(100);
    ok(await page.locator('#games.gm-fs').count() === 1, t + ' gegen den Computer: Vollbild');
    await shot(page, 'handy-hell-vollbild-' + (t === 'Schach' ? 'schach' : 'rps'));
    await page.locator('#games .gm-aitop .icon.acc').click(); await page.waitForSelector('#games .gm-tile');
  }
  await ctx.close();
}

// 5) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [nm, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: true, mobile: nm === 'handy' });
    await page.locator('.ri').filter({ hasText: 'bob' }).click();
    await page.waitForSelector(`.gm-card[data-game="${G2}"] .gm-board`);
    await opponentMoves(page, G2, 38); await page.waitForTimeout(600);
    await page.locator(`.gm-card[data-game="${G2}"]`).scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-viergewinnt`);
    await page.locator(`.gm-card[data-game="${G3}"]`).scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-tictactoe`);
    if (nm === 'handy') { await page.click('#btn-back'); await page.waitForTimeout(300); }
    await page.click('#tab-games'); await page.waitForSelector('#games .gm-tr:not(.gm-th)');
    await shot(page, `${nm}-${s}-spiele`);
    await page.locator('#games .gm-lb').scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-bestenliste`);
    await page.locator('#games .gm-tile', { hasText: 'Vier gewinnt' }).click();
    for (const c of [3, 3, 2]) { await page.locator(`#games .gm-board.big .gm-c[data-col="${c}"]:not([disabled])`).first().click(); await page.waitForFunction(() => document.querySelector('#games .gm-big-st')?.textContent.includes('Du bist dran')); }
    await shot(page, `${nm}-${s}-computer`);
    await page.locator('#games .gm-fsb').click();
    await shot(page, `${nm}-${s}-computer-vollbild`);
    await page.locator('#games .gm-fsb').click();
    await page.click('#tab-chats'); await page.waitForTimeout(200);
    await page.locator('.ri').filter({ hasText: 'bob' }).click();
    await page.locator(`#msgs .gm-card[data-game="${G2}"]`).getByRole('button', { name: 'Vollbild' }).click();
    await page.locator('#box .gm-card.big .gm-board').waitFor();
    await shot(page, `${nm}-${s}-chat-vollbild`);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SPIELE-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
