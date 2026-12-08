// Headless-Smoke-Test für Schere, Stein, Papier (rps.js, migration-30.sql) mit gemocktem supabase-js.
// Aufruf:  node tests/smoke/rps.mjs [--shots <ordner>]
// Prüft: Karte im Chat (Punktestand, Aufdecken mit Animation, geheime Wahl, warten auf den Gegner), Echtzeit-Aufdecken,
// Zuschauer in Gruppen, eigene Wahl nach Neuladen, Start-Dialog mit „Eine Runde“/„Best of 3“, Herausfordern, Spiel gegen den Computer.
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
    { id: ALICE, username: 'alice', color: 20, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null },
    { id: BOB, username: 'bob', color: 140, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
    { id: CARL, username: 'carl', color: 260, status: null, avatar_path: null, created_at: iso(3e9), banned_at: null },
  ];
  const rooms = [
    { id: STD, name: 'Allgemein', kind: 'group', is_public: true, created_at: iso(9e9), avatar_path: null },
    { id: D, name: null, kind: 'dm', is_public: false, created_at: iso(2e9), avatar_path: null },
  ];
  const mem = (room, user) => ({ room_id: room, user_id: user, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const R1 = 'cc000000-0000-0000-0000-000000000001', R2 = 'cc000000-0000-0000-0000-000000000002', R3 = 'cc000000-0000-0000-0000-000000000003';
  const base = { board: [0], turn: 1, winner: null, win_line: null, resigned: false, last_move: null, rematch_of: null };
  const games = [
    // Privatchat, Best of 3: alice hat Runde 1 gewonnen, bob hat für Runde 2 schon (geheim) gewählt
    { ...base, id: R1, room_id: D, kind: 'rps', created_by: BOB, player_x: ALICE, player_o: BOB, status: 'active', rps_best: 3, rps_rounds: ['rs'], rps_ready: sc.r1ready ?? 2, moves: 1, message_id: 21, created_at: iso(4e6), updated_at: iso(3e6) },
    // Privatchat, eine Runde, noch niemand hat gewählt
    { ...base, id: R2, room_id: D, kind: 'rps', created_by: ALICE, player_x: ALICE, player_o: BOB, status: 'active', rps_best: 1, rps_rounds: [], rps_ready: 0, moves: 0, message_id: 22, created_at: iso(2e6), updated_at: iso(2e6) },
    // Gruppe: bob gegen carl, bob hat gewählt (alice schaut zu)
    { ...base, id: R3, room_id: STD, kind: 'rps', created_by: CARL, player_x: CARL, player_o: BOB, status: 'active', rps_best: 3, rps_rounds: ['pp', 'sr'], rps_ready: 2, moves: 2, message_id: 11, created_at: iso(5e6), updated_at: iso(5e6) },
  ];
  const M0 = { media_path: null, media_type: null, reply_to: null, edited_at: null, sound_id: null };
  const messages = [
    { id: 10, room_id: STD, user_id: BOB, body: 'Wer traut sich?', created_at: iso(6e6), ...M0, game_id: null },
    { id: 11, room_id: STD, user_id: CARL, body: '🎮 Schere, Stein, Papier', created_at: iso(5e6), ...M0, game_id: R3 },
    { id: 20, room_id: D, user_id: BOB, body: 'Schnick Schnack Schnuck?', created_at: iso(5e6), ...M0, game_id: null },
    { id: 21, room_id: D, user_id: BOB, body: '🎮 Schere, Stein, Papier', created_at: iso(4e6), ...M0, game_id: R1 },
    { id: 22, room_id: D, user_id: ALICE, body: '🎮 Schere, Stein, Papier', created_at: iso(2e6), ...M0, game_id: R2 },
  ];
  const db = { profiles, rooms, room_members: [mem(STD, me), mem(STD, BOB), mem(STD, CARL), mem(D, me), mem(D, BOB)], messages, reactions: [], room_pins: [], games };
  const G = id => db.games.find(g => g.id === id);
  const touch = g => { g.updated_at = new Date().toISOString(); return JSON.parse(JSON.stringify(g)); };
  // geheime Wahl des Gegners (nur im „Server“)
  const secret = { [R1]: 'r' };
  const mine = { ...(sc.mine || {}) };
  const beats = (a, b) => a === b ? 0 : (a === 'r' && b === 's') || (a === 's' && b === 'p') || (a === 'p' && b === 'r') ? 1 : 2;
  const resolve = g => {
    let x = 0, o = 0; g.rps_rounds.forEach(r => { const w = beats(r[0], r[1]); if (w === 1) x++; else if (w === 2) o++; });
    const need = g.rps_best === 1 ? 1 : 2;
    if (x >= need) { g.status = 'won'; g.winner = g.player_x; } else if (o >= need) { g.status = 'won'; g.winner = g.player_o; }
  };
  window.__secret = secret;
  window.__calls = [];
  try { localStorage.removeItem('tab'); ['games_ai_cur', 'games_ai_stats', 'games_level', 'rps_best'].forEach(k => localStorage.removeItem(k)); } catch {}
  window.__MOCK = {
    me, presence: {}, db,
    rpc: {
      is_site_admin: () => false,
      start_dm: () => D,
      rps_create: ({ p_room, p_best }) => {
        const r = db.rooms.find(x => x.id === p_room), id = crypto.randomUUID(), mid = Date.now();
        const other = r.kind === 'dm' ? db.room_members.find(m => m.room_id === p_room && m.user_id !== me).user_id : null;
        db.games.push({ ...base, id, room_id: p_room, kind: 'rps', created_by: me, player_x: me, player_o: other, status: other ? 'active' : 'waiting', rps_best: p_best, rps_rounds: [], rps_ready: 0, moves: 0, message_id: mid, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        db.messages.push({ id: mid, room_id: p_room, user_id: me, body: '🎮 Schere, Stein, Papier', created_at: new Date().toISOString(), ...M0, game_id: id, reactions: [] });
        return id;
      },
      rps_pick: ({ p_game, p_pick }) => {
        const g = G(p_game), pc = g.player_x === me ? 1 : g.player_o === me ? 2 : 0;
        if (!pc) throw new Error('Du spielst hier nicht mit');
        if (g.rps_ready & pc) throw new Error('Du hast in dieser Runde schon gewählt');
        const op = secret[p_game];
        if (!op) { mine[p_game] = p_pick; g.rps_ready |= pc; return touch(g); }
        delete secret[p_game];
        g.rps_rounds = [...g.rps_rounds, pc === 1 ? p_pick + op : op + p_pick]; g.rps_ready = 0; g.moves++;
        resolve(g);
        return touch(g);
      },
      rps_my_pick: ({ p_game }) => mine[p_game] || null,
      game_join: ({ p_game }) => { const g = G(p_game); g.player_o = me; g.status = 'active'; return touch(g); },
      game_resign: ({ p_game }) => { const g = G(p_game); if (g.status === 'waiting') g.status = 'cancelled'; else { g.status = 'won'; g.resigned = true; g.winner = g.player_x === me ? g.player_o : g.player_x; } return touch(g); },
      game_rematch: ({ p_game }) => { const g = G(p_game); return window.__MOCK.rpc.rps_create({ p_room: g.room_id, p_best: g.rps_best }); },
      game_leaderboard: () => [
        { user_id: ALICE, kind: 'rps', played: 4, wins: 3, losses: 1, draws: 0, points: 9 },
        { user_id: BOB, kind: 'rps', played: 4, wins: 1, losses: 3, draws: 0, points: 3 },
      ],
      chess_leaderboard: () => [],
    },
  };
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
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(250);
  return { page, ctx };
}
const shot = async (page, name, wait = 450) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(wait); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const game = (page, id) => page.evaluate(id => window.__MOCK.db.games.find(g => g.id === id), id);
const rpcCalls = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n), name);
const R1 = 'cc000000-0000-0000-0000-000000000001', R2 = 'cc000000-0000-0000-0000-000000000002', R3 = 'cc000000-0000-0000-0000-000000000003';
// Gegner wählt; deckt auf, wenn ich schon gewählt habe (Datenbank ändern und Echtzeit-Ereignis an games.js geben)
async function opponentPicks(page, id, pick, mine) {
  await page.evaluate(async ([id, pick, mine]) => {
    const g = window.__MOCK.db.games.find(x => x.id === id);
    const meX = g.player_x === window.__MOCK.me;
    if (mine) { g.rps_rounds = [...g.rps_rounds, meX ? mine + pick : pick + mine]; g.rps_ready = 0; }
    else { g.rps_ready |= meX ? 2 : 1; window.__secret[id] = pick; }
    g.updated_at = new Date().toISOString();
    const m = await import('./games.js');
    // Realtime liefert Text-Arrays manchmal als Postgres-Text
    m.onGameChange({ new: { ...JSON.parse(JSON.stringify(g)), board: '{0}', rps_rounds: '{' + g.rps_rounds.join(',') + '}' } });
  }, [id, pick, mine || null]);
}

const browser = await chromium.launch();

// 1) Privatchat: Gegner hat schon gewählt → ich wähle → Aufdecken → Sieg
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  await page.waitForSelector(`.gm-card[data-game="${R1}"] .rps-picks`);
  const c1 = page.locator(`.gm-card[data-game="${R1}"]`);
  ok((await c1.locator('.gm-st').innerText()).includes('Du bist dran'), 'Karte: Du bist dran');
  ok((await c1.locator('.rps-num').innerText()).replace(/\s/g, '') === '1:0', 'Punktestand 1 : 0');
  ok((await c1.locator('.rps-res').innerText()).includes('Stein schlägt Schere'), 'letzte Runde: Stein schlägt Schere');
  ok((await c1.locator('.rps-note').innerText()).includes('bob hat schon gewählt'), 'Hinweis: bob hat schon gewählt (geheim)');
  ok(!(await c1.innerText()).includes('✊ : ') && await c1.locator('.rps-rev .rps-side').count() === 2, 'Wahl des Gegners für Runde 2 nirgends zu sehen');
  ok((await c1.locator('.rps-best').innerText()) === 'Best of 3', 'Best of 3 angezeigt');
  // Vollbild
  await c1.getByRole('button', { name: 'Vollbild' }).click();
  await page.waitForSelector(`#box.gm-fullbox .gm-card.rps.big[data-game="${R1}"] .rps-picks`);
  ok(await page.locator('#box .gm-card.big').getByRole('button', { name: 'Vollbild' }).count() === 0 && (await page.locator('#box .rps-pick').first().boundingBox()).height >= 100, 'Vollbild: große Knöpfe');
  await shot(page, 'ipad-quer-hell-vollbild');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  ok(await page.locator('#modal').isHidden(), 'Vollbild zu');
  await shot(page, 'ipad-quer-hell-dran');
  await c1.getByRole('button', { name: 'Papier' }).click();
  await page.waitForTimeout(150);
  const calls = await rpcCalls(page, 'rps_pick');
  ok(calls.length === 1 && calls[0][2].p_pick === 'p', 'Wahl gesendet: Papier');
  const g1 = await game(page, R1);
  ok(g1.status === 'won' && g1.winner === '10000000-0000-0000-0000-000000000001' && g1.rps_rounds.join() === 'rs,pr', 'Server deckt auf: Papier wickelt Stein ein, 2:0');
  ok((await c1.locator('.gm-st').innerText()).includes('Du hast gewonnen'), 'Karte: Du hast gewonnen');
  ok(await c1.locator('.rps-rev.anim').count() === 1 && await c1.locator('.rps-h.anim').count() === 2, 'Aufdecken mit Schnick-Schnack-Schnuck-Animation');
  await shot(page, 'ipad-quer-hell-aufdecken-mitte', 350);
  await page.waitForTimeout(900);
  ok((await c1.locator('.rps-res').innerText()).includes('Papier wickelt Stein ein'), 'Ergebnis: Papier wickelt Stein ein');
  ok(await c1.locator('.rps-side.won').count() === 1 && (await c1.locator('.rps-side.won').innerText()).includes('Du'), 'Gewinner-Seite markiert');
  ok(await c1.locator('.rps-hist li').count() === 2, 'Runden-Verlauf');
  ok(await c1.getByRole('button', { name: 'Revanche' }).count() === 1, 'Revanche-Knopf');
  await shot(page, 'ipad-quer-hell-sieg');

  // 2) Ich wähle zuerst, Gegner deckt per Echtzeit auf
  const c2 = page.locator(`.gm-card[data-game="${R2}"]`);
  await c2.scrollIntoViewIfNeeded();
  ok((await c2.locator('.rps-best').innerText()) === 'Eine Runde', 'zweites Spiel: eine Runde');
  await c2.getByRole('button', { name: 'Stein' }).click();
  await page.waitForTimeout(150);
  ok(await c2.locator('.rps-picks').count() === 0, 'nach der Wahl keine Knöpfe mehr');
  ok((await c2.locator('.rps-mine').innerText()).includes('Du hast Stein gewählt') && (await c2.locator('.rps-mine').innerText()).includes('bob wählt noch'), 'eigene Wahl sichtbar, bob wählt noch');
  ok((await c2.locator('.gm-st').innerText()).includes('Warte auf bob'), 'Status: Warte auf bob');
  ok((await game(page, R2)).rps_ready === 1, 'Server: nur „hat gewählt“');
  await shot(page, 'ipad-quer-hell-warten');
  await opponentPicks(page, R2, 'p', 'r');
  await page.waitForTimeout(80);
  ok(await c2.locator('.rps-rev.anim').count() === 1, 'Echtzeit: Aufdecken mit Animation');
  await page.evaluate(id => { const g = window.__MOCK.db.games.find(x => x.id === id); g.status = 'won'; g.winner = g.player_o; }, R2);
  await opponentPicks(page, R2, 'p', null).catch(() => {});
  await page.waitForTimeout(1100);
  ok((await c2.locator('.gm-st').innerText()).includes('bob hat gewonnen'), 'bob gewinnt mit Papier');
  ok((await c2.locator('.rps-res').innerText()).includes('Papier wickelt Stein ein'), 'Erklärung der Runde');
  // Revanche aus dem ersten Spiel
  await c1.getByRole('button', { name: 'Revanche' }).click(); await page.waitForTimeout(300);
  const re = await page.evaluate(() => window.__MOCK.db.games.at(-1));
  ok(re.kind === 'rps' && re.rps_best === 3 && await page.locator(`.gm-card[data-game="${re.id}"] .rps-picks`).count() === 1, 'Revanche: neue Karte, Best of 3');
  await ctx.close();
}

