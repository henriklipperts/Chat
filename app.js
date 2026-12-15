import { createClient } from './vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from './config.js';
import { CATS, QUICK, MAX_EMOJI_LEN, searchEmoji } from './emoji.js';
import { linkSegments, previewUrl } from './links.js';
import { parseVideoLink, ownVideoId } from './video-links.js';
import { initPolls, loadRoomPolls, pollCard, isPollText, canDeletePoll, deletePoll, openCreatePoll, pauseLive as pausePolls, resumeLive as resumePolls } from './polls.js';
import { initExtras, popMenu, initMentions, initSwipe, mentionText, mentionsMe, openForward, canForward, cleanName, nameLen, firstGlyph, LOGIN_RE } from './extras.js';
import { initVoice, voicePlayer, waveRecorder, liveWave } from './voice.js';
import { initTour, runTours, startTour, tours as tourList } from './tour.js';
import { initFragen, check as checkFragen, pauseLive as pauseFragen, resumeLive as resumeFragen, preview as previewFrage } from './fragen.js';
import { initStreaks, readCache as readStreakCache, clearCache as clearStreakCache, load as loadStreaks, badge as streakBadge, text as streakText, onMessage as streakMsg } from './streaks.js';
import { initLogin, openChangePassword, newRecoveryCode, hasRecoveryCode } from './login.js';
import { initLegal, openLegal, legalFromHash, legalLinks, consentFields, signupMeta, checkConsent, openReport, downloadMyData, openDelete, placeholdersOpen } from './legal.js';

const $ = s => document.querySelector(s);
const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
// UUID auch dort, wo crypto.randomUUID fehlt (ältere Browser, unsichere Herkunft)
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

const S = {
  sb: null, me: null, profile: null,
  rooms: new Map(), active: null, msgs: [], pins: [], users: new Map(), reads: new Map(),
  online: new Set(), seen: new Map(), hideOnline: false, unread: new Map(), preview: new Map(), mentions: new Set(),
  replyTo: null, editing: null, typers: new Map(), filter: '',
  siteAdmin: false, banned: false, tab: 'chats',
  priv: null,   // migration-24.sql: { policy, blocked: Set, hidden: Set (haben mich blockiert), requests: [] } oder null
  theme: lsGet('theme', 'system'), accent: lsGet('accent', 'violet'), sound: lsGet('sound', '1') === '1', notif: lsGet('notif', '0') === '1', pushOn: false,
};

/* ---------- Aussehen: Theme (System / Hell / Dunkel) und Akzentfarbe ---------- */
const ACCENTS = [['violet', 'Violett', '#5B5BF0'], ['blue', 'Blau', '#2563EB'], ['green', 'Grün', '#15803D'], ['pink', 'Rosa', '#C2255C'], ['orange', 'Orange', '#C2410C'], ['gold', 'Gold', '#C9A96E']];
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function applyAppearance() {
  if (!['system', 'light', 'dark'].includes(S.theme)) S.theme = 'system';
  if (!ACCENTS.some(a => a[0] === S.accent)) S.accent = 'violet';
  const root = document.documentElement;
  root.dataset.theme = (S.theme === 'dark' || (S.theme === 'system' && darkMq.matches)) ? 'dark' : 'light';
  root.dataset.accent = S.accent;
  // Farbe der Adress-/Statusleiste an den Hintergrund anpassen (eine Angabe ohne media)
  const metas = [...document.querySelectorAll('meta[name=theme-color]')];
  metas.slice(1).forEach(m => m.remove());
  if (metas[0]) { metas[0].removeAttribute('media'); metas[0].content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#F6F6F8'; }
}
darkMq.addEventListener?.('change', () => { if (S.theme === 'system') applyAppearance(); });
applyAppearance();

/* ---------- Symbole (SVG) ---------- */
const ICONS = {
  back: '<polyline points="15 18 9 12 15 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  compose: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor"/>',
  send: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
  reply: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  chev: '<polyline points="9 18 15 12 9 6"/>',
  chevd: '<polyline points="6 9 12 15 18 9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  film: '<rect x="3" y="3" width="18" height="18" rx="3"/><polygon points="10 8.5 15.5 12 10 15.5 10 8.5" fill="currentColor"/>',
  pads: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  game: '<rect x="2" y="6" width="20" height="12" rx="6"/><line x1="7" y1="10" x2="7" y2="14"/><line x1="5" y1="12" x2="9" y2="12"/><circle cx="15.5" cy="11" r=".9" fill="currentColor"/><circle cx="18" cy="13.5" r=".9" fill="currentColor"/>',
  poll: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  forward: '<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  play: '<polygon points="7 4 20 12 7 20 7 4" fill="currentColor"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
  sound: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  play: '<polygon points="7 4 20 12 7 20 7 4" fill="currentColor"/>',
  star: '<polygon points="12 2.5 15 8.6 21.7 9.6 16.8 14.3 18 21 12 17.8 6 21 7.2 14.3 2.3 9.6 9 8.6 12 2.5"/>',
  more: '<circle cx="5" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="19" cy="12" r="1.7" fill="currentColor"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="3"/><polygon points="16 10.5 22 7 22 17 16 13.5"/>',
  videooff: '<path d="M16 16v1a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3h1m5 0h2a3 3 0 0 1 3 3v3.5l6-3.5v10"/><line x1="2" y1="2" x2="22" y2="22"/>',
  micoff: '<line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  flip: '<path d="M20 7h-3l-2-3H9L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z"/><path d="M9 13.5a3 3 0 0 1 5.2-2l.8.8"/><polyline points="15.2 10 15.2 12.4 12.8 12.4"/><path d="M15 14.5a3 3 0 0 1-5.2 2l-.8-.8"/><polyline points="8.8 18 8.8 15.6 11.2 15.6"/>',
  hangup: '<path d="M3.6 14.4c4.6-4.3 12.2-4.3 16.8 0 .6.6.6 1.5 0 2.1l-1.7 1.6c-.5.5-1.3.5-1.9.1l-2-1.4c-.4-.3-.6-.7-.6-1.2v-1.8c-2-.6-4.4-.6-6.4 0v1.8c0 .5-.2.9-.6 1.2l-2 1.4c-.6.4-1.4.4-1.9-.1l-1.7-1.6c-.6-.6-.6-1.5 0-2.1z" fill="currentColor" stroke="none"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  belloff: '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="2" y1="2" x2="22" y2="22"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  block: '<circle cx="12" cy="12" r="9"/><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"/>',
  trophy: '<path d="M8 21h8"/><line x1="12" y1="17" x2="12" y2="21"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a4 4 0 0 1-3 3.9"/><path d="M7 5H4v2a4 4 0 0 0 3 3.9"/>',
  expand: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  shrink: '<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/>',
  pen: '<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
};
function ico(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ico i-' + name);
  s.innerHTML = ICONS[name] || ''; return s;
}
function iconBtn(name, title, fn) {
  const b = mk('button'); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.append(ico(name)); if (fn) b.onclick = fn; return b;
}
// Symbole der festen Knöpfe aus index.html (data-ico="name" oder "name1 name2")
document.querySelectorAll('[data-ico]').forEach(b => b.dataset.ico.split(' ').forEach(n => b.append(ico(n))));
document.querySelectorAll('[data-tico]').forEach(b => b.prepend(ico(b.dataset.tico)));   // Tab-Leiste: Symbol über der Beschriftung

/* ---------- Hilfen ---------- */
// Kontext für polls.js und extras.js (Getter, weil S.sb erst nach dem Start existiert)
const CTX = {
  get sb() { return S.sb; }, me: () => S.me, rooms: () => S.rooms, users: () => S.users, banned: () => S.banned, active: () => S.active,
  mk, ico, iconBtn, toast: t => toast(t), avatar: (u, c) => avatar(u, c), nameOf: id => nameOf(id), openProfile: id => openProfile(id),
  openModal: b => openModal(b), closeModal: () => closeModal(), isBanError: e => isBanError(e), setBanned: on => setBanned(on),
  addIncoming: (m, mine) => addIncoming(m, mine), refreshMsg: id => refreshMsg(id),
  roomTitle: r => roomTitle(r), userOf: id => userOf(id), get mobileMq() { return mobileMq; }, linkSegments: t => linkSegments(t),
  lpGet: u => lpGet(u), jumpTo: id => jumpTo(id), voicePlayer: m => voicePlayer(m),
  previewText: m => previewText(m), roomAvatar: (r, c) => roomAvatar(r, c), isMissingColumn: e => isMissingColumn(e),
  afterInput: () => { autosize(); }, forward: m => openForward(m),
  cacheUrl: (p, url) => urlCache.set('chat-media:' + p, { url, exp: Date.now() + 3300e3 }),
  mediaUrl: p => mediaUrl(p), mediaUrlCached: p => { const c = urlCache.get('chat-media:' + p); return c && c.exp > Date.now() ? c.url : null; },
  avatarUrl: p => avatarUrl(p), crowns: () => CROWN, isSiteAdmin: () => S.siteAdmin, lsGet: (k, d) => lsGet(k, d), lsSet: (k, v) => lsSet(k, v),
  myProfile: () => S.profile,
  decor: () => DECOR, refreshAwards: () => { DECOR.at = 0; loadCrowns(true); loadDecor(true); }, openSettings: () => $('#btn-set').click(),
  // Status (status.js, migration-37.sql)
  compress: (f, max, q) => compress(f, max, q), signed: (p, b) => mediaUrl(p, b), renderRooms: () => renderRooms(),
  afterDm: async () => { await loadRooms(); renderRooms(); },
};
// Status wie bei WhatsApp (status.js, migration-37.sql): Leiste oben in der Chatliste
let statusMod = null, statusP = null;
const statusModule = () => (statusP ||= import('./status.js').then(m => (statusMod = m)));
initPolls(CTX); initExtras(CTX); initVoice(CTX);
// Flammen in Privatchats (streaks.js, migration-35.sql)
initStreaks({
  get sb() { return S.sb; }, me: () => S.me,
  redraw: () => { renderRooms(); if (S.active && S.rooms.get(S.active)?.kind === 'dm') renderHeader(); },
  blocked: rid => { const o = S.rooms.get(rid) && otherOf(S.rooms.get(rid)); return !!(o && S.priv?.blocked.has(o.id)); },
  otherName: rid => { const r = S.rooms.get(rid); return r ? otherOf(r)?.username : null; },
});
initFragen({ get sb() { return S.sb; }, me: () => S.me, mk, ico, toast: t => toast(t) });
/* Einführungs-Touren (tour.js): jede Tour in einer eigenen Datei, hier eintragen. Kommen nach Zustimmung und Fragen, je Nutzer einmal. */
const TOUR_FILES = ['./tour-videos.js', './tour-imposter.js'];
let callsMod = null;   // für die Tour: läuft gerade ein Anruf? (calls.js wird erst nach dem Start geladen)
initTour({
  get sb() { return S.sb; }, me: () => S.me, mk, ico, toast: t => toast(t), openModal: b => openModal(b), closeModal: () => closeModal(),
  setTab: t => { if (S.tab !== t) setTab(t); }, tab: () => S.tab, busy: () => !!callsMod?.busy?.() || !!S.banned,
});
let toursP = null;
function startTours() {
  toursP ||= Promise.all(TOUR_FILES.map(f => import(f).catch(() => null)));
  toursP.then(() => runTours()).catch(() => {});
}
initLegal({
  get sb() { return S.sb; }, ico, toast: t => toast(t), openModal: b => openModal(b), closeModal: () => closeModal(),
  profile: () => S.profile, isSiteAdmin: () => S.siteAdmin,
  signOut: async () => { await pushUnsubscribe(true); await S.sb.auth.signOut(); location.reload(); },
  afterDelete: async () => { dropListCache(); try { await pushUnsubscribe(false); } catch {} try { await S.sb.auth.signOut(); } catch {} lsSet('tab', 'chats'); setTimeout(() => location.reload(), 900); },
});
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3000); }
function show(id) { for (const x of ['#setup', '#auth', '#app']) $(x).classList.toggle('hidden', x !== id); }
function hue(u) { return (u && u.color != null) ? u.color : 40; }
function avatarUrl(path) { return S.sb.storage.from('avatars').getPublicUrl(path).data.publicUrl; }
// Bild als Hintergrund. Lädt es nicht, bleibt der Buchstabe sichtbar.
const imgState = new Map();   // URL → 'pending' | 'ok' | 'bad'
function setImg(a, url) {
  if (imgState.get(url) === 'bad') return;
  a.classList.add('img'); a.style.backgroundImage = `url("${url}")`;
  if (imgState.has(url)) return;
  imgState.set(url, 'pending');
  const t = new Image();
  t.onload = () => imgState.set(url, 'ok');
  t.onerror = () => {
    imgState.set(url, 'bad');
    document.querySelectorAll('.avatar.img').forEach(el => { if (el.style.backgroundImage.includes(url)) { el.classList.remove('img'); el.style.backgroundImage = ''; } });
  };
  t.src = url;
}
function avatar(u, cls = '') {
  const a = mk('div', 'avatar ' + cls, firstGlyph(u?.username));
  a.style.backgroundColor = `hsl(${hue(u)},42%,38%)`;
  if (u?.avatar_path) setImg(a, avatarUrl(u.avatar_path));
  crownOn(a, u?.id);
  return a;
}
/* ---------- Wochensieger (migration-32.sql): Krone am Profilbild, eine Woche lang ----------
   Eine Abfrage (rank_crowns) beim Start und dann höchstens stündlich, gemerkt in localStorage. Fehlt die Migration, passiert nichts. */
const CROWN = { u: new Map(), w: null, list: [], at: 0, off: false, busy: null, key: '' };
const CR_KEY = 'crowns-v1';
function crownOn(a, id) {
  const ks = id && CROWN.u.get(id); if (!ks || !ks.length) return a;
  const c = mk('span', 'crown', '👑'); c.setAttribute('aria-hidden', 'true');
  a.append(c); a.classList.add('crowned');
  a.title = 'Wochensieger: ' + ks.map(k => k[1]).join(', ');
  return a;
}
function applyCrowns(data, at) {
  const key = JSON.stringify(data?.u || {}) + (data?.w || '');
  CROWN.u = new Map(Object.entries(data?.u || {})); CROWN.w = data?.w || null; CROWN.list = data?.list || []; CROWN.at = at;
  CROWN.me = Array.isArray(data?.me) ? data.me : null;   // eigene Siege, auch mit ausgeschalteter Krone (migration-34.sql)
  if (key === CROWN.key) return false;
  CROWN.key = key; return true;
}
function readCrownCache(me) {
  try { const c = JSON.parse(lsGet(CR_KEY, 'null')); if (c && c.me === me && c.data) applyCrowns(c.data, 0); } catch {}
}
// Montag der laufenden Woche in deutscher Zeit (wie die Datenbank), als 'JJJJ-MM-TT'
function curWeek() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Berlin' }));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function loadCrowns(force) {
  if (!S.me || CROWN.off || CROWN.busy) return CROWN.busy;
  // neu laden: beim Start, nach einer Stunde oder wenn eine neue Woche begonnen hat
  const lw = CROWN.w ? new Date(new Date(CROWN.w + 'T12:00:00Z').getTime() + 7 * 864e5).toISOString().slice(0, 10) : null;
  loadDecor(force);
  if (!force && CROWN.at && Date.now() - CROWN.at < 36e5 && lw === curWeek()) return null;
  CROWN.busy = S.sb.rpc('rank_crowns').then(({ data, error }) => {
    if (error) { if (error.code === 'PGRST202' || error.code === '42883' || /rank_crowns/.test(error.message || '')) CROWN.off = true; return; }
    const changed = applyCrowns(data, Date.now());
    try { localStorage.setItem(CR_KEY, JSON.stringify({ me: S.me.id, data })); } catch {}
    if (changed) refreshCrownViews();
    crownCheer();
  }, () => {}).finally(() => { CROWN.busy = null; });
  return CROWN.busy;
}
function refreshCrownViews() {
  if (S.profile) renderMe();
  renderRooms();
  if (S.active) { renderHeader(); renderMsgs(); }
  if (rankP) rankP.then(m => m.redraw?.()).catch(() => {});
}
// Einmal pro Woche: „Du bist Wochensieger!“ (erst wenn nichts anderes offen ist)
function crownCheer(tries = 0) {
  const mine = CROWN.me || CROWN.u.get(S.me?.id); if (!mine?.length || !CROWN.w || S.banned) return;
  const k = 'crown-cheer:' + S.me.id; if (lsGet(k, '') === CROWN.w) return;
  if (!$('#modal').classList.contains('hidden') || document.querySelector('.ask, .tour') || document.hidden) {
    if (tries < 20) setTimeout(() => crownCheer(tries + 1), 4000);
    return;
  }
  lsSet(k, CROWN.w);
  awardsModule().then(m => m.cheer(CTX, mine)).catch(() => {});
}
/* ---------- Banner in der Chatliste und Lieblings-Abzeichen (migration-34.sql) ----------
   profile_decor() zusammen mit den Kronen (beim Start, stündlich, nach eigenen Änderungen), gemerkt in localStorage. */
const DECOR = { u: new Map(), at: 0, off: false, busy: null, key: '' };
const DC_KEY = 'decor-v1';
function applyDecor(data) {
  const key = JSON.stringify(data || {});
  DECOR.u = new Map(Object.entries(data && typeof data === 'object' ? data : {}));
  if (key === DECOR.key) return false;
  DECOR.key = key; return true;
}
function readDecorCache(me) {
  try { const c = JSON.parse(lsGet(DC_KEY, 'null')); if (c && c.me === me && c.data) applyDecor(c.data); } catch {}
}
function loadDecor(force) {
  if (!S.me || DECOR.off || DECOR.busy) return DECOR.busy;
  if (!force && DECOR.at && Date.now() - DECOR.at < 36e5) return null;
  DECOR.busy = S.sb.rpc('profile_decor').then(({ data, error }) => {
    if (error) { if (error.code === 'PGRST202' || error.code === '42883' || /profile_decor/.test(error.message || '')) DECOR.off = true; return; }
    DECOR.at = Date.now();
    try { localStorage.setItem(DC_KEY, JSON.stringify({ me: S.me.id, data })); } catch {}
    if (applyDecor(data)) refreshCrownViews();
  }, () => {}).finally(() => { DECOR.busy = null; });
  return DECOR.busy;
}
const okBanner = b => b && /^#[0-9a-f]{6}$/i.test(b.c1) && /^#[0-9a-f]{6}$/i.test(b.c2) && Number.isFinite(+b.ang);
// Banner als Hintergrund (Farbverlauf, Bild, Emoji-Muster) – wie awards.js, aber ohne das Modul zu laden
function paintBanner(el, b) {
  const g = `linear-gradient(${+b.ang}deg, ${b.c1}, ${b.c2})`;
  el.style.backgroundImage = b.img && /^[0-9a-f-]{36}\/banner-\d+\.jpg$/.test(b.img) ? `url("${avatarUrl(b.img)}"), ${g}` : g;
  if (b.pat) { const p = mk('div', 'bn-pat', Array(48).fill(b.pat).join(' ')); p.setAttribute('aria-hidden', 'true'); el.append(p); }
  return el;
}
// Zeile (Chatliste, Mitglieder, eigenes Profil oben) mit dem Banner der Person hinterlegen
function bannerRow(el, id) {
  const b = id && DECOR.u.get(id)?.b; if (!okBanner(b)) return el;
  const bg = paintBanner(mk('div', 'row-bn'), b); bg.setAttribute('aria-hidden', 'true');
  el.prepend(bg); el.classList.add('bnr');
  return el;
}
// Lieblings-Abzeichen neben dem Namen
function featBadge(id) {
  const f = id && DECOR.u.get(id)?.f; if (!Array.isArray(f) || !f[2]) return null;
  const s = mk('span', 'fbadge', f[2]); s.title = `Wochensieger ${f[1] || ''}`.trim(); s.setAttribute('aria-label', s.title);
  return s;
}
let awardsP = null;
const awardsModule = () => (awardsP ||= import('./awards.js'));
function groupAvatar(name, cls = '', path = null) {
  const a = mk('div', 'avatar grp ' + cls, firstGlyph(name, '#'));
  if (path) setImg(a, avatarUrl(path));
  return a;
}
// Avatar eines Raums: Privatchat = Profilbild der anderen Person, Gruppe = Gruppenbild (sonst Anfangsbuchstabe)
function roomAvatar(r, cls = '') { return r.kind === 'dm' ? avatar(otherOf(r), cls) : groupAvatar(r.name, cls, r.avatar_path); }
function makeClk(el, fn) { el.classList.add('clk'); el.onclick = ev => { ev.stopPropagation(); fn(ev); }; return el; }
function fmtTime(t) { return new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
function fmtDay(t) {
  const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5);
  if (d.toDateString() === n.toDateString()) return 'Heute';
  if (d.toDateString() === y.toDateString()) return 'Gestern';
  return d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
}
// Ein gemeinsamer AudioContext, der nach dem Ton wieder schläft. Früher gab es pro Nachricht einen neuen, der nie geschlossen
// wurde: Jeder offene AudioContext hält den Audio-Teil des Geräts wach und kostet dauerhaft Akku.
let beepAc = null, beepT = 0;
function beep() {
  if (!S.sound) return;
  try {
    const a = beepAc ||= new (window.AudioContext || window.webkitAudioContext)();
    if (a.state === 'suspended') a.resume().catch(() => {});
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.value = 740; g.gain.value = .05; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .12);
    clearTimeout(beepT); beepT = setTimeout(() => { if (beepAc?.state === 'running') beepAc.suspend().catch(() => {}); }, 400);
  } catch {}
}
async function userOf(id) {
  if (S.users.has(id)) return S.users.get(id);
  const { data } = await S.sb.from('profiles').select('*').eq('id', id).maybeSingle();
  if (data) S.users.set(id, data);
  return data;
}
// Mehrere unbekannte Profile mit einer Abfrage laden (statt einer pro Person)
async function usersOf(ids) {
  const miss = [...new Set(ids)].filter(id => id && !S.users.has(id));
  if (!miss.length) return;
  const { data } = await S.sb.from('profiles').select('*').in('id', miss);
  (data || []).forEach(u => S.users.set(u.id, u));
}
function roomTitle(r) {
  if (r.kind === 'group') return r.name || 'Gruppe';
  const o = r.members.find(m => m !== S.me.id);
  return (S.users.get(o)?.username) || 'Unbekannt';
}
function otherOf(r) { return r.kind === 'dm' ? S.users.get(r.members.find(m => m !== S.me.id)) : null; }
function updateTitle() {
  let n = 0; S.unread.forEach((c, id) => { if (!S.rooms.get(id)?.muted) n += c; });   // stumme Chats zählen nicht mit
  document.title = (n ? `(${n}) ` : '') + 'Chat';
  const tb = $('#tab-badge'); tb.textContent = n > 99 ? '99+' : String(n); tb.classList.toggle('hidden', !n);
}
function previewText(m) {
  if (m.media_type === 'audio') return '🎤 Sprachnachricht';
  if (m.media_type === 'sound') return '🔊 ' + (m.body || 'Sound');
  if (m.media_type === 'image') {
    const n = Array.isArray(m.media) ? m.media.length : 1;
    return m.body && !isSysMsg(m.body) ? '📷 ' + m.body : n > 1 ? `📷 ${n} Fotos` : '📷 Foto';
  }
  return m.body || '';
}
/* ---------- Links im Nachrichtentext ---------- */
// Baut den Text aus Textknoten und <a>-Elementen (nie als HTML). Nur http, https und mailto werden zu Links.
function richText(text) {
  const f = document.createDocumentFragment();
  for (const s of linkSegments(text)) {
    if (!s.href || !/^(?:https?:|mailto:)/i.test(s.href)) { f.append(mentionText(s.text)); continue; }   // @Namen hervorheben (nur Gruppen)
    const a = mk('a', 'lnk', s.text); a.href = s.href; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
    if (s.title) a.title = s.title;
    f.append(a);
  }
  return f;
}

