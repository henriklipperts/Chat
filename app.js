import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const $ = s => document.querySelector(s);
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

const EMOJIS = ['😀','😂','😍','😎','🥹','😭','🤔','😴','🙌','👍','👎','🙏','🔥','❤️','🎉','✨','💯','👀'];
const REACT = ['👍','❤️','😂','😮','😢','🔥'];

const S = {
  sb: null, me: null, profile: null,
  rooms: new Map(), active: null, msgs: [], users: new Map(),
  online: new Set(), unread: new Map(), preview: new Map(),
  replyTo: null, typers: new Map(), filter: '',
  theme: lsGet('theme', 'dark'), sound: lsGet('sound', '1') === '1',
};

document.documentElement.dataset.theme = S.theme;

/* ---------- Hilfen ---------- */
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2800); }
function show(id) { for (const x of ['#setup', '#auth', '#app']) $(x).classList.toggle('hidden', x !== id); }
function hue(u) { return (u && u.color != null) ? u.color : 40; }
function avatar(u, cls = '') { const a = mk('div', 'avatar ' + cls, (u?.username || '?')[0].toUpperCase()); a.style.background = `hsl(${hue(u)},35%,32%)`; return a; }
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
function updateTitle() { const n = [...S.unread.values()].reduce((a, b) => a + b, 0); document.title = (n ? `(${n}) ` : '') + 'Salon · Chat'; }

/* ---------- Start ---------- */
const configured = SUPABASE_URL && !SUPABASE_URL.includes('DEIN') && SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.includes('DEIN');
if (!configured) show('#setup');
else init();

async function init() {
  S.sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { session } } = await S.sb.auth.getSession();
  S.sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT') location.reload(); });
  if (session) await startApp(session.user); else show('#auth');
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
}

async function loadRooms() {
  const { data: mem } = await S.sb.from('room_members').select('last_read, rooms(*)').eq('user_id', S.me.id);
  S.rooms.clear();
  (mem || []).forEach(m => { if (m.rooms) S.rooms.set(m.rooms.id, { ...m.rooms, last_read: m.last_read, members: [], lastTs: m.rooms.created_at }); });
  const ids = [...S.rooms.keys()];
  if (!ids.length) return;
  const { data: all } = await S.sb.from('room_members').select('room_id,user_id,role,profiles(*)').in('room_id', ids);
  (all || []).forEach(m => {
    S.rooms.get(m.room_id)?.members.push(m.user_id);
    if (m.profiles) S.users.set(m.user_id, m.profiles);
    const r = S.rooms.get(m.room_id); if (r && m.user_id === S.me.id) r.role = m.role;
  });
  const { data: last } = await S.sb.from('messages').select('room_id,body,user_id,created_at').in('room_id', ids).order('created_at', { ascending: false }).limit(300);
  (last || []).forEach(m => { if (!S.preview.has(m.room_id)) { S.preview.set(m.room_id, m); const r = S.rooms.get(m.room_id); if (r) r.lastTs = m.created_at; } });
  await Promise.all(ids.map(async id => {
    const r = S.rooms.get(id);
    const { count } = await S.sb.from('messages').select('id', { count: 'exact', head: true }).eq('room_id', id).gt('created_at', r.last_read).neq('user_id', S.me.id);
    S.unread.set(id, count || 0);
  }));
  updateTitle();
}

function renderMe() {
  const m = $('#me'); m.replaceChildren();
  m.append(avatar(S.profile, 'sm'));
  const t = mk('div', 'grow'); t.append(mk('b', null, S.profile.username), mk('small', null, S.me.email || ''));
  m.append(t);
}

