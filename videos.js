// Videos-Tab: kurze Videos der Nutzer im Vollbild-Feed (hochwischen fürs nächste Video).
// Wird von app.js erst geladen, wenn der Tab "Videos" geöffnet wird.
// Sicherheit hängt NICHT an diesem Code: Grenzen, Sperren und Rechte prüft die Datenbank (migration-9.sql, migration-25.sql).
//
// Link-Videos (YouTube, TikTok, Instagram, Vimeo, migration-25.sql): nur Link und Vorschaubild sind gespeichert, abgespielt
// wird im offiziellen Player der Plattform (iframe). Nur das gerade sichtbare Video hat einen Player (Akku, Datenverkehr).
//
// Datenverkehr sparen (Gratis-Plan): Jede Datei wird pro Gerät nur einmal geladen und im Cache API
// zwischengespeichert (vid-media-v1, vid-poster-v1). Es wird nur das aktuelle und das nächste Video geladen.

import { SOURCES, parseVideoLink, thumbFor, embedUrl, playerMessage, controllable, feedScore, tiktokEvent, tiktokError } from './video-links.js';

let C = null;      // Kontext aus app.js
let V = null;      // Zustand des Tabs
let pendingId = null;   // Video aus einem geteilten Link (#video=<id>)

const LIM = { sec: 30, bytes: 15 * 1024 * 1024, totalMB: 500, desc: 150, comment: 500 };
const SMALL_ENOUGH = 4 * 1024 * 1024;     // kleine MP4 werden nicht neu kodiert
const MEDIA_CACHE = 'vid-media-v1', MEDIA_MAX = 40;
const POSTER_CACHE = 'vid-poster-v1', POSTER_MAX = 150;
const SEEN_KEY = 'vid-seen', SEEN_MAX = 600;

/* ---------- Symbole ---------- */
const VICONS = {
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
  comment: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  sound: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  back: '<polyline points="15 18 9 12 15 6"/>',
  send: '<line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  film: '<rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
  camera: '<path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  external: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  play: '<polygon points="7 4 20 12 7 20 7 4" fill="currentColor"/>',
};
function vico(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'ico i-' + name);
  s.innerHTML = VICONS[name] || ''; return s;
}
function vbtn(cls, icon, label, fn) {
  const b = C.mk('button', cls); b.type = 'button'; b.title = label; b.setAttribute('aria-label', label);
  if (icon) b.append(vico(icon));
  if (fn) b.onclick = e => { e.stopPropagation(); fn(e); };
  return b;
}

/* ---------- Hilfen ---------- */
const lsGet = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const nf = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
const cnt = n => nf.format(Number(n) || 0);
const errText = e => String(e?.message || e || 'Fehler');
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function fmtRel(t) {
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  if (s < 7 * 86400) return `vor ${Math.floor(s / 86400)} T.`;
  return new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}
function fail(e, what) {
  if (C.isBanError(e)) { C.setBanned(true); return C.toast('Dein Konto ist gesperrt'); }
  C.toast(what + ': ' + errText(e));
}
function bannedStop() { if (C.isBanned()) { C.toast('Dein Konto ist gesperrt'); return true; } return false; }
function loadSeen() { try { return new Set(JSON.parse(lsGet(SEEN_KEY, '[]'))); } catch { return new Set(); } }
function markSeen(id) {
  if (V.seen.has(id)) return;
  V.seen.add(id);
  lsSet(SEEN_KEY, JSON.stringify([...V.seen].slice(-SEEN_MAX)));
}

/* ---------- Dateien laden (einmal pro Gerät, danach aus dem Cache) ---------- */
const urlMemo = new Map();    // Pfad → Promise<blob-URL>
async function cachedUrl(path, cacheName, max, keep) {
  if (urlMemo.has(path)) { const p = urlMemo.get(path); urlMemo.delete(path); urlMemo.set(path, p); return p; }
  const p = (async () => {
    const key = new URL('./__vid/' + path, location.href).href;
    let cache = null, res = null;
    try { cache = await caches.open(cacheName); res = await cache.match(key); } catch {}
    let blob;
    if (res) blob = await res.blob();
    else {
      const { data, error } = await C.sb.storage.from('videos').createSignedUrl(path, 600);
      if (error) throw error;
      const r = await fetch(data.signedUrl);
      if (!r.ok) throw new Error('Laden fehlgeschlagen (' + r.status + ')');
      blob = await r.blob();
      if (cache) {
        try {
          await cache.put(key, new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }));
          const keys = await cache.keys();
          for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
        } catch {}   // Speicher voll: dann eben ohne Cache
      }
    }
    return URL.createObjectURL(blob);
  })();
  urlMemo.set(path, p);
  p.catch(() => urlMemo.delete(path));
  // Alte Video-URLs freigeben (Arbeitsspeicher), Vorschaubilder bleiben
  const vids = [...urlMemo.keys()].filter(k => !/\.jpg$/i.test(k));
  for (const k of vids.slice(0, Math.max(0, vids.length - keep))) {
    if (document.querySelector(`video[data-path="${CSS.escape(k)}"]`)) continue;
    const old = urlMemo.get(k); urlMemo.delete(k); old.then(u => URL.revokeObjectURL(u), () => {});
  }
  return p;
}
const videoUrl = path => cachedUrl(path, MEDIA_CACHE, MEDIA_MAX, 4);
const posterUrl = path => cachedUrl(path, POSTER_CACHE, POSTER_MAX, 4);