/* ---------- Link-Vorschau (Edge Function link-preview) ---------- */
const LP = { done: new Map(), req: new Map(), wait: [], run: 0, off: false };   // done: url → Daten|null, req: url → Promise
function lpPump() {
  while (LP.run < 3 && LP.wait.length) {
    LP.run++;
    LP.wait.pop()().finally(() => { LP.run--; lpPump(); });   // zuletzt angefragt (= neueste, unten sichtbare Nachricht) zuerst
  }
}
function lpGet(url) {
  if (LP.off) return Promise.resolve(null);
  if (!LP.req.has(url)) LP.req.set(url, new Promise(res => {
    LP.wait.push(async () => {
      let out = null;
      try {
        const { data, error } = await S.sb.functions.invoke('link-preview', { body: { url } });
        if (error?.context?.status === 404) LP.off = true;   // Function nicht ausgeliefert: für diese Sitzung nicht weiter versuchen
        if (!error && data?.ok) out = lpClean(data);
      } catch {}
      LP.done.set(url, out); res(out);
    });
    lpPump();
  }));
  return LP.req.get(url);
}
// Antwort des Servers nie blind übernehmen: nur Text, Bild und Favicon nur über https
function lpClean(d) {
  const str = (v, n) => typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : '';
  const https = v => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
  const o = { title: str(d.title, 140), description: str(d.description, 220), site: str(d.site_name, 80), image: https(d.image), favicon: https(d.favicon) };
  return o.title || o.description ? o : null;
}
function lpCard(url, d, onLoad) {
  const a = mk('a', 'lpc'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
  if (d.image) {
    const im = mk('img', 'lpi'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer';
    im.onerror = () => im.remove(); if (onLoad) im.onload = onLoad;
    im.src = d.image; a.append(im);
  }
  const t = mk('div', 'lpt');
  let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
  const s = mk('div', 'lps');
  if (d.favicon) { const fi = mk('img'); fi.alt = ''; fi.referrerPolicy = 'no-referrer'; fi.onerror = () => fi.remove(); fi.src = d.favicon; s.append(fi); }
  s.append(mk('span', null, d.site && d.site.toLowerCase() !== host ? `${d.site} · ${host}` : host));
  t.append(s);
  if (d.title) t.append(mk('div', 'lpn', d.title));
  if (d.description) t.append(mk('div', 'lpd', d.description));
  a.append(t);
  return a;
}
// Karte nachträglich in die (inzwischen evtl. neu gezeichnete) Blase setzen
function lpInsert(m, url, d) {
  const bub = msgNode(m.id)?.querySelector('.bub');
  if (!bub || bub.querySelector('.lpc')) return;
  keepView(() => bub.insertBefore(lpCard(url, d, settle), bub.querySelector(':scope > .time')));
}

// Meldungen von update_group (Gruppe umbenannt, Gruppenbild geändert) sind normale Nachrichten, werden aber dezenter gezeigt
function isSysMsg(b) { return /^(✏️ hat die Gruppe in „.*“ umbenannt|🖼️ hat das Gruppenbild (geändert|entfernt))$/.test(b || ''); }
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
// Signierte Links gelten eine Stunde. Sie werden auf dem Gerät gemerkt: Nach dem Neuladen bekommt dasselbe Foto denselben
// Link, kommt also aus dem Zwischenspeicher (Browser/Service Worker), statt neu signiert und neu heruntergeladen zu werden.
const UC_KEY = 'signed-urls-v1';
const urlCache = (() => {
  const m = new Map();
  try { const now = Date.now(); Object.entries(JSON.parse(lsGet(UC_KEY, '{}')) || {}).forEach(([k, v]) => { if (v && v.exp > now + 60e3 && typeof v.url === 'string') m.set(k, v); }); } catch {}
  return m;
})();
let ucT = 0;
function writeUrls() {
  clearTimeout(ucT); ucT = 0;
  const now = Date.now(), keep = [...urlCache].filter(([k, v]) => k.startsWith('chat-media:') && v.exp > now + 60e3).slice(-400);
  try { lsSet(UC_KEY, JSON.stringify(Object.fromEntries(keep))); } catch {}
}
function saveUrls() { clearTimeout(ucT); ucT = setTimeout(writeUrls, 1000); }
addEventListener('pagehide', () => { if (ucT) writeUrls(); });
// Alle Anfragen aus einem Durchlauf (z. B. Chat öffnen) werden gesammelt und mit EINER Anfrage je Bucket signiert
const urlWait = new Map(); let urlBatch = null;
function mediaUrl(path, bucket = 'chat-media') {
  const k = bucket + ':' + path, c = cachedUrl(path, bucket); if (c) return Promise.resolve(c);
  if (urlWait.has(k)) return urlWait.get(k);
  if (!urlBatch) { urlBatch = new Map(); queueMicrotask(flushUrls); }
  const p = new Promise(res => urlBatch.set(k, { path, bucket, res }));
  urlWait.set(k, p); return p;
}
function flushUrls() {
  const batch = urlBatch; urlBatch = null;
  const byBucket = new Map(); batch.forEach((v, k) => { if (!byBucket.has(v.bucket)) byBucket.set(v.bucket, []); byBucket.get(v.bucket).push(k); });
  byBucket.forEach(async (keys, bucket) => {
    const st = S.sb.storage.from(bucket), paths = keys.map(k => batch.get(k).path); let out = [];
    try {
      if (st.createSignedUrls && paths.length > 1) out = (await st.createSignedUrls(paths, 3600)).data || [];
      else out = await Promise.all(paths.map(async p => ({ path: p, signedUrl: (await st.createSignedUrl(p, 3600)).data?.signedUrl })));
    } catch {}
    keys.forEach(k => {
      const { path, res } = batch.get(k), hit = out.find(x => x && x.path === path && x.signedUrl);
      if (hit) urlCache.set(k, { url: hit.signedUrl, exp: Date.now() + 3300e3 });
      urlWait.delete(k); res(hit ? hit.signedUrl : null);
    });
    saveUrls();
  });
}
// Sofort verfügbare (zwischengespeicherte) URL. iOS spielt Ton nur ab, wenn play() direkt im Tipp passiert, also ohne Warten auf das Netz.
function cachedUrl(path, bucket = 'chat-media') { const c = urlCache.get(bucket + ':' + path); return c && c.exp > Date.now() ? c.url : null; }
// Viele Sound-URLs auf einmal holen (Soundboard), damit ein Tipp sofort abspielen kann
async function prefetchSoundUrls(paths) {
  const need = [...new Set(paths)].filter(p => !cachedUrl(p, 'sounds'));
  for (let i = 0; i < need.length; i += 100) {
    const part = need.slice(i, i + 100);
    const { data } = await S.sb.storage.from('sounds').createSignedUrls(part, 3600);
    (data || []).forEach(d => { if (d.signedUrl && d.path) urlCache.set('sounds:' + d.path, { url: d.signedUrl, exp: Date.now() + 3300e3 }); });
  }
}

/* ---------- Sounds abspielen ---------- */
// Ein gemeinsamer Player für Soundboard und Sound-Nachrichten: es spielt immer nur ein Sound. Schlüssel = Sound-ID.
// Elemente mit data-clip="<id>" bekommen beim Abspielen die Klasse .playing und den Fortschritt als --p (0..1).
const PL = { a: null, key: null, dur: 0, raf: 0 };
function plPaint(all) {
  const a = PL.a, d = (a && isFinite(a.duration) && a.duration) || PL.dur;
  const p = PL.key && a && d ? Math.min(1, a.currentTime / d) : 0;
  const els = all ? document.querySelectorAll('[data-clip]') : document.querySelectorAll(`[data-clip="${PL.key}"]`);
  els.forEach(el => { const on = !!PL.key && el.dataset.clip === PL.key; el.classList.toggle('playing', on); el.style.setProperty('--p', on ? p.toFixed(3) : '0'); });
}
function plLoop() { cancelAnimationFrame(PL.raf); if (!PL.key) return; plPaint(false); PL.raf = requestAnimationFrame(plLoop); }
function stopClip() {
  if (PL.a) PL.a.pause();
  PL.key = null; cancelAnimationFrame(PL.raf); plPaint(true);
}
function playClip(key, url, durMs) {
  if (!url) return toast('Sound ist gerade nicht erreichbar');
  if (!PL.a) {
    PL.a = new Audio(); PL.a.preload = 'auto'; PL.a.setAttribute('playsinline', '');
    PL.a.addEventListener('ended', stopClip);
  }
  if (PL.key === key && !PL.a.paused) return stopClip();
  PL.a.pause(); PL.key = key; PL.dur = (durMs || 0) / 1000;
  PL.a.src = url;
  const pr = PL.a.play();
  if (pr) pr.catch(err => {
    if (PL.key !== key || err.name === 'AbortError') return;
    stopClip();
    toast(err.name === 'NotAllowedError' ? 'Tippe nochmal zum Abspielen' : 'Dieses Format kann dein Gerät nicht abspielen');
  });
  plPaint(true); plLoop();
}
const fmtDur = ms => { const s = Math.max(0, Math.round((ms || 0) / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// Sound-Infos für Sound-Nachrichten im Chat (Emoji, Datei, Länge)
const SND = new Map();   // id → { id, name, emoji, path, duration_ms }
const sndReq = new Map();
function soundInfo(id) {
  if (SND.has(id)) return Promise.resolve(SND.get(id));
  if (!sndReq.has(id)) sndReq.set(id, S.sb.from('sounds').select('id,name,emoji,path,duration_ms').eq('id', id).maybeSingle()
    .then(({ data }) => { if (data) SND.set(id, data); sndReq.delete(id); return data || null; }));
  return sndReq.get(id);
}
async function loadSoundInfos(ids) {
  const need = [...new Set(ids)].filter(id => id && !SND.has(id)); if (!need.length) return;
  const { data } = await S.sb.from('sounds').select('id,name,emoji,path,duration_ms').in('id', need);
  (data || []).forEach(x => SND.set(x.id, x));
  await prefetchSoundUrls((data || []).map(x => x.path));
}
function soundChip(m) {
  const id = m.sound_id, info = id ? SND.get(id) : null;
  const bt = mk('button', 'sndmsg'); bt.type = 'button';
  const em = mk('span', 'snd-e', id ? (info?.emoji || '🔊') : '🔇');
  const tx = mk('span', 'snd-t'), sub = mk('small', null, id ? (info ? fmtDur(info.duration_ms) : 'Sound') : 'Sound wurde gelöscht');
  tx.append(mk('b', null, m.body || 'Sound'), sub);
  const pi = mk('span', 'snd-p'); pi.append(ico('play'), ico('stop'));
  bt.append(em, tx, pi);
  if (!id) { bt.disabled = true; bt.setAttribute('aria-label', `Sound ${m.body || ''} wurde gelöscht`); return bt; }
  bt.dataset.clip = id; bt.setAttribute('aria-label', `Sound ${m.body || ''} abspielen`);
  if (PL.key === id) bt.classList.add('playing');
  const ready = i => { em.textContent = i.emoji || '🔊'; sub.textContent = fmtDur(i.duration_ms); mediaUrl(i.path, 'sounds'); };
  if (info) ready(info); else soundInfo(id).then(i => { if (i) ready(i); else { em.textContent = '🔇'; sub.textContent = 'Sound wurde gelöscht'; } });
  bt.onclick = async ev => {
    ev.stopPropagation();
    if (PL.key === id && PL.a && !PL.a.paused) return stopClip();
    const i = SND.get(id) || await soundInfo(id); if (!i) return toast('Sound wurde gelöscht');
    playClip(id, cachedUrl(i.path, 'sounds') || await mediaUrl(i.path, 'sounds'), i.duration_ms);
  };
  return bt;
}

/* ---------- Start ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // Tipp auf eine Push-Benachrichtigung, während die App schon offen ist
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type === 'open-room' && S.me && S.rooms.has(e.data.room)) openRoom(e.data.room);
    if (e.data?.type === 'open-hash' && S.me && /^#(video|videos)=[\w-]+$/.test(e.data.hash || '')) location.hash = e.data.hash;   // Video-Mitteilungen
    if (e.data?.type === 'fragen' && S.me) checkFragen(true);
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
// Geteiltes Video: #video=<id>
function openVideoFromHash() {
  if (/#videos=notifs/.test(location.hash)) {   // Push "… gefällt dein Video": Glocke im Videos-Tab öffnen
    history.replaceState(null, '', location.pathname + location.search);
    setTab('vid');
    videosModule().then(mod => mod.openNotifications(videoCtx(), $('#vid'))).catch(e => toast('Videos konnten nicht geladen werden: ' + (e.message || e)));
    return;
  }
  const m = location.hash.match(/video=([0-9a-f-]{36})/i); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  setTab('vid');
  videosModule().then(mod => mod.openVideo(videoCtx(), $('#vid'), m[1])).catch(e => toast('Videos konnten nicht geladen werden: ' + (e.message || e)));
}
addEventListener('hashchange', () => { if (legalFromHash()) return; if (S.me) { openRoomFromHash(); openVideoFromHash(); } });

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
  // Anmeldung im Browser speichern und selbst erneuern: man bleibt angemeldet, bis man sich abmeldet
  S.sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  let { data: { session }, error: se } = await S.sb.auth.getSession();
  // Abgelaufenes Token und gerade kein Internet: Supabase liefert dann keine Sitzung, die gespeicherte Anmeldung bleibt
  // aber gültig. Nicht die Anmeldeseite zeigen, sondern warten und erneut versuchen.
  for (let i = 0; !session && se && /fetch|network|Retryable|Load failed/i.test(`${se.name} ${se.message}`) && !S.me && i < 40; i++) {
    show('#auth'); $('#a-msg').className = 'msg-line ok'; $('#a-msg').textContent = 'Keine Verbindung. Du bleibst angemeldet, es geht weiter, sobald du Internet hast…';
    await new Promise(r => setTimeout(r, Math.min(2000 * (i + 1), 15000)));
    ({ data: { session }, error: se } = await S.sb.auth.getSession());
  }
  if (S.me) return;   // inzwischen über das Formular angemeldet
  if (session) $('#a-msg').textContent = '';
  S.sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { dropListCache(); location.reload(); } });
  legalFromHash();
  if (session) await startApp(session.user);
  else { show('#auth'); if (pendingJoin()) { $('#a-msg').className = 'msg-line ok'; $('#a-msg').textContent = 'Du wurdest in eine Gruppe eingeladen. Melde dich an oder registriere dich.'; } }
}

/* ---------- Auth (login.js: nur Benutzername und Passwort) ---------- */
// Registrierung: Alter und Zustimmung (legal.js); unten im Login-Fenster die Links zu den Rechtstexten
const CONSENT = consentFields(); CONSENT.el.classList.add('hidden'); $('#a-go').before(CONSENT.el);
$('#auth .panel').append(legalLinks());
initLogin({
  get sb() { return S.sb; }, consent: CONSENT, signupMeta, startApp: (u, c) => startApp(u, c), ico, toast: t => toast(t),
  openModal: b => openModal(b), closeModal: () => closeModal(), profile: () => S.profile,
});

/* ---------- App laden ---------- */
async function startApp(user, consent) {
  S.me = user;
  readCrownCache(user.id); readStreakCache(user.id); readDecorCache(user.id);
  // Schneller Start: Profil, Chatliste, Zustimmung und Admin-Status gleichzeitig laden (vorher nacheinander).
  // Wer schon einmal angemeldet war, sieht die Chatliste vom letzten Mal sofort; sie wird dann aufgefrischt.
  const cached = !consent && readListCache(user.id);
  if (cached) { show('#app'); renderMe(); setBanned(!!S.profile.banned_at); setTab(lsGet('tab', 'chats'), false); renderRoomsNow(); }
  let profErr = null;
  const loadProf = () => S.sb.from('profiles').select('*').eq('id', user.id).maybeSingle()
    .then(({ data, error }) => { profErr = error || null; if (data) { S.profile = data; S.users.set(data.id, data); } return data; }, e => { profErr = e; return null; });
  S.profileP = loadProf();
  const roomsP = loadRooms();
  const consentP = checkConsent(consent);
  checkSiteAdmin();
  let p = await S.profileP;
  // Keine Verbindung: nicht abmelden, sondern weiter versuchen (wer schon einmal hier war, sieht so lange die alte Liste)
  for (let i = 0; !p && profErr && i < 40; i++) {
    if (i === 0) toast(cached ? 'Keine Verbindung. Du siehst den Stand vom letzten Mal.' : 'Keine Verbindung… wird erneut versucht');
    await new Promise(r => setTimeout(r, Math.min(2000 * (i + 1), 15000)));
    S.profileP = loadProf(); p = await S.profileP;
  }
  if (!p) { toast(profErr ? 'Keine Verbindung zum Server. Bitte später neu laden.' : 'Profil wird angelegt… bitte kurz neu laden.'); if (!cached) show('#auth'); return; }
  // Nutzungsbedingungen/Datenschutz: ohne aktuelle Zustimmung erst der Dialog (fehlt migration-18.sql, geht es einfach weiter)
  await consentP;
  if (!cached) show('#app');
  renderMe();
  checkFragen(true);   // Fragen vom Admin (migration-21.sql): offene sofort als Vollbild
  startTours();        // Neues in der App zeigen (tour.js), erst wenn Fragen und Zustimmung durch sind
  setBanned(!!p.banned_at);
  checkForcedLogout(p.logout_at);
  if (!cached) setTab(lsGet('tab', 'chats'), false);
  openVideoFromHash();
  await roomsP;
  statusModule().then(m => { m.init(CTX); renderRooms(); }).catch(() => {});
  S.hideOnline = lsGet('hide-online:' + user.id, '0') === '1';
  subscribe();
  renderRoomsNow();
  loadSeen(); touchSeen(); refreshVidBadge(true);
  idle(() => loadCrowns(true));
  idle(() => loadStreaks(true));
  // Anrufe (calls.js) erst laden, wenn die Chatliste steht und der Browser kurz Luft hat
  idle(() => callsModule().then(m => { m.subscribe(); m.checkIncoming(); }).catch(() => {}));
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
// Lädt alles in neue Maps und tauscht erst am Ende aus. Vorher wurde die Liste geleert und während des Ladens
// fehlten kurz alle Chats (Liste blinkte, Live-Nachrichten in der Zeit gingen verloren).
async function loadRooms() {
  const seq = ++_loadSeq;
  if (S.mig19 !== false) {
    const { data, error } = await S.sb.rpc('my_chat_list');
    if (seq !== _loadSeq) return;
    if (!error && data && Array.isArray(data.rooms)) return applyChatList(data, seq);
    if (error?.code === 'PGRST202' || error?.code === '42883') S.mig19 = false;   // migration-19.sql noch nicht ausgeführt
    else if (error) return;
  }
  const { data: mem, error } = await S.sb.from('room_members').select('last_read, rooms(*)').eq('user_id', S.me.id);
  if (error || seq !== _loadSeq) return;
  const rooms = new Map(), reads = new Map();
  (mem || []).forEach(m => { if (m.rooms) rooms.set(m.rooms.id, { ...m.rooms, last_read: m.last_read, members: [], roles: new Map(), lastTs: m.rooms.created_at }); });
  const ids = [...rooms.keys()];
  if (ids.length) {
    const [{ data: all }, { data: last }] = await Promise.all([
      S.sb.from('room_members').select('room_id,user_id,role,last_read,profiles(*)').in('room_id', ids),
      S.sb.from('messages').select('id,room_id,body,user_id,created_at,media_type').in('room_id', ids).order('created_at', { ascending: false }).limit(300),
    ]);
    if (seq !== _loadSeq) return;
    (all || []).forEach(m => {
      const r = rooms.get(m.room_id); if (!r) return;
      if (!r.members.includes(m.user_id)) r.members.push(m.user_id);
      r.roles.set(m.user_id, m.role);
      if (m.user_id === S.me.id) r.role = m.role;
      if (!reads.has(m.room_id)) reads.set(m.room_id, new Map());
      reads.get(m.room_id).set(m.user_id, m.last_read);
      if (m.profiles) S.users.set(m.user_id, m.profiles);
    });
    const seen = new Set();
    (last || []).forEach(m => {
      if (seen.has(m.room_id)) return; seen.add(m.room_id);
      const pv = S.preview.get(m.room_id);
      if (!pv || tsOf(m) >= tsOf(pv) || !pv.id) S.preview.set(m.room_id, m);
    });
    rooms.forEach((r, id) => { const pv = S.preview.get(id); if (pv && tsOf(pv) > tsOf({ created_at: r.lastTs })) r.lastTs = pv.created_at; });
    // ungelesene Erwähnungen unter den letzten Nachrichten (für das @ in der Chatliste)
    if (!S.profile && S.profileP) await S.profileP;
    if (seq !== _loadSeq) return;
    S.mentions.clear();
    (last || []).forEach(m => { const r = rooms.get(m.room_id); if (r?.kind === 'group' && m.user_id !== S.me.id && new Date(m.created_at) > new Date(r.last_read) && mentionsMe(m.body, S.profile?.username)) S.mentions.add(m.room_id); });
  }
  S.rooms = rooms; S.reads = reads;
  // eigener, noch nicht gespeicherter Gelesen-Stand gewinnt
  RD.forEach((ts, id) => { const r = rooms.get(id); if (r) { r.last_read = ts; if (!reads.has(id)) reads.set(id, new Map()); reads.get(id).set(S.me.id, ts); } });
  await loadUnread(ids);
  if (seq !== _loadSeq) return;
  updateTitle();
  saveListCache();
}
// Chatliste aus my_chat_list() (migration-19.sql): alles in einer Antwort
async function applyChatList(data, seq) {
  (data.profiles || []).forEach(p => { if (p?.id) S.users.set(p.id, p); });
  const rooms = new Map(), reads = new Map(), unread = new Map(), ment = new Set();
  data.rooms.forEach(x => {
    const r = x.room; if (!r?.id) return;
    const room = { ...r, last_read: x.last_read, role: x.role, members: [], roles: new Map(), lastTs: r.created_at, muted: !!x.muted, req: x.req || null };
    const rd = new Map();
    (x.members || []).forEach(m => { if (!room.members.includes(m.user_id)) room.members.push(m.user_id); room.roles.set(m.user_id, m.role); rd.set(m.user_id, m.last_read); });
    // Eigene offene Chat-Anfrage (migration-24.sql): die angefragte Person ist noch kein Mitglied, gehört aber in den Chat
    if (room.req?.to && !room.members.includes(room.req.to)) room.members.push(room.req.to);
    reads.set(r.id, rd);
    rooms.set(r.id, room);
    unread.set(r.id, Number(x.unread) || 0);
    if (x.last) { const pv = S.preview.get(r.id); if (!pv || tsOf(x.last) >= tsOf(pv) || !pv.id) S.preview.set(r.id, x.last); }
    const pv = S.preview.get(r.id); if (pv && tsOf(pv) > tsOf({ created_at: room.lastTs })) room.lastTs = pv.created_at;
    if (Array.isArray(x.ment) && x.ment.length) ment.add(r.id);
  });
  // Erwähnungen prüft die App selbst (gleiche Regel wie im Chat); dafür braucht es den eigenen Benutzernamen
  if (ment.size && !S.profile && S.profileP) await S.profileP;
  if (seq !== _loadSeq) return;
  S.mentions.clear();
  data.rooms.forEach(x => { if (ment.has(x.room?.id) && x.ment.some(b => mentionsMe(b, S.profile?.username))) S.mentions.add(x.room.id); });
  S.rooms = rooms; S.reads = reads;
  setPriv(data.privacy);
  RD.forEach((ts, id) => { const r = rooms.get(id); if (r) { r.last_read = ts; if (!reads.has(id)) reads.set(id, new Map()); reads.get(id).set(S.me.id, ts); } });
  S.unread.clear(); unread.forEach((n, id) => S.unread.set(id, n));
  RD.forEach((ts, id) => S.unread.set(id, 0));
  if (S.active && !document.hidden) S.unread.set(S.active, 0);
  updateTitle();
  saveListCache();
}
/* Chatliste vom letzten Mal (nur auf diesem Gerät, nur für dieses Konto; beim Abmelden gelöscht) */
const LC_KEY = 'chatlist-v1';
function readListCache(uid) {
  try {
    const c = JSON.parse(lsGet(LC_KEY, 'null'));
    if (!c || c.uid !== uid || !c.profile || !Array.isArray(c.rooms) || Date.now() - c.at > 14 * 864e5) return false;
    S.profile = c.profile;
    (c.users || []).forEach(u => S.users.set(u.id, u));
    c.rooms.forEach(r => {
      S.rooms.set(r.id, { ...r, roles: new Map(r.roles || []) });
      S.reads.set(r.id, new Map(r.reads || []));
      delete S.rooms.get(r.id).reads;
      if (r.pv) S.preview.set(r.id, r.pv);
      delete S.rooms.get(r.id).pv;
      S.unread.set(r.id, r.unread || 0);
    });
    (c.mentions || []).forEach(id => S.mentions.add(id));
    S.priv = parsePriv(c.priv);
    updateTitle();
    return true;
  } catch { return false; }
}
function saveListCache() {
  if (!S.me || !S.profile) return;
  try {
    const ids = new Set([S.me.id]); S.rooms.forEach(r => r.members.forEach(u => ids.add(u)));
    lsSet(LC_KEY, JSON.stringify({
      uid: S.me.id, at: Date.now(), profile: S.profile, mentions: [...S.mentions],
      priv: S.priv && { policy: S.priv.policy, blocked: [...S.priv.blocked], hidden: [...S.priv.hidden], requests: S.priv.requests },
      users: [...ids].map(id => S.users.get(id)).filter(Boolean),
      rooms: [...S.rooms.values()].map(r => ({ ...r, roles: [...r.roles], reads: [...(S.reads.get(r.id) || [])], pv: S.preview.get(r.id) || null, unread: S.unread.get(r.id) || 0 })),
    }));
  } catch {}
}
// Abmelden/Konto löschen: gemerkte Chatliste, Links und zwischengespeicherte Fotos dieses Geräts entfernen
function dropListCache() {
  try { localStorage.removeItem(LC_KEY); localStorage.removeItem(UC_KEY); localStorage.removeItem(CR_KEY); localStorage.removeItem(DC_KEY); localStorage.removeItem('status-v1'); } catch {}
  clearStreakCache();
  try { window.caches?.keys().then(ks => ks.filter(k => k.startsWith('img-')).forEach(k => caches.delete(k))); } catch {}
}
addEventListener('pagehide', saveListCache);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveListCache(); });
const idle = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 200));
// Ungelesen-Zähler: eine Abfrage (migration-8.sql), sonst wie früher eine pro Chat
async function loadUnread(ids) {
  if (S.mig12 !== false) {
    const { data, error } = await S.sb.rpc('my_unread_counts');
    if (!error && Array.isArray(data)) {
      S.unread.clear(); ids.forEach(id => S.unread.set(id, 0));
      data.forEach(x => { if (S.rooms.has(x.room_id)) S.unread.set(x.room_id, Number(x.n) || 0); });
      if (S.active && !document.hidden) S.unread.set(S.active, 0);
      return;
    }
    if (error?.code === 'PGRST202' || error?.code === '42883') S.mig12 = false;   // migration-12.sql noch nicht ausgeführt
  }
  await Promise.all(ids.map(async id => {
    const r = S.rooms.get(id); if (!r) return;
    const { count } = await S.sb.from('messages').select('id', { count: 'exact', head: true }).eq('room_id', id).gt('created_at', r.last_read).neq('user_id', S.me.id);
    S.unread.set(id, count || 0);
  }));
  if (S.active && !document.hidden) S.unread.set(S.active, 0);
}

function renderMe() {
  const m = $('#me'); m.replaceChildren(); m.classList.add('click');
  m.append(avatar(S.profile, 'sm'));
  const t = mk('div', 'grow'), nb = mk('b', null, S.profile.username), fb = featBadge(S.me.id); if (fb) nb.append(fb);
  t.append(nb, mk('small', null, S.profile.status || 'Status setzen'));
  m.append(t); m.classList.remove('bnr'); bannerRow(m, S.me.id);
  m.onclick = () => $('#btn-set').click();
}

/* ---------- Gesperrtes Konto ---------- */
// Die Datenbank verhindert Schreiben ohnehin (Trigger in migration-7.sql). Hier nur die freundliche Anzeige.
function setBanned(on) {
  S.banned = !!on;
  document.body.classList.toggle('banned', S.banned);
  $('#banbar').classList.toggle('hidden', !S.banned);
  inp.disabled = S.banned;
}
// Vom Admin auf allen Geräten abgemeldet (migration-22.sql): profiles.logout_at liegt nach der Ausstellung des Zugangs-Tokens.
// Nach einer neuen Anmeldung ist das Token jünger, dann passiert nichts.
let _forcedOut = false;
async function checkForcedLogout(at) {
  if (!at || _forcedOut) return;
  try {
    const { data: { session } } = await S.sb.auth.getSession();
    const tok = session?.access_token; if (!tok) return;
    const iat = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).iat * 1000;
    if (!iat || iat >= new Date(at).getTime()) return;
  } catch { return; }
  _forcedOut = true;
  toast('Du wurdest vom Admin abgemeldet. Bitte melde dich neu an.');
  dropListCache();
  setTimeout(async () => { try { await S.sb.auth.signOut({ scope: 'local' }); } catch {} location.reload(); }, 1500);
}
const isBanError = e => /konto ist gesperrt/i.test(String(e?.message || e || ''));

/* ---------- Admin-Bereich (nur für Site-Admins, admin.js wird erst dann geladen) ---------- */
// Die Antwort steuert nur, ob der Eintrag in den Einstellungen erscheint. Sicherheit prüft die Datenbank in jeder admin_*-Funktion.
async function checkSiteAdmin() {
  try { const { data, error } = await S.sb.rpc('is_site_admin'); S.siteAdmin = !error && data === true; }
  catch { S.siteAdmin = false; }
}
async function openAdminArea() {
  if (!S.siteAdmin) return;
  closeModal();
  try {
    const mod = await import('./admin.js');
    mod.openAdmin({
      sb: S.sb, me: S.me, mk, ico, iconBtn, avatar, groupAvatar, toast, openModal, closeModal, lightbox,
      fmtTime, fmtDay, isSysMsg, previewText, mobileMq, onlineCount: () => S.online.size, previewQuestion: previewFrage,
    });
  } catch (e) { toast('Admin-Bereich konnte nicht geladen werden: ' + (e.message || e)); }
}

/* ---------- Tabs: Chats / Soundboard ---------- */
// Das Soundboard (sounds.js) wird erst geladen, wenn es gebraucht wird: Tab öffnen oder Sound-Knopf im Chat.
let soundsP = null;
function soundsModule() {
  soundsP ||= import('./sounds.js').then(mod => {
    mod.init({
      sb: S.sb, me: S.me, $, mk, ico, iconBtn, toast, openModal, closeModal, userOf, users: S.users, lsGet, lsSet,
      openPicker, closePops, isSiteAdmin: () => S.siteAdmin, isBanned: () => S.banned, isBanError, setBanned,
      playClip, stopClip, playing: () => (PL.key && PL.a && !PL.a.paused ? PL.key : null), plPaint,
      mediaUrl, cachedUrl, prefetchSoundUrls, fmtDur, SND, sendSound,
    });
    return mod;
  }).catch(e => { soundsP = null; throw e; });
  return soundsP;
}
// Weitere Tabs: Knopf <button data-tab="x" data-tico="symbol"> in #tabbar, Bereich <section class="tabview" data-view="x"> in #views
// und hier in TABS eine Funktion, die beim Öffnen des Tabs aufgerufen wird (Modul laden, anzeigen).
// Videos-Tab (videos.js, videos.css): ebenfalls erst beim Öffnen geladen
let videosP = null;
function videosModule() {
  videosP ||= import('./videos.js').catch(e => { videosP = null; throw e; });
  return videosP;
}
const videoCtx = () => ({
  sb: S.sb, me: S.me, mk, toast, openModal, closeModal, avatar, userOf, users: S.users,
  isSiteAdmin: () => S.siteAdmin, isBanned: () => S.banned, isBanError, setBanned, isMissingColumn,
  rooms: () => S.rooms, roomTitle, roomAvatar, sendText: sendTextTo, setVidBadge,
});
// Rote Zahl am Videos-Tab (migration-25.sql): neue Videos von Leuten, denen man folgt, und Likes/Kommentare/Follower.
// Eine kleine Abfrage beim Start, beim Zurückkommen in die App und alle 3 Minuten bei offener App; ohne Live-Kanal (Akku).
const VB = { ok: true, t: 0 };
function setVidBadge(n) {
  const b = $('#tab-vid-badge'); if (!b) return;
  b.textContent = n > 99 ? '99+' : String(n); b.classList.toggle('hidden', !n);
}
function refreshVidBadge(force) {
  if (!S.me || !VB.ok || (!force && Date.now() - VB.t < 30000)) return;
  VB.t = Date.now();
  S.sb.rpc('video_badge', {}).then(({ data, error }) => {
    if (error) { if (/video_badge|PGRST202|function/i.test((error.code || '') + (error.message || ''))) VB.ok = false; return; }
    setVidBadge((Number(data?.new_videos) || 0) + (Number(data?.activity) || 0));
  }, () => {});
}
setInterval(() => { if (!document.hidden) refreshVidBadge(); }, 180000);
// Text an einen Chat schicken (geteilte Videos), ohne den Chat zu öffnen
async function sendTextTo(rid, body) {
  const base = { room_id: rid, user_id: S.me.id, body };
  let { data, error } = await S.sb.from('messages').insert({ ...base, client_id: crypto.randomUUID() }).select('*, reactions(emoji,user_id)').single();
  if (error && isMissingColumn(error)) ({ data, error } = await S.sb.from('messages').insert(base).select('*, reactions(emoji,user_id)').single());
  if (error) throw error;
  addIncoming(data, true);
  return data;
}
// Karte im Chat für ein geteiltes Video aus dem Videos-Tab
function videoSlot(id) {
  const slot = mk('div', 'vcard-slot');
  videosModule().then(mod => mod.chatCard(videoCtx(), slot, id)).catch(() => {});
  return slot;
}
// Rangliste-Tab (rank.js, rank.css): erst beim Öffnen geladen
let rankP = null;
function rankModule() {
  rankP ||= import('./rank.js').catch(e => { rankP = null; throw e; });
  return rankP;
}
const rankCtx = () => ({
  sb: S.sb, me: S.me, mk, iconBtn, toast, avatar, users: S.users, userOf, lsGet, lsSet,
  openProfile: id => openProfile(id), allUsers, allIds: () => ALLU.ids, crowns: () => CROWN,
});
// Schrift-Tab (hw.js, hw.css): eigene Handschrift aufnehmen, Text damit setzen, PDF/.goodnotes aufs Gerät
let hwP = null;
function hwModule() {
  hwP ||= import('./hw.js').catch(e => { hwP = null; throw e; });
  return hwP;
}
const hwCtx = () => ({ sb: S.sb, me: S.me, mk, ico, iconBtn, toast, openModal, closeModal, lsGet, lsSet });
const TABS = {
  hw: () => hwModule().then(m => m.show(hwCtx(), $('#hw'))).catch(e => toast('Schrift konnte nicht geladen werden: ' + (e.message || e))),
  rank: () => rankModule().then(m => m.show(rankCtx(), $('#rank'))).catch(e => toast('Rangliste konnte nicht geladen werden: ' + (e.message || e))),
  games: () => gamesModule().then(m => m.show()).catch(e => toast('Spiele konnten nicht geladen werden: ' + (e.message || e))),
  sb: () => soundsModule().then(m => m.show()).catch(e => toast('Soundboard konnte nicht geladen werden: ' + (e.message || e))),
  vid: () => videosModule().then(m => m.show(videoCtx(), $('#vid'))).catch(e => toast('Videos konnten nicht geladen werden: ' + (e.message || e))),
};
// Wird beim Verlassen eines Tabs aufgerufen (z. B. Videos anhalten)
const TABS_HIDE = {
  vid: () => videosP?.then(m => m.hide()).catch(() => {}),
  games: () => gamesP?.then(m => m.hide()).catch(() => {}),
  hw: () => hwP?.then(m => m.hide()).catch(() => {}),
};
/* ---------- Videoanrufe (calls.js, nach dem Start geladen, damit eingehende Anrufe klingeln) ---------- */
let callsP = null;
function callsModule() {
  callsP ||= import('./calls.js').then(mod => {
    callsMod = mod;
    mod.init({
      get sb() { return S.sb; }, get me() { return S.me; }, users: S.users, mk, ico, avatar, roomAvatar, toast, userOf, roomTitle,
      rooms: () => S.rooms, activeRoom: () => (S.tab === 'chats' ? S.active : null), isBanned: () => S.banned, isBanError, setBanned,
      openRoom: id => openRoom(id), reloadRooms: async () => { await loadRooms(); renderRooms(); },
    });
    return mod;
  }).catch(e => { callsP = null; throw e; });
  return callsP;
}
function callSlot(m) {
  const slot = mk('div', 'cl-card');
  slot.append(mk('div', 'cl-load', m.body || '📹 Videoanruf'));
  callsModule().then(mod => mod.fillCard(slot, m)).catch(() => {});
  return slot;
}
$('#btn-call').onclick = () => { if (S.active) callsModule().then(m => m.start(S.active)).catch(e => toast('Anrufe konnten nicht geladen werden: ' + (e.message || e))); };

/* ---------- Spiele (games.js, erst bei Bedarf geladen: Tab, Spiel-Karte im Chat oder Spiel-Knopf) ---------- */
let gamesP = null;
function gamesModule() {
  gamesP ||= import('./games.js').then(mod => {
    mod.init({
      get sb() { return S.sb; }, get me() { return S.me; }, users: S.users, mk, ico, avatar, roomAvatar, toast, openModal, closeModal, userOf, lsGet, lsSet,
      isBanned: () => S.banned, isBanError, setBanned, rooms: () => S.rooms, roomTitle, activeRoom: () => S.active,
      addIncoming, userSearch, openRoom: id => openRoom(id), reloadRooms: async () => { await loadRooms(); renderRooms(); }, jumpToGame,
      keepView,
    });
    return mod;
  }).catch(e => { gamesP = null; throw e; });
  return gamesP;
}
// Zur Spiel-Karte springen (öffnet vorher den Chat, falls nötig)
async function jumpToGame(gid, roomId) {
  if (roomId && S.active !== roomId) await openRoom(roomId);
  else if (S.tab !== 'chats') setTab('chats');
  const m = S.msgs.find(x => x.game_id === gid || x.imp_id === gid);
  if (m) setTimeout(() => jumpTo(m.id), 60);
}
function gameSlot(m) {
  const slot = mk('div', 'gm-card');
  slot.append(mk('div', 'gm-load', m.body || 'Spiel'));
  gamesModule().then(mod => mod.fillCard(slot, m)).catch(() => {});
  return slot;
}
function openGameStart(roomId) { closePops(); gamesModule().then(m => m.openStart(roomId)).catch(e => toast('Spiele konnten nicht geladen werden: ' + (e.message || e))); }

function setTab(t, save = true) {
  if (t !== 'chats' && !TABS[t]) t = 'chats';
  if (t !== S.tab) { closePops(); TABS_HIDE[S.tab]?.(); }
  S.tab = t;
  document.body.dataset.tab = t;
  document.querySelectorAll('#tabbar [data-tab]').forEach(b => { const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll('#views > .tabview').forEach(v => v.classList.toggle('on', v.dataset.view === t));
  if (save) lsSet('tab', t);
  if (TABS[t]) TABS[t]();
  else if (S.active && !document.hidden) { markRead(S.active); renderRooms(); }
}
document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.onclick = () => setTab(b.dataset.tab));
// Sound aus dem Soundboard in den offenen Chat senden (Name setzt die Datenbank)
async function sendSound(snd) {
  if (!S.active) return false;
  const { data, error } = await S.sb.from('messages').insert({ room_id: S.active, user_id: S.me.id, body: snd.name, media_type: 'sound', sound_id: snd.id, reply_to: S.replyTo?.id || null })
    .select('*, reactions(emoji,user_id)').single();
  if (error) { if (isBanError(error)) { setBanned(true); toast('Dein Konto ist gesperrt'); } else toast('Senden fehlgeschlagen: ' + error.message); return false; }
  SND.set(snd.id, { id: snd.id, name: snd.name, emoji: snd.emoji, path: snd.path, duration_ms: snd.duration_ms });
  S.replyTo = null; $('#replybar').classList.add('hidden');
  addIncoming(data, true);
  return true;
}
$('#btn-snd').onclick = () => { closePops(); soundsModule().then(m => m.openChatPicker()).catch(e => toast('Soundboard konnte nicht geladen werden: ' + (e.message || e))); };

/* ---------- Raumliste ---------- */
// Die Chatliste wird höchstens einmal pro Bild gezeichnet (viele Live-Nachrichten, Online-Status …)
let roomsRaf = 0, roomsT = 0;
function renderRooms() {
  if (roomsRaf) return;
  roomsRaf = requestAnimationFrame(renderRoomsNow); roomsT = setTimeout(renderRoomsNow, 150);
}
function renderRoomsNow() {
  cancelAnimationFrame(roomsRaf); clearTimeout(roomsT); roomsRaf = 0;
  const box = $('#roomlist'); box.replaceChildren();
  const f = S.filter.toLowerCase();
  const list = [...S.rooms.values()].filter(r => !f || roomTitle(r).toLowerCase().includes(f))
    .sort((a, b) => new Date(b.lastTs) - new Date(a.lastTs));
  if (!f) { reqEntry(box); statusMod?.strip(box); onlineStrip(box); }
  const add = (title, arr) => { if (!arr.length) return; box.append(mk('div', 'sect', title)); arr.forEach(r => box.append(roomItem(r))); };
  add('Gruppen', list.filter(r => r.kind === 'group')); add('Privat', list.filter(r => r.kind === 'dm'));
  if (!list.length) box.append(mk('p', 'sect', f ? 'Nichts gefunden.' : 'Noch keine Chats. Starte mit ＋'));
}
// „Jetzt online“: alle anderen, die gerade die App offen haben (Tippen öffnet das Profil)
function onlineStrip(box) {
  const us = [...S.online].filter(isOnline).map(id => S.users.get(id)).filter(Boolean)
    .sort((a, b) => a.username.localeCompare(b.username, 'de', { sensitivity: 'base' }));
  if (!us.length) return;
  const w = mk('div', 'onl'); w.append(mk('div', 'sect', `Jetzt online · ${us.length}`));
  const row = mk('div', 'onl-row'); row.setAttribute('role', 'list');
  us.forEach(u => {
    const b = mk('button', 'onl-u'); b.type = 'button'; b.setAttribute('role', 'listitem'); b.title = u.username + ' ist online';
    b.append(onlineDot(avatar(u), u.id), mk('span', null, u.username)); b.onclick = () => openProfile(u.id); row.append(b);
  });
  w.append(row); box.append(w);
}
/* ---------- Chat-Anfragen, Blockieren, Stummschalten (migration-24.sql) ---------- */
function parsePriv(p) {
  if (!p || typeof p !== 'object') return null;
  return { policy: p.policy || 'all', blocked: new Set(p.blocked || []), hidden: new Set(p.hidden || []), requests: Array.isArray(p.requests) ? p.requests : [] };
}
function setPriv(p) {
  S.priv = parsePriv(p);
  if (S.priv?.hidden.size) S.online = new Set([...S.online].filter(id => !S.priv.hidden.has(id)));
  if (REQ.draw && $('#box').contains(REQ.el)) REQ.draw();
}
// Eintrag „Chat-Anfragen“ oben in der Chatliste (kein Zähler im Tab, kein Ton, kein Push)
function reqEntry(box) {
  const list = S.priv?.requests || []; if (!list.length) return;
  const it = mk('div', 'ri req-entry'); it.setAttribute('role', 'button'); it.tabIndex = 0;
  const av = mk('div', 'avatar req-ic'); av.append(ico('inbox'));
  const names = list.map(q => S.users.get(q.from)?.username || '…');
  const mid = mk('div', 'grow'), top = mk('div', 'rtop'), bot = mk('div', 'rbot');
  top.append(mk('div', 't', 'Chat-Anfragen'));
  bot.append(mk('div', 'p', names.length === 1 ? `${names[0]} möchte dir schreiben` : `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` und ${names.length - 2} weitere` : ''} möchten dir schreiben`),
    mk('div', 'badge muted', list.length > 99 ? '99+' : list.length));
  mid.append(top, bot); it.append(av, mid);
  it.onclick = openRequests; it.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openRequests(); } };
  box.append(it);
}
const REQ = { draw: null, el: null, t: 0 };
function openRequests() {
  closePops();
  openModal(box => {
    const wrap = mk('div', 'rqs'); box.append(wrap);
    const draw = () => {
      wrap.replaceChildren();
      wrap.append(mk('h3', null, 'Chat-Anfragen'));
      wrap.append(mk('p', 'hint', 'Personen, mit denen du noch keinen Chat hast. Erst wenn du annimmst, erscheint der Chat in deiner Liste und sie sehen, dass du ihre Nachrichten gelesen hast.'));
      const list = S.priv?.requests || [];
      if (!list.length) wrap.append(mk('p', 'rq-none', 'Keine offenen Anfragen.'));
      list.forEach(q => wrap.append(reqCard(q)));
    };
    REQ.el = wrap; REQ.draw = draw; draw();
  });
}
function reqCard(q) {
  const u = S.users.get(q.from), name = u?.username || '…';
  const c = mk('div', 'rq'), head = mk('div', 'rq-head'), av = avatar(u, 'sm');
  if (u) makeClk(av, () => openProfile(u.id));
  const g = mk('div', 'grow'); g.append(mk('b', null, name), mk('small', null, 'möchte dir schreiben · ' + fmtList(q.updated_at || q.created_at)));
  head.append(av, g); c.append(head);
  const ms = mk('div', 'rq-msgs');
  (q.messages || []).forEach(m => ms.append(mk('div', 'rq-b', m.body)));
  if (!(q.messages || []).length) ms.append(mk('div', 'rq-empty', 'Noch keine Nachricht'));
  c.append(ms);
  const row = mk('div', 'rq-btns');
  const ok = mk('button', 'gold', 'Annehmen'), no = mk('button', 'ghost', 'Ablehnen'), bl = mk('button', 'ghost danger', 'Blockieren');
  [ok, no, bl].forEach(b => { b.type = 'button'; });
  const busy = on => [ok, no, bl].forEach(b => { b.disabled = on; });
  const drop = () => { S.priv.requests = S.priv.requests.filter(x => x.id !== q.id); renderRooms(); if (REQ.draw) REQ.draw(); };
  ok.onclick = async () => {
    busy(true);
    const { data, error } = await S.sb.rpc('accept_chat_request', { p_id: q.id });
    if (error) { busy(false); return toast(error.message); }
    drop(); closeModal(); await loadRooms(); renderRooms(); openRoom(data); toast(`Du und ${name} könnt jetzt chatten`);
  };
  no.onclick = () => confirmSheet(`Anfrage von ${name} ablehnen?`, `Der Chat und die Nachrichten werden gelöscht. ${name} kann dir 30 Tage lang keine neue Anfrage schicken.`, 'Ablehnen', async () => {
    const { error } = await S.sb.rpc('decline_chat_request', { p_id: q.id, p_block: false });
    if (error) return toast(error.message);
    drop(); toast('Anfrage abgelehnt'); openRequests();
  }, openRequests);
  bl.onclick = () => confirmBlock(u || { id: q.from, username: name }, openRequests, async () => {
    const { error } = await S.sb.rpc('decline_chat_request', { p_id: q.id, p_block: true });
    if (error) return error.message;
    S.priv.blocked.add(q.from); drop(); return null;
  });
  row.append(ok, no, bl); c.append(row);
  return c;
}
// Kleine Rückfrage als Sheet (statt confirm(), das in der Home-Bildschirm-App blockieren kann)
function confirmSheet(title, text, label, fn, back) {
  openModal(box => {
    box.append(mk('h3', null, title), mk('p', null, text));
    const row = mk('div', 'row cf-btns'), yes = mk('button', 'gold danger-fill', label), no = mk('button', 'ghost', 'Abbrechen');
    yes.type = 'button'; no.type = 'button';
    yes.onclick = async () => { yes.disabled = true; await fn(); yes.disabled = false; };
    no.onclick = () => (back ? back() : closeModal());
    row.append(yes, no); box.append(row);
  });
}
function confirmBlock(u, back, run) {
  confirmSheet(`${u.username} blockieren?`,
    `${u.username} kann dir dann keine Nachrichten und keine Anfragen mehr schicken, dich nicht zu Gruppen hinzufügen und sieht nicht, wann du online bist. In gemeinsamen Gruppen bleibt alles wie bisher. Du kannst das jederzeit in den Einstellungen aufheben.`,
    'Blockieren', async () => {
      const err = run ? await run() : await blockUser(u.id);
      if (err) return toast(err);
      toast(`${u.username} ist blockiert`);
      await loadRooms(); renderRooms(); if (S.active) { renderHeader(); updateSub(); }
      back ? back() : closeModal();
    }, back);
}
async function blockUser(id) {
  const { error } = await S.sb.rpc('block_user', { p_user: id });
  if (error) return error.message;
  S.priv?.blocked.add(id); if (S.priv) S.priv.requests = S.priv.requests.filter(q => q.from !== id);
  return null;
}
async function unblockUser(id) {
  const { error } = await S.sb.rpc('unblock_user', { p_user: id });
  if (error) { toast(error.message); return false; }
  S.priv?.blocked.delete(id); toast(`${S.users.get(id)?.username || 'Person'} ist nicht mehr blockiert`);
  if (S.active) { renderHeader(); updateSub(); }
  return true;
}
async function setMuted(r, on) {
  const { error } = await S.sb.rpc('set_room_muted', { p_room: r.id, p_muted: on });
  if (error) { toast(error.message); return false; }
  r.muted = on; updateTitle(); renderRooms(); if (S.active === r.id) renderHeader();
  toast(on ? 'Stumm geschaltet: kein Ton und keine Mitteilungen' + (r.kind === 'group' ? ' (außer @-Erwähnungen)' : '') : 'Mitteilungen wieder an');
  return true;
}
// Zeile „Stumm schalten“ für die Chat-Info
function muteRow(r, again) {
  const li = mk('div', 'li mg-entry'); li.setAttribute('role', 'button'); li.tabIndex = 0;
  const g = mk('div', 'grow'); g.append(mk('b', null, r.muted ? 'Stummschaltung aufheben' : 'Stumm schalten'), mk('span', 'stat', r.muted ? 'Kein Ton und keine Mitteilungen für diesen Chat' : 'Keine Mitteilungen und kein Ton, der Chat bleibt in der Liste'));
  li.append(ico(r.muted ? 'bell' : 'belloff'), g);
  const go = async () => { if (await setMuted(r, !r.muted)) again(); };
  li.onclick = go; li.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } };
  return li;
}
// Hinweis über dem Eingabefeld: eigene offene Anfrage, blockiert, oder wurde blockiert
function updateReqBar() {
  const r = S.rooms.get(S.active), bar = $('#reqbar'), o = r && otherOf(r);
  let mode = '';
  if (r?.kind === 'dm' && o && S.priv) mode = S.priv.blocked.has(o.id) ? 'blocked' : S.priv.hidden.has(o.id) ? 'blockedme' : r.req ? 'pending' : '';
  document.body.classList.toggle('dm-locked', mode === 'blocked' || mode === 'blockedme');
  document.body.classList.toggle('dm-pending', mode === 'pending');
  bar.replaceChildren(); bar.classList.toggle('hidden', !mode); bar.dataset.mode = mode;
  if (!mode) return;
  const txt = mk('span', 'grow');
  if (mode === 'pending') {
    txt.append(mk('b', null, 'Anfrage gesendet. '), document.createTextNode(`${o.username} sieht deine Nachrichten erst, wenn die Anfrage angenommen wird. Bis dahin gehen nur Textnachrichten, höchstens 5.`));
    const b = mk('button', 'ghost sm', 'Zurückziehen'); b.type = 'button';
    b.onclick = () => confirmSheet('Anfrage zurückziehen?', `Der Chat mit ${o.username} und deine Nachrichten darin werden gelöscht.`, 'Zurückziehen', async () => {
      const { error } = await S.sb.rpc('withdraw_chat_request', { p_room: r.id });
      if (error) return toast(error.message);
      S.rooms.delete(r.id); closeChatView(); closeModal(); renderRooms(); toast('Anfrage zurückgezogen');
    });
    bar.append(txt, b);
  } else if (mode === 'blocked') {
    txt.append(document.createTextNode(`Du hast ${o.username} blockiert. Ihr könnt euch hier nicht schreiben.`));
    const b = mk('button', 'ghost sm', 'Entsperren'); b.type = 'button';
    b.onclick = async () => { b.disabled = true; await unblockUser(o.id); b.disabled = false; };
    bar.append(txt, b);
  } else {
    txt.append(document.createTextNode('Du kannst in diesem Chat keine Nachrichten mehr senden.'));
    bar.append(txt);
  }
}
function closeChatView() {
  S.active = null; $('#chat').classList.add('hidden'); $('#empty').classList.remove('hidden'); document.body.classList.remove('in-chat');
  updateReqBar();
}
// Live: neue Anfrage, neue Nachricht in einer Anfrage, angenommen oder abgelehnt → Liste neu laden (gebündelt)
function onReqChange(p) {
  if (!S.priv || !S.me) return;
  const row = p.new?.id ? p.new : p.old || {};
  const mineOut = [...S.rooms.values()].find(r => r.req?.id === row.id);
  const relevant = row.to_user === S.me.id || row.from_user === S.me.id || mineOut || S.priv.requests.some(q => q.id === row.id);
  if (!relevant) return;   // Löschungen kommen ohne Zugriffsprüfung bei allen an (nur mit id)
  const declined = mineOut && p.eventType === 'UPDATE' && row.status === 'declined';
  clearTimeout(REQ.t);
  REQ.t = setTimeout(async () => {
    const had = S.active;
    await loadRooms(); renderRooms();
    if (had && !S.rooms.has(had)) closeChatView();
    else if (S.active) { renderHeader(); updateSub(); }
    if (declined) toast(`${S.users.get(mineOut.req.to)?.username || 'Die Person'} hat deine Anfrage nicht angenommen`);
  }, 250);
}
const POLICY_TEXT = {
  all: 'Alle können dir schreiben. Wer noch kein Kontakt ist, schickt zuerst eine Anfrage, die du annimmst oder ablehnst.',
  contacts: 'Nur Personen, mit denen du schon einen Chat hast oder in einer privaten Gruppe bist. Andere können dich nicht anschreiben.',
  none: 'Niemand kann einen neuen Chat mit dir beginnen. Bestehende Chats und Gruppen bleiben, wie sie sind.',
};
function openBlockedList() {
  openModal(box => {
    box.append(mk('h3', null, 'Blockierte Personen'));
    const ids = [...(S.priv?.blocked || [])];
    if (!ids.length) box.append(mk('p', null, 'Du hast niemanden blockiert. Blockieren kannst du im Profil einer Person oder in der Info eines Privatchats.'));
    ids.forEach(id => {
      const u = S.users.get(id), li = mk('div', 'li'); li.style.cursor = 'default';
      li.append(avatar(u, 'sm')); const g = mk('div', 'grow'); g.append(mk('b', null, u?.username || '…')); li.append(g);
      const b = mk('button', 'ghost sm', 'Entsperren'); b.type = 'button';
      b.onclick = async () => { b.disabled = true; if (await unblockUser(id)) li.remove(); else b.disabled = false; };
      li.append(b); box.append(li);
    });
    const back = mk('button', 'ghost', 'Zurück zu den Einstellungen'); back.type = 'button'; back.style.marginTop = '14px';
    back.onclick = () => $('#btn-set').click(); box.append(back);
  });
}
// Zeit in der Chatliste: heute = Uhrzeit, gestern, diese Woche = Wochentag, sonst Datum
function fmtList(t) {
  const d = new Date(t), days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days <= 0) return fmtTime(t);
  if (days === 1) return 'Gestern';
  if (days < 7) return d.toLocaleDateString('de-DE', { weekday: 'short' });
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function roomItem(r) {
  const unread = S.unread.get(r.id) || 0;
  const it = mk('div', 'ri' + (S.active === r.id ? ' on' : '') + (unread ? ' unread' : ''));
  const o = otherOf(r);
  const av = roomAvatar(r);
  if (r.kind === 'dm' && o) makeClk(av, () => openProfile(o.id));
  if (r.kind === 'dm' && o) onlineDot(av, o.id);
  const mid = mk('div', 'grow');
  const pv = S.preview.get(r.id);
  const top = mk('div', 'rtop'), tt = mk('div', 't', roomTitle(r)); top.append(tt);
  const fb = r.kind === 'dm' && o && featBadge(o.id); if (fb) { tt.classList.add('has-fb'); top.insertBefore(fb, tt.nextSibling); }
  const fl = r.kind === 'dm' && !r.req && streakBadge(r.id); if (fl) top.append(fl);
  if (r.muted) { const mi = ico('belloff'); mi.setAttribute('class', 'ico i-belloff r-mute'); top.append(mi); }
  if (pv) top.append(mk('span', 'rtime', fmtList(pv.created_at)));
  let ptxt = r.kind === 'group' ? (r.is_public ? 'Öffentliche Gruppe' : 'Private Gruppe') : (o?.status || 'Direktnachricht');
  if (pv) ptxt = (pv.user_id === S.me.id ? 'Du: ' : '') + previewText(pv);
  if (r.req) ptxt = 'Anfrage gesendet' + (pv ? ' · ' + ptxt : '');
  const bot = mk('div', 'rbot'); bot.append(mk('div', 'p', ptxt));
  if (unread && S.mentions.has(r.id)) bot.append(mk('div', 'badge at', '@'));   // du wurdest erwähnt
  if (unread) bot.append(mk('div', 'badge' + (r.muted ? ' muted' : ''), unread > 99 ? '99+' : unread));
  mid.append(top, bot);
  it.append(av, mid);
  if (r.kind === 'dm' && o) bannerRow(it, o.id);
  it.onclick = () => openRoom(r.id);
  return it;
}
$('#q').addEventListener('input', e => { S.filter = e.target.value.trim(); renderRooms(); });

