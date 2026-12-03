// Videos-Tab: kurze Videos der Nutzer im Vollbild-Feed (hochwischen fürs nächste Video).
// Wird von app.js erst geladen, wenn der Tab "Videos" geöffnet wird.
// Sicherheit hängt NICHT an diesem Code: Grenzen, Sperren und Rechte prüft die Datenbank (migration-9.sql).
//
// Datenverkehr sparen (Gratis-Plan): Jede Datei wird pro Gerät nur einmal geladen und im Cache API
// zwischengespeichert (vid-media-v1, vid-poster-v1). Es wird nur das aktuelle und das nächste Video geladen.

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
  else currentFeed()?.resume();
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
    root, mode: 'feed', all: new Map(), order: [], seen: loadSeen(), muted: true,
    loaded: false, loadedAt: 0, visible: true, main: null, player: null,
  };
  root.replaceChildren();
  root.classList.add('vid-root');
  const head = C.mk('header', 'vf-head');
  const seg = C.mk('div', 'vf-seg'); seg.setAttribute('role', 'tablist');
  V.segBtns = [['feed', 'Für dich'], ['saved', 'Gespeichert'], ['mine', 'Meine']].map(([k, t]) => {
    const b = C.mk('button', '', t); b.type = 'button'; b.dataset.k = k; b.setAttribute('role', 'tab');
    b.onclick = () => setMode(k); seg.append(b); return b;
  });
  const up = vbtn('vf-up', 'plus', 'Video hochladen', openUpload);
  head.append(seg, up);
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
const currentFeed = () => V.player || (V.mode === 'feed' ? V.main : null);

