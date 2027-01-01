// Free for All Shooter mit Freunden: Runden aus der Datenbank (migration-45.sql), Karte im Chat, Liste offener Runden, Chat-Auswahl.
// Klein und ohne 3D, wird von games.js gleich mitgeladen. Das Spiel selbst (ffa.js, ffa-net.js) lädt erst beim Mitspielen.
let C = null, H = null;                            // Hilfen aus app.js und games.js (btn, fail, openGame)
const GM = new Map(), subs = new Set(), RT = { ch: null, retry: 0, t: null, off: false };
let fetchQ = new Set(), fetchT = null;
export let missing = false;                        // migration-45.sql noch nicht ausgeführt
const mk = (...a) => C.mk(...a), me = () => C.me.id;
const uuids = v => Array.isArray(v) ? v : typeof v === 'string' ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : [];
const isMissing = e => /ffa_|schema cache|PGRST20|Could not find|Funktion fehlt|does not exist/i.test((e?.message || '') + (e?.code || ''));
const name = id => id === me() ? 'Du' : C.users.get(id)?.username || '…';

export function init(ctx, helpers) { C = ctx; H = helpers; subscribe(); setInterval(() => { if (!document.hidden && [...GM.values()].some(g => live(g) !== g._live)) { GM.forEach(g => { g._live = live(g); }); GM.forEach(g => redraw(g.id)); } }, 20000); }
// Läuft die Runde noch? (Liegengebliebene räumt die Datenbank erst beim nächsten Aufruf auf.)
export const live = g => !!g && (g.status === 'lobby' ? Date.now() - Date.parse(g.updated_at) < 30 * 60e3 : g.status === 'playing' && Date.now() - Date.parse(g.started_at) < 10 * 60e3);
export const get = id => GM.get(id);
export const onRow = fn => { subs.add(fn); return () => subs.delete(fn); };
function put(row) {
  if (!row?.id) return null; let res = row.results; if (typeof res === 'string') try { res = JSON.parse(res); } catch { res = []; }
  const g = { ...row, players: uuids(row.players), results: Array.isArray(res) ? res : [] }, cur = GM.get(g.id);
  if (cur && new Date(g.updated_at) < new Date(cur.updated_at)) return cur; g._live = live(g); GM.set(g.id, g); return g;
}
function changed(row) { const g = put(row); if (!g) return; redraw(g.id); subs.forEach(f => f(g)); }
function subscribe() {
  if (RT.ch || RT.off || !C.sb.channel) return;
  const ch = RT.ch = C.sb.channel('ffa').on('postgres_changes', { event: '*', schema: 'public', table: 'ffa_games' }, p => { if (p.new?.id) changed(p.new); });
  ch.subscribe(st => {
    if (ch !== RT.ch) return; if (st === 'SUBSCRIBED') { if (RT.retry) refresh(); RT.retry = 0; }
    else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') { if (RT.retry >= 4) { RT.off = true; return; } clearTimeout(RT.t); RT.t = setTimeout(() => { if (ch === RT.ch) { try { C.sb.removeChannel(ch); } catch {} RT.ch = null; subscribe(); } }, Math.min(30000, 2000 * 2 ** RT.retry++)); }
  });
}
export function pauseLive() { clearTimeout(RT.t); const ch = RT.ch; RT.ch = null; if (ch) try { C.sb.removeChannel(ch); } catch {} }
export function resumeLive() { RT.off = false; RT.retry = 0; subscribe(); refresh(); }
function refresh() { const ids = [...GM.values()].filter(live).map(g => g.id); document.querySelectorAll('.ffa-card-ch[data-ffa]').forEach(s => { if (!GM.has(s.dataset.ffa)) ids.push(s.dataset.ffa); }); ids.forEach(want); }
function want(id) {
  fetchQ.add(id); clearTimeout(fetchT); fetchT = setTimeout(async () => {
    const ids = [...fetchQ]; fetchQ = new Set(); const { data, error } = await C.sb.from('ffa_games').select('*').in('id', ids);
    if (error) { if (isMissing(error)) missing = true; ids.forEach(id => document.querySelectorAll(`.ffa-card-ch[data-ffa="${id}"]`).forEach(s => s.replaceChildren(mk('div', 'gm-load', 'Runde konnte nicht geladen werden.')))); return; }
    (data || []).forEach(changed);
  }, 30);
}
// Offene Runden in meinen Chats. null = nicht eingerichtet
export async function openGames() {
  const { data, error } = await C.sb.from('ffa_games').select('*').in('status', ['lobby', 'playing']).order('updated_at', { ascending: false }).limit(20);
  if (error) { missing = isMissing(error); return missing ? null : []; } missing = false; (data || []).forEach(put); return (data || []).map(r => GM.get(r.id)).filter(live);
}
export const errText = e => isMissing(e) && !/Runde|Chat/.test(e.message || '') ? 'Mit Freunden spielen ist noch nicht eingerichtet (migration-45.sql fehlt).' : e?.message || String(e);
export const roomName = id => { const r = C.rooms().get(id); return r ? C.roomTitle(r) : 'Chat'; };
// Runde in einem Chat eröffnen (oder die laufende finden) → id
export async function create(room) { const { data, error } = await C.sb.rpc('ffa_create', { p_room: room }); if (error) throw error; return data; }
export async function load(id) { const { data, error } = await C.sb.from('ffa_games').select('*').eq('id', id).maybeSingle(); if (error) throw error; return data ? put(data) : null; }