/* ---------- Raum öffnen ---------- */
async function openRoom(id) {
  const r = S.rooms.get(id); if (!r) return;
  if (S.tab !== 'chats') setTab('chats');
  closePops();
  if (S.active !== id) clearDraft();
  S.active = id; S.replyTo = null; S.editing = null; S.pins = []; S.mentions.delete(id);
  $('#replybar').classList.add('hidden'); $('#pinbar').classList.add('hidden');
  $('#empty').classList.add('hidden'); $('#chat').classList.remove('hidden');
  document.body.classList.add('in-chat');
  if (mobileMq.matches) { if (history.state?.chat) history.replaceState({ chat: id }, ''); else history.pushState({ chat: id }, ''); }
  renderHeader(); renderTyping();
  $('#callbar').classList.add('hidden');
  if (callsP) callsP.then(m => m.refreshBar(id)).catch(() => {});
  SC.hasMore = true; SC.loadingOld = false; SC.newCount = 0; SC.atBottom = true; updDown();
  $('#msgs').replaceChildren(mk('div', 'day', 'Lade…'));
  const { data } = await S.sb.from('messages').select(MSEL).eq('room_id', id).order('created_at', { ascending: false }).limit(PAGE);
  if (S.active !== id) return;
  const rows = (data || []).reverse();
  await usersOf(rows.flatMap(m => [m.user_id, ...(m.reactions || []).map(x => x.user_id)]));
  const sids = rows.filter(m => m.sound_id).map(m => m.sound_id);
  if (sids.length) await loadSoundInfos(sids).catch(() => {});
  if (r.kind === 'group') await loadRoomPolls(id).catch(() => {});
  if (S.active !== id) return;   // inzwischen anderer Chat geöffnet
  SC.hasMore = rows.length >= PAGE;
  // Noch nicht bestätigte eigene Nachrichten dieses Chats bleiben stehen (unten)
  S.msgs = [...rows, ...SQ.items.filter(t => t.room_id === id && !rows.some(m => m.id === t.id))];
  renderMsgs(true);
  loadPins(id);
  markRead(id);
  renderRooms();
  if (innerWidth >= 760) $('#inp').focus();
  fillUp();
}
// Kopf des offenen Chats: Bild, Name, Untertitel. Tipp auf Bild oder Name: Privatchat → Profil, Gruppe → Info.
function renderHeader() {
  const r = S.rooms.get(S.active); if (!r) return;
  const o = otherOf(r), open = r.kind === 'dm' && o ? () => openProfile(o.id) : openInfo;
  const av = roomAvatar(r); av.id = 'ch-av'; makeClk(av, open);
  $('#ch-av').replaceWith(av);
  const t = $('#ch-title'); t.textContent = roomTitle(r); t.classList.add('clk'); t.onclick = open;
  const fb = r.kind === 'dm' && o && featBadge(o.id); if (fb) t.append(fb);
  if (r.muted) { const mi = ico('belloff'); mi.setAttribute('class', 'ico i-belloff t-mute'); mi.setAttribute('aria-label', 'stumm'); t.append(mi); }
  const fl = r.kind === 'dm' && !r.req && streakBadge(r.id, 't-streak');
  if (fl) { fl.setAttribute('role', 'button'); fl.tabIndex = 0; fl.onclick = ev => { ev.stopPropagation(); toast('🔥 ' + streakText(r.id)); }; t.append(fl); }
  updateReqBar();
  const at = r.kind === 'group' ? 'Fotos, Umfrage oder Spiel' : 'Fotos oder Spiel'; $('#btn-attach').title = at; $('#btn-attach').setAttribute('aria-label', at);
  updateSub();
}
function updateSub() {
  const r = S.rooms.get(S.active); if (!r) return;
  if (r.kind === 'dm') {
    const o = otherOf(r), st = seenText(o?.id, true), sub = $('#ch-sub');
    sub.textContent = (st === 'online' ? '● online' : st) + (o?.status ? (st ? ' · ' : '') + o.status : '');
    sub.title = seenText(o?.id) + (o?.status ? ' · ' + o.status : '');
    sub.classList.toggle('on', st === 'online');
  } else {
    const n = r.members.filter(isOnline).length;
    $('#ch-sub').textContent = `${r.members.length} Mitglieder` + (n ? ` · ${n} online` : '') + ` · ${r.is_public ? 'öffentlich' : 'privat'}`;
    $('#ch-sub').classList.remove('on'); $('#ch-sub').title = '';
  }
}
// Gelesen-Stand: lokal sofort, in die Datenbank gebündelt (nicht bei jeder einzelnen neuen Nachricht ein Schreibzugriff).
// Nie früher als die neueste bekannte Nachricht, damit eine abweichende Geräteuhr nichts wieder „ungelesen“ macht.
const RD = new Map(); let rdTimer = 0;
function markRead(id) {
  const r = S.rooms.get(id); if (!r) return;
  S.unread.set(id, 0); updateTitle();
  const pv = S.preview.get(id), ts = new Date(Math.max(Date.now(), pv ? +new Date(pv.created_at) + 1 : 0)).toISOString();
  r.last_read = ts;
  if (!S.reads.has(id)) S.reads.set(id, new Map());
  S.reads.get(id).set(S.me.id, ts);
  RD.set(id, ts); clearTimeout(rdTimer); rdTimer = setTimeout(flushReads, 800);
}
function flushReads() {
  clearTimeout(rdTimer);
  RD.forEach((ts, id) => S.sb.from('room_members').update({ last_read: ts }).eq('room_id', id).eq('user_id', S.me.id).then(() => {}));
  RD.clear();
}
// Auf dem Handy sind Chatliste und Chat getrennte Ansichten. Der Verlauf (pushState) macht den Zurück-Wisch von iOS und die Zurück-Taste von Android möglich.
const mobileMq = matchMedia('(max-width:759.98px)');
function leaveChat() { document.body.classList.remove('in-chat'); S.active = null; closePops(); renderRooms(); }
addEventListener('popstate', () => { if (document.body.classList.contains('in-chat') && !history.state?.chat) leaveChat(); });
$('#btn-back').onclick = () => { if (history.state?.chat) history.back(); else leaveChat(); };