// 3) Gruppe: Zuschauen, Start-Dialog mit Rundenzahl
{
  const { page, ctx } = await newPage(browser, {});
  await page.locator('.ri').filter({ hasText: 'Allgemein' }).click();
  const c3 = page.locator(`.gm-card[data-game="${R3}"]`);
  await c3.locator('.rps-rev').waitFor();
  ok(await c3.locator('.rps-picks').count() === 0, 'Zuschauer: keine Knöpfe');
  ok((await c3.locator('.rps-note').innerText()).includes('carl überlegt') && (await c3.locator('.rps-note').innerText()).includes('bob hat gewählt'), 'Zuschauer sieht, wer schon gewählt hat');
  ok((await c3.locator('.gm-st').innerText()).includes('Beide wählen'), 'Zuschauer-Status');
  ok((await c3.locator('.rps-num').innerText()).replace(/\s/g, '') === '0:1', 'Zuschauer: Punktestand carl 0 : 1 bob');
  await page.click('#btn-attach'); await page.locator('.amenu button', { hasText: 'Spiel' }).click();
  await page.waitForSelector('#box .gm-tile');
  ok(await page.locator('#box .gm-tile', { hasText: 'Schere, Stein, Papier' }).count() === 1, 'Start-Dialog: Kachel Schere, Stein, Papier');
  await shot(page, 'ipad-quer-hell-start');
  await page.locator('#box .gm-tile', { hasText: 'Schere, Stein, Papier' }).click();
  await page.waitForSelector('#box .rps-bests');
  ok(await page.locator('#box .cs-tcb.on').innerText().then(t => t.includes('Best of 3')), 'Standard: Best of 3');
  await page.locator('#box .cs-tcb', { hasText: 'Eine Runde' }).click();
  await shot(page, 'ipad-quer-hell-runden');
  await page.getByRole('button', { name: 'Spiel starten' }).click(); await page.waitForTimeout(300);
  const cr = await rpcCalls(page, 'rps_create');
  ok(cr.length === 1 && cr[0][2].p_best === 1 && cr[0][2].p_room === '00000000-0000-0000-0000-000000000001', 'rps_create mit einer Runde');
  const ng = await page.evaluate(() => window.__MOCK.db.games.at(-1));
  const card = page.locator(`.gm-card[data-game="${ng.id}"]`);
  ok(await card.count() === 1 && (await card.innerText()).includes('Warte auf Mitspieler') && (await card.innerText()).includes('Eine Runde'), 'Karte: wartet auf Mitspieler, eine Runde');
  ok(await page.evaluate(() => localStorage.getItem('rps_best')) === '1', 'Rundenzahl gemerkt');
  await ctx.close();
}

