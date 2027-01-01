// Free for All Shooter: gemeinsames Spiel über direkte Verbindungen (ffa-link.js).
// Ein Gerät ist Spielleiter und entscheidet über Leben, Kills, Kisten, Zone und Computer-Gegner. Jedes andere Gerät rechnet nur die eigene
// Figur selbst, deshalb fühlt sich Laufen und Schießen sofort an. Treffer meldet, wer schießt (so, wie er die anderen gesehen hat).
//   Gerät → Spielleiter: eigener Stand 30-mal pro Sekunde (schnell), Schüsse, Treffer und Heilungen (sicher)
//   Spielleiter → alle:  Stand aller Figuren 20-mal pro Sekunde (schnell), Ereignisse (sicher)
// Fällt der Spielleiter aus oder geht in den Hintergrund, übernimmt die nächste Person (höhere „Epoche“ gewinnt, bei Gleichstand die kleinere Nummer).
import { newGame, addPlayer, botRoster, okLoad, placeDrop, applyHeal, chestGift, killAmmo, hurt, maxHit, ranking, weapon, WKEYS, HEALS, WEAPONS, SHIP, PROTECT, RESPAWN, ROUND } from './ffa-rules.js';
import { makeLinks } from './ffa-link.js';

export const MAX = 8;
const TAU = Math.PI * 2, ST = ['ship', 'drop', 'alive', 'dead', 'gone'], HK = ['', 'band', 'shield', 'medi'], PB = 33, HB = 13;
const now = () => performance.now(), cl = (v, a, b) => v < a ? a : v > b ? b : v, r2 = v => Math.round(v * 100) / 100;

/* ---------- Figur ↔ Bytes ---------- */
function put(d, o, p) {
  d.setUint8(o, p.id); d.setUint8(o + 1, ST.indexOf(p.st) | (p.ground ? 8 : 0) | (p.ads ? 16 : 0) | (p.glide ? 32 : 0) | (p.water ? 64 : 0) | (p.reload > 0 ? 128 : 0));
  d.setUint16(o + 2, cl(p.x * 500, 0, 65535)); d.setUint16(o + 4, cl(p.y * 500, 0, 65535)); d.setUint16(o + 6, cl(p.z * 500, 0, 65535));
  d.setInt8(o + 8, cl(p.vx * 8, -127, 127)); d.setInt8(o + 9, cl(p.vy * 4, -127, 127)); d.setInt8(o + 10, cl(p.vz * 8, -127, 127));
  d.setUint16(o + 11, ((p.yaw % TAU + TAU) % TAU) / TAU * 65535); d.setInt16(o + 13, cl(p.pitch, -1.57, 1.57) * 2e4);
  d.setUint8(o + 15, Math.ceil(cl(p.hp, 0, 255))); d.setUint8(o + 16, Math.ceil(cl(p.sh, 0, 255)));
  d.setUint8(o + 17, p.cur | WKEYS.indexOf(p.load[0]) << 1 | WKEYS.indexOf(p.load[1]) << 3 | HK.indexOf(p.healing || '') << 5);
  d.setUint8(o + 18, cl(p.reload * 40, 0, 255)); d.setUint8(o + 19, cl(p.prot * 50, 0, 255)); d.setUint8(o + 20, cl(p.dead * 50, 0, 255)); d.setUint8(o + 21, p.life & 255);
  d.setUint8(o + 22, cl(p.kills, 0, 255)); d.setUint8(o + 23, cl(p.deaths, 0, 255)); d.setUint16(o + 24, cl(p.dmgDone, 0, 65535)); d.setUint8(o + 26, cl(p.healT * 40, 0, 255));
  d.setFloat32(o + 27, p.walk); d.setInt16(o + 31, cl(p.sy, -1.5, 1.5) * 2e4);
}
function get(d, o) {
  const f = d.getUint8(o + 1), g = d.getUint8(o + 17);
  return { id: d.getUint8(o), st: ST[f & 7] || 'gone', ground: !!(f & 8), ads: !!(f & 16), glide: !!(f & 32), water: !!(f & 64), x: d.getUint16(o + 2) / 500, y: d.getUint16(o + 4) / 500, z: d.getUint16(o + 6) / 500,
    vx: d.getInt8(o + 8) / 8, vy: d.getInt8(o + 9) / 4, vz: d.getInt8(o + 10) / 8, yaw: d.getUint16(o + 11) / 65535 * TAU, pitch: d.getInt16(o + 13) / 2e4, hp: d.getUint8(o + 15), sh: d.getUint8(o + 16),
    cur: g & 1, load: [WKEYS[g >> 1 & 3], WKEYS[g >> 3 & 3]], healing: HK[g >> 5 & 3] || null, reload: d.getUint8(o + 18) / 40, prot: d.getUint8(o + 19) / 50, dead: d.getUint8(o + 20) / 50, life: d.getUint8(o + 21),
    kills: d.getUint8(o + 22), deaths: d.getUint8(o + 23), dmgDone: d.getUint16(o + 24), healT: d.getUint8(o + 26) / 40, sy: d.getInt16(o + 31) / 2e4 };
}