// Tastatur: sichtbare Höhe als CSS-Variable, damit Chat und Eingabeleiste über der Tastatur bleiben (iOS verkleinert sonst nur den sichtbaren Bereich).
// Ist die Bildschirmtastatur offen, bekommt <html> die Klasse kb-open: die Tab-Leiste verschwindet (sonst bleibt z. B. auf dem iPad quer
// über der Tastatur kaum Platz und das Textfeld ist verdeckt) und das Feld mit dem Cursor wird in seinem Bereich sichtbar gescrollt.
const isTyping = el => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(el.type)));
function revealField(el) {
  if (!el?.isConnected || el !== document.activeElement) return;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (!/(auto|scroll)/.test(cs.overflowY) || p.scrollHeight <= p.clientHeight + 1) continue;
    const pr = p.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = 12;
    const room = pr.height - 2 * pad;
    // Oberkante zeigen; ist das Feld höher als der Platz, wenigstens die ersten Zeilen (dort steht beim Antippen meist der Cursor)
    if (r.top < pr.top + pad || r.height > room) p.scrollTop += r.top - pr.top - pad;
    else if (r.bottom > pr.bottom - pad) p.scrollTop += r.bottom - pr.bottom + pad;
    return;
  }
}
if (window.visualViewport) {
  const vv = window.visualViewport, root = document.documentElement;
  const full = {};   // größte gesehene Höhe je Breite (= Ausrichtung), falls der Browser auch innerHeight mit der Tastatur verkleinert
  let kb = false, revT = 0;
  const upd = () => {
    if (vv.scale > 1.01) return;
    const w = Math.round(vv.width), h = vv.height;
    if (!isTyping(document.activeElement)) full[w] = Math.max(full[w] || 0, h, innerHeight);
    const base = Math.max(innerHeight, full[w] || 0);
    const open = isTyping(document.activeElement) && base - h > 120;
    if (open !== kb) { kb = open; root.classList.toggle('kb-open', open); }
    root.style.setProperty('--app-h', h + 'px'); root.style.setProperty('--app-top', vv.offsetTop + 'px');
    if (open) { clearTimeout(revT); revT = setTimeout(() => revealField(document.activeElement), 80); }
  };
  vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd); upd();
  document.addEventListener('focusin', e => { if (isTyping(e.target)) { upd(); setTimeout(upd, 350); } });
  document.addEventListener('focusout', () => setTimeout(upd, 60));   // Fokus springt evtl. nur ins nächste Feld
}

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
  b.classList.remove('hidden'); b.replaceChildren(ico('pin'), mk('span', null, previewText(S.pins[0].messages)));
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
// Springt zu einer Nachricht. Ist sie älter als die geladenen, werden ältere Seiten nachgeladen.
async function jumpTo(id) {
  let el = msgNode(id);
  for (let n = 0; !el && SC.hasMore && n < 25; n++) {
    if (n === 0) toast('Suche ältere Nachrichten…');
    const rid = S.active; await loadOlder(); if (S.active !== rid) return;
    el = msgNode(id);
  }
  if (!el) return toast('Diese Nachricht gibt es nicht mehr.');
  stickUntil = 0; SC.atBottom = false;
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
// Grundsatz: Die Liste wird möglichst nicht komplett neu gebaut. Einzelne Nachrichten werden ersetzt (patchMsg),
// neue angehängt (appendMsg). Wo doch alles neu gezeichnet wird (renderMsgs), bleibt die Ansicht stehen:
// Wer unten ist, bleibt unten; sonst bleibt die oberste sichtbare Nachricht an derselben Stelle (Anker).
const MSEL = '*, reactions(emoji,user_id)', PAGE = 80;
const SC = { atBottom: true, anchor: null, hasMore: true, loadingOld: null, newCount: 0 };
const sameId = (a, b) => String(a) === String(b);
const findMsg = id => S.msgs.find(x => sameId(x.id, id));
const msgNode = id => $('#msgs').querySelector(`.m[data-id="${CSS.escape(String(id))}"]`);
const tsOf = m => +new Date(m.created_at);
function dayBreak(box, m, prev) {
  if (!prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()) box.append(mk('div', 'day', fmtDay(m.created_at)));
}
function isFirst(m, prev) {
  return !prev || prev.user_id !== m.user_id || (new Date(m.created_at) - new Date(prev.created_at)) > 5 * 60000
    || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
}
const isLast = (m, next) => !next || isFirst(next, m);   // letzte Nachricht einer Gruppe: bekommt den Avatar
let stickUntil = 0;   // nach dem Öffnen eines Chats bleibt die Liste unten, auch wenn Fotos nachladen und das Layout verschieben

function distBottom() { const b = $('#msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight; }
function stuck() { return SC.atBottom || Date.now() < stickUntil; }
function anchorOf() {
  const b = $('#msgs'), top = b.getBoundingClientRect().top;
  for (const el of b.querySelectorAll('.m[data-id]')) { const r = el.getBoundingClientRect(); if (r.bottom > top + 1) return { id: el.dataset.id, off: r.top - top }; }
  return null;
}
// Eigene Scroll-Änderungen merken: weicht die Position davon ab, hat die Person selbst gescrollt
function setTop(v) { const b = $('#msgs'); b.scrollTop = v; SC.progTop = b.scrollTop; }
const pinBottom = () => setTop($('#msgs').scrollHeight);
function restoreAnchor(a) {
  const el = a && msgNode(a.id); if (!el) return;
  const b = $('#msgs'), d = (el.getBoundingClientRect().top - b.getBoundingClientRect().top) - a.off;
  if (Math.abs(d) >= 1) setTop(b.scrollTop + d);
}
function toBottom(smooth) {
  const b = $('#msgs');
  if (smooth) { b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' }); SC.progTop = b.scrollHeight - b.clientHeight; } else pinBottom();
  SC.atBottom = true; SC.anchor = null; SC.newCount = 0; updDown();
}
// Jede Änderung an der Liste läuft hier durch, damit nichts springt
function keepView(fn) {
  const bottom = stuck(), a = bottom ? null : anchorOf();
  fn();
  if (bottom) pinBottom(); else restoreAnchor(a);
}
// Etwas ist nachträglich gewachsen (Bild geladen, Link-Vorschau, Tastatur): Ansicht korrigieren
function settle() {
  // Hat die Person gerade weggescrollt und das Scroll-Ereignis ist noch nicht verarbeitet (ein Bild lädt genau dann fertig),
  // nicht zurück nach unten ziehen
  const b = $('#msgs');
  if (SC.atBottom && Date.now() >= stickUntil && distBottom() > 60 && Math.abs(b.scrollTop - (SC.progTop ?? b.scrollTop)) > 40) { SC.atBottom = false; SC.anchor = anchorOf(); }
  if (stuck()) pinBottom(); else restoreAnchor(SC.anchor);
}

// Knopf „nach unten“ mit Zahl der neuen Nachrichten
function updDown(d = distBottom()) {
  const bt = $('#btn-down'); if (!bt) return;
  const show = !!S.active && (SC.newCount > 0 || d > $('#msgs').clientHeight * 1.2);
  bt.classList.toggle('hidden', !show);
  $('#down-n').textContent = SC.newCount ? (SC.newCount > 99 ? '99+' : String(SC.newCount)) : '';
  bt.setAttribute('aria-label', SC.newCount ? `${SC.newCount} neue Nachrichten, nach unten` : 'Nach unten');
}
{
  const b = $('#msgs'); let raf = 0;
  b.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const d = distBottom();
      if (d > 60 && Math.abs(b.scrollTop - (SC.progTop ?? b.scrollTop)) > 40) stickUntil = 0;   // selbst gescrollt
      SC.atBottom = d < 60;
      SC.anchor = SC.atBottom ? null : anchorOf();
      if (SC.atBottom) SC.newCount = 0;
      updDown(d);
      if (b.scrollTop < 500) loadOlder();
    });
  }, { passive: true });
  // Wer selbst scrollt, wird nicht mehr nach unten gezogen
  ['wheel', 'touchstart'].forEach(t => b.addEventListener(t, () => { stickUntil = 0; }, { passive: true }));
  // Höhe der Liste ändert sich (Tastatur, Antwortleiste, Fotoleiste, Eingabefeld wächst): unten bleibt unten
  if (window.ResizeObserver) new ResizeObserver(() => settle()).observe(b);
  $('#btn-down').onclick = () => { stickUntil = 0; toBottom(true); };
}

// Beim Neuzeichnen ein laufendes Audio-Element und schon geladene Bilder übernehmen (sonst stoppt der Ton bzw. flackert das Bild)
function carryOver(o, n) {
  const a = o.querySelector('audio'), na = n.querySelector('audio');
  if (a && na && (a.currentTime > 0 || !a.paused)) na.replaceWith(a);
  const oi = o.querySelectorAll('img.pic'), ni = n.querySelectorAll('img.pic');
  if (oi.length === ni.length) oi.forEach((im, k) => { if (im.complete && im.naturalWidth && im.dataset.p && im.dataset.p === ni[k].dataset.p) { im.onclick = ni[k].onclick; ni[k].replaceWith(im); } });
}
function renderMsgs(forceBottom) {
  dropAppends();
  const b = $('#msgs');
  if (forceBottom) { stickUntil = Date.now() + 3000; SC.atBottom = true; }
  const bottom = stuck(), a = bottom ? null : anchorOf();
  const sel = b.querySelector('.m.sel')?.dataset.id;
  const old = new Map([...b.querySelectorAll('.m[data-id]')].map(el => [el.dataset.id, el]));
  const f = document.createDocumentFragment();
  if (!S.msgs.length) f.append(mk('div', 'day empty-note', 'Noch keine Nachrichten. Sag Hallo.'));
  else if (SC.hasMore) f.append(mk('div', 'day more', 'Ältere Nachrichten werden geladen…'));
  S.msgs.forEach((m, i) => {
    const prev = S.msgs[i - 1]; dayBreak(f, m, prev);
    const el = msgEl(m, isFirst(m, prev), isLast(m, S.msgs[i + 1]));
    const o = old.get(String(m.id)); if (o) carryOver(o, el);
    f.append(el);
  });
  b.replaceChildren(f);
  if (sel) msgNode(sel)?.classList.add('sel');
  if (bottom) pinBottom(); else restoreAnchor(a);
  if (RX.id) renderRxPop();
}
// Eine Nachricht neu zeichnen (Reaktion, Bearbeitung, Sendestatus). oldId: falls sich die ID geändert hat (vorläufig → echt)
function patchMsg(m, oldId = m.id) {
  const old = msgNode(oldId), i = S.msgs.indexOf(m); if (!old || i < 0) return;
  const el = msgEl(m, isFirst(m, S.msgs[i - 1]), isLast(m, S.msgs[i + 1]));
  carryOver(old, el); if (old.classList.contains('sel')) el.classList.add('sel');
  keepView(() => old.replaceWith(el));
  if (RX.id && sameId(RX.id, m.id)) renderRxPop();
}
// Live-Nachrichten anderer werden pro Bild gesammelt und auf einmal eingefügt: Bei vielen Nachrichten kurz hintereinander
// misst der Browser das Layout so nur einmal statt einmal je Nachricht (vorher ruckelte es ab ~20 Nachrichten pro Sekunde).
const AQ = { list: [], raf: 0, t: 0 };
function queueAppend(m) {
  AQ.list.push(m);
  if (!AQ.raf) { AQ.raf = requestAnimationFrame(flushAppends); AQ.t = setTimeout(flushAppends, 100); }   // (versteckter Tab: kein Bild, daher auch Zeitgeber)
}
function dropAppends() { cancelAnimationFrame(AQ.raf); clearTimeout(AQ.t); AQ.raf = 0; AQ.list = []; }
function flushAppends() {
  cancelAnimationFrame(AQ.raf); clearTimeout(AQ.t); AQ.raf = 0;
  const list = AQ.list.filter(m => S.msgs.includes(m)); AQ.list = [];
  if (!list.length) return;
  const b = $('#msgs'), bottom = stuck();
  keepView(() => {
    b.querySelector('.empty-note')?.remove();
    const f = document.createDocumentFragment(), first = S.msgs.indexOf(list[0]);
    // die bisher letzte Nachricht der Gruppe verliert den Avatar und bekommt die Gruppen-Ecken
    const prev = S.msgs[first - 1], pe = prev && !isFirst(list[0], prev) ? msgNode(prev.id) : null;
    if (pe) { const ne = msgEl(prev, isFirst(prev, S.msgs[first - 2]), false); carryOver(pe, ne); if (pe.classList.contains('sel')) ne.classList.add('sel'); pe.replaceWith(ne); }
    for (let i = first; i < S.msgs.length; i++) {
      const m = S.msgs[i]; if (msgNode(m.id)) continue;
      dayBreak(f, m, S.msgs[i - 1]); f.append(msgEl(m, isFirst(m, S.msgs[i - 1]), isLast(m, S.msgs[i + 1])));
    }
    b.append(f);
  });
  if (bottom) toBottom(); else { SC.newCount += list.length; updDown(); }
}
function appendMsg(m, mine) {
  if (!mine) return queueAppend(m);
  if (AQ.list.length) flushAppends();   // Reihenfolge bleibt erhalten
  const b = $('#msgs'), bottom = mine || stuck();
  const i = S.msgs.indexOf(m), prev = S.msgs[i - 1], first = isFirst(m, prev);
  keepView(() => {
    b.querySelector('.empty-note')?.remove();
    dayBreak(b, m, prev); b.append(msgEl(m, first, true));
    // die bisher letzte Nachricht der Gruppe verliert den Avatar und bekommt die Gruppen-Ecken
    const pe = prev && !first ? msgNode(prev.id) : null;
    if (pe) { const ne = msgEl(prev, isFirst(prev, S.msgs[i - 2]), false); carryOver(pe, ne); if (pe.classList.contains('sel')) ne.classList.add('sel'); pe.replaceWith(ne); }
  });
  if (bottom) toBottom(); else if (!mine) { SC.newCount++; updDown(); }
}
// Sortiert einfügen. Noch nicht bestätigte eigene Nachrichten bleiben am Ende.
function addToList(m, mine) {
  let i = S.msgs.length;
  if (!m._state) while (i > 0 && (S.msgs[i - 1]._state || tsOf(S.msgs[i - 1]) > tsOf(m))) i--;
  S.msgs.splice(i, 0, m);
  if (i === S.msgs.length - 1) return appendMsg(m, mine);
  renderMsgs();
  if (mine) toBottom(); else if (!stuck()) { SC.newCount++; updDown(); }
}
function removeMsgs(ids) {
  const set = new Set(ids.map(String));
  if (!S.msgs.some(m => set.has(String(m.id)))) return;
  S.msgs = S.msgs.filter(m => !set.has(String(m.id)));
  renderMsgs();
}
// Ältere Nachrichten beim Hochscrollen nachladen (die Position bleibt dabei stehen)
function loadOlder() {
  if (SC.loadingOld) return SC.loadingOld;
  if (!SC.hasMore || !S.active) return Promise.resolve(false);
  const rid = S.active, oldest = S.msgs.find(m => !m._state);
  if (!oldest) { SC.hasMore = false; return Promise.resolve(false); }
  SC.loadingOld = (async () => {
    const { data, error } = await S.sb.from('messages').select(MSEL).eq('room_id', rid).lt('created_at', oldest.created_at).order('created_at', { ascending: false }).limit(PAGE);
    if (error || S.active !== rid) return false;
    const rows = (data || []).reverse().filter(m => !findMsg(m.id));
    await usersOf(rows.flatMap(m => [m.user_id, ...(m.reactions || []).map(x => x.user_id)]));
    const sids = rows.filter(m => m.sound_id).map(m => m.sound_id);
    if (sids.length) await loadSoundInfos(sids).catch(() => {});
    if (S.active !== rid) return false;
    SC.hasMore = (data || []).length >= PAGE;
    prependMsgs(rows);
    return rows.length > 0;
  })().finally(() => { SC.loadingOld = null; });
  return SC.loadingOld;
}
// Ältere Nachrichten oben einfügen, ohne die ganze Liste neu zu bauen (vorher: alle Nachrichten neu gezeichnet)
function prependMsgs(rows) {
  const b = $('#msgs'), oldFirst = S.msgs[0], oldNode = oldFirst && msgNode(oldFirst.id);
  S.msgs = [...rows, ...S.msgs];
  if (!rows.length && SC.hasMore) return;
  if (!oldNode || AQ.list.length) return renderMsgs();
  keepView(() => {
    // oben: Hinweis „werden geladen“ und der Tagestrenner vor der bisher ersten Nachricht kommen neu
    let k = b.firstElementChild;
    while (k && k !== oldNode) { const nx = k.nextElementSibling; if (k.classList.contains('day')) k.remove(); k = nx; }
    const f = document.createDocumentFragment();
    if (SC.hasMore) f.append(mk('div', 'day more', 'Ältere Nachrichten werden geladen…'));
    rows.forEach((m, i) => { dayBreak(f, m, rows[i - 1]); f.append(msgEl(m, isFirst(m, rows[i - 1]), isLast(m, S.msgs[i + 1]))); });
    const last = rows[rows.length - 1];
    dayBreak(f, oldFirst, last);
    const ne = msgEl(oldFirst, isFirst(oldFirst, last), isLast(oldFirst, S.msgs[rows.length + 1]));
    carryOver(oldNode, ne); if (oldNode.classList.contains('sel')) ne.classList.add('sel');
    oldNode.replaceWith(ne);
    b.prepend(f);
  });
  if (RX.id) renderRxPop();
}
// Kurzer Chat füllt den Bildschirm nicht: gleich ältere nachladen, sonst gäbe es nichts zum Hochscrollen
function fillUp() {
  const b = $('#msgs');
  if (SC.hasMore && b.scrollHeight <= b.clientHeight + 200) loadOlder().then(more => { if (more) fillUp(); });
}
// Eine Nachricht neu zeichnen (z. B. neue Stimmen einer Umfrage), ohne die ganze Liste
// Eine Nachricht neu zeichnen (für polls.js/extras.js), ohne dass die Ansicht springt
function refreshMsg(id) { const m = findMsg(id); if (m) patchMsg(m); }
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
  S.msgs.forEach(m => { if (m.user_id !== S.me.id || m._state) return; const c = msgNode(m.id)?.querySelector('.rcpt'); if (c) setChk(c, m); });
}