/* ---------- Start ---------- */
// Eigenes Stylesheet erst mit dem Tab laden
let cssP = null;
function loadCss() {
  if (cssP) return cssP;
  cssP = new Promise(res => {
    if (document.querySelector('link[href="videos.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'videos.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

export async function show(ctx, root) {
  C = ctx;
  await loadCss();
  if (!V || V.root !== root) init(root);
  V.visible = true;
  if (!V.loaded || Date.now() - V.loadedAt > 5 * 60e3) load();
  else { currentFeed()?.resume(); refreshCounts(); }
}
async function ensure(ctx, root) {
  C = ctx;
  await loadCss();
  if (!V || V.root !== root) { init(root); V.visible = false; }
}
// Aus dem Chat: Video-Link (YouTube usw.) in den Feed posten
export async function postLink(ctx, root, url) {
  await ensure(ctx, root);
  if (!V.loaded) await load();
  openLinkPost(url);
}
// Mitteilungen (Glocke), z. B. aus einer Push-Mitteilung (#videos=notifs)
export async function openNotifications(ctx, root) {
  await show(ctx, root);
  openNotifs();
}
// Einstellungen → Mitteilungen → Videos
export async function openPrefs(ctx) {
  C = ctx;
  await loadCss();
  prefsSheet();
}
export function hide() {
  if (!V) return;
  V.visible = false;
  V.main?.pause(); V.player?.pause();
}
// Link "#video=<id>": dieses Video zuerst zeigen
export async function openVideo(ctx, root, id) {
  pendingId = id;
  await show(ctx, root);
  if (V.loaded) { pendingId = null; jumpTo(id); }
}

function init(root) {
  V = {
    root, mode: 'feed', all: new Map(), order: [], seen: loadSeen(), muted: lsGet('vid-sound', '0') !== '1',   // Ton-Wunsch wird gemerkt
    loaded: false, loadedAt: 0, visible: true, main: null, player: null,
    ext: null, following: new Set(), counts: { new_videos: 0, activity: 0 },
  };
  root.replaceChildren();
  root.classList.add('vid-root');
  const head = C.mk('header', 'vf-head');
  const seg = C.mk('div', 'vf-seg'); seg.setAttribute('role', 'tablist');
  V.segBtns = [['feed', 'Für dich'], ['follow', 'Folge ich'], ['mine', 'Ich']].map(([k, t]) => {
    const b = C.mk('button', '', t); b.type = 'button'; b.dataset.k = k; b.setAttribute('role', 'tab');
    if (k === 'follow') { V.followDot = C.mk('b', 'vf-dot hidden'); b.append(V.followDot); }
    b.onclick = () => setMode(k === 'mine' && V.mode === 'saved' ? 'saved' : k); seg.append(b); return b;
  });
  const up = vbtn('vf-up', 'plus', 'Video hinzufügen', openAdd);
  const bell = vbtn('vf-bell', 'bell', 'Mitteilungen', openNotifs);
  V.bellBadge = C.mk('b', 'vf-badge hidden'); bell.append(V.bellBadge);
  head.append(bell, seg, up);
  V.body = C.mk('div', 'vf-body');
  root.append(head, V.body);
  document.addEventListener('visibilitychange', () => { if (!V?.visible) return; if (document.hidden) currentFeed()?.pause(); else currentFeed()?.resume(); });
  document.addEventListener('keydown', e => {
    if (!V?.visible || !document.getElementById('modal')?.classList.contains('hidden') || /input|textarea/i.test(e.target?.tagName || '')) return;
    const f = currentFeed(); if (!f) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); f.step(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); f.step(-1); }
    else if (e.key === 'm') toggleMute();
  });
  setMode('feed', true);
}
const isFeedMode = k => k === 'feed' || k === 'follow';
// Tippen statt Wischen: kaum bewegt und kurz
const TAP_MOVE = 10, TAP_MS = 500;
// TikTok: „play“ wiederholen (ms nach onPlayerReady), aufgeben nach TT_GIVEUP; ohne onPlayerReady nach TT_NOREADY
const TT_RETRY = [1200, 3500], TT_GIVEUP = 8000, TT_NOREADY = 10000;
// Einmaliger Hinweis beim ersten TikTok: TikTok fragt in der EU im Player nach Cookies
function ttTip() {
  if (lsGet('vid-tt-tip', '') === '1') return;
  lsSet('vid-tt-tip', '1');
  setTimeout(() => C.toast('Cookie-Frage von TikTok im Video? ⋯ → Im TikTok-Player bedienen'), 1500);
}
const isTap = (d, e) => Math.hypot(e.clientX - d.x, e.clientY - d.y) < TAP_MOVE && Date.now() - d.at < TAP_MS;
const currentFeed = () => V.player || (isFeedMode(V.mode) ? V.main : null);

async function load() {
  const first = !V.loaded;
  if (first) V.body.replaceChildren(C.mk('p', 'vf-note', 'Lade Videos…'));
  const [{ data, error }] = await Promise.all([C.sb.rpc('video_feed', {}), loadFollowing(), refreshCounts()]);
  if (error) {
    if (first) { const p = C.mk('div', 'vf-empty'); p.append(C.mk('p', null, 'Videos konnten nicht geladen werden.'), C.mk('small', null, errText(error))); const b = C.mk('button', 'ghost', 'Nochmal versuchen'); b.type = 'button'; b.onclick = load; p.append(b); V.body.replaceChildren(p); }
    return;
  }
  const ids = new Set();
  if (data?.length) V.ext = 'kind' in data[0];
  for (const v of data || []) { ids.add(v.id); V.all.set(v.id, Object.assign(V.all.get(v.id) || {}, v, { following: v.following ?? V.following.has(v.user_id) })); }
  for (const id of [...V.all.keys()]) if (!ids.has(id)) V.all.delete(id);
  // Reihenfolge "Für dich": ungesehene zuerst, darin beliebte und neue Videos vorn (Likes, Kommentare, Alter, gefolgt).
  // Bei erneutem Laden bleibt die bisherige Reihenfolge, neue Videos kommen direkt hinter das aktuelle
  // (keine Wiederholung in einer Sitzung). Gesehenes merkt sich das Gerät (vid-seen); der Feed ist nie leer.
  const fresh = [...ids].filter(id => !V.order.includes(id));
  const unseen = rank(fresh.filter(id => !V.seen.has(id))), seen = rank(fresh.filter(id => V.seen.has(id)));
  if (!V.order.length) V.order = [...unseen, ...seen];
  else {
    V.order = V.order.filter(id => ids.has(id));
    const at = V.main && V.mode === 'feed' ? V.main.index() + 1 : 0;
    V.order.splice(at, 0, ...unseen); V.order.push(...seen);
  }
  const want = pendingId; pendingId = null;
  if (want && ids.has(want)) V.order = [want, ...V.order.filter(id => id !== want)];
  V.loaded = true; V.loadedAt = Date.now();
  // Profile vorladen (Namen und Bilder)
  await Promise.all([...new Set((data || []).map(v => v.user_id))].map(u => C.userOf(u).catch(() => null)));
  if (want) { if (ids.has(want)) { closePlayer(); setMode('feed', true); return; } C.toast('Dieses Video gibt es nicht mehr'); }
  setMode(V.mode, true);
}
function jumpTo(id) {
  if (!V.all.has(id)) return C.toast('Dieses Video gibt es nicht mehr');
  V.order = [id, ...V.order.filter(x => x !== id)];
  closePlayer(); setMode('feed', true);
}
function rank(ids) {
  const now = Date.now(), sc = new Map();
  for (const id of ids) {
    const v = V.all.get(id);
    sc.set(id, feedScore({ likes: v.like_count, comments: v.comment_count, ageH: (now - new Date(v.created_at).getTime()) / 36e5, following: v.following })
      * (0.85 + Math.random() * 0.3));   // etwas Abwechslung bei ähnlichen Werten
  }
  return ids.sort((a, b) => sc.get(b) - sc.get(a));
}
// Wem folge ich? (migration-25.sql; ohne sie bleibt die Liste leer)
async function loadFollowing() {
  const { data, error } = await C.sb.from('follows').select('followee_id').eq('follower_id', C.me.id);
  if (error) return;
  V.following = new Set((data || []).map(r => r.followee_id));
}
// Rote Zahlen: Glocke (Likes, Kommentare, Follower) und "Folge ich" (neue Videos). Summe auch am Videos-Tab.
async function refreshCounts() {
  if (!V) return;
  const { data, error } = await C.sb.rpc('video_badge', {});
  if (error) { if (V.ext == null) V.ext = false; return; }
  V.ext = true;
  V.counts = { new_videos: Number(data?.new_videos) || 0, activity: Number(data?.activity) || 0 };
  paintCounts();
}
function paintCounts() {
  const n = V.counts.activity, f = V.counts.new_videos;
  V.bellBadge.textContent = n > 99 ? '99+' : String(n); V.bellBadge.classList.toggle('hidden', !n);
  V.followDot.textContent = f > 99 ? '99+' : String(f); V.followDot.classList.toggle('hidden', !f);
  C.setVidBadge?.(n + f);
}

function setMode(k, force) {
  if (V.mode === k && !force) { if (isFeedMode(k)) V.main?.resume(); return; }
  V.mode = k;
  V.root.dataset.mode = isFeedMode(k) ? 'feed' : k;
  const seg = k === 'saved' ? 'mine' : k;
  V.segBtns.forEach(b => { const on = b.dataset.k === seg; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  V.main?.destroy(); V.main = null;
  closePlayer();
  V.body.replaceChildren();
  if (!V.loaded) return;
  if (k === 'feed') {
    if (!V.order.length) return V.body.append(emptyState('Noch keine Videos', 'Füge das erste hinzu: Tippe oben rechts auf +. Ein Link von YouTube Shorts oder TikTok geht am schnellsten.', true));
    V.main = createFeed(V.body, V.order, 0, { endCard: true });
  } else if (k === 'follow') drawFollow();
  else drawGrid(k);
}
/* ---------- Folge ich ---------- */
function drawFollow() {
  if (V.ext === false) { V.root.dataset.mode = 'follow'; return V.body.append(emptyState('Folgen ist noch nicht eingerichtet', 'Der Admin muss dafür migration-25.sql ausführen.')); }
  if (V.counts.new_videos) {
    C.sb.rpc('video_notifs_read', { p_kinds: ['new_video'] }).then(() => { V.counts.new_videos = 0; paintCounts(); }, () => {});
  }
  const ids = [...V.all.values()].filter(v => V.following.has(v.user_id)).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(v => v.id);
  if (ids.length) {
    // ungesehene zuerst, jeweils neueste vorn
    const order = [...ids.filter(id => !V.seen.has(id)), ...ids.filter(id => V.seen.has(id))];
    V.main = createFeed(V.body, order, 0, { endCard: true, follow: true });
    return;
  }
  // Noch niemandem gefolgt (oder keine Videos): Vorschläge (helle/dunkle Ansicht wie das Raster, nicht der schwarze Feed)
  V.root.dataset.mode = 'follow';
  const wrap = C.mk('div', 'vg-wrap vfo-wrap');
  wrap.append(emptyState(V.following.size ? 'Noch keine Videos' : 'Du folgst noch niemandem',
    V.following.size ? 'Die Leute, denen du folgst, haben noch nichts gepostet.' : 'Folge Leuten, dann siehst du ihre Videos hier zuerst und bekommst eine Mitteilung bei neuen Videos.'));
  const authors = new Map();
  V.all.forEach(v => { if (v.user_id !== C.me.id) authors.set(v.user_id, (authors.get(v.user_id) || 0) + 1 + Number(v.like_count || 0)); });
  const list = [...authors.entries()].filter(([u]) => !V.following.has(u)).sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (list.length) {
    wrap.append(C.mk('h4', 'vfo-h', 'Vorschläge'));
    const ul = C.mk('div', 'vfo-list');
    list.forEach(([u]) => ul.append(personRow(u)));
    wrap.append(ul);
  }
  V.body.append(wrap);
}
function personRow(uid, extra) {
  const u = C.users.get(uid), r = C.mk('div', 'vfo-row');
  const who = C.mk('button', 'vfo-who'); who.type = 'button';
  const n = [...V.all.values()].filter(v => v.user_id === uid).length;
  const t = C.mk('div', 'grow'); t.append(C.mk('b', null, u?.username || 'Unbekannt'), C.mk('small', null, extra || (n === 1 ? '1 Video' : `${n} Videos`)));
  who.append(C.avatar(u || { username: '?' }, 'sm'), t); who.onclick = () => openUser(uid);
  r.append(who);
  if (uid !== C.me.id) r.append(followBtn(uid));
  return r;
}
function followBtn(uid, big) {
  const b = C.mk('button', (big ? '' : 'sm ') + 'vf-follow'); b.type = 'button';
  const paint = () => { const on = V.following.has(uid); b.textContent = on ? 'Gefolgt' : 'Folgen'; b.classList.toggle('on', on); b.classList.toggle('gold', !on); b.classList.toggle('ghost', on); b.setAttribute('aria-pressed', String(on)); };
  paint(); b.onclick = async e => { e.stopPropagation(); b.disabled = true; await setFollow(uid, !V.following.has(uid)); b.disabled = false; paint(); };
  return b;
}
async function setFollow(uid, on) {
  if (bannedStop()) return false;
  if (V.ext === false) { C.toast('Folgen geht erst, wenn der Admin migration-25.sql ausgeführt hat'); return false; }
  const name = C.users.get(uid)?.username || 'dieser Person';
  if (on) V.following.add(uid); else V.following.delete(uid);
  V.all.forEach(v => { if (v.user_id === uid) v.following = on; });
  repaintFollow(uid);
  const { error } = on ? await C.sb.from('follows').insert({ follower_id: C.me.id, followee_id: uid })
                       : await C.sb.from('follows').delete().eq('follower_id', C.me.id).eq('followee_id', uid);
  if (error && !(on && /duplicate/i.test(error.message))) {
    if (on) V.following.delete(uid); else V.following.add(uid);
    V.all.forEach(v => { if (v.user_id === uid) v.following = !on; });
    repaintFollow(uid);
    fail(error, on ? 'Folgen fehlgeschlagen' : 'Entfolgen fehlgeschlagen'); return false;
  }
  C.toast(on ? `Du folgst jetzt ${name}` : `Du folgst ${name} nicht mehr`);
  return true;
}
function repaintFollow(uid) {
  document.querySelectorAll(`.vf-fol[data-u="${CSS.escape(uid)}"]`).forEach(b => b.classList.toggle('hidden', V.following.has(uid)));
}
function emptyState(title, text, withUpload) {
  const d = C.mk('div', 'vf-empty'); d.append(vico('film'), C.mk('b', null, title), C.mk('p', null, text));
  if (withUpload) { const b = C.mk('button', 'gold', 'Video hinzufügen'); b.type = 'button'; b.onclick = openAdd; d.append(b); }
  return d;
}

/* ---------- Raster: Gespeichert und Meine ---------- */
function drawGrid(k) {
  const list = [...V.all.values()].filter(v => k === 'saved' ? v.saved : v.user_id === C.me.id)
    .sort((a, b) => k === 'saved' ? new Date(b.saved_at) - new Date(a.saved_at) : new Date(b.created_at) - new Date(a.created_at));
  const wrap = C.mk('div', 'vg-wrap');
  wrap.append(meHead());
  const sub = C.mk('div', 'vg-sub'); sub.setAttribute('role', 'tablist');
  [['mine', 'Meine Videos'], ['saved', 'Gespeichert']].forEach(([kk, t]) => {
    const b = C.mk('button', kk === k ? 'on' : '', t); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(kk === k));
    b.onclick = () => setMode(kk); sub.append(b);
  });
  wrap.append(sub);
  if (k === 'mine') {
    const n = list.length, info = C.mk('div', 'vg-info');
    info.append(C.mk('span', null, n === 1 ? '1 Video' : `${n} Videos`));
    const b = C.mk('button', 'ghost sm', 'Hinzufügen'); b.type = 'button'; b.onclick = openAdd; info.append(b);
    wrap.append(info);
  }
  if (!list.length) {
    wrap.append(k === 'saved' ? emptyState('Nichts gespeichert', 'Tippe im Feed auf das Lesezeichen, um ein Video hier zu sammeln.')
                             : emptyState('Noch keine eigenen Videos', `Lade ein Video hoch (höchstens ${LIM.sec} Sekunden) oder füge einen Link von YouTube Shorts, TikTok, Instagram oder Vimeo ein.`, true));
    V.body.append(wrap); return;
  }
  wrap.append(gridOf(list)); V.body.append(wrap);
}
function gridOf(list) {
  const grid = C.mk('div', 'vg-grid');
  list.forEach((v, i) => {
    const cell = C.mk('button', 'vg-cell'); cell.type = 'button';
    cell.setAttribute('aria-label', `Video von ${C.users.get(v.user_id)?.username || 'Unbekannt'}${v.description || v.ext_title ? ': ' + (v.description || v.ext_title) : ''}`);
    setThumb(cell, v);
    const st = C.mk('span', 'vg-stat'); st.append(vico('heart'), document.createTextNode(cnt(v.like_count))); cell.append(st);
    cell.append(C.mk('span', 'vg-dur', isLink(v) ? SOURCES[v.source]?.name || 'Link' : `0:${String(Math.round(v.duration)).padStart(2, '0')}`));
    cell.onclick = () => openPlayer(list.map(x => x.id), i);
    grid.append(cell);
  });
  return grid;
}
const isLink = v => v?.kind === 'link';
const linkThumb = v => v.ext_thumb || thumbFor(v.source, v.ext_id);
// Vorschaubild: eigenes Video aus dem Cache, Link-Video direkt vom Bild-Server der Plattform
function setThumb(el, v) {
  if (isLink(v)) { const t = linkThumb(v); if (t) el.style.backgroundImage = `url("${t.replace(/"/g, '%22')}")`; else el.classList.add('nothumb', 'src-' + v.source); return; }
  if (v.poster_path) posterUrl(v.poster_path).then(u => { el.style.backgroundImage = `url("${u}")`; }, () => {});
}
// Kopf im Bereich "Ich": Profil mit Zahlen
function meHead() {
  const h = C.mk('div', 'vg-me');
  h.append(C.avatar(C.users.get(C.me.id) || { username: C.me.username || '?' }, 'vg-meav'));
  const t = C.mk('div', 'grow'); t.append(C.mk('b', null, C.users.get(C.me.id)?.username || 'Ich'));
  const stats = C.mk('div', 'vg-stats'); t.append(stats); h.append(t);
  const mine = [...V.all.values()].filter(v => v.user_id === C.me.id), likes = mine.reduce((a, v) => a + Number(v.like_count || 0), 0);
  const stat = (n, label, fn) => { const b = C.mk(fn ? 'button' : 'span', 'vg-stat2'); if (fn) { b.type = 'button'; b.onclick = fn; } b.append(C.mk('b', null, n == null ? '–' : cnt(n)), C.mk('small', null, label)); stats.append(b); return b; };
  const fo = stat(null, 'Follower', () => openFollowList(C.me.id, 'followers'));
  stat(V.following.size, 'Folge ich', () => openFollowList(C.me.id, 'following'));
  stat(likes, 'Likes');
  followCounts(C.me.id).then(c => { if (c) fo.querySelector('b').textContent = cnt(c.followers); });
  return h;
}
async function followCounts(uid) {
  const [a, b] = await Promise.all([
    C.sb.from('follows').select('*', { count: 'exact', head: true }).eq('followee_id', uid),
    C.sb.from('follows').select('*', { count: 'exact', head: true }).eq('follower_id', uid),
  ]);
  if (a.error || b.error) return null;
  return { followers: a.count || 0, following: b.count || 0 };
}
function openPlayer(ids, start) {
  closePlayer();
  const ov = C.mk('div', 'vf-player');
  const back = vbtn('vf-back', 'back', 'Zurück', closePlayer);
  ov.append(back);
  V.root.append(ov);
  V.player = createFeed(ov, ids, start, {});
  V.player.host = ov;
  history.pushState({ vidPlayer: 1 }, '');
  window.addEventListener('popstate', onPlayerPop);
}
function onPlayerPop() { if (V?.player) closePlayer(true); }
function closePlayer(fromPop) {
  if (!V.player) return;
  window.removeEventListener('popstate', onPlayerPop);
  V.player.destroy(); V.player.host.remove(); V.player = null;
  if (!fromPop && history.state?.vidPlayer) history.back();
  if (!isFeedMode(V.mode)) { V.body.replaceChildren(); drawGrid(V.mode); }
}

/* ---------- Der Feed ---------- */
function createFeed(host, ids, start, opts) {
  const feed = C.mk('div', 'vf-feed');
  feed.tabIndex = -1;
  host.append(feed);
  const items = [];   // { id, el, video }
  let active = -1, paused = false, dead = false;

  ids.forEach(id => { const it = buildItem(id); items.push(it); feed.append(it.el); });
  if (opts.endCard) {
    const end = C.mk('div', 'vf-item vf-end');
    const box = C.mk('div', 'vf-endbox');
    if (opts.follow) {
      box.append(vico('film'), C.mk('b', null, 'Das war alles von den Leuten, denen du folgst'), C.mk('p', null, 'Im Bereich „Für dich“ gibt es mehr.'));
      const fy = C.mk('button', 'gold', 'Zu „Für dich“'); fy.type = 'button'; fy.onclick = () => setMode('feed');
      box.append(fy);
    } else {
      box.append(vico('film'), C.mk('b', null, 'Du hast alle Videos gesehen'), C.mk('p', null, 'Schau später wieder vorbei oder füge selbst eins hinzu, z. B. einen Link von YouTube Shorts.'));
      const again = C.mk('button', 'ghost', 'Neu mischen'); again.type = 'button';
      again.onclick = () => { V.order = shuffle([...V.order]); setMode('feed', true); };
      const up = C.mk('button', 'gold', 'Video hinzufügen'); up.type = 'button'; up.onclick = openAdd;
      box.append(again, up);
    }
    end.append(box); feed.append(end);
  }

  // Nachrichten des TikTok-Players (im echten Player geprüft, 2026-12-04):
  // - autoplay=1 startet nicht von selbst: nach onPlayerReady schickt die App stumm „play“ und wiederholt es, bis er spielt.
  // - Ton erst, wenn er läuft. Verweigert der Browser den Ton (iOS ohne Berührung im Player), pausiert TikTok: dann stumm weiter.
  // - Verweigert der Browser jeden Start oder kommt nichts, bedient man den Player selbst (TikToks eigener Abspiel-Knopf).
  // - Am Ende von vorn starten und dabei den Player verdecken, damit TikToks End-Ansicht nie über unseren Knöpfen liegt.
  function onPlayerMsg(e) {
    if (dead || e.origin !== 'https://www.tiktok.com') return;
    const ev = tiktokEvent(e.data); if (!ev) return;
    const it = items.find(x => x.ifr && x.ifr.contentWindow === e.source); if (!it) return;
    const live = () => it.ifr && items.indexOf(it) === active && !paused;
    if (ev.type === 'onPlayerReady') {
      it.tt.ready = true; clearTimeout(it.tt.give);
      if (it.tt.own) { if (live()) sendCmd(it, 'play'); return; }   // selbst bedient: mit Ton versuchen, sonst tippt man
      sendCmd(it, 'mute');
      if (!live()) return;
      sendCmd(it, 'play');
      it.tt.tries = TT_RETRY.map(ms => setTimeout(() => { if (live() && !it.tt.playing) sendCmd(it, 'play'); }, ms));
      it.tt.give = setTimeout(() => { if (live() && !it.tt.playing) ownPlayer(it, true); }, TT_GIVEUP);
    } else if (ev.type === 'onStateChange') {
      const st = Number(ev.value);
      if (st === 1) {
        it.tt.playing = true; clearTimeout(it.tt.give); clearTimeout(it.tt.pause); (it.tt.tries || []).forEach(clearTimeout);
        it.el.classList.remove('loading', 'failed'); it.el.classList.add('playing');
        if (!it.tt.own && !V.muted && !it.tt.soundTried && !it.el.classList.contains('blocked')) { it.tt.soundTried = true; sendCmd(it, 'unmute'); }
        ttTip();
      } else if (st === 0) {   // Ende (TikTok meldet davor kurz 2)
        clearTimeout(it.tt.pause); it.tt.playing = false;
        if (!it.tt.own) it.el.classList.remove('playing');
        if (live()) { sendCmd(it, 'restart'); sendCmd(it, 'play'); }
      } else if (st === 2) {   // Pause: erst kurz warten, ob gleich das Ende folgt
        clearTimeout(it.tt.pause);
        it.tt.pause = setTimeout(() => {
          if (!it.ifr || it.tt.own) return;   // selbst bedient: Pause gehört der Person
          it.tt.playing = false;
          if (Date.now() - it.tt.soundAt < 2500) {   // gerade Ton eingeschaltet → Browser hat ihn verweigert: stumm weiter
            it.el.classList.add('blocked'); paintMute(it); sendCmd(it, 'mute');
          }
          if (live()) sendCmd(it, 'play');
        }, 350);
      }
    } else if (ev.type === 'onPlayerError') {
      const kind = tiktokError(ev.value);
      if (kind === 'gone') { unloadFrame(it); extFail(it, 'Dieses TikTok gibt es nicht mehr oder es ist privat.'); }
      else if (kind === 'autoplay') {
        if (Date.now() - it.tt.soundAt < 2500) { it.el.classList.add('blocked'); paintMute(it); sendCmd(it, 'mute'); if (live()) sendCmd(it, 'play'); }
        else if (!it.tt.own) ownPlayer(it, true);
      } else if (!it.tt.retried) { const v = V.all.get(it.id), go = live(); unloadFrame(it); if (v && go) { loadFrame(it, v, false, it.tt.own); it.tt.retried = true; } }
      else if (!it.tt.own) ownPlayer(it, false);
    }
    // onError (veraltet) kommt zusammen mit onPlayerError und wird nicht extra behandelt
  }
  // Ab jetzt den Player selbst bedienen (TikToks Abspiel-Knopf, Ton, Cookie-Hinweis). autoFail: Browser verweigert den
  // automatischen Start → weitere TikToks in dieser Sitzung gleich so laden (spart das Warten).
  function ownPlayer(it, autoFail) {
    const v = V.all.get(it.id); if (!v || dead) return;
    if (autoFail) V.ttOwn = true;
    const retried = it.tt.retried;
    unloadFrame(it); loadFrame(it, v, false, true); it.tt.retried = retried;
  }
  window.addEventListener('message', onPlayerMsg);

  // Sobald der Feed scrollt, wird ein angefangenes Tippen verworfen (Wischen schaltet nie den Ton um)
  feed.addEventListener('scroll', () => items.forEach(x => x.cancelTap?.()), { passive: true });

  // Aktives Video = das, das zu mindestens 60 % sichtbar ist
  const io = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting && e.intersectionRatio >= 0.6) {
      const i = items.findIndex(it => it.el === e.target);
      if (i >= 0) activate(i); else if (e.target.classList.contains('vf-end')) deactivate();
    }
  }, { root: feed, threshold: [0.6] });
  // Vorschaubilder kurz vorher laden
  const near = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) { const it = items.find(x => x.el === e.target); if (it) loadPoster(it); }
  }, { root: feed, rootMargin: '100% 0px' });
  items.forEach(it => { io.observe(it.el); near.observe(it.el); });
  if (opts.endCard) io.observe(feed.lastElementChild);

  requestAnimationFrame(() => { if (start > 0 && items[start]) feed.scrollTop = items[start].el.offsetTop; });

  function buildItem(id) {
    const v = V.all.get(id), el = C.mk('div', 'vf-item' + (isLink(v) ? ' ext src-' + v.source : '')); el.dataset.id = id;
    const frame = C.mk('div', 'vf-frame' + (v.width && v.height && v.width > v.height ? ' land' : ''));
    const poster = C.mk('div', 'vf-poster');
    const tap = C.mk('div', 'vf-tap');
    const heart = C.mk('div', 'vf-heart'); heart.append(vico('heart'));
    const muteInd = C.mk('div', 'vf-muteind');
    const prog = C.mk('div', 'vf-prog'), bar = C.mk('i'); prog.append(bar);
    const it = { id, el, frame, poster, bar, heart, muteInd, video: null };

    // Rechte Leiste
    const rail = C.mk('div', 'vf-rail');
    const u = C.users.get(v.user_id);
    const av = C.mk('button', 'vf-avb'); av.type = 'button'; av.title = u?.username || ''; av.setAttribute('aria-label', 'Profil von ' + (u?.username || 'Unbekannt'));
    av.append(C.avatar(u || { username: '?' }, 'vf-av'));
    av.onclick = e => { e.stopPropagation(); openUser(v.user_id); };
    if (v.user_id !== C.me.id && V.ext !== false) {
      const fol = C.mk('span', 'vf-fol' + (V.following.has(v.user_id) ? ' hidden' : '')); fol.dataset.u = v.user_id;
      fol.setAttribute('role', 'button'); fol.setAttribute('aria-label', 'Folgen'); fol.title = 'Folgen'; fol.append(vico('plus'));
      fol.onclick = e => { e.stopPropagation(); setFollow(v.user_id, true); };
      av.append(fol);
    }
    const likeB = railBtn('heart', 'Gefällt mir', cnt(v.like_count), () => toggleLike(id));
    const comB = railBtn('comment', 'Kommentare', cnt(v.comment_count), () => openComments(id));
    const saveB = railBtn('bookmark', 'Speichern', v.saved ? 'Gespeichert' : 'Speichern', () => toggleSave(id));
    const shareB = railBtn('share', 'Teilen', 'Teilen', () => share(id));
    const moreB = railBtn('more', 'Mehr', '', () => openMore(id));
    rail.append(av, likeB, comB, saveB, shareB, moreB);
    Object.assign(it, { likeB, comB, saveB });

    // Unten: Name und Beschreibung
    const meta = C.mk('div', 'vf-meta');
    const un = C.mk('button', 'vf-user', u?.username || 'Unbekannt'); un.type = 'button'; un.onclick = e => { e.stopPropagation(); openUser(v.user_id); };
    meta.append(un);
    if (isLink(v) && v.ext_title && v.ext_title !== v.description) meta.append(C.mk('p', 'vf-title', v.ext_title));
    if (v.description) {
      const d = C.mk('p', 'vf-desc', v.description);
      d.onclick = e => { e.stopPropagation(); d.classList.toggle('open'); };
      meta.append(d);
    }
    if (isLink(v)) {
      const src = SOURCES[v.source] || { name: 'Link', open: 'Original öffnen' };
      const a = C.mk('a', 'vf-open'); a.href = v.ext_url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      a.append(vico('external'), C.mk('span', null, src.open)); a.onclick = e => e.stopPropagation();
      const chip = C.mk('span', 'vf-src', 'Video von ' + src.name);
      meta.append(chip, a);
      it.ext = true;
    }
    meta.append(C.mk('small', 'vf-when', fmtRel(v.created_at)));

    // Kurzes Tippen: Ton an/aus. Doppeltippen: Gefällt mir. Wischen zählt nie als Tippen:
    // nur wenn der Finger sich kaum bewegt (< TAP_MOVE px), kurz liegt (< TAP_MS) und der Feed nicht gescrollt hat.
    // Die durchsichtige Fläche liegt über dem Player, damit eingebettete Player die Gesten nicht bekommen.
    let last = 0, t = 0, down = null;
    tap.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, at: Date.now(), top: feed.scrollTop, id: e.pointerId }; });
    tap.addEventListener('pointercancel', () => { down = null; });
    tap.addEventListener('pointerup', e => {
      const d = down; down = null;
      if (!d || d.id !== e.pointerId || !isTap(d, e) || Math.abs(feed.scrollTop - d.top) > 2) return;
      const now = Date.now();
      if (now - last < 300) { clearTimeout(t); last = 0; popHeart(it, e); if (!V.all.get(id)?.liked) toggleLike(id); return; }
      const top = feed.scrollTop;
      last = now; t = setTimeout(() => { last = 0; if (Math.abs(feed.scrollTop - top) < 2) soundTap(it); }, 260);
      it.cancelTap = () => { clearTimeout(t); last = 0; };
    });
    tap.addEventListener('click', e => e.stopPropagation());
    // Eigener Lautsprecher-Knopf (sicher, auch für eingebettete Player)
    const snd = C.mk('button', 'vf-snd'); snd.type = 'button';
    snd.onclick = e => { e.stopPropagation(); soundTap(it); };
    it.snd = snd;
    frame.append(poster, tap, heart, muteInd, snd, rail, meta, prog);
    if (isLink(v) && v.source === 'tiktok') {
      // Selbst bedient: kurzer Hinweis und Rückweg zur normalen Steuerung (wischen, Ton per Tippen)
      const bar = C.mk('div', 'vf-ownbar');
      bar.append(C.mk('span', null, 'Tippe im Video auf Abspielen'));
      const done = C.mk('button', 'ghost sm', 'Fertig'); done.type = 'button';
      done.onclick = e => { e.stopPropagation(); (V.main?.own(id, false) || V.player?.own(id, false)); };
      bar.append(done); frame.append(bar);
    }
    if (isLink(v) && !controllable(v.source)) {
      const pl = C.mk('button', 'vf-play'); pl.type = 'button'; pl.append(vico('play'), C.mk('span', null, 'Hier abspielen'));
      pl.onclick = e => { e.stopPropagation(); const i = items.indexOf(it); if (i >= 0) { if (active !== i) activate(i); loadFrame(it, v, true); } };
      frame.append(pl);
    }
    el.append(frame);
    paintItem(it);
    return it;
  }
  function railBtn(icon, label, text, fn) {
    const b = vbtn('vf-rb', icon, label, fn);
    if (text != null) b.append(C.mk('span', null, text));
    return b;
  }
  function loadPoster(it) {
    const v = V.all.get(it.id);
    if (isLink(v)) { if (!it.posterLoaded) { it.posterLoaded = true; setThumb(it.poster, v); } return; }
    if (it.posterLoaded || !v?.poster_path) return;
    it.posterLoaded = true;
    posterUrl(v.poster_path).then(u => { it.poster.style.backgroundImage = `url("${u}")`; }, () => { it.posterLoaded = false; });
  }

  async function activate(i) {
    if (dead || i === active) return;
    deactivate();
    active = i;
    const it = items[i], v = V.all.get(it.id);
    if (!v) return;
    loadPoster(it); if (items[i + 1]) loadPoster(items[i + 1]);
    // Weit entfernte Videos und Player aus dem DOM nehmen (Arbeitsspeicher, besonders auf iOS)
    items.forEach((x, j) => { if (j !== i) unloadFrame(x); });
    if (isLink(v)) {
      // Link-Video: Player der Plattform nur für das sichtbare Video. Instagram startet man selbst ("Hier abspielen").
      it.seenT = setTimeout(() => { if (!dead && active === i) markSeen(it.id); }, 2500);
      if (controllable(v.source) && !paused && V.visible && !document.hidden) loadFrame(it, v, false, v.source === 'tiktok' && V.ttOwn);
      return;
    }
    if (!it.video) {
      // Elemente wiederverwenden: iOS erlaubt Ton nur bei Elementen, die schon einmal nach einer Berührung liefen
      const vid = POOL.pop() || document.createElement('video');
      vid.className = 'vf-video'; vid.playsInline = true; vid.setAttribute('playsinline', ''); vid.setAttribute('webkit-playsinline', '');
      vid.loop = true; vid.muted = V.muted; vid.preload = 'auto'; vid.disablePictureInPicture = true; delete vid.dataset.path;
      vid.ontimeupdate = () => {
        const d = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : v.duration;
        it.bar.style.width = Math.min(100, vid.currentTime * 100 / d) + '%';
        if (vid.currentTime > 1.5) markSeen(it.id);
      };
      vid.onplaying = () => it.el.classList.add('playing');
      vid.onwaiting = () => it.el.classList.remove('playing');
      it.video = vid; it.poster.after(vid);
    }
    it.el.classList.add('loading'); it.el.classList.remove('failed');
    try {
      const url = await videoUrl(v.path);
      if (dead || active !== i) return;
      if (it.video.dataset.path !== v.path) { it.video.dataset.path = v.path; it.video.src = url; }
      it.el.classList.remove('loading');
      if (!paused && V.visible && !document.hidden) play(it.video);
    } catch (e) {
      if (active !== i) return;
      it.el.classList.remove('loading'); it.el.classList.add('failed');
      if (!it.retry) {
        it.retry = C.mk('div', 'vf-fail'); it.retry.append(C.mk('span', null, 'Video konnte nicht geladen werden'));
        const b = C.mk('button', 'ghost sm', 'Nochmal'); b.type = 'button'; b.onclick = ev => { ev.stopPropagation(); const a = active; active = -1; activate(a); };
        it.retry.append(b); it.frame.append(it.retry);
      }
    }
    // Nur das nächste Video vorladen (Datenverkehr sparen)
    const nx = items[i + 1] && V.all.get(items[i + 1].id);
    if (nx) setTimeout(() => { if (!dead && active === i) videoUrl(nx.path).catch(() => {}); }, 800);
    // Weit entfernte Videos aus dem DOM nehmen (Arbeitsspeicher, besonders auf iOS)
    items.forEach((x, j) => { if (x.video && Math.abs(j - i) > 1) { recycle(x.video); x.video = null; x.el.classList.remove('playing', 'blocked'); } });
  }
  function deactivate() {
    const it = items[active];
    if (it?.video) { it.video.pause(); try { it.video.currentTime = 0; } catch {} it.el.classList.remove('playing'); }
    if (it) { clearTimeout(it.seenT); unloadFrame(it); }
    active = -1;
  }
  // manual: Person hat selbst gestartet (zählt als gesehen). own: Bedienung im Player selbst (TikTok)
  function loadFrame(it, v, manual, own) {
    if (it.ifr || dead) return;
    const f = document.createElement('iframe');
    f.className = 'vf-embed'; f.title = (SOURCES[v.source]?.name || 'Video') + '-Video';
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; f.setAttribute('allowfullscreen', '');
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    own = !!own && v.source === 'tiktok';
    f.src = embedUrl(v.source, v.ext_id, location.origin, own);
    it.tt = { own, soundAt: 0 };
    f.onload = () => {
      if (it.ifr !== f) return;
      // TikTok: Player erst zeigen, wenn er wirklich spielt (sonst sieht man TikToks eigene Start-/End-Ansicht mit
      // „More videos“, Zahlen und Knöpfen über unserer Oberfläche). Selbst bedient: sofort zeigen.
      if (v.source === 'tiktok') {
        if (own) { it.el.classList.remove('loading'); it.el.classList.add('playing'); }
        else if (!it.tt.ready) it.tt.give = setTimeout(() => { if (it.ifr === f && !it.tt.ready && items.indexOf(it) === active && !paused) ownPlayer(it, false); }, TT_NOREADY);
        return;
      }
      it.el.classList.remove('loading'); it.el.classList.add('playing');
      // Ton wie im übrigen Feed (stumm, bis man tippt); Player brauchen einen Moment
      [300, 1200].forEach(ms => setTimeout(() => { if (it.ifr === f) sendCmd(it, V.muted ? 'mute' : 'unmute'); }, ms));
    };
    it.el.classList.add('loading'); it.el.classList.remove('failed');
    it.el.classList.toggle('free', !controllable(v.source) || own);   // Instagram und selbst bediente TikToks: Bedienung im Player
    it.el.classList.toggle('own', own);
    it.poster.after(f); it.ifr = f;
    if (manual) markSeen(it.id);
  }
  function unloadFrame(it) {
    if (!it?.ifr) return;
    if (it.tt) { clearTimeout(it.tt.give); clearTimeout(it.tt.pause); (it.tt.tries || []).forEach(clearTimeout); }
    it.ifr.src = 'about:blank'; it.ifr.remove(); it.ifr = null;
    it.el.classList.remove('playing', 'loading', 'free', 'own');
  }
  // Video lässt sich nicht abspielen: Hinweis mit Link zum Original
  function extFail(it, text) {
    it.el.classList.remove('loading', 'playing'); it.el.classList.add('failed');
    if (!it.retry) {
      const v = V.all.get(it.id), src = SOURCES[v?.source];
      it.retry = C.mk('div', 'vf-fail'); it.retry.append(C.mk('span', null, text));
      if (v?.ext_url) { const a = C.mk('a', 'ghost sm', src?.open || 'Original öffnen'); a.href = v.ext_url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; a.onclick = e => e.stopPropagation(); it.retry.append(a); }
      it.frame.append(it.retry);
    }
  }
  function sendCmd(it, cmd) {
    const v = V.all.get(it.id), msg = v && playerMessage(v.source, cmd);
    if (v?.source === 'tiktok' && it.tt && cmd === 'unmute') it.tt.soundAt = Date.now();
    if (msg && it.ifr?.contentWindow) try { it.ifr.contentWindow.postMessage(msg, '*'); } catch {}
  }
  return {
    el: feed,
    index: () => Math.max(0, active),
    count: () => items.length,
    // Pause (Tab gewechselt, App im Hintergrund): Player von Link-Videos ganz entfernen, dann läuft sicher nichts weiter
    pause() { paused = true; const it = items[active]; it?.video?.pause(); if (it) unloadFrame(it); },
    resume() {
      paused = false; const it = items[active], v = it?.video;
      if (v && v.src && V.visible) play(v);
      else if (it && it.ext && V.visible) { const vv = V.all.get(it.id); if (vv && controllable(vv.source)) loadFrame(it, vv, false, vv.source === 'tiktok' && V.ttOwn); }
      else if (active < 0 && items.length) { const i = Math.round(feed.scrollTop / (feed.clientHeight || 1)); if (items[i]) activate(i); }
    },
    step(d) { const i = Math.max(0, Math.min(items.length - (opts.endCard ? 0 : 1), (active < 0 ? Math.round(feed.scrollTop / (feed.clientHeight || 1)) : active) + d)); const el = items[i]?.el || feed.lastElementChild; feed.scrollTo({ top: el.offsetTop, behavior: 'smooth' }); },
    repaint(id) { items.filter(x => x.id === id).forEach(paintItem); },
    remove(id) {
      const k = items.findIndex(x => x.id === id); if (k < 0) return;
      const [it] = items.splice(k, 1); io.unobserve(it.el); near.unobserve(it.el); it.video?.pause(); unloadFrame(it); it.el.remove();
      if (k === active) { active = -1; setTimeout(() => this.resume(), 50); } else if (k < active) active--;
    },
    syncMute() {
      const it = items[active], v = it?.video;
      if (v) { if (V.muted) { v.muted = true; it.el.classList.remove('blocked'); } else if (!paused) play(v, true); }
      if (it?.ifr) sendCmd(it, V.muted ? 'mute' : 'unmute');
      items.forEach(paintMute);
    },
    active: () => items[active],
    // TikTok im Player selbst bedienen (Menü „Im TikTok-Player bedienen“) oder zurück zur App-Steuerung
    own(id, on) {
      const it = items[active]; if (!it || it.id !== id) return false;
      const v = V.all.get(id); if (!v || v.source !== 'tiktok') return false;
      if (!on) V.ttOwn = false;
      unloadFrame(it); it.el.classList.remove('failed'); loadFrame(it, v, false, on); return true;
    },
    destroy() { dead = true; window.removeEventListener('message', onPlayerMsg); io.disconnect(); near.disconnect(); items.forEach(x => { if (x.video) { recycle(x.video); x.video = null; } unloadFrame(x); }); feed.remove(); },
  };
}
function paintItem(it) {
  const v = V.all.get(it.id); if (!v) return;
  it.likeB.classList.toggle('on', !!v.liked); it.likeB.setAttribute('aria-pressed', String(!!v.liked)); it.likeB.querySelector('span').textContent = cnt(v.like_count);
  it.comB.querySelector('span').textContent = cnt(v.comment_count);
  it.saveB.classList.toggle('on', !!v.saved); it.saveB.setAttribute('aria-pressed', String(!!v.saved)); it.saveB.querySelector('span').textContent = v.saved ? 'Gespeichert' : 'Speichern';
  paintMute(it);
}
// Ton für dieses Video aus? (gewünscht stumm, oder der Browser hat Ton für dieses Video noch nicht erlaubt)
const silent = it => V.muted || it.el.classList.contains('blocked');
function paintMute(it) {
  const off = silent(it);
  it.muteInd.replaceChildren(vico(off ? 'mute' : 'sound'));
  it.el.classList.toggle('muted', off);
  if (it.snd) { it.snd.replaceChildren(vico(off ? 'mute' : 'sound')); it.snd.setAttribute('aria-label', off ? 'Ton an' : 'Ton aus'); it.snd.title = off ? 'Ton an' : 'Ton aus'; it.snd.setAttribute('aria-pressed', String(!off)); }
}
const POOL = [];
function recycle(vid) {
  vid.pause(); vid.removeAttribute('src'); delete vid.dataset.path; vid.load(); vid.remove();
  vid.ontimeupdate = vid.onplaying = vid.onwaiting = null;
  if (POOL.length < 3) POOL.push(vid);
}
// Abspielen mit dem gemerkten Ton. Verweigert der Browser Ton (iOS ohne Berührung), läuft dieses Video stumm weiter
// und zeigt "Ton an" — der gemerkte Wunsch bleibt aber an (nicht mehr global auf stumm zurückfallen).
function play(vid, gesture) {
  const el = vid.closest('.vf-item');
  vid.muted = V.muted;
  const p = vid.play();
  if (p) p.then(() => { if (!vid.muted) el?.classList.remove('blocked'); repaintEl(el); }, () => {
    if (!vid.muted) { vid.muted = true; el?.classList.add('blocked'); repaintEl(el); vid.play().catch(() => {}); }
  });
  else if (gesture) el?.classList.remove('blocked');
}
function repaintEl(el) { const id = el?.dataset.id; if (id) repaintAll(id); }
// Ein Tippen (oder der Lautsprecher-Knopf): Ton dieses Videos umschalten und den Wunsch merken
function soundTap(it) {
  if (!V.muted && it.el.classList.contains('blocked')) {   // Ton gewünscht, aber noch nicht erlaubt: jetzt (mit Berührung) einschalten
    it.el.classList.remove('blocked');
    if (it.video) { it.video.muted = false; it.video.play().catch(() => { it.el.classList.add('blocked'); repaintAll(it.id); }); }
    if (it.ifr) { V.main?.syncMute(); V.player?.syncMute(); }   // eingebettet: Ton-Befehl an den Player (TikTok meldet, falls verweigert)
    repaintAll(it.id); flashMute(it.el); return;
  }
  toggleMute();
}
function toggleMute() {
  V.muted = !V.muted;
  lsSet('vid-sound', V.muted ? '0' : '1');
  V.main?.syncMute(); V.player?.syncMute();
  document.querySelectorAll('.vf-item').forEach(flashMute);
}
function flashMute(el) { el.classList.add('flash-mute'); setTimeout(() => el.classList.remove('flash-mute'), 700); }
function repaintAll(id) {
  for (const f of [V.main, V.player]) if (f) { if (id) f.repaint(id); else V.all.forEach((_, k) => f.repaint(k)); }
}
function popHeart(it, e) {
  const r = it.frame.getBoundingClientRect();
  it.heart.style.left = (e.clientX - r.left) + 'px'; it.heart.style.top = (e.clientY - r.top) + 'px';
  it.heart.classList.remove('pop'); void it.heart.offsetWidth; it.heart.classList.add('pop');
}

