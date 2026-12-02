import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from './config.js';

const $ = s => document.querySelector(s);
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

const EMOJIS = ['😀','😂','😍','😎','🥹','😭','🤔','😴','🙌','👍','👎','🙏','🔥','❤️','🎉','✨','💯','👀'];
const REACT = ['👍','❤️','😂','😮','😢','🔥'];

const S = {
  sb: null, me: null, profile: null,
  rooms: new Map(), active: null, msgs: [], pins: [], users: new Map(), reads: new Map(),
  online: new Set(), unread: new Map(), preview: new Map(),
  replyTo: null, editing: null, typers: new Map(), filter: '',
  theme: lsGet('theme', 'dark'), sound: lsGet('sound', '1') === '1', notif: lsGet('notif', '0') === '1', pushOn: false,
};
document.documentElement.dataset.theme = S.theme;

/* ---------- Hilfen ---------- */
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3000); }
function show(id) { for (const x of ['#setup', '#auth', '#app']) $(x).classList.toggle('hidden', x !== id); }
function hue(u) { return (u && u.color != null) ? u.color : 40; }
function avatarUrl(path) { return S.sb.storage.from('avatars').getPublicUrl(path).data.publicUrl; }
function avatar(u, cls = '') {
  const a = mk('div', 'avatar ' + cls, (u?.username || '?')[0].toUpperCase());
  a.style.backgroundColor = `hsl(${hue(u)},35%,32%)`;
  if (u?.avatar_path) { a.classList.add('img'); a.style.backgroundImage = `url("${avatarUrl(u.avatar_path)}")`; }
  return a;
}
function groupAvatar(name, cls = '') { const a = mk('div', 'avatar grp ' + cls, (name || '#')[0].toUpperCase()); a.style.background = 'linear-gradient(135deg,#3b3220,#1c1a14)'; a.style.color = '#e6cf9b'; return a; }
function fmtTime(t) { return new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
function fmtDay(t) {
  const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5);
  if (d.toDateString() === n.toDateString()) return 'Heute';
  if (d.toDateString() === y.toDateString()) return 'Gestern';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
function beep() {
  if (!S.sound) return;
  try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = 740; g.gain.value = .05; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .12); } catch {}
}
async function userOf(id) {
  if (S.users.has(id)) return S.users.get(id);
  const { data } = await S.sb.from('profiles').select('*').eq('id', id).maybeSingle();
  if (data) S.users.set(id, data);
  return data;
}
function roomTitle(r) {
  if (r.kind === 'group') return r.name || 'Gruppe';
  const o = r.members.find(m => m !== S.me.id);
  return (S.users.get(o)?.username) || 'Unbekannt';
}
function otherOf(r) { return r.kind === 'dm' ? S.users.get(r.members.find(m => m !== S.me.id)) : null; }
function updateTitle() { const n = [...S.unread.values()].reduce((a, b) => a + b, 0); document.title = (n ? `(${n}) ` : '') + 'Chat'; }
function previewText(m) { return m.media_type === 'image' ? '📷 Foto' : m.media_type === 'audio' ? '🎤 Sprachnachricht' : (m.body || ''); }
function canPin(r) { return r && (r.kind === 'dm' || r.role === 'admin'); }

/* ---------- Bilder komprimieren ---------- */
function loadImg(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); };
    i.onerror = () => rej(new Error('Bild nicht lesbar'));
    i.src = u;
  });
}
async function compress(file, max, q, square) {
  const img = await loadImg(file);
  let sw = img.naturalWidth, sh = img.naturalHeight, sx = 0, sy = 0, dw, dh;
  if (square) { const s = Math.min(sw, sh); sx = (sw - s) / 2; sy = (sh - s) / 2; sw = sh = s; dw = dh = max; }
  else { const k = Math.min(1, max / Math.max(sw, sh)); dw = Math.round(sw * k); dh = Math.round(sh * k); }
  const c = document.createElement('canvas'); c.width = dw; c.height = dh;
  c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  return new Promise(r => c.toBlob(r, 'image/jpeg', q));
}

/* ---------- Medien-URLs (privater Speicher) ---------- */
const urlCache = new Map();
async function mediaUrl(path) {
  const c = urlCache.get(path); if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await S.sb.storage.from('chat-media').createSignedUrl(path, 3600);
  if (error || !data) return null;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 3300e3 });
  return data.signedUrl;
}
function lightbox(src) {
  if (!src) return;
  const d = mk('div', 'lightbox'); const i = mk('img'); i.src = src; d.append(i); d.onclick = () => d.remove(); document.body.append(d);
}

/* ---------- Start ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // Tipp auf eine Push-Benachrichtigung, während die App schon offen ist
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type === 'open-room' && S.me && S.rooms.has(e.data.room)) openRoom(e.data.room);
  });
}
const configured = SUPABASE_URL && !SUPABASE_URL.includes('DEIN') && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('DEIN');
if (!configured) show('#setup'); else init();

function pendingJoin() { const m = location.hash.match(/join=([a-f0-9]+)/i); return m ? m[1] : null; }
function openRoomFromHash() {
  const m = location.hash.match(/room=([0-9a-f-]{36})/i); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (S.rooms.has(m[1])) openRoom(m[1]);
}
addEventListener('hashchange', () => { if (S.me) openRoomFromHash(); });

/* ---------- Push-Nachrichten (Web Push) ---------- */
const pushConfigured = !!VAPID_PUBLIC_KEY && !VAPID_PUBLIC_KEY.includes('DEIN');
const pushSupported = () => pushConfigured && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const swReady = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('Service Worker nicht bereit')), 5000))]);
function keyBytes(b64) {
  const raw = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
// Gerät für Push anmelden und dem aktuellen Konto zuordnen (Berechtigung muss schon erteilt sein)
async function pushSubscribe() {
  const reg = await swReady(), key = keyBytes(VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey) {   // anderer VAPID-Schlüssel als beim Anmelden → neu anmelden
    const old = new Uint8Array(sub.options.applicationServerKey);
    if (old.length !== key.length || old.some((v, i) => v !== key[i])) { await sub.unsubscribe(); sub = null; }
  }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON();
  const { error } = await S.sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  if (error) throw error;
  S.pushOn = true;
}
// Dieses Gerät beim Konto abmelden. keepBrowserSub: Browser-Anmeldung behalten (z. B. beim Abmelden)
async function pushUnsubscribe(keepBrowserSub) {
  S.pushOn = false;
  try {
    const sub = await (await swReady()).pushManager.getSubscription(); if (!sub) return;
    await S.sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    if (!keepBrowserSub) await sub.unsubscribe();
  } catch {}
}

async function init() {
  S.sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { session } } = await S.sb.auth.getSession();
  S.sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') location.reload(); });
  if (session) await startApp(session.user);
  else { show('#auth'); if (pendingJoin()) { $('#a-msg').className = 'msg-line ok'; $('#a-msg').textContent = 'Du wurdest in eine Gruppe eingeladen. Melde dich an oder registriere dich.'; } }
}