/* Fotos einer Nachricht: media (migration-12.sql) oder das einzelne media_path älterer Nachrichten */
function mediaList(m) {
  if (Array.isArray(m.media) && m.media.length) return m.media;
  return m.media_type === 'image' && m.media_path ? [{ p: m.media_path }] : [];
}
const dims = new Map();   // Pfad → Größe, für alte Fotos ohne gespeicherte Größe (damit beim Neuzeichnen nichts springt)
function picEl(m, list, k) {
  const it = list[k], img = mk('img', 'pic'); img.alt = 'Foto'; img.decoding = 'async'; img.dataset.p = it.p || it.local || '';
  const d = it.w && it.h ? it : dims.get(it.p);
  if (d) { img.width = d.w; img.height = d.h; }
  const url = it.local || m._loc?.[it.p] || (it.p && cachedUrl(it.p));
  if (url) img.src = url;
  else if (it.p) { img.loading = 'lazy'; mediaUrl(it.p).then(u => { if (u) img.src = u; else img.classList.add('bad'); }); }
  img.onload = () => { if (!d && it.p) dims.set(it.p, { w: img.naturalWidth, h: img.naturalHeight }); settle(); };
  img.onerror = () => img.classList.add('bad');
  img.onclick = ev => { ev.stopPropagation(); gallery(m, k); };
  return img;
}
function picsEl(m) {
  const list = mediaList(m), n = list.length;
  const g = mk('div', 'pics n' + Math.min(n, 4));
  list.slice(0, 4).forEach((it, k) => {
    const cell = mk('div', 'pc'); if (it.st) cell.dataset.st = it.st;
    cell.append(picEl(m, list, k));
    if (k === 3 && n > 4) cell.append(mk('span', 'more', '+' + (n - 4)));
    g.append(cell);
  });
  return g;
}
// Großansicht mit Wischen (Handy) und Pfeilen (Tastatur) durch alle Fotos einer Nachricht
function gallery(m, start) {
  const list = mediaList(m); if (!list.length) return;
  let i = start;
  const d = mk('div', 'lightbox'), img = mk('img'), cnt = mk('div', 'lbn');
  const prev = iconBtn('back', 'Vorheriges Foto', ev => { ev.stopPropagation(); go(-1); }); prev.className = 'lbp';
  const next = iconBtn('chev', 'Nächstes Foto', ev => { ev.stopPropagation(); go(1); }); next.className = 'lbx';
  const show = () => {
    const it = list[i], u = it.local || m._loc?.[it.p] || (it.p && cachedUrl(it.p));
    img.removeAttribute('src'); if (u) img.src = u; else if (it.p) mediaUrl(it.p).then(x => { if (x && list[i] === it) img.src = x; });
    cnt.textContent = list.length > 1 ? `${i + 1} / ${list.length}` : '';
    prev.classList.toggle('hidden', i === 0); next.classList.toggle('hidden', i === list.length - 1);
  };
  const go = s => { const j = i + s; if (j >= 0 && j < list.length) { i = j; show(); } };
  const key = e => { if (!d.isConnected) return document.removeEventListener('keydown', key); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  document.addEventListener('keydown', key);
  let sx = null, moved = false;
  d.addEventListener('pointerdown', e => { sx = e.clientX; moved = false; });
  d.addEventListener('pointerup', e => { if (sx != null && Math.abs(e.clientX - sx) > 50) { moved = true; go(e.clientX < sx ? 1 : -1); } sx = null; });
  d.onclick = () => { if (moved) { moved = false; return; } d.remove(); };
  d.append(img, cnt); if (list.length > 1) d.append(prev, next);
  document.body.append(d); show();
}
function lightbox(src) { if (src) gallery({ media: [{ local: src }] }, 0); }

// Zitat einer älteren, nicht geladenen Nachricht einmal nachladen
const QC = new Map();   // id → Nachricht | null
async function loadQuote(id) {
  if (QC.has(id)) return; QC.set(id, undefined);
  const { data } = await S.sb.from('messages').select('id,user_id,body,media_type,media,media_path,created_at').eq('id', id).maybeSingle();
  if (data) await usersOf([data.user_id]);
  QC.set(id, data || null);
  S.msgs.filter(x => sameId(x.reply_to, id)).forEach(x => patchMsg(x));
}

// Antwort auf einen Status (migration-37.sql): kleines Zitat über der Nachricht
function statusQuote(r) {
  const own = r.o === S.me?.id, q = mk('div', 'quote st-quote');
  q.append(mk('b', null, own ? 'Antwort auf deinen Status' : `Antwort auf den Status von ${S.users.get(r.o)?.username || '…'}`),
    mk('span', null, r.k === 'photo' ? '📷 ' + (r.t || 'Foto') : (r.t || '')));
  if (typeof r.c === 'string' && /^#[0-9a-f]{6}$/i.test(r.c)) q.style.setProperty('--st-c', r.c);
  return q;
}
function msgEl(m, first, last) {
  const mine = m.user_id === S.me.id, u = S.users.get(m.user_id), tmp = !!m._state;
  const r = S.rooms.get(m.room_id) || S.rooms.get(S.active);
  const el = mk('div', 'm' + (mine ? ' me' : '') + (first ? ' first' : '') + (last ? ' last' : '') + (tmp ? ' ' + m._state : ''));
  el.dataset.id = m.id;
  if (!mine && r.kind === 'group') el.append(last ? makeClk(avatar(u, 'sm'), () => openProfile(m.user_id)) : mk('div', 'sp'));
  const col = mk('div', 'mcol'), b = mk('div', 'bub');
  if (first && !mine && r.kind === 'group') b.append(makeClk(mk('div', 'who', u?.username || '…'), () => openProfile(m.user_id)));
  if (m.forwarded) { const fw = mk('div', 'fwd'); fw.append(ico('forward'), mk('span', null, 'Weitergeleitet')); b.append(fw); }
  if (!mine && r.kind === 'group' && mentionsMe(m.body, S.profile?.username)) el.classList.add('ment');
  if (m.reply_to) {
    const q = findMsg(m.reply_to) || QC.get(m.reply_to);
    const txt = q ? `${S.users.get(q.user_id)?.username || '…'}: ${previewText(q)}` : QC.get(m.reply_to) === null ? 'Nachricht nicht mehr vorhanden' : 'Ältere Nachricht…';
    if (!q && !QC.has(m.reply_to)) loadQuote(m.reply_to);
    b.append(q ? makeClk(mk('div', 'quote', txt), () => jumpTo(m.reply_to)) : mk('div', 'quote', txt));
  }
  if (m.status_ref && typeof m.status_ref === 'object') b.append(statusQuote(m.status_ref));
  if (m.media_type === 'image' && mediaList(m).length) b.append(picsEl(m));
  else if (m.media_type === 'audio' && m._local) {   // eigene Sprachnachricht, noch nicht gesendet
    const au = mk('audio'); au.controls = true; au.preload = 'none'; au.src = m._local;
    au.onclick = ev => ev.stopPropagation(); b.append(au);
  } else if (m.media_type === 'audio' && m.media_path) {
    b.append(voicePlayer(m));
  } else if (m.media_type === 'sound') b.append(soundChip(m));
  const poll = !m.game_id && !m.imp_id && !m.call_id && isPollText(m) ? pollCard(m) : null;
  if (m.game_id || m.imp_id) { b.classList.add('gm-bub'); b.append(gameSlot(m)); }
  else if (m.call_id) { b.classList.add('gm-bub', 'cl-bub'); b.append(callSlot(m)); }
  else if (poll) b.append(poll);
  else if (m.body && m.media_type !== 'sound') {
    const sys = isSysMsg(m.body), body = mk('div', 'body' + (sys ? ' sys' : ''));
    const ov = !sys && !m.media_type && !tmp ? ownVideoId(m.body) : null;
    // Geteiltes Video: Die Karte ersetzt den langen Link im Text
    if (sys) body.textContent = m.body; else body.append(richText(ov ? (m.body.replace(/\s*\S*#video=[0-9a-f-]{36}\S*/i, '').trim() || '🎬') : m.body));
    b.append(body);
    const lu = !sys && !m.media_type && !tmp && !ov ? previewUrl(m.body) : null;
    if (ov) b.append(videoSlot(ov));
    else if (lu) {
      const hit = LP.done.get(lu);
      if (hit) b.append(lpCard(lu, hit, settle));
      else if (hit === undefined) lpGet(lu).then(d => { if (d) lpInsert(m, lu, d); });
    }
  }
  const rx = {};
  (m.reactions || []).forEach(x => { (rx[x.emoji] ||= []).push(x.user_id); });
  if (Object.keys(rx).length) {
    const row = mk('div', 'rx');
    Object.entries(rx).forEach(([e, ids]) => {
      const bt = mk('button', ids.includes(S.me.id) ? 'mine' : ''); bt.type = 'button';
      const cnt = mk('span', 'rx-n', String(ids.length));
      bt.append(mk('span', 'rx-e', e), cnt);
      bt.title = `${e} ${ids.map(nameOf).join(', ')}`;   // Desktop-Tooltip mit Namen
      chipEvents(bt, cnt, m, e);
      row.append(bt);
    });
    col.append(row);
  }
  const tm = mk('div', 'time');
  if (S.pins.some(p => sameId(p.message_id, m.id))) { const pm = mk('span', 'pinmark'); pm.append(ico('pin')); tm.append(pm); }
  if (m.edited_at) tm.append(mk('span', 'ed', 'bearbeitet'));
  if (m._state === 'failed') {
    const again = mk('button', 'retry', 'Nicht gesendet · Erneut senden'); again.type = 'button';
    again.onclick = ev => { ev.stopPropagation(); retrySend(m.room_id); };
    tm.append(again);
  } else {
    tm.append(document.createTextNode(fmtTime(m.created_at)));
    if (m._state === 'sending') { const pd = mk('span', 'pend'); pd.append(ico('clock')); const up = mediaList(m), done = up.filter(x => x.st === 'done').length; if (up.length > 1) pd.append(mk('span', null, ` ${done}/${up.length}`)); pd.title = 'Wird gesendet…'; tm.append(pd); }
    else if (mine) { const chk = mk('span', 'rcpt'); setChk(chk, m); tm.append(chk); }
  }
  b.append(tm);
  const acts = mk('div', 'acts');
  if (tmp) acts.append(iconBtn('trash', 'Verwerfen', ev => { ev.stopPropagation(); discardTemp(m); }));
  else {
    acts.append(iconBtn('smile', 'Reagieren', ev => { ev.stopPropagation(); popEmoji(ev.currentTarget, QUICK, e => toggleReact(m, e), true); }));
    acts.append(iconBtn('reply', 'Antworten', ev => { ev.stopPropagation(); setReply(m); el.classList.remove('sel'); }));
    if (canPin(r)) acts.append(iconBtn('pin', S.pins.some(p => sameId(p.message_id, m.id)) ? 'Pin lösen' : 'Anpinnen', ev => { ev.stopPropagation(); el.classList.remove('sel'); togglePin(m); }));
    if (!S.banned && !m.game_id && !m.imp_id && !m.call_id && canForward(m)) acts.append(iconBtn('forward', 'Weiterleiten', ev => { ev.stopPropagation(); el.classList.remove('sel'); openForward(m); }));
    const vl = !S.banned && VB.ok && !m.media_type && !m.game_id && !m.imp_id && !m.call_id && typeof m.body === 'string' ? parseVideoLink(m.body) : null;
    if (vl) acts.append(iconBtn('film', 'In Videos posten', ev => {   // YouTube-/TikTok-Link aus dem Chat in den Videos-Feed
      ev.stopPropagation(); el.classList.remove('sel');
      videosModule().then(mod => mod.postLink(videoCtx(), $('#vid'), vl.url)).catch(e => toast('Videos konnten nicht geladen werden: ' + (e.message || e)));
    }));
    if (mine && m.body && !poll && !m.game_id && !m.imp_id && !m.call_id && (!m.media_type || m.media_type === 'image')) acts.append(iconBtn('edit', 'Bearbeiten', ev => { ev.stopPropagation(); el.classList.remove('sel'); setEdit(m); }));
    if (!mine && !m.game_id && !m.imp_id && !m.call_id && !poll) acts.append(iconBtn('flag', 'Melden', ev => { ev.stopPropagation(); el.classList.remove('sel'); openReport('message', m.id, `${u?.username || '…'}: ${previewText(m)}`.slice(0, 160), r.kind === 'dm'); }));
    if (mine) acts.append(iconBtn('trash', 'Löschen', ev => { ev.stopPropagation(); el.classList.remove('sel'); delMsg(m); }));
    else if (poll && canDeletePoll(m)) acts.append(iconBtn('trash', 'Umfrage löschen', async ev => {
      ev.stopPropagation(); if (await deletePoll(m)) { removeMsgs([m.id]); refreshPreview(S.active); }
    }));
  }
  col.prepend(acts, b);   // Aktionsleiste liegt über der Blase
  const rxRow = col.querySelector('.rx'); if (rxRow) col.append(rxRow);   // Reaktionen unter der Blase
  el.append(col);
  el.addEventListener('click', ev => {
    if (ev.target.closest('a, button, audio')) return;
    document.querySelectorAll('.m.sel').forEach(x => x !== el && x.classList.remove('sel'));
    const on = el.classList.toggle('sel');
    // Die Leiste schwebt über der Blase (verschiebt nichts). Ganz oben im Chat ist dafür kein Platz: dann darunter.
    if (on) el.classList.toggle('acts-below', el.getBoundingClientRect().top - $('#msgs').getBoundingClientRect().top < 54);
  });
  return el;
}
async function toggleReact(m, emoji) {
  if (m._state) return;
  if ([...emoji].length > MAX_EMOJI_LEN) return toast('Dieses Emoji ist zu lang.');
  const mine = x => x.emoji === emoji && x.user_id === S.me.id;
  const had = (m.reactions || []).some(mine);
  m.reactions = m.reactions || [];
  if (had) m.reactions = m.reactions.filter(x => !mine(x));
  else { m.reactions.push({ emoji, user_id: S.me.id }); recentAdd(emoji); }
  msgNode(m.id)?.classList.remove('sel');
  patchMsg(m);
  const q = had ? S.sb.from('reactions').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('emoji', emoji)
                : S.sb.from('reactions').insert({ message_id: m.id, user_id: S.me.id, emoji });
  const { error } = await q;
  if (error && error.code !== '23505') {   // 23505: gab es schon (anderes Gerät), dann stimmt der Stand
    if (isBanError(error)) setBanned(true);
    toast(isBanError(error) ? 'Dein Konto ist gesperrt' : 'Reaktion fehlgeschlagen');
    m.reactions = m.reactions.filter(x => !mine(x)); if (had) m.reactions.push({ emoji, user_id: S.me.id });
    patchMsg(m);
  }
}
// Reaktionen einzelner Nachrichten neu laden (Rückfall, falls ein Live-Ereignis unvollständig ist)
async function reloadReactions(ids) {
  if (!ids.length) return;
  const { data, error } = await S.sb.from('reactions').select('message_id,emoji,user_id').in('message_id', ids);
  if (error || !data) return;
  await usersOf(data.map(r => r.user_id));
  ids.forEach(id => { const m = findMsg(id); if (!m) return; m.reactions = data.filter(r => sameId(r.message_id, id)).map(r => ({ emoji: r.emoji, user_id: r.user_id })); patchMsg(m); });
}
// Löschen mit kurzer Rückfrage. Die Nachricht verschwindet sofort; klappt es nicht, kommt sie zurück.
function delMsg(m) {
  openModal(box => {
    box.append(mk('h3', null, 'Nachricht löschen?'), mk('p', null, 'Sie wird für alle im Chat entfernt.'));
    const row = mk('div', 'adm-btns'), no = mk('button', 'ghost', 'Abbrechen'), yes = mk('button', 'gold danger-fill', 'Löschen');
    no.onclick = closeModal;
    yes.onclick = async () => {
      closeModal();
      const rid = m.room_id, paths = [...new Set([...mediaList(m).map(x => x.p), m.media_type === 'audio' ? m.media_path : null].filter(Boolean))];
      removeMsgs([m.id]);
      const { error } = await S.sb.from('messages').delete().eq('id', m.id);
      if (error) {
        toast('Löschen nicht möglich');
        if (S.active === rid && !findMsg(m.id)) addToList(m, false);
        return;
      }
      if (paths.length) S.sb.storage.from('chat-media').remove(paths).catch?.(() => {});   // eigene Dateien freigeben (migration-12.sql)
      refreshPreview(rid);
    };
    row.append(yes, no); box.append(row);
  });
}
async function refreshPreview(id) {
  const { data } = await S.sb.from('messages').select('*').eq('room_id', id).order('created_at', { ascending: false }).limit(1);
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
initMentions(inp);
// Wischen nach rechts auf einer Nachricht = antworten (Touch)
initSwipe($('#msgs'), id => { const m = findMsg(id); if (m && !m._state && !S.banned) setReply(m); });
// Auf schmalen Bildschirmen reicht der Platz bei 16 px Schrift nicht für den langen Platzhalter
const narrowMq = matchMedia('(max-width:430px)');
const setPlaceholder = () => { inp.placeholder = DRAFT.items.length ? (narrowMq.matches ? 'Text…' : 'Text zu den Fotos…') : narrowMq.matches ? 'Nachricht…' : 'Nachricht schreiben…'; };
// Feld wächst mit dem Text bis zur max-height aus dem CSS (5 Zeilen). Mit Text (oder Fotos) zeigt die Leiste „Senden“, ohne das Mikrofon.
function autosize() {
  inp.style.height = 'auto';
  const mh = parseFloat(getComputedStyle(inp).maxHeight) || 140, border = inp.offsetHeight - inp.clientHeight;
  inp.style.height = Math.min(inp.scrollHeight + border, mh) + 'px';
  $('#composer').classList.toggle('has-text', !!inp.value.trim() || DRAFT.items.length > 0);
}
inp.addEventListener('input', () => { autosize(); sendTyping(); });
inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && innerWidth >= 760) { e.preventDefault(); send(); } });
$('#btn-send').onclick = send;

async function send() {
  if (!S.active || S.banned) return;
  const body = inp.value.trim();
  if (S.editing) return saveEdit(body);
  let photos = DRAFT.items.length ? DRAFT.items.splice(0) : null;
  if (photos) { drawDraft(); await Promise.all(photos.map(p => p.ready)); photos = photos.filter(p => p.url); if (!photos.length) photos = null; }
  if (!body && !photos) return;
  const t = newTemp({ body });
  if (photos) {
    t.media_type = 'image';
    t._files = photos;
    t.media = photos.map(ph => ({ p: null, local: ph.url, w: ph.w, h: ph.h, st: 'wait' }));
  }
  inp.value = ''; autosize(); setPlaceholder();
  S.replyTo = null; $('#replybar').classList.add('hidden');
  enqueue(t);
}
// Bearbeiten: sofort anzeigen, bei Fehler zurück
async function saveEdit(body) {
  const m = S.editing; if (!m) return;
  if (!body) return toast('Text darf nicht leer sein.');
  const before = { body: m.body, edited_at: m.edited_at }, at = new Date().toISOString();
  S.editing = null; inp.value = ''; autosize(); $('#replybar').classList.add('hidden');
  if (body === m.body) return;
  m.body = body; m.edited_at = at; patchMsg(m);
  const { error } = await S.sb.from('messages').update({ body, edited_at: at }).eq('id', m.id);
  if (error) {
    Object.assign(m, before); patchMsg(m);
    if (isBanError(error)) { setBanned(true); toast('Dein Konto ist gesperrt'); } else toast('Bearbeiten fehlgeschlagen: ' + (error.message || error));
    return;
  }
  if (S.preview.get(m.room_id)?.id === m.id) refreshPreview(m.room_id);
}
function setPreview(m) {
  const pv = S.preview.get(m.room_id);
  if (pv && !sameId(pv.id, m.id) && tsOf(pv) > tsOf(m)) return;
  S.preview.set(m.room_id, m);
  const r = S.rooms.get(m.room_id); if (r) r.lastTs = m.created_at;
}
function addIncoming(m, mine) {
  if (S.active === m.room_id && !findMsg(m.id)) addToList(m, mine);
  setPreview(m);
  renderRooms();
}

/* Warteschlange: Nachrichten erscheinen sofort (mit Uhr-Symbol), gehen der Reihe nach raus und können wiederholt werden.
   Die client_id (migration-12.sql) verhindert Doppelte, wenn eine Antwort unterwegs verloren geht. */
const SQ = { items: [], busy: false };
function newTemp(fields) {
  const cid = uuid();
  return { id: 'tmp-' + cid, client_id: cid, room_id: S.active, user_id: S.me.id, body: '', reply_to: S.replyTo?.id || null,
    created_at: new Date().toISOString(), edited_at: null, media_type: null, media_path: null, media: null, reactions: [], _state: 'sending', ...fields };
}
function enqueue(t) {
  SQ.items.push(t);
  if (S.active === t.room_id) addToList(t, true);
  pumpQueue();
}
const errText = e => String(e?.message || e || 'Unbekannter Fehler');
const missingCol = e => e && (e.code === 'PGRST204' || e.code === '42703' || /'(client_id|media)' column|column .*\b(client_id|media)\b.* does not exist/i.test(e.message || ''));
async function pumpQueue() {
  if (SQ.busy) return; SQ.busy = true;
  try {
    for (;;) {
      const t = SQ.items.find(x => x._state === 'sending'); if (!t) break;
      try { await deliver(t); }
      catch (e) {
        // Was danach kommt, würde genauso scheitern: alles als „nicht gesendet“ markieren, Reihenfolge bleibt beim Wiederholen erhalten
        SQ.items.filter(x => x._state === 'sending').forEach(x => { x._state = 'failed'; if (S.active === x.room_id) patchMsg(x); });
        if (isBanError(e)) { setBanned(true); toast('Dein Konto ist gesperrt'); }
        else toast(navigator.onLine === false ? 'Keine Verbindung. Tippe auf „Erneut senden“, sobald du wieder online bist.' : /fetch|network|load failed/i.test(errText(e)) ? 'Nicht gesendet: Verbindung unterbrochen.' : 'Nicht gesendet: ' + errText(e));
      }
    }
  } finally { SQ.busy = false; }
}
function retrySend(roomId) {
  if (S.banned) return;
  SQ.items.filter(x => x._state === 'failed' && (!roomId || x.room_id === roomId)).forEach(x => { x._state = 'sending'; if (S.active === x.room_id) patchMsg(x); });
  pumpQueue();
}
addEventListener('online', () => retrySend());
function discardTemp(t) {
  if (t._state === 'sending' && SQ.busy && SQ.items.find(x => x._state === 'sending') === t) return toast('Wird gerade gesendet…');
  SQ.items = SQ.items.filter(x => x !== t);
  const up = (t.media || []).map(x => x.p).filter(Boolean).concat(t._uploaded || []);
  if (up.length) S.sb.storage.from('chat-media').remove(up).catch?.(() => {});
  removeMsgs([t.id]);
}
async function insertMsg(row) {
  let res = await S.sb.from('messages').insert(row).select(MSEL).single();
  if (res.error?.code === '23505' && row.client_id) {   // gab es schon (erster Versuch kam doch an): vorhandene Zeile nehmen
    res = await S.sb.from('messages').select(MSEL).eq('user_id', S.me.id).eq('client_id', row.client_id).maybeSingle();
  }
  if (res.error || !res.data) throw res.error || new Error('Keine Antwort vom Server');
  return res.data;
}
async function deliver(t) {
  if (t._files) await uploadPhotos(t);
  if (t._blob && !t.media_path) {   // Sprachnachricht
    const path = `${t.room_id}/${uuid()}.${t._ext}`;
    const { error } = await S.sb.storage.from('chat-media').upload(path, t._blob, { contentType: t._blob.type || undefined });
    if (error) throw error;
    t.media_path = path;
  }
  const row = { room_id: t.room_id, user_id: t.user_id, body: t.body, reply_to: t.reply_to, media_type: t.media_type, media_path: t.media_path };
  if (t._extra) Object.assign(row, t._extra);
  if (S.mig12 === false && t.media && t.media.length > 1) return deliverSplit(t, row);
  if (S.mig12 !== false) { row.client_id = t.client_id; if (t.media) row.media = t.media.map(({ p, w, h }) => (w && h ? { p, w, h } : { p })); }
  let data;
  try { data = await insertMsg(row); }
  catch (e) {
    if (t._extra && Object.keys(t._extra).length && isMissingColumn(e) && !missingCol(e)) { t._extra = null; return deliver(t); }   // migration-11.sql fehlt
    if (!missingCol(e) || S.mig12 === false) throw e;
    S.mig12 = false;   // migration-12.sql fehlt noch: ohne die neuen Spalten senden
    return deliver(t);
  }
  confirmTemp(t, data);
}
// Ohne migration-12.sql: mehrere Fotos als einzelne Nachrichten, der Text am letzten Foto
async function deliverSplit(t, base) {
  while (t.media.length) {
    const it = t.media[0], last = t.media.length === 1;
    const data = await insertMsg({ ...base, body: last ? t.body : '', reply_to: t._sentOne ? null : t.reply_to, media_path: it.p });
    t._sentOne = true; t.media.shift(); t._files.shift();
    if (t._loc || it.local) (data._loc = {})[it.p] = it.local;
    if (last) return confirmTemp(t, data);
    addIncoming(data, true);
    if (S.active === t.room_id) patchMsg(t);
  }
}
// Vorläufige Nachricht durch die echte ersetzen (Antwort des Servers oder Live-Ereignis, was zuerst kommt)
function confirmTemp(t, data) {
  streakMsg(data);
  if (!SQ.items.includes(t)) { if (!findMsg(data.id)) addIncoming(data, true); return; }
  SQ.items = SQ.items.filter(x => x !== t);
  data.reactions ||= [];
  if (t.media) data._loc = Object.fromEntries(t.media.filter(x => x.p && x.local).map(x => [x.p, x.local]));
  if (t._local && data.media_path) urlCache.set('chat-media:' + data.media_path, { url: t._local, exp: Date.now() + 864e5 });   // eigene Aufnahme sofort abspielbar
  const i = S.msgs.indexOf(t);
  if (i >= 0 && S.active === t.room_id) {
    if (findMsg(data.id)) removeMsgs([t.id]);
    else { S.msgs[i] = data; patchMsg(data, t.id); }
  } else if (S.active === data.room_id && !findMsg(data.id)) addToList(data, true);
  setPreview(data); renderRooms();
}

/* ---------- Fotos: auswählen, Vorschau, hochladen ---------- */
const MAX_PHOTOS = 10;
const DRAFT = { items: [] };   // { id, file, url (kleines Vorschaubild), w, h, blob? }
setPlaceholder(); narrowMq.addEventListener?.('change', setPlaceholder);
function compressInfo(file, max, q) {
  return loadImg(file).then(img => {
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return new Promise((res, rej) => c.toBlob(b => b ? res({ blob: b, w, h }) : rej(new Error('Bild nicht lesbar')), 'image/jpeg', q));
  });
}
async function addPhotos(files) {
  if (!S.active || S.banned) return;
  if (S.editing) return toast('Erst die Bearbeitung abschließen.');
  const list = [...files].filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(f.name || ''));
  const room = MAX_PHOTOS - DRAFT.items.length;
  if (!room) return toast(`Höchstens ${MAX_PHOTOS} Fotos pro Nachricht.`);
  if (list.length > room) { const k = list.length - room; toast(`Höchstens ${MAX_PHOTOS} Fotos pro Nachricht. ${k === 1 ? '1 Foto wurde' : k + ' Fotos wurden'} weggelassen.`); }
  const add = list.slice(0, room).map(file => ({ id: uuid(), file, url: null, w: 0, h: 0 }));
  DRAFT.items.push(...add); drawDraft();
  add.forEach(it => { it.ready = (async () => {
    try { const s = await compressInfo(it.file, 360, .7); it.url = URL.createObjectURL(s.blob); it.w = s.w; it.h = s.h; }
    catch { DRAFT.items = DRAFT.items.filter(x => x !== it); toast('Ein Foto konnte nicht gelesen werden.'); }
    drawDraft();
  })(); });
}
function drawDraft() {
  const bar = $('#attachbar'), n = DRAFT.items.length;
  bar.classList.toggle('hidden', !n);
  bar.replaceChildren();
  DRAFT.items.forEach(it => {
    const t = mk('div', 'att' + (it.url ? '' : ' loading'));
    if (it.url) { const im = mk('img'); im.src = it.url; im.alt = ''; t.append(im); }
    const x = iconBtn('close', 'Foto entfernen', ev => { ev.stopPropagation(); DRAFT.items = DRAFT.items.filter(y => y !== it); drawDraft(); });
    x.className = 'att-x'; t.append(x); bar.append(t);
  });
  if (n && n < MAX_PHOTOS) { const p = iconBtn('plus', 'Weitere Fotos hinzufügen', () => $('#file-img').click()); p.className = 'att att-add'; bar.append(p); }
  if (n) bar.append(mk('span', 'att-n', `${n}/${MAX_PHOTOS}`));
  autosize(); setPlaceholder();
}
function clearDraft() { if (DRAFT.items.length) { DRAFT.items = []; drawDraft(); } }
function setPhoto(t, k, st) {
  t.media[k].st = st;
  if (S.active !== t.room_id) return;
  const node = msgNode(t.id); if (!node) return;
  const cell = node.querySelectorAll('.pc')[k]; if (cell) cell.dataset.st = st;
  const pd = node.querySelector('.pend span'); if (pd) pd.textContent = ` ${t.media.filter(x => x.st === 'done').length}/${t.media.length}`;
}
// Bis zu drei Fotos gleichzeitig verkleinern und hochladen; schon hochgeladene werden beim Wiederholen übersprungen
async function uploadPhotos(t) {
  const todo = t.media.map((it, k) => k).filter(k => !t.media[k].p);
  let next = 0, failed = null;
  const worker = async () => {
    while (next < todo.length && !failed) {
      const k = todo[next++], it = t.media[k], f = t._files[k];
      try {
        setPhoto(t, k, 'up');
        if (!f.blob) { const c = await compressInfo(f.file, 1600, .82); f.blob = c.blob; it.w = c.w; it.h = c.h; }
        const path = `${t.room_id}/${uuid()}.jpg`;
        const { error } = await S.sb.storage.from('chat-media').upload(path, f.blob, { contentType: 'image/jpeg' });
        if (error) throw error;
        it.p = path; setPhoto(t, k, 'done');
      } catch (e) { failed = e; setPhoto(t, k, 'err'); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (failed) throw failed;
  t.media_path = t.media[0].p;
}
// Der Knopf öffnet ein kleines Menü: Fotos, Umfrage (nur Gruppen) und Spiel.
$('#btn-attach').onclick = ev => {
  const r = S.rooms.get(S.active); if (!r) return;
  ev.stopPropagation();
  const items = [['camera', 'Fotos', () => $('#file-img').click()]];
  if (r.kind === 'group') items.push(['poll', 'Umfrage', () => openCreatePoll(r.id)]);
  items.push(['game', 'Spiel', () => openGameStart(r.id)]);
  popMenu(ev.currentTarget, items);
};
$('#file-img').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addPhotos(fs); };
// Fotos einfügen (Zwischenablage) und auf den Chat ziehen (Computer)
inp.addEventListener('paste', e => { const fs = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/')); if (fs.length) { e.preventDefault(); addPhotos(fs); } });
$('#chat').addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
$('#chat').addEventListener('drop', e => { const fs = [...(e.dataTransfer?.files || [])]; if (fs.length) { e.preventDefault(); addPhotos(fs); } });

/* ---------- Sprache senden ---------- */
// extra: zusätzliche Spalten (Sprachnachricht: Dauer und Wellenform, migration-11.sql). Fehlen sie, wird ohne sie gesendet.
function sendMedia(kind, blob, ext, extra = {}) {
  if (!S.active) return;
  const t = newTemp({ media_type: kind, _blob: blob, _ext: ext, _local: URL.createObjectURL(blob), _extra: extra, ...extra });
  S.replyTo = null; $('#replybar').classList.add('hidden');
  enqueue(t);
}

let rec = null;
const isMissingColumn = e => e?.code === 'PGRST204' || e?.code === '42703' || /column .* does not exist|could not find the .* column/i.test(e?.message || '');
async function startRec() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Aufnahme wird hier nicht unterstützt.');
  const wr = waveRecorder();   // noch im Tipp anlegen (iOS)
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const lw = $('#recbar .grow'); lw.replaceChildren(); lw.classList.add('rec-wave'); lw.setAttribute('aria-label', 'Aufnahme läuft');
    wr.attach(stream, liveWave(lw));
    const mt = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, mt ? { mimeType: mt } : undefined);
    const chunks = []; mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec = { mr, stream, chunks, start: Date.now(), cancel: false, room: S.active, wr };
    mr.onstop = async () => {
      const r = rec; clearInterval(r.timer); r.stream.getTracks().forEach(t => t.stop());
      const waveform = r.wr.stop(), dur = Math.round((Date.now() - r.start) / 100) / 10;
      $('#recbar').classList.add('hidden'); $('#btn-mic').classList.remove('on'); $('#btn-mic').setAttribute('aria-label', 'Sprachnachricht aufnehmen'); rec = null;
      if (r.cancel || Date.now() - r.start < 800) return;
      const type = mr.mimeType || mt || 'audio/mp4';
      const blob = new Blob(r.chunks, { type });
      if (S.active !== r.room) return toast('Aufnahme verworfen: Chat gewechselt.');
      await sendMedia('audio', blob, type.includes('mp4') ? 'm4a' : 'webm', { media_duration: Math.min(600, dur), ...(waveform ? { waveform } : {}) });
    };
    mr.start();
    $('#recbar').classList.remove('hidden'); $('#btn-mic').classList.add('on'); $('#btn-mic').setAttribute('aria-label', 'Aufnahme beenden und senden');
    rec.timer = setInterval(() => {
      const s = Math.floor((Date.now() - rec.start) / 1000);
      $('#rec-time').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      if (s >= 120) stopRec(false);
    }, 500);
  } catch { wr.stop(); toast('Kein Zugriff auf das Mikrofon.'); }
}
function stopRec(cancel) { if (!rec) return; rec.cancel = cancel; if (rec.mr.state !== 'inactive') rec.mr.stop(); }
$('#btn-mic').onclick = () => rec ? stopRec(false) : startRec();
$('#rec-cancel').onclick = () => stopRec(true);

/* ---------- Emoji: Schnellleiste, Picker, Reaktions-Popover ---------- */
const recentGet = () => { try { const l = JSON.parse(lsGet('emoji_recent', '[]')); return Array.isArray(l) ? l.filter(e => typeof e === 'string') : []; } catch { return []; } };
function recentAdd(e) { lsSet('emoji_recent', JSON.stringify([e, ...recentGet().filter(x => x !== e)].slice(0, 24))); }
function vp() { const v = window.visualViewport; return { x: v?.offsetLeft || 0, y: v?.offsetTop || 0, w: v?.width || innerWidth, h: v?.height || innerHeight }; }
function rectOf(a) { const r = a.getBoundingClientRect ? a.getBoundingClientRect() : a; return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }
// Ein Profil hat sich geändert (Name, Bild, Status, Farbe): alle Stellen neu zeichnen, die Namen oder Avatare zeigen.
// Chatliste und Header (auch der Titel eines Privatchats = Name der anderen Person), Nachrichten mit Namen, Zitaten und Avataren,
// Reaktions-Popover, offenes Profil und offenes Gruppen-Info.
function refreshUserViews(id) {
  if (id === S.me.id) renderMe();
  renderRooms();
  if (S.active) { renderHeader(); renderMsgs(); }
  if (RX.id) renderRxPop();
  if (PF.id === id) openProfile(id);
  else if (INFO.room && !$('#box .grpedit')) openInfo();   // Gruppen-Info nicht mitten im Bearbeiten des Gruppennamens neu bauen
}
function nameOf(id) { return id === S.me.id ? 'Du' : (S.users.get(id)?.username || '…'); }

const EP = { el: null, open: false, pick: null, rect: null };   // Picker mit allen Emojis
const RX = { el: null, id: null, tab: '', rect: null, asked: new Set() };   // Popover "Reaktionen"
function closePops() {
  $('#pop').classList.add('hidden');
  EP.open = false; EP.el?.classList.add('hidden');
  RX.id = null; RX.el?.classList.add('hidden');
}
// Tipp daneben schließt. Es gibt bewusst kein Overlay, damit Scrollen und Klicken in der Liste weiter funktionieren.
document.addEventListener('click', e => { if (!e.target.closest?.('#epick, #rxpop')) closePops(); });
function replaceOpenPops() { if (EP.open) placePicker(); if (RX.id) placeRx(); }   // z. B. wenn die Tastatur erscheint
window.visualViewport?.addEventListener('resize', replaceOpenPops);
window.visualViewport?.addEventListener('scroll', replaceOpenPops);
addEventListener('resize', replaceOpenPops);

/* Schnellleiste mit "+" */
function popEmoji(anchor, list, pick, more) {
  closePops();
  const p = $('#pop'); p.replaceChildren(); const rect = rectOf(anchor);
  list.forEach(e => { const b = mk('button', null, e); b.onclick = ev => { ev.stopPropagation(); p.classList.add('hidden'); pick(e); }; p.append(b); });
  if (more) {
    const b = mk('button', 'plus'); b.append(ico('plus')); b.title = 'Weitere Emojis'; b.setAttribute('aria-label', 'Weitere Emojis');
    b.onclick = ev => { ev.stopPropagation(); p.classList.add('hidden'); openPicker(rect, pick); };
    p.append(b);
  }
  p.style.gridTemplateColumns = `repeat(${Math.min(7, list.length + (more ? 1 : 0))},1fr)`;
  p.classList.remove('hidden');
  const v = vp(), w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = Math.max(v.x + 8, Math.min(v.x + v.w - w - 8, rect.left)) + 'px';
  p.style.top = (rect.top - h - 8 > v.y + 8 ? rect.top - h - 8 : rect.bottom + 8) + 'px';
}

/* Picker mit Suche, Kategorien und "Zuletzt benutzt" */
function buildPicker() {
  const el = mk('div', 'epick hidden'); el.id = 'epick'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Emoji auswählen');
  const search = mk('input', 'esearch'); search.type = 'search'; search.placeholder = 'Emoji suchen, z. B. herz'; search.autocomplete = 'off';
  search.autocapitalize = 'off'; search.spellcheck = false; search.setAttribute('aria-label', 'Emoji suchen');
  const tabs = mk('div', 'etabs'), scroll = mk('div', 'escroll');
  const grid = list => { const g = mk('div', 'egrid'); list.forEach(e => { const b = mk('button', null, e); b.type = 'button'; b.dataset.e = e; g.append(b); }); return g; };
  const recent = mk('div'), cats = mk('div'), found = mk('div', 'hidden');
  const sec = (title, list, id) => { const d = mk('div', 'esec'); d.dataset.sec = id; d.append(mk('h5', null, title), grid(list)); return d; };
  CATS.forEach(c => cats.append(sec(c.name, c.list, c.id)));
  scroll.append(recent, cats, found);
  const tabBtn = (icon, title, id) => { const b = mk('button', null, icon); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.dataset.go = id; tabs.append(b); return b; };
  const recTab = tabBtn('🕘', 'Zuletzt benutzt', 'recent');
  CATS.forEach(c => tabBtn(c.icon, c.name, c.id));
  const goto = id => { const t = id === 'recent' ? recent : cats.querySelector(`[data-sec="${id}"]`); if (t) scroll.scrollTop = t.offsetTop; };
  tabs.onclick = ev => { const b = ev.target.closest('button[data-go]'); if (b) { ev.stopPropagation(); goto(b.dataset.go); } };
  scroll.onclick = ev => {
    const b = ev.target.closest('button[data-e]'); if (!b) return;
    ev.stopPropagation(); const e = b.dataset.e, pick = EP.pick;
    recentAdd(e); closePops(); pick && pick(e);
  };
  const markTab = () => {
    if (!found.classList.contains('hidden')) return;
    let cur = recent.childElementCount ? 'recent' : CATS[0].id;
    if (recent.childElementCount && scroll.scrollTop + 4 < cats.offsetTop) cur = 'recent';
    else CATS.forEach(c => { if (cats.querySelector(`[data-sec="${c.id}"]`).offsetTop <= scroll.scrollTop + 8) cur = c.id; });
    tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.go === cur));
  };
  scroll.addEventListener('scroll', markTab, { passive: true });
  let timer = 0;
  const runSearch = () => {
    const q = search.value.trim();
    found.replaceChildren(); found.classList.toggle('hidden', !q); cats.classList.toggle('hidden', !!q); recent.classList.toggle('hidden', !!q);
    tabs.classList.toggle('dim', !!q);
    if (q) { const r = searchEmoji(q); found.append(r.length ? grid(r) : mk('p', 'enone', 'Nichts gefunden. Probiere ein anderes Wort oder stöbere in den Kategorien.')); }
    scroll.scrollTop = 0; markTab();
  };
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 120); });
  search.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); found.querySelector('button')?.click(); } });
  el.append(search, tabs, scroll);
  document.body.append(el);
  // Beim Öffnen: Suche leeren, "Zuletzt benutzt" auffrischen
  EP.refresh = () => {
    clearTimeout(timer); search.value = '';
    recent.replaceChildren();
    const rec = recentGet().slice(0, 16);
    if (rec.length) { const d = mk('div', 'esec'); d.append(mk('h5', null, 'Zuletzt benutzt'), grid(rec)); recent.append(d); }
    recTab.classList.toggle('hidden', !rec.length);
    runSearch();
  };
  EP.search = search; EP.scroll = scroll;
  return el;
}
function placePicker() {
  const el = EP.el, v = vp(), r = EP.rect;
  el.style.height = Math.min(380, v.h - 16) + 'px';
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(v.x + 8, Math.min(v.x + v.w - w - 8, r.left)) + 'px';
  let top = r.top - h - 8; if (top < v.y + 8) top = r.bottom + 8;
  el.style.top = Math.max(v.y + 8, Math.min(v.y + v.h - h - 8, top)) + 'px';
}
function openPicker(anchor, pick) {
  closePops();
  EP.el ||= buildPicker();
  EP.pick = pick; EP.rect = rectOf(anchor); EP.open = true;
  EP.refresh();
  EP.el.classList.remove('hidden'); placePicker();
  if (matchMedia('(pointer:fine)').matches) EP.search.focus({ preventScroll: true });   // auf Touch-Geräten nicht, sonst springt die Tastatur auf
}
function insertEmoji(e) {
  const s0 = inp.selectionStart ?? inp.value.length, s1 = inp.selectionEnd ?? s0;
  const v = (inp.value.slice(0, s0) + e + inp.value.slice(s1)).slice(0, inp.maxLength > 0 ? inp.maxLength : undefined);
  inp.value = v; const c = Math.min(s0 + e.length, v.length); inp.setSelectionRange(c, c); autosize(); inp.focus();
}
$('#btn-emo').onclick = ev => { ev.stopPropagation(); openPicker(ev.currentTarget, insertEmoji); };

