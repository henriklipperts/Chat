// Videoanrufe im Privatchat und in Gruppen (bis 4 Personen).
// - Bild (und auf Wunsch Ton) gehen direkt von Gerät zu Gerät (WebRTC). Supabase vermittelt nur den Verbindungsaufbau:
//   call_signal() legt kleine Nachrichten in call_signals ab, Realtime stellt sie nur der angesprochenen Person zu.
// - Jede Person ist mit jeder anderen verbunden („Mesh“). Wer neu dazukommt, schickt allen, die schon drin sind,
//   ein Angebot (offer). So gibt es nie zwei Angebote gleichzeitig zwischen denselben zwei Geräten.
// - Ton: Jede Verbindung hat von Anfang an einen Platz für den Ton. Der Anruf startet nur mit Kamera; das Mikrofon
//   schaltet man mit dem Mikrofon-Knopf zu (ohne neuen Verbindungsaufbau).
// - Datenbank und Regeln: migration-16.sql. TURN-Zugangsdaten: Edge Function turn-credentials (siehe README).
import * as CFG from './config.js';

let C = null;                           // Hilfen aus app.js
const CARDS = new Map();                // Anruf-id → { call, parts: Map(user → Zeile) }
let MAX = 4;                            // Höchstzahl pro Anruf: call_settings (migration-17.sql), sonst 4 wie in migration-16.sql
const RING_MS = 60000;                  // so lange klingelt es (der Server beendet unbeantwortete Anrufe nach 90 s)
const DEFAULT_ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

// laufender Anruf auf diesem Gerät
const K = {
  id: null, room: null, phase: 'idle',  // idle | starting | joining | in
  peers: new Map(),                     // Person → Peer
  cam: null, mic: null,                 // eigene Spuren (MediaStreamTrack)
  camOn: true, micOn: false, facing: 'user', canFlip: false,
  hb: 0, waitT: 0, tick: 0, since: 0, seen: new Set(), lastSig: 0, chain: Promise.resolve(), wake: null, ice: null,
};
// eingehender Anruf, der gerade klingelt
const R = { id: null, room: null, from: null, timer: 0, audio: null, osc: 0 };
let ch = null, chN = 0, ui = null, iceCache = null, iceFail = false;

export function init(ctx) {
  C = ctx; loadMax();
  // TURN-Zugangsdaten schon vorab holen (gelten 4 Stunden), damit Annehmen/Anrufen nicht darauf warten muss
  setTimeout(() => { if (C?.me) iceServers().catch(() => {}); }, 4000);
}
async function loadMax() {
  try {
    const { data, error } = await C.sb.from('call_settings').select('max_people').maybeSingle();
    if (!error && data?.max_people >= 2) MAX = Number(data.max_people);
  } catch {}
}

/* ---------- Hilfen ---------- */
const mk = (...a) => C.mk(...a);
const me = () => C.me.id;
const room = id => C.rooms().get(id);
const isDm = id => room(id)?.kind === 'dm';
function btn(cls, label, icon, fn) {
  const b = mk('button', cls); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
  if (icon) b.append(C.ico(icon));
  if (fn) b.onclick = ev => { ev.stopPropagation(); fn(ev); };
  return b;
}
function fail(error, fallback) {
  if (C.isBanError(error)) { C.setBanned(true); C.toast('Dein Konto ist gesperrt'); return; }
  C.toast(error?.message || fallback || String(error));
}
const fmtDur = ms => { const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const supported = () => !!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);
function callTitle(rid, fromId) {
  const r = room(rid);
  if (!r) return 'Videoanruf';
  return r.kind === 'dm' ? (C.users.get(fromId)?.username || C.roomTitle(r)) : C.roomTitle(r);
}

/* ---------- ICE-Server (STUN/TURN) ---------- */
// Mit TURN klappt es auch in strengen Netzen (Schule, Mobilfunk). Zugangsdaten holt die Edge Function turn-credentials
// (nur für angemeldete, nicht gesperrte Konten). Ist sie nicht eingerichtet, gibt es nur STUN aus config.js.
// Die Zugangsdaten werden auf dem Gerät gemerkt (3 von 4 Stunden), auch über einen Neustart der App hinweg.
const ICE_KEY = 'ice-v1';
let iceReq = null;
function iceServers() {
  const base = Array.isArray(CFG.ICE_SERVERS) && CFG.ICE_SERVERS.length ? CFG.ICE_SERVERS : DEFAULT_ICE;
  if (!iceCache) try { const c = JSON.parse(localStorage.getItem(ICE_KEY) || 'null'); if (c && c.uid === me() && Array.isArray(c.list)) iceCache = c; } catch {}
  if (iceCache && iceCache.exp > Date.now() && iceCache.uid === me()) return Promise.resolve(iceCache.list);
  const fn = CFG.TURN_FUNCTION;
  if (!fn || iceFail || !C.sb.functions?.invoke) return Promise.resolve(base);
  return iceReq ||= (async () => {
    try {
      const res = await Promise.race([C.sb.functions.invoke(fn, { body: {} }), new Promise(r => setTimeout(() => r({ error: 'timeout' }), 4000))]);
      const list = res?.data?.iceServers;
      if (!res?.error && Array.isArray(list) && list.length) {
        iceCache = { list, exp: Date.now() + 3 * 3600e3, uid: me() };
        try { localStorage.setItem(ICE_KEY, JSON.stringify(iceCache)); } catch {}
        return list;
      }
      iceFail = true;
    } catch { iceFail = true; }
    return base;
  })().finally(() => { iceReq = null; });
}

export const ice = () => iceServers();   // auch für den Shooter (ffa-net.js)

/* ---------- Echtzeit ---------- */
// Eigener Kanal, damit ein Fehler hier (z. B. migration-16.sql noch nicht ausgeführt) den Chat nicht stört.
export function subscribe() {
  if (ch) try { C.sb.removeChannel(ch); } catch {}
  const mine = ch = C.sb.channel('calls-' + (++chN))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'call_signals', filter: 'to_user=eq.' + me() }, p => onSignal(p.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'call_participants' }, p => onPart(p.new?.call_id ? p.new : p.old, p.eventType))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, p => onCallRow(p.new?.id ? p.new : null))
    .subscribe(st => {
      if (mine !== ch) return;
      if (st === 'SUBSCRIBED') { if (K.id) catchUpSignals(); }
      else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') setTimeout(() => { if (mine === ch) subscribe(); }, 15000);
    });
}
// Akku: app.js schließt den Kanal im Hintergrund, aber nie während eines Anrufs oder Klingelns (busy)
export const busy = () => K.phase !== 'idle' || !!R.id;
export function pauseLive() { ch = null; }   // den Kanal selbst schließt app.js (removeAllChannels)
// App kommt aus dem Hintergrund: Verbindung prüfen, Klingeln nachholen, Kamera wieder holen
export function wake() {
  if (!C?.me) return;
  if (!ch || (ch.state && ch.state !== 'joined' && ch.state !== 'joining')) subscribe();
  checkIncoming();
  if (K.id && K.phase === 'in') { beat(); catchUpSignals(); if (K.camOn && (!K.cam || K.cam.readyState === 'ended')) restartCam(); }
  if (C.activeRoom()) refreshBar(C.activeRoom());
}

/* ---------- Daten für Karten und Leiste ---------- */
let fetchQ = new Set(), fetchT = 0;
function want(id) { fetchQ.add(id); clearTimeout(fetchT); fetchT = setTimeout(fetchCalls, 30); }
async function fetchCalls(ids = [...fetchQ]) {
  fetchQ = new Set();
  if (!ids.length) return;
  const [{ data: cs }, { data: ps }] = await Promise.all([
    C.sb.from('calls').select('*').in('id', ids),
    C.sb.from('call_participants').select('*').in('call_id', ids),
  ]);
  (cs || []).forEach(c => CARDS.set(c.id, { call: c, parts: CARDS.get(c.id)?.parts || new Map() }));
  (ps || []).forEach(p => CARDS.get(p.call_id)?.parts.set(p.user_id, p));
  const miss = [...new Set((ps || []).map(p => p.user_id).concat((cs || []).map(c => c.started_by)).filter(u => u && !C.users.has(u)))];
  if (miss.length) await Promise.all(miss.map(u => C.userOf(u).catch(() => {})));
  ids.forEach(redrawCards);
  const rid = C.activeRoom(); if (rid) drawBar(rid);
}
// Läuft der Anruf noch wirklich? (Wer abstürzt, meldet sich nicht mehr; der Server räumt erst beim nächsten Aufruf auf.)
function liveCall(d) {
  if (!d || d.call.status !== 'active') return false;
  const joined = [...d.parts.values()].filter(p => p.state === 'joined');
  if (!joined.length) return false;
  if (K.id === d.call.id) return true;
  if (!d.call.answered_at && Date.now() - new Date(d.call.created_at) > 95000) return false;
  return joined.some(p => Date.now() - new Date(p.seen_at || 0) < 50000);
}
const joinedOf = d => [...d.parts.values()].filter(p => p.state === 'joined').map(p => p.user_id);