/* ---------- Auth ---------- */
let mode = 'login';
document.querySelectorAll('#auth-tabs button').forEach(b => b.onclick = () => {
  mode = b.dataset.m;
  document.querySelectorAll('#auth-tabs button').forEach(x => x.classList.toggle('on', x === b));
  $('#lbl-user').classList.toggle('hidden', mode !== 'signup');
  $('#a-go').textContent = mode === 'signup' ? 'Konto erstellen' : 'Anmelden';
  $('#a-pass').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('#a-msg').textContent = '';
});
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('#a-msg'), btn = $('#a-go'); msg.className = 'msg-line'; msg.textContent = '';
  const email = $('#a-mail').value.trim(), pass = $('#a-pass').value, user = $('#a-user').value.trim();
  btn.disabled = true;
  try {
    if (mode === 'signup') {
      if (!/^[A-Za-z0-9_.-]{3,20}$/.test(user)) throw new Error('Benutzername: 3–20 Zeichen (Buchstaben, Zahlen, _ . -)');
      const { data: free } = await S.sb.rpc('username_free', { p: user });
      if (free === false) throw new Error('Dieser Benutzername ist schon vergeben.');
      const { data, error } = await S.sb.auth.signUp({ email, password: pass, options: { data: { username: user } } });
      if (error) throw error;
      if (!data.session) { msg.className = 'msg-line ok'; msg.textContent = 'Fast geschafft: Bestätige deine E-Mail und melde dich dann an.'; return; }
      await startApp(data.user);
    } else {
      const { data, error } = await S.sb.auth.signInWithPassword({ email, password: pass });
      if (error) throw error;
      await startApp(data.user);
    }
  } catch (err) {
    const t = String(err.message || err);
    msg.textContent = /Invalid login/i.test(t) ? 'E-Mail oder Passwort falsch.' : /already registered/i.test(t) ? 'Diese E-Mail ist schon registriert.' : t;
  } finally { btn.disabled = false; }
});

/* ---------- App laden ---------- */
async function startApp(user) {
  S.me = user;
  const { data: p } = await S.sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (!p) { toast('Profil wird angelegt… bitte kurz neu laden.'); show('#auth'); return; }
  S.profile = p; S.users.set(p.id, p);
  show('#app');
  renderMe();
  await loadRooms();
  subscribe();
  renderRooms();
  const code = pendingJoin();
  if (code) {
    history.replaceState(null, '', location.pathname + location.search);
    const { data, error } = await S.sb.rpc('join_by_code', { p_code: code });
    if (error) toast(error.message);
    else { await loadRooms(); renderRooms(); openRoom(data); toast('Du bist der Gruppe beigetreten'); }
  }
  openRoomFromHash();
  // Push-Anmeldung dieses Geräts auffrischen (hält sie aktuell und ordnet sie dem angemeldeten Konto zu)
  if (S.notif && pushSupported() && Notification.permission === 'granted') pushSubscribe().catch(() => {});
}

let _loadSeq = 0;
async function loadRooms() {
  const seq = ++_loadSeq;
  const { data: mem } = await S.sb.from('room_members').select('last_read, rooms(*)').eq('user_id', S.me.id);
  S.rooms.clear(); S.reads.clear();
  (mem || []).forEach(m => { if (m.rooms) S.rooms.set(m.rooms.id, { ...m.rooms, last_read: m.last_read, members: [], roles: new Map(), lastTs: m.rooms.created_at }); });
  const ids = [...S.rooms.keys()];
  if (!ids.length) return;
  const { data: all } = await S.sb.from('room_members').select('room_id,user_id,role,last_read,profiles(*)').in('room_id', ids);
  if (seq !== _loadSeq) return;
  (all || []).forEach(m => {
    const r = S.rooms.get(m.room_id); if (!r) return;
    if (!r.members.includes(m.user_id)) r.members.push(m.user_id);
    r.roles.set(m.user_id, m.role);
    if (m.user_id === S.me.id) r.role = m.role;
    if (!S.reads.has(m.room_id)) S.reads.set(m.room_id, new Map());
    S.reads.get(m.room_id).set(m.user_id, m.last_read);
    if (m.profiles) S.users.set(m.user_id, m.profiles);
  });
  const { data: last } = await S.sb.from('messages').select('room_id,body,user_id,created_at,media_type').in('room_id', ids).order('created_at', { ascending: false }).limit(300);
  (last || []).forEach(m => { if (!S.preview.has(m.room_id)) { S.preview.set(m.room_id, m); const r = S.rooms.get(m.room_id); if (r) r.lastTs = m.created_at; } });
  await Promise.all(ids.map(async id => {
    const r = S.rooms.get(id);
    const { count } = await S.sb.from('messages').select('id', { count: 'exact', head: true }).eq('room_id', id).gt('created_at', r.last_read).neq('user_id', S.me.id);
    S.unread.set(id, count || 0);
  }));
  updateTitle();
}

function renderMe() {
  const m = $('#me'); m.replaceChildren(); m.classList.add('click');
  m.append(avatar(S.profile, 'sm'));
  const t = mk('div', 'grow'); t.append(mk('b', null, S.profile.username), mk('small', null, S.profile.status || 'Status setzen'));
  m.append(t);
  m.onclick = () => $('#btn-set').click();
}