/* Chips: Klick = eigene Reaktion umschalten. Langes Drücken (Touch), Rechtsklick oder Klick auf die Zahl (Maus) = Wer hat reagiert? */
let lpFired = false;
function chipEvents(bt, cnt, m, e) {
  let timer = 0, sx = 0, sy = 0, ptype = 'mouse';
  const stop = () => { clearTimeout(timer); timer = 0; };
  bt.addEventListener('pointerdown', ev => {
    lpFired = false; stop(); ptype = ev.pointerType || 'mouse';
    if (ptype === 'mouse') return;
    sx = ev.clientX; sy = ev.clientY; const rect = rectOf(bt);
    timer = setTimeout(() => { timer = 0; lpFired = true; openRxPop(m.id, e, rect); }, 400);
  });
  bt.addEventListener('pointermove', ev => { if (timer && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 10) stop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => bt.addEventListener(t, stop));
  bt.addEventListener('contextmenu', ev => { ev.preventDefault(); stop(); lpFired = true; openRxPop(m.id, e, bt); });
  bt.addEventListener('click', ev => { ev.stopPropagation(); if (lpFired) { lpFired = false; return; } toggleReact(m, e); });
  cnt.addEventListener('click', ev => {
    if (ptype !== 'mouse') return;   // Touch: ein Tipp schaltet um, das Popover kommt über langes Drücken
    ev.stopPropagation(); openRxPop(m.id, e, bt);
  });
}

/* Popover "Reaktionen": Tabs je Emoji, darunter die Namen */
function buildRx() {
  const el = mk('div', 'rxpop hidden'); el.id = 'rxpop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Reaktionen');
  const head = mk('div', 'rxhead'); head.append(mk('b', null, 'Reaktionen'));
  const x = mk('button', 'icon'); x.append(ico('close')); x.type = 'button'; x.title = 'Schließen'; x.setAttribute('aria-label', 'Schließen'); x.onclick = ev => { ev.stopPropagation(); closePops(); };
  head.append(x);
  RX.tabs = mk('div', 'rxtabs'); RX.list = mk('div', 'rxlist');
  el.append(head, RX.tabs, RX.list); document.body.append(el);
  return el;
}
function openRxPop(id, tab, anchor) {
  closePops();
  RX.el ||= buildRx();
  RX.id = id; RX.tab = tab || ''; RX.rect = rectOf(anchor);
  RX.el.classList.remove('hidden'); renderRxPop();
}
function renderRxPop() {
  const m = S.msgs.find(x => x.id === RX.id);
  const g = new Map(); (m?.reactions || []).forEach(x => { if (!g.has(x.emoji)) g.set(x.emoji, []); g.get(x.emoji).push(x.user_id); });
  if (!g.size) return closePops();   // Nachricht oder alle Reaktionen sind weg
  if (RX.tab && !g.has(RX.tab)) RX.tab = '';
  RX.tabs.replaceChildren();
  const tab = (key, label, n) => {
    const b = mk('button', RX.tab === key ? 'on' : ''); b.type = 'button'; b.append(mk('span', null, label), mk('span', 'n', String(n)));
    b.onclick = ev => { ev.stopPropagation(); RX.tab = key; renderRxPop(); }; RX.tabs.append(b);
  };
  tab('', 'Alle', [...g.values()].reduce((a, l) => a + l.length, 0));
  g.forEach((ids, e) => tab(e, e, ids.length));
  const rows = []; g.forEach((ids, e) => { if (!RX.tab || RX.tab === e) ids.forEach(uid => rows.push([e, uid])); });
  rows.sort((a, b) => ((b[1] === S.me.id) - (a[1] === S.me.id)) || nameOf(a[1]).localeCompare(nameOf(b[1]), 'de'));
  RX.list.replaceChildren();
  rows.forEach(([e, uid]) => {
    const r = mk('div', 'rxrow clk'); r.append(avatar(S.users.get(uid), 'sm'), mk('span', 'grow', nameOf(uid)));
    r.onclick = ev => { ev.stopPropagation(); closePops(); openProfile(uid); };
    if (!RX.tab) r.append(mk('span', 'rxe', e));
    RX.list.append(r);
    if (uid !== S.me.id && !S.users.has(uid) && !RX.asked.has(uid)) { RX.asked.add(uid); userOf(uid).then(() => { if (RX.id) renderRxPop(); }); }
  });
  placeRx();
}
function placeRx() {
  const el = RX.el, v = vp(), r = RX.rect;
  const w = Math.min(320, v.w - 16); el.style.width = w + 'px';
  el.style.left = Math.max(v.x + 8, Math.min(v.x + v.w - w - 8, r.left)) + 'px';
  const above = r.top - (v.y + 8) - 8, below = (v.y + v.h - 8) - r.bottom - 8;
  if (above >= Math.min(300, below)) {   // lieber über dem Chip, wächst nach oben
    el.style.top = 'auto'; el.style.bottom = (document.documentElement.clientHeight - r.top + 8) + 'px'; el.style.maxHeight = Math.max(120, Math.min(360, above)) + 'px';
  } else {
    el.style.bottom = 'auto'; el.style.top = (r.bottom + 8) + 'px'; el.style.maxHeight = Math.max(120, Math.min(360, below)) + 'px';
  }
}

/* ---------- Live ---------- */
let typingCh = null, lastTypingSent = 0;
function sendTyping() {
  if (!typingCh || !S.active || Date.now() - lastTypingSent < 2000) return;
  lastTypingSent = Date.now();
  typingCh.send({ type: 'broadcast', event: 'typing', payload: { room: S.active, user: S.profile.username, id: S.me.id } });
}
// Läuft nur, solange jemand tippt (früher: ein Timer jede Sekunde, die ganze Zeit, auch im Hintergrund)
let typingT = 0;
function renderTyping() {
  clearTimeout(typingT); typingT = 0;
  const now = Date.now();
  S.typers.forEach((v, k) => { if (now - v.t >= 3500) S.typers.delete(k); });
  const names = [...S.typers.values()].filter(v => v.room === S.active).map(v => v.user);
  const t = names.length ? `${names.join(', ')} schreibt…` : '', el = $('#typing-t');
  if (el.textContent !== t) el.textContent = t;
  if (S.typers.size) typingT = setTimeout(renderTyping, Math.max(100, Math.min(...[...S.typers.values()].map(v => v.t + 3500 - now))));
}