/* ---------- Gefällt mir, Speichern, Teilen ---------- */
async function toggleLike(id) {
  if (bannedStop()) return;
  const v = V.all.get(id); if (!v) return;
  const on = !v.liked;
  v.liked = on; v.like_count = Number(v.like_count) + (on ? 1 : -1); repaintAll(id);
  const q = on ? C.sb.from('video_likes').insert({ video_id: id, user_id: C.me.id })
               : C.sb.from('video_likes').delete().eq('video_id', id).eq('user_id', C.me.id);
  const { error } = await q;
  if (error && !/duplicate/i.test(error.message)) { v.liked = !on; v.like_count = Number(v.like_count) + (on ? -1 : 1); repaintAll(id); fail(error, 'Gefällt mir fehlgeschlagen'); }
}
async function toggleSave(id) {
  const v = V.all.get(id); if (!v) return;
  const on = !v.saved;
  v.saved = on; v.saved_at = on ? new Date().toISOString() : null; repaintAll(id);
  const q = on ? C.sb.from('video_saves').insert({ video_id: id, user_id: C.me.id })
               : C.sb.from('video_saves').delete().eq('video_id', id).eq('user_id', C.me.id);
  const { error } = await q;
  if (error && !/duplicate/i.test(error.message)) { v.saved = !on; repaintAll(id); return fail(error, 'Speichern fehlgeschlagen'); }
  C.toast(on ? 'Gespeichert' : 'Nicht mehr gespeichert');
}
const videoLink = id => location.origin + location.pathname + '#video=' + id;
function share(id) {
  const v = V.all.get(id); if (!v) return;
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Teilen'));
    const list = C.mk('div', 'vf-menu');
    if (C.rooms && C.sendText) list.append(menuBtn('In einen Chat senden', () => sendToChat(id), false, 'chat'));
    list.append(menuBtn(navigator.share ? 'Teilen …' : 'Link kopieren', () => { C.closeModal(); systemShare(id); }, false, 'share'));
    if (isLink(v)) list.append(menuBtn(SOURCES[v.source]?.open || 'Original öffnen', () => { C.closeModal(); window.open(v.ext_url, '_blank', 'noopener'); }, false, 'external'));
    box.append(list);
  });
}
async function systemShare(id) {
  const url = videoLink(id);
  const v = V.all.get(id), who = C.users.get(v?.user_id)?.username;
  try {
    if (navigator.share) { await navigator.share({ title: 'Video' + (who ? ' von ' + who : ''), text: v?.description || v?.ext_title || '', url }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); C.toast('Link kopiert'); } catch { C.toast(url); }
}
// Video als Nachricht in Chats schicken. Im Chat erscheint es als Karte (app.js erkennt #video=<id>).
function sendToChat(id) {
  if (bannedStop()) return;
  const v = V.all.get(id); if (!v) return;
  const chosen = new Set();
  C.openModal(box => {
    box.append(C.mk('h3', null, 'In einen Chat senden'));
    const q = C.mk('input'); q.type = 'search'; q.placeholder = 'Chat suchen…'; q.autocomplete = 'off'; q.setAttribute('aria-label', 'Chat suchen');
    const list = C.mk('div', 'fw-list vs-list'), go = C.mk('button', 'gold', 'Senden'); go.type = 'button';
    box.append(q, list, go);
    const rooms = [...C.rooms().values()].sort((a, b) => new Date(b.lastTs || 0) - new Date(a.lastTs || 0));
    const upd = () => { go.disabled = !chosen.size; go.textContent = chosen.size > 1 ? `An ${chosen.size} Chats senden` : 'Senden'; };
    const draw = () => {
      const f = q.value.trim().toLowerCase(); list.replaceChildren();
      rooms.filter(r => !f || C.roomTitle(r).toLowerCase().includes(f)).forEach(r => {
        const li = C.mk('label', 'li fw-row'), cb = C.mk('input'); cb.type = 'checkbox'; cb.checked = chosen.has(r.id);
        cb.onchange = () => { if (cb.checked) { if (chosen.size >= 5) { cb.checked = false; return C.toast('Höchstens 5 Chats auf einmal'); } chosen.add(r.id); } else chosen.delete(r.id); upd(); };
        const t = C.mk('div', 'grow'); t.append(C.mk('b', null, C.roomTitle(r)), C.mk('span', 'stat', r.kind === 'group' ? 'Gruppe' : 'Privatchat'));
        li.append(C.roomAvatar(r, 'sm'), t, cb); list.append(li);
      });
      if (!list.childElementCount) list.append(C.mk('p', null, 'Kein Chat gefunden.'));
    };
    q.addEventListener('input', draw); draw(); upd();
    go.onclick = async () => {
      go.disabled = true; go.textContent = 'Wird gesendet…';
      const who = C.users.get(v.user_id)?.username || 'jemandem';
      const label = (v.description || v.ext_title || `Video von ${who}`).replace(/\s+/g, ' ').slice(0, 120);
      const body = `🎬 ${label}\n${videoLink(id)}`;
      let ok = 0;
      for (const rid of chosen) { try { await C.sendText(rid, body); ok++; } catch (e) { fail(e, 'Senden fehlgeschlagen'); if (C.isBanError(e)) break; } }
      C.closeModal();
      if (ok) C.toast(ok === 1 ? 'Im Chat gesendet' : `An ${ok} Chats gesendet`);
    };
  });
}

/* ---------- Mehr: Melden, Löschen ---------- */
function openMore(id) {
  const v = V.all.get(id); if (!v) return;
  const mine = v.user_id === C.me.id, admin = C.isSiteAdmin();
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video'));
    const list = C.mk('div', 'vf-menu');
    if (isLink(v)) list.append(menuBtn(SOURCES[v.source]?.open || 'Original öffnen', () => { C.closeModal(); window.open(v.ext_url, '_blank', 'noopener'); }));
    // TikTok selbst bedienen: z. B. TikToks Cookie-Frage beantworten oder wenn der Browser den automatischen Start verweigert
    if (isLink(v) && v.source === 'tiktok' && [V.main, V.player].some(f => f?.active()?.id === id))
      list.append(menuBtn('Im TikTok-Player bedienen', () => { C.closeModal(); V.player?.own(id, true) || V.main?.own(id, true); }));
    if (!mine) list.append(menuBtn('Video melden', () => openReport(id, null)));
    if (mine) list.append(menuBtn('Video löschen', () => confirmDelete(id, false), true));
    else if (admin) list.append(menuBtn('Als Admin löschen', () => confirmDelete(id, true), true));
    list.append(menuBtn('Link kopieren', async () => { C.closeModal(); try { await navigator.clipboard.writeText(videoLink(id)); C.toast('Link kopiert'); } catch { C.toast('Kopieren nicht möglich'); } }));
    box.append(list);
  });
}
function menuBtn(text, fn, danger, icon) {
  const b = C.mk('button', 'ghost vf-mbtn' + (danger ? ' danger' : '')); b.type = 'button'; b.onclick = fn;
  if (icon) b.append(vico(icon)); b.append(C.mk('span', null, text)); return b;
}