/* ---------- Raumliste ---------- */
function renderRooms() {
  const box = $('#roomlist'); box.replaceChildren();
  const f = S.filter.toLowerCase();
  const list = [...S.rooms.values()].filter(r => !f || roomTitle(r).toLowerCase().includes(f))
    .sort((a, b) => new Date(b.lastTs) - new Date(a.lastTs));
  const add = (title, arr) => { if (!arr.length) return; box.append(mk('div', 'sect', title)); arr.forEach(r => box.append(roomItem(r))); };
  add('Gruppen', list.filter(r => r.kind === 'group')); add('Privat', list.filter(r => r.kind === 'dm'));
  if (!list.length) box.append(mk('p', 'sect', f ? 'Nichts gefunden.' : 'Noch keine Chats. Starte mit ＋'));
}
function roomItem(r) {
  const it = mk('div', 'ri' + (S.active === r.id ? ' on' : ''));
  const o = otherOf(r);
  const av = r.kind === 'dm' ? avatar(o) : groupAvatar(r.name);
  if (r.kind === 'dm' && o && S.online.has(o.id)) av.append(mk('span', 'dot'));
  const mid = mk('div', 'grow');
  mid.append(mk('div', 't', roomTitle(r)));
  const pv = S.preview.get(r.id);
  let ptxt = r.kind === 'group' ? (r.is_public ? 'Öffentliche Gruppe' : 'Private Gruppe') : (o?.status || 'Direktnachricht');
  if (pv) ptxt = (pv.user_id === S.me.id ? 'Du: ' : '') + previewText(pv);
  mid.append(mk('div', 'p', ptxt));
  it.append(av, mid);
  const u = S.unread.get(r.id) || 0;
  if (u) it.append(mk('div', 'badge', u > 99 ? '99+' : u));
  it.onclick = () => openRoom(r.id);
  return it;
}
$('#q').addEventListener('input', e => { S.filter = e.target.value.trim(); renderRooms(); });

/* ---------- Raum öffnen ---------- */
async function openRoom(id) {
  const r = S.rooms.get(id); if (!r) return;
  S.active = id; S.replyTo = null; S.editing = null; S.pins = [];
  $('#replybar').classList.add('hidden'); $('#pinbar').classList.add('hidden');
  $('#empty').classList.add('hidden'); $('#chat').classList.remove('hidden');
  document.body.classList.add('in-chat');
  const av = r.kind === 'dm' ? avatar(otherOf(r)) : groupAvatar(r.name);
  $('#ch-av').replaceWith(Object.assign(av, { id: 'ch-av' }));
  $('#ch-title').textContent = roomTitle(r);
  updateSub();
  $('#msgs').replaceChildren(mk('div', 'day', 'Lade…'));
  const { data } = await S.sb.from('messages').select('*, reactions(emoji,user_id)').eq('room_id', id).order('created_at', { ascending: false }).limit(150);
  if (S.active !== id) return;
  S.msgs = (data || []).reverse();
  await Promise.all([...new Set(S.msgs.map(m => m.user_id))].map(userOf));
  renderMsgs(true);
  loadPins(id);
  markRead(id);
  renderRooms();
  if (innerWidth > 760) $('#inp').focus();
}
function updateSub() {
  const r = S.rooms.get(S.active); if (!r) return;
  if (r.kind === 'dm') {
    const o = otherOf(r); const on = o && S.online.has(o.id);
    $('#ch-sub').textContent = (on ? '● online' : 'offline') + (o?.status ? ' · ' + o.status : '');
  } else $('#ch-sub').textContent = `${r.members.length} Mitglieder · ${r.is_public ? 'öffentlich' : 'privat'}`;
}
async function markRead(id) {
  const r = S.rooms.get(id); if (!r) return;
  S.unread.set(id, 0); updateTitle();
  const now = new Date().toISOString(); r.last_read = now;
  if (!S.reads.has(id)) S.reads.set(id, new Map());
  S.reads.get(id).set(S.me.id, now);
  S.sb.from('room_members').update({ last_read: now }).eq('room_id', id).eq('user_id', S.me.id).then(() => {});
}
$('#btn-back').onclick = () => { document.body.classList.remove('in-chat'); S.active = null; renderRooms(); };

/* ---------- Angepinnte Nachrichten ---------- */
async function loadPins(id) {
  const { data } = await S.sb.from('room_pins').select('message_id,pinned_at,messages(id,body,user_id,media_type,created_at)').eq('room_id', id);
  if (S.active !== id) return;
  S.pins = (data || []).filter(p => p.messages).sort((a, b) => new Date(b.pinned_at) - new Date(a.pinned_at));
  renderPinbar();
  if (S.msgs.length) renderMsgs();
}
function renderPinbar() {
  const b = $('#pinbar');
  if (!S.pins.length) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden'); b.replaceChildren(mk('b', null, '📌'), mk('span', null, previewText(S.pins[0].messages)));
  if (S.pins.length > 1) b.append(mk('b', null, '+' + (S.pins.length - 1)));
  b.onclick = () => S.pins.length === 1 ? jumpTo(S.pins[0].message_id) : openPins();
}
function openPins() {
  openModal(box => {
    box.append(mk('h3', null, 'Angepinnt'));
    S.pins.forEach(p => {
      const h = mk('div', 'hit'); const u = S.users.get(p.messages.user_id);
      h.append(mk('small', null, (u?.username || '…') + ' · ' + fmtTime(p.messages.created_at)), mk('div', null, previewText(p.messages)));
      h.onclick = () => { closeModal(); jumpTo(p.message_id); }; box.append(h);
    });
  });
}
function jumpTo(id) {
  const el = document.querySelector(`#msgs .m[data-id="${id}"]`);
  if (!el) return toast('Diese Nachricht ist älter als die geladenen.');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1500);
}
async function togglePin(m) {
  const isPinned = S.pins.some(p => p.message_id === m.id);
  const { error } = await S.sb.rpc('pin_message', { p_message: m.id, p_pin: !isPinned });
  if (error) return toast(error.message);
  loadPins(S.active);
}