/* ---------- Anruf-Karte im Chat ---------- */
export function fillCard(slot, m) {
  slot.classList.add('cl-card'); slot.dataset.call = m.call_id;
  const d = CARDS.get(m.call_id);
  if (!d) { slot.replaceChildren(mk('div', 'cl-load', '📹 Videoanruf')); want(m.call_id); return; }
  drawCard(slot, d);
}
function redrawCards(id) {
  const d = CARDS.get(id); if (!d) return;
  document.querySelectorAll(`.cl-card[data-call="${id}"]`).forEach(s => drawCard(s, d));
}
function drawCard(slot, d) {
  const c = d.call, mine = c.started_by === me(), my = d.parts.get(me());
  const live = liveCall(d), joined = joinedOf(d), inIt = K.id === c.id;
  let title, sub = '', cls = '', action = null;
  if (live) {
    title = 'Videoanruf läuft';
    sub = c.answered_at ? `${joined.length} dabei` : 'Klingelt…';
    if (inIt) action = ['Zum Anruf', () => showUi()];
    else if (joined.length >= MAX) { sub = `Voll (${MAX} von ${MAX})`; action = null; }
    else action = ['Beitreten', () => join(c.id, c.room_id)];
    cls = 'live';
  } else {
    const dur = c.answered_at && c.ended_at ? fmtDur(new Date(c.ended_at) - new Date(c.answered_at)) : '';
    const wasIn = !!my?.joined_at;
    if (mine && !c.answered_at) { title = 'Videoanruf'; sub = isDm(c.room_id) ? 'Nicht angenommen' : 'Niemand ist beigetreten'; }
    else if (!wasIn && my?.state === 'declined') { title = 'Abgelehnter Videoanruf'; cls = 'miss'; }
    else if (!wasIn && !mine) { title = 'Verpasster Videoanruf'; cls = 'miss'; sub = dur ? 'Dauer ' + dur : ''; }
    else { title = 'Videoanruf'; sub = dur ? 'Dauer ' + dur : 'Beendet'; }
    if (!C.isBanned()) action = [isDm(c.room_id) ? 'Zurückrufen' : 'Neu anrufen', () => start(c.room_id)];
  }
  const ic = mk('div', 'cl-ic ' + cls); ic.append(C.ico(cls === 'miss' ? 'videooff' : 'video'));
  const txt = mk('div', 'cl-txt'); txt.append(mk('b', null, title));
  if (sub) txt.append(mk('small', null, sub));
  const row = mk('div', 'cl-row'); row.append(ic, txt);
  slot.replaceChildren(row);
  if (live && joined.length) {
    const av = mk('div', 'cl-avs');
    joined.slice(0, MAX).forEach(u => av.append(C.avatar(C.users.get(u), 'sm')));
    slot.append(av);
  }
  if (action && !(C.isBanned() && live)) {
    const b = mk('button', 'cl-btn' + (live ? ' go' : ''), action[0]); b.type = 'button';
    b.onclick = ev => { ev.stopPropagation(); action[1](); };
    slot.append(b);
  }
}

/* ---------- Leiste „Anruf läuft“ über dem Chat ---------- */
export async function refreshBar(rid) {
  drawBar(rid);
  const { data } = await C.sb.from('calls').select('id').eq('room_id', rid).eq('status', 'active');
  if (data?.length) await fetchCalls(data.map(x => x.id));
  if (C.activeRoom() === rid) drawBar(rid);
}
function drawBar(rid) {
  const bar = document.getElementById('callbar'); if (!bar) return;
  const d = [...CARDS.values()].find(x => x.call.room_id === rid && liveCall(x));
  if (!d || rid !== C.activeRoom()) { bar.classList.add('hidden'); bar.replaceChildren(); return; }
  const n = joinedOf(d).length, inIt = K.id === d.call.id, full = !inIt && n >= MAX;
  bar.replaceChildren();
  const dot = mk('span', 'cb-dot'); bar.append(C.ico('video'), dot);
  bar.append(mk('span', 'grow', inIt ? 'Du bist im Videoanruf' : `Videoanruf läuft · ${n} dabei`));
  const go = (label, txt, fn) => { const b = btn('cb-go', label, null, fn); b.textContent = txt; bar.append(b); };
  if (inIt) go('Zum Anruf', 'Öffnen', () => showUi());
  else if (full) bar.append(mk('span', 'cb-full', 'Voll'));
  else if (!C.isBanned()) go('Videoanruf beitreten', 'Beitreten', () => join(d.call.id, rid));
  bar.classList.remove('hidden');
}

/* ---------- Echtzeit-Ereignisse ---------- */
function onCallRow(row) {
  if (!row) return;
  const d = CARDS.get(row.id);
  if (d) d.call = { ...d.call, ...row }; else CARDS.set(row.id, { call: row, parts: new Map() });
  if (row.status === 'ended') {
    if (R.id === row.id) stopRing(true);
    if (K.id === row.id) endLocal(endReason(row.id));
  }
  redrawCards(row.id);
  if (C.activeRoom() === row.room_id) drawBar(row.room_id);
  if (!d) want(row.id);
}
function endReason(id) {
  const d = CARDS.get(id);
  if (d && isDm(d.call.room_id)) {
    const other = [...d.parts.values()].find(p => p.user_id !== me());
    if (other?.state === 'declined') return `${C.users.get(other.user_id)?.username || 'Die andere Person'} hat abgelehnt`;
  }
  return 'Anruf beendet';
}
function onPart(row, type) {
  if (!row?.call_id) return;
  let d = CARDS.get(row.call_id);
  if (!d) { want(row.call_id); }
  else if (type === 'DELETE') d.parts.delete(row.user_id);
  else d.parts.set(row.user_id, { ...(d.parts.get(row.user_id) || {}), ...row });
  if (row.user_id === me()) {
    if (type === 'INSERT' && row.state === 'invited') maybeRing(row.call_id);
    else if (R.id === row.call_id && row.state !== 'invited') stopRing(false);   // anderes Gerät hat angenommen/abgelehnt
    if (K.id === row.call_id && row.state !== 'joined' && K.phase === 'in') endLocal('Anruf beendet');
  } else if (K.id === row.call_id) {
    if (row.state === 'left') { dropPeer(row.user_id); render(); }
    else if (row.state === 'declined' && isDm(K.room)) endLocal(`${C.users.get(row.user_id)?.username || 'Die andere Person'} hat abgelehnt`);
    else if (row.state === 'joined') render();
  }
  if (d) { redrawCards(row.call_id); if (C.activeRoom() === d.call.room_id) drawBar(d.call.room_id); }
}