/* ---------- Raumliste ---------- */
function renderRooms() {
  const box = $('#roomlist'); box.replaceChildren();
  const f = S.filter.toLowerCase();
  const list = [...S.rooms.values()].filter(r => !f || roomTitle(r).toLowerCase().includes(f))
    .sort((a, b) => new Date(b.lastTs) - new Date(a.lastTs));
  const groups = list.filter(r => r.kind === 'group'), dms = list.filter(r => r.kind === 'dm');
  const add = (title, arr) => {
    if (!arr.length) return;
    box.append(mk('div', 'sect', title));
    arr.forEach(r => box.append(roomItem(r)));
  };
  add('Gruppen', groups); add('Privat', dms);
  if (!list.length) { const e = mk('p', 'sect', f ? 'Nichts gefunden.' : 'Noch keine Chats. Starte mit ＋'); box.append(e); }
}
function roomItem(r) {
  const it = mk('div', 'ri' + (S.active === r.id ? ' on' : ''));
  const o = otherOf(r);
  const av = r.kind === 'dm' ? avatar(o) : groupAvatar(r.name);
  if (r.kind === 'dm' && o && S.online.has(o.id)) av.append(mk('span', 'dot'));
  const mid = mk('div', 'grow');
  mid.append(mk('div', 't', roomTitle(r)));
  const pv = S.preview.get(r.id);
  let ptxt = r.kind === 'group' && r.is_public ? 'Öffentliche Gruppe' : (r.kind === 'group' ? 'Private Gruppe' : 'Direktnachricht');
  if (pv) ptxt = (pv.user_id === S.me.id ? 'Du: ' : '') + pv.body;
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
  S.active = id; S.replyTo = null; $('#replybar').classList.add('hidden');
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
  markRead(id);
  renderRooms();
  if (innerWidth > 760) $('#inp').focus();
}
function updateSub() {
  const r = S.rooms.get(S.active); if (!r) return;
  if (r.kind === 'dm') { const o = otherOf(r); $('#ch-sub').textContent = o && S.online.has(o.id) ? '● online' : 'offline'; }
  else $('#ch-sub').textContent = `${r.members.length} Mitglieder · ${r.is_public ? 'öffentlich' : 'privat'}`;
}
async function markRead(id) {
  const r = S.rooms.get(id); if (!r) return;
  S.unread.set(id, 0); updateTitle();
  const now = new Date().toISOString(); r.last_read = now;
  S.sb.from('room_members').update({ last_read: now }).eq('room_id', id).eq('user_id', S.me.id).then(() => {});
}
$('#btn-back').onclick = () => { document.body.classList.remove('in-chat'); S.active = null; renderRooms(); };

