// Headless-Test für den Shooter mit Freunden: gemocktes supabase-js, aber ECHTE WebRTC-Verbindungen zwischen drei Browser-Seiten.
// Ein kleiner Server hier im Test spielt die Regeln aus migration-45.sql nach.  Aufruf:  node tests/smoke/ffa-net.mjs [--shots <ordner>]
// Prüft: Runde eröffnen, Karte, Beitreten, Warteraum mit Bots, gemeinsamer Start, Bewegung, Treffer, Kill, Neueinstieg, Kiste, Heilen,
// später Dazukommen, Spielleiter-Wechsel, Ergebnis in der Datenbank und auf der Karte, zweite Runde, Verlassen.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8123', TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json', '.mp4': 'video/mp4', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
let fails = 0; const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; return !!c; };
const sleep = ms => new Promise(r => setTimeout(r, ms)), iso = (ms = 0) => new Date(Date.now() - ms).toISOString();
const ALICE = '10000000-0000-0000-0000-000000000001', BOB = '20000000-0000-0000-0000-000000000002', CARL = '30000000-0000-0000-0000-000000000003', STD = '00000000-0000-0000-0000-000000000001';

/* ---------- kleiner Server (Regeln wie migration-45.sql) ---------- */
const SV = { games: [], pages: new Map(), sig: 1, msg: 5000 };
async function emit(uids, table, type, row) {
  await Promise.all([...SV.pages].filter(([u]) => uids.includes(u)).map(([, p]) => p.evaluate(([t, e, r]) => { const rows = window.__MOCK.db[t] ||= [], i = rows.findIndex(x => x.id === r.id); if (i >= 0) rows[i] = r; else rows.push(r); window.__emit(t, e, r); }, [table, type, row]).catch(() => {})));
}
const ALL = [ALICE, BOB, CARL], G = id => SV.games.find(g => g.id === id), live = g => ['lobby', 'playing'].includes(g.status);
async function save(g, f = {}, type = 'UPDATE') { Object.assign(g, f, { updated_at: new Date(Math.max(Date.now(), Date.parse(g.updated_at || 0) + 1)).toISOString() }); await emit(ALL, 'ffa_games', type, structuredClone(g)); return structuredClone(g); }
const RPC = {
  async ffa_create(me, { p_room }) {
    const old = SV.games.find(g => g.room_id === p_room && live(g)); if (old) return old.id;
    const g = { id: randomUUID(), room_id: p_room, created_by: me, status: 'lobby', players: [me], round: 0, results: [], message_id: ++SV.msg, created_at: iso(), started_at: null }; SV.games.push(g); await save(g, {}, 'INSERT');
    await emit(ALL, 'messages', 'INSERT', { id: g.message_id, room_id: p_room, user_id: me, body: '🎯 Shooter: Wer spielt mit?', created_at: iso(), media_path: null, media_type: null, reply_to: null, edited_at: null, ffa_id: g.id, reactions: [] }); return g.id;
  },
  async ffa_join(me, { p_game }) { const g = G(p_game); return live(g) ? save(g, { players: [...g.players.filter(u => u !== me), me] }) : g; },
  async ffa_leave(me, { p_game }) { const g = G(p_game); if (!live(g) || !g.players.includes(me)) return g; const players = g.players.filter(u => u !== me); return save(g, { players, ...(players.length ? {} : { status: g.results.length ? 'done' : 'cancelled' }) }); },
  async ffa_drop(me, { p_game, p_user }) { const g = G(p_game); return save(g, { players: g.players.filter(u => u !== p_user) }); },
  async ffa_start(me, { p_game }) { const g = G(p_game); if (g.status !== 'lobby') throw new Error('Die Runde läuft schon'); return save(g, { status: 'playing', round: g.round + 1, started_at: iso() }); },
  async ffa_finish(me, { p_game, p_round, p_rows }) { const g = G(p_game); SV.fin = (SV.fin || 0) + 1; return g.status === 'playing' && g.round === p_round ? save(g, { status: 'lobby', results: [...g.results, { r: p_round, at: iso(), rows: p_rows }] }) : g; },
  async ffa_signal(me, { p_game, p_to, p_kind, p_payload }) { const g = G(p_game); if (!g.players.includes(me) || !g.players.includes(p_to)) throw new Error('Diese Person ist nicht in der Runde'); await emit([p_to], 'ffa_signals', 'INSERT', { id: SV.sig++, game_id: p_game, from_user: me, to_user: p_to, kind: p_kind, payload: p_payload, created_at: iso() }); },
};
function setup(sc) {
  const iso = ms => new Date(Date.now() - ms).toISOString(), prof = (id, username, color) => ({ id, username, color, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }), mem = u => ({ room_id: sc.STD, user_id: u, role: 'member', last_read: iso(0), joined_at: iso(3e9) });
  const db = { profiles: [prof(sc.ALL[0], 'alice', 20), prof(sc.ALL[1], 'bob', 140), prof(sc.ALL[2], 'carl', 260)], rooms: [{ id: sc.STD, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(9e9), avatar_path: null }], room_members: sc.ALL.map(mem), messages: [{ id: 10, room_id: sc.STD, user_id: sc.ALL[1], body: 'Wer zockt?', created_at: iso(9e6), media_path: null, media_type: null, reply_to: null, edited_at: null }], reactions: [], room_pins: [], games: [], ffa_games: sc.games, ffa_signals: [] };
  try { localStorage.setItem('tab', 'games'); localStorage.setItem('ffa-v1', JSON.stringify({ q: .5, level: 'easy' })); } catch {}
  HTMLElement.prototype.requestPointerLock = () => Promise.resolve();
  window.__MOCK = { me: sc.me, presence: {}, db, rpc: { is_site_admin: () => false, game_leaderboard: () => [], chess_leaderboard: () => [], imp_leaderboard: () => [], snake_leaderboard: () => [], ...Object.fromEntries(['ffa_create', 'ffa_join', 'ffa_leave', 'ffa_drop', 'ffa_start', 'ffa_finish', 'ffa_signal'].map(n => [n, a => window.__srv(n, a)])) } };
}
async function newPage(browser, me, vp, o = {}) {
  const ctx = await browser.newContext({ viewport: vp, colorScheme: o.scheme || 'light', serviceWorkers: 'block', hasTouch: !!o.touch, isMobile: !!o.touch, deviceScaleFactor: 1 }), page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', me[0], e.message); fails++; }); page.on('console', m => { if (/ffa/.test(m.text()) && m.type() !== 'log') console.log('   console', me[0], m.text()); });
  await page.route(ORIGIN + '/**', r => { let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html'; if (p === '/vendor/supabase.js') p = '/tests/smoke/mock-supabase.js'; try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); } });
  await page.exposeFunction('__srv', (n, a) => RPC[n](me, a || {})); await page.addInitScript(setup, { me, ALL, STD, games: structuredClone(SV.games) }); SV.pages.set(me, page);
  await page.goto(ORIGIN + '/'); await page.waitForSelector('#games .ffa-start'); return { page, ctx };
}
const st = (page, fn, arg) => page.evaluate(`(${fn})(F._state(), ${JSON.stringify(arg ?? null)})`);
const until = async (page, fn, arg, t = 12000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(60)) if (await st(page, fn, arg).catch(() => false)) return true; return false; };
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, name + '.png') }); };
const ready = p => p.evaluate(async () => { window.F = await import('./ffa.js'); });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
const PUT = `(s, a) => { const p = s.G.me; p.st = 'alive'; p.x = a[0]; p.z = a[1]; p.y = 5; p.vx = p.vz = p.vy = 0; p.prot = 0; s.yaw = a[2]; s.pitch = 0; s.level = 0; }`;
try {
  const A = await newPage(browser, ALICE, { width: 640, height: 400 }), B = await newPage(browser, BOB, { width: 390, height: 700 }, { touch: true, scheme: 'dark' }), a = A.page, b = B.page;
  // Eröffnen und beitreten
  await a.click('#games .ffa-start'); await a.click('.ffa-fr'); await ready(a); ok(await a.locator('.ffa-rm').count() === 1, 'Chat-Auswahl zeigt meine Chats'); await a.click('.ffa-rm');
  ok(await until(a, `s => s.mode === 'lobby' && s.net?.row.players.length === 1`), 'Runde eröffnet, Warteraum offen');
  await b.evaluate(() => document.querySelector('.tb[data-tab="chats"], #tabbar [data-tab="chats"]').click()); await b.locator('.ri').first().click(); await b.waitForSelector('.ffa-card-ch .gold'); ok((await b.locator('.ffa-card-ch').innerText()).includes('1 von 8'), 'Karte im Chat: 1 von 8 im Warteraum'); await shot(b, 'karte-warteraum');
  await b.locator('.ffa-card-ch .gold').tap(); await b.waitForSelector('.ffa', { timeout: 20000 }); await ready(b);
  ok(await until(a, `s => s.net.links.list().length === 1`, null, 20000) && await until(b, `s => s.net.links.list().length === 1`), 'direkte Verbindung steht'); await sleep(300);
  ok(await st(a, `s => s.net.lobbyHost()`) === ALICE && await st(b, `s => s.net.lobbyHost()`) === ALICE, 'beide sehen dieselbe Spielleitung'); ok(await b.locator('.ffa-lobby, .ffa-panel.lobby .ffa-go').isDisabled(), 'nur die Spielleitung kann starten');
  await a.locator('.ffa-bots .chip', { hasText: /^2$/ }).click(); ok(await until(b, `s => s.net.set.bots === 2 && document.querySelector('.ffa-bots').textContent.includes('2 Bots')`), 'Bots-Anzahl kommt bei den anderen an'); await shot(a, 'warteraum-hell'); await shot(b, 'warteraum-handy-dunkel');
  // Start
  await a.click('.ffa-panel.lobby .ffa-go'); ok(await until(b, `s => s.mode === 'play' && s.G.players.length === 4 && s.G.role === 'client'`), 'Runde startet bei beiden: 2 Personen, 2 Bots'); ok(await st(a, `s => s.G.role === 'host' && s.G.players[1].net && !s.G.players[2].net`), 'Alice ist Spielleitung');
  ok(JSON.stringify(await st(a, `s => s.G.zc`)) === JSON.stringify(await st(b, `s => s.G.zc`)), 'gleiche Zonen auf beiden Geräten');
  await st(a, `s => { s.G.players.slice(2).forEach(q => { q.bot = false; q.net = false; }); s.G.players.slice(2).forEach((q, i) => { q.st = 'alive'; q.x = 30 + i * 3; q.z = 20; q.y = 12; }); }`);      // Bots stehen still
  await st(a, `s => { s.G.t = 12; }`); await st(a, PUT, [48, 64, 0]); await st(b, PUT, [48, 56, Math.PI]);
  ok(await until(a, `s => { const q = s.G.players[1]; return q.st === 'alive' && Math.abs(q.z - 56) < .5 && Math.abs(q.x - 48) < .5; }`), 'Alice sieht Bob am richtigen Platz'); ok(await until(b, `s => { const q = s.G.players[0]; return q.st === 'alive' && Math.abs(q.z - 64) < .5; }`), 'Bob sieht Alice am richtigen Platz');
  ok(await until(b, `s => Math.abs(s.G.t - 12) < 8 && s.G.t > 11`), 'Uhr läuft gemeinsam');
  await st(b, `s => { s.joy = [1, 0]; }`); await sleep(500); await st(b, `s => { s.joy = null; }`); await sleep(700); const bx = await st(b, `s => s.G.me.x`), ax = await st(a, `s => s.G.players[1].x`); ok(Math.abs(bx - 48) > .5 && Math.abs(bx - ax) < .15, `Bob läuft, Alice sieht dasselbe (${bx.toFixed(2)} / ${ax.toFixed(2)})`);
  // Bob schießt auf Alice
  await st(a, PUT, [48, 64, 0]); await st(a, `s => { s.G.players.forEach(q => { q.prot = 0; }); }`); await st(b, PUT, [48, 58, Math.PI]); await sleep(500); await shot(b, 'kampf-handy'); await shot(a, 'kampf-alice');
  await st(b, `s => { s.mouse.fire = true; }`); ok(await until(a, `s => s.G.me.hp < 100`), 'Bob trifft Alice: Leben sinkt beim Spielleiter'); ok(await until(a, `s => s.G.me.st === 'dead'`), 'Alice wird ausgeschaltet'); await st(b, `s => { s.mouse.fire = false; }`);
  ok(await until(b, `s => s.G.me.kills === 1 && document.querySelector('.ffa-fd.mine')`), 'Bob bekommt den Kill und sieht ihn'); ok(await until(a, `s => s.G.me.st === 'drop' || s.G.me.st === 'alive'`), 'Alice springt neu ab'); ok(await until(b, `s => s.G.players[0].life === 1 && s.G.players[0].st !== 'dead'`), 'Bob sieht den Neueinstieg');
  // Alice (Spielleitung) schaltet Bob aus
  await st(a, `s => { const [p, q] = s.G.players; q.prot = 0; q.hp = 5; q.sh = 0; s.hurt ||= 1; }`); await a.evaluate(async () => { const R = await import('./ffa-rules.js'), s = F._state(), [p, q] = s.G.players; R.hurt(s.G, q, 50, p); });
  ok(await until(b, `s => s.G.me.st === 'dead' && document.querySelector('.ffa-dead')`), 'Bob sieht seinen Tod'); ok(await until(b, `s => s.G.me.life === 1 && s.G.me.st !== 'dead'`), 'Bob kommt zurück'); ok(await until(a, `s => s.G.players[1].life === 1 && s.G.players[1].st !== 'dead'`), 'auch bei Alice');
  // Kiste und Heilen
  await sleep(300); const ch = await st(b, `s => { const c = s.G.chests[0]; return [c.x, c.y, c.z]; }`); await st(b, `(s, c) => { const p = s.G.me; p.st = 'alive'; p.x = c[0] + 1; p.y = c[1]; p.z = c[2]; p.vx = p.vy = p.vz = 0; }`, ch); const res0 = await st(b, `s => s.G.me.ammo[0].res`);
  ok(await until(b, `s => s.G.chests[0].open > 0`) && await until(b, `(s, r) => s.G.me.ammo[0].res > r`, res0), 'Kiste öffnet beim Spielleiter, Inhalt kommt an');
  await st(a, `s => { s.G.players[1].hp = 40; s.G.players[1].prot = 0; }`); await until(b, `s => s.G.me.hp === 40`); await st(b, `s => { s.G.me.heals = { band: 1, shield: 0, medi: 0 }; s.inp.heal = true; }`); ok(await until(a, `s => s.G.players[1].hp === 75`), 'Bob heilt sich: 40 auf 75');
  // Carl kommt mitten in der Runde
  const Cc = await newPage(browser, CARL, { width: 640, height: 400 }), c = Cc.page; await c.click('#games .ffa-start'); await c.locator('.ffa-or .gold').click(); await ready(c);
  ok(await until(c, `s => s.mode === 'play' && s.G.me.uid && s.G.players.length === 5`, null, 20000), 'Carl kommt mitten in der Runde dazu'); ok(await until(b, `s => s.G.players.length === 5 && s.G.players[4].name === 'carl'`), 'Bob sieht Carl'); ok(await until(c, `s => ['drop', 'alive'].includes(s.G.me.st)`), 'Carl springt ab'); ok(await until(c, `s => s.G.players[1].kills === 1`), 'Carl sieht den Spielstand');
  ok(await until(c, `s => s.net.links.list().length === 2`), 'Carl ist auch direkt mit Bob verbunden');
  // Spielleitung fällt weg
  await A.ctx.close(); SV.pages.delete(ALICE); ok(await until(b, `s => s.net.isHost() && s.G.role === 'host'`, null, 15000), 'Alice ist weg: Bob übernimmt'); ok(await until(c, (`s => s.net.host === '${BOB}' && s.net.quiet < 1`), null, 8000), 'Carl folgt Bob'); ok(await st(b, `s => s.G.me.kills === 1 && s.G.t > 12`), 'Spielstand bleibt erhalten');
  ok(await until(c, `s => s.G.players[0].st === 'gone'`, null, 20000), 'Alice verschwindet nach kurzer Zeit');
  await st(c, PUT, [48, 64, 0]); ok(await until(b, `s => Math.abs(s.G.players[4].z - 64) < .6`), 'Bob sieht Carl weiter laufen');
  // Abgeben, wenn die App in den Hintergrund geht
  await st(b, `s => { s.net.handOver(); }`); ok(await until(c, `s => s.net.isHost()`) && await until(b, `s => s.G.role === 'client' && s.net.quiet < 1`), 'Spielleitung gibt sofort an Carl ab');
  // Ende
  await st(c, `s => { s.G.players.forEach(p => { if (!p.uid) p.kills = 0; }); s.G.t = 299.7; }`); ok(await until(c, `s => s.mode === 'end'`) && await until(b, `s => s.mode === 'end'`), 'Siegerehrung bei beiden'); const g = SV.games[0]; await sleep(300); ok(g.status === 'lobby' && g.results.length === 1 && g.results[0].rows[0].u === BOB && SV.fin === 1, 'Ergebnis einmal gespeichert, Bob vorn'); ok((await b.locator('.ffa-panel').innerText()).includes('Du hast gewonnen'), 'Bob sieht seinen Sieg'); await shot(b, 'ende-handy');
  // Zweite Runde mit denselben Leuten
  await b.locator('.ffa-go').tap(); await c.click('.ffa-go'); g.players = g.players.filter(u => u !== ALICE); await save(g); await until(b, `s => s.mode === 'lobby' && s.net.lobbyHost() === '${BOB}'`); await b.locator('.ffa-panel.lobby .ffa-go').tap(); ok(await until(c, `s => s.mode === 'play' && s.net.round === 2 && s.G.t < 8`) && await until(b, `s => s.mode === 'play' && s.G.me.kills === 0`), 'zweite Runde startet frisch');
  await b.evaluate(() => F._state().el.pad.parentElement.querySelector('[data-act=pause]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, pointerType: 'touch' }))); ok(await until(b, `s => s.mode === 'pause'`), 'Pause zeigt das Menü'); const t0 = await st(b, `s => s.G.t`); await sleep(500); ok(await st(b, `s => s.G.t`) > t0, 'die Runde läuft dabei weiter');
  await b.locator('.ffa-acts .ghost').tap(); ok(await until(b, `s => s.mode === 'menu' && !s.net`), 'Runde verlassen: zurück im Menü'); ok(await until(c, `s => s.net.isHost() && s.G.players.find(p => p.uid === '${BOB}').st === 'gone'`), 'Carl spielt allein weiter, Bob ist weg'); await sleep(200); ok(!g.players.includes(BOB), 'auch in der Datenbank');
  await c.evaluate(() => F.close()); await sleep(600); ok(g.status === 'done', 'letzte Person weg: Runde geschlossen'); await b.evaluate(() => F.close()); await sleep(300); const txt = await b.locator('.ffa-card-ch').innerText(); ok(/Du hast Runde 1 gewonnen/.test(txt) && /Neue Runde/.test(txt), 'Karte zeigt Ergebnis und „Neue Runde“'); await shot(b, 'karte-ergebnis');
} catch (e) { console.log('FAIL ' + e.message.split('\n')[0] + ' ' + (e.stack.match(/ffa-net\.mjs:\d+/) || '')); fails++; }
await browser.close(); console.log(fails ? `\n${fails} Fehler` : '\nalles ok'); process.exit(fails ? 1 : 0);