async function load() {
  const first = !V.loaded;
  if (first) V.body.replaceChildren(C.mk('p', 'vf-note', 'Lade Videos…'));
  const { data, error } = await C.sb.rpc('video_feed', {});
  if (error) {
    if (first) { const p = C.mk('div', 'vf-empty'); p.append(C.mk('p', null, 'Videos konnten nicht geladen werden.'), C.mk('small', null, errText(error))); const b = C.mk('button', 'ghost', 'Nochmal versuchen'); b.type = 'button'; b.onclick = load; p.append(b); V.body.replaceChildren(p); }
    return;
  }
  const ids = new Set();
  for (const v of data || []) { ids.add(v.id); V.all.set(v.id, Object.assign(V.all.get(v.id) || {}, v)); }
  for (const id of [...V.all.keys()]) if (!ids.has(id)) V.all.delete(id);
  // Reihenfolge: zufällig, ungesehene zuerst. Bei erneutem Laden bleibt die bisherige Reihenfolge,
  // neue Videos kommen direkt hinter das aktuelle (keine Wiederholung in einer Sitzung).
  const fresh = [...ids].filter(id => !V.order.includes(id));
  const unseen = shuffle(fresh.filter(id => !V.seen.has(id))), seen = shuffle(fresh.filter(id => V.seen.has(id)));
  if (!V.order.length) V.order = [...unseen, ...seen];
  else {
    V.order = V.order.filter(id => ids.has(id));
    const at = V.main ? V.main.index() + 1 : 0;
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

function setMode(k, force) {
  if (V.mode === k && !force) { if (k === 'feed') V.main?.resume(); return; }
  V.mode = k;
  V.root.dataset.mode = k;
  V.segBtns.forEach(b => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  V.main?.destroy(); V.main = null;
  closePlayer();
  V.body.replaceChildren();
  if (!V.loaded) return;
  if (k === 'feed') {
    if (!V.order.length) return V.body.append(emptyState('Noch keine Videos', 'Lade das erste hoch: Tippe oben rechts auf +.', true));
    V.main = createFeed(V.body, V.order, 0, { endCard: true });
  } else drawGrid(k);
}
function emptyState(title, text, withUpload) {
  const d = C.mk('div', 'vf-empty'); d.append(vico('film'), C.mk('b', null, title), C.mk('p', null, text));
  if (withUpload) { const b = C.mk('button', 'gold', 'Video hochladen'); b.type = 'button'; b.onclick = openUpload; d.append(b); }
  return d;
}

/* ---------- Raster: Gespeichert und Meine ---------- */
function drawGrid(k) {
  const list = [...V.all.values()].filter(v => k === 'saved' ? v.saved : v.user_id === C.me.id)
    .sort((a, b) => k === 'saved' ? new Date(b.saved_at) - new Date(a.saved_at) : new Date(b.created_at) - new Date(a.created_at));
  const wrap = C.mk('div', 'vg-wrap');
  if (k === 'mine') {
    const n = list.length, info = C.mk('div', 'vg-info');
    info.append(C.mk('span', null, n === 1 ? '1 Video' : `${n} Videos`));
    const b = C.mk('button', 'ghost sm', 'Hochladen'); b.type = 'button'; b.onclick = openUpload; info.append(b);
    wrap.append(info);
  }
  if (!list.length) {
    wrap.append(k === 'saved' ? emptyState('Nichts gespeichert', 'Tippe im Feed auf das Lesezeichen, um ein Video hier zu sammeln.')
                             : emptyState('Noch keine eigenen Videos', `Videos mit höchstens ${LIM.sec} Sekunden. Für alle zusammen gibt es ${LIM.totalMB} MB Speicher.`, true));
    V.body.append(wrap); return;
  }
  const grid = C.mk('div', 'vg-grid');
  list.forEach((v, i) => {
    const cell = C.mk('button', 'vg-cell'); cell.type = 'button';
    cell.setAttribute('aria-label', `Video von ${C.users.get(v.user_id)?.username || 'Unbekannt'}${v.description ? ': ' + v.description : ''}`);
    if (v.poster_path) posterUrl(v.poster_path).then(u => { cell.style.backgroundImage = `url("${u}")`; }, () => {});
    const st = C.mk('span', 'vg-stat'); st.append(vico('heart'), document.createTextNode(cnt(v.like_count))); cell.append(st);
    cell.append(C.mk('span', 'vg-dur', `0:${String(Math.round(v.duration)).padStart(2, '0')}`));
    cell.onclick = () => openPlayer(list.map(x => x.id), i);
    grid.append(cell);
  });
  wrap.append(grid); V.body.append(wrap);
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
  if (V.mode !== 'feed') { V.body.replaceChildren(); drawGrid(V.mode); }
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
    box.append(vico('film'), C.mk('b', null, 'Du hast alle Videos gesehen'), C.mk('p', null, 'Schau später wieder vorbei oder lade selbst eins hoch.'));
    const again = C.mk('button', 'ghost', 'Neu mischen'); again.type = 'button';
    again.onclick = () => { V.order = shuffle([...V.order]); setMode('feed', true); };
    const up = C.mk('button', 'gold', 'Video hochladen'); up.type = 'button'; up.onclick = openUpload;
    box.append(again, up); end.append(box); feed.append(end);
  }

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
    const v = V.all.get(id), el = C.mk('div', 'vf-item'); el.dataset.id = id;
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
    const av = C.avatar(u || { username: '?' }, 'vf-av'); av.title = u?.username || '';
    const likeB = railBtn('heart', 'Gefällt mir', cnt(v.like_count), () => toggleLike(id));
    const comB = railBtn('comment', 'Kommentare', cnt(v.comment_count), () => openComments(id));
    const saveB = railBtn('bookmark', 'Speichern', v.saved ? 'Gespeichert' : 'Speichern', () => toggleSave(id));
    const shareB = railBtn('share', 'Teilen', 'Teilen', () => share(id));
    const moreB = railBtn('more', 'Mehr', '', () => openMore(id));
    rail.append(av, likeB, comB, saveB, shareB, moreB);
    Object.assign(it, { likeB, comB, saveB });

    // Unten: Name und Beschreibung
    const meta = C.mk('div', 'vf-meta');
    meta.append(C.mk('b', 'vf-user', u?.username || 'Unbekannt'));
    if (v.description) {
      const d = C.mk('p', 'vf-desc', v.description);
      d.onclick = e => { e.stopPropagation(); d.classList.toggle('open'); };
      meta.append(d);
    }
    meta.append(C.mk('small', 'vf-when', fmtRel(v.created_at)));

    // Tippen: Ton an/aus. Doppeltippen: Gefällt mir.
    let last = 0, t = 0;
    tap.onclick = e => {
      const now = Date.now();
      if (now - last < 300) { clearTimeout(t); last = 0; popHeart(it, e); if (!V.all.get(id)?.liked) toggleLike(id); return; }
      last = now; t = setTimeout(() => { last = 0; toggleMute(); }, 260);
    };
    frame.append(poster, tap, heart, muteInd, rail, meta, prog);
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
    if (!it.video) {
      const vid = document.createElement('video');
      vid.className = 'vf-video'; vid.playsInline = true; vid.setAttribute('playsinline', ''); vid.setAttribute('webkit-playsinline', '');
      vid.loop = true; vid.muted = V.muted; vid.preload = 'auto'; vid.disablePictureInPicture = true;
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
    items.forEach((x, j) => { if (x.video && Math.abs(j - i) > 1) { x.video.pause(); x.video.removeAttribute('src'); x.video.load(); x.video.remove(); x.video = null; x.el.classList.remove('playing'); } });
  }
  function deactivate() {
    const it = items[active];
    if (it?.video) { it.video.pause(); try { it.video.currentTime = 0; } catch {} it.el.classList.remove('playing'); }
    active = -1;
  }
  return {
    el: feed,
    index: () => Math.max(0, active),
    count: () => items.length,
    pause() { paused = true; items[active]?.video?.pause(); },
    resume() { paused = false; const v = items[active]?.video; if (v && v.src && V.visible) play(v); else if (active < 0 && items.length) { const i = Math.round(feed.scrollTop / (feed.clientHeight || 1)); if (items[i]) activate(i); } },
    step(d) { const i = Math.max(0, Math.min(items.length - (opts.endCard ? 0 : 1), (active < 0 ? Math.round(feed.scrollTop / (feed.clientHeight || 1)) : active) + d)); const el = items[i]?.el || feed.lastElementChild; feed.scrollTo({ top: el.offsetTop, behavior: 'smooth' }); },
    repaint(id) { items.filter(x => x.id === id).forEach(paintItem); },
    remove(id) {
      const k = items.findIndex(x => x.id === id); if (k < 0) return;
      const [it] = items.splice(k, 1); io.unobserve(it.el); near.unobserve(it.el); it.video?.pause(); it.el.remove();
      if (k === active) { active = -1; setTimeout(() => this.resume(), 50); } else if (k < active) active--;
    },
    syncMute() { const v = items[active]?.video; if (v) { v.muted = V.muted; if (!V.muted && v.paused && !paused) play(v); } items.forEach(paintMute); },
    destroy() { dead = true; io.disconnect(); near.disconnect(); items.forEach(x => { if (x.video) { x.video.pause(); x.video.removeAttribute('src'); x.video.load(); } }); feed.remove(); },
  };
}
function paintItem(it) {
  const v = V.all.get(it.id); if (!v) return;
  it.likeB.classList.toggle('on', !!v.liked); it.likeB.setAttribute('aria-pressed', String(!!v.liked)); it.likeB.querySelector('span').textContent = cnt(v.like_count);
  it.comB.querySelector('span').textContent = cnt(v.comment_count);
  it.saveB.classList.toggle('on', !!v.saved); it.saveB.setAttribute('aria-pressed', String(!!v.saved)); it.saveB.querySelector('span').textContent = v.saved ? 'Gespeichert' : 'Speichern';
  paintMute(it);
}
function paintMute(it) {
  it.muteInd.replaceChildren(vico(V.muted ? 'mute' : 'sound'));
  it.el.classList.toggle('muted', V.muted);
}
function play(vid) {
  vid.muted = V.muted;
  const p = vid.play();
  if (p) p.catch(() => {
    // iOS: Ton nur nach einer Berührung. Dann stumm weiterspielen.
    if (!vid.muted) { V.muted = true; vid.muted = true; repaintAll(); vid.play().catch(() => {}); }
  });
}
function toggleMute() {
  V.muted = !V.muted;
  V.main?.syncMute(); V.player?.syncMute();
  document.querySelectorAll('.vf-item').forEach(el => { el.classList.add('flash-mute'); setTimeout(() => el.classList.remove('flash-mute'), 700); });
}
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
async function share(id) {
  const url = location.origin + location.pathname + '#video=' + id;
  const v = V.all.get(id), who = C.users.get(v?.user_id)?.username;
  try {
    if (navigator.share) { await navigator.share({ title: 'Video' + (who ? ' von ' + who : ''), text: v?.description || '', url }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); C.toast('Link kopiert'); } catch { C.toast(url); }
}

/* ---------- Mehr: Melden, Löschen ---------- */
function openMore(id) {
  const v = V.all.get(id); if (!v) return;
  const mine = v.user_id === C.me.id, admin = C.isSiteAdmin();
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video'));
    const list = C.mk('div', 'vf-menu');
    if (!mine) list.append(menuBtn('Video melden', () => openReport(id, null)));
    if (mine) list.append(menuBtn('Video löschen', () => confirmDelete(id, false), true));
    else if (admin) list.append(menuBtn('Als Admin löschen', () => confirmDelete(id, true), true));
    list.append(menuBtn('Link kopieren', async () => { C.closeModal(); try { await navigator.clipboard.writeText(location.origin + location.pathname + '#video=' + id); C.toast('Link kopiert'); } catch { C.toast('Kopieren nicht möglich'); } }));
    box.append(list);
  });
}
function menuBtn(text, fn, danger) { const b = C.mk('button', 'ghost vf-mbtn' + (danger ? ' danger' : ''), text); b.type = 'button'; b.onclick = fn; return b; }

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
    box.append(C.mk('p', null, 'Das Video wird mit allen Likes und Kommentaren gelöscht. Das lässt sich nicht rückgängig machen.'));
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
  C.sb.storage.from('videos').remove(paths).catch?.(() => {});
  V.all.delete(id); V.order = V.order.filter(x => x !== id);
  V.main?.remove(id); V.player?.remove(id);
  if (V.player && !V.player.count()) closePlayer();
  else if (V.mode !== 'feed' && !V.player) { V.body.replaceChildren(); drawGrid(V.mode); }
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