/* ---------- Nachrichten zeichnen ---------- */
function renderMsgs(forceBottom) {
  const box = $('#msgs');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  box.replaceChildren();
  if (!S.msgs.length) box.append(mk('div', 'day', 'Noch keine Nachrichten. Sag Hallo.'));
  let lastDay = '', prev = null;
  S.msgs.forEach(m => {
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) { box.append(mk('div', 'day', fmtDay(m.created_at))); lastDay = day; prev = null; }
    const first = !prev || prev.user_id !== m.user_id || (new Date(m.created_at) - new Date(prev.created_at)) > 5 * 60000;
    box.append(msgEl(m, first)); prev = m;
  });
  if (forceBottom || near) box.scrollTop = box.scrollHeight;
}
function msgEl(m, first) {
  const mine = m.user_id === S.me.id, u = S.users.get(m.user_id);
  const r = S.rooms.get(S.active);
  const el = mk('div', 'm' + (mine ? ' me' : '') + (first ? ' first' : ''));
  el.dataset.id = m.id;
  if (!mine) { if (first && r.kind === 'group') el.append(avatar(u, 'sm')); else if (r.kind === 'group') el.append(mk('div', 'sp')); }
  const b = mk('div', 'bub');
  if (first && !mine && r.kind === 'group') b.append(mk('div', 'who', u?.username || '…'));
  if (m.reply_to) {
    const q = S.msgs.find(x => x.id === m.reply_to);
    b.append(mk('div', 'quote', q ? `${S.users.get(q.user_id)?.username || '…'}: ${q.body}` : 'Nachricht nicht mehr vorhanden'));
  }
  b.append(mk('div', 'body', m.body));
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
  b.append(mk('div', 'time', fmtTime(m.created_at)));
  el.append(b);
  const acts = mk('div', 'acts');
  const bEmo = mk('button', null, '☺'); bEmo.onclick = ev => { ev.stopPropagation(); popEmoji(ev.currentTarget, REACT, e => toggleReact(m, e)); };
  const bRe = mk('button', null, '↩'); bRe.onclick = ev => { ev.stopPropagation(); setReply(m); el.classList.remove('sel'); };
  acts.append(bEmo, bRe);
  if (mine) { const bd = mk('button', null, '🗑'); bd.onclick = ev => { ev.stopPropagation(); delMsg(m); }; acts.append(bd); }
  el.append(acts);
  el.addEventListener('click', () => { document.querySelectorAll('.m.sel').forEach(x => x !== el && x.classList.remove('sel')); el.classList.toggle('sel'); });
  return el;
}
async function toggleReact(m, emoji) {
  const had = (m.reactions || []).some(x => x.emoji === emoji && x.user_id === S.me.id);
  // sofort anzeigen, dann speichern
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
  const { data } = await S.sb.from('messages').select('room_id,body,user_id,created_at').eq('room_id', id).order('created_at', { ascending: false }).limit(1);
  if (data?.[0]) S.preview.set(id, data[0]); else S.preview.delete(id);
  renderRooms();
}
function setReply(m) {
  S.replyTo = m;
  $('#reply-text').textContent = `Antwort an ${S.users.get(m.user_id)?.username || '…'}: ${m.body}`;
  $('#replybar').classList.remove('hidden'); $('#inp').focus();
}
$('#reply-x').onclick = () => { S.replyTo = null; $('#replybar').classList.add('hidden'); };

/* ---------- Senden ---------- */
const inp = $('#inp');
inp.addEventListener('input', () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 140) + 'px'; sendTyping(); });
inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && innerWidth > 760) { e.preventDefault(); send(); } });
$('#btn-send').onclick = send;
let sending = false;
async function send() {
  const body = inp.value.trim(); if (!body || !S.active || sending) return;
  sending = true;
  const row = { room_id: S.active, user_id: S.me.id, body, reply_to: S.replyTo?.id || null };
  const { data, error } = await S.sb.from('messages').insert(row).select('*, reactions(emoji,user_id)').single();
  sending = false;
  if (error) return toast('Senden fehlgeschlagen: ' + error.message);
  inp.value = ''; inp.style.height = 'auto';
  S.replyTo = null; $('#replybar').classList.add('hidden');
  addIncoming(data, true);
}
function addIncoming(m, mine) {
  if (S.active === m.room_id && !S.msgs.some(x => x.id === m.id)) { S.msgs.push(m); renderMsgs(mine); }
  S.preview.set(m.room_id, m);
  const r = S.rooms.get(m.room_id); if (r) r.lastTs = m.created_at;
  renderRooms();
}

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
  const names = [...S.typers.entries()].filter(([k, v]) => v.room === S.active && Date.now() - v.t < 3500).map(([, v]) => v.user);
  $('#typing').textContent = names.length ? `${names.join(', ')} schreibt…` : '';
}
setInterval(renderTyping, 1000);

