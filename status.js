// Status wie bei WhatsApp (migration-37.sql): Text auf Farbe oder ein Foto, 24 Stunden sichtbar.
// - Leiste „Status“ oben in der Chatliste (app.js renderRoomsNow → strip(box)): „Mein Status“ mit ＋, dann alle anderen,
//   farbiger Ring = Neues, grauer Ring = schon gesehen.
// - Ansehen im Vollbild: Balken oben, Tippen rechts/links = weiter/zurück, Gedrückthalten = Pause.
//   Eigene Status: wer sie gesehen hat. Fremde: Antwort als Privatnachricht (mit Zitat „Status“).
// - Posten: Text (Farbe, Schrift) oder Foto, stark verkleinert (Supabase-Freikontingent).
// - Kein Live-Kanal: neu geladen beim Start, beim Zurückkommen in die App und alle 2 Minuten, solange sie offen ist.
// - Aufräumen: höchstens stündlich status_cleanup() und die abgelaufenen Fotos aus dem Speicher löschen.

let C = null;
const F = { items: [], policy: 'all', at: 0, off: false, busy: null, me: null };
const LS = 'status-v1';
const BUCKET = 'status';
const REFRESH_MS = 120e3;

// Hintergründe für Text-Status (Index = bg in der Datenbank, 0-15 erlaubt). Erste Farbe dient als Zitat-Farbe im Chat.
export const BGS = [
  ['#5b5bf0', '#8e54e9'], ['#ff512f', '#dd2476'], ['#11998e', '#38ef7d'], ['#f7971e', '#ffd200'],
  ['#2193b0', '#6dd5ed'], ['#c94b4b', '#4b134f'], ['#0f2027', '#2c5364'], ['#ee0979', '#ff6a00'],
  ['#3a1c71', '#d76d77'], ['#00b09b', '#96c93d'], ['#434343', '#000000'], ['#f953c6', '#b91d73'],
];
const FONTS = ['var(--font)', 'Georgia,"Times New Roman",serif', '"Marker Felt","Comic Sans MS","Chalkboard SE",cursive', 'ui-monospace,"SF Mono",Menlo,monospace'];
const bgCss = i => { const [a, b] = BGS[i] || BGS[0]; return `linear-gradient(160deg,${a},${b})`; };

let cssP = null;
function loadCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="status.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'status.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

/* ---------- Daten ---------- */
const meId = () => C?.me()?.id;
const live = () => { const now = Date.now(); return F.items.filter(s => new Date(s.expires_at).getTime() > now); };
function groups() {
  const m = new Map();
  live().forEach(s => { if (!m.has(s.user_id)) m.set(s.user_id, []); m.get(s.user_id).push(s); });
  m.forEach(l => l.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)));
  return m;
}
// Andere: zuerst mit Neuem, darin der neueste Status zuerst
function others() {
  const g = groups(), me = meId();
  return [...g.entries()].filter(([u]) => u !== me)
    .map(([u, l]) => ({ u, l, unseen: l.some(s => !s.seen), last: new Date(l[l.length - 1].created_at).getTime() }))
    .sort((a, b) => (b.unseen - a.unseen) || (b.last - a.last));
}
function saveCache() {
  try { localStorage.setItem(LS, JSON.stringify({ me: meId(), items: F.items, policy: F.policy })); } catch {}
}
function readCache() {
  try { const c = JSON.parse(localStorage.getItem(LS) || 'null'); if (c && c.me === meId()) { F.items = c.items || []; F.policy = c.policy || 'all'; } } catch {}
}
const missing = e => e && (e.code === 'PGRST202' || e.code === '42883' || /status_feed|function .* does not exist/i.test(e.message || ''));