/* ---------- Eingehender Anruf: Klingeln ---------- */
export async function checkIncoming() {
  if (!C?.me || R.id || K.id) return;
  const { data: ps, error } = await C.sb.from('call_participants').select('call_id,state').eq('user_id', me()).eq('state', 'invited');
  if (error || !ps?.length) return;
  for (const p of ps) { if (await maybeRing(p.call_id)) break; }
}
async function maybeRing(callId) {
  if (R.id || C.isBanned()) return false;
  if (K.id) { if (K.id !== callId) C.toast('Ein weiterer Anruf kommt rein'); return false; }
  const { data: c } = await C.sb.from('calls').select('*').eq('id', callId).maybeSingle();
  if (!c || c.status !== 'active' || c.started_by === me()) return false;
  const age = Date.now() - new Date(c.created_at).getTime();
  if (age > RING_MS) return false;
  if (!room(c.room_id)) await C.reloadRooms?.();
  if (!room(c.room_id)) return false;
  if (c.started_by && !C.users.has(c.started_by)) await C.userOf(c.started_by).catch(() => {});
  if (R.id || K.id) return false;
  R.id = c.id; R.room = c.room_id; R.from = c.started_by;
  CARDS.set(c.id, { call: c, parts: CARDS.get(c.id)?.parts || new Map() });
  R.timer = setTimeout(() => { if (R.id === c.id) stopRing(true); }, RING_MS - age);
  drawRing();
  ringTone(true);
  return true;
}
function stopRing(missed) {
  const was = R.id, rid = R.room;
  clearTimeout(R.timer); R.id = null; R.room = null; R.from = null;
  ringTone(false);
  if (ui?.classList.contains('ring')) closeUi();
  if (missed && was) C.toast('Verpasster Videoanruf');
  if (was && rid === C.activeRoom()) drawBar(rid);
}
function ringTone(on) {
  clearInterval(R.osc); R.osc = 0;
  try { navigator.vibrate?.(on ? [400, 200, 400] : 0); } catch {}
  if (!on) { try { R.audio?.close(); } catch {} R.audio = null; return; }
  try {
    const ac = R.audio = new (window.AudioContext || window.webkitAudioContext)();
    const ring = () => {
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      [0, 0.45].forEach(t0 => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = t0 ? 660 : 880; o.connect(g); g.connect(ac.destination);
        const t = ac.currentTime + t0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.03); g.gain.linearRampToValueAtTime(0, t + 0.38);
        o.start(t); o.stop(t + 0.4);
      });
      try { navigator.vibrate?.([400, 200, 400]); } catch {}
    };
    ring(); R.osc = setInterval(ring, 2500);
  } catch {}
}
async function accept() {
  const id = R.id, rid = R.room; if (!id) return;
  clearTimeout(R.timer); R.id = null; ringTone(false);
  await join(id, rid);
}
async function decline() {
  const id = R.id; if (!id) return;
  stopRing(false);
  const { error } = await C.sb.rpc('call_decline', { p_call: id });
  if (error) fail(error);
}

/* ---------- Anruf starten / beitreten ---------- */
export async function start(roomId) {
  if (!supported()) return C.toast('Dein Browser kann keine Videoanrufe');
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  if (K.id || K.phase !== 'idle') { if (K.room === roomId) showUi(); else C.toast('Du bist schon in einem Anruf'); return; }
  if (R.id) stopRing(false);
  K.phase = 'starting'; K.room = roomId; K.outgoing = true;
  openUi(); render();
  const media = getCam();          // Kamera-Abfrage sofort (noch im Tipp), parallel zum Anlegen des Anrufs
  iceServers().catch(() => {});    // TURN-Daten ebenfalls schon jetzt
  const { data: id, error } = await C.sb.rpc('call_start', { p_room: roomId });
  await media;
  if (error || !id) { cleanup(); return fail(error, 'Anruf konnte nicht gestartet werden'); }
  if (K.phase !== 'starting') { C.sb.rpc('call_leave', { p_call: id }); return; }   // inzwischen abgebrochen
  await enter(id, roomId);
}
export async function join(callId, roomId) {
  if (!supported()) return C.toast('Dein Browser kann keine Videoanrufe');
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  if (K.id === callId) return showUi();
  if (K.id || K.phase !== 'idle') return C.toast('Du bist schon in einem Anruf');
  if (R.id && R.id !== callId) stopRing(false); else if (R.id) { clearTimeout(R.timer); R.id = null; ringTone(false); }
  K.phase = 'joining'; K.room = roomId; K.outgoing = false;
  openUi(); render();
  // Schneller: Kamera, TURN-Daten und Beitreten laufen gleichzeitig. Kommt das Kamerabild erst später,
  // wird es in die schon laufenden Verbindungen eingesetzt (ohne neuen Verbindungsaufbau).
  getCam();
  await enter(callId, roomId);
}
async function enter(callId, roomId) {
  if (K.phase === 'idle') return;   // inzwischen aufgelegt
  K.id = callId; K.room = roomId; K.phase = 'joining'; render();
  loadMax();
  const [ice, res] = await Promise.all([iceServers(), C.sb.rpc('call_join', { p_call: callId })]);
  if (K.id !== callId) return;
  if (res.error) { cleanup(); return fail(res.error, 'Beitreten fehlgeschlagen'); }
  if (res.data == null) { cleanup(); C.toast('Der Anruf ist schon vorbei'); want(callId); return; }
  K.ice = ice; K.phase = 'in'; K.since = Date.now(); K.seen = new Set(); K.lastSig = 0;
  const others = Array.isArray(res.data) ? res.data : String(res.data).replace(/[{}]/g, '').split(',').filter(Boolean);
  await Promise.all(others.filter(u => !C.users.has(u)).map(u => C.userOf(u).catch(() => {})));
  clearInterval(K.hb); K.hb = setInterval(beat, 10000);
  clearInterval(K.tick); K.tick = setInterval(tickUi, 1000);
  holdScreen(true);
  // Niemand nimmt ab: nach 60 s auflegen
  clearTimeout(K.waitT);
  if (!others.length) K.waitT = setTimeout(() => { if (K.id === callId && !K.peers.size) { hangup(); C.toast(isDm(roomId) ? 'Keine Antwort' : 'Niemand ist beigetreten'); } }, RING_MS);
  for (const u of others) offerTo(u);
  want(callId);
  loadChat();
  render();
  drawBar(roomId);
}
async function beat() {
  if (!K.id || K.phase !== 'in') return;
  const id = K.id;
  const { data, error } = await C.sb.rpc('call_heartbeat', { p_call: id });
  if (K.id !== id) return;
  if (!error && data === false) endLocal(C.isBanned() ? 'Dein Konto ist gesperrt' : 'Anruf beendet');
}
export function hangup() {
  const id = K.id;
  if (id) C.sb.rpc('call_leave', { p_call: id }).then(({ error }) => { if (error) console.warn('call_leave', error.message); });
  cleanup();
  if (id) want(id);
}
function endLocal(msg) { if (!K.id && K.phase === 'idle') return; const id = K.id; cleanup(); if (msg) C.toast(msg); if (id) want(id); }
function cleanup() {
  clearInterval(K.hb); clearInterval(K.tick); clearTimeout(K.waitT); stopStats(); clearTimeout(viewT);
  K.peers.forEach(p => closePeer(p)); K.peers.clear();
  [K.cam, K.mic].forEach(t => { try { t?.stop(); } catch {} });
  const rid = K.room;
  Object.assign(K, { id: null, room: null, phase: 'idle', cam: null, mic: null, camOn: true, micOn: false, ice: null, outgoing: false, chain: Promise.resolve() });
  holdScreen(false);
  resetChat();
  closeUi();
  if (rid && rid === C.activeRoom()) drawBar(rid);
}
addEventListener('pagehide', () => { if (K.id) try { C.sb.rpc('call_leave', { p_call: K.id }); } catch {} });