function subscribe() {
  S.sb.channel('db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async p => {
      const m = p.new; if (m.user_id === S.me.id) return;
      if (!S.rooms.has(m.room_id)) return;
      await userOf(m.user_id);
      m.reactions = [];
      addIncoming(m, false);
      if (S.active === m.room_id && !document.hidden) markRead(m.room_id);
      else { S.unread.set(m.room_id, (S.unread.get(m.room_id) || 0) + 1); updateTitle(); renderRooms(); beep(); }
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
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_members', filter: `user_id=eq.${S.me.id}` }, async () => {
      const had = S.active; await loadRooms(); renderRooms(); if (had && S.rooms.has(had)) updateSub();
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
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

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
    const q = inp.value.trim().replace(/[%_]/g, ''); list.replaceChildren();
    let qb = S.sb.from('profiles').select('*').neq('id', S.me.id).limit(8);
    if (q) qb = qb.ilike('username', q + '%');
    const { data } = await qb;
    (data || []).forEach(u => { S.users.set(u.id, u);
      const li = mk('div', 'li'); li.append(avatar(u, 'sm')); const g = mk('div', 'grow'); g.append(mk('b', null, u.username)); li.append(g);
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
$('#btn-info').onclick = () => {
  const r = S.rooms.get(S.active); if (!r) return;
  openModal(box => {
    box.append(mk('h3', null, roomTitle(r)));
    if (r.kind === 'dm') {
      const o = otherOf(r); const li = mk('div', 'li'); li.append(avatar(o, 'sm')); const g = mk('div', 'grow'); g.append(mk('b', null, o?.username || '?'));
      li.append(g, mk('span', null, S.online.has(o?.id) ? '● online' : 'offline')); box.append(li);
      return;
    }
    box.append(mk('p', null, r.is_public ? 'Öffentliche Gruppe' : 'Private Gruppe'));
    box.append(mk('h4', null, `Mitglieder (${r.members.length})`));
    r.members.forEach(id => {
      const u = S.users.get(id); const li = mk('div', 'li'); li.append(avatar(u, 'sm'));
      const g = mk('div', 'grow'); g.append(mk('b', null, (u?.username || '?') + (id === S.me.id ? ' (du)' : ''))); li.append(g);
      if (S.online.has(id)) li.append(mk('span', null, '●'));
      if (r.role === 'admin' && id !== S.me.id) {
        const x = mk('button', 'ghost', 'Entfernen');
        x.onclick = async () => { const { error } = await S.sb.rpc('remove_member', { p_room: r.id, p_user: id }); if (error) return toast(error.message); r.members = r.members.filter(m => m !== id); closeModal(); updateSub(); };
        li.append(x);
      }
      box.append(li);
    });
    if (r.role === 'admin') {
      box.append(mk('h4', null, 'Person hinzufügen'));
      userSearch(box, async u => {
        const { error } = await S.sb.rpc('add_member', { p_room: r.id, p_username: u.username });
        if (error) return toast(error.message);
        if (!r.members.includes(u.id)) r.members.push(u.id); toast(u.username + ' hinzugefügt'); closeModal(); updateSub();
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
};

/* Einstellungen */
$('#btn-set').onclick = () => openModal(box => {
  box.append(mk('h3', null, 'Einstellungen'));
  const mkRow = (label, btnText, fn) => {
    const li = mk('div', 'li'); const g = mk('div', 'grow', label); const b = mk('button', 'ghost', btnText); b.onclick = () => fn(b); li.append(g, b); li.style.cursor = 'default'; box.append(li); return b;
  };
  mkRow('Design', S.theme === 'dark' ? 'Dunkel' : 'Hell', b => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; lsSet('theme', S.theme); document.documentElement.dataset.theme = S.theme; b.textContent = S.theme === 'dark' ? 'Dunkel' : 'Hell'; });
  mkRow('Ton bei neuer Nachricht', S.sound ? 'An' : 'Aus', b => { S.sound = !S.sound; lsSet('sound', S.sound ? '1' : '0'); b.textContent = S.sound ? 'An' : 'Aus'; if (S.sound) beep(); });
  mkRow('Avatar-Farbe', 'Neu würfeln', async () => {
    const c = Math.floor(Math.random() * 360);
    const { error } = await S.sb.from('profiles').update({ color: c }).eq('id', S.me.id);
    if (!error) { S.profile.color = c; S.users.get(S.me.id).color = c; renderMe(); renderRooms(); if (S.active) renderMsgs(); }
  });
  mkRow(`Angemeldet als ${S.profile.username}`, 'Abmelden', async () => { await S.sb.auth.signOut(); });
});