function openReport(videoId, commentId) {
  if (bannedStop()) return;
  C.openModal(box => {
    box.append(C.mk('h3', null, commentId ? 'Kommentar melden' : 'Video melden'));
    box.append(C.mk('p', null, 'Ein Admin schaut sich die Meldung an. Die Person erfährt nicht, wer gemeldet hat.'));
    const list = C.mk('div', 'vf-menu');
    ['Unangemessen', 'Beleidigung oder Mobbing', 'Spam', 'Sonstiges'].forEach(r => list.append(menuBtn(r, async () => {
      const { error } = await C.sb.from('video_reports').insert({ video_id: videoId, comment_id: commentId, reporter_id: C.me.id, reason: r });
      C.closeModal();
      if (error) { if (/duplicate/i.test(error.message)) return C.toast('Schon gemeldet. Danke!'); return fail(error, 'Melden fehlgeschlagen'); }
      C.toast('Danke, ein Admin schaut es sich an');
    })));
    box.append(list);
  });
}

function confirmDelete(id, asAdmin) {
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video löschen?'));
    box.append(C.mk('p', null, isLink(V.all.get(id)) ? 'Der Link wird mit allen Likes und Kommentaren aus dem Feed entfernt. Das Original auf der Plattform bleibt.' : 'Das Video wird mit allen Likes und Kommentaren gelöscht. Das lässt sich nicht rückgängig machen.'));
    const b = C.mk('button', 'gold danger-fill', 'Löschen'); b.type = 'button';
    b.onclick = async () => {
      b.disabled = true;
      try { await deleteVideo(id, asAdmin); C.closeModal(); C.toast('Video gelöscht'); }
      catch (e) { b.disabled = false; fail(e, 'Löschen fehlgeschlagen'); }
    };
    box.append(b);
  });
}
async function deleteVideo(id, asAdmin) {
  const v = V.all.get(id); if (!v) return;
  let paths = [v.path, v.poster_path].filter(Boolean);
  if (asAdmin) {
    const { data, error } = await C.sb.rpc('admin_delete_video', { p_video: id });
    if (error) throw error;
    paths = data?.paths || paths;
  } else {
    const { error } = await C.sb.from('videos').delete().eq('id', id).eq('user_id', C.me.id);
    if (error) throw error;
  }
  if (paths.length) C.sb.storage.from('videos').remove(paths).catch?.(() => {});
  V.all.delete(id); V.order = V.order.filter(x => x !== id);
  V.main?.remove(id); V.player?.remove(id);
  if (V.player && !V.player.count()) closePlayer();
  else if (!isFeedMode(V.mode) && !V.player) { V.body.replaceChildren(); drawGrid(V.mode); }
}