/* ---------- Kamera und Mikrofon ---------- */
async function getCam() {
  if (K.cam && K.cam.readyState === 'live') return K.cam;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: K.facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } });
    if (K.phase === 'idle') { s.getTracks().forEach(t => t.stop()); return null; }
    K.cam = s.getVideoTracks()[0]; K.camOn = true;
    if (K.peers.size) { setVideo(K.cam).then(() => { sendState(); tuneAll(); }); }
    K.cam.onended = () => { if (K.phase !== 'idle' && !document.hidden && K.camOn) restartCam(); };
    navigator.mediaDevices.enumerateDevices?.().then(ds => { K.canFlip = ds.filter(d => d.kind === 'videoinput').length > 1; render(); }).catch(() => {});
  } catch (e) {
    K.cam = null; K.camOn = false;
    C.toast(e?.name === 'NotAllowedError' ? 'Kamera nicht erlaubt: Du bist ohne Bild dabei' : 'Keine Kamera gefunden: Du bist ohne Bild dabei');
  }
  render();
  return K.cam;
}
async function setVideo(track) {
  await Promise.all([...K.peers.values()].map(p => p.vs?.replaceTrack(track).catch(() => {})));
}
async function toggleCam() {
  if (K.camOn) {
    K.camOn = false; const t = K.cam; K.cam = null;
    await setVideo(null); try { t?.stop(); } catch {}
  } else {
    K.camOn = true; render();
    const t = await getCam();
    if (!t) { K.camOn = false; render(); return; }
    await setVideo(t);
  }
  sendState(); render();
}
async function restartCam() {
  const old = K.cam; K.cam = null; try { old?.stop(); } catch {}
  const t = await getCam(); if (t) await setVideo(t); render();
}
async function flipCam() {
  K.facing = K.facing === 'user' ? 'environment' : 'user';
  if (!K.camOn) return render();
  await restartCam();   // erst die alte Kamera aus (iPhone kann nicht zwei gleichzeitig)
}
async function toggleMic() {
  if (!K.mic || K.mic.readyState === 'ended') {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (K.phase === 'idle') { s.getTracks().forEach(t => t.stop()); return; }
      K.mic = s.getAudioTracks()[0]; K.micOn = true;
      await Promise.all([...K.peers.values()].map(p => p.as?.replaceTrack(K.mic).catch(() => {})));
    } catch (e) { C.toast(e?.name === 'NotAllowedError' ? 'Mikrofon nicht erlaubt' : 'Kein Mikrofon gefunden'); return; }
  } else { K.micOn = !K.micOn; K.mic.enabled = K.micOn; }
  sendState(); render();
}
// Bildschirm anlassen (Handy sperrt sonst und die Kamera geht aus)
async function holdScreen(on) {
  try {
    if (on && 'wakeLock' in navigator && !K.wake) { K.wake = await navigator.wakeLock.request('screen'); K.wake.addEventListener?.('release', () => { K.wake = null; }); }
    if (!on && K.wake) { await K.wake.release(); K.wake = null; }
  } catch { K.wake = null; }
}
document.addEventListener('visibilitychange', () => {
  if (K.phase !== 'in') return;
  pushView();   // App im Hintergrund: die anderen schicken kein Bild, bis man wieder hinsieht
  if (!document.hidden) { holdScreen(true); wake(); }
});

/* ---------- Verbindungen (eine pro andere Person) ---------- */
// Schneller Aufbau: ein gemeinsamer Transportweg für Bild und Ton (max-bundle, weniger Kandidaten zu prüfen),
// die ersten Verbindungskandidaten gehen nach 30 ms raus (danach gesammelt alle 120 ms), die Antwort wird gesendet,
// ohne auf die Bestätigung zu warten. Video bevorzugt H.264, wenn das Gerät es in Hardware kann (iPhone, iPad, Mac,
// die meisten Android-Handys): spart viel Rechenleistung und Akku gegenüber VP8 in Software.
function newPeer(uid, offerer) {
  const old = K.peers.get(uid); if (old) closePeer(old);
  const pc = new RTCPeerConnection({ iceServers: K.ice || DEFAULT_ICE, bundlePolicy: 'max-bundle' });
  const p = { uid, pc, offerer, stream: new MediaStream(), pend: [], iceOut: [], iceT: 0, iceN: 0, vs: null, as: null,
    st: { cam: true, mic: false, view: true, h: 0 }, restarts: 0, discT: 0, lastRestart: 0, video: null, tile: null,
    lvl: 0, good: 0, weak: false, applied: '', sent: '', inb: null };
  pc.onicecandidate = e => {
    if (!e.candidate) return;
    p.iceOut.push(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate);
    if (!p.iceT) p.iceT = setTimeout(() => flushIce(p), p.iceN ? 120 : 30);
  };
  pc.ontrack = e => {
    if (!p.stream.getTracks().includes(e.track)) p.stream.addTrack(e.track);
    e.track.onmute = () => render(); e.track.onunmute = () => render();
    render();
  };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (K.peers.get(uid) !== p) return;
    clearTimeout(p.discT); p.discT = 0;
    if (s === 'connected') { clearTimeout(K.waitT); p.restarts = 0; tuneAll(); sendStateTo(uid, true); startStats(); }
    // Netz weg oder gewechselt: nach 3 s neu verbinden (ICE-Neustart), nicht erst wenn der Browser aufgibt
    if (s === 'disconnected') p.discT = setTimeout(() => reconnect(p), 3000);
    if (s === 'failed') reconnect(p);
    render();
  };
  K.peers.set(uid, p);
  render();
  return p;
}
function closePeer(p) { clearTimeout(p.iceT); clearTimeout(p.discT); try { p.pc.close(); } catch {} }
function dropPeer(uid) { const p = K.peers.get(uid); if (p) { closePeer(p); K.peers.delete(uid); tuneAll(); } }
async function send(to, kind, payload) {
  if (!K.id) return;
  const { error } = await C.sb.rpc('call_signal', { p_call: K.id, p_to: to, p_kind: kind, p_payload: payload });
  if (error && C.isBanError(error)) { C.setBanned(true); endLocal('Dein Konto ist gesperrt'); }
  else if (error) console.warn('call_signal', kind, error.message);
}
function flushIce(p) { p.iceT = 0; if (!p.iceOut.length) return; const c = p.iceOut; p.iceOut = []; p.iceN++; send(p.uid, 'ice', { c }); }
// H.264 nach vorne, wenn dieses Gerät es sparsam (Hardware) kodieren kann. Nur die Reihenfolge ändert sich:
// kann die Gegenseite kein H.264, einigen sich beide wie bisher auf VP8.
let h264Hw = null;
async function hwH264() {
  if (h264Hw !== null) return h264Hw;
  h264Hw = false;
  try {
    const info = await navigator.mediaCapabilities?.encodingInfo?.({ type: 'webrtc', video: { contentType: 'video/H264', width: 640, height: 480, bitrate: 600000, framerate: 24 } });
    h264Hw = !!(info?.supported && info.powerEfficient);
  } catch {}
  return h264Hw;
}
async function preferCodecs(t) {
  try {
    if (!t?.setCodecPreferences || !window.RTCRtpReceiver?.getCapabilities || !(await hwH264())) return;
    const cs = RTCRtpReceiver.getCapabilities('video')?.codecs || [];
    const h = cs.filter(c => /h264/i.test(c.mimeType)); if (!h.length) return;
    t.setCodecPreferences([...h, ...cs.filter(c => !/h264/i.test(c.mimeType))]);
  } catch {}
}
async function offerTo(uid) {
  const p = newPeer(uid, true);
  const tv = p.pc.addTransceiver(K.cam || 'video', { direction: 'sendrecv' });
  const ta = p.pc.addTransceiver(K.mic && K.micOn ? K.mic : 'audio', { direction: 'sendrecv' });
  p.vs = tv.sender; p.as = ta.sender;
  if (!K.cam) p.vs.replaceTrack(null).catch(() => {});
  await preferCodecs(tv);
  const o = await p.pc.createOffer();
  await p.pc.setLocalDescription(o);
  await send(uid, 'offer', { type: o.type, sdp: o.sdp });
}
async function restartIce(p) {
  if (K.peers.get(p.uid) !== p || p.pc.signalingState !== 'stable' || Date.now() - p.lastRestart < 2000) return;
  p.lastRestart = Date.now();
  try {
    const o = await p.pc.createOffer({ iceRestart: true });
    await p.pc.setLocalDescription(o);
    await send(p.uid, 'offer', { type: o.type, sdp: o.sdp, restart: true });
  } catch (e) { console.warn('ice restart', e); }
}
// Neu verbinden: wer das Angebot gemacht hat, startet ICE neu; die andere Seite bittet darum (rs im Status).
// Bis zu 4 Versuche, nach erfolgreicher Verbindung wieder von vorn.
function reconnect(p, force) {
  if (K.peers.get(p.uid) !== p || K.phase !== 'in') return;
  if (!force && p.restarts >= 4) return;
  p.restarts++;
  if (p.offerer) restartIce(p); else send(p.uid, 'state', { ...myState(p), rs: 1 });
  clearTimeout(p.discT);
  p.discT = setTimeout(() => { const s = p.pc.connectionState; if (s === 'disconnected' || s === 'failed') reconnect(p); }, 6000);
}
// Netzwechsel (WLAN ↔ Mobilfunk): alle Verbindungen gleich neu aushandeln, statt auf den Abbruch zu warten
function netChanged() { if (K.phase === 'in') K.peers.forEach(p => reconnect(p, true)); }
addEventListener('online', netChanged);
try { navigator.connection?.addEventListener?.('change', netChanged); } catch {}
function onSignal(row) {
  if (!row || row.to_user !== me() || !K.id || row.call_id !== K.id || K.phase !== 'in') return;
  if (K.seen.has(row.id)) return;
  K.seen.add(row.id); K.lastSig = Math.max(K.lastSig, Number(row.id) || 0);
  K.chain = K.chain.then(() => handle(row)).catch(e => console.warn('Signal', row.kind, e));
}
async function catchUpSignals() {
  if (!K.id || K.phase !== 'in') return;
  const id = K.id;
  const { data } = await C.sb.from('call_signals').select('*').eq('call_id', id).eq('to_user', me()).gt('id', K.lastSig).order('id', { ascending: true });
  if (K.id === id) (data || []).forEach(onSignal);
}
async function handle(row) {
  const from = row.from_user, pl = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload || {};
  if (!C.users.has(from)) await C.userOf(from).catch(() => {});
  let p = K.peers.get(from);
  if (row.kind === 'offer') {
    if (!p || !pl.restart) p = newPeer(from, false);
    await p.pc.setRemoteDescription({ type: 'offer', sdp: pl.sdp });
    if (!pl.restart) {
      for (const t of p.pc.getTransceivers()) {
        const kind = t.receiver.track?.kind;
        t.direction = 'sendrecv';
        if (kind === 'video') { p.vs = t.sender; await t.sender.replaceTrack(K.cam || null); await preferCodecs(t); }
        else if (kind === 'audio') { p.as = t.sender; await t.sender.replaceTrack(K.mic && K.micOn ? K.mic : null); }
      }
    }
    const a = await p.pc.createAnswer();
    await p.pc.setLocalDescription(a);
    send(from, 'answer', { type: a.type, sdp: a.sdp });   // nicht warten: Kandidaten, die vorher ankommen, merkt sich die Gegenseite
    await addPending(p);
  } else if (row.kind === 'answer') {
    if (!p || p.pc.signalingState !== 'have-local-offer') return;
    await p.pc.setRemoteDescription({ type: 'answer', sdp: pl.sdp });
    await addPending(p);
  } else if (row.kind === 'ice') {
    const list = Array.isArray(pl.c) ? pl.c : [];
    if (!p) return;
    if (!p.pc.remoteDescription) { p.pend.push(...list); return; }
    for (const c of list) await p.pc.addIceCandidate(c).catch(() => {});
  } else if (row.kind === 'state') {
    if (!p) return;
    p.st = { cam: pl.cam !== false, mic: !!pl.mic, view: pl.view !== false, h: Math.max(0, Number(pl.h) || 0) };
    if (pl.rs && p.offerer) restartIce(p);   // Gegenseite bittet um Neuverbindung
    tune(p);
    render();
  }
}
async function addPending(p) { const l = p.pend; p.pend = []; for (const c of l) await p.pc.addIceCandidate(c).catch(() => {}); }