export function load(force) {
  if (!C || F.off || !meId()) return Promise.resolve();
  if (F.busy) return F.busy;
  if (!force && Date.now() - F.at < 30e3) return Promise.resolve();
  F.busy = C.sb.rpc('status_feed').then(({ data, error }) => {
    if (error) { if (missing(error)) { F.off = true; F.items = []; C.renderRooms(); } return; }
    const before = JSON.stringify(F.items) + F.policy;
    F.items = Array.isArray(data?.items) ? data.items : []; F.policy = data?.policy || 'all'; F.at = Date.now();
    const ids = [...new Set(F.items.map(s => s.user_id))].filter(id => !C.users().has(id));
    if (ids.length) Promise.all(ids.map(id => C.userOf(id))).then(() => C.renderRooms()).catch(() => {});
    saveCache();
    if (JSON.stringify(F.items) + F.policy !== before) C.renderRooms();
  }, () => {}).finally(() => { F.busy = null; });
  return F.busy;
}

// Abgelaufene Status und ihre Fotos löschen (höchstens stündlich je Gerät)
async function cleanup() {
  const k = 'status-clean:' + meId(), last = +(localStorage.getItem(k) || 0);
  if (Date.now() - last < 36e5) return;
  try { localStorage.setItem(k, String(Date.now())); } catch {}
  const { data, error } = await C.sb.rpc('status_cleanup');
  if (error || !Array.isArray(data) || !data.length) return;
  for (let i = 0; i < data.length; i += 50) await C.sb.storage.from(BUCKET).remove(data.slice(i, i + 50)).catch?.(() => {});
}

let timer = 0;
export function init(ctx) {
  C = ctx;
  if (F.me !== meId()) { F.me = meId(); F.items = []; F.at = 0; F.off = false; readCache(); }
  loadCss();
  load(true).then(() => { if (!F.off) setTimeout(() => cleanup().catch(() => {}), 4000); });
  if (!timer) {
    timer = setInterval(() => { if (!document.hidden && !V.el) load(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - F.at > 60e3) load(true); });
  }
}
export const available = () => !!C && !F.off;

/* ---------- Leiste in der Chatliste ---------- */
function ring(list, me) {
  const n = Math.max(1, list.length), R = 29, L = 2 * Math.PI * R, gap = n > 1 ? Math.min(6, L / n / 3) : 0;
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64'); svg.setAttribute('class', 'st-svg'); svg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < n; i++) {
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '32'); c.setAttribute('cy', '32'); c.setAttribute('r', String(R));
    c.setAttribute('stroke-dasharray', `${L / n - gap} ${L - L / n + gap}`);
    c.setAttribute('stroke-dashoffset', String(-(i * L / n) - gap / 2));
    c.setAttribute('class', !list.length ? 'none' : (me || list[i]?.seen) ? 'seen' : 'new');
    svg.append(c);
  }
  return svg;
}
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60e3));
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.floor(m / 60); return `vor ${h} Std.`;
}
export function strip(box) {
  if (!C || F.off || !meId()) return;
  const g = groups(), mine = g.get(meId()) || [], oth = others();
  const w = C.mk('div', 'st'); w.append(C.mk('div', 'sect', 'Status'));
  const row = C.mk('div', 'st-row'); row.setAttribute('role', 'list');
  // Mein Status
  const b = C.mk('button', 'st-u st-me'); b.type = 'button'; b.setAttribute('role', 'listitem');
  const av = C.mk('div', 'st-av'); av.append(ring(mine, true), C.avatar(C.myProfile() || { username: '?' }));
  const plus = C.mk('span', 'st-plus', '+'); plus.title = 'Neuer Status'; av.append(plus);
  b.append(av, C.mk('span', 'st-n', 'Mein Status'));
  b.title = mine.length ? `Mein Status · ${mine.length} · ${ago(mine[mine.length - 1].created_at)}` : 'Status hinzufügen';
  b.setAttribute('aria-label', mine.length ? `Mein Status ansehen (${mine.length})` : 'Status hinzufügen');
  b.onclick = ev => { if (!mine.length || ev.target === plus) openComposer(); else openViewer([meId()], 0); };
  row.append(b);
  oth.forEach(({ u, l, unseen }) => {
    const p = C.users().get(u); if (!p) return;
    const x = C.mk('button', 'st-u' + (unseen ? ' unseen' : '')); x.type = 'button'; x.setAttribute('role', 'listitem');
    const a = C.mk('div', 'st-av'); a.append(ring(l, false), C.avatar(p));
    x.append(a, C.mk('span', 'st-n', p.username));
    x.title = `${p.username} · ${ago(l[l.length - 1].created_at)}`;
    x.setAttribute('aria-label', `Status von ${p.username}${unseen ? ', neu' : ''}`);
    x.onclick = () => { const us = others().map(o => o.u); openViewer(us, Math.max(0, us.indexOf(u))); };
    row.append(x);
  });
  w.append(row); box.append(w);
}