/* ---------- Karte im Chat ---------- */
export function fillCard(slot, m) {
  slot.classList.add('gm-card', 'ffa-card-ch'); slot.dataset.ffa = m.ffa_id; slot.addEventListener('click', ev => ev.stopPropagation());
  const g = GM.get(m.ffa_id); if (g) paint(slot, g); else { slot.replaceChildren(mk('div', 'gm-load', m.body || 'Shooter')); want(m.ffa_id); }
}
function redraw(id) { const g = GM.get(id); if (g) document.querySelectorAll(`.ffa-card-ch[data-ffa="${id}"]`).forEach(s => paint(s, g)); }
function paint(slot, g) {
  const miss = [...g.players, ...(g.results.at(-1)?.rows || []).map(r => r.u)].filter(u => u && !C.users.has(u)); if (miss.length) Promise.all([...new Set(miss)].map(C.userOf)).then(() => paint(slot, GM.get(g.id))).catch(() => {});
  const draw = () => card(slot, g); if (C.keepView && slot.closest('#msgs') && document.body.dataset.tab === 'chats') C.keepView(draw); else draw();
}
function card(slot, g) {
  const on = live(g), n = g.players.length, head = mk('div', 'gm-head'), last = g.results.at(-1), mine = g.players.includes(me());
  head.append(mk('span', 'gm-t', '🎯 Free for All Shooter'), mk('span', 'gm-st' + (on ? ' turn' : ''), !on ? (last ? 'Vorbei' : 'Nicht gespielt') : g.status === 'playing' ? `Runde ${g.round} läuft` : n ? `${n} von 8 im Warteraum` : 'Warteraum')); const parts = [head];
  if (on) {
    const box = mk('div', 'im-pls'); g.players.forEach(id => { const u = C.users.get(id), c = mk('span', 'im-pl'); c.append(u ? C.avatar(u, 'sm') : mk('span', 'avatar sm gm-q', '?'), mk('span', 'gm-pn', name(id))); box.append(c); }); parts.push(box);
  }
  if (last) {
    const w = last.rows[0], l = mk('ol', 'ffa-res'); parts.push(mk('div', 'ffa-win', `🏆 ${w?.u === me() ? 'Du hast' : (w?.u && C.users.get(w.u)?.username || w?.n || '…') + ' hat'} Runde ${last.r} gewonnen`));
    last.rows.slice(0, 3).forEach(r => { const i = mk('li'); i.append(mk('span', null, r.u ? name(r.u) : r.n), mk('b', null, `${r.k} ${r.k === 1 ? 'Kill' : 'Kills'}`)); l.append(i); }); parts.push(l);
  }
  const a = mk('div', 'gm-acts');
  if (!C.isBanned()) { if (on && (mine || n < 8)) a.append(H.btn('gold sm', mine ? 'Zur Runde' : 'Mitspielen', () => H.openGame({ join: g.id }))); else if (!on) a.append(H.btn('ghost', 'Neue Runde', () => H.openGame({ room: g.room_id }))); }
  if (a.childNodes.length) parts.push(a); slot.replaceChildren(...parts);
}