/* ---------- Was ich von der Gegenseite brauche ---------- */
// Mit dem Status schickt jedes Gerät, ob es das Bild gerade zeigt (view) und wie hoch die Kachel ist (h, in Pixeln).
// Die Gegenseite schickt dann nur so viel: verkleinerter oder versteckter Anruf = kein Bild (spart Upload, Rechenleistung
// und Akku auf beiden Seiten), kleine Kachel in der Gruppe = kleinere Auflösung. Ältere App-Fassungen ignorieren das.
const viewing = () => !!ui && !ui.classList.contains('hidden') && !ui.classList.contains('ring') && !document.hidden;
function wantH(p) {
  const h = p.tile?.isConnected ? p.tile.clientHeight * Math.min(2, window.devicePixelRatio || 1) : 0;
  if (!h) return 0;
  return [180, 270, 360, 540, 720].find(x => x >= h * 0.9) || 0;   // in Stufen, damit nicht jede Kleinigkeit ein Signal auslöst
}
const myState = p => ({ cam: K.camOn && !!K.cam, mic: K.micOn, view: viewing(), h: wantH(p) });
function sendStateTo(uid, force) {
  const p = K.peers.get(uid); if (!p) return;
  const st = myState(p), key = JSON.stringify(st);
  if (!force && key === p.sent) return;
  p.sent = key; send(uid, 'state', st);
}
function sendState() { K.peers.forEach((p, uid) => { if (p.pc.connectionState === 'connected') sendStateTo(uid); }); }
let viewT = 0;
function pushView() { clearTimeout(viewT); viewT = setTimeout(sendState, 300); }
addEventListener('resize', () => { if (K.phase === 'in') pushView(); });

/* ---------- Qualität: je nach Personenzahl, Netz und Gerät ---------- */
// Bei mehreren Personen schickt jedes Gerät mehrere Bilder: dann weniger Datenrate, ab 4 Gegenstellen auch
// halbe Auflösung und weniger Bilder pro Sekunde (spart Upload, Rechenleistung und Akku)
export function qualityFor(n) {
  if (n <= 1) return { maxBitrate: 900000, scale: 1, fps: 30 };
  if (n === 2) return { maxBitrate: 500000, scale: 1, fps: 24 };
  if (n === 3) return { maxBitrate: 350000, scale: 1, fps: 20 };
  if (n <= 5) return { maxBitrate: 220000, scale: 2, fps: 15 };
  return { maxBitrate: 150000, scale: 2, fps: 12 };
}
// Stufe 0–3 je Verbindung aus der Messung (Paketverlust, Bandbreite, ausgelastete CPU): jede Stufe weniger Datenrate,
// weniger Bilder pro Sekunde und ab Stufe 2 kleinere Auflösung. Ton hat immer Vorrang vor dem Bild.
const LVL = [{ br: 1, fps: 30, sc: 1 }, { br: 0.65, fps: 20, sc: 1 }, { br: 0.45, fps: 15, sc: 1.5 }, { br: 0.3, fps: 10, sc: 2 }];
export function paramsFor(n, lvl = 0, wantHeight = 0, camHeight = 480, view = true) {
  const q = qualityFor(n), L = LVL[Math.max(0, Math.min(3, lvl))];
  let scale = q.scale * L.sc;
  if (wantHeight > 0 && camHeight > wantHeight) scale = Math.max(scale, camHeight / wantHeight);
  return { active: view, maxBitrate: Math.round(q.maxBitrate * L.br), maxFramerate: Math.min(q.fps, L.fps), scaleResolutionDownBy: Math.round(Math.max(1, Math.min(8, scale)) * 4) / 4 };
}
function tune(p) {
  try {
    const s = p.vs; if (!s?.getParameters) return;
    const camH = K.cam?.getSettings?.().height || 480;
    const want = paramsFor(K.peers.size, p.lvl, p.st.h, camH, p.st.view !== false), key = JSON.stringify(want);
    if (key !== p.applied) {
      const prm = s.getParameters(); if (!prm.encodings?.length) return;
      Object.assign(prm.encodings[0], want, { priority: 'medium', networkPriority: 'medium' });
      prm.degradationPreference = 'balanced';
      s.setParameters(prm).then(() => { p.applied = key; }, () => { delete prm.degradationPreference; s.setParameters(prm).then(() => { p.applied = key; }, () => {}); });
    }
    const a = p.as;
    if (a?.getParameters && !p.audioTuned) {
      const prm = a.getParameters();
      if (prm.encodings?.length) { Object.assign(prm.encodings[0], { priority: 'high', networkPriority: 'high' }); a.setParameters(prm).then(() => { p.audioTuned = true; }, () => {}); }
    }
  } catch {}
}
function tuneAll() { K.peers.forEach(tune); }
// Alle 3 s messen (getStats) und die Stufe anpassen: schnell runter, langsam wieder hoch (nach ~12 s guter Werte)
let statsT = 0;
function startStats() { if (!statsT) statsT = setInterval(checkStats, 3000); }
function stopStats() { clearInterval(statsT); statsT = 0; }
async function checkStats() {
  if (K.phase !== 'in' || !K.peers.size) return;
  for (const p of K.peers.values()) {
    if (p.pc.connectionState !== 'connected') continue;
    let out = null, rin = null, pair = null, inb = null;
    try {
      (await p.pc.getStats()).forEach(r => {
        if (r.type === 'outbound-rtp' && r.kind === 'video') out = r;
        else if (r.type === 'remote-inbound-rtp' && r.kind === 'video') rin = r;
        else if (r.type === 'inbound-rtp' && r.kind === 'video') inb = r;
        else if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r;
      });
    } catch { continue; }
    if (K.peers.get(p.uid) !== p) continue;
    const loss = rin?.fractionLost ?? 0, rtt = rin?.roundTripTime ?? pair?.currentRoundTripTime ?? 0;
    const why = out?.qualityLimitationReason || 'none';
    const sending = out && p.st.view !== false && K.cam && K.camOn;
    if (sending && (loss > 0.08 || why === 'bandwidth' || why === 'cpu' || rtt > 0.7)) { if (p.lvl < 3) p.lvl++; p.good = 0; }
    else if (sending && loss < 0.03 && why === 'none' && ++p.good >= 4) { if (p.lvl > 0) p.lvl--; p.good = 0; }
    // Empfang: hohe Verluste beim Bild der anderen Person → Hinweis an der Kachel
    let inLoss = 0;
    if (inb && p.inb) { const lost = (inb.packetsLost || 0) - (p.inb.packetsLost || 0), got = (inb.packetsReceived || 0) - (p.inb.packetsReceived || 0); inLoss = lost + got > 0 ? lost / (lost + got) : 0; }
    p.inb = inb;
    const weak = p.lvl >= 2 || inLoss > 0.08;
    if (weak !== p.weak) { p.weak = weak; render(); }
    tune(p);
  }
}

