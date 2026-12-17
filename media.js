// Geteilte Medien pro Chat: Fotos (Raster nach Monaten, Vollbild mit Wischen), Links und Sprachnachrichten.
// Wird erst beim Öffnen geladen (dynamic import aus app.js). Liest nur Nachrichten, die der Nutzer ohnehin sehen darf (RLS).
// Datenvolumen (Gratis-Plan): Fotos werden seitenweise geholt und erst beim Sichtbarwerden geladen (loading=lazy),
// signierte URLs teilen sich den Zwischenspeicher mit dem Chat, damit der Browser bereits geladene Bilder wiederverwendet.
let C = null, G = null;
const PAGE = { photos: 36, links: 60, voice: 30, files: 30 };
const TABS = [['photos', 'Fotos'], ['files', 'Videos & Dateien'], ['links', 'Links'], ['voice', 'Sprache']];
const monthOf = t => new Date(t).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
const dayTime = t => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
// Fotos einer Nachricht: mehrere Fotos (Spalte media, [{p, w, h}]) oder das eine media_path
export const photosOf = m => (Array.isArray(m.media) && m.media.length ? m.media.map(x => x?.p).filter(Boolean) : m.media_path ? [m.media_path] : []);

export function openMedia(ctx, roomId, tab = 'photos') {
  C = ctx;
  if (G) close();
  const r = C.rooms().get(roomId); if (!r) return;
  G = { room: roomId, tab: '', photos: [], photoMsgs: 0, links: [], linkMsgs: 0, voice: [], files: [], done: {}, busy: false, viewer: null };
  const root = C.mk('div', 'adm mg'); root.id = 'media'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Geteilte Medien');
  const head = C.mk('header', 'adm-head');
  const back = C.iconBtn('back', 'Zurück zum Chat', () => goBack()); back.classList.add('icon', 'acc');
  const tt = C.mk('div', 'grow'); tt.append(C.mk('div', 'adm-title', 'Medien, Dateien, Links'), C.mk('div', 'adm-sub', C.roomTitle(r)));
  head.append(back, tt);
  const tabs = C.mk('nav', 'adm-tabs'); tabs.setAttribute('role', 'tablist');
  G.tabBtns = TABS.map(([k, t]) => { const b = C.mk('button', null, t); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.k = k; b.onclick = () => select(k); tabs.append(b); return b; });
  G.body = C.mk('div', 'adm-body mg-body');
  G.body.addEventListener('scroll', () => { if (G.body.scrollTop + G.body.clientHeight > G.body.scrollHeight - 400) more(); }, { passive: true });
  root.append(head, tabs, G.body);
  document.body.append(root); G.root = root;
  if (C.mobileMq.matches) history.pushState({ chat: roomId, media: 'list' }, '');
  addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey, true);
  select(tab);
}
function close() {
  if (!G) return;
  removeEventListener('popstate', onPop); document.removeEventListener('keydown', onKey, true);
  G.viewer?.el.remove(); G.root.remove(); G = null;
}
function goBack() {
  if (!G) return;
  if (C.mobileMq.matches && history.state?.media) { history.back(); return; }
  if (G.viewer) closeViewer(); else close();
}
function onPop() {
  if (!G) return;
  const st = history.state?.media;
  if (!st) return close();
  if (st === 'list' && G.viewer) closeViewer(true);
}
function onKey(e) {
  if (!G) return;
  if (!document.getElementById('modal')?.classList.contains('hidden')) return;
  if (e.key === 'Escape') { e.stopPropagation(); goBack(); }
  else if (G.viewer && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); }
}