/* ---------- Kommentare (Bottom-Sheet im Chat-Stil) ---------- */
async function openComments(videoId) {
  const v = V.all.get(videoId); if (!v) return;
  let replyTo = null, rows = [];
  C.openModal(box => {
    box.classList.add('vc-box');
    const h = C.mk('h3', null, 'Kommentare'); box.append(h);
    const list = C.mk('div', 'vc-list'); list.append(C.mk('p', 'vf-note', 'Lade…'));
    const bar = C.mk('div', 'vc-reply hidden'), barT = C.mk('span', 'grow');
    bar.append(barT, vbtn('icon', 'close', 'Antwort abbrechen', () => setReply(null)));
    const form = C.mk('form', 'vc-form');
    const inp = C.mk('textarea'); inp.rows = 1; inp.maxLength = LIM.comment; inp.placeholder = 'Kommentar schreiben…'; inp.setAttribute('aria-label', 'Kommentar');
    const send = vbtn('send', 'send', 'Senden'); send.type = 'submit'; send.onclick = null;
    form.append(inp, send);
    const foot = C.mk('div', 'vc-foot'); foot.append(bar, form);
    if (C.isBanned()) { inp.disabled = true; inp.placeholder = 'Dein Konto ist gesperrt'; }
    box.append(list, foot);
    inp.addEventListener('input', () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 120) + 'px'; form.classList.toggle('has-text', !!inp.value.trim()); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });

    function setReply(c) {
      replyTo = c;
      bar.classList.toggle('hidden', !c);
      if (c) { barT.textContent = 'Antwort an ' + (C.users.get(c.user_id)?.username || 'Unbekannt'); inp.focus(); }
    }
    async function reload(scrollTo) {
      const { data, error } = await C.sb.from('video_comments').select('id,video_id,user_id,parent_id,body,created_at').eq('video_id', videoId).order('created_at', { ascending: true }).limit(500);
      if (error) { list.replaceChildren(C.mk('p', 'vf-note bad', errText(error))); return; }
      rows = data || [];
      await Promise.all([...new Set(rows.map(r => r.user_id))].map(u => C.userOf(u).catch(() => null)));
      v.comment_count = rows.length; repaintAll(videoId);
      h.textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'Kommentar' : 'Kommentare'}` : 'Kommentare';
      draw(scrollTo);
    }
    function draw(scrollTo) {
      list.replaceChildren();
      const tops = rows.filter(r => !r.parent_id);
      if (!tops.length) list.append(C.mk('p', 'vf-note', 'Noch keine Kommentare. Schreib den ersten!'));
      tops.forEach(c => {
        list.append(commentEl(c, false));
        rows.filter(r => r.parent_id === c.id).forEach(r => list.append(commentEl(r, true)));
      });
      if (scrollTo) list.querySelector(`[data-cid="${scrollTo}"]`)?.scrollIntoView({ block: 'nearest' });
    }
    function commentEl(c, isReply) {
      const u = C.users.get(c.user_id), mine = c.user_id === C.me.id;
      const row = C.mk('div', 'vc-row' + (isReply ? ' reply' : '') + (mine ? ' me' : '')); row.dataset.cid = c.id;
      row.append(C.avatar(u || { username: '?' }, 'sm'));
      const col = C.mk('div', 'vc-col');
      const bub = C.mk('div', 'vc-bub');
      bub.append(C.mk('b', 'vc-who', u?.username || 'Unbekannt'), C.mk('div', 'vc-body', c.body));
      if (c.user_id === v.user_id) bub.querySelector('.vc-who').append(C.mk('span', 'vc-tag', 'Ersteller'));
      const acts = C.mk('div', 'vc-acts');
      acts.append(C.mk('span', null, fmtRel(c.created_at)));
      const act = (t, fn, cls) => { const b = C.mk('button', 'vc-act' + (cls ? ' ' + cls : ''), t); b.type = 'button'; b.onclick = () => fn(b); acts.append(b); };
      if (!C.isBanned()) act('Antworten', () => setReply(c));
      if (mine) act('Löschen', b => delComment(c, false, b), 'danger');
      else {
        if (C.isSiteAdmin()) act('Löschen (Admin)', b => delComment(c, true, b), 'danger');
        act('Melden', () => openReport(videoId, c.id));
      }
      col.append(bub, acts); row.append(col);
      return row;
    }
    // Erster Tipp fragt nach, zweiter Tipp löscht (kein Browser-Dialog)
    async function delComment(c, asAdmin, b) {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = c.parent_id || !rows.some(r => r.parent_id === c.id) ? 'Wirklich löschen?' : 'Mit Antworten löschen?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = asAdmin ? 'Löschen (Admin)' : 'Löschen'; } }, 4000); return; }
      const { error } = asAdmin ? await C.sb.rpc('admin_delete_video_comment', { p_comment: c.id })
                                : await C.sb.from('video_comments').delete().eq('id', c.id).eq('user_id', C.me.id);
      if (error) return fail(error, 'Löschen fehlgeschlagen');
      reload();
    }
    form.onsubmit = async e => {
      e.preventDefault();
      const body = inp.value.trim(); if (!body || bannedStop()) return;
      send.disabled = true;
      const { data, error } = await C.sb.from('video_comments').insert({ video_id: videoId, user_id: C.me.id, body, parent_id: replyTo?.id || null }).select('id').single();
      send.disabled = false;
      if (error) return fail(error, 'Kommentar fehlgeschlagen');
      inp.value = ''; inp.style.height = ''; form.classList.remove('has-text'); setReply(null);
      reload(data?.id);
    };
    reload();
  });
}

/* ---------- Hinzufügen: Link oder Upload ---------- */
function openAdd() {
  if (bannedStop()) return;
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video hinzufügen'));
    const row = C.mk('div', 'vu-pick');
    const l = C.mk('button', 'ghost'); l.type = 'button'; l.append(vico('link'), C.mk('span', null, 'Link einfügen'), C.mk('small', null, 'YouTube Shorts, TikTok, Instagram, Vimeo'));
    l.onclick = () => openLinkPost('');
    const u = C.mk('button', 'ghost'); u.type = 'button'; u.append(vico('film'), C.mk('span', null, 'Video hochladen'), C.mk('small', null, `Eigenes Video, bis ${LIM.sec} Sekunden`));
    u.onclick = openUpload;
    row.append(l, u); box.append(row);
    if (V.ext === false) { l.disabled = true; box.append(C.mk('p', 'hint', 'Links gehen erst, wenn der Admin migration-25.sql ausgeführt hat.')); }
  });
}

// Link-Vorschau (Titel, Bild, Ziel nach Weiterleitungen) über die Edge Function link-preview
async function linkMeta(url) {
  try {
    const p = C.sb.functions?.invoke('link-preview', { body: { url } });
    if (!p) return null;
    const { data, error } = await Promise.race([p, new Promise(r => setTimeout(() => r({ error: 'timeout' }), 9000))]);
    if (error || !data?.ok) return null;
    const str = (v, n) => typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, n) : '';
    const https = v => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
    return { title: str(data.title, 200), image: https(data.image), final: https(data.final_url) };
  } catch { return null; }
}
// Vorschaubilder nur von den Bild-Servern der Plattformen (wie video_thumb_ok in migration-25.sql)
const THUMB_OK = /^https:\/\/([a-z0-9-]+\.)*(ytimg\.com|ggpht\.com|tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|ibyteimg\.com|cdninstagram\.com|fbcdn\.net|vimeocdn\.com)\//i;

function openLinkPost(prefill) {
  if (bannedStop()) return;
  if (V.ext === false) return C.toast('Links gehen erst, wenn der Admin migration-25.sql ausgeführt hat');
  let cur = null, meta = null, seq = 0;
  C.openModal(box => {
    box.classList.add('vl-box');
    box.append(C.mk('h3', null, 'Link einfügen'));
    box.append(C.mk('p', 'hint', 'Kopiere in YouTube, TikTok, Instagram oder Vimeo den Link (Teilen → Link kopieren) und füge ihn hier ein. Das Video bleibt dort und wird im Feed mit dem offiziellen Player abgespielt.'));
    const row = C.mk('div', 'vl-row');
    const inp = C.mk('input', 'vl-url'); inp.type = 'url'; inp.inputMode = 'url'; inp.autocomplete = 'off'; inp.placeholder = 'https://youtube.com/shorts/…'; inp.setAttribute('aria-label', 'Video-Link');
    const paste = C.mk('button', 'ghost', 'Einfügen'); paste.type = 'button';
    paste.onclick = async () => { try { const t = await navigator.clipboard.readText(); if (t) { inp.value = t.trim(); check(); } } catch { C.toast('Einfügen nicht erlaubt. Tippe lange ins Feld und wähle „Einsetzen“.'); inp.focus(); } };
    if (!navigator.clipboard?.readText) paste.classList.add('hidden');
    row.append(inp, paste);
    const prev = C.mk('div', 'vl-prev hidden');
    const msg = C.mk('p', 'vl-msg hidden');
    const desc = C.mk('textarea', 'vu-desc'); desc.maxLength = LIM.desc; desc.rows = 2; desc.placeholder = 'Beschreibung (optional)'; desc.setAttribute('aria-label', 'Beschreibung');
    const count = C.mk('small', 'vu-count', `0 / ${LIM.desc}`);
    desc.oninput = () => { count.textContent = `${desc.value.length} / ${LIM.desc}`; };
    const go = C.mk('button', 'gold', 'Posten'); go.type = 'button'; go.disabled = true;
    box.append(row, msg, prev, desc, count, go);
    const say = (t, bad) => { msg.textContent = t || ''; msg.classList.toggle('hidden', !t); msg.classList.toggle('bad', !!bad); };

    function drawPrev() {
      prev.replaceChildren(); prev.classList.toggle('hidden', !cur);
      if (!cur) return;
      const th = C.mk('div', 'vl-th src-' + cur.source);
      const t = meta?.image && THUMB_OK.test(meta.image) ? meta.image : thumbFor(cur.source, cur.id);
      if (t) th.style.backgroundImage = `url("${t.replace(/"/g, '%22')}")`;
      th.append(vico('play'));
      const tx = C.mk('div', 'grow');
      tx.append(C.mk('span', 'vl-src', SOURCES[cur.source].name + (cur.short ? ' Shorts' : '')), C.mk('b', null, meta?.title || (meta === null ? 'Lade Vorschau…' : 'Ohne Titel')));
      prev.append(th, tx);
    }
    async function check() {
      const my = ++seq, val = inp.value.trim();
      cur = null; meta = undefined; go.disabled = true; drawPrev(); say('');
      if (!val) return;
      let pv = parseVideoLink(val);
      if (!pv) return say('Das ist kein unterstützter Video-Link. Es gehen YouTube (auch Shorts), TikTok, Instagram und Vimeo.', true);
      if (pv.resolve) {
        say('Kurzlink wird geprüft…');
        const m = await linkMeta(pv.url); if (my !== seq) return;
        const real = m?.final && parseVideoLink(m.final);
        if (!real || real.resolve) return say('Dieser Kurzlink ließ sich nicht öffnen. Öffne das Video in TikTok im Browser und kopiere den langen Link (tiktok.com/@name/video/…).', true);
        pv = real; meta = m; say('');
      }
      cur = pv;
      const dupe = [...V.all.values()].find(v => isLink(v) && v.source === pv.source && v.ext_id === pv.id);
      if (dupe) {
        say('Dieses Video ist schon im Feed.');
        const b = C.mk('button', 'ghost sm', 'Ansehen'); b.type = 'button'; b.onclick = () => { C.closeModal(); show(C, V.root).then(() => jumpTo(dupe.id)); };
        msg.append(' ', b); drawPrev(); return;
      }
      go.disabled = false;
      if (meta === undefined) { meta = null; drawPrev(); const m = await linkMeta(pv.url); if (my !== seq) return; meta = m || { title: '' }; }
      drawPrev();
    }
    let t = 0;
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(check, 250); });
    inp.addEventListener('paste', () => setTimeout(check, 0));
    go.onclick = async () => {
      if (!cur || bannedStop()) return;
      go.disabled = true; go.textContent = 'Wird gepostet…';
      const thumb = meta?.image && THUMB_OK.test(meta.image) ? meta.image : thumbFor(cur.source, cur.id);
      const row = { id: crypto.randomUUID(), kind: 'link', source: cur.source, ext_id: cur.id, ext_url: cur.url, ext_title: meta?.title || null, ext_thumb: thumb || null,
                    description: desc.value.trim().slice(0, LIM.desc), user_id: C.me.id };
      const { data, error } = await C.sb.from('videos').insert(row).select('id').single();
      go.textContent = 'Posten';
      if (error) {
        go.disabled = false;
        if (/schon im Feed|duplicate|videos_link_once/i.test(error.message)) { await load(); return say('Dieses Video ist schon im Feed.', true); }
        if (C.isMissingColumn?.(error) || /column .*kind|schema cache/i.test(error.message)) return say('Links gehen erst, wenn der Admin migration-25.sql ausgeführt hat.', true);
        return fail(error, 'Posten fehlgeschlagen');
      }
      C.closeModal(); C.toast('Im Feed gepostet');
      await load();
      if (V.visible && data?.id) jumpTo(data.id);
    };
    if (prefill) { inp.value = prefill; check(); } else setTimeout(() => inp.focus(), 50);
  });
}