/* ---------- Ansehen ---------- */
const V = { el: null, users: [], ui: 0, si: 0, raf: 0, t0: 0, done: 0, dur: 5000, paused: 0, ready: false, onKey: null };
function durOf(s) { return s.kind === 'photo' ? 6000 : Math.min(10000, 3500 + 45 * (s.body || '').length); }
function listOf(ui) { return (groups().get(V.users[ui]) || []); }

export async function openViewer(users, ui) {
  await loadCss();
  closeViewer(true);
  V.users = users.filter(u => groups().has(u)); V.ui = Math.min(ui, V.users.length - 1);
  if (V.ui < 0 || !V.users.length) return;
  const l = listOf(V.ui); V.si = V.users[V.ui] === meId() ? 0 : Math.max(0, l.findIndex(s => !s.seen));
  const el = C.mk('div', 'stv'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Status');
  V.el = el; document.body.append(el);
  V.onKey = ev => {
    if (!V.el) return;
    if (ev.target.closest?.('input,textarea')) { if (ev.key === 'Escape') ev.target.blur(); return; }
    if (ev.key === 'Escape') { ev.stopPropagation(); closeViewer(); }
    else if (ev.key === 'ArrowRight') next(); else if (ev.key === 'ArrowLeft') prev();
    else if (ev.key === ' ') { ev.preventDefault(); V.paused ? resume('key') : pause('key'); }
  };
  document.addEventListener('keydown', V.onKey, true);
  show();
}
export function closeViewer(silent) {
  cancelAnimationFrame(V.raf); V.raf = 0;
  if (V.onKey) document.removeEventListener('keydown', V.onKey, true);
  V.onKey = null;
  if (V.el) { V.el.remove(); V.el = null; if (!silent) { C.renderRooms(); load(); } }
}
function pause(why) { if (!V.paused && V.ready) V.done += performance.now() - V.t0; V.paused |= 1 << ['hold', 'input', 'sheet', 'key', 'hidden'].indexOf(why); }
function resume(why) {
  const bit = 1 << ['hold', 'input', 'sheet', 'key', 'hidden'].indexOf(why), was = V.paused; V.paused &= ~bit;
  if (was && !V.paused) V.t0 = performance.now();
}
function next() {
  const l = listOf(V.ui);
  if (V.si < l.length - 1) { V.si++; return show(); }
  if (V.ui < V.users.length - 1) { V.ui++; const n = listOf(V.ui); V.si = Math.max(0, n.findIndex(s => !s.seen)); return show(); }
  closeViewer();
}
function prev() {
  if (V.si > 0) { V.si--; return show(); }
  if (V.ui > 0) { V.ui--; V.si = Math.max(0, listOf(V.ui).length - 1); return show(); }
  V.done = 0; V.t0 = performance.now();
}
function tick() {
  V.raf = requestAnimationFrame(tick);
  if (!V.el || !V.ready) return;
  const el = performance.now() - V.t0, p = Math.min(1, (V.done + (V.paused ? 0 : el)) / V.dur);
  V.el.querySelector('.stv-bar.cur > i')?.style.setProperty('transform', `scaleX(${p})`);
  if (p >= 1 && !V.paused) next();
}
function show() {
  cancelAnimationFrame(V.raf);
  const el = V.el; if (!el) return;
  const uid = V.users[V.ui], l = listOf(V.ui), s = l[V.si];
  if (!s) return closeViewer();
  const own = uid === meId(), u = C.users().get(uid) || { username: '…' };
  V.ready = false; V.done = 0; V.dur = durOf(s); V.paused &= ~(1 << 0);
  el.replaceChildren(); el.dataset.id = s.id; el.classList.toggle('own', own);

  const bars = C.mk('div', 'stv-bars');
  l.forEach((_, i) => { const b = C.mk('div', 'stv-bar' + (i < V.si ? ' full' : i === V.si ? ' cur' : '')); b.append(C.mk('i')); bars.append(b); });
  const head = C.mk('div', 'stv-head');
  const who = C.mk('button', 'stv-who'); who.type = 'button';
  const nm = C.mk('div', 'stv-nm'); nm.append(C.mk('b', null, own ? 'Mein Status' : u.username), C.mk('small', null, ago(s.created_at)));
  who.append(C.avatar(u, 'sm'), nm);
  if (!own) who.onclick = () => { closeViewer(); C.openProfile(uid); };
  head.append(who, C.mk('div', 'grow'));
  if (own || C.isSiteAdmin()) {
    const mb = C.iconBtn('more', 'Mehr', () => menu(s, own)); mb.classList.add('stv-ic'); head.append(mb);
  }
  const xb = C.iconBtn('close', 'Schließen', () => closeViewer()); xb.classList.add('stv-ic'); head.append(xb);

  const body = C.mk('div', 'stv-body');
  if (s.kind === 'text') {
    const t = C.mk('div', 'stv-text'); t.style.background = bgCss(s.bg); t.style.fontFamily = FONTS[s.font] || FONTS[0];
    const p = C.mk('p', null, s.body || ''); p.style.fontSize = fitSize(s.body || ''); t.append(p); body.append(t);
    V.ready = true;
  } else {
    const box = C.mk('div', 'stv-photo'), sp = C.mk('div', 'stv-spin'); box.append(sp); body.append(box);
    if (s.body) body.append(C.mk('p', 'stv-cap', s.body));
    C.signed(s.photo, BUCKET).then(url => {
      if (!V.el || el.dataset.id !== s.id) return;
      if (!url) { sp.replaceWith(C.mk('p', 'stv-gone', 'Foto nicht mehr verfügbar')); V.ready = true; V.t0 = performance.now(); return; }
      const img = new Image(); img.alt = s.body || 'Status-Foto'; img.decoding = 'async';
      img.onload = () => { if (el.dataset.id !== s.id) return; sp.remove(); box.append(img); V.ready = true; V.t0 = performance.now(); };
      img.onerror = () => { if (el.dataset.id !== s.id) return; sp.replaceWith(C.mk('p', 'stv-gone', 'Foto nicht mehr verfügbar')); V.ready = true; V.t0 = performance.now(); };
      img.src = url;
    });
  }
  // Tippen links/rechts, Gedrückthalten = Pause
  const tap = C.mk('div', 'stv-tap'); let down = 0, dx = 0;
  tap.addEventListener('pointerdown', ev => { down = performance.now(); dx = ev.clientX; pause('hold'); });
  const up = ev => {
    if (!down) return; const held = performance.now() - down; down = 0; resume('hold');
    if (ev.type === 'pointerup' && held < 300) { const r = tap.getBoundingClientRect(); (dx - r.left < r.width * 0.33) ? prev() : next(); }
  };
  tap.addEventListener('pointerup', up); tap.addEventListener('pointercancel', up); tap.addEventListener('pointerleave', up);
  body.append(tap);

  const foot = C.mk('div', 'stv-foot');
  if (own) {
    const n = s.views || 0, vb = C.mk('button', 'stv-views'); vb.type = 'button';
    vb.append(C.ico('eye'), C.mk('span', null, n === 1 ? '1 Aufruf' : `${n} Aufrufe`));
    vb.onclick = () => viewers(s);
    const add = C.mk('button', 'stv-add'); add.type = 'button'; add.append(C.mk('span', null, '+'), C.mk('span', null, 'Neuer Status'));
    add.onclick = () => { closeViewer(true); openComposer(); };
    foot.append(vb, C.mk('div', 'grow'), add);
  } else {
    const f = C.mk('form', 'stv-reply'); f.autocomplete = 'off';
    const inp = C.mk('input'); inp.type = 'text'; inp.maxLength = 1000; inp.placeholder = `Antworten an ${u.username}…`; inp.setAttribute('aria-label', 'Antwort');
    const sb = C.mk('button', 'stv-send'); sb.type = 'submit'; sb.title = 'Senden'; sb.setAttribute('aria-label', 'Senden'); sb.append(C.ico('send'));
    inp.addEventListener('focus', () => pause('input')); inp.addEventListener('blur', () => resume('input'));
    f.onsubmit = async ev => {
      ev.preventDefault(); const t = inp.value.trim(); if (!t) return;
      sb.disabled = true;
      const ok = await reply(uid, s, t); sb.disabled = false;
      if (ok) { inp.value = ''; inp.blur(); C.toast('Antwort gesendet'); }
    };
    f.append(inp, sb); foot.append(f);
  }
  el.append(bars, head, body, foot);
  V.t0 = performance.now();
  if (!own && !s.seen) { s.seen = true; saveCache(); C.sb.rpc('status_seen', { p_id: s.id }).then(() => {}, () => {}); }
  // nächstes Foto schon vorladen
  const nx = l[V.si + 1] || listOf(V.ui + 1)[0];
  if (nx?.kind === 'photo') C.signed(nx.photo, BUCKET).then(u2 => { if (u2) { const i = new Image(); i.src = u2; } });
  V.raf = requestAnimationFrame(tick);
}
function fitSize(t) { const n = t.length; return n < 30 ? '38px' : n < 80 ? '30px' : n < 180 ? '24px' : n < 360 ? '20px' : '17px'; }

function sheet(title) {
  pause('sheet');
  const wrap = C.mk('div', 'stv-sheet'), card = C.mk('div', 'stv-card');
  const h = C.mk('div', 'stv-sh'); h.append(C.mk('h3', null, title), C.iconBtn('close', 'Schließen', () => close()));
  card.append(h); wrap.append(card); V.el.append(wrap);
  const close = () => { wrap.remove(); resume('sheet'); };
  wrap.addEventListener('pointerdown', ev => { if (ev.target === wrap) close(); });
  return { card, close };
}
async function viewers(s) {
  const { card } = sheet('Gesehen von');
  const list = C.mk('div', 'stv-vl'); list.append(C.mk('p', 'stv-hint', 'Lädt…')); card.append(list);
  const { data, error } = await C.sb.rpc('status_viewers', { p_id: s.id });
  list.replaceChildren();
  if (error) return list.append(C.mk('p', 'stv-hint', 'Konnte nicht geladen werden.'));
  s.views = (data || []).length;
  if (!data?.length) return list.append(C.mk('p', 'stv-hint', 'Noch niemand. Wer deinen Status ansieht, erscheint hier.'));
  for (const v of data) {
    const u = await C.userOf(v.user_id); if (!u) continue;
    const r = C.mk('button', 'stv-vr'); r.type = 'button';
    const t = new Date(v.seen_at), today = t.toDateString() === new Date().toDateString();
    const tx = C.mk('div', 'grow'); tx.append(C.mk('b', null, u.username), C.mk('small', null, (today ? 'heute, ' : 'gestern, ') + t.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })));
    r.append(C.avatar(u, 'sm'), tx); r.onclick = () => { closeViewer(); C.openProfile(u.id); };
    list.append(r);
  }
}
function menu(s, own) {
  const { card, close } = sheet(own ? 'Dein Status' : 'Status');
  if (own) card.append(C.mk('p', 'stv-hint', `Sichtbar für: ${F.policy === 'contacts' ? 'Nur Kontakte' : 'Alle'} · verschwindet ${leftText(s)}`));
  const del = C.mk('button', 'ghost danger stv-del', own ? 'Status löschen' : 'Status löschen (Admin)'); del.type = 'button';
  del.onclick = async () => {
    del.disabled = true;
    const { data, error } = await C.sb.rpc('status_delete', { p_id: s.id });
    if (error) { del.disabled = false; return C.toast('Löschen fehlgeschlagen: ' + error.message); }
    if (data) C.sb.storage.from(BUCKET).remove([data]).catch?.(() => {});
    F.items = F.items.filter(x => x.id !== s.id); saveCache(); close();
    C.toast('Status gelöscht');
    if (listOf(V.ui).length) { V.si = Math.min(V.si, listOf(V.ui).length - 1); show(); }
    else { V.users.splice(V.ui, 1); if (V.users.length && V.ui < V.users.length) { V.si = 0; show(); } else closeViewer(); }
    C.renderRooms();
  };
  card.append(del);
}
function leftText(s) {
  const m = Math.max(0, Math.round((new Date(s.expires_at).getTime() - Date.now()) / 60e3));
  return m >= 60 ? `in ${Math.floor(m / 60)} Std.` : `in ${m} Min.`;
}