// 4) Neu geladen, nachdem ich gewählt habe: eigene Wahl kommt vom Server
{
  const { page, ctx } = await newPage(browser, { r1ready: 3, mine: { [R1]: 's' } });
  await page.evaluate(id => { const g = window.__MOCK.db.games.find(x => x.id === id); g.rps_ready = 1; }, R2);
  await page.evaluate(() => { window.__MOCK.rpc.rps_my_pick = ({ p_game }) => (p_game === 'cc000000-0000-0000-0000-000000000002' ? 's' : null); });
  await page.locator('.ri').filter({ hasText: 'bob' }).click();
  const c2 = page.locator(`.gm-card[data-game="${R2}"]`);
  await c2.locator('.rps-mine').waitFor();
  await page.waitForTimeout(200);
  ok((await c2.locator('.rps-mine').innerText()).includes('Du hast Schere gewählt'), 'nach Neuladen: eigene Wahl vom Server');
  ok((await rpcCalls(page, 'rps_my_pick')).some(c => c[2].p_game === R2), 'rps_my_pick gefragt');
  await ctx.close();
}

// 5) Tab „Spiele“: gegen den Computer, Bestenliste, Herausfordern
{
  const { page, ctx } = await newPage(browser, {});
  await page.click('#tab-games');
  await page.waitForSelector('#games .gm-tile');
  ok(await page.locator('#games .gm-tile', { hasText: 'Schere, Stein, Papier' }).count() === 1, 'Computer-Kachel Schere, Stein, Papier');
  await page.waitForSelector('#games .gm-row');
  ok(/Schere, Stein, Papier/.test(await page.locator('#games .gm-mine').innerText()), 'laufende Spiele zeigen Schere, Stein, Papier');
  ok(await page.locator('#games .gm-row .gm-badge').count() >= 1, '„Du bist dran“ in laufenden Spielen');
  await page.locator('#games .gm-lb .chip', { hasText: 'Schere, Stein, Papier' }).click().catch(() => page.locator('#games .chip', { hasText: 'Schere, Stein, Papier' }).last().click());
  await page.waitForSelector('#games .gm-tr:not(.gm-th)');
  ok((await page.locator('#games .gm-tr:not(.gm-th)').first().innerText()).includes('alice'), 'Bestenliste Schere, Stein, Papier: alice vorn');
  await page.locator('#games .gm-tile', { hasText: 'Schere, Stein, Papier' }).click();
  await page.waitForSelector('#games .rps-ai .rps-picks');
  ok((await page.locator('#games .gm-big-st').innerText()).includes('Was nimmst du'), 'Computer-Spiel: Was nimmst du?');
  for (let i = 0; i < 20; i++) {
    if (!(await page.locator('#games .rps-ai .rps-picks').count())) break;
    await page.locator('#games .rps-ai .rps-pick').nth(i % 3).click();
    await page.waitForTimeout(40);
  }
  const end = await page.locator('#games .gm-big-st').innerText();
  ok(/gewonnen|Unentschieden/.test(end), 'Computer-Spiel endet (' + end + ')');
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('games_ai_stats')));
  const st = stats && stats['rps:medium'];
  ok(st && st.w + st.l + st.d === 1, 'Ergebnis lokal gezählt');
  await page.locator('#games .rps-ai .chip', { hasText: 'Eine Runde' }).click();
  ok((await page.locator('#games .gm-aitop small').innerText()).includes('Eine Runde'), 'Computer: auf eine Runde umgestellt');
  await page.locator('#games .rps-ai .rps-pick').first().click();
  await page.waitForTimeout(1200);
  ok(/gewonnen|Was nimmst du/.test(await page.locator('#games .gm-big-st').innerText()), 'eine Runde gegen den Computer');
  await shot(page, 'ipad-quer-hell-computer');
  // Herausfordern mit Rundenzahl
  await page.locator('#games .gm-aitop .icon.acc').click();
  await page.getByRole('button', { name: 'Jemanden herausfordern' }).click();
  await page.waitForSelector('#box input');
  await page.locator('#box .chip', { hasText: 'Schere, Stein, Papier' }).click();
  ok(await page.locator('#box .rps-bests').isVisible(), 'Herausfordern: Rundenzahl wählbar');
  await page.locator('#box .cs-tcb', { hasText: 'Best of 3' }).click();
  await page.waitForTimeout(400);
  const li = page.locator('#box .li', { hasText: 'bob' });
  if (await li.count()) {
    await li.first().click(); await page.waitForTimeout(500);
    const cg = await page.evaluate(() => window.__MOCK.db.games.at(-1));
    ok(cg.kind === 'rps' && cg.rps_best === 3 && cg.status === 'active', 'Herausfordern: Spiel im Privatchat gestartet');
  } else ok(false, 'Herausfordern: Personensuche zeigt bob');
  await ctx.close();
}