/* ---------- Mitteilungen (Glocke) ---------- */
const NOTIF_TEXT = {
  like: (who, n) => n > 1 ? `Dein Video gefällt ${who} und ${n - 1} ${n === 2 ? 'weiteren Person' : 'weiteren'}` : `Dein Video gefällt ${who}`,
  comment: (who, n) => n > 1 ? `${who} und ${n - 1} ${n === 2 ? 'weitere Person haben' : 'weitere haben'} dein Video kommentiert` : `${who} hat dein Video kommentiert`,
  reply: (who, n) => n > 1 ? `${who} und ${n - 1} ${n === 2 ? 'weitere Person haben' : 'weitere haben'} auf deinen Kommentar geantwortet` : `${who} hat auf deinen Kommentar geantwortet`,
  follow: (who, n) => n > 1 ? `${who} und ${n - 1} ${n === 2 ? 'weitere Person folgen' : 'weitere folgen'} dir jetzt` : `${who} folgt dir jetzt`,
  new_video: who => `${who} hat ein neues Video gepostet`,
};
function openNotifs() {
  if (V.ext === false) return C.toast('Mitteilungen gehen erst, wenn der Admin migration-25.sql ausgeführt hat');
  C.openModal(box => {
    box.classList.add('vn-box');
    const h = C.mk('div', 'vn-head'); h.append(C.mk('h3', null, 'Mitteilungen'));
    const gear = vbtn('icon vn-gear', 'gear', 'Push-Einstellungen für Videos', () => prefsSheet()); h.append(gear);
    const list = C.mk('div', 'vn-list'); list.append(C.mk('p', 'vf-note', 'Lade…'));
    box.append(h, list);
    (async () => {
      const { data, error } = await C.sb.from('video_notifications').select('id,kind,video_id,actor_ids,actor_count,comment_id,body,created_at,updated_at,read_at')
        .eq('user_id', C.me.id).order('updated_at', { ascending: false }).limit(60);
      if (error) { list.replaceChildren(C.mk('p', 'vf-note bad', errText(error))); return; }
      const rows = data || [];
      await Promise.all([...new Set(rows.flatMap(r => r.actor_ids || []))].map(u => C.userOf(u).catch(() => null)));
      list.replaceChildren();
      if (!rows.length) list.append(emptyState('Noch keine Mitteilungen', 'Hier siehst du, wenn jemand deine Videos liked, kommentiert oder dir folgt.'));
      rows.forEach(r => list.append(notifRow(r)));
      if (rows.some(r => !r.read_at)) {
        const { error: e2 } = await C.sb.rpc('video_notifs_read', { p_kinds: null });
        if (!e2) { V.counts = { new_videos: 0, activity: 0 }; paintCounts(); }
      }
    })();
  });
}
function notifRow(r) {
  const actor = r.actor_ids?.[0], u = C.users.get(actor), n = Math.max(1, Number(r.actor_count) || 1);
  const row = C.mk('button', 'vn-row' + (r.read_at ? '' : ' unread')); row.type = 'button';
  row.append(C.avatar(u || { username: '?' }, 'sm'));
  const t = C.mk('div', 'grow');
  t.append(C.mk('span', 'vn-text', (NOTIF_TEXT[r.kind] || (w => w))(u?.username || 'Jemand', n)));
  if (r.body && (r.kind === 'comment' || r.kind === 'reply')) t.append(C.mk('span', 'vn-body', `„${r.body}“`));
  t.append(C.mk('small', null, fmtRel(r.updated_at || r.created_at)));
  row.append(t);
  const v = r.video_id && V.all.get(r.video_id);
  if (r.kind === 'follow' && actor) {
    if (!V.following.has(actor) && actor !== C.me.id) { const fb = followBtn(actor); fb.textContent = 'Zurückfolgen'; row.append(fb); }
    row.onclick = () => openUser(actor);
  } else {
    if (v) { const th = C.mk('span', 'vn-th'); setThumb(th, v); row.append(th); }
    row.onclick = () => {
      if (!r.video_id || !V.all.has(r.video_id)) return C.toast('Dieses Video gibt es nicht mehr');
      C.closeModal(); show(C, V.root).then(() => { jumpTo(r.video_id); if (r.kind === 'comment' || r.kind === 'reply') setTimeout(() => openComments(r.video_id), 350); });
    };
  }
  return row;
}