/* ---------- Weiche Bewegung: kurz in der Vergangenheit zeigen und zwischen zwei Ständen gleiten ---------- */
const clock = () => ({ off: Infinity, jit: 10 });
function tickClock(c, ts) { const d = now() - ts; if (d < c.off || d - c.off > 3000) { c.off = d; } else c.off += (d - c.off) * .004; c.jit += (Math.min(200, d - c.off) - c.jit) * .05; }
function sample(p, c, gap) {
  const b = p.buf; if (!b?.length || c.off === Infinity) return; const t = now() - c.off - cl(gap * 1.6 + c.jit * 2, 60, 260);
  while (b.length > 2 && b[1].ts <= t) b.shift();
  const a = b[0], n = b[1]; let k = 0, q = a;
  if (n && t > a.ts) { q = n; k = cl((t - a.ts) / (n.ts - a.ts || 1), 0, 1); if (Math.hypot(n.x - a.x, n.y - a.y, n.z - a.z) > 9) k = 1; }
  const m = (u, v) => u + (v - u) * k, dy = (q.yaw - a.yaw + Math.PI * 3) % TAU - Math.PI;
  p.x = m(a.x, q.x); p.y = m(a.y, q.y); p.z = m(a.z, q.z); p.yaw = a.yaw + dy * k; p.pitch = m(a.pitch, q.pitch); p.sy = m(a.sy, q.sy); p.vx = q.vx; p.vy = q.vy; p.vz = q.vz; p.ground = q.ground;
  const e = Math.min(.12, (t - q.ts) / 1000); if (e > 0 && p.st !== 'dead') { p.x += q.vx * e; p.z += q.vz * e; if (!q.ground) p.y += q.vy * e; }      // kurze Aussetzer: weiterlaufen lassen
}