// Antwort: Privatchat öffnen (oder Chat-Anfrage, migration-24) und Nachricht mit Zitat senden
async function reply(uid, s, text) {
  const u = await C.userOf(uid); if (!u) { C.toast('Person nicht gefunden'); return false; }
  const { data: room, error } = await C.sb.rpc('start_dm', { p_username: u.username });
  if (error) { C.toast(error.message); return false; }
  const ref = { o: uid, k: s.kind, t: (s.body || '').slice(0, 120), c: s.kind === 'text' ? (BGS[s.bg] || BGS[0])[0] : null };
  const { error: e2 } = await C.sb.from('messages').insert({ room_id: room, user_id: meId(), body: text, status_ref: ref });
  if (e2) { if (C.isBanError(e2)) { C.setBanned(true); C.toast('Dein Konto ist gesperrt'); } else C.toast('Senden fehlgeschlagen: ' + e2.message); return false; }
  C.afterDm?.(room);
  return true;
}

/* ---------- Posten ---------- */
const P = { el: null, kind: 'text', bg: 0, font: 0, file: null, url: null, onKey: null };
export async function openComposer() {
  await loadCss();
  closeComposer();
  if (C.banned()) return C.toast('Dein Konto ist gesperrt');
  P.kind = 'text'; P.bg = Math.floor(Math.random() * BGS.length); P.font = 0; P.file = null;
  const el = C.mk('div', 'stc'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Neuer Status');
  P.el = el; document.body.append(el);
  P.onKey = ev => { if (ev.key === 'Escape' && P.el) { ev.stopPropagation(); closeComposer(); } };
  document.addEventListener('keydown', P.onKey, true);
  draw();
}
export function closeComposer() {
  if (P.onKey) document.removeEventListener('keydown', P.onKey, true);
  P.onKey = null;
  if (P.url) URL.revokeObjectURL(P.url); P.url = null;
  P.el?.remove(); P.el = null;
}
function audienceChip() {
  const b = C.mk('button', 'stc-aud'); b.type = 'button';
  const paint = () => { b.replaceChildren(C.ico(F.policy === 'contacts' ? 'lock' : 'users'), C.mk('span', null, F.policy === 'contacts' ? 'Nur Kontakte' : 'Alle')); b.title = 'Wer sieht meinen Status? (antippen zum Ändern)'; };
  paint();
  b.onclick = async () => {
    const before = F.policy, k = before === 'contacts' ? 'all' : 'contacts';
    F.policy = k; paint();
    const { error } = await C.sb.rpc('status_set_policy', { p_policy: k });
    if (error) { F.policy = before; paint(); return C.toast('Speichern fehlgeschlagen: ' + error.message); }
    saveCache();
    C.toast(k === 'contacts' ? 'Deinen Status sehen jetzt nur Kontakte' : 'Deinen Status sehen jetzt alle');
  };
  return b;
}
function draw() {
  const el = P.el; if (!el) return;
  const keep = el.querySelector('textarea')?.value ?? '', keepCap = el.querySelector('.stc-cap')?.value ?? '';
  el.replaceChildren();
  const top = C.mk('div', 'stc-top');
  const x = C.iconBtn('close', 'Schließen', closeComposer); x.classList.add('stv-ic');
  const aw = C.mk('div', 'stc-audw'); aw.append(C.mk('small', null, 'Wer sieht ihn?'), audienceChip());
  top.append(x, C.mk('div', 'grow'), aw);
  const fi = C.mk('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.hidden = true;
  fi.onchange = () => { const f = fi.files?.[0]; fi.value = ''; if (!f) return; if (!/^image\//.test(f.type || 'image/')) return C.toast('Bitte ein Foto wählen'); setPhoto(f); };
  const send = C.mk('button', 'stc-send'); send.type = 'button'; send.title = 'Posten'; send.setAttribute('aria-label', 'Status posten'); send.append(C.ico('send'));
  if (P.kind === 'text') {
    const stage = C.mk('div', 'stc-stage'); stage.style.background = bgCss(P.bg);
    const ta = C.mk('textarea'); ta.maxLength = 700; ta.placeholder = 'Schreib einen Status'; ta.value = keep; ta.setAttribute('aria-label', 'Text des Status');
    ta.style.fontFamily = FONTS[P.font];
    const fit = () => { ta.style.fontSize = fitSize(ta.value || 'x'); };
    ta.addEventListener('input', () => { fit(); cnt.textContent = ta.value.length > 600 ? `${ta.value.length}/700` : ''; });
    const cnt = C.mk('small', 'stc-cnt'); fit();
    stage.append(ta, cnt);
    const tools = C.mk('div', 'stc-tools');
    const bgB = C.mk('button', 'stc-tool'); bgB.type = 'button'; bgB.title = 'Farbe ändern'; bgB.setAttribute('aria-label', 'Farbe ändern');
    const dot = C.mk('i', 'stc-dot'); dot.style.background = bgCss((P.bg + 1) % BGS.length); bgB.append(dot);
    bgB.onclick = () => { P.bg = (P.bg + 1) % BGS.length; draw(); };
    const fB = C.mk('button', 'stc-tool stc-font', 'Aa'); fB.type = 'button'; fB.title = 'Schrift ändern'; fB.setAttribute('aria-label', 'Schrift ändern');
    fB.style.fontFamily = FONTS[(P.font + 1) % FONTS.length];
    fB.onclick = () => { P.font = (P.font + 1) % FONTS.length; draw(); };
    const pB = C.mk('button', 'stc-tool'); pB.type = 'button'; pB.title = 'Foto'; pB.setAttribute('aria-label', 'Foto als Status'); pB.append(C.ico('image'));
    pB.onclick = () => fi.click();
    tools.append(bgB, fB, pB, C.mk('div', 'grow'), send);
    send.onclick = () => postText(ta.value, send);
    el.append(top, stage, tools, fi);
    setTimeout(() => { if (C.mobileMq?.matches === false || !('ontouchstart' in window)) ta.focus(); }, 50);
  } else {
    const stage = C.mk('div', 'stc-stage photo');
    const img = C.mk('img'); img.src = P.url; img.alt = 'Vorschau'; stage.append(img);
    const tools = C.mk('div', 'stc-tools');
    const back = C.mk('button', 'stc-tool'); back.type = 'button'; back.title = 'Text statt Foto'; back.setAttribute('aria-label', 'Text statt Foto'); back.append(C.mk('b', null, 'Aa'));
    back.onclick = () => { P.kind = 'text'; if (P.url) URL.revokeObjectURL(P.url); P.url = null; P.file = null; draw(); };
    const other = C.mk('button', 'stc-tool'); other.type = 'button'; other.title = 'Anderes Foto'; other.setAttribute('aria-label', 'Anderes Foto'); other.append(C.ico('image'));
    other.onclick = () => fi.click();
    const cap = C.mk('input', 'stc-cap'); cap.type = 'text'; cap.maxLength = 300; cap.placeholder = 'Bildunterschrift (optional)'; cap.value = keepCap; cap.setAttribute('aria-label', 'Bildunterschrift');
    tools.append(back, other, cap, send);
    send.onclick = () => postPhoto(cap.value, send);
    el.append(top, stage, tools, fi);
  }
}
function setPhoto(f) {
  if (P.url) URL.revokeObjectURL(P.url);
  P.file = f; P.url = URL.createObjectURL(f); P.kind = 'photo'; draw();
}
function added(row) {
  F.items = F.items.filter(x => x.id !== row.id).concat(row); F.at = Date.now(); saveCache();
  closeComposer(); C.renderRooms(); C.toast('Status gepostet · 24 Stunden sichtbar');
}
async function postText(text, btn) {
  const t = (text || '').trim();
  if (!t) return C.toast('Schreib etwas für deinen Status');
  btn.disabled = true;
  const { data, error } = await C.sb.rpc('status_post', { p: { kind: 'text', body: t, bg: P.bg, font: P.font } });
  btn.disabled = false;
  if (error) return C.toast(C.isBanError(error) ? 'Dein Konto ist gesperrt' : error.message);
  added(data);
}
// Foto stark verkleinern: lange Seite höchstens 1080 px, Ziel unter ca. 180 KB (meist 80-150 KB)
export async function shrink(file) {
  const steps = [[1080, 0.72], [960, 0.62], [800, 0.55], [640, 0.5]];
  let blob = null;
  for (const [max, q] of steps) { blob = await C.compress(file, max, q); if (blob && blob.size <= 180e3) break; }
  if (!blob) throw new Error('Foto konnte nicht verkleinert werden');
  const dim = await new Promise(res => { const u = URL.createObjectURL(blob), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res([i.naturalWidth, i.naturalHeight]); }; i.onerror = () => { URL.revokeObjectURL(u); res([null, null]); }; i.src = u; });
  return { blob, w: dim[0], h: dim[1] };
}
async function postPhoto(cap, btn) {
  if (!P.file) return;
  btn.disabled = true; btn.classList.add('busy');
  const done = () => { btn.disabled = false; btn.classList.remove('busy'); };
  let s;
  try { s = await shrink(P.file); } catch (e) { done(); return C.toast(e.message || 'Foto nicht lesbar'); }
  const path = `${meId()}/${crypto.randomUUID()}.jpg`;
  const st = C.sb.storage.from(BUCKET);
  const { error: e1 } = await st.upload(path, s.blob, { contentType: 'image/jpeg' });
  if (e1) { done(); return C.toast('Hochladen fehlgeschlagen: ' + e1.message); }
  const { data, error } = await C.sb.rpc('status_post', { p: { kind: 'photo', photo: path, w: s.w, h: s.h, body: (cap || '').trim() || null } });
  done();
  if (error) { st.remove([path]).catch?.(() => {}); return C.toast(C.isBanError(error) ? 'Dein Konto ist gesperrt' : error.message); }
  added(data);
}

// Für Tests
export const _state = () => ({ F, V: { users: V.users, ui: V.ui, si: V.si, open: !!V.el, paused: V.paused }, P: { open: !!P.el, kind: P.kind } });