/* ---------- Push-Einstellungen für Videos ---------- */
async function prefsSheet() {
  const { data, error } = await C.sb.rpc('video_get_prefs', {});
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Mitteilungen für Videos'));
    if (error) { box.append(C.mk('p', 'hint bad', /video_get_prefs|PGRST202|function/i.test(error.message || '') ? 'Geht erst, wenn der Admin migration-25.sql ausgeführt hat.' : errText(error))); return; }
    box.append(C.mk('p', 'hint', 'Push-Mitteilungen aufs Gerät (wenn unter Einstellungen → Mitteilungen die Hinweise an sind). In der App unter der Glocke siehst du immer alles. Mehrere Likes oder Kommentare zum selben Video kommen gebündelt als eine Mitteilung.'));
    const g = C.mk('div', 'sgrp');
    const p = { ...data };
    [['likes', 'Likes auf meine Videos'], ['comments', 'Kommentare und Antworten'], ['follows', 'Neue Follower'], ['new_videos', 'Neue Videos von Leuten, denen ich folge']].forEach(([k, label]) => {
      const r = C.mk('div', 'srow'), t = C.mk('div', 'grow'); t.append(C.mk('span', null, label));
      const b = C.mk('button', 'sw'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-label', label); b.append(C.mk('span', 'knob'));
      const set = v => { b.classList.toggle('on', !!v); b.setAttribute('aria-checked', v ? 'true' : 'false'); };
      set(p[k] !== false);
      b.onclick = async () => {
        const nv = !(p[k] !== false); set(nv); b.disabled = true;
        const { data: d2, error: e2 } = await C.sb.rpc('video_set_prefs', { p: { [k]: nv } });
        b.disabled = false;
        if (e2) { set(!nv); return fail(e2, 'Speichern fehlgeschlagen'); }
        Object.assign(p, d2 || { [k]: nv });
      };
      r.append(t, b); g.append(r);
    });
    box.append(g);
  });
}

/* ---------- Profil einer Person (Videos, Follower) ---------- */
async function openUser(uid) {
  await C.userOf(uid).catch(() => null);
  const u = C.users.get(uid), mine = uid === C.me.id;
  const list = [...V.all.values()].filter(v => v.user_id === uid).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  C.openModal(box => {
    box.classList.add('vp-box');
    const head = C.mk('div', 'vp-head');
    head.append(C.avatar(u || { username: '?' }, 'vp-av'));
    const t = C.mk('div', 'grow'); t.append(C.mk('h3', null, u?.username || 'Unbekannt'));
    const stats = C.mk('div', 'vg-stats');
    const stat = (n, label, fn) => { const b = C.mk(fn ? 'button' : 'span', 'vg-stat2'); if (fn) { b.type = 'button'; b.onclick = fn; } b.append(C.mk('b', null, n == null ? '–' : cnt(n)), C.mk('small', null, label)); stats.append(b); return b; };
    stat(list.length, list.length === 1 ? 'Video' : 'Videos');
    const fo = stat(null, 'Follower', () => openFollowList(uid, 'followers'));
    const fg = stat(null, 'Folgt', () => openFollowList(uid, 'following'));
    stat(list.reduce((a, v) => a + Number(v.like_count || 0), 0), 'Likes');
    t.append(stats); head.append(t); box.append(head);
    followCounts(uid).then(c => { if (c) { fo.querySelector('b').textContent = cnt(c.followers); fg.querySelector('b').textContent = cnt(c.following); } });
    if (!mine && V.ext !== false) {
      const fb = followBtn(uid, true);
      const orig = fb.onclick; fb.onclick = async e => { await orig(e); followCounts(uid).then(c => { if (c) fo.querySelector('b').textContent = cnt(c.followers); }); };
      box.append(fb);
    }
    if (list.length) {
      const g = gridOf(list); g.classList.add('vp-grid');
      g.querySelectorAll('.vg-cell').forEach((c, i) => { c.onclick = () => { C.closeModal(); show(C, V.root).then(() => openPlayer(list.map(x => x.id), i)); }; });
      box.append(g);
    } else box.append(C.mk('p', 'vf-note', 'Noch keine Videos.'));
  });
}
async function openFollowList(uid, which) {
  if (V.ext === false) return;
  const col = which === 'followers' ? 'follower_id' : 'followee_id', by = which === 'followers' ? 'followee_id' : 'follower_id';
  const { data, error } = await C.sb.from('follows').select(`${col},created_at`).eq(by, uid).order('created_at', { ascending: false }).limit(500);
  if (error) return fail(error, 'Laden fehlgeschlagen');
  const ids = (data || []).map(r => r[col]);
  await Promise.all(ids.map(u => C.userOf(u).catch(() => null)));
  const name = uid === C.me.id ? null : C.users.get(uid)?.username;
  C.openModal(box => {
    box.append(C.mk('h3', null, which === 'followers' ? (name ? `Follower von ${name}` : 'Deine Follower') : (name ? `${name} folgt` : 'Du folgst')));
    const l = C.mk('div', 'vfo-list');
    ids.forEach(id => l.append(personRow(id)));
    if (!ids.length) l.append(C.mk('p', 'vf-note', which === 'followers' ? 'Noch keine Follower.' : 'Noch niemandem gefolgt.'));
    box.append(l);
  });
}

/* ---------- Karte im Chat für geteilte Videos (#video=<id>) ---------- */
const cardMemo = new Map();
export async function chatCard(ctx, slot, id) {
  C = C || ctx;
  await loadCss();
  if (!cardMemo.has(id)) cardMemo.set(id, ctx.sb.rpc('video_feed', { p_id: id }).then(({ data, error }) => (error ? undefined : data?.[0] || null)));
  const v = await cardMemo.get(id);
  if (v === undefined) { cardMemo.delete(id); return; }   // Fehler: der Link bleibt als Text stehen
  const card = ctx.mk('button', 'vcard' + (v ? '' : ' gone')); card.type = 'button';
  if (!v) { card.append(ctx.mk('span', 'vcard-t', 'Dieses Video gibt es nicht mehr')); card.disabled = true; slot.replaceChildren(card); return; }
  await ctx.userOf(v.user_id).catch(() => null);
  const th = ctx.mk('span', 'vcard-th'); th.append(vico('play'));
  if (isLink(v)) { const t = linkThumb(v); if (t) th.style.backgroundImage = `url("${t.replace(/"/g, '%22')}")`; }
  else if (v.poster_path) posterUrl(v.poster_path).then(u => { th.style.backgroundImage = `url("${u}")`; }, () => {});
  const tx = ctx.mk('span', 'vcard-tx');
  tx.append(ctx.mk('small', null, isLink(v) ? `${SOURCES[v.source]?.name || 'Video'} · im Videos-Tab` : 'Video im Videos-Tab'),
    ctx.mk('b', null, v.description || v.ext_title || 'Video'), ctx.mk('span', null, `von ${ctx.users.get(v.user_id)?.username || 'Unbekannt'} · ♥ ${cnt(v.like_count)}`));
  card.append(th, tx);
  card.onclick = e => { e.stopPropagation(); location.hash = 'video=' + v.id; };
  slot.replaceChildren(card);
}