// 6) Screenshots: Handy und iPad, hell und dunkel
if (SHOTS) {
  const sizes = [['handy', { width: 390, height: 844 }], ['ipad-hoch', { width: 820, height: 1180 }], ['ipad-quer', { width: 1180, height: 820 }]];
  for (const [nm, vp] of sizes) for (const scheme of ['light', 'dark']) {
    const s = scheme === 'light' ? 'hell' : 'dunkel';
    const { page, ctx } = await newPage(browser, {}, vp, scheme, { touch: true, mobile: nm === 'handy' });
    await page.locator('.ri').filter({ hasText: 'bob' }).click();
    await page.waitForSelector(`.gm-card[data-game="${R1}"] .rps-picks`);
    await page.locator(`.gm-card[data-game="${R1}"]`).scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-dran`);
    await page.locator(`.gm-card[data-game="${R2}"]`).getByRole('button', { name: 'Schere' }).click();
    await page.waitForTimeout(200);
    await shot(page, `${nm}-${s}-chat-warten`);
    await page.locator(`.gm-card[data-game="${R1}"]`).getByRole('button', { name: 'Papier' }).click();
    await page.waitForTimeout(1300);
    await page.locator(`.gm-card[data-game="${R1}"]`).scrollIntoViewIfNeeded();
    await shot(page, `${nm}-${s}-chat-sieg`);
    if (nm === 'handy') { await page.click('#btn-back'); await page.waitForTimeout(300); }
    await page.click('#tab-games'); await page.waitForSelector('#games .gm-tile');
    await page.locator('#games .gm-tile', { hasText: 'Schere, Stein, Papier' }).click();
    await page.waitForSelector('#games .rps-ai .rps-picks');
    await page.locator('#games .rps-ai .rps-pick').first().click();
    await shot(page, `${nm}-${s}-computer`, 1300);
    await ctx.close();
  }
}

await browser.close();
console.log(fails ? `\n${fails} FEHLER` : '\nALLE SCHERE-STEIN-PAPIER-PRÜFUNGEN BESTANDEN');
process.exit(fails ? 1 : 0);