function notify(m) {
  if (S.pushOn || !S.notif || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  const r = S.rooms.get(m.room_id); const u = S.users.get(m.user_id);
  const at = r?.kind === 'group' && mentionsMe(m.body, S.profile?.username);
  try { new Notification(at ? `${u?.username || '?'} hat dich in ${r.name} erwähnt` : r?.kind === 'group' ? `${u?.username || '?'} in ${r.name}` : (u?.username || 'Neue Nachricht'), { body: previewText(m), tag: m.room_id, icon: 'icon-192.png' }); } catch {}
}
const reading = id => S.active === id && !document.hidden && S.tab === 'chats';
// Neue Nachricht aus dem Live-Kanal oder dem Nachholen nach einer Verbindungspause
async function ingest(m, live) {
  if (!S.rooms.has(m.room_id)) return;
  streakMsg(m);
  m.reactions ||= [];
  if (m.user_id === S.me.id) {
    // Eigene Nachricht: gehört sie zu einer vorläufigen (gleiche client_id, ohne migration-12.sql gleicher Inhalt)?
    const t = SQ.items.find(x => x.room_id === m.room_id && (m.client_id ? x.client_id === m.client_id
      : x._state === 'sending' && x.body === m.body && (x.media_path || null) === (m.media_path || null)));
    if (t) return confirmTemp(t, m);
    return addIncoming(m, true);
  }
  const known = S.active === m.room_id ? !!findMsg(m.id) : false;
  if (known) return;
  await usersOf([m.user_id]);
  if (m.sound_id) await loadSoundInfos([m.sound_id]).catch(() => {});
  addIncoming(m, false);
  if (reading(m.room_id)) markRead(m.room_id);
  else if (live) {
    const r = S.rooms.get(m.room_id), at = r?.kind === 'group' && mentionsMe(m.body, S.profile?.username);
    S.unread.set(m.room_id, (S.unread.get(m.room_id) || 0) + 1); if (at) S.mentions.add(m.room_id); updateTitle(); renderRooms();
    if (!r?.muted || at) { beep(); notify(m); }   // stumm geschaltet: kein Ton, kein Hinweis (außer @-Erwähnung)
  }
}
const rxKey = m => (m.reactions || []).map(x => x.emoji + ':' + x.user_id).sort().join('|');

/* Verbindung: Nach Standby, Netzwechsel oder Fehlern wird der Kanal neu aufgebaut und Verpasstes nachgeholt */
const RT = { db: null, pr: null, prT: 0, prRetry: 0, n: 0, down: false, retry: 0, timer: 0, hiddenAt: 0, lastCatch: 0, asleep: false, sleepT: 0, closing: null };
function subscribe() {
  subDb();
  typingCh = S.sb.channel('typing').on('broadcast', { event: 'typing' }, ({ payload }) => {
    if (payload.id === S.me.id) return; S.typers.set(payload.id, { room: payload.room, user: payload.user, t: Date.now() }); renderTyping();
  }).subscribe();

  subPr();
}
/* Online-Status
   „online“ läuft live über den Presence-Kanal (wer die App gerade offen hat; nichts wird gespeichert). Im Hintergrund
   schläft die Verbindung nach einer Minute (Akku), dann gilt man als offline. „Zuletzt online“ kommt aus user_seen
   (migration-20.sql): ein Zeitpunkt je Person, gesetzt beim Öffnen, beim Wegwechseln und alle 5 Minuten bei offener App.
   Wer seinen Status in den Einstellungen verbirgt, meldet sich im Kanal nicht an und speichert keinen Zeitpunkt. */
async function subPr() {
  clearTimeout(RT.prT);
  const old = RT.pr; RT.pr = null;
  // gleicher Kanalname für alle: der alte muss ganz weg sein, sonst gibt supabase-js ihn wieder zurück
  if (old) try { await S.sb.removeChannel(old); } catch {}
  if (RT.asleep || !S.me) return;
  const pr = RT.pr = S.sb.channel('presence', { config: { presence: { key: S.me.id } } });
  pr.on('presence', { event: 'sync' }, () => { if (pr === RT.pr) setOnline(Object.keys(pr.presenceState())); })
    .subscribe(async st => {
      if (pr !== RT.pr) return;
      if (st === 'SUBSCRIBED') { RT.prRetry = 0; if (showOnline()) try { await pr.track({ at: Date.now() }); } catch {} }
      else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') {
        if (RT.asleep) return;
        // supabase-js versucht es selbst erneut; klappt das nicht, Kanal neu aufbauen (1 s, 2 s, 4 s … höchstens 30 s)
        clearTimeout(RT.prT);
        RT.prT = setTimeout(() => { if (pr === RT.pr && pr.state !== 'joined') subPr(); }, Math.min(30000, 1000 * 2 ** (RT.prRetry++ || 0)));
      }
    });
}
const showOnline = () => !S.hideOnline && !S.banned;
function setOnline(ids) {
  const now = new Date().toISOString(), next = new Set(ids.filter(id => !S.priv?.hidden.has(id)));   // wer mich blockiert hat: kein Online-Status
  S.online.forEach(id => { if (!next.has(id)) S.seen.set(id, now); });   // gerade gegangen: „zuletzt online“ = jetzt
  const same = next.size === S.online.size && [...next].every(id => S.online.has(id));
  S.online = next;
  if (same) return;
  usersOf([...next]).then(() => { renderRooms(); updateSub(); });
}
const isOnline = id => !!id && id !== S.me?.id && S.online.has(id) && !S.priv?.hidden.has(id);
const SEEN = { ok: true, at: 0, t: 0 };
async function loadSeen() {
  if (!SEEN.ok || !S.me) return;
  const { data, error } = await S.sb.from('user_seen').select('user_id,last_seen,hidden');
  if (error) { if (/user_seen|schema cache|does not exist|PGRST205/i.test(error.message || '') || error.code === 'PGRST205' || error.code === '42P01') SEEN.ok = false; return; }
  const m = new Map();
  (data || []).forEach(r => {
    if (r.user_id === S.me.id) { if (!!r.hidden !== S.hideOnline) { S.hideOnline = !!r.hidden; lsSet('hide-online:' + S.me.id, S.hideOnline ? '1' : '0'); } }
    else if (r.last_seen) m.set(r.user_id, r.last_seen);
  });
  // was wir live mitbekommen haben, ist evtl. neuer als der gespeicherte Stand
  S.seen.forEach((t, id) => { if (m.has(id) && t > m.get(id)) m.set(id, t); });
  S.seen = m; SEEN.at = Date.now();
  updateSub();
}
function touchSeen() {
  if (!S.me || !SEEN.ok || !showOnline() || Date.now() - SEEN.t < 30000) return;
  SEEN.t = Date.now();
  S.sb.rpc('touch_seen').then(({ error }) => { if (error && /touch_seen|function|PGRST202/i.test((error.code || '') + (error.message || ''))) SEEN.ok = false; }, () => {});
}
// Bei offener App alle 5 Minuten (ein winziger Schreibzugriff; im Hintergrund nichts)
setInterval(() => { if (!document.hidden) touchSeen(); }, 300000);
async function setHideOnline(on) {
  S.hideOnline = !!on; lsSet('hide-online:' + S.me.id, on ? '1' : '0');
  try { if (RT.pr) { if (on) await RT.pr.untrack(); else await RT.pr.track({ at: Date.now() }); } } catch {}
  const { error } = await S.sb.rpc('set_online_hidden', { p_hidden: !!on });
  if (error) return /set_online_hidden|function|PGRST202/i.test((error.code || '') + (error.message || ''))
    ? 'Auf diesem Gerät gespeichert. Für „zuletzt online“ muss der Admin migration-20.sql ausführen.' : 'Speichern fehlgeschlagen: ' + error.message;
  SEEN.t = Date.now();
  return null;
}
// „online“, „zuletzt online heute um 14:32“ … oder leer, wenn nichts bekannt ist (verborgen oder noch nie).
// short: kürzer für die Kopfzeile auf dem Handy („zuletzt heute 14:32“)
function seenText(id, short) {
  if (isOnline(id)) return 'online';
  if (S.priv?.hidden.has(id)) return '';
  const t = S.seen.get(id); if (!t) return '';
  const d = new Date(t), mins = (Date.now() - d) / 60000, pre = short ? 'zuletzt ' : 'zuletzt online ', um = short ? ' ' : ' um ';
  if (mins < 1) return pre + 'gerade eben';
  if (mins < 60) return pre + `vor ${Math.floor(mins)} Min.`;
  const days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5), hm = fmtTime(d);
  if (days <= 0) return pre + 'heute' + um + hm;
  if (days === 1) return pre + 'gestern' + um + hm;
  if (days < 7) return pre + d.toLocaleDateString('de-DE', { weekday: short ? 'short' : 'long' }) + um + hm;
  return pre + 'am ' + d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : '2-digit' });
}
function onlineDot(av, id) { if (isOnline(id)) av.append(mk('span', 'dot')); return av; }
function subDb() {
  clearTimeout(RT.timer);
  const old = RT.db; RT.db = null;
  if (old) try { S.sb.removeChannel(old); } catch {}
  const ch = RT.db = S.sb.channel('db-' + (++RT.n));
  // Chat-Anfragen (migration-24.sql) nur, wenn es die Tabelle gibt: ein Abo auf eine fehlende Tabelle stört den ganzen Kanal
  if (S.priv) ch.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_requests' }, p => onReqChange(p));
  ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, p => ingest(p.new, true))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, p => {
      const n = p.new; const m = findMsg(n.id); if (!m) return;
      m.body = n.body; m.edited_at = n.edited_at;
      if ('sound_id' in n) m.sound_id = n.sound_id;
      if ('media' in n) m.media = n.media;
      patchMsg(m);
      if (sameId(S.preview.get(n.room_id)?.id, n.id)) refreshPreview(n.room_id);
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, p => {
      const id = p.old.id; removeMsgs([id]);
      S.preview.forEach((pv, rid) => { if (sameId(pv.id, id)) refreshPreview(rid); });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, p => {
      // DELETE liefert nur den Primärschlüssel (message_id, user_id, emoji). Das reicht; fehlt trotzdem etwas, wird nachgeladen.
      if (p.eventType !== 'INSERT' && p.eventType !== 'DELETE') return;
      const row = (p.eventType === 'DELETE' ? p.old : p.new) || {};
      if (!row.message_id) { if (S.msgs.length) reloadReactions(S.msgs.filter(x => !x._state).slice(-60).map(x => x.id)); return; }
      const m = findMsg(row.message_id); if (!m) return;
      if (!row.emoji || !row.user_id) return reloadReactions([m.id]);
      const same = x => x.emoji === row.emoji && x.user_id === row.user_id;
      m.reactions = m.reactions || [];
      const before = rxKey(m);
      if (p.eventType === 'INSERT') { if (!m.reactions.some(same)) m.reactions.push({ emoji: row.emoji, user_id: row.user_id }); }
      else m.reactions = m.reactions.filter(x => !same(x));
      if (rxKey(m) !== before) patchMsg(m);   // eigene Reaktion ist schon angezeigt: nichts neu zeichnen
      if (!S.users.has(row.user_id)) usersOf([row.user_id]).then(() => patchMsg(m));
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
      if (row.id === S.me.id) { S.profile = S.users.get(row.id); if ('banned_at' in row) setBanned(!!row.banned_at); checkForcedLogout(row.logout_at); }
      refreshUserViews(row.id);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms' }, p => applyRoomRow(p.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, p => { if (gamesP && p.new?.id) gamesP.then(m => m.onGameChange(p)).catch(() => {}); })
    .subscribe(st => {
      if (ch !== RT.db) return;   // alter, schon ersetzter Kanal
      if (st === 'SUBSCRIBED') {
        clearTimeout(RT.timer); RT.retry = 0;
        if (RT.down) { RT.down = false; catchUp(true); }
      } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
        if (RT.asleep) return;   // absichtlich geschlossen (Hintergrund)
        RT.down = true;
        // supabase-js versucht es selbst erneut; kommt der Kanal nicht zurück, bauen wir ihn neu auf (1 s, 2 s, 4 s … höchstens 30 s)
        clearTimeout(RT.timer);
        RT.timer = setTimeout(() => { if (ch === RT.db) subDb(); }, Math.min(30000, 1000 * 2 ** RT.retry++));
      }
    });
}
/* Akku: Live-Verbindung im Hintergrund schlafen legen.
   Solange die App offen ist, hält die Live-Verbindung (WebSocket) das Funkmodul wach: Herzschlag alle ~25 s, dazu jede
   Änderung irgendwo (Nachrichten, Reaktionen, Spiele, Anrufe …). Ist die App länger als eine Minute nicht sichtbar und
   kommen Nachrichten und Anrufe ohnehin per Push, schließen wir alle Live-Kanäle. Beim Zurückkommen werden sie neu
   aufgebaut und alles Verpasste nachgeladen (wie nach einem Standby). Ohne Push bleibt die Verbindung offen, damit
   Ton und Benachrichtigung im Hintergrund weiter funktionieren; während eines Anrufs oder Klingelns sowieso. */
const SLEEP_AFTER = window.__sleepAfterMs || 60000;   // (Tests setzen eine kürzere Zeit)
async function canSleep() {
  if (!S.me || !document.hidden || RT.asleep) return false;
  const localAlerts = S.sound || (S.notif && 'Notification' in window && Notification.permission === 'granted');
  if (!S.pushOn && localAlerts) return false;
  if (callsP && (await callsP.catch(() => null))?.busy()) return false;
  return true;
}
function sleepLive() { RT.closing = closeLive().finally(() => { RT.closing = null; }); }
async function closeLive() {
  if (!(await canSleep()) || !document.hidden) return;
  RT.asleep = true; RT.down = true; clearTimeout(RT.timer); clearTimeout(RT.prT);
  RT.db = null; RT.pr = null; typingCh = null;
  S.online = new Set();   // ohne Verbindung wissen wir nicht, wer online ist
  pausePolls(); pauseFragen();
  await Promise.all([callsP, soundsP, gamesP].map(p => p?.then(m => m.pauseLive()).catch(() => {})));
  // Alle Kanäle schließen und die Verbindung trennen (removeAllChannels trennt am Ende selbst)
  try { await S.sb.removeAllChannels(); } catch {}
}
async function resumeLive() {
  if (RT.closing) await RT.closing;   // erst fertig schließen, sonst trennt das Schließen die neuen Kanäle gleich wieder
  if (!RT.asleep) return false;
  RT.asleep = false; RT.down = true; RT.lastCatch = 0;
  try { S.sb.realtime.connect(); } catch {}
  subscribe();   // nach SUBSCRIBED holt catchUp() alles Verpasste (RT.down)
  if (callsP) callsP.then(m => m.subscribe()).catch(() => {});
  if (soundsP) soundsP.then(m => m.resumeLive()).catch(() => {});
  if (gamesP) gamesP.then(m => m.resumeLive()).catch(() => {});
  resumePolls(S.tab === 'chats' ? S.active : null).catch(() => {});
  resumeFragen();
  return true;
}
// App kommt aus dem Hintergrund / Netz ist wieder da: Verbindung prüfen und Verpasstes holen
function wake() {
  if (!S.me) return;
  if (RT.asleep || RT.closing) {
    if (document.hidden) return;   // z. B. Netz wieder da, App aber noch im Hintergrund: weiterschlafen
    resumeLive().then(did => { if (!did) checkConn(); if (callsP) callsP.then(m => m.wake()).catch(() => {}); });
    catchUp(); return;
  }
  checkConn();
  catchUp();
  if (callsP) callsP.then(m => m.wake()).catch(() => {});
}
function checkConn() {
  try { if (S.sb.realtime && S.sb.realtime.isConnected && !S.sb.realtime.isConnected()) S.sb.realtime.connect(); } catch {}
  if (RT.db && RT.db.state && RT.db.state !== 'joined' && RT.db.state !== 'joining') { RT.down = true; subDb(); }
  if (RT.pr && RT.pr.state && RT.pr.state !== 'joined' && RT.pr.state !== 'joining') subPr();
}
document.addEventListener('visibilitychange', () => {
  if (!S.me) return;
  clearTimeout(RT.sleepT);
  if (document.hidden) { RT.hiddenAt = Date.now(); flushReads(); SEEN.t = 0; touchSeen(); RT.sleepT = setTimeout(sleepLive, SLEEP_AFTER); return; }
  touchSeen(); checkFragen(); refreshVidBadge(); loadCrowns();
  if (RT.asleep || RT.closing) { wake(); RT.hiddenAt = 0; }
  if (S.active && S.tab === 'chats') { markRead(S.active); renderRooms(); }
  if (callsP) callsP.then(m => m.checkIncoming()).catch(() => {});
  if (RT.hiddenAt && Date.now() - RT.hiddenAt > 10000) wake();
});
addEventListener('online', wake);
addEventListener('pageshow', e => { if (e.persisted) wake(); });
addEventListener('pagehide', () => { if (S.me) flushReads(); });
// Verpasstes nachholen: Chatliste (Vorschau, Ungelesen) und im offenen Chat neue, geänderte und gelöschte Nachrichten
// force: direkt nachdem der Live-Kanal steht (sonst könnte eine Nachricht zwischen Nachholen und Kanal-Start fehlen)
async function catchUp(force) {
  if (!S.me || (!force && Date.now() - RT.lastCatch < 3000)) return;
  RT.lastCatch = Date.now();
  if (gamesP) gamesP.then(m => m.refresh()).catch(() => {});
  if (Date.now() - SEEN.at > 60000) loadSeen();
  checkFragen();
  loadStreaks();
  await Promise.all([loadRooms().then(() => { renderRooms(); if (S.active) updateSub(); }), S.active ? catchUpRoom(S.active) : null]);
}
async function catchUpRoom(rid) {
  const known = S.msgs.filter(m => !m._state), last = known[known.length - 1];
  let q = S.sb.from('messages').select(MSEL).eq('room_id', rid).order('created_at', { ascending: true }).limit(200);
  if (last) q = q.gt('created_at', last.created_at);
  const ids = known.slice(-60).map(m => m.id);
  const [fr, rc] = await Promise.all([q, ids.length ? S.sb.from('messages').select(MSEL).in('id', ids) : { data: null }]);
  if (S.active !== rid || fr.error) return;
  const fresh = fr.data || [], recent = rc.error ? null : rc.data;
  if (fresh.length >= 200) return openRoom(rid);   // sehr viel verpasst: Chat neu laden
  await usersOf([...fresh, ...(recent || [])].flatMap(m => [m.user_id, ...(m.reactions || []).map(x => x.user_id)]));
  if (S.active !== rid) return;
  if (recent) {
    const byId = new Map(recent.map(m => [String(m.id), m]));
    const gone = ids.filter(id => !byId.has(String(id)));
    let changed = false;
    known.slice(-60).forEach(m => {
      const n = byId.get(String(m.id)); if (!n) return;
      if (n.body !== m.body || n.edited_at !== m.edited_at || rxKey(n) !== rxKey(m)) { Object.assign(m, { body: n.body, edited_at: n.edited_at, reactions: n.reactions || [] }); if ('media' in n) m.media = n.media; changed = true; }
    });
    if (gone.length) removeMsgs(gone); else if (changed) renderMsgs();
  }
  for (const m of fresh) await ingest(m, false);
  loadPins(rid);
  if (reading(rid)) markRead(rid);
}

/* ---------- Modal ---------- */
const INFO = { room: null, draw: null };   // offenes Gruppen-Info (für Live-Updates von Name und Bild)
const PF = { id: null };   // Person, deren Profil gerade offen ist (für Live-Updates des Namens)
function openModal(build) {
  INFO.room = null; INFO.draw = null; PF.id = null; REQ.draw = null;
  const box = $('#box'); box.replaceChildren(); box.className = 'box'; box.scrollTop = 0;
  // Schließen-Knopf, der beim Scrollen oben stehen bleibt (bei hohen Sheets bleibt sonst kein abgedunkelter Rand zum Antippen)
  const bar = mk('div', 'mbar'), x = mk('button', 'icon pfx'); x.type = 'button'; x.title = 'Schließen'; x.setAttribute('aria-label', 'Schließen'); x.append(ico('close')); x.onclick = closeModal;
  bar.append(x); box.append(bar);
  build(box);
  $('#modal').classList.remove('hidden');
}
function closeModal() { INFO.room = null; INFO.draw = null; PF.id = null; REQ.draw = null; $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closePops(); document.querySelector('.lightbox')?.remove(); } });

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
// Alle Mitglieder (ohne mich), alphabetisch; einmal geladen und kurz gemerkt, damit Tippen in der Suche keine neue Abfrage braucht
const ALLU = { at: 0, ids: null, p: null };
async function allUsers() {
  if (ALLU.ids && Date.now() - ALLU.at < 60000) return ALLU.ids;
  ALLU.p ||= (async () => {
    const { data, error } = await S.sb.from('profiles').select('*').neq('id', S.me.id).order('username').range(0, 9999);
    if (!error) { (data || []).forEach(u => S.users.set(u.id, u)); ALLU.ids = (data || []).map(u => u.id); ALLU.at = Date.now(); }
    ALLU.p = null; return ALLU.ids;
  })();
  return ALLU.p;
}
function userSearch(parent, onPick, placeholder = 'Name suchen…') {
  const inp = mk('input'); inp.type = 'search'; inp.placeholder = placeholder; inp.autocomplete = 'off';
  const list = mk('div', 'ulist'); parent.append(inp, list);
  let t, ids = ALLU.ids;
  const draw = () => {
    const q = inp.value.trim().toLowerCase(); list.replaceChildren();
    if (!ids) return list.append(mk('p', null, ALLU.p ? 'Lädt…' : 'Liste konnte nicht geladen werden.'));
    const us = ids.map(id => S.users.get(id)).filter(u => u && u.id !== S.me.id && (!q || u.username.toLowerCase().includes(q)))
      .sort((a, b) => (q ? b.username.toLowerCase().startsWith(q) - a.username.toLowerCase().startsWith(q) : 0) || a.username.localeCompare(b.username, 'de', { sensitivity: 'base' }));
    const frag = document.createDocumentFragment();
    us.forEach(u => {
      const li = mk('div', 'li'); li.append(onlineDot(avatar(u, 'sm'), u.id)); const g = mk('div', 'grow'); g.append(mk('b', null, u.username)); if (u.status) g.append(mk('span', 'stat', u.status)); li.append(g);
      if (isOnline(u.id)) li.append(mk('span', 'online', '● online'));
      li.onclick = () => onPick(u); frag.append(li);
    });
    list.append(frag);
    if (!us.length) list.append(mk('p', null, 'Niemand gefunden.'));
  };
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 120); });
  draw();
  allUsers().then(r => { ids = r; if (inp.isConnected) draw(); });
  return inp;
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
    const li = mk('div', 'li'); li.append(groupAvatar(r.name, 'sm', r.avatar_path)); const g = mk('div', 'grow'); g.append(mk('b', null, r.name)); li.append(g);
    const b = mk('button', 'ghost', 'Beitreten'); li.append(b);
    b.onclick = async () => { const { error } = await S.sb.rpc('join_room', { p_room: r.id }); if (error) return toast(error.message); closeModal(); await loadRooms(); renderRooms(); openRoom(r.id); };
    body.append(li);
  });
}

/* Gruppe: Name und Bild (Admins dürfen ändern) */
const GAV = { room: null };   // Raum, für den gerade ein neues Gruppenbild gewählt wird
// Neue Raumdaten übernehmen (eigene Änderung oder Live-Update) und überall auffrischen
function applyRoomRow(row) {
  const r = row && S.rooms.get(row.id); if (!r) return;
  for (const k of ['name', 'avatar_path', 'is_public']) if (k in row) r[k] = row[k];
  renderRooms();
  if (S.active === r.id) { renderHeader(); }
  if (INFO.room === r.id && INFO.draw) INFO.draw();
}
function groupHead(r, box) {
  const head = mk('div', 'grphead'); box.append(head);
  let editing = false, draft = '';
  const draw = () => {
    const admin = r.role === 'admin';
    head.replaceChildren();
    const av = mk('div', 'grpav'), pic = groupAvatar(r.name, 'xl', r.avatar_path);
    if (r.avatar_path) makeClk(pic, () => lightbox(avatarUrl(r.avatar_path)));
    av.append(pic);
    if (admin) {
      const pen = mk('button', 'pen'); pen.append(ico('edit')); pen.type = 'button'; pen.title = 'Gruppenbild ändern'; pen.setAttribute('aria-label', 'Gruppenbild ändern');
      pen.onclick = () => { GAV.room = r.id; $('#file-gav').click(); };
      av.append(pen);
    }
    head.append(av);
    if (admin && r.avatar_path) {
      const rm = mk('button', 'ghost sm', 'Bild entfernen'); rm.type = 'button';
      rm.onclick = async () => {
        rm.disabled = true; const old = r.avatar_path;
        const { data, error } = await S.sb.rpc('update_group', { p_room: r.id, p_clear_avatar: true });
        rm.disabled = false; if (error) return toast(error.message);
        applyRoomRow(data); if (old) S.sb.storage.from('avatars').remove([old]); toast('Gruppenbild entfernt');
      };
      head.append(rm);
    }
    if (editing && admin) {
      const box2 = mk('div', 'grpedit');
      const inp = mk('input'); inp.type = 'text'; inp.maxLength = 40; inp.value = draft; inp.placeholder = 'Gruppenname'; inp.setAttribute('aria-label', 'Gruppenname');
      inp.oninput = () => { draft = inp.value; };
      const save = mk('button', 'gold', 'Speichern'); save.type = 'button';
      const cancel = mk('button', 'ghost', 'Abbrechen'); cancel.type = 'button';
      const doSave = async () => {
        const v = inp.value.trim();
        if (!v) return toast('Der Gruppenname darf nicht leer sein.');
        if (v === r.name) { editing = false; return draw(); }
        save.disabled = true;
        const { data, error } = await S.sb.rpc('update_group', { p_room: r.id, p_name: v });
        save.disabled = false; if (error) return toast(error.message);
        editing = false; applyRoomRow(data); draw(); toast('Gruppenname gespeichert');
      };
      save.onclick = doSave; cancel.onclick = () => { editing = false; draw(); };
      inp.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); doSave(); } };
      const row = mk('div', 'row'); row.append(save, cancel);
      box2.append(inp, row); head.append(box2);
      setTimeout(() => inp.focus(), 30);
    } else {
      const nm = mk('div', 'grpname'); nm.append(mk('h3', null, r.name || 'Gruppe'));
      if (admin) {
        const pen = mk('button', 'pen'); pen.append(ico('edit')); pen.type = 'button'; pen.title = 'Namen ändern'; pen.setAttribute('aria-label', 'Namen ändern');
        pen.onclick = () => { editing = true; draft = r.name || ''; draw(); };
        nm.append(pen);
      }
      head.append(nm);
    }
  };
  INFO.room = r.id; INFO.draw = draw; draw();
}
$('#file-gav').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const r = S.rooms.get(GAV.room); if (!r || r.role !== 'admin') return;
  try {
    toast('Bild wird hochgeladen…');
    const blob = await compress(f, 512, .85, true);
    const path = `groups/${r.id}/${Date.now()}.jpg`;   // Zeitstempel im Namen = neues Bild erscheint sofort überall (kein Cache)
    const { error: e1 } = await S.sb.storage.from('avatars').upload(path, blob, { contentType: 'image/jpeg' });
    if (e1) throw e1;
    const old = r.avatar_path;
    const { data, error: e2 } = await S.sb.rpc('update_group', { p_room: r.id, p_avatar_path: path });
    if (e2) { S.sb.storage.from('avatars').remove([path]); throw e2; }
    applyRoomRow(data); if (old) S.sb.storage.from('avatars').remove([old]);
    toast('Gruppenbild gespeichert');
  } catch (err) { toast('Hochladen fehlgeschlagen: ' + (err.message || err)); }
};