/* ---------- Oberfläche ---------- */
function openUi() {
  if (!ui) {
    ui = mk('div', 'callv'); ui.id = 'callv';
    ui.setAttribute('role', 'dialog'); ui.setAttribute('aria-modal', 'true'); ui.setAttribute('aria-label', 'Videoanruf');
    document.body.append(ui);
  }
  ui.className = 'callv'; ui.classList.remove('hidden', 'mini');
  document.body.classList.add('in-call');
}
function closeUi() {
  if (!ui) return;
  T.el = null; T.open = false;
  cancelAnimationFrame(drawRaf); clearTimeout(drawT); drawRaf = 0;
  ui.querySelectorAll('video').forEach(v => { v.srcObject = null; });
  ui.remove(); ui = null; document.body.classList.remove('in-call');
  selfVideo = null; V.grid = V.self = null;
  K.peers.forEach(p => { p.video = null; p.tile = null; });
}
export function showUi() { if (K.phase !== 'idle') { openUi(); render(); pushView(); } }
function minimize() {
  // Anruf läuft weiter, die Leiste über dem Chat führt zurück. Die anderen schicken solange kein Bild (spart Akku).
  if (!ui) return; ui.classList.add('hidden'); document.body.classList.remove('in-call');
  ui.querySelectorAll('video').forEach(v => v.pause());
  pushView();
  if (K.room && C.activeRoom() !== K.room) C.openRoom(K.room); else { drawBar(K.room); C.markRead?.(K.room); }
  T.unread = 0;   // was im Seitenchat neu war, steht jetzt sichtbar im Chat
}

function drawRing() {
  openUi(); ui.classList.add('ring');
  const r = room(R.room), from = C.users.get(R.from);
  const box = mk('div', 'cv-ring');
  const av = r?.kind === 'group' ? C.roomAvatar(r, 'xl') : C.avatar(from, 'xl');
  const pulse = mk('div', 'cv-pulse'); pulse.append(av);
  box.append(pulse, mk('h2', 'cv-name', callTitle(R.room, R.from)));
  box.append(mk('p', 'cv-what', r?.kind === 'group' ? `${from?.username || 'Jemand'} startet einen Videoanruf` : 'Videoanruf…'));
  box.append(mk('p', 'cv-note', 'Du startest mit Kamera und ohne Ton. Dein Mikrofon kannst du im Anruf einschalten.'));
  const acts = mk('div', 'cv-ring-acts');
  const no = mk('div', 'cv-act'); no.append(btn('cv-b red big', 'Ablehnen', 'hangup', decline), mk('span', null, 'Ablehnen'));
  const yes = mk('div', 'cv-act'); yes.append(btn('cv-b green big', 'Annehmen', 'video', accept), mk('span', null, 'Annehmen'));
  acts.append(no, yes);
  box.append(acts);
  ui.replaceChildren(box);
  setTimeout(() => yes.querySelector('button')?.focus(), 50);
}