/* ---------- Nachrichten zeichnen ---------- */
function dayBreak(box, m, prev) {
  if (!prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()) box.append(mk('div', 'day', fmtDay(m.created_at)));
}
function isFirst(m, prev) {
  return !prev || prev.user_id !== m.user_id || (new Date(m.created_at) - new Date(prev.created_at)) > 5 * 60000
    || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
}
function renderMsgs(forceBottom) {
  const box = $('#msgs');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  box.replaceChildren();
  if (!S.msgs.length) box.append(mk('div', 'day empty-note', 'Noch keine Nachrichten. Sag Hallo.'));
  S.msgs.forEach((m, i) => { const prev = S.msgs[i - 1]; dayBreak(box, m, prev); box.append(msgEl(m, isFirst(m, prev))); });
  if (forceBottom || near) box.scrollTop = box.scrollHeight;
}
function appendMsg(m, mine) {
  const box = $('#msgs'); const near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  box.querySelector('.empty-note')?.remove();
  const prev = S.msgs[S.msgs.length - 2];
  dayBreak(box, m, prev); box.append(msgEl(m, isFirst(m, prev)));
  if (mine || near) box.scrollTop = box.scrollHeight;
}
function readersOf(m) {
  const r = S.rooms.get(S.active); const rd = S.reads.get(S.active); if (!r || !rd) return [];
  return r.members.filter(id => id !== S.me.id && rd.get(id) && new Date(rd.get(id)) >= new Date(m.created_at));
}
function setChk(chk, m) {
  const r = S.rooms.get(S.active); const rs = readersOf(m);
  chk.replaceChildren(document.createTextNode(rs.length ? '✓✓' : '✓'));
  if (r.kind === 'group' && rs.length) { const n = mk('span', null, ' ' + rs.length); n.style.letterSpacing = '0'; chk.append(n); }
  chk.classList.toggle('read', rs.length > 0);
  chk.onclick = ev => { ev.stopPropagation(); toast(rs.length ? 'Gelesen von: ' + rs.map(id => S.users.get(id)?.username || '?').join(', ') : 'Noch nicht gelesen'); };
}
function refreshChecks() {
  S.msgs.forEach(m => { if (m.user_id !== S.me.id) return; const c = document.querySelector(`#msgs .m[data-id="${m.id}"] .rcpt`); if (c) setChk(c, m); });
}
function msgEl(m, first) {
  const mine = m.user_id === S.me.id, u = S.users.get(m.user_id);
  const r = S.rooms.get(S.active);
  const el = mk('div', 'm' + (mine ? ' me' : '') + (first ? ' first' : ''));
  el.dataset.id = m.id;
  if (!mine && r.kind === 'group') el.append(first ? avatar(u, 'sm') : mk('div', 'sp'));
  const b = mk('div', 'bub');
  if (first && !mine && r.kind === 'group') b.append(mk('div', 'who', u?.username || '…'));
  if (m.reply_to) {
    const q = S.msgs.find(x => x.id === m.reply_to);
    b.append(mk('div', 'quote', q ? `${S.users.get(q.user_id)?.username || '…'}: ${previewText(q)}` : 'Nachricht nicht mehr vorhanden'));
  }
  if (m.media_type === 'image' && m.media_path) {
    const img = mk('img', 'pic'); img.alt = 'Bild'; img.loading = 'lazy';
    mediaUrl(m.media_path).then(url => { if (url) img.src = url; });
    img.onclick = ev => { ev.stopPropagation(); lightbox(img.src); };
    b.append(img);
  } else if (m.media_type === 'audio' && m.media_path) {
    const au = mk('audio'); au.controls = true; au.preload = 'none';
    mediaUrl(m.media_path).then(url => { if (url) au.src = url; });
    au.onclick = ev => ev.stopPropagation(); b.append(au);
  }
  if (m.body) b.append(mk('div', 'body', m.body));
  const rx = {};
  (m.reactions || []).forEach(x => { (rx[x.emoji] ||= []).push(x.user_id); });
  if (Object.keys(rx).length) {
    const row = mk('div', 'rx');
    Object.entries(rx).forEach(([e, ids]) => {
      const bt = mk('button', ids.includes(S.me.id) ? 'mine' : '', `${e} ${ids.length}`);
      bt.onclick = ev => { ev.stopPropagation(); toggleReact(m, e); };
      row.append(bt);
    });
    b.append(row);
  }
  const tm = mk('div', 'time');
  if (S.pins.some(p => p.message_id === m.id)) tm.append(mk('span', 'pinmark', '📌'));
  if (m.edited_at) tm.append(mk('span', 'ed', 'bearbeitet'));
  tm.append(document.createTextNode(fmtTime(m.created_at)));
  if (mine) { const chk = mk('span', 'rcpt'); setChk(chk, m); tm.append(chk); }
  b.append(tm); el.append(b);
  const acts = mk('div', 'acts');
  const bEmo = mk('button', null, '☺'); bEmo.onclick = ev => { ev.stopPropagation(); popEmoji(ev.currentTarget, REACT, e => toggleReact(m, e)); };
  const bRe = mk('button', null, '↩'); bRe.onclick = ev => { ev.stopPropagation(); setReply(m); el.classList.remove('sel'); };
  acts.append(bEmo, bRe);
  if (canPin(r)) { const bp = mk('button', null, '📌'); bp.onclick = ev => { ev.stopPropagation(); el.classList.remove('sel'); togglePin(m); }; acts.append(bp); }
  if (mine && m.body && !m.media_type) { const be = mk('button', null, '✎'); be.onclick = ev => { ev.stopPropagation(); el.classList.remove('sel'); setEdit(m); }; acts.append(be); }
  if (mine) { const bd = mk('button', null, '🗑'); bd.onclick = ev => { ev.stopPropagation(); delMsg(m); }; acts.append(bd); }
  el.append(acts);
  el.addEventListener('click', () => { document.querySelectorAll('.m.sel').forEach(x => x !== el && x.classList.remove('sel')); el.classList.toggle('sel'); });
  return el;
}
async function toggleReact(m, emoji) {
  const had = (m.reactions || []).some(x => x.emoji === emoji && x.user_id === S.me.id);
  m.reactions = m.reactions || [];
  if (had) m.reactions = m.reactions.filter(x => !(x.emoji === emoji && x.user_id === S.me.id));
  else m.reactions.push({ emoji, user_id: S.me.id });
  renderMsgs();
  const q = had ? S.sb.from('reactions').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('emoji', emoji)
                : S.sb.from('reactions').insert({ message_id: m.id, user_id: S.me.id, emoji });
  const { error } = await q; if (error) toast('Reaktion fehlgeschlagen');
}
async function delMsg(m) {
  const { error } = await S.sb.from('messages').delete().eq('id', m.id);
  if (error) return toast('Löschen nicht möglich');
  S.msgs = S.msgs.filter(x => x.id !== m.id); renderMsgs(); refreshPreview(S.active);
}
async function refreshPreview(id) {
  const { data } = await S.sb.from('messages').select('room_id,body,user_id,created_at,media_type').eq('room_id', id).order('created_at', { ascending: false }).limit(1);
  if (data?.[0]) S.preview.set(id, data[0]); else S.preview.delete(id);
  renderRooms();
}
function setReply(m) {
  S.editing = null; S.replyTo = m;
  $('#reply-text').textContent = `Antwort an ${S.users.get(m.user_id)?.username || '…'}: ${previewText(m)}`;
  $('#replybar').classList.remove('hidden'); $('#inp').focus();
}
function setEdit(m) {
  S.replyTo = null; S.editing = m;
  $('#reply-text').textContent = 'Nachricht bearbeiten';
  $('#replybar').classList.remove('hidden');
  inp.value = m.body; autosize(); inp.focus();
}
$('#reply-x').onclick = () => { if (S.editing) { S.editing = null; inp.value = ''; autosize(); } S.replyTo = null; $('#replybar').classList.add('hidden'); };

