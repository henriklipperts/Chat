// Dateien und Videos im Chat (migration-43.sql).
// - Video: Vorschaubild (JPEG) + Video. Große Videos werden vor dem Senden im Browser verkleinert
//   (Canvas + MediaRecorder, läuft so lange wie das Video), damit der kleine Speicher (Free-Plan 1 GB) reicht.
// - Datei: alles außer Programmen/Webseiten, höchstens 25 MB. Unbekannte Typen werden als application/octet-stream
//   hochgeladen und nur heruntergeladen, nie im Browser angezeigt.
// Speicherort wie bei Fotos: chat-media/<raum-id>/v-<zufall>.mp4 (+ -poster.jpg) bzw. f-<zufall>.<endung>.
// media: Video [{p, w, h, d, s}, {p, k: 'poster'}], Datei [{p, n, s, m}].
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
let C = null;
export function initFiles(ctx) { C = ctx; }

export const MAX_BYTES = 25 * 1024 * 1024;        // Grenze des Speichers (migration-43.sql)
export const CFG = { shrinkFrom: 12 * 1024 * 1024, maxBitrate: 2.2e6 };   // ab hier wird ein Video verkleinert (wenn es nicht zu lang ist); Tests setzen es klein
const SHRINK_MAX_S = 5 * 60;                       // länger dauernde Videos werden nicht verkleinert (dauert so lange wie das Video)
const TARGET_BYTES = 18 * 1024 * 1024;
const BLOCKED = /\.(exe|msi|bat|cmd|com|scr|pif|vbs|vbe|js|mjs|jse|wsf|wsh|ps1|psm1|sh|apk|app|dmg|pkg|jar|html?|xhtml|svg|svgz|hta|lnk|reg|dll|cpl)$/i;
const INLINE = ['application/pdf', 'text/plain'];   // so hochgeladen: öffnen sich im Browser
const VIDEO_RE = /^video\/|\.(mp4|m4v|mov|webm|3gp)$/i;