/* Profil ansehen */
async function openProfile(id) {
  const u = S.users.get(id) || await userOf(id);
  if (!u) return toast('Profil nicht gefunden.');
  closePops();
  const mine = id === S.me.id, r = S.rooms.get(S.active);
  openModal(box => {
    PF.id = id;
    const w = mk('div', 'pf'); box.append(w);
    const big = avatar(u, 'xl');
    if (u.avatar_path) makeClk(big, () => lightbox(avatarUrl(u.avatar_path)));
    if (!mine) onlineDot(big, id);
    const nameEl = mk('h3', 'pf-name', u.username); const pfb = featBadge(id); if (pfb) nameEl.append(pfb);
    if (mine) {
      const nm = mk('div', 'grpname pfn'), pen = mk('button', 'pen'); pen.type = 'button'; pen.append(ico('edit')); pen.title = 'Namen ändern'; pen.setAttribute('aria-label', 'Namen ändern');
      pen.onclick = () => openNameSheet(() => openProfile(id)); nm.append(nameEl, pen); w.append(big, nm);
    } else w.append(big, nameEl);
    if (u.status) w.append(mk('p', 'pf-status', u.status));
    const st = mine ? '' : seenText(id);
    if (st) w.append(mk('p', 'pf-meta' + (st === 'online' ? ' on' : ''), st === 'online' ? '● online' : st));
    if (u.created_at) w.append(mk('p', 'pf-meta', 'Dabei seit ' + new Date(u.created_at).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })));
    if (r && r.kind === 'group' && r.members.includes(id)) {
      const adm = r.roles.get(id) === 'admin';
      w.append(mk('span', adm ? 'badge-admin' : 'pf-meta', adm ? 'Admin' : 'Mitglied dieser Gruppe'));
    }
    if (mine) {
      const b = mk('button', 'ghost', 'Profil bearbeiten'); b.type = 'button'; b.onclick = () => $('#btn-set').click(); w.append(b);
    } else {
      const b = mk('button', 'gold', 'Nachricht schreiben'); b.type = 'button';
      b.onclick = async () => {
        b.disabled = true;
        const { data, error } = await S.sb.rpc('start_dm', { p_username: u.username });
        b.disabled = false; if (error) return toast(error.message);
        closeModal(); await loadRooms(); renderRooms(); openRoom(data);
      };
      const rp = mk('button', 'ghost danger lg-rep', 'Person melden'); rp.type = 'button'; rp.onclick = () => openReport('user', id, u.username);
      w.append(b, rp);
      if (S.priv) {
        const bl = S.priv.blocked.has(id), bb = mk('button', 'ghost danger lg-rep', bl ? 'Blockierung aufheben' : 'Blockieren'); bb.type = 'button';
        bb.onclick = async () => { if (bl) { if (await unblockUser(id)) openProfile(id); } else confirmBlock(u, () => openProfile(id)); };
        w.append(bb);
        if (bl) w.insertBefore(mk('p', 'pf-meta', 'Du hast diese Person blockiert.'), b);
      }
    }
    // Wochensieger (migration-32.sql): Banner, Krone und Abzeichen kommen aus awards.js dazu
    if (!CROWN.off) awardsModule().then(m => { if (PF.id === id && w.isConnected) m.decorate(CTX, w, u, mine, () => openProfile(id)); }).catch(() => {});
  });
}

/* Eigenen Anzeigenamen ändern (geprüft vom Server in set_username). Seit migration-36.sql mit Emoji, Leerzeichen und
   Sonderzeichen (2 bis 24 Zeichen); angemeldet wird mit dem getrennten Benutzernamen (login_names). Ohne die Migration
   gelten die alten Regeln. */
const OLD_NAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
const fnMissing = e => e && (e.code === 'PGRST202' || /could not find the function|schema cache/i.test(e.message || ''));
// Eigener Benutzername zum Anmelden: { name, changed_at }, null = migration-36.sql fehlt
let loginInfoP = null;
function loginInfo(force) {
  if (!loginInfoP || force) loginInfoP = S.sb.rpc('my_login_name').then(({ data, error }) => (error ? (fnMissing(error) ? null : undefined) : data), () => undefined);
  return loginInfoP;
}
function lockHours(t) {
  if (!t) return 0;
  const ms = new Date(t).getTime() + 864e5 - Date.now(); return ms > 0 ? Math.ceil(ms / 36e5) : 0;
}
const nameLockHours = () => lockHours(S.profile?.username_changed_at);
const hoursText = h => `${h} ${h === 1 ? 'Stunde' : 'Stunden'}`;
// Gemeinsames Blatt für Anzeigename und Benutzername: rules(v) → { name, error }, free(name) → Promise<bool|null>
function nameSheet({ title, intro, cur, max, count, lock, rules, sameHint, free, save, label, done, mono }) {
  openModal(box => {
    box.append(mk('h3', null, title));
    box.append(mk('p', null, intro));
    const inp = mk('input'); inp.type = 'text'; inp.value = cur; inp.maxLength = max; inp.autocomplete = 'off'; inp.spellcheck = false;
    if (mono) inp.autocapitalize = 'none';
    inp.setAttribute('autocorrect', 'off'); inp.setAttribute('aria-label', label); inp.setAttribute('aria-describedby', 'name-stat');
    const meta = mk('div', 'nmeta'), stat = mk('span', 'nstat'), cnt = mk('span', 'ncnt'); stat.id = 'name-stat'; stat.setAttribute('role', 'status'); meta.append(stat, cnt);
    const btns = mk('div', 'nbtns'), sv = mk('button', 'gold', 'Speichern'), cancel = mk('button', 'ghost', 'Abbrechen');
    sv.type = 'button'; cancel.type = 'button'; btns.append(sv, cancel);
    box.append(inp, meta, btns);
    let ok = false, seq = 0, timer = 0;
    const say = (t, cls) => { stat.textContent = t; stat.className = 'nstat' + (cls ? ' ' + cls : ''); };
    const check = () => {
      const { name: v, error } = rules(inp.value), my = ++seq; clearTimeout(timer); ok = false; sv.disabled = true; cnt.textContent = `${count(v)}/${count.max}`;
      const h = lock();
      if (h) return say(`Du kannst ihn erst in ${hoursText(h)} wieder ändern.`, 'bad');
      if (v === cur) return say(sameHint);
      if (!v) return say('');
      if (error) return say(error, 'bad');
      if (v.toLowerCase() === cur.toLowerCase()) { ok = true; sv.disabled = false; return say('Frei (nur die Schreibweise ändert sich).', 'good'); }
      say('Prüfe…');
      timer = setTimeout(async () => {
        const f = await free(v);
        if (my !== seq) return;   // inzwischen weitergetippt
        if (f == null) { ok = true; sv.disabled = false; return say('Prüfung gerade nicht möglich. Du kannst es trotzdem versuchen.', 'bad'); }
        if (f === false) return say('Schon vergeben.', 'bad');
        ok = true; sv.disabled = false; say('Frei.', 'good');
      }, 350);
    };
    inp.addEventListener('input', check);
    const doSave = async () => {
      if (!ok) return;
      const v = rules(inp.value).name; sv.disabled = true; say('Speichere…');
      const err = await save(v);
      if (err) { sv.disabled = false; return say(err, 'bad'); }
      done();
    };
    sv.onclick = doSave; cancel.onclick = done;
    inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); doSave(); } });
    check();
    if (matchMedia('(pointer:fine)').matches) { inp.focus(); inp.select(); }   // am Touch-Gerät nicht, sonst springt die Tastatur sofort auf
  });
}
async function openNameSheet(back) {
  const cur = S.profile.username, done = () => (back ? back() : closeModal());
  const free36 = (await loginInfo()) !== null;   // migration-36.sql da: Emoji, Leerzeichen und Sonderzeichen erlaubt
  const oldRules = v => { const name = v.trim(); return { name, error: name.length && name.length < 3 ? 'Mindestens 3 Zeichen.' : name && !OLD_NAME_RE.test(name) ? 'Nur Buchstaben, Zahlen, _ . und - (keine Leerzeichen oder Umlaute).' : null }; };
  const count = free36 ? nameLen : v => v.length; count.max = free36 ? 24 : 20;
  nameSheet({
    title: 'Name ändern', label: 'Neuer Name', cur, max: free36 ? 64 : 20, count, lock: nameLockHours, sameHint: 'Das ist dein aktueller Name.',
    intro: free36 ? 'So sehen dich alle anderen. 2 bis 24 Zeichen, gern mit Emoji 🔥, Leerzeichen und Sonderzeichen (nur kein @). Der Name kann einmal alle 24 Stunden geändert werden. Angemeldet wirst du weiter mit deinem Benutzernamen.'
      : 'So sehen dich alle anderen. 3 bis 20 Zeichen: Buchstaben, Zahlen, _ . und -. Der Name kann einmal alle 24 Stunden geändert werden.',
    rules: free36 ? cleanName : oldRules,
    free: async v => { const { data, error } = await S.sb.rpc('username_free', { p: v }); return error ? null : data; },
    save: async v => {
      const { data, error } = await S.sb.rpc('set_username', { p_name: v });
      if (error) return fnMissing(error) ? 'Namen ändern ist noch nicht eingerichtet (migration-5.sql im Supabase SQL Editor ausführen).' : (error.message || 'Speichern fehlgeschlagen.');
      S.users.set(S.me.id, { ...S.users.get(S.me.id), ...(data || { username: v }) }); S.profile = S.users.get(S.me.id);
      refreshUserViews(S.me.id); toast('Name geändert');
    },
    done,
  });
}
// Benutzername zum Anmelden ändern (migration-36.sql)
async function openLoginNameSheet(back) {
  const li = await loginInfo(true); if (!li) return toast('Das geht erst mit migration-36.sql.');
  const done = () => (back ? back() : closeModal()), count = v => v.length; count.max = 20;
  nameSheet({
    title: 'Benutzername ändern', label: 'Neuer Benutzername', cur: li.name, max: 20, count, mono: true,
    lock: () => lockHours(li.changed_at), sameHint: 'Das ist dein aktueller Benutzername.',
    intro: 'Damit meldest du dich an. Andere sehen ihn nicht. 3 bis 20 Zeichen: Buchstaben, Zahlen, _ . und - (keine Leerzeichen, Umlaute oder Emoji). Einmal alle 24 Stunden änderbar.',
    rules: v => { const name = v.trim(); return { name, error: name.length && name.length < 3 ? 'Mindestens 3 Zeichen.' : name && !LOGIN_RE.test(name) ? 'Nur Buchstaben, Zahlen, _ . und - (keine Leerzeichen, Umlaute oder Emoji).' : null }; },
    free: async v => { const { data, error } = await S.sb.rpc('login_name_free', { p: v }); if (error) return null; return data || v.toLowerCase() === S.profile.username.toLowerCase(); },   // der eigene Anzeigename zählt nicht
    save: async v => {
      const { error } = await S.sb.rpc('set_login_name', { p_name: v });
      if (error) return error.message || 'Speichern fehlgeschlagen.';
      loginInfo(true); toast(`Ab jetzt meldest du dich mit „${v}“ an.`);
    },
    done,
  });
}

/* Geteilte Medien (media.js wird erst beim Öffnen geladen) */
function openMediaView(tab) {
  if (!S.active) return;
  closeModal(); closePops();
  import('./media.js').then(mod => mod.openMedia(CTX, S.active, tab)).catch(e => toast('Medien konnten nicht geladen werden: ' + (e.message || e)));
}
$('#btn-media').onclick = () => openMediaView('photos');

/* Info */
$('#btn-info').onclick = openInfo;
function openInfo() {
  const r = S.rooms.get(S.active); if (!r) return;
  openModal(box => {
    if (r.kind === 'dm') box.append(mk('h3', null, roomTitle(r))); else groupHead(r, box);
    const md = mk('div', 'li mg-entry'); md.setAttribute('role', 'button'); md.tabIndex = 0;
    const mt = mk('div', 'grow'); mt.append(mk('b', null, 'Medien, Links und Sprachnachrichten'));
    md.append(ico('image'), mt, ico('chev')); md.onclick = () => openMediaView('photos');
    md.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openMediaView('photos'); } };
    box.append(md);
    if (S.priv && !r.req) box.append(muteRow(r, openInfo));
    if (r.kind === 'dm') {
      const o = otherOf(r); const li = mk('div', 'li'); li.append(avatar(o, 'sm'));
      const g = mk('div', 'grow'); g.append(mk('b', null, o?.username || '?')); if (o?.status) g.append(mk('span', 'stat', o.status));
      const st = seenText(o?.id); onlineDot(li.firstChild, o?.id);
      li.append(g, mk('span', st === 'online' ? 'online' : 'seen', st === 'online' ? '● online' : st || 'offline')); box.append(li);
      if (o) li.onclick = () => openProfile(o.id);
      if (o && S.priv) {
        const bl = S.priv.blocked.has(o.id), b = mk('button', 'ghost danger leave', bl ? `${o.username} entsperren` : `${o.username} blockieren`); b.type = 'button';
        b.onclick = async () => { if (bl) { if (await unblockUser(o.id)) openInfo(); } else confirmBlock(o, openInfo); };
        box.append(b);
      }
      return;
    }
    box.append(mk('p', null, r.is_public ? 'Öffentliche Gruppe' : 'Private Gruppe'));
    box.append(mk('h4', null, `Mitglieder (${r.members.length})`));
    r.members.forEach(id => {
      const u = S.users.get(id); const li = mk('div', 'li'); li.style.cursor = 'default'; li.append(onlineDot(avatar(u, 'sm'), id));
      const g = mk('div', 'grow'); const nm = mk('b', null, (u?.username || '?') + (id === S.me.id ? ' (du)' : ''));
      const mfb = featBadge(id); if (mfb) nm.append(mfb);
      if (r.roles.get(id) === 'admin') nm.append(mk('span', 'badge-admin', 'Admin'));
      g.append(nm); if (u?.status) g.append(mk('span', 'stat', u.status)); li.append(g);
      makeClk(li.firstChild, () => openProfile(id)); makeClk(g, () => openProfile(id));   // Avatar und Name öffnen das Profil
      if (isOnline(id)) li.append(mk('span', 'online', '● online'));
      else if (id !== S.me.id && S.seen.has(id)) g.append(mk('span', 'stat seen', seenText(id)));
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
      bannerRow(li, id);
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
    const leave = mk('button', 'ghost danger leave', 'Gruppe verlassen');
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
  const group = title => { if (title) box.append(mk('h4', null, title)); const g = mk('div', 'sgrp'); box.append(g); return g; };
  const row = (g, label, ctrl, sub, cls) => {
    const r = mk('div', 'srow' + (cls ? ' ' + cls : '')), t = mk('div', 'grow'); t.append(mk('span', null, label)); if (sub) t.append(mk('small', null, sub));
    r.append(t); if (ctrl) r.append(ctrl); g.append(r); return r;
  };
  const toggle = (on, fn, disabled) => {
    const b = mk('button', 'sw'); b.type = 'button'; b.setAttribute('role', 'switch'); b.append(mk('span', 'knob')); b.disabled = !!disabled;
    const set = v => { b.classList.toggle('on', !!v); b.setAttribute('aria-checked', v ? 'true' : 'false'); };
    set(on); b.onclick = () => fn(set); return b;
  };
  const seg = (opts, cur, fn) => {
    const s2 = mk('div', 'tabs'); s2.style.gridTemplateColumns = `repeat(${opts.length},1fr)`;
    const bs = opts.map(([k, t]) => { const b = mk('button', k === cur ? 'on' : '', t); b.type = 'button'; b.onclick = () => { bs.forEach((x, i) => x.classList.toggle('on', opts[i][0] === k)); fn(k); }; s2.append(b); return b; });
    return s2;
  };

  const g1 = group('Profil');
  const pr = mk('div', 'srow'); pr.append(avatar(S.profile)); const pg = mk('div', 'grow'); pg.append(mk('b', null, S.profile.username)); pr.append(pg);
  const pb = mk('button', 'ghost', 'Bild ändern'); pb.type = 'button'; pb.onclick = () => $('#file-av').click(); pr.append(pb); g1.append(pr);
  const penN = mk('button', 'pen'); penN.type = 'button'; penN.append(ico('edit')); penN.title = 'Namen ändern'; penN.setAttribute('aria-label', 'Namen ändern');
  penN.onclick = () => openNameSheet(() => $('#btn-set').click());
  const lockH = nameLockHours();
  row(g1, 'Name', penN, S.profile.username + (lockH ? ` · änderbar in ${hoursText(lockH)}` : ''));
  if (!CROWN.off) {
    const ab = mk('button', 'ghost', 'Öffnen'); ab.type = 'button';
    ab.onclick = () => awardsModule().then(m => m.openPrefs(CTX, () => $('#btn-set').click())).catch(e => toast('Konnte nicht geladen werden: ' + (e.message || e)));
    row(g1, '🏆 Meine Belohnungen', ab, 'Banner, Krone und Abzeichen aus den Wochensiegen');
  }
  const sr = mk('div', 'srow');
  const st = mk('input'); st.type = 'text'; st.maxLength = 60; st.placeholder = 'Dein Status, z. B. Lerne gerade'; st.value = S.profile.status || ''; st.setAttribute('aria-label', 'Status');
  const stb = mk('button', 'ghost', 'Speichern'); stb.type = 'button';
  stb.onclick = async () => {
    const v = st.value.trim() || null;
    const { error } = await S.sb.from('profiles').update({ status: v }).eq('id', S.me.id);
    if (error) return toast('Speichern fehlgeschlagen');
    S.profile.status = v; renderMe(); toast('Status gespeichert');
  };
  sr.append(st, stb); g1.append(sr);

  const gp = group('Privatsphäre');
  row(gp, 'Online-Status zeigen', toggle(!S.hideOnline, async set => {
    const hide = !S.hideOnline; set(!hide);
    const err = await setHideOnline(hide);
    if (err) toast(err); else toast(hide ? 'Andere sehen nicht mehr, wann du online bist' : 'Andere sehen wieder, wann du online bist');
  }), 'Andere sehen, ob du gerade online bist und wann zuletzt. Ausgeschaltet wird beides nicht gezeigt und nichts gespeichert.');
  if (S.priv) {
    const rp = row(gp, 'Wer darf mich anschreiben?', null, POLICY_TEXT[S.priv.policy], 'stack pol-row');
    rp.append(seg([['all', 'Alle'], ['contacts', 'Kontakte'], ['none', 'Niemand']], S.priv.policy, async k => {
      const before = S.priv.policy; S.priv.policy = k; rp.querySelector('small').textContent = POLICY_TEXT[k];
      const { error } = await S.sb.rpc('set_dm_policy', { p_policy: k });
      if (error) { S.priv.policy = before; toast('Speichern fehlgeschlagen: ' + error.message); $('#btn-set').click(); }
    }));
    const n = S.priv.blocked.size;
    const br = row(gp, 'Blockierte Personen', ico('chev'), n ? `${n} ${n === 1 ? 'Person' : 'Personen'}` : 'Niemand', 'clk');
    br.setAttribute('role', 'button'); br.tabIndex = 0;
    br.onclick = openBlockedList; br.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openBlockedList(); } };
  } else if (S.siteAdmin) row(gp, 'Chat-Anfragen und Blockieren', null, 'Noch nicht eingerichtet: migration-24.sql im Supabase SQL Editor ausführen.');

  const g2 = group('Aussehen');
  const r1 = row(g2, 'Design', null, null, 'stack');
  r1.append(seg([['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']], S.theme, k => { S.theme = k; lsSet('theme', k); applyAppearance(); }));
  const r2 = row(g2, 'Akzentfarbe', null, null, 'stack');
  const sw = mk('div', 'swatches'); sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Akzentfarbe');
  ACCENTS.forEach(([k, name, c]) => {
    const b = mk('button', 'swatch' + (S.accent === k ? ' on' : '')); b.type = 'button'; b.title = name; b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(S.accent === k));
    b.style.setProperty('--c', c); b.dataset.c = c; const i = mk('i'); i.append(ico('check')); b.append(i);
    b.onclick = () => { S.accent = k; lsSet('accent', k); applyAppearance(); sw.querySelectorAll('.swatch').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); };
    sw.append(b);
  });
  r2.append(sw);

  if (S.siteAdmin) {
    const ga = group('Admin');
    const ar = row(ga, 'Admin-Bereich', ico('chev'), 'Statistiken, Gruppen, Nutzer, Moderation', 'clk adm-entry');
    ar.setAttribute('role', 'button'); ar.tabIndex = 0;
    ar.onclick = openAdminArea; ar.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openAdminArea(); } };
  }

  const g3 = group('Mitteilungen');
  row(g3, 'Ton bei neuer Nachricht', toggle(S.sound, set => { S.sound = !S.sound; lsSet('sound', S.sound ? '1' : '0'); set(S.sound); if (S.sound) beep(); }));
  const hasN = 'Notification' in window;
  row(g3, 'Hinweise bei neuen Nachrichten', toggle(hasN && S.notif && Notification.permission === 'granted', async set => {
    if (!hasN) return toast('Hier nicht möglich. Installiere die App über Teilen → Zum Home-Bildschirm.');
    if (S.notif) { S.notif = false; lsSet('notif', '0'); set(false); pushUnsubscribe(false); return; }
    const perm = await Notification.requestPermission();
    S.notif = perm === 'granted'; lsSet('notif', S.notif ? '1' : '0'); set(S.notif);
    if (!S.notif) return toast('Hinweise sind in den Geräte-Einstellungen blockiert.');
    if (!pushSupported()) return toast(pushConfigured ? 'Push wird hier nicht unterstützt. Hinweise gibt es nur bei geöffneter App.' : 'Push ist noch nicht eingerichtet. Hinweise gibt es nur bei geöffneter App.');
    try { await pushSubscribe(); toast('Push-Nachrichten sind aktiv'); }
    catch (err) { toast('Push konnte nicht eingerichtet werden: ' + (err.message || err)); }
  }, !hasN), hasN ? 'Auch bei geschlossener App' : 'Nicht verfügbar. Installiere die App über Teilen → Zum Home-Bildschirm.');
  const vr = row(g3, 'Videos', ico('chev'), 'Likes, Kommentare, Follower und neue Videos', 'clk');
  vr.setAttribute('role', 'button'); vr.tabIndex = 0;
  const openVp = () => videosModule().then(mod => mod.openPrefs(videoCtx())).catch(e => toast('Videos konnten nicht geladen werden: ' + (e.message || e)));
  vr.onclick = openVp; vr.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openVp(); } };

  const tl = tourList().filter(t => t.title);
  if (tl.length) {
    const gt = group('Einführungen');
    tl.forEach(t => {
      const tr = row(gt, t.title, ico('chev'), 'Nochmal ansehen', 'clk'); tr.setAttribute('role', 'button'); tr.tabIndex = 0;
      const play = () => { closeModal(); startTour(t.id, { replay: true }); };
      tr.onclick = play; tr.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); play(); } };
    });
  }

  const gl = group('Rechtliches und Daten');
  [['agb', 'Nutzungsbedingungen'], ['datenschutz', 'Datenschutzerklärung'], ['impressum', 'Impressum'], ['jugendschutz', 'Jugendschutz und Hilfe']].forEach(([k, t]) => {
    const lr = row(gl, t, ico('chev'), null, 'clk'); lr.setAttribute('role', 'button'); lr.tabIndex = 0;
    lr.onclick = () => openLegal(k); lr.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openLegal(k); } };
  });
  const dlb = mk('button', 'ghost', 'Herunterladen'); dlb.type = 'button'; dlb.onclick = downloadMyData;
  row(gl, 'Meine Daten', dlb, 'Alles, was zu deinem Konto gespeichert ist (JSON-Datei)');
  const delb = mk('button', 'ghost danger', 'Löschen'); delb.type = 'button'; delb.onclick = () => S.siteAdmin ? toast('Site-Admins können ihr Konto nicht selbst löschen.') : openDelete();
  row(gl, 'Konto löschen', delb, 'Konto und alle deine Inhalte endgültig');
  if (S.siteAdmin && placeholdersOpen()) box.append(mk('p', 'hint bad', 'Admin-Hinweis: Im Impressum fehlen noch Name, Anschrift oder E-Mail (config.js → BETREIBER).'));

  const g4 = group('Konto');
  const dice = mk('button', 'ghost', 'Neu würfeln'); dice.type = 'button';
  dice.onclick = async () => {
    const c = Math.floor(Math.random() * 360);
    const { error } = await S.sb.from('profiles').update({ color: c }).eq('id', S.me.id);
    if (!error) { S.profile.color = c; renderMe(); renderRooms(); if (S.active) renderMsgs(); }
  };
  row(g4, 'Avatar-Farbe', dice);
  // Benutzername zum Anmelden (migration-36.sql): getrennt vom Anzeigenamen, sieht sonst niemand
  const lnb = mk('button', 'ghost', 'Ändern'); lnb.type = 'button'; lnb.disabled = true;
  const lnr = row(g4, 'Benutzername', lnb, 'Zum Anmelden');
  lnr.classList.add('ln-row');
  loginInfo(true).then(li => {
    if (!li) { lnr.remove(); return; }   // migration-36.sql fehlt: Anmelden mit dem Anzeigenamen wie bisher
    const h = lockHours(li.changed_at);
    lnr.querySelector('small').textContent = `${li.name} · zum Anmelden, sieht sonst niemand` + (h ? ` · änderbar in ${hoursText(h)}` : '');
    lnb.disabled = false; lnb.onclick = () => openLoginNameSheet(() => $('#btn-set').click());
  });
  const pwb = mk('button', 'ghost', 'Ändern'); pwb.type = 'button'; pwb.onclick = openChangePassword;
  row(g4, 'Passwort', pwb, 'Angemeldet wird mit Benutzername und Passwort');
  const rcb = mk('button', 'ghost', 'Erstellen'); rcb.type = 'button'; rcb.disabled = true;
  const rcr = row(g4, 'Wiederherstellungscode', rcb, 'Damit setzt du selbst ein neues Passwort, falls du es vergisst');
  hasRecoveryCode().then(has => {
    if (has == null) { rcr.remove(); return; }   // migration-23.sql fehlt
    rcb.disabled = false; rcb.textContent = has ? 'Neu erstellen' : 'Erstellen';
    rcr.querySelector('small').textContent = has ? 'Vorhanden. Ein neuer Code macht den alten ungültig.' : 'Noch keiner. Damit setzt du selbst ein neues Passwort, falls du es vergisst.';
    rcb.onclick = () => newRecoveryCode(has);
  });
  const out = mk('button', 'ghost danger', 'Abmelden'); out.type = 'button';
  out.onclick = async () => { await pushUnsubscribe(true); await S.sb.auth.signOut(); };
  row(g4, `Angemeldet als ${S.profile.username}`, out);
  box.append(mk('p', 'hint', 'Tipp: Auf dem iPad in Safari auf Teilen → „Zum Home-Bildschirm“, dann läuft der Chat wie eine App.'));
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