/* ---------- Senden ---------- */
const inp = $('#inp');
function autosize() { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 140) + 'px'; }
inp.addEventListener('input', () => { autosize(); sendTyping(); });
inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && innerWidth > 760) { e.preventDefault(); send(); } });
$('#btn-send').onclick = send;
let sending = false;
async function send() {
  const body = inp.value.trim(); if (!body || !S.active || sending) return;
  sending = true;
  try {
    if (S.editing) {
      const m = S.editing, at = new Date().toISOString();
      const { error } = await S.sb.from('messages').update({ body, edited_at: at }).eq('id', m.id);
      if (error) throw error;
      m.body = body; m.edited_at = at; S.editing = null; renderMsgs(); refreshPreview(S.active);
    } else {
      const row = { room_id: S.active, user_id: S.me.id, body, reply_to: S.replyTo?.id || null };
      const { data, error } = await S.sb.from('messages').insert(row).select('*, reactions(emoji,user_id)').single();
      if (error) throw error;
      addIncoming(data, true);
    }
    inp.value = ''; autosize(); S.replyTo = null; $('#replybar').classList.add('hidden');
  } catch (e) { toast('Senden fehlgeschlagen: ' + (e.message || e)); }
  sending = false;
}
function addIncoming(m, mine) {
  if (S.active === m.room_id && !S.msgs.some(x => x.id === m.id)) { S.msgs.push(m); appendMsg(m, mine); }
  S.preview.set(m.room_id, m);
  const r = S.rooms.get(m.room_id); if (r) r.lastTs = m.created_at;
  renderRooms();
}

/* ---------- Bilder und Sprache senden ---------- */
async function sendMedia(kind, blob, ext) {
  if (!S.active) return;
  const rid = S.active, path = `${rid}/${crypto.randomUUID()}.${ext}`;
  toast('Wird gesendet…');
  const { error: e1 } = await S.sb.storage.from('chat-media').upload(path, blob, { contentType: blob.type || undefined });
  if (e1) return toast('Upload fehlgeschlagen: ' + e1.message);
  const { data, error } = await S.sb.from('messages').insert({ room_id: rid, user_id: S.me.id, body: '', media_path: path, media_type: kind, reply_to: S.replyTo?.id || null })
    .select('*, reactions(emoji,user_id)').single();
  if (error) return toast('Senden fehlgeschlagen: ' + error.message);
  S.replyTo = null; $('#replybar').classList.add('hidden');
  addIncoming(data, true);
}
$('#btn-attach').onclick = () => $('#file-img').click();
$('#file-img').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const blob = await compress(f, 1600, .82, false); await sendMedia('image', blob, 'jpg'); }
  catch (err) { toast('Bild konnte nicht gesendet werden: ' + (err.message || err)); }
};

let rec = null;
async function startRec() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Aufnahme wird hier nicht unterstützt.');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mt = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, mt ? { mimeType: mt } : undefined);
    const chunks = []; mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec = { mr, stream, chunks, start: Date.now(), cancel: false, room: S.active };
    mr.onstop = async () => {
      const r = rec; clearInterval(r.timer); r.stream.getTracks().forEach(t => t.stop());
      $('#recbar').classList.add('hidden'); $('#btn-mic').textContent = '🎤'; rec = null;
      if (r.cancel || Date.now() - r.start < 800) return;
      const type = mr.mimeType || mt || 'audio/mp4';
      const blob = new Blob(r.chunks, { type });
      if (S.active !== r.room) return toast('Aufnahme verworfen: Chat gewechselt.');
      await sendMedia('audio', blob, type.includes('mp4') ? 'm4a' : 'webm');
    };
    mr.start();
    $('#recbar').classList.remove('hidden'); $('#btn-mic').textContent = '⏹';
    rec.timer = setInterval(() => {
      const s = Math.floor((Date.now() - rec.start) / 1000);
      $('#rec-time').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= 120) stopRec(false);
    }, 500);
  } catch { toast('Kein Zugriff auf das Mikrofon.'); }
}
function stopRec(cancel) { if (!rec) return; rec.cancel = cancel; if (rec.mr.state !== 'inactive') rec.mr.stop(); }
$('#btn-mic').onclick = () => rec ? stopRec(false) : startRec();
$('#rec-cancel').onclick = () => stopRec(true);

/* ---------- Emoji ---------- */
function popEmoji(anchor, list, pick) {
  const p = $('#pop'); p.replaceChildren();
  list.forEach(e => { const b = mk('button', null, e); b.onclick = ev => { ev.stopPropagation(); p.classList.add('hidden'); pick(e); }; p.append(b); });
  p.style.gridTemplateColumns = `repeat(${Math.min(6, list.length)},1fr)`;
  p.classList.remove('hidden');
  const r = anchor.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  p.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + 'px';
}
document.addEventListener('click', () => $('#pop').classList.add('hidden'));
$('#btn-emo').onclick = ev => { ev.stopPropagation(); popEmoji(ev.currentTarget, EMOJIS, e => { inp.value += e; inp.focus(); }); };

/* ---------- Live ---------- */
let typingCh = null, lastTypingSent = 0;
function sendTyping() {
  if (!typingCh || !S.active || Date.now() - lastTypingSent < 2000) return;
  lastTypingSent = Date.now();
  typingCh.send({ type: 'broadcast', event: 'typing', payload: { room: S.active, user: S.profile.username, id: S.me.id } });
}
function renderTyping() {
  const names = [...S.typers.entries()].filter(([, v]) => v.room === S.active && Date.now() - v.t < 3500).map(([, v]) => v.user);
  $('#typing').textContent = names.length ? `${names.join(', ')} schreibt…` : '';
}
setInterval(renderTyping, 1000);

