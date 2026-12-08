/* Flammen 🔥 in Privatchats (migration-35.sql), wie bei Snapchat.
   Ein Tag zählt, wenn beide an dem Tag (deutsche Zeit) geschrieben haben. Sichtbar ab 3 Tagen,
   ⌛ solange heute noch jemand fehlt, ab 100 Tagen 💯.
   Eine Abfrage (my_streaks) beim Start, nach Standby und bei Tageswechsel (höchstens alle 5 Minuten),
   gemerkt in localStorage. Neue Nachrichten rechnet die App selbst dazu. Fehlt die Migration, passiert nichts. */
let C = null;
const ST = { m: new Map(), day: null, at: 0, off: false, busy: null, uid: null, dayTry: 0 };
const KEY = 'streaks-v1';
export const MIN = 3;

export function initStreaks(ctx) { C = ctx; }

// heutiger Tag in deutscher Zeit als 'JJJJ-MM-TT'
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
export const berlinDay = d => fmt.format(d ? new Date(d) : new Date());

function apply(data, at) {
  const before = JSON.stringify([ST.day, [...ST.m]]);
  ST.day = data?.day || null;
  ST.m = new Map(Object.entries(data?.s || {}).map(([k, v]) => [k, { n: Number(v[0]) || 0, t: Number(v[1]) || 0 }]));
  ST.at = at;
  return JSON.stringify([ST.day, [...ST.m]]) !== before;
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ me: ST.uid, day: ST.day, s: Object.fromEntries([...ST.m].map(([k, v]) => [k, [v.n, v.t]])) })); } catch {}
}
export function readCache(uid) {
  ST.uid = uid;
  try { const c = JSON.parse(localStorage.getItem(KEY) || 'null'); if (c && c.me === uid) apply(c, 0); } catch {}
}
export function clearCache() { try { localStorage.removeItem(KEY); } catch {} ST.m.clear(); ST.day = null; ST.at = 0; }

export function load(force) {
  const me = C?.me(); if (!me || ST.off || ST.busy) return ST.busy;
  ST.uid = me.id;
  if (!force && ST.at && Date.now() - ST.at < 5 * 6e4 && ST.day === berlinDay()) return null;
  ST.busy = C.sb.rpc('my_streaks').then(({ data, error }) => {
    if (error) { if (error.code === 'PGRST202' || error.code === '42883' || /my_streaks/.test(error.message || '')) ST.off = true; return; }
    if (!data) return;
    const changed = apply(data, Date.now());
    save();
    if (changed) C.redraw();
  }, () => {}).finally(() => { ST.busy = null; });
  return ST.busy;
}

// Stand für einen Chat: { n: Tage, risk: heute fehlt noch jemand, t } oder null (unter 3 Tagen / neuer Tag noch nicht geladen)
export function info(roomId) {
  const s = ST.m.get(roomId); if (!s) return null;
  if (ST.day !== berlinDay()) {   // neuer Tag: erst neu rechnen lassen (höchstens einmal pro Minute, falls die Geräteuhr falsch geht)
    if (Date.now() - ST.dayTry > 6e4) { ST.dayTry = Date.now(); load(true); }
    return null;
  }
  if (C.blocked?.(roomId)) return null;
  const n = s.n + (s.t === 3 ? 1 : 0);
  if (n < MIN) return null;
  return { n, risk: s.t !== 3, t: s.t };
}

// kleines Abzeichen „12🔥“ (Chatliste, Chat-Kopf)
export function badge(roomId, cls = '') {
  const s = info(roomId); if (!s) return null;
  const e = document.createElement('span');
  e.className = 'streak' + (s.risk ? ' risk' : '') + (s.n >= 100 ? ' hundred' : '') + (cls ? ' ' + cls : '');
  e.textContent = `${s.n}🔥${s.n >= 100 ? '💯' : ''}${s.risk ? '⌛' : ''}`;
  e.title = text(roomId, s);
  e.setAttribute('aria-label', e.title);
  return e;
}
export function text(roomId, s = info(roomId)) {
  if (!s) return '';
  const name = C.otherName(roomId) || 'der anderen Person';
  let t = `${s.n} Tage hintereinander geschrieben`;
  if (s.risk) t += s.t === 1 ? ` · Heute fehlt noch eine Nachricht von ${name}` : s.t === 2 ? ' · Heute fehlt noch eine Nachricht von dir' : ' · Heute habt ihr beide noch nicht geschrieben';
  return t;
}

// neue Nachricht (live oder eigene): heute geschrieben merken
export function onMessage(m) {
  const s = m && ST.m.get(m.room_id); if (!s || !m.user_id) return;
  if (ST.day !== berlinDay(m.created_at || Date.now())) return;
  const bit = m.user_id === ST.uid ? 1 : 2;
  if (s.t & bit) return;
  s.t |= bit; save(); C.redraw();
}

export const _state = () => ({ day: ST.day, m: Object.fromEntries(ST.m), off: ST.off });