function tickUi() {
  if (document.hidden) return;   // niemand sieht hin: nichts zeichnen
  const t = ui?.querySelector('.cv-time'); if (!t) return;
  t.textContent = K.peers.size ? fmtDur(Date.now() - K.since) : statusText();
}
function statusText() {
  if (K.phase === 'starting') return 'Anruf wird gestartet…';
  if (K.phase === 'joining') return 'Verbinde…';
  if (!K.peers.size) return isDm(K.room) ? 'Klingelt…' : 'Warte auf andere…';
  return '';
}
function videoEl(stream, mine) {
  const v = mk('video', mine ? 'cv-v me' + (K.facing === 'user' ? ' mirror' : '') : 'cv-v');
  v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.muted = !!mine;
  v.srcObject = stream;
  const go = () => v.play().catch(() => { if (!v.muted) { v.muted = true; v.play().catch(() => {}); C.toast('Tippe auf das Bild, um den Ton zu hören'); v.onclick = () => { v.muted = false; v.play().catch(() => {}); }; } });
  go();
  return v;
}
// Kacheln bleiben bestehen: Das Video-Element einer Person wird nie neu angelegt oder aus dem Dokument genommen
// (das hielt das Video an und ließ es neu starten). Geändert werden nur die Beschriftungen darüber.
function tileFor(p) {
  const u = C.users.get(p.uid);
  if (!p.tile) {
    p.tile = mk('div', 'cv-tile'); p.tile.dataset.uid = p.uid;
    p.video = videoEl(p.stream, false);
    p.tile.append(p.video);
  } else if (p.video.srcObject !== p.stream) p.video.srcObject = p.stream;
  const t = p.tile;
  const vt = p.stream.getVideoTracks()[0];
  const hasVideo = vt && vt.readyState === 'live' && !vt.muted && p.st.cam;
  const st = p.pc.connectionState;
  const over = [];
  if (!hasVideo) { const ph = mk('div', 'cv-ph'); ph.append(C.avatar(u, 'xl')); if (!p.st.cam && st === 'connected') ph.append(mk('small', null, 'Kamera aus')); over.push(ph); }
  const lab = mk('div', 'cv-lab');
  if (!p.st.mic) { const mi = C.ico('micoff'); mi.setAttribute('aria-label', 'Ton aus'); lab.append(mi); }
  lab.append(mk('span', null, u?.username || '…'));
  if (p.weak && st === 'connected') lab.append(mk('span', 'cv-weak', 'Schwaches Netz'));
  over.push(lab);
  if (st !== 'connected') over.push(mk('div', 'cv-conn', st === 'failed' ? 'Verbindung fehlgeschlagen' : st === 'disconnected' ? 'Verbindung unterbrochen…' : 'Verbinde…'));
  // Video ist das erste Kind; alles danach wird ersetzt
  while (t.lastChild && t.lastChild !== p.video) t.lastChild.remove();
  if (t.firstChild !== p.video) t.prepend(p.video);
  t.append(...over);
  return t;
}
let selfVideo = null, drawRaf = 0, drawT = 0;
const V = { grid: null, self: null };
// Mehrere Änderungen kurz hintereinander (Spuren, Verbindungsstatus, Status der anderen) = einmal zeichnen pro Bild
function render() {
  if (drawRaf) return;
  drawRaf = requestAnimationFrame(draw); drawT = setTimeout(draw, 200);
}
function draw() {
  cancelAnimationFrame(drawRaf); clearTimeout(drawT); drawRaf = 0;
  if (!ui || ui.classList.contains('ring') || K.phase === 'idle') return;
  const n = K.peers.size;
  ui.classList.toggle('alone', !n);
  ui.classList.toggle('chat-open', T.open);
  const top = mk('header', 'cv-top');
  top.append(btn('cv-min', 'Verkleinern (Anruf läuft weiter)', 'chevd', minimize));
  const tt = mk('div', 'cv-tt'); tt.append(mk('b', null, callTitle(K.room, room(K.room)?.kind === 'dm' ? (C.rooms().get(K.room)?.members || []).find(x => x !== me()) : null)), mk('span', 'cv-time', n ? fmtDur(Date.now() - K.since) : statusText()));
  top.append(tt, mk('span', 'cv-count', n ? `${n + 1}/${MAX}` : ''));
  const grid = V.grid ||= mk('div', 'cv-grid');
  grid.dataset.n = String(Math.max(1, n));
  let tiles;
  if (n) tiles = [...K.peers.values()].map(tileFor);
  else {
    const w = mk('div', 'cv-wait'); const r = room(K.room);
    const other = r?.kind === 'dm' ? C.users.get(r.members.find(x => x !== me())) : null;
    w.append(r?.kind === 'group' ? C.roomAvatar(r, 'xl') : C.avatar(other, 'xl'), mk('p', null, statusText()));
    tiles = [w];
  }
  // nur ändern, was sich geändert hat: Wer geht, wird entfernt, wer dazukommt, angehängt (laufende Videos bleiben unberührt)
  [...grid.children].forEach(el => { if (!tiles.includes(el)) el.remove(); });
  tiles.forEach((t, i) => { if (grid.children[i] !== t) grid.insertBefore(t, grid.children[i] || null); });
  // eigenes Bild: groß, solange niemand da ist, sonst klein in der Ecke
  const self = V.self ||= mk('div', 'cv-self');
  const camOn = !!(K.cam && K.camOn);
  self.className = 'cv-self' + (camOn ? '' : ' off');
  if (camOn) {
    if (!selfVideo || selfVideo.srcObject?.getVideoTracks()[0] !== K.cam) selfVideo = videoEl(new MediaStream([K.cam]), true);
    selfVideo.classList.toggle('mirror', K.facing === 'user');
    if (self.firstChild !== selfVideo || self.children.length !== 1) self.replaceChildren(selfVideo);
  } else { selfVideo = null; const ph = mk('div', 'cv-ph'); ph.append(C.avatar(C.users.get(me()), n ? 'sm' : 'xl')); self.replaceChildren(ph); }
  const bar = mk('footer', 'cv-bar');
  const cam = btn('cv-b' + (K.camOn ? '' : ' off'), K.camOn ? 'Kamera ausschalten' : 'Kamera einschalten', K.camOn ? 'video' : 'videooff', toggleCam);
  cam.setAttribute('aria-pressed', String(!K.camOn));
  const mic = btn('cv-b' + (K.micOn ? '' : ' off'), K.micOn ? 'Mikrofon ausschalten' : 'Mikrofon einschalten', K.micOn ? 'mic' : 'micoff', toggleMic);
  mic.setAttribute('aria-pressed', String(!K.micOn));
  bar.append(cam, mic);
  if (K.canFlip) bar.append(btn('cv-b', 'Kamera wechseln', 'flip', flipCam));
  bar.append(chatBtn());
  bar.append(btn('cv-b red', 'Auflegen', 'hangup', hangup));
  let hint = null;
  if (isIOS() && !n) hint = mk('p', 'cv-hint', 'iPhone/iPad: Lass die App offen und den Bildschirm an, sonst stoppt die Kamera.');
  else if (n >= 4 && !ui.dataset.bigHint) { ui.dataset.bigHint = '1'; hint = mk('p', 'cv-hint fade', `${n + 1} Personen: Jedes Gerät schickt sein Bild an alle. Die Bildqualität passt sich automatisch an; auf älteren Handys kann es ruckeln.`); }
  else if (!K.micOn && n && !ui.dataset.micHint) { ui.dataset.micHint = '1'; hint = mk('p', 'cv-hint fade', 'Ton ist aus. Tippe auf das Mikrofon, um ihn einzuschalten.'); }
  // Kacheln und eigenes Bild bleiben im Dokument; Kopf- und Fußleiste werden ersetzt
  if (grid.parentNode !== ui || self.parentNode !== ui) ui.replaceChildren(...[grid, self, top, bar, T.el].filter(Boolean));
  else { ui.querySelector(':scope > .cv-top')?.replaceWith(top); ui.querySelector(':scope > .cv-bar')?.replaceWith(bar); }
  if (hint) { ui.querySelector(':scope > .cv-hint:not(.fade)')?.remove(); ui.append(hint); }
  else if (!(isIOS() && !n)) ui.querySelector(':scope > .cv-hint:not(.fade)')?.remove();
  // Videos, die (z. B. beim ersten Einhängen) angehalten wurden, wieder starten; verkleinert bleibt alles angehalten
  if (!ui.classList.contains('hidden')) ui.querySelectorAll('video').forEach(v => { if (v.paused) v.play().catch(() => {}); });
  if (n) pushView();
}

/* ---------- Seitenchat im Anruf ----------
   Was man im Anruf schreibt, ist eine ganz normale Nachricht im Chat dieses Anrufs (Henrik, 2026-12-17): sie bleibt danach
   im Verlauf, Melden, Admin und Push funktionieren wie immer, und es braucht keine eigene Tabelle. Der Seitenchat zeigt die
   Nachrichten seit Beginn des Anrufs (auch wer später beitritt, sieht, was vorher geschrieben wurde). Neue Nachrichten kommen
   über app.js (ingest → onMessage). Zu: Knopf mit Zähler und kurze Vorschau über dem Bild. Breit: Spalte rechts, schmal: Blatt von unten. */