function notify(m) {
  if (S.pushOn || !S.notif || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  const r = S.rooms.get(m.room_id); const u = S.users.get(m.user_id);
  try { new Notification(r?.kind === 'group' ? `${u?.username || '?'} in ${r.name}` : (u?.username || 'Neue Nachricht'), { body: previewText(m), tag: m.room_id, icon: 'icon-192.png' }); } catch {}
}

function subscribe() {
  S.sb.channel('db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async p => {
      const m = p.new; if (m.user_id === S.me.id) return;
      if (!S.rooms.has(m.room_id)) return;
      await userOf(m.user_id);
      m.reactions = [];
      addIncoming(m, false);
      if (S.active === m.room_id && !document.hidden) markRead(m.room_id);
      else { S.unread.set(m.room_id, (S.unread.get(m.room_id) || 0) + 1); updateTitle(); renderRooms(); beep(); notify(m); }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, p => {
      const n = p.new; const m = S.msgs.find(x => x.id === n.id); if (!m) return;
      m.body = n.body; m.edited_at = n.edited_at; renderMsgs();
      if (S.preview.get(n.room_id)?.id === n.id) refreshPreview(n.room_id);
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, p => {
      const id = p.old.id; if (S.msgs.some(x => x.id === id)) { S.msgs = S.msgs.filter(x => x.id !== id); renderMsgs(); }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, p => {
      const row = p.new?.message_id ? p.new : p.old; const m = S.msgs.find(x => x.id === row.message_id); if (!m) return;
      if (row.user_id === S.me.id) return;
      m.reactions = m.reactions || [];
      if (p.eventType === 'INSERT') m.reactions.push({ emoji: row.emoji, user_id: row.user_id });
      else m.reactions = m.reactions.filter(x => !(x.emoji === row.emoji && x.user_id === row.user_id));
      renderMsgs();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_pins' }, p => {
      const row = p.new?.room_id ? p.new : p.old; if (row.room_id === S.active) loadPins(S.active);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'room_members' }, async p => {
      const row = p.new?.room_id ? p.new : p.old; const r = S.rooms.get(row.room_id);
      if (p.eventType === 'INSERT') {
        if (row.user_id === S.me.id) { const had = S.active; await loadRooms(); renderRooms(); if (had && S.rooms.has(had)) updateSub(); return; }
        if (r && !r.members.includes(row.user_id)) {
          await userOf(row.user_id); r.members.push(row.user_id); r.roles.set(row.user_id, row.role);
          if (!S.reads.has(r.id)) S.reads.set(r.id, new Map()); S.reads.get(r.id).set(row.user_id, row.last_read);
          if (S.active === r.id) updateSub();
        }
      } else if (p.eventType === 'UPDATE') {
        if (!r) return;
        if (!S.reads.has(r.id)) S.reads.set(r.id, new Map());
        S.reads.get(r.id).set(row.user_id, row.last_read); r.roles.set(row.user_id, row.role);
        if (row.user_id === S.me.id) r.role = row.role;
        if (row.user_id !== S.me.id && S.active === r.id) refreshChecks();
      } else if (p.eventType === 'DELETE') {
        if (!r) return;
        if (row.user_id === S.me.id) {
          S.rooms.delete(r.id);
          if (S.active === r.id) { S.active = null; $('#chat').classList.add('hidden'); $('#empty').classList.remove('hidden'); document.body.classList.remove('in-chat'); }
          renderRooms();
        } else { r.members = r.members.filter(x => x !== row.user_id); r.roles.delete(row.user_id); if (S.active === r.id) updateSub(); }
      }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, p => {
      const row = p.new; const cur = S.users.get(row.id); if (!cur) return;
      S.users.set(row.id, { ...cur, ...row });
      if (row.id === S.me.id) { S.profile = S.users.get(row.id); renderMe(); }
      renderRooms(); if (S.active) { updateSub(); renderMsgs(); }
    })
    .subscribe();

  typingCh = S.sb.channel('typing').on('broadcast', { event: 'typing' }, ({ payload }) => {
    if (payload.id === S.me.id) return; S.typers.set(payload.id, { room: payload.room, user: payload.user, t: Date.now() }); renderTyping();
  }).subscribe();

  const pr = S.sb.channel('presence', { config: { presence: { key: S.me.id } } });
  pr.on('presence', { event: 'sync' }, () => { S.online = new Set(Object.keys(pr.presenceState())); renderRooms(); updateSub(); })
    .subscribe(async st => { if (st === 'SUBSCRIBED') await pr.track({ at: Date.now() }); });

  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.active) { markRead(S.active); renderRooms(); } });
}

/* ---------- Modal ---------- */
function openModal(build) {
  const box = $('#box'); box.replaceChildren(); build(box);
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); document.querySelector('.lightbox')?.remove(); } });

/* Suche im Chat */
$('#btn-search').onclick = () => openModal(box => {
  box.append(mk('h3', null, 'Im Chat suchen'));
  const i = mk('input'); i.type = 'search'; i.placeholder = 'Suchbegriff…'; i.autocomplete = 'off';
  const out = mk('div'); box.append(i, out);
  let t;
  i.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = i.value.trim(); out.replaceChildren(); if (q.length < 2) return;
      const { data, error } = await S.sb.from('messages').select('id,user_id,body,created_at').eq('room_id', S.active)
        .ilike('body', '%' + q.replace(/[\\%_]/g, '\\$&') + '%').order('created_at', { ascending: false }).limit(40);
      if (error) return out.append(mk('p', null, 'Suche nicht möglich.'));
      await Promise.all([...new Set((data || []).map(m => m.user_id))].map(userOf));
      if (!data?.length) return out.append(mk('p', null, 'Nichts gefunden.'));
      data.forEach(m => {
        const h = mk('div', 'hit'); const u = S.users.get(m.user_id);
        h.append(mk('small', null, (u?.username || '…') + ' · ' + fmtDay(m.created_at) + ', ' + fmtTime(m.created_at)), mk('div', null, m.body));
        h.onclick = () => { closeModal(); jumpTo(m.id); }; out.append(h);
      });
    }, 300);
  });
  setTimeout(() => i.focus(), 50);
});