/* ---------- Hochladen ---------- */
// Freier Videospeicher (alle Nutzer zusammen höchstens 500 MB). null = unbekannt (dann entscheidet der Server).
async function loadQuota() {
  try {
    const { data, error } = await C.sb.rpc('video_quota', {});
    if (error || !data) return null;
    return { used: Number(data.used_bytes) || 0, max: Number(data.max_bytes) || LIM.totalMB * 1048576 };
  } catch { return null; }
}
const mb = n => (n / 1048576).toLocaleString('de-DE', { maximumFractionDigits: n < 10 * 1048576 ? 1 : 0 });
async function openUpload() {
  if (bannedStop()) return;
  const q = V.quota = await loadQuota();
  const free = q ? Math.max(0, q.max - q.used) : null;
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video hochladen'));
    if (free != null && free < LIM.bytes) {
      box.append(C.mk('p', null, `Der Speicher für Videos ist voll (${mb(q.used)} von ${mb(q.max)} MB belegt). Lösche ältere Videos unter „Meine“, dann ist wieder Platz.`));
      const m = C.mk('button', 'gold', 'Zu meinen Videos'); m.type = 'button'; m.onclick = () => { C.closeModal(); setMode('mine'); }; box.append(m);
      return;
    }
    box.append(C.mk('p', null, `Höchstens ${LIM.sec} Sekunden. ${free != null ? `Noch ${mb(free)} MB von ${mb(q.max)} MB Videospeicher frei (für alle zusammen). ` : ''}Alle angemeldeten Nutzer können das Video sehen.`));
    const pick = (capture) => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'video/*';
      if (capture) i.setAttribute('capture', 'environment');
      i.onchange = () => { const f = i.files?.[0]; if (f) prepareUpload(box, f); };
      i.click();
    };
    const row = C.mk('div', 'vu-pick');
    const g = C.mk('button', 'ghost'); g.type = 'button'; g.append(vico('image'), C.mk('span', null, 'Aus Galerie wählen')); g.onclick = () => pick(false);
    const r = C.mk('button', 'ghost'); r.type = 'button'; r.append(vico('camera'), C.mk('span', null, 'Jetzt aufnehmen')); r.onclick = () => pick(true);
    row.append(g, r); box.append(row);
    box.append(C.mk('p', 'hint', 'Tipp: Kürze lange Videos vorher in der Fotos-App. Die App verkleinert das Video vor dem Hochladen, damit der Speicher für alle reicht.'));
  });
}

function readMeta(url) {
  return new Promise((res, rej) => {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = url;
    const to = setTimeout(() => rej(new Error('Video kann nicht gelesen werden')), 15000);
    const done = () => { clearTimeout(to); res({ duration: v.duration, width: v.videoWidth, height: v.videoHeight }); v.removeAttribute('src'); v.load(); };
    v.onloadedmetadata = () => {
      if (Number.isFinite(v.duration)) return done();
      // Manche WebM-Dateien (z. B. aus MediaRecorder) haben keine Längenangabe: ans Ende springen, dann ist sie bekannt
      v.ondurationchange = () => { if (Number.isFinite(v.duration)) { v.ondurationchange = null; done(); } };
      v.currentTime = 1e101;
    };
    v.onerror = () => { clearTimeout(to); rej(new Error('Dieses Videoformat wird nicht unterstützt')); };
  });
}

async function prepareUpload(box, file) {
  if (!/^video\//.test(file.type || 'video/')) return C.toast('Bitte ein Video wählen');
  const src = URL.createObjectURL(file);
  let meta;
  try { meta = await readMeta(src); } catch (e) { URL.revokeObjectURL(src); return C.toast(errText(e)); }
  if (!Number.isFinite(meta.duration) || meta.duration <= 0) { URL.revokeObjectURL(src); return C.toast('Die Länge des Videos ist unbekannt'); }
  if (meta.duration > LIM.sec + 0.5) { URL.revokeObjectURL(src); return C.toast(`Das Video ist ${Math.round(meta.duration)} s lang. Höchstens ${LIM.sec} s, bitte vorher kürzen.`); }

  box.querySelectorAll(':scope > :not(.mbar)').forEach(n => n.remove());
  box.append(C.mk('h3', null, 'Video hochladen'));
  const prev = document.createElement('video'); prev.className = 'vu-prev'; prev.src = src; prev.muted = true; prev.playsInline = true; prev.setAttribute('playsinline', ''); prev.loop = true; prev.autoplay = true;
  prev.play?.().catch(() => {});
  const desc = C.mk('textarea', 'vu-desc'); desc.maxLength = LIM.desc; desc.rows = 2; desc.placeholder = 'Beschreibung (optional)'; desc.setAttribute('aria-label', 'Beschreibung');
  const count = C.mk('small', 'vu-count', `0 / ${LIM.desc}`);
  desc.oninput = () => { count.textContent = `${desc.value.length} / ${LIM.desc}`; };
  const info = C.mk('p', 'hint', `${Math.round(meta.duration)} s · ${(file.size / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`);
  const status = C.mk('div', 'vu-status hidden'), stT = C.mk('span', null, ''), stBar = C.mk('div', 'vu-bar'), stFill = C.mk('i');
  stBar.append(stFill); status.append(stT, stBar);
  const go = C.mk('button', 'gold', 'Hochladen'); go.type = 'button';
  box.append(prev, desc, count, info, status, go);

  // Fürs Verkleinern ein eigenes Video-Element vorbereiten, damit play() beim Tippen sofort startet (iOS)
  const needsTranscode = !(file.size <= SMALL_ENOUGH && /mp4/i.test(file.type)) && canTranscode();
  let prepared = null;
  if (needsTranscode) prepared = prepareTranscode(src, meta);

  go.onclick = async () => {
    if (bannedStop()) return;
    go.disabled = true; desc.disabled = true; prev.pause();
    status.classList.remove('hidden');
    const setSt = (t, p) => { stT.textContent = t; stFill.style.width = p == null ? '100%' : Math.round(p * 100) + '%'; stBar.classList.toggle('indet', p == null); };
    let blob = file, type = file.type || 'video/mp4';
    try {
      if (prepared) {
        setSt('Video wird verkleinert… Bitte die App offen lassen.', 0);
        try {
          const out = await runTranscode(prepared, p => setSt(`Video wird verkleinert… ${Math.round(p * 100)} %`, p));
          if (out.size > 0 && out.size < file.size) { blob = out; type = out.type; }
        } catch (e) {
          console.warn('Verkleinern fehlgeschlagen', e);
          if (file.size > LIM.bytes) throw new Error('Das Video ist zu groß und konnte auf diesem Gerät nicht verkleinert werden. Bitte kürzer aufnehmen.');
        }
      }
      if (blob.size > LIM.bytes) throw new Error(`Das Video ist größer als ${LIM.bytes / 1048576} MB. Bitte kürzer aufnehmen.`);
      if (V.quota && blob.size > V.quota.max - V.quota.used) throw new Error('Der Speicher für Videos ist voll');
      setSt('Vorschaubild…', null);
      const poster = await grabPoster(src).catch(() => null);
      setSt('Wird hochgeladen…', null);
      await uploadVideo(blob, type, poster, meta, desc.value);
      URL.revokeObjectURL(src);
      C.closeModal(); C.toast('Video hochgeladen');
      await load(); setMode('mine', true);
    } catch (e) {
      go.disabled = false; desc.disabled = false; status.classList.add('hidden');
      fail(e, 'Hochladen fehlgeschlagen');
    }
  };
}

async function uploadVideo(blob, type, poster, meta, description) {
  const id = crypto.randomUUID();
  const ext = /webm/i.test(type) ? 'webm' : /quicktime/i.test(type) ? 'mov' : 'mp4';
  const ct = ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : 'video/mp4';
  const path = `${C.me.id}/${id}.${ext}`, pPath = poster ? `${C.me.id}/${id}.jpg` : null;
  const st = C.sb.storage.from('videos');
  const { error: e1 } = await st.upload(path, blob, { contentType: ct, upsert: false, cacheControl: '31536000' });
  if (e1) throw new Error(/row-level security|policy/i.test(e1.message) ? 'Hochladen nicht erlaubt (Limit erreicht oder Speicher voll)' : e1.message);
  if (pPath) { const { error: e2 } = await st.upload(pPath, poster, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' }); if (e2) poster = null; }
  const { error: e3 } = await C.sb.from('videos').insert({
    id, user_id: C.me.id, path, poster_path: poster ? pPath : null, description: description.trim().slice(0, LIM.desc),
    duration: Math.min(LIM.sec + 0.9, Math.round(meta.duration * 10) / 10), width: meta.width || null, height: meta.height || null,
  });
  if (e3) { st.remove([path, pPath].filter(Boolean)); throw e3; }
}

// Vorschaubild: ein Bild nach etwa einer halben Sekunde, höchstens 640 px
function grabPoster(src) {
  return new Promise((res, rej) => {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
    const to = setTimeout(() => rej(new Error('timeout')), 10000);
    v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      clearTimeout(to);
      const s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas'); c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
      if (!c.width || !c.height) return rej(new Error('leer'));
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.toBlob(b => b ? res(b) : rej(new Error('leer')), 'image/jpeg', 0.72);
    };
    v.onerror = () => { clearTimeout(to); rej(new Error('fehler')); };
  });
}

/* ---------- Verkleinern im Browser (ohne Build-Schritt) ----------
   Das Video wird in Echtzeit abgespielt, auf ein Canvas mit höchstens 720 px (kurze Seite) gezeichnet
   und mit MediaRecorder neu aufgenommen (H.264/MP4, wo möglich, sonst WebM), etwa 1,2 Mbit/s.
   Dauert so lange wie das Video. Klappt es nicht, wird das Original genommen, wenn es klein genug ist. */
function pickMime() {
  if (!window.MediaRecorder?.isTypeSupported) return null;
  return ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || null;
}
function canTranscode() { return !!(pickMime() && HTMLCanvasElement.prototype.captureStream); }
function prepareTranscode(src, meta) {
  const v = document.createElement('video'); v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.src = src;
  v.style.cssText = 'position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(v);
  const short = Math.min(meta.width || 720, meta.height || 1280), sc = Math.min(1, 720 / (short || 720));
  const w = Math.max(2, Math.round((meta.width || 720) * sc / 2) * 2), h = Math.max(2, Math.round((meta.height || 1280) * sc / 2) * 2);
  return { v, w, h, meta };
}
function runTranscode(pr, onProgress) {
  const { v, w, h, meta } = pr, mime = pickMime();
  // Audio über WebAudio abgreifen (stumm, nicht an die Lautsprecher). Synchron im Tipp starten (iOS).
  let ac = null, stream;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  stream = cv.captureStream(30);
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const s = ac.createMediaElementSource(v), d = ac.createMediaStreamDestination();
    s.connect(d); d.stream.getAudioTracks().forEach(t => stream.addTrack(t));
    v.muted = false; v.volume = 1;
    ac.resume?.();
  } catch { ac = null; v.muted = true; }
  const playP = v.play();
  return new Promise((resolve, reject) => {
    let rec, raf = 0, stopped = false;
    const chunks = [];
    const cleanup = () => {
      stopped = true; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', onVis);
      try { v.pause(); } catch {} v.remove(); try { ac?.close(); } catch {}
      stream.getTracks().forEach(t => t.stop());
    };
    const onVis = () => { if (document.hidden && !stopped) { try { rec?.stop(); } catch {} cleanup(); reject(new Error('App wurde während des Verkleinerns verlassen')); } };
    document.addEventListener('visibilitychange', onVis);
    Promise.resolve(playP).then(() => {
      try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_200_000, audioBitsPerSecond: 96_000 }); }
      catch (e) { cleanup(); return reject(e); }
      rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
      rec.onstop = () => {
        if (stopped && !chunks.length) return;
        cleanup();
        const out = new Blob(chunks, { type: mime.split(';')[0] });
        out.size ? resolve(out) : reject(new Error('leeres Ergebnis'));
      };
      rec.onerror = e => { cleanup(); reject(e.error || new Error('Aufnahme fehlgeschlagen')); };
      const draw = () => {
        if (stopped) return;
        g.drawImage(v, 0, 0, w, h);
        onProgress(Math.min(1, v.currentTime / (meta.duration || v.duration || 1)));
        raf = requestAnimationFrame(draw);
      };
      try { v.currentTime = 0; } catch {}
      rec.start(1000); draw();
      v.onended = () => { if (rec.state !== 'inactive') rec.stop(); };
      // Sicherheitsnetz, falls "ended" ausbleibt
      setTimeout(() => { if (!stopped && rec.state !== 'inactive') rec.stop(); }, (meta.duration + 5) * 1000);
    }, e => { cleanup(); reject(e); });
  });
}