/* ---------- Runde mit Freunden ---------- */
// C: Hilfen aus app.js · W: Map · cb: { lobby(), start(G), lost(), closed(text), pref() → {load, heal} }
export function makeNet(C, W, row, ice, cb) {
  const me = C.me.id, N = { row, G: null, host: null, epoch: 0, round: 0, set: { bots: 3, level: 'medium' }, hello: new Map(), closed: false, quiet: 0 };
  let ch = null, chN = 0, acc = 0, sAcc = 0, clk = clock(), clks = new Map(), lastSnap = 0, oddT = 0, askT = 0, watch = 0, rejoinP = null, links = null;
  const name = uid => C.users.get(uid)?.username || 'Spieler', rpc = async (fn, a) => { const { data, error } = await C.sb.rpc(fn, { p_game: row.id, ...a }); if (error) throw error; return data; };
  const P = uid => N.G?.players.find(p => p.uid === uid), isHost = () => N.G && N.host === me, humans = () => N.G.players.filter(p => p.uid && p.st !== 'gone');
  N.isHost = isHost; N.playing = () => !!N.G && !N.G.over;

  function open() {
    links = N.links = makeLinks({ me, ice, signal: (to, kind, payload) => rpc('ffa_signal', { p_to: to, p_kind: kind, p_payload: payload }), open: uid => { greet(uid); cb.lobby(); }, close: uid => { N.hello.delete(uid); cb.lobby(); }, json, bin });
  }
  const greet = uid => { const m = { t: 'hello', ...cb.pref(), at: N.G && !N.G.over ? 1 : 0 }; if (uid) links.json(uid, m); else links.all(m); if (lobbyHost() === me) { const s = { t: 'set', ...N.set }; if (uid) links.json(uid, s); else links.all(s); } };
  N.greet = () => greet();

  /* ---------- Verbindungsaufbau über Supabase ---------- */
  function listen() {
    if (ch) try { C.sb.removeChannel(ch); } catch {}
    return new Promise(res => {
      const mine = ch = C.sb.channel('ffa-' + row.id.slice(0, 8) + '-' + (++chN)).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ffa_signals', filter: 'to_user=eq.' + me }, p => { if (p.new?.game_id === row.id) links.signal(p.new); });
      setTimeout(res, 5000);
      mine.subscribe(st => { if (mine !== ch || N.closed) return; if (st === 'SUBSCRIBED') { res(); missed(); } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') setTimeout(() => { if (mine === ch && !N.closed) listen(); }, 3000); });
    });
  }
  async function missed() { try { const { data } = await C.sb.from('ffa_signals').select('*').eq('game_id', row.id).eq('to_user', me).gt('id', links.lastId()).order('id', { ascending: true }).limit(200); (data || []).forEach(x => links.signal(x)); } catch {} }
  // Beitreten (auch erneut): erst zuhören, dann eintragen, dann allen anderen eine Verbindung anbieten
  N.join = () => rejoinP ||= (async () => {
    links?.close(); N.hello.clear(); open(); await listen(); if (N.closed) return null;
    const g = await rpc('ffa_join'); if (N.closed) return null; N.update(g); if (g.status !== 'lobby' && g.status !== 'playing') return g;
    for (const u of uuids(g.players)) if (u !== me) links.offer(u);
    cb.lobby(); return g;
  })().finally(() => { rejoinP = null; });
  N.wake = () => { if (N.closed) return; listen(); const others = uuids(N.row.players).filter(u => u !== me); if (others.length && !others.some(u => links.alive(u, 8000))) setTimeout(() => { if (!N.closed && !others.some(u => links.alive(u, 8000))) N.join().catch(() => {}); }, 2500); };
  N.pauseLive = () => { ch = null; };
  // Neue Zeile aus ffa_games
  N.update = g => {
    if (!g || g.id !== row.id || (N.row.updated_at && g.updated_at && new Date(g.updated_at) < new Date(N.row.updated_at))) return; N.row = { ...g, players: uuids(g.players) };
    Promise.all(N.row.players.filter(u => !C.users.has(u)).map(u => C.userOf(u))).then(() => cb.lobby()).catch(() => {});
    if (links) for (const u of links.list()) if (!N.row.players.includes(u)) links.drop(u);
    if (!N.playing() && (g.status === 'done' || g.status === 'cancelled') && !N.closed) { N.leave(true); cb.closed('Die Runde ist vorbei.'); return; }
    if (!N.playing() && !N.row.players.includes(me) && !rejoinP && !N.closed && links) { N.leave(true); cb.closed('Du bist nicht mehr in der Runde.'); return; }
    cb.lobby();
  };
  // Wer den Warteraum leitet: die erste erreichbare Person. null, solange jemand davor noch verbindet.
  const lobbyHost = N.lobbyHost = () => { for (const u of N.row.players) { if (u === me || links.ok(u)) return u; if (links.age(u) < 12000 && now() - joined < 12000) return null; } return me; };
  const joined = now();
  N.state = uid => uid === me || links?.ok(uid) ? 'ok' : links?.has(uid) && links.age(uid) < 25000 ? 'wait' : 'off';
  watch = setInterval(() => {
    if (N.closed || rejoinP) return; cb.lobby();
    // Plätze von Leuten freigeben, deren Gerät seit 30 s nicht erreichbar ist
    if (lobbyHost() === me && now() - joined > 30000) { const g = N.row.players, off = u => { const t = gone.get(u) || 0; if (u === me || links.ok(u)) { gone.delete(u); return false; } if (!t) { gone.set(u, now()); return false; } return now() - t > 30000; }; const u = g.filter(off)[0]; if (u && (g[0] === me || g[0] === u)) { gone.delete(u); rpc('ffa_drop', { p_user: u }).then(N.update).catch(() => {}); } }
  }, 2000);
  const gone = new Map();
  N.change = o => { Object.assign(N.set, o); links.all({ t: 'set', ...N.set }); cb.lobby(); };

  /* ---------- Runde starten ---------- */
  N.start = async () => {
    const g = await rpc('ffa_start'); N.update(g); const ids = [me, ...N.row.players.filter(u => u !== me && links.ok(u))].slice(0, MAX);
    const roster = ids.map(u => { const h = u === me ? cb.pref() : N.hello.get(u) || {}; return { uid: u, name: name(u), load: okLoad(h.load) ? h.load : ['rifle', 'shotgun'], heal: h.heal }; }).concat(botRoster(Math.min(MAX - ids.length, Math.max(N.set.bots, ids.length < 2 ? 1 : 0))));
    begin({ round: g.round, epoch: 1, seed: (Math.random() * 2 ** 32) >>> 0, level: N.set.level, roster, host: me, at: 0 });
    links.all({ t: 'start', ...pack() });
  };
  const pack = () => ({ round: N.round, epoch: N.epoch, seed: N.seed, level: N.G.level, at: r2(N.G.t), chests: N.G.chests.map(c => Math.round(c.open)), roster: N.G.players.map(p => ({ uid: p.uid, name: p.name, load: p.load, heal: p.healKind, bot: p.bot, off: r2(p.off), gone: p.st === 'gone' ? 1 : 0, life: p.life })) });
  function begin(m) {
    N.round = m.round; N.epoch = m.epoch; N.seed = m.seed; N.host = m.host; N.quiet = 0; lastSnap = 0; clk = clock(); clks = new Map(); acc = sAcc = oddT = 0;
    const G = N.G = newGame(W, { roster: m.roster.slice(0, 32), meUid: me, role: m.host === me ? 'host' : 'client', seed: m.seed, level: m.level });
    G.t = +m.at || 0; (m.chests || []).forEach((o, i) => { if (G.chests[i]) G.chests[i].open = +o || 0; });
    m.roster.forEach((r, i) => { const p = G.players[i]; if (!p) return; p.life = r.life || 0; if (r.gone) p.st = 'gone'; else if (G.t > SHIP.time + 1) { p.st = 'dead'; p.dead = 1; } });
    G.players.forEach(p => { p.buf = []; if (p.st === 'dead') { p.x = p.z = 48; p.y = 34; } }); cb.start(G);
  }

  /* ---------- Nachrichten ---------- */
  function json(uid, m) {
    if (m.t === 'hello') {
      N.hello.set(uid, { load: okLoad(m.load) ? m.load : null, heal: HEALS[m.heal] ? m.heal : 'band' }); if (isHost() && !N.G.over && !m.at) admit(uid); cb.lobby();
    } else if (m.t === 'set') { if (lobbyHost() === uid || N.row.players[0] === uid) { N.set = { bots: cl(m.bots | 0, 0, 7), level: ['easy', 'medium', 'hard'].includes(m.level) ? m.level : 'medium' }; cb.lobby(); } }
    else if (m.t === 'start') { if (!Array.isArray(m.roster) || !m.roster.some(r => r?.uid === me) || (N.playing() && m.round === N.round && !(m.epoch > N.epoch))) return; begin({ ...m, host: uid }); }
    else if (m.t === 'ev') { if (N.G && uid === N.host && m.r === N.round && Array.isArray(m.l)) m.l.forEach(event); }
    else if (m.t === 'act') { const p = P(uid); if (isHost() && p && p.net && Array.isArray(m.l)) m.l.forEach(a => act(p, a)); }
    else if (m.t === 'take') { if (N.playing() && m.r === N.round && m.epoch >= N.epoch && uid === N.host) takeOver(m.epoch); }
    else if (m.t === 'bye') { const p = P(uid); if (isHost() && p) leave(p); else if (N.playing() && uid === N.host) N.quiet = 9; }
  }
  // Spielleiter: jemand kommt mitten in der Runde dazu oder zurück
  function admit(uid) {
    const G = N.G; if (G.t > ROUND - 5) return; let p = P(uid); const h = N.hello.get(uid) || {};
    if (!p) {
      const here = G.players.filter(q => q.st !== 'gone'); if (here.length >= MAX) { const b = here.filter(q => q.bot).sort((x, y) => x.kills - y.kills)[0]; if (!b) return; b.st = 'gone'; G.ev.push({ e: 'gone', p: b }); }
      const r = { uid, name: name(uid), load: h.load, heal: h.heal }; p = addPlayer(G, r, G.players.length, me); p.buf = []; if (G.t > SHIP.time - 1) { p.st = 'dead'; p.dead = .3; } G.ev.push({ e: 'join', p, r: { uid, name: p.name, load: p.load, heal: p.healKind } });
    } else if (p.st === 'gone') { p.st = 'dead'; p.dead = .3; p.buf = []; G.ev.push({ e: 'back', p }); }
    p.quiet = 0; if (h.load) p.load = [...h.load]; links.json(uid, { t: 'start', ...pack() });
  }
  function leave(p) { if (p.st === 'gone') return; p.st = 'gone'; p.healing = null; N.G.ev.push({ e: 'gone', p }); }

  // Spielleiter: was ein anderes Gerät getan hat
  const at3 = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a : null;
  function act(p, a) {
    const G = N.G; if (!a || G.over) return;
    if (a.e === 'shot' && WEAPONS[a.w]) { if (p.st === 'gone') return; p.prot = 0; p.shots++; G.ev.push({ e: 'shot', p, w: a.w, ends: ends(a.ends) }); }
    else if (a.e === 'hit') { const q = G.players[a.p], n = Math.round(+a.n); if (!q || q === p || !(n > 0) || (p.st !== 'alive' && !(p.st === 'dead' && p.dead > RESPAWN - .3))) return; p.hits++; hurt(G, q, Math.min(n, Math.max(...p.load.map(maxHit))), p, { head: !!a.head, at: at3(a.at) }); }
    else if (a.e === 'healed' && HEALS[a.kind] && p.st === 'alive') { applyHeal(p, a.kind); G.ev.push({ e: 'healed', p, kind: a.kind }); }
  }
  const ends = l => (Array.isArray(l) ? l : []).slice(0, 8).map(x => ({ at: at3(x[0]) || [0, 0, 0], n: at3(x[1]), b: x[2] | 0 }));
  const packShot = e => e.ends.map(x => [x.at.map(r2), x.n || 0, x.b || 0]);
  // Ereignis → Nachricht. Nur, was die anderen nicht selbst ableiten können.
  function pack1(e) {
    const o = { e: e.e, p: e.p?.id }; if (e.by) o.by = e.by.id;
    switch (e.e) {
      case 'shot': o.w = e.w; o.ends = packShot(e); return o;
      case 'hurt': o.n = e.n; if (e.head) o.head = 1; if (e.at) o.at = e.at.map(r2); if (e.zone) o.zone = 1; if (e.kill) o.kill = 1; return o;
      case 'kill': if (e.head) o.head = 1; if (e.zone) o.zone = 1; o.w = e.w; return o;
      case 'spawn': o.x = r2(e.p.x); o.z = r2(e.p.z); o.yaw = r2(e.p.yaw); o.life = e.p.life; return o;
      case 'chest': o.i = e.i; o.kind = e.kind; return o; case 'healed': o.kind = e.kind; return o;
      case 'join': o.r = e.r; return o; case 'gone': case 'back': return o;
      case 'end': o.rank = e.rank.map(p => [p.id, p.kills, p.deaths, Math.round(p.dmgDone)]); return o;
    }
    return null;
  }
  // Anderes Gerät: Ereignis vom Spielleiter übernehmen und für Grafik, Ton und Anzeigen weiterreichen
  function event(o) {
    const G = N.G, m = G.me; if (!o || G.over) return; if (o.e === 'join') { if (!G.players[o.p] && o.r) { const q = addPlayer(G, o.r, o.p, me); q.buf = []; if (G.t > SHIP.time - 1) { q.st = 'dead'; q.dead = 1; } G.ev.push({ e: 'join', p: q }); } return; }
    if (o.e === 'end') { (o.rank || []).forEach(([i, k, d, s]) => { const q = G.players[i]; if (q) { q.kills = k; q.deaths = d; q.dmgDone = s; } }); G.over = true; G.ev.push({ e: 'end', rank: ranking(G) }); return; }
    const p = G.players[o.p], by = G.players[o.by] || null; if (!p) return; const e = { ...o, p, by };
    if (o.e === 'shot') { if (p === m) return; e.ends = ends(o.ends); e.o = [p.x, p.y + 1.5, p.z]; }
    else if (o.e === 'hurt') { if (by === m) { if (!o.kill) return; e.echo = true; } else if (p === m) m.hp = Math.max(0, m.hp - Math.max(0, o.n - (o.zone ? 0 : m.sh))); }
    else if (o.e === 'kill') { if (by === m && m.st !== 'dead') killAmmo(m); if (p === m) { if (m.st === 'dead') return; die(m); } else p.st = 'dead'; }
    else if (o.e === 'spawn') { if (p === m) { if (o.life === m.life && m.st !== 'dead') return; m.load = [...cb.pref().load]; } placeDrop(p, o.x, o.z, o.yaw); p.life = o.life; p.buf = []; }
    else if (o.e === 'chest') { if (G.chests[o.i]) G.chests[o.i].open = 45; if (p === m && m.st === 'alive') { chestGift(m, o.kind); m.chest = -1; m.open = 0; } }
    else if (o.e === 'healed') { if (p === m) return; }
    else if (o.e === 'gone') p.st = 'gone'; else if (o.e === 'back') { p.st = 'dead'; p.buf = []; } else return;
    G.ev.push(e);
  }
  const die = p => { p.st = 'dead'; p.dead = RESPAWN; p.ads = false; p.healing = null; p.reload = 0; p.vx = p.vy = p.vz = 0; };

  /* ---------- Schnelle Daten ---------- */
  function bin(uid, d) {
    const G = N.G; if (!G || G.over || d.byteLength < HB) { if (!G && d.getUint8(0) === 2) ask(uid); return; }
    const kind = d.getUint8(0), ep = d.getUint16(1), rd = d.getUint8(3), ts = d.getFloat64(4) ; if (rd !== (N.round & 255)) { if (kind === 2) ask(uid); return; }
    if (kind === 1) {
      const p = P(uid); if (!isHost() || !p || !p.net || d.byteLength < HB + PB) return; const s = get(d, HB); if (s.id !== p.id) return; p.quiet = 0; let c = clks.get(uid); if (!c) clks.set(uid, c = clock()); tickClock(c, ts);
      if (p.st === 'gone') { p.st = 'dead'; p.dead = .3; G.ev.push({ e: 'back', p }); return; }
      const newer = s.life - p.life & 255; if (newer && newer > 127) return; if (newer) { p.life = s.life; p.st = s.st; p.buf = []; }      // 127: Zähler läuft nach 255 wieder bei 0 los
      if (s.st === 'dead' && p.st !== 'dead') { p.st = 'dead'; p.dead = RESPAWN; return; } if (p.st === 'dead') { if (okLoad(s.load)) p.load = s.load; return; }
      if (p.st === 'drop' && s.st === 'alive') { p.st = 'alive'; p.prot = PROTECT; G.ev.push({ e: 'land', p }); } else if (p.st === 'ship' && (s.st === 'drop' || s.st === 'alive')) p.st = s.st;
      p.ads = s.ads; p.glide = s.glide; p.water = s.water; p.cur = s.cur; if (okLoad(s.load)) p.load = s.load; p.reload = s.reload; p.healing = s.healing; p.healT = s.healT; keep(p, s, ts);
    } else if (kind === 2) {
      const sid = P(uid)?.id ?? 99; if (ep < N.epoch || (ep === N.epoch && uid !== N.host && sid > (P(N.host)?.id ?? 99))) return;
      if (uid !== N.host || ep > N.epoch) follow(uid, ep); N.quiet = 0; if (ts < lastSnap) return; lastSnap = ts; tickClock(clk, ts);
      const t = d.getUint8(12), n = Math.floor((d.byteLength - HB - 2) / PB), gt = d.getUint16(HB) / 100, df = gt - G.t; G.t += Math.abs(df) > .6 ? df : df * .12;
      for (let i = 0; i < n && i < t; i++) {
        const s = get(d, HB + 2 + i * PB), p = G.players[s.id]; if (!p) { ask(uid); continue; } p.kills = s.kills; p.deaths = s.deaths; p.dmgDone = s.dmgDone;
        if (p === G.me) { mine(p, s); continue; }
        if (s.life !== p.life) { p.life = s.life; p.buf = []; } const was = p.st; p.st = s.st; if (was === 'drop' && s.st === 'alive') G.ev.push({ e: 'land', p });
        p.hp = s.hp; p.sh = s.sh; p.prot = s.prot; p.ads = s.ads; p.glide = s.glide; p.water = s.water; p.cur = s.cur; if (okLoad(s.load)) p.load = s.load; p.reload = s.reload; p.healing = s.healing; p.healT = s.healT; p.dead = s.dead; keep(p, s, ts);
      }
    }
  }
  const keep = (p, s, ts) => { const b = p.buf ||= []; if (b.length && b.at(-1).ts >= ts) return; b.push({ ts, x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, yaw: s.yaw, pitch: s.pitch, ground: s.ground, sy: s.sy }); if (b.length > 30) b.shift(); };
  function ask(uid) { if (now() - askT < 1500) return; askT = now(); links.json(uid, { t: 'hello', ...cb.pref(), at: 0 }); }
  // Eigene Figur: Leben, Kills und Schutz kommen vom Spielleiter, der Rest gehört diesem Gerät
  function mine(p, s) {
    if (s.life === p.life && s.st !== 'dead' && p.st !== 'dead') { p.hp = s.hp; p.sh = s.sh; if (s.st === 'alive' && p.st === 'alive') p.prot = Math.min(p.prot, s.prot); oddT = 0; return; }
    if (s.life === p.life && s.st === 'dead' && p.st === 'dead') { oddT = 0; return; }
    // uneins (Ereignis ging beim Wechsel des Spielleiters verloren): kurz warten, dann angleichen
    if (!oddT) { oddT = now(); return; } if (now() - oddT < 900) return; oddT = 0;
    if (s.st === 'dead' && p.st !== 'dead') event({ e: 'kill', p: p.id }); else if (s.st !== 'dead' && s.life !== p.life) event({ e: 'spawn', p: p.id, x: s.x, z: s.z, yaw: s.yaw, life: s.life });
  }
  function encode(list, kind) {
    const extra = kind === 2 ? 2 : 0, d = new DataView(new ArrayBuffer(HB + extra + list.length * PB)); d.setUint8(0, kind); d.setUint16(1, N.epoch); d.setUint8(3, N.round & 255); d.setFloat64(4, now()); d.setUint8(12, list.length);
    if (extra) d.setUint16(HB, N.G.t * 100); list.forEach((p, i) => put(d, HB + extra + i * PB, p)); return d.buffer;
  }

  /* ---------- Spielleiter wechseln ---------- */
  function takeOver(ep = N.epoch + 1) {
    const G = N.G; if (!G || G.over) return; N.epoch = ep; N.host = me; N.quiet = 0; G.role = 'host'; clks = new Map();
    for (const p of G.players) { if (p === G.me) continue; if (p.bot) { p.net = false; p.ai = null; p.reload = p.cool = 0; p.healing = null; const hp = p.hp, sh = p.sh; if (p.st !== 'dead' && p.st !== 'gone') { p.ammo = p.load.map(k => ({ mag: WEAPONS[k].mag, res: WEAPONS[k].mag * WEAPONS[k].res })); p.hp = hp; p.sh = sh; } } else { p.quiet = 0; p.buf = []; } }
    links.binAll(encode(G.players, 2)); cb.lobby();
  }
  function follow(uid, ep) { const G = N.G; N.host = uid; N.epoch = ep; lastSnap = 0; clk = clock(); G.players.forEach(p => { if (p !== G.me) { p.net = true; p.buf = []; } }); G.role = 'client'; G.out = []; }
  // Spielleiter geht in den Hintergrund: gleich abgeben
  N.handOver = () => { if (!isHost() || N.G.over) return; const q = humans().find(p => p !== N.G.me && links.alive(p.uid, 3000)); if (!q) return; const ep = N.epoch + 1; links.binAll(encode(N.G.players, 2)); links.json(q.uid, { t: 'take', r: N.round, epoch: ep }); N.G.role = 'client'; N.host = q.uid; };

  /* ---------- Einmal pro Bild, vor und nach step() ---------- */
  N.before = (dt, ms) => {
    const G = N.G; for (const p of G.players) {
      if (!p.net || p.st === 'gone') continue; const w = p.walk; if (p.st !== 'dead' && p.st !== 'ship') sample(p, isHost() ? clks.get(p.uid) || clk : clk, isHost() ? 33 : 50);
      if (p.st === 'alive' && p.ground) { p.walk += Math.hypot(p.vx, p.vz) * dt; if (Math.floor(p.walk / 2.2) !== Math.floor(w / 2.2)) G.ev.push({ e: 'step', p }); }
      if (isHost() && p.uid && (p.quiet = (p.quiet || 0) + Math.min(ms, 250) / 1000) > 8) leave(p);
    }
    if (isHost()) return;
    // Spielleiter still? Die Nächsten übernehmen der Reihe nach. Gezählt wird nur Zeit, in der dieses Gerät wirklich lief.
    N.quiet += Math.min(ms, 250) / 1000; const next = humans().filter(p => p.uid !== N.host), rank = next.indexOf(G.me);
    if (rank >= 0 && N.quiet > 2.5 + rank * 1.5) { if (next.length < 2 || next.some(p => p !== G.me && links.alive(p.uid))) takeOver(); else if (N.quiet > 8) { N.quiet = 0; cb.lost(); } }
  };
  N.after = (ev, dt) => {
    const G = N.G; if (isHost()) {
      const l = ev.map(pack1).filter(Boolean); if (l.length) links.all({ t: 'ev', r: N.round, l });
      if ((sAcc += dt) >= .0495 || G.over) { sAcc = Math.min(.02, Math.max(0, sAcc - .05)); links.binAll(encode(G.players, 2)); }
      if (ev.some(e => e.e === 'end')) rpc('ffa_finish', { p_round: N.round, p_rows: ranking(G).map(p => ({ u: p.uid, n: p.name, k: p.kills, d: p.deaths })) }).then(N.update).catch(e => console.warn('ffa_finish', e?.message || e));
    } else {
      const l = ev.filter(e => e.e === 'shot' && e.p === G.me).map(e => ({ e: 'shot', w: e.w, ends: packShot(e) })).concat(G.out.map(o => o.at ? { ...o, at: o.at.map(r2), head: o.head ? 1 : 0 } : o)); G.out = []; if (l.length) links.json(N.host, { t: 'act', l });
      if ((acc += dt) >= .033) { acc = Math.min(.015, acc - .033); links.bin(N.host, encode([G.me], 1)); }
    }
  };
  N.ping = () => isHost() ? 0 : Math.round(links.rtt(N.host));
  N.endRound = () => { N.G = null; greet(); };
  // Verlassen. quietly: die Datenbank weiß es schon
  N.leave = quietly => {
    if (N.closed) return; if (!quietly && links) { if (isHost() && !N.G.over) N.handOver(); links.all({ t: 'bye' }); } N.closed = true; clearInterval(watch); if (ch) try { C.sb.removeChannel(ch); } catch {} ch = null;
    const l = links; setTimeout(() => l?.close(), quietly ? 0 : 400); if (!quietly) rpc('ffa_leave').catch(() => {});
  };
  N.update(row); return N;
}
export const uuids = v => Array.isArray(v) ? v : typeof v === 'string' ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : [];