/* Neuer Chat */
$('#btn-new').onclick = () => openModal(box => {
  box.append(mk('h3', null, 'Neuer Chat'));
  const tabs = mk('div', 'tabs');
  const names = [['dm', 'Privat'], ['grp', 'Gruppe'], ['pub', 'Entdecken']];
  const body = mk('div');
  const btns = names.map(([k, t]) => { const b = mk('button', null, t); b.onclick = () => sel(k); return b; });
  tabs.style.gridTemplateColumns = '1fr 1fr 1fr';
  btns.forEach(b => tabs.append(b)); box.append(tabs, body);
  function sel(k) { btns.forEach((b, i) => b.classList.toggle('on', names[i][0] === k)); body.replaceChildren(); ({ dm: tabDm, grp: tabGroup, pub: tabPublic })[k](body); }
  sel('dm');
});
function userSearch(parent, onPick, placeholder = 'Benutzername suchen…') {
  const inp = mk('input'); inp.type = 'search'; inp.placeholder = placeholder; inp.autocomplete = 'off';
  const list = mk('div'); parent.append(inp, list);
  let t;
  const run = async () => {
    const q = inp.value.trim().replace(/[%_\\]/g, ''); list.replaceChildren();
    let qb = S.sb.from('profiles').select('*').neq('id', S.me.id).limit(8);
    if (q) qb = qb.ilike('username', q + '%');
    const { data } = await qb;
    (data || []).forEach(u => { S.users.set(u.id, u);
      const li = mk('div', 'li'); li.append(avatar(u, 'sm')); const g = mk('div', 'grow'); g.append(mk('b', null, u.username)); if (u.status) g.append(mk('span', 'stat', u.status)); li.append(g);
      li.onclick = () => onPick(u); list.append(li); });
    if (!data?.length) list.append(mk('p', null, 'Niemand gefunden.'));
  };
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 250); });
  run(); return inp;
}
function tabDm(body) {
  body.append(mk('p', null, 'Starte ein Gespräch unter vier Augen.'));
  userSearch(body, async u => {
    const { data, error } = await S.sb.rpc('start_dm', { p_username: u.username });
    if (error) return toast(error.message);
    closeModal(); await loadRooms(); renderRooms(); openRoom(data);
  });
}
function tabGroup(body) {
  body.append(mk('p', null, 'Eine Gruppe für mehrere Leute.'));
  const n = mk('input'); n.type = 'text'; n.placeholder = 'Gruppenname'; n.maxLength = 40;
  const pubL = mk('label', 'chk'); const pub = mk('input'); pub.type = 'checkbox'; pubL.append(pub, document.createTextNode('Öffentlich (jeder kann beitreten)'));
  const chosen = new Map(); const chips = mk('div'); chips.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0';
  const drawChips = () => { chips.replaceChildren(); chosen.forEach((u, id) => { const c = mk('button', 'ghost', u.username + ' ✕'); c.onclick = () => { chosen.delete(id); drawChips(); }; chips.append(c); }); };
  body.append(n, pubL, mk('h4', null, 'Mitglieder einladen'), chips);
  userSearch(body, u => { chosen.set(u.id, u); drawChips(); }, 'Personen hinzufügen…');
  const go = mk('button', 'gold', 'Gruppe erstellen'); go.style.marginTop = '14px';
  go.onclick = async () => {
    go.disabled = true;
    const { data, error } = await S.sb.rpc('create_group', { p_name: n.value, p_public: pub.checked, p_usernames: [...chosen.values()].map(u => u.username) });
    go.disabled = false; if (error) return toast(error.message);
    closeModal(); await loadRooms(); renderRooms(); openRoom(data);
  };
  body.append(go);
}
async function tabPublic(body) {
  body.append(mk('p', null, 'Öffentliche Gruppen, denen du beitreten kannst.'));
  const { data } = await S.sb.from('rooms').select('*').eq('kind', 'group').eq('is_public', true).order('created_at');
  const rest = (data || []).filter(r => !S.rooms.has(r.id));
  if (!rest.length) body.append(mk('p', null, 'Du bist schon in allen öffentlichen Gruppen.'));
  rest.forEach(r => {
    const li = mk('div', 'li'); li.append(groupAvatar(r.name, 'sm')); const g = mk('div', 'grow'); g.append(mk('b', null, r.name)); li.append(g);
    const b = mk('button', 'ghost', 'Beitreten'); li.append(b);
    b.onclick = async () => { const { error } = await S.sb.rpc('join_room', { p_room: r.id }); if (error) return toast(error.message); closeModal(); await loadRooms(); renderRooms(); openRoom(r.id); };
    body.append(li);
  });
}

/* Info */
$('#btn-info').onclick = openInfo;
function openInfo() {
  const r = S.rooms.get(S.active); if (!r) return;
  openModal(box => {
    box.append(mk('h3', null, roomTitle(r)));
    if (r.kind === 'dm') {
      const o = otherOf(r); const li = mk('div', 'li'); li.append(avatar(o, 'sm'));
      const g = mk('div', 'grow'); g.append(mk('b', null, o?.username || '?')); if (o?.status) g.append(mk('span', 'stat', o.status));
      li.append(g, mk('span', null, S.online.has(o?.id) ? '● online' : 'offline')); box.append(li);
      return;
    }
    box.append(mk('p', null, r.is_public ? 'Öffentliche Gruppe' : 'Private Gruppe'));
    box.append(mk('h4', null, `Mitglieder (${r.members.length})`));
    r.members.forEach(id => {
      const u = S.users.get(id); const li = mk('div', 'li'); li.style.cursor = 'default'; li.append(avatar(u, 'sm'));
      const g = mk('div', 'grow'); const nm = mk('b', null, (u?.username || '?') + (id === S.me.id ? ' (du)' : ''));
      if (r.roles.get(id) === 'admin') nm.append(mk('span', 'badge-admin', 'Admin'));
      g.append(nm); if (u?.status) g.append(mk('span', 'stat', u.status)); li.append(g);
      if (S.online.has(id)) li.append(mk('span', null, '●'));
      if (r.role === 'admin') {
        const isAdm = r.roles.get(id) === 'admin';
        if (id !== S.me.id || isAdm) {
          const rb = mk('button', 'ghost sm', isAdm ? 'Admin entziehen' : 'Zum Admin');
          rb.onclick = async () => {
            const { error } = await S.sb.rpc('set_member_role', { p_room: r.id, p_user: id, p_role: isAdm ? 'member' : 'admin' });
            if (error) return toast(error.message);
            r.roles.set(id, isAdm ? 'member' : 'admin'); if (id === S.me.id) r.role = isAdm ? 'member' : 'admin'; openInfo();
          };
          li.append(rb);
        }
        if (id !== S.me.id) {
          const x = mk('button', 'ghost sm', 'Entfernen');
          x.onclick = async () => { const { error } = await S.sb.rpc('remove_member', { p_room: r.id, p_user: id }); if (error) return toast(error.message); r.members = r.members.filter(m => m !== id); r.roles.delete(id); updateSub(); openInfo(); };
          li.append(x);
        }
      }
      li.style.flexWrap = 'wrap'; box.append(li);
    });
    if (r.role === 'admin') {
      box.append(mk('h4', null, 'Einladungslink'));
      box.append(mk('p', null, 'Wer den Link öffnet und angemeldet ist, tritt der Gruppe bei.'));
      const show = link => {
        box.querySelector('.linkbox')?.remove();
        const i = mk('input', 'linkbox'); i.type = 'text'; i.readOnly = true; i.value = link; i.onfocus = () => i.select(); invBox.before(i);
      };
      const invBox = mk('div', 'row');
      const cp = mk('button', 'ghost', 'Link erzeugen und kopieren');
      cp.onclick = async () => {
        const { data, error } = await S.sb.rpc('get_invite_code', { p_room: r.id }); if (error) return toast(error.message);
        const link = location.origin + location.pathname + '#join=' + data; show(link);
        try { await navigator.clipboard.writeText(link); toast('Link kopiert'); } catch { toast('Link unten markieren und kopieren'); }
      };
      const rs = mk('button', 'ghost', 'Link erneuern');
      rs.onclick = async () => {
        const { data, error } = await S.sb.rpc('reset_invite_code', { p_room: r.id }); if (error) return toast(error.message);
        show(location.origin + location.pathname + '#join=' + data); toast('Alter Link ist jetzt ungültig');
      };
      invBox.append(cp, rs); box.append(invBox);
      box.append(mk('h4', null, 'Person hinzufügen'));
      userSearch(box, async u => {
        const { error } = await S.sb.rpc('add_member', { p_room: r.id, p_username: u.username });
        if (error) return toast(error.message);
        if (!r.members.includes(u.id)) { r.members.push(u.id); r.roles.set(u.id, 'member'); }
        toast(u.username + ' hinzugefügt'); updateSub(); openInfo();
      });
    }
    const leave = mk('button', 'ghost', 'Gruppe verlassen'); leave.style.cssText = 'margin-top:18px;color:var(--danger)';
    leave.onclick = async () => {
      const { error } = await S.sb.from('room_members').delete().eq('room_id', r.id).eq('user_id', S.me.id);
      if (error) return toast(error.message);
      S.rooms.delete(r.id); S.active = null; closeModal(); $('#chat').classList.add('hidden'); $('#empty').classList.remove('hidden');
      document.body.classList.remove('in-chat'); renderRooms();
    };
    box.append(leave);
  });
}