const T = { open: false, list: [], unread: 0, loaded: null, el: null, peekT: 0, sending: false };
const CHAT_MAX = 2000;   // wie messages.body (migration-2.sql)
function resetChat() { clearTimeout(T.peekT); Object.assign(T, { open: false, list: [], unread: 0, loaded: null, el: null, peekT: 0 }); }
const sameMsg = (a, b) => String(a.id) === String(b.id) || (!!a.client_id && a.client_id === b.client_id);
// Nachricht übernehmen; false = war schon da (nur aktualisiert)
function addChatMsg(m) {
  if (!m || m.call_id || m.room_id && m.room_id !== K.room) return false;
  const i = T.list.findIndex(x => sameMsg(x, m));
  if (i >= 0) { T.list[i] = { ...T.list[i], ...m, _st: m._st || null }; return false; }
  T.list.push(m);
  T.list.sort((a, b) => (a.created_at > b.created_at ? 1 : a.created_at < b.created_at ? -1 : 0));
  if (T.list.length > 200) T.list.splice(0, T.list.length - 200);
  return true;
}
async function loadChat() {
  const id = K.id, rid = K.room; if (!id || T.loaded === id) return;
  T.loaded = id;
  let from = CARDS.get(id)?.call.created_at;
  if (!from) { const { data } = await C.sb.from('calls').select('created_at').eq('id', id).maybeSingle(); from = data?.created_at; }
  if (!from || K.id !== id) return;
  const { data, error } = await C.sb.from('messages').select('id,room_id,user_id,body,created_at,media_type,media,call_id,client_id,sound_id')
    .eq('room_id', rid).gt('created_at', from).order('created_at', { ascending: false }).limit(80);
  if (error || K.id !== id) return;
  const miss = [...new Set((data || []).map(m => m.user_id).filter(u => u && !C.users.has(u)))];
  if (miss.length) await Promise.all(miss.map(u => C.userOf(u).catch(() => {})));
  (data || []).reverse().forEach(addChatMsg);
  drawChat();
}
// Aus app.js für jede neue Nachricht. Antwort: 'open' = im offenen Seitenchat gelesen, 'shown' = Vorschau im Anruf gezeigt
// (dann kein Piepen und keine Mitteilung), sonst nichts.
export function onMessage(m) {
  if (!K.id || K.phase !== 'in' || m.room_id !== K.room || m.call_id) return;
  const fresh = addChatMsg(m);
  const shown = !!ui && !ui.classList.contains('hidden') && !ui.classList.contains('ring');
  if (!fresh || m.user_id === me() || !shown) { drawChat(); return; }   // verkleinert: man sieht den Chat selbst
  if (T.open && !document.hidden) { drawChat(true); return 'open'; }
  T.unread++;
  drawChat(); chatBadge();
  if (document.hidden) return;   // App im Hintergrund: normale Mitteilung
  peek(m); return 'shown';
}
function chatBtn() {
  const b = btn('cv-b cv-chatb' + (T.open ? ' on' : ''), T.open ? 'Chat schließen' : 'Chat öffnen', 'chat', () => setChat(!T.open));
  b.setAttribute('aria-expanded', String(T.open));
  const n = mk('span', 'cv-badge' + (T.unread && !T.open ? '' : ' hidden'), T.unread > 99 ? '99+' : String(T.unread));
  n.setAttribute('aria-hidden', 'true');
  b.append(n);
  if (T.unread && !T.open) b.setAttribute('aria-label', `Chat öffnen, ${T.unread} neue ${T.unread === 1 ? 'Nachricht' : 'Nachrichten'}`);
  return b;
}
function chatBadge() { const b = ui?.querySelector('.cv-bar .cv-chatb'); if (b) b.replaceWith(chatBtn()); }
function setChat(open) {
  if (!ui) return;
  T.open = open;
  ui.querySelector(':scope > .cv-peek')?.remove(); clearTimeout(T.peekT);
  if (open) { T.unread = 0; if (K.room) C.markRead?.(K.room); }
  ui.classList.toggle('chat-open', open);
  drawChat(true);
  chatBadge();
  if (open) setTimeout(() => { if (!matchMedia('(pointer:coarse)').matches) T.el?.querySelector('.cvc-in')?.focus(); }, 60);
  else T.el?.querySelector('.cvc-in')?.blur();
  pushView();   // Kacheln werden kleiner/größer: passende Bildgröße anfordern
}
const nameOf = id => id === me() ? 'Du' : (C.users.get(id)?.username || '…');
const timeOf = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
function chatText(m) {
  if (m.body && !m.media_type) return C.richText ? C.richText(m.body) : document.createTextNode(m.body);
  return document.createTextNode(C.previewText ? C.previewText(m) : (m.body || 'Nachricht'));
}
// Panel bauen bzw. Liste neu zeichnen (das Eingabefeld bleibt dabei erhalten, samt Entwurf und Fokus)
function drawChat(toEnd) {
  if (!ui || K.phase === 'idle') return;
  if (!T.el) {
    const el = T.el = mk('aside', 'cv-chat'); el.setAttribute('aria-label', 'Chat im Anruf');
    const head = mk('header', 'cvc-head');
    const tt = mk('div', 'cvc-tt'); tt.append(mk('b', null, 'Chat'), mk('small', null, 'Bleibt auch danach im Chat'));
    head.append(tt, btn('cvc-x', 'Chat schließen', 'close', () => setChat(false)));
    const list = mk('div', 'cvc-list'); list.setAttribute('role', 'log'); list.setAttribute('aria-live', 'polite');
    const form = mk('form', 'cvc-form');
    const inp = mk('textarea', 'cvc-in'); inp.rows = 1; inp.maxLength = CHAT_MAX; inp.placeholder = 'Nachricht…'; inp.setAttribute('aria-label', 'Nachricht schreiben');
    inp.setAttribute('enterkeyhint', 'send');
    const fit = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 110) + 'px'; form.classList.toggle('has-text', !!inp.value.trim()); };
    inp.addEventListener('input', fit);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    const send = btn('cvc-send', 'Senden', 'send'); send.type = 'submit';
    form.append(inp, send);
    form.onsubmit = e => { e.preventDefault(); const v = inp.value.trim(); if (!v) return; inp.value = ''; fit(); sendChat(v); };
    if (C.isBanned()) { inp.disabled = true; inp.placeholder = 'Dein Konto ist gesperrt'; send.disabled = true; }
    el.append(head, list, form);
    if (ui.lastChild !== el) ui.append(el);
  } else if (T.el.parentNode !== ui) ui.append(T.el);
  const list = T.el.querySelector('.cvc-list');
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  const grp = room(K.room)?.kind === 'group';
  const out = [];
  if (!T.list.length) out.push(mk('p', 'cvc-empty', 'Noch keine Nachrichten. Was du hier schreibst, steht danach auch ganz normal im Chat.'));
  let prev = null;
  for (const m of T.list) {
    const mine = m.user_id === me();
    const row = mk('div', 'cvc-m' + (mine ? ' me' : '') + (m._st ? ' ' + m._st : ''));
    if (grp && !mine && prev?.user_id !== m.user_id) { const nm = mk('b', 'cvc-name', nameOf(m.user_id)); const u = C.users.get(m.user_id); if (u?.color != null) nm.style.setProperty('--h', u.color); row.append(nm); }
    const bub = mk('div', 'cvc-bub'); bub.append(chatText(m));
    const meta = mk('small', 'cvc-meta', m._st === 'failed' ? 'Nicht gesendet · Tippen zum Wiederholen' : m._st === 'sending' ? 'Wird gesendet…' : timeOf(m.created_at));
    row.append(bub, meta);
    if (m._st === 'failed') { row.tabIndex = 0; row.setAttribute('role', 'button'); row.onclick = () => retryChat(m); row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); retryChat(m); } }; }
    out.push(row); prev = m;
  }
  list.replaceChildren(...out);
  if (toEnd || atEnd) list.scrollTop = list.scrollHeight;
}
async function sendChat(body) {
  if (!K.id || !K.room) return;
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  const cid = crypto.randomUUID();
  const t = { id: 'tmp-' + cid, client_id: cid, room_id: K.room, user_id: me(), body, created_at: new Date().toISOString(), _st: 'sending' };
  addChatMsg(t); drawChat(true);
  await deliverChat(t);
}
async function deliverChat(t) {
  const rid = t.room_id;
  try {
    const m = await C.sendText(rid, t.body, t.client_id);
    if (K.room !== rid) return;
    const i = T.list.findIndex(x => x.client_id === t.client_id);
    if (i >= 0) T.list[i] = { ...m, _st: null };
    T.list.sort((a, b) => (a.created_at > b.created_at ? 1 : a.created_at < b.created_at ? -1 : 0));
  } catch (e) {
    t._st = 'failed';
    const i = T.list.findIndex(x => x.client_id === t.client_id); if (i >= 0) T.list[i]._st = 'failed';
    if (C.isBanError(e)) { C.setBanned(true); C.toast('Dein Konto ist gesperrt'); }
    else C.toast(navigator.onLine === false ? 'Keine Verbindung: Nachricht nicht gesendet' : 'Nicht gesendet: ' + (e?.message || e));
  }
  drawChat();
}
function retryChat(m) {
  const t = T.list.find(x => x.client_id === m.client_id); if (!t || t._st !== 'failed') return;
  t._st = 'sending'; drawChat(); deliverChat(t);
}
// Kurze Vorschau über dem Bild, wenn der Chat zu ist (Tippen öffnet ihn)
function peek(m) {
  if (!ui || ui.classList.contains('hidden')) return;
  ui.querySelector(':scope > .cv-peek')?.remove(); clearTimeout(T.peekT);
  const p = mk('button', 'cv-peek'); p.type = 'button';
  p.setAttribute('aria-label', `Neue Nachricht von ${nameOf(m.user_id)}: Chat öffnen`);
  const u = C.users.get(m.user_id);
  p.append(C.avatar(u, 'sm'));
  const tx = mk('span', 'cvp-tx'); tx.append(mk('b', null, nameOf(m.user_id)), mk('span', null, m.body && !m.media_type ? m.body : (C.previewText?.(m) || 'Nachricht')));
  p.append(tx);
  p.onclick = ev => { ev.stopPropagation(); setChat(true); };
  ui.append(p);
  T.peekT = setTimeout(() => p.remove(), 3500);
}