function select(k) {
  G.tab = k; G.body.scrollTop = 0;
  G.tabBtns.forEach(b => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  draw();
  if (!G.done[k] && !(k === 'photos' ? G.photoMsgs : k === 'links' ? G.linkMsgs : k === 'files' ? G.files.length : G.voice.length)) more();
}
function draw() {
  const k = G.tab, box = G.body; box.replaceChildren();
  const list = k === 'photos' ? G.photos : k === 'links' ? G.links : k === 'files' ? G.files : G.voice;
  if (!list.length) {
    box.append(C.mk('p', 'mg-empty', G.done[k] ? ({ photos: 'Noch keine Fotos in diesem Chat.', links: 'Noch keine Links in diesem Chat.', voice: 'Noch keine Sprachnachrichten in diesem Chat.', files: 'Noch keine Videos oder Dateien in diesem Chat.' })[k] : 'Lade…'));
    return;
  }
  if (k === 'photos') drawPhotos(box); else if (k === 'links') drawLinks(box); else if (k === 'files') drawFiles(box); else drawVoice(box);
  if (!G.done[k]) box.append(C.mk('p', 'mg-more', 'Lade weitere…'));
}

// Nächste Seite des aktuellen Reiters laden
async function more() {
  if (!G || G.busy || G.done[G.tab]) return;
  const k = G.tab, room = G.room; G.busy = true;
  try {
    let q = C.sb.from('messages').select('*').eq('room_id', room).order('created_at', { ascending: false });
    if (k === 'photos') q = q.eq('media_type', 'image').range(G.photoMsgs, G.photoMsgs + PAGE.photos - 1);
    else if (k === 'voice') q = q.eq('media_type', 'audio').range(G.voice.length, G.voice.length + PAGE.voice - 1);
    else if (k === 'files') q = q.in('media_type', ['video', 'file']).range(G.files.length, G.files.length + PAGE.files - 1);
    else q = q.or('body.ilike.%http%,body.ilike.%www.%').range(G.linkMsgs, G.linkMsgs + PAGE.links - 1);
    const { data, error } = await q;
    if (!G || G.room !== room) return;
    if (error) { G.done[k] = true; C.toast('Laden nicht möglich'); return draw(); }
    const rows = data || [], n = PAGE[k];
    await Promise.all([...new Set(rows.map(m => m.user_id))].map(id => C.userOf(id)));
    if (!G) return;
    if (k === 'photos') {
      G.photoMsgs += rows.length;
      rows.forEach(m => photosOf(m).forEach((p, i) => G.photos.push({ m, p, i })));
      await sign(rows.flatMap(photosOf));
    } else if (k === 'voice') G.voice.push(...rows.filter(m => m.media_path));
    else if (k === 'files') G.files.push(...rows);
    else {
      G.linkMsgs += rows.length;
      rows.forEach(m => C.linkSegments(m.body || '').forEach(s => { if (s.href && /^https?:/i.test(s.href)) G.links.push({ m, url: s.href, text: s.text }); }));
    }
    if (rows.length < n) G.done[k] = true;
    if (G.tab === k) {
      const y = G.body.scrollTop; draw(); G.body.scrollTop = y;
      if (G.viewer) refreshViewer();
    }
  } finally { if (G) G.busy = false; }
  // Liste füllt den Bildschirm noch nicht: gleich weiterladen
  if (G && G.tab === k && !G.done[k] && G.body.scrollHeight <= G.body.clientHeight + 400) more();
}
// Signierte URLs gesammelt holen (ein Aufruf pro Seite) und in den Zwischenspeicher des Chats legen
async function sign(paths) {
  const need = [...new Set(paths)].filter(p => !C.mediaUrlCached(p)); if (!need.length) return;
  const { data } = await C.sb.storage.from('chat-media').createSignedUrls(need, 3600);
  (data || []).forEach(x => { if (x?.signedUrl && !x.error) C.cacheUrl(x.path, x.signedUrl); });
}

/* ---------- Fotos ---------- */
function drawPhotos(box) {
  let month = '', grid = null;
  G.photos.forEach((ph, idx) => {
    const mo = monthOf(ph.m.created_at);
    if (mo !== month) { month = mo; box.append(C.mk('h4', 'mg-month', mo)); grid = C.mk('div', 'mg-grid'); box.append(grid); }
    const t = C.mk('button', 'mg-tile'); t.type = 'button'; t.setAttribute('aria-label', `Foto von ${C.nameOf(ph.m.user_id)}, ${dayTime(ph.m.created_at)}`);
    const img = C.mk('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    const url = C.mediaUrlCached(ph.p);
    if (url) img.src = url; else C.mediaUrl(ph.p).then(u => { if (u) img.src = u; });
    img.onerror = () => t.classList.add('bad');
    t.append(img);
    if (photosOf(ph.m).length > 1 && ph.i === 0) t.append(C.mk('span', 'mg-multi', String(photosOf(ph.m).length)));
    t.onclick = () => openViewer(idx);
    grid.append(t);
  });
}

/* ---------- Vollbild mit Wischen ---------- */
function openViewer(idx) {
  const el = C.mk('div', 'mg-viewer'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Foto');
  const top = C.mk('div', 'mg-vtop');
  const x = C.iconBtn('close', 'Schließen', () => goBack()); x.classList.add('icon');
  const info = C.mk('div', 'grow mg-vinfo'); const who = C.mk('b'), when = C.mk('small'), cnt = C.mk('small', 'mg-cnt'); info.append(who, when);
  const jump = C.mk('button', 'mg-jump', 'Im Chat zeigen'); jump.type = 'button';
  top.append(x, info, cnt, jump);
  const stage = C.mk('div', 'mg-stage'), img = C.mk('img'); img.alt = ''; img.draggable = false; stage.append(img);
  const prev = C.iconBtn('back', 'Vorheriges Foto', () => step(-1)), next = C.iconBtn('chev', 'Nächstes Foto', () => step(1));
  prev.classList.add('mg-nav', 'prev'); next.classList.add('mg-nav', 'next');
  const bar = C.mk('div', 'mg-vbar');
  const fwd = C.mk('button', 'mg-act'); fwd.type = 'button'; fwd.append(C.ico('forward'), C.mk('span', null, 'Weiterleiten'));
  bar.append(fwd);
  el.append(top, stage, prev, next, bar);
  G.root.append(el);
  G.viewer = { el, idx, img, who, when, cnt, prev, next, jump, fwd, info };
  if (C.mobileMq.matches) history.pushState({ chat: G.room, media: 'view' }, '');
  // Wischen links/rechts = nächstes/vorheriges Foto, nach unten = schließen
  let sx = 0, sy = 0, dx = 0, dy = 0, on = false;
  stage.addEventListener('pointerdown', ev => { on = true; sx = ev.clientX; sy = ev.clientY; dx = dy = 0; stage.setPointerCapture?.(ev.pointerId); img.style.transition = 'none'; });
  stage.addEventListener('pointermove', ev => { if (!on) return; dx = ev.clientX - sx; dy = ev.clientY - sy; img.style.transform = Math.abs(dx) > Math.abs(dy) ? `translateX(${dx}px)` : `translateY(${Math.max(0, dy)}px)`; });
  const end = () => {
    if (!on) return; on = false; img.style.transition = ''; img.style.transform = '';
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && dy > Math.abs(dx)) goBack();
  };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  refreshViewer();
}
function refreshViewer() {
  const v = G.viewer, ph = G.photos[v.idx]; if (!ph) return;
  const url = C.mediaUrlCached(ph.p);
  v.img.removeAttribute('src');
  if (url) v.img.src = url; else C.mediaUrl(ph.p).then(u => { if (u && G?.viewer === v && G.photos[v.idx] === ph) v.img.src = u; });
  v.who.textContent = C.nameOf(ph.m.user_id); v.when.textContent = dayTime(ph.m.created_at);
  v.cnt.textContent = `${v.idx + 1} / ${G.photos.length}${G.done.photos ? '' : '+'}`;
  v.prev.disabled = v.idx <= 0; v.next.disabled = v.idx >= G.photos.length - 1 && G.done.photos;
  v.jump.onclick = () => { const id = ph.m.id; close(); C.jumpTo(id); };
  v.fwd.classList.toggle('hidden', !C.forward || C.banned());
  v.fwd.onclick = () => C.forward?.(ph.m);
  // Nachbarn schon vorladen (aus dem Zwischenspeicher, ohne neues Signieren)
  [v.idx - 1, v.idx + 1].forEach(i => { const p = G.photos[i]; const u = p && C.mediaUrlCached(p.p); if (u) { const pre = new Image(); pre.src = u; } });
  if (v.idx >= G.photos.length - 3 && !G.done.photos) more();
}
function step(d) {
  const v = G?.viewer; if (!v) return;
  const n = v.idx + d; if (n < 0 || n >= G.photos.length) return;
  v.idx = n; refreshViewer();
}
function closeViewer(fromPop) {
  if (!G?.viewer) return;
  G.viewer.el.remove(); G.viewer = null;
  if (!fromPop && C.mobileMq.matches && history.state?.media === 'view') history.back();
}

/* ---------- Links ---------- */
function drawLinks(box) {
  const list = C.mk('div', 'mg-links');
  G.links.forEach(l => {
    const a = C.mk('a', 'mg-link'); a.href = l.url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
    let host = ''; try { host = new URL(l.url).hostname.replace(/^www\./, ''); } catch {}
    const fav = C.mk('div', 'mg-fav', (host[0] || '#').toUpperCase());
    const t = C.mk('div', 'grow'), title = C.mk('b', null, host), url = C.mk('span', 'mg-url', l.text), meta = C.mk('small', null, `${C.nameOf(l.m.user_id)} · ${dayTime(l.m.created_at)}`);
    t.append(title, url, meta); a.append(fav, t);
    // Titel aus der Link-Vorschau (falls die Edge Function läuft), ohne Bild
    C.lpGet?.(l.url).then(d => { if (d?.title) { title.textContent = d.title; url.textContent = host; } if (d?.favicon) { const i = C.mk('img'); i.alt = ''; i.referrerPolicy = 'no-referrer'; i.onerror = () => i.remove(); i.onload = () => fav.replaceChildren(i); i.src = d.favicon; } });
    const jump = C.iconBtn('chev', 'Im Chat zeigen', ev => { ev.preventDefault(); ev.stopPropagation(); const id = l.m.id; close(); C.jumpTo(id); });
    jump.classList.add('icon', 'mg-go');
    a.append(jump);
    list.append(a);
  });
  box.append(list);
}

/* ---------- Sprachnachrichten ---------- */
function drawVoice(box) {
  let month = '';
  G.voice.forEach(m => {
    const mo = monthOf(m.created_at);
    if (mo !== month) { month = mo; box.append(C.mk('h4', 'mg-month', mo)); }
    const row = C.mk('div', 'mg-voice');
    const head = C.mk('div', 'mg-vhead'); head.append(C.avatar(C.users().get(m.user_id), 'sm'), C.mk('b', 'grow', C.nameOf(m.user_id)), C.mk('small', null, dayTime(m.created_at)));
    const jump = C.iconBtn('chev', 'Im Chat zeigen', () => { const id = m.id; close(); C.jumpTo(id); }); jump.classList.add('icon', 'mg-go');
    head.append(jump);
    row.append(head, C.voicePlayer(m));
    box.append(row);
  });
}

/* ---------- Videos und Dateien (migration-43.sql) ---------- */
function drawFiles(box) {
  let month = '';
  G.files.forEach(m => {
    const mo = monthOf(m.created_at);
    if (mo !== month) { month = mo; box.append(C.mk('h4', 'mg-month', mo)); }
    const row = C.mk('div', 'mg-voice mg-file');
    const head = C.mk('div', 'mg-vhead'); head.append(C.avatar(C.users().get(m.user_id), 'sm'), C.mk('b', 'grow', C.nameOf(m.user_id)), C.mk('small', null, dayTime(m.created_at)));
    const jump = C.iconBtn('chev', 'Im Chat zeigen', () => { const id = m.id; close(); C.jumpTo(id); }); jump.classList.add('icon', 'mg-go');
    head.append(jump);
    row.append(head, C.attEl(m));
    box.append(row);
  });
}