/* Einstellungen */
$('#btn-set').onclick = () => openModal(box => {
  box.append(mk('h3', null, 'Einstellungen'));
  const mkRow = (label, btnText, fn) => {
    const li = mk('div', 'li'); const g = mk('div', 'grow', label); const b = mk('button', 'ghost', btnText); b.onclick = () => fn(b); li.append(g, b); li.style.cursor = 'default'; box.append(li); return b;
  };
  box.append(mk('h4', null, 'Profil'));
  const prow = mk('div', 'li'); prow.style.cursor = 'default'; prow.append(avatar(S.profile));
  const pg = mk('div', 'grow'); pg.append(mk('b', null, S.profile.username)); prow.append(pg);
  const pb = mk('button', 'ghost', 'Bild ändern'); pb.onclick = () => $('#file-av').click(); prow.append(pb); box.append(prow);
  const st = mk('input'); st.type = 'text'; st.maxLength = 60; st.placeholder = 'Dein Status, z. B. Lerne gerade'; st.value = S.profile.status || '';
  const stb = mk('button', 'ghost', 'Status speichern'); stb.style.marginTop = '8px';
  stb.onclick = async () => {
    const v = st.value.trim() || null;
    const { error } = await S.sb.from('profiles').update({ status: v }).eq('id', S.me.id);
    if (error) return toast('Speichern fehlgeschlagen');
    S.profile.status = v; renderMe(); toast('Status gespeichert');
  };
  box.append(st, stb);
  box.append(mk('h4', null, 'App'));
  mkRow('Design', S.theme === 'dark' ? 'Dunkel' : 'Hell', b => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; lsSet('theme', S.theme); document.documentElement.dataset.theme = S.theme; b.textContent = S.theme === 'dark' ? 'Dunkel' : 'Hell'; });
  mkRow('Ton bei neuer Nachricht', S.sound ? 'An' : 'Aus', b => { S.sound = !S.sound; lsSet('sound', S.sound ? '1' : '0'); b.textContent = S.sound ? 'An' : 'Aus'; if (S.sound) beep(); });
  mkRow('Hinweise bei neuen Nachrichten', !('Notification' in window) ? 'Nicht verfügbar' : (S.notif && Notification.permission === 'granted' ? 'An' : 'Aus'), async b => {
    if (!('Notification' in window)) return toast('Hier nicht möglich. Installiere die App über Teilen → Zum Home-Bildschirm.');
    if (S.notif) { S.notif = false; lsSet('notif', '0'); b.textContent = 'Aus'; pushUnsubscribe(false); return; }
    const perm = await Notification.requestPermission();
    S.notif = perm === 'granted'; lsSet('notif', S.notif ? '1' : '0'); b.textContent = S.notif ? 'An' : 'Aus';
    if (!S.notif) return toast('Hinweise sind in den Geräte-Einstellungen blockiert.');
    if (!pushSupported()) return toast(pushConfigured ? 'Push wird hier nicht unterstützt. Hinweise gibt es nur bei geöffneter App.' : 'Push ist noch nicht eingerichtet. Hinweise gibt es nur bei geöffneter App.');
    try { await pushSubscribe(); toast('Push-Nachrichten sind aktiv'); }
    catch (err) { toast('Push konnte nicht eingerichtet werden: ' + (err.message || err)); }
  });
  mkRow('Avatar-Farbe', 'Neu würfeln', async () => {
    const c = Math.floor(Math.random() * 360);
    const { error } = await S.sb.from('profiles').update({ color: c }).eq('id', S.me.id);
    if (!error) { S.profile.color = c; renderMe(); renderRooms(); if (S.active) renderMsgs(); }
  });
  box.append(mk('p', null, 'Tipp: Auf dem iPad in Safari auf Teilen → "Zum Home-Bildschirm", dann läuft der Chat wie eine App.'));
  mkRow(`Angemeldet als ${S.profile.username}`, 'Abmelden', async () => { await pushUnsubscribe(true); await S.sb.auth.signOut(); });
});

$('#file-av').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const blob = await compress(f, 256, .85, true);
    const path = `${S.me.id}/${Date.now()}.jpg`;
    const { error: e1 } = await S.sb.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg' });
    if (e1) throw e1;
    const old = S.profile.avatar_path;
    const { error: e2 } = await S.sb.from('profiles').update({ avatar_path: path }).eq('id', S.me.id);
    if (e2) throw e2;
    S.profile.avatar_path = path; if (old) S.sb.storage.from('avatars').remove([old]);
    renderMe(); renderRooms(); if (S.active) renderMsgs(); closeModal(); toast('Profilbild gespeichert');
  } catch (err) { toast('Hochladen fehlgeschlagen: ' + (err.message || err)); }
};