export const isVideoFile = f => VIDEO_RE.test(f.type || '') || VIDEO_RE.test(f.name || '');
export function fmtSize(n) {
  if (!(n >= 0)) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
  return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',') + ' MB';
}
export const fmtDur = d => { d = Math.round(d || 0); return Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0'); };
const extOf = n => { const m = /\.([a-z0-9]{1,10})$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; };
const cleanName = n => String(n || 'Datei').replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(-120) || 'Datei';
export const kindLabel = (n, mime) => {
  const e = extOf(n);
  if (e) return e.toUpperCase().slice(0, 4);
  return (mime || '').split('/')[1]?.toUpperCase().slice(0, 4) || 'DATEI';
};

/* ---------- Speicher-Kontingent ---------- */
// Freundliche Meldung vor dem Hochladen. Fehlt migration-43.sql, entscheidet der Server beim Senden.
export async function checkQuota(size) {
  try {
    const { data, error } = await C.sb().rpc('chat_media_usage');
    if (error || !data) return null;
    if (data.total + size > data.total_max) return 'Der Speicher der App ist fast voll. Videos und Dateien gehen gerade nicht, Fotos schon.';
    if (data.mine + size > data.mine_max) return `Du hast schon ${fmtSize(data.mine)} an Videos und Dateien geschickt (höchstens ${fmtSize(data.mine_max)}). Lösch alte, um Platz zu machen.`;
  } catch {}
  return null;
}
export function friendlyError(e) {
  const t = String(e?.message || e || '');
  if (/chat_media_quota/i.test(t)) return 'Speicher voll: Lösch alte Videos oder Dateien.';
  if (/row-level security|unauthorized|^403$/i.test(t)) return 'Hochladen nicht möglich: Speicher voll oder in diesem Chat gerade nicht erlaubt.';
  if (/messages_media_type_check|messages_att_media_check/i.test(t)) return 'Dateien und Videos gehen erst nach dem Datenbank-Update (migration-43.sql).';
  if (/mime type|not supported/i.test(t)) return 'Diese Art Datei geht nicht (Datenbank-Update migration-43.sql fehlt?).';
  if (/exceeded the maximum|too large|payload/i.test(t)) return `Zu groß: höchstens ${fmtSize(MAX_BYTES)}.`;
  return null;
}

/* ---------- Auswahl prüfen und vorbereiten ---------- */
// Liefert ein Entwurfs-Objekt oder wirft einen Fehler mit deutschem Text.
export function prepFile(file) {
  const name = cleanName(file.name);
  if (BLOCKED.test(name)) throw new Error('Programme und Webseiten-Dateien können nicht gesendet werden.');
  if (!file.size) throw new Error('Die Datei ist leer.');
  if (file.size > MAX_BYTES) throw new Error(`Die Datei ist zu groß (${fmtSize(file.size)}). Höchstens ${fmtSize(MAX_BYTES)}.`);
  const mime = INLINE.includes(file.type) ? file.type : /^image\/(jpeg|png|webp|gif)$/.test(file.type) ? file.type : 'application/octet-stream';
  const ext = extOf(name);
  return { id: C.uuid(), kind: 'file', file, name, size: file.size, mime, ext, ready: Promise.resolve(), prog: null };
}

export function prepVideo(file, onMeta) {
  if (file.size > 400 * 1024 * 1024) throw new Error('Das Video ist zu groß. Kürze es zuerst.');
  const it = { id: C.uuid(), kind: 'video', file, name: cleanName(file.name), size: file.size, prog: null, cancelled: false,
    local: URL.createObjectURL(file), blob: null, mime: '', ext: '', w: 0, h: 0, d: 0, poster: null, posterUrl: null };
  it.ready = (async () => {
    const meta = await readVideo(it.local);
    Object.assign(it, meta);
    it.poster = meta.poster; it.posterUrl = meta.poster ? URL.createObjectURL(meta.poster) : null;
    onMeta?.();   // Vorschaubild und Dauer schon zeigen, während verkleinert wird
    const fits = file.size <= MAX_BYTES;
    const shrink = (file.size > CFG.shrinkFrom && it.d <= SHRINK_MAX_S) || !fits;
    if (shrink && canShrink() && it.d <= SHRINK_MAX_S) {
      try {
        const out = await shrinkVideo(it, p => setProg(it, p));
        if (it.cancelled) return;
        if (out && (out.blob.size < file.size || !fits)) { it.blob = out.blob; it.mime = out.mime; it.ext = out.ext; it.local = URL.createObjectURL(out.blob); }
      } catch (e) { if (it.cancelled) return; if (!fits) throw e; }
    }
    if (!it.blob) {
      if (!fits) throw new Error(`Das Video ist zu groß (${fmtSize(file.size)}, höchstens ${fmtSize(MAX_BYTES)}). Kürze es oder nimm es in geringerer Qualität auf.`);
      it.blob = file; it.mime = /^video\/(mp4|webm|quicktime)$/.test(file.type) ? file.type : 'video/mp4';
      it.ext = { 'video/webm': 'webm', 'video/quicktime': 'mov' }[it.mime] || 'mp4';
    }
    if (it.blob.size > MAX_BYTES) throw new Error(`Das Video ist auch verkleinert noch zu groß (${fmtSize(it.blob.size)}). Kürze es.`);
    it.size = it.blob.size; setProg(it, null);
  })();
  it.ready.catch(() => {});
  return it;
}
export function cancelPrep(it) {
  if (!it) return;
  it.cancelled = true; it.abort?.();
}
// Fortschritt: beim Verkleinern eines Videos und beim Hochladen (it.up = true)
const progText = it => it.prog == null ? '' : `${it.up ? 'Wird hochgeladen…' : 'Video wird verkleinert…'} ${Math.round(it.prog * 100)} %`;
function setProg(it, p, up = false) {
  it.prog = p; it.up = up;
  document.querySelectorAll(`[data-att="${it.id}"] .fv-prog`).forEach(el => {
    el.textContent = progText(it);
    el.classList.toggle('hidden', p == null);
  });
}
// Hochladen mit Fortschritt (XMLHttpRequest an die Storage-API). Ohne Anmelde-Token (Test-Attrappe) über supabase-js.
async function putWithProgress(path, blob, type, it) {
  const sb = C.sb(), tok = (await sb.auth.getSession())?.data?.session?.access_token;
  if (!tok || typeof XMLHttpRequest === 'undefined') {
    const { error } = await sb.storage.from('chat-media').upload(path, blob, { contentType: type });
    if (error) throw new Error(friendlyError(error) || error.message || String(error));
    return;
  }
  await new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${SUPABASE_URL}/storage/v1/object/chat-media/${path.split('/').map(encodeURIComponent).join('/')}`);
    x.setRequestHeader('Authorization', 'Bearer ' + tok);
    x.setRequestHeader('apikey', SUPABASE_ANON_KEY);
    x.setRequestHeader('x-upsert', 'false');
    x.setRequestHeader('cache-control', 'max-age=3600');
    x.setRequestHeader('Content-Type', type);
    x.upload.onprogress = e => { if (e.lengthComputable && blob.size > 512 * 1024) setProg(it, Math.min(.99, e.loaded / e.total), true); };
    const done = () => { it.abort = null; if (it.up) setProg(it, null); };
    x.onload = () => {
      done();
      if (x.status >= 200 && x.status < 300) return res();
      let msg = ''; try { const j = JSON.parse(x.responseText); msg = j.message || j.error || ''; } catch {}
      rej(new Error(friendlyError({ message: msg, statusCode: String(x.status) }) || msg || `Hochladen fehlgeschlagen (${x.status})`));
    };
    x.onerror = () => { done(); rej(new Error('Failed to fetch')); };
    x.onabort = () => { done(); rej(new Error('abgebrochen')); };
    it.abort = () => x.abort();   // „Verwerfen“ bricht das Hochladen ab
    x.send(blob);
  });
}

// Größe, Dauer und Vorschaubild (bei 0,5 s) lesen
function readVideo(url) {
  return new Promise((res, rej) => {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    let done = false;
    const fail = () => { if (!done) { done = true; rej(new Error('Das Video kann hier nicht gelesen werden.')); } };
    const t = setTimeout(fail, 15000);
    v.onerror = () => { clearTimeout(t); fail(); };
    // Aufnahmen aus MediaRecorder (z. B. Android, WebM) kennen ihre Dauer erst nach einem Sprung ans Ende
    let probing = false;
    v.onloadedmetadata = () => {
      if (v.duration === Infinity) { probing = true; v.currentTime = 1e7; return; }
      v.currentTime = Math.min(0.5, (Number.isFinite(v.duration) ? v.duration : 0) / 2 || 0);
    };
    v.onseeked = () => {
      if (probing) { probing = false; const d = Number.isFinite(v.duration) ? v.duration : 0; v.currentTime = Math.min(0.5, d / 2 || 0); return; }
      clearTimeout(t); if (done) return; done = true;
      const w = v.videoWidth || 640, h = v.videoHeight || 360, d = Number.isFinite(v.duration) ? v.duration : 0;
      const k = Math.min(1, 480 / Math.max(w, h)), c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(w * k)); c.height = Math.max(2, Math.round(h * k));
      try { c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); } catch {}
      c.toBlob(b => res({ w, h, d, poster: b }), 'image/jpeg', .7);
    };
  });
}

/* ---------- Verkleinern im Browser ---------- */
function recMime() {
  if (!window.MediaRecorder?.isTypeSupported) return null;
  for (const [m, ext, out] of [['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'mp4', 'video/mp4'], ['video/mp4', 'mp4', 'video/mp4'],
    ['video/webm;codecs=vp9,opus', 'webm', 'video/webm'], ['video/webm;codecs=vp8,opus', 'webm', 'video/webm'], ['video/webm', 'webm', 'video/webm']])
    if (MediaRecorder.isTypeSupported(m)) return { m, ext, out };
  return null;
}
export const canShrink = () => !!(recMime() && HTMLCanvasElement.prototype.captureStream && (window.AudioContext || window.webkitAudioContext));

// Spielt das Video einmal unsichtbar ab, zeichnet es kleiner auf ein Canvas und nimmt Bild + Ton neu auf.
function shrinkVideo(it, onProg) {
  return new Promise((res, rej) => {
    const fmt = recMime(); if (!fmt) return rej(new Error('Verkleinern geht hier nicht'));
    const long = 960, k = Math.min(1, long / Math.max(it.w, it.h));
    const w = Math.max(2, Math.round(it.w * k / 2) * 2), h = Math.max(2, Math.round(it.h * k / 2) * 2);
    const vbr = Math.max(Math.min(350e3, CFG.maxBitrate), Math.min(CFG.maxBitrate, Math.floor(TARGET_BYTES * 8 / Math.max(1, it.d)) - 96e3));
    const v = document.createElement('video'); v.playsInline = true; v.preload = 'auto'; v.src = URL.createObjectURL(it.file);
    v.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none;left:0;top:0';
    document.body.append(v);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const stream = c.captureStream(30);
    let ac = null, rec = null, raf = 0, stopped = false;
    const chunks = [];
    const cleanup = () => {
      stopped = true; cancelAnimationFrame(raf); v.pause(); v.remove(); URL.revokeObjectURL(v.src);
      stream.getTracks().forEach(t => t.stop()); ac?.close?.().catch?.(() => {});
      document.removeEventListener('visibilitychange', vis);
    };
    it.abort = () => { if (stopped) return; cleanup(); try { rec?.stop(); } catch {} rej(new Error('abgebrochen')); };
    const vis = () => { if (!document.hidden && v.paused && !v.ended && !stopped) v.play().catch(() => {}); };
    document.addEventListener('visibilitychange', vis);
    try {
      const AC = window.AudioContext || window.webkitAudioContext; ac = new AC();
      const src = ac.createMediaElementSource(v), dst = ac.createMediaStreamDestination();
      src.connect(dst); dst.stream.getAudioTracks().forEach(t => stream.addTrack(t));
      ac.resume?.().catch?.(() => {});
    } catch {}
    try { rec = new MediaRecorder(stream, { mimeType: fmt.m, videoBitsPerSecond: vbr, audioBitsPerSecond: 96e3 }); }
    catch (e) { cleanup(); return rej(e); }
    rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    rec.onstop = () => { if (it.cancelled) return; const blob = new Blob(chunks, { type: fmt.out }); blob.size ? res({ blob, mime: fmt.out, ext: fmt.ext }) : rej(new Error('Verkleinern fehlgeschlagen')); };
    const draw = () => {
      if (stopped) return;
      g.drawImage(v, 0, 0, w, h);
      if (it.d) onProg(Math.min(.99, v.currentTime / it.d));
      raf = requestAnimationFrame(draw);
    };
    v.onpause = () => { if (!v.ended && rec?.state === 'recording') rec.pause(); };
    v.onplay = () => { if (rec?.state === 'paused') rec.resume(); };
    v.onended = () => { g.drawImage(v, 0, 0, w, h); onProg(1); setTimeout(() => { cleanup(); try { rec.stop(); } catch {} }, 120); };
    v.onerror = () => { cleanup(); rej(new Error('Video nicht lesbar')); };
    rec.start(1000);
    v.play().then(() => { draw(); }).catch(e => { cleanup(); try { rec.stop(); } catch {} rej(e); });
  });
}

/* ---------- Hochladen (aus der Sende-Warteschlange) ---------- */
// t.media wird mit den echten Pfaden gefüllt; schon hochgeladene Teile werden beim Wiederholen übersprungen.
export async function upload(t) {
  const a = t._att, sb = C.sb();
  await a.ready;
  if (!t._quotaOk) {
    const msg = await checkQuota(a.size + (a.poster?.size || 0));
    if (msg) throw new Error(msg);
    t._quotaOk = true;
  }
  const put = async (path, blob, type, big) => {
    if (big) await putWithProgress(path, blob, type, a);
    else {
      const { error } = await sb.storage.from('chat-media').upload(path, blob, { contentType: type });
      if (error) throw new Error(friendlyError(error) || error.message || String(error));
    }
    (t._uploaded ||= []).push(path);
    return path;
  };
  const base = `${t.room_id}/${a.kind === 'video' ? 'v' : 'f'}-${C.uuid()}`;
  if (a.kind === 'video') {
    const v = t.media[0];
    if (!v.p) { v.p = await put(`${base}.${a.ext || 'mp4'}`, a.blob, a.mime, true); }
    if (a.poster && t.media.length < 2) t.media.push({ p: null, k: 'poster', local: a.posterUrl });
    if (a.poster && !t.media[1].p) t.media[1].p = await put(`${t.media[0].p.replace(/\.[a-z0-9]+$/, '')}-poster.jpg`, a.poster, 'image/jpeg');
    Object.assign(v, { w: a.w, h: a.h, d: Math.round(a.d * 10) / 10, s: a.size });
  } else {
    const f = t.media[0];
    if (!f.p) f.p = await put(base + (a.ext ? '.' + a.ext : ''), a.file, a.mime, true);
  }
  t.media_path = t.media[0].p;
}
// Zeile für die Datenbank (ohne lokale Felder)
export function mediaRow(t) {
  if (t.media_type === 'video') return t.media.filter(x => x.p).map(x => x.k === 'poster' ? { p: x.p, k: 'poster' } : { p: x.p, w: x.w, h: x.h, d: x.d, s: x.s });
  return t.media.map(x => ({ p: x.p, n: x.n, s: x.s, m: x.m }));
}
// Vorläufige Nachricht aus dem Entwurf
export function tempFields(a) {
  if (a.kind === 'video') return { media_type: 'video', _att: a, media: [{ p: null, local: a.local, w: a.w, h: a.h, d: a.d, s: a.size }] };
  return { media_type: 'file', _att: a, media: [{ p: null, local: URL.createObjectURL(a.file), n: a.name, s: a.size, m: a.mime }] };
}

/* ---------- Anzeige ---------- */
export function previewText(m) {
  const cap = m.body && !C.isSysMsg(m.body) ? m.body : '';
  if (m.media_type === 'video') return '🎬 ' + (cap || 'Video');
  if (m.media_type === 'file') return '📎 ' + (cap || m.media?.[0]?.n || 'Datei');
  return null;
}
const posterOf = m => (Array.isArray(m.media) ? m.media.find(x => x?.k === 'poster') : null);
const urlOf = (m, it) => it.local || m._loc?.[it.p] || (it.p && C.cachedUrl(it.p)) || null;

export function videoEl(m) {
  const it = (m.media || []).find(x => x && x.k !== 'poster') || { p: m.media_path };
  const box = C.mk('div', 'fv'); if (m._att) box.dataset.att = m._att.id;
  const v = C.mk('video'); v.controls = true; v.playsInline = true; v.preload = 'none'; v.setAttribute('playsinline', '');
  v.dataset.p = it.p || it.local || '';
  if (it.w && it.h) { box.style.aspectRatio = `${it.w} / ${it.h}`; if (it.h > it.w) box.classList.add('tall'); }
  const po = posterOf(m);
  if (po) { const pu = urlOf(m, po) || m._att?.posterUrl; if (pu) v.poster = pu; else if (po.p) C.mediaUrl(po.p).then(u => { if (u) v.poster = u; }); }
  else if (m._att?.posterUrl) v.poster = m._att.posterUrl;
  const u = urlOf(m, it);
  if (u) v.src = u; else if (it.p) C.mediaUrl(it.p).then(x => { if (x) v.src = x; else box.classList.add('bad'); });
  v.onclick = ev => ev.stopPropagation();
  box.append(v);
  if (it.d) box.append(C.mk('span', 'fv-d', fmtDur(it.d)));
  const pr = C.mk('div', 'fv-prog hidden'); box.append(pr);
  if (m._att && m._att.prog != null) { pr.textContent = progText(m._att); pr.classList.remove('hidden'); }
  return box;
}

export function fileEl(m) {
  const it = m.media?.[0] || { p: m.media_path };
  const name = it.n || 'Datei';
  const a = C.mk('a', 'ff'); a.rel = 'noopener'; a.target = '_blank';
  if (m._att) a.dataset.att = m._att.id;
  a.append(C.mk('span', 'ff-ic', kindLabel(name, it.m)));
  const meta = C.mk('span', 'ff-meta'); meta.append(C.mk('b', null, name), C.mk('small', null, [fmtSize(it.s), INLINE.includes(it.m) ? 'Öffnen' : 'Herunterladen'].filter(Boolean).join(' · ')));
  if (m._att) { const pr = C.mk('small', 'fv-prog' + (m._att.prog == null ? ' hidden' : ''), progText(m._att)); meta.append(pr); }
  a.append(meta);
  const local = it.local || m._loc?.[it.p];
  if (local) { a.href = local; a.download = name; }
  else if (it.p) {
    a.href = '#';
    const sign = INLINE.includes(it.m) ? C.mediaUrl(it.p)
      : C.sb().storage.from('chat-media').createSignedUrl(it.p, 3600, { download: name }).then(r => r.data?.signedUrl || null).catch(() => null);
    a.dataset.wait = '1';
    sign.then(u => { if (u) { a.href = u; delete a.dataset.wait; } else a.classList.add('bad'); });
  }
  a.onclick = ev => {
    ev.stopPropagation();
    if (a.dataset.wait || a.classList.contains('bad')) { ev.preventDefault(); C.toast(a.classList.contains('bad') ? 'Datei nicht verfügbar' : 'Wird geladen… gleich nochmal tippen'); }
  };
  return a;
}

// Entwurf über der Eingabeleiste
export function draftChip(a, onRemove) {
  const t = C.mk('div', 'att att-f');
  if (a.kind === 'video') {
    if (a.posterUrl) { const im = C.mk('img'); im.src = a.posterUrl; im.alt = ''; t.append(im); }
    else t.append(C.mk('span', 'att-ic', '🎬'));
  } else t.append(C.mk('span', 'att-ic', kindLabel(a.name, a.mime)));
  const info = C.mk('div', 'att-info');
  info.append(C.mk('b', null, a.kind === 'video' ? 'Video' + (a.d ? ' · ' + fmtDur(a.d) : '') : a.name), C.mk('small', null, fmtSize(a.size)));
  const pr = C.mk('small', 'fv-prog' + (a.prog == null ? ' hidden' : ''), progText(a));
  info.append(pr);
  const x = C.iconBtn('close', a.kind === 'video' ? 'Video entfernen' : 'Datei entfernen', ev => { ev.stopPropagation(); onRemove(); });
  x.className = 'att-x';
  const wrap = C.mk('div', 'att-fw'); wrap.dataset.att = a.id; wrap.append(t, info, x);
  return wrap;
}
