// Soundboard: gemeinsame Sounds für alle (aufnehmen oder importieren), Favoriten, Kategorien, Suche
// und Sounds als Chat-Nachricht. Wird von app.js erst geladen, wenn es gebraucht wird (Tab oder Sound-Knopf im Chat).
// Die Regeln (wer darf was, Größe, Formate) erzwingt die Datenbank (migration-8.sql), hier nur die Oberfläche.

import { openReport } from './legal.js';
let C = null;   // Hilfen aus app.js (siehe soundsModule() dort)
const T = { list: [], favs: new Set(), filter: 'all', q: '', loaded: false, loading: null, err: null, live: null, built: false };

export const CATS = [
  ['lustig', 'Lustig'], ['meme', 'Meme'], ['sprueche', 'Sprüche'], ['musik', 'Musik'],
  ['tiere', 'Tiere'], ['effekte', 'Effekte'], ['sonstiges', 'Sonstiges'],
];
const catName = k => (CATS.find(c => c[0] === k) || [k, 'Sonstiges'])[1];
const EMOJIS = ['🔊', '😂', '🤣', '😱', '😎', '🥳', '🎉', '👏', '💥', '🔥', '💨', '🎺', '🥁', '🎸', '🎵', '🔔', '📢', '🚨', '🐸', '🐶', '🐱', '🦆', '👻', '🤖', '👽', '❤️', '👍', '👎', '😴', '🤔'];
const MAX_MS = 30000, MAX_BYTES = 2 * 1024 * 1024;
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', webm: 'audio/webm' };
const TYPE_EXT = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/ogg': 'ogg', 'application/ogg': 'ogg', 'audio/webm': 'webm', 'video/webm': 'webm',
};
const norm = s => String(s || '').toLocaleLowerCase('de-DE').normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmtSize = b => b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const missingTable = e => /sounds|sound_favorites/.test(e?.message || '') && /exist|schema cache|not find/i.test(e?.message || '');

export function init(ctx) {
  C = ctx;
  T.filter = C.lsGet('sb_filter', 'all');
}

/* ---------- Daten ---------- */
async function load(force) {
  if (T.loading) return T.loading;
  if (T.loaded && !force) return;
  T.loading = (async () => {
    const [res, fav] = await Promise.all([
      C.sb.from('sounds').select('id,name,emoji,category,path,mime,size_bytes,duration_ms,created_by,created_at').order('created_at', { ascending: false }).limit(1000),
      C.sb.from('sound_favorites').select('sound_id').eq('user_id', C.me.id),
    ]);
    if (res.error) { T.err = missingTable(res.error) ? 'missing' : res.error.message; return; }
    T.err = null; T.loaded = true;
    T.list = res.data || [];
    T.favs = new Set((fav.data || []).map(f => f.sound_id));
    T.list.forEach(s => C.SND.set(s.id, s));
    await loadCreators(T.list);
    C.prefetchSoundUrls(T.list.map(s => s.path)).catch(() => {});
    listen();
  })().finally(() => { T.loading = null; });
  return T.loading;
}
async function loadCreators(list) {
  const ids = [...new Set(list.map(s => s.created_by).filter(id => id && !C.users.has(id)))];
  if (!ids.length) return;
  const { data } = await C.sb.from('profiles').select('*').in('id', ids);
  (data || []).forEach(p => C.users.set(p.id, p));
}
// Live: neue, geänderte und gelöschte Sounds anderer Leute erscheinen sofort
// Akku: Im Hintergrund schließt app.js alle Live-Kanäle (pauseLive) und baut sie beim Zurückkommen wieder auf (resumeLive)
export function pauseLive() { T.live = null; }   // den Kanal selbst schließt app.js (removeAllChannels)
export async function resumeLive() {
  if (!T.loaded) return;   // Liste noch nie geladen: dann gab es auch keinen Kanal
  await load(true); listen();   // in der Pause neu hochgeladene oder gelöschte Sounds holen, Kanal wieder öffnen
  renderGrid(); refreshSheets();
}
function listen() {
  if (T.live) return;
  T.live = C.sb.channel('sounds').on('postgres_changes', { event: '*', schema: 'public', table: 'sounds' }, async p => {
    if (p.eventType === 'DELETE') {
      const id = p.old?.id; if (!id) return;
      T.list = T.list.filter(s => s.id !== id); T.favs.delete(id); C.SND.delete(id);
      if (C.playing() === id) C.stopClip();
    } else {
      const row = p.new; if (!row?.id) return;
      const i = T.list.findIndex(s => s.id === row.id);
      if (i >= 0) T.list[i] = { ...T.list[i], ...row }; else T.list.unshift(row);
      C.SND.set(row.id, { ...(C.SND.get(row.id) || {}), ...row });
      await loadCreators([row]);
      C.prefetchSoundUrls([row.path]).catch(() => {});
    }
    renderGrid(); refreshSheets();
  }).subscribe();
}
let sheetRefresh = null;   // offenes Auswahl-Sheet im Chat neu zeichnen, wenn sich die Liste ändert
function refreshSheets() { if (sheetRefresh) sheetRefresh(); }

function matches(s, filter, q) {
  if (filter === 'fav' && !T.favs.has(s.id)) return false;
  if (filter === 'mine' && s.created_by !== C.me.id) return false;
  if (filter !== 'all' && filter !== 'fav' && filter !== 'mine' && s.category !== filter) return false;
  if (!q) return true;
  const who = C.users.get(s.created_by)?.username || '';
  return norm(s.name).includes(q) || norm(catName(s.category)).includes(q) || norm(who).includes(q) || s.emoji === T.q.trim();
}
const canEdit = s => s.created_by === C.me.id || C.isSiteAdmin();

async function play(s) {
  if (C.playing() === s.id) return C.stopClip();
  C.playClip(s.id, C.cachedUrl(s.path, 'sounds') || await C.mediaUrl(s.path, 'sounds'), s.duration_ms);
}
async function toggleFav(s) {
  const on = !T.favs.has(s.id);
  on ? T.favs.add(s.id) : T.favs.delete(s.id);
  renderGrid(); refreshSheets();
  const q = on ? C.sb.from('sound_favorites').insert({ user_id: C.me.id, sound_id: s.id })
               : C.sb.from('sound_favorites').delete().eq('user_id', C.me.id).eq('sound_id', s.id);
  const { error } = await q;
  if (error && error.code !== '23505') {
    on ? T.favs.delete(s.id) : T.favs.add(s.id);
    renderGrid(); refreshSheets(); C.toast('Favorit konnte nicht gespeichert werden');
  }
}

/* ---------- Soundboard-Ansicht ---------- */
const R = {};   // Elemente der Ansicht
function build() {
  const { mk, ico } = C, root = document.getElementById('sb');
  const head = mk('div', 'side-head sb-head');
  head.append(mk('h1', 'side-title', 'Soundboard'));
  const add = mk('button', 'icon acc'); add.type = 'button'; add.title = 'Neuer Sound'; add.setAttribute('aria-label', 'Neuer Sound'); add.append(ico('plus'));
  add.onclick = () => C.isBanned() ? C.toast('Dein Konto ist gesperrt') : openAddSheet();
  head.append(add);
  const sw = mk('div', 'search'), q = mk('input');
  q.type = 'search'; q.placeholder = 'Sounds durchsuchen…'; q.autocomplete = 'off'; q.setAttribute('aria-label', 'Sounds durchsuchen');
  q.addEventListener('input', () => { T.q = q.value; renderGrid(); });
  sw.append(q);
  R.chips = mk('div', 'sb-chips'); R.chips.setAttribute('role', 'toolbar'); R.chips.setAttribute('aria-label', 'Filter');
  R.scroll = mk('div', 'sb-scroll');
  R.grid = mk('div', 'sb-grid');
  R.note = mk('div', 'sb-note hidden');
  R.scroll.append(R.grid, R.note);
  root.replaceChildren(head, sw, R.chips, R.scroll);
  T.built = true;
}
function chipRow(box, cur, pick, withMine = true) {
  const { mk } = C;
  box.replaceChildren();
  const opts = [['all', 'Alle'], ['fav', '★ Favoriten'], ...(withMine ? [['mine', 'Meine']] : []), ...CATS];
  opts.forEach(([k, t]) => {
    const b = mk('button', 'chip' + (k === cur ? ' on' : ''), t); b.type = 'button'; b.setAttribute('aria-pressed', String(k === cur));
    b.onclick = () => pick(k);
    box.append(b);
  });
}
export async function show() {
  if (!T.built) build();
  renderChips(); renderGrid();
  await load();
  renderGrid();
}
function renderChips() { chipRow(R.chips, T.filter, k => { T.filter = k; C.lsSet('sb_filter', k); renderChips(); renderGrid(); }); }
function renderGrid() {
  if (!T.built) return;
  const { mk } = C;
  R.grid.replaceChildren(); R.note.classList.add('hidden'); R.note.replaceChildren();
  const note = (title, text) => { R.note.append(mk('div', 'sb-note-e', '🔊'), mk('b', null, title), mk('p', null, text)); R.note.classList.remove('hidden'); };
  if (T.err === 'missing') return note('Soundboard ist noch nicht eingerichtet', 'Der Betreiber muss einmal migration-8.sql in Supabase ausführen.');
  if (T.err) return note('Sounds konnten nicht geladen werden', T.err);
  if (!T.loaded) return note('Lade…', '');
  const q = norm(T.q.trim());
  const list = T.list.filter(s => matches(s, T.filter, q));
  if (!list.length) {
    if (!T.list.length) return note('Noch keine Sounds', 'Tippe auf ＋, um den ersten Sound aufzunehmen oder eine Datei zu importieren.');
    if (T.filter === 'fav' && !q) return note('Noch keine Favoriten', 'Tippe bei einem Sound auf den Stern ☆.');
    if (T.filter === 'mine' && !q) return note('Du hast noch keine Sounds', 'Tippe auf ＋, um einen aufzunehmen.');
    return note('Nichts gefunden', 'Probier einen anderen Suchbegriff oder Filter.');
  }
  list.forEach(s => R.grid.append(tile(s)));
  C.plPaint(true);
}
function tile(s) {
  const { mk, ico } = C;
  const t = mk('div', 'sbt'); t.dataset.clip = s.id;
  const p = mk('button', 'sbt-play'); p.type = 'button'; p.setAttribute('aria-label', `${s.name} abspielen`);
  p.append(mk('span', 'sbt-e', s.emoji || '🔊'), mk('span', 'sbt-n', s.name), mk('span', 'sbt-d', C.fmtDur(s.duration_ms)));
  p.onclick = () => play(s);
  p.oncontextmenu = ev => { ev.preventDefault(); openDetails(s); };
  const fav = T.favs.has(s.id);
  const f = mk('button', 'sbt-fav' + (fav ? ' on' : '')); f.type = 'button';
  f.title = fav ? 'Aus Favoriten entfernen' : 'Zu Favoriten'; f.setAttribute('aria-label', f.title); f.setAttribute('aria-pressed', String(fav));
  f.append(ico('star')); f.onclick = ev => { ev.stopPropagation(); toggleFav(s); };
  const m = mk('button', 'sbt-more'); m.type = 'button'; m.title = 'Details'; m.setAttribute('aria-label', `Details zu ${s.name}`);
  m.append(ico('more')); m.onclick = ev => { ev.stopPropagation(); openDetails(s); };
  t.append(p, f, m, mk('i', 'sbt-bar'));
  return t;
}

/* ---------- Gemeinsame Formularteile (Name, Emoji, Kategorie) ---------- */
function metaFields(box, init) {
  const { mk } = C;
  const v = { name: init.name || '', emoji: init.emoji || '🔊', category: init.category || 'sonstiges' };
  const lbl = t => mk('h4', null, t);
  const name = mk('input'); name.type = 'text'; name.maxLength = 40; name.placeholder = 'Name, z. B. Trommelwirbel'; name.value = v.name;
  name.setAttribute('aria-label', 'Name des Sounds'); name.autocomplete = 'off';
  name.addEventListener('input', () => { v.name = name.value; v.onChange?.(); });
  const emo = mk('div', 'sb-emos'); emo.setAttribute('role', 'group'); emo.setAttribute('aria-label', 'Emoji');
  const drawEmo = () => {
    emo.replaceChildren();
    const list = EMOJIS.includes(v.emoji) ? EMOJIS : [v.emoji, ...EMOJIS];
    list.forEach(e => {
      const b = mk('button', 'sb-emo' + (e === v.emoji ? ' on' : ''), e); b.type = 'button'; b.setAttribute('aria-pressed', String(e === v.emoji));
      b.onclick = () => { v.emoji = e; drawEmo(); }; emo.append(b);
    });
    const more = mk('button', 'sb-emo more', '＋'); more.type = 'button'; more.title = 'Anderes Emoji'; more.setAttribute('aria-label', 'Anderes Emoji wählen');
    more.onclick = ev => { ev.stopPropagation(); C.openPicker(more, e => { v.emoji = e; C.closePops(); drawEmo(); }); };
    emo.append(more);
  };
  drawEmo();
  const cats = mk('div', 'sb-chips wrap');
  const drawCatsOnly = () => {
    cats.replaceChildren();
    CATS.forEach(([k, t]) => {
      const b = mk('button', 'chip' + (k === v.category ? ' on' : ''), t); b.type = 'button'; b.setAttribute('aria-pressed', String(k === v.category));
      b.onclick = () => { v.category = k; drawCatsOnly(); }; cats.append(b);
    });
  };
  drawCatsOnly();
  box.append(lbl('Name'), name, lbl('Emoji'), emo, lbl('Kategorie'), cats);
  v.focus = () => name.focus();
  return v;
}

/* ---------- Neuer Sound: aufnehmen oder importieren ---------- */
function openAddSheet() {
  const { mk, ico } = C;
  let clip = null;          // { blob, mime, ext, ms, note }
  let rec = null;           // laufende Aufnahme
  let previewUrl = null;
  let drawPreview = () => {}, upd = () => {};
  const setClip = c => {
    clip = c;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = c ? URL.createObjectURL(c.blob) : null;
    if (C.playing() === 'preview') C.stopClip();
    drawPreview(); upd();
  };
  C.openModal(box => {
    box.classList.add('sb-sheet');
    box.append(mk('h3', null, 'Neuer Sound'));
    const tabs = mk('div', 'tabs'), panel = mk('div', 'sb-panel');
    const modes = [['rec', 'Aufnehmen'], ['file', 'Datei importieren']];
    const btns = modes.map(([k, t]) => { const b = mk('button', null, t); b.type = 'button'; b.onclick = () => sel(k); tabs.append(b); return b; });
    const prev = mk('div', 'sb-prev hidden');
    const form = mk('div');
    const meta = metaFields(form, {});
    const save = mk('button', 'gold sb-save', 'Speichern'); save.type = 'button';
    upd = () => { save.disabled = !clip || !meta.name.trim() || !!rec; };
    meta.onChange = upd;
    box.append(tabs, panel, prev, form, save);
    upd();

    function sel(k) {
      if (rec) stopRec(true);
      btns.forEach((b, i) => b.classList.toggle('on', modes[i][0] === k));
      panel.replaceChildren();
      setClip(null);
      (k === 'rec' ? recPanel : filePanel)(panel);
    }
    drawPreview = () => {
      prev.replaceChildren(); prev.classList.toggle('hidden', !clip);
      if (!clip) return;
      const pb = mk('button', 'sb-pplay'); pb.type = 'button'; pb.dataset.clip = 'preview'; pb.setAttribute('aria-label', 'Anhören');
      pb.append(ico('play'), ico('stop'), mk('span', null, 'Anhören'));
      pb.onclick = () => C.playClip('preview', previewUrl, clip.ms);
      const info = mk('div', 'grow');
      info.append(mk('b', null, C.fmtDur(clip.ms) + ' · ' + fmtSize(clip.blob.size)));
      if (clip.note) info.append(mk('small', null, clip.note));
      prev.append(pb, info, mk('i', 'sbt-bar'));
      C.plPaint(true);
    };

    // --- Aufnehmen ---
    function recPanel(p) {
      const big = mk('button', 'sb-rec'); big.type = 'button'; big.setAttribute('aria-label', 'Aufnahme starten'); big.append(ico('mic'), ico('stop'));
      const time = mk('div', 'sb-rtime', '0:00 / 0:30');
      const bar = mk('div', 'sb-rbar'), fill = mk('i'); bar.append(fill);
      const hint = mk('p', 'hint', 'Tippe zum Aufnehmen, nochmal zum Beenden. Höchstens 30 Sekunden.');
      p.append(big, time, bar, hint);
      big.onclick = () => rec ? stopRec(false) : startRec();
      async function startRec() {
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return C.toast('Aufnahme wird hier nicht unterstützt.');
        let stream;
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
        catch { return C.toast('Kein Zugriff auf das Mikrofon.'); }
        if (!document.body.contains(big)) { stream.getTracks().forEach(t => t.stop()); return; }
        // AAC (m4a) zuerst: spielt auf allen Geräten. Sonst Opus in WebM/Ogg (klein, aber ältere iPhones spielen es evtl. nicht).
        const mt = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
          .find(t => MediaRecorder.isTypeSupported?.(t)) || '';
        let mr;
        try { mr = new MediaRecorder(stream, { ...(mt ? { mimeType: mt } : {}), audioBitsPerSecond: 96000 }); }
        catch { mr = new MediaRecorder(stream); }
        const chunks = [];
        mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        rec = { mr, stream, start: Date.now(), cancel: false };
        setClip(null);
        mr.onstop = () => {
          const r = rec; rec = null; clearInterval(r.timer); r.stream.getTracks().forEach(t => t.stop());
          big.classList.remove('on'); big.setAttribute('aria-label', 'Aufnahme starten'); hint.textContent = 'Nochmal tippen für eine neue Aufnahme.';
          const ms = Math.min(MAX_MS, Date.now() - r.start);
          upd();
          if (r.cancel) return;
          if (ms < 400 || !chunks.length) return C.toast('Aufnahme zu kurz');
          const type = (mr.mimeType || mt || 'audio/mp4').toLowerCase();
          const ext = type.includes('mp4') || type.includes('aac') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          const blob = new Blob(chunks, { type: MIME[ext] });
          if (blob.size > MAX_BYTES) return C.toast('Aufnahme ist größer als 2 MB');
          setClip({ blob, mime: MIME[ext], ext, ms, note: 'Aufnahme' });
        };
        mr.start(250);
        big.classList.add('on'); big.setAttribute('aria-label', 'Aufnahme beenden'); hint.textContent = 'Aufnahme läuft… Tippe zum Beenden.';
        upd();
        rec.timer = setInterval(() => {
          const ms = Date.now() - rec.start;
          time.textContent = C.fmtDur(Math.min(ms, MAX_MS)) + ' / 0:30';
          fill.style.width = Math.min(100, ms / MAX_MS * 100) + '%';
          if (ms >= MAX_MS) stopRec(false);
        }, 100);
      }
    }
    function stopRec(cancel) { if (!rec) return; rec.cancel = cancel; if (rec.mr.state !== 'inactive') rec.mr.stop(); else { rec.stream.getTracks().forEach(t => t.stop()); rec = null; } }

    // --- Importieren ---
    function filePanel(p) {
      const inp = mk('input'); inp.type = 'file'; inp.accept = '.mp3,.m4a,.wav,.ogg,.webm,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/ogg,audio/webm'; inp.className = 'hidden';
      const pick = mk('button', 'ghost sb-pick'); pick.type = 'button'; pick.append(ico('upload'), mk('span', null, 'Datei wählen'));
      const st = mk('p', 'hint', 'mp3, m4a, wav, ogg oder webm. Höchstens 30 Sekunden und 2 MB. Längere oder größere Dateien werden automatisch gekürzt bzw. verkleinert. Am sichersten für alle Geräte: mp3 oder m4a.');
      p.append(pick, inp, st);
      pick.onclick = () => inp.click();
      inp.onchange = async () => {
        const f = inp.files[0]; inp.value = ''; if (!f) return;
        pick.disabled = true; st.textContent = 'Datei wird geprüft…';
        try {
          const c = await prepareFile(f);
          setClip(c);
          st.textContent = f.name;
          if (!meta.name.trim()) { meta.name = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 40); form.querySelector('input[type=text]').value = meta.name; upd(); }
        } catch (e) { setClip(null); st.textContent = e.message || String(e); }
        pick.disabled = false;
      };
    }

    save.onclick = async () => {
      if (!clip || !meta.name.trim()) return;
      save.disabled = true; save.textContent = 'Wird hochgeladen…';
      try {
        const s = await uploadSound(clip, meta);
        if (C.playing() === 'preview') C.stopClip();
        C.closeModal();
        if (T.filter !== 'all' && !matches(s, T.filter, '')) { T.filter = 'all'; C.lsSet('sb_filter', 'all'); renderChips(); }
        renderGrid();
        C.toast('Sound gespeichert');
      } catch (e) {
        if (C.isBanError(e)) C.setBanned(true);
        C.toast(e.message || String(e));
        save.textContent = 'Speichern'; upd();
      }
    };
    sel('rec');
  });
  // Sheet geschlossen: laufende Aufnahme abbrechen, Vorschau stoppen
  const modal = document.getElementById('modal');
  const mo = new MutationObserver(() => {
    if (!modal.classList.contains('hidden') && document.getElementById('box').classList.contains('sb-sheet')) return;
    mo.disconnect(); if (rec) { rec.cancel = true; try { rec.mr.stop(); } catch {} }
    if (C.playing() === 'preview') C.stopClip();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  });
  mo.observe(modal, { attributes: true, attributeFilter: ['class'] });
  mo.observe(document.getElementById('box'), { childList: true });
}

async function uploadSound(clip, meta) {
  const path = `${C.me.id}/${crypto.randomUUID()}.${clip.ext}`;
  const { error: e1 } = await C.sb.storage.from('sounds').upload(path, clip.blob, { contentType: clip.mime, upsert: false });
  if (e1) throw new Error(/size|exceed|large/i.test(e1.message || '') ? 'Datei ist zu groß (max. 2 MB)' : /mime|type/i.test(e1.message || '') ? 'Dieses Format ist nicht erlaubt' : 'Hochladen fehlgeschlagen: ' + e1.message);
  const row = { name: meta.name.trim().slice(0, 40), emoji: meta.emoji, category: meta.category, path, mime: clip.mime, size_bytes: clip.blob.size, duration_ms: Math.max(1, Math.min(MAX_MS, Math.round(clip.ms))), created_by: C.me.id };
  const { data, error } = await C.sb.from('sounds').insert(row).select().single();
  if (error) { C.sb.storage.from('sounds').remove([path]); throw new Error(missingTable(error) ? 'Soundboard ist noch nicht eingerichtet (migration-8.sql)' : error.message); }
  const s = { ...row, ...data };
  if (!T.list.some(x => x.id === s.id)) T.list.unshift(s);
  C.SND.set(s.id, s);
  C.mediaUrl(path, 'sounds');
  return s;
}

// Datei prüfen: Format, Länge, Größe. Zu lang oder zu groß → erste 30 s als WAV (Mono, 22 kHz) neu schreiben.
async function prepareFile(f) {
  const ext = (f.name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase().replace('mpeg', 'mp3');
  const e = MIME[ext] ? ext : TYPE_EXT[(f.type || '').split(';')[0].toLowerCase()];
  if (!e) throw new Error('Nur mp3, m4a, wav, ogg oder webm.');
  if (f.size > 50 * 1024 * 1024) throw new Error('Datei ist viel zu groß.');
  let buf = null;
  try { buf = await decode(await f.arrayBuffer()); } catch { buf = null; }
  let ms = buf ? buf.duration * 1000 : await metaDuration(f);
  if (!ms || !isFinite(ms)) throw new Error('Diese Datei kann dein Gerät nicht lesen. Versuche mp3 oder m4a.');
  if (ms < 100) throw new Error('Die Datei ist leer oder zu kurz.');
  if (ms <= MAX_MS + 400 && f.size <= MAX_BYTES) return { blob: new Blob([f], { type: MIME[e] }), mime: MIME[e], ext: e, ms: Math.min(ms, MAX_MS), note: '' };
  if (!buf) throw new Error('Datei ist zu lang oder zu groß und kann hier nicht gekürzt werden.');
  const out = await toWav(buf, MAX_MS / 1000, 22050);
  const why = ms > MAX_MS + 400 ? `Auf 30 Sekunden gekürzt (Original ${C.fmtDur(ms)})` : `Verkleinert (Original ${fmtSize(f.size)})`;
  return { blob: out.blob, mime: 'audio/wav', ext: 'wav', ms: out.ms, note: why };
}
function decode(ab) {
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return Promise.reject(new Error('kein AudioContext'));
  const ac = new AC();
  return new Promise((res, rej) => {
    const done = (fn, v) => { try { ac.close(); } catch {} fn(v); };
    const p = ac.decodeAudioData(ab, b => done(res, b), err => done(rej, err || new Error('decode')));
    if (p?.catch) p.catch(() => {});
  });
}
function metaDuration(f) {
  return new Promise(res => {
    const a = new Audio(), u = URL.createObjectURL(f); let t;
    const end = v => { clearTimeout(t); URL.revokeObjectURL(u); res(v); };
    a.preload = 'metadata'; a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration * 1000 : 0); a.onerror = () => end(0);
    t = setTimeout(() => end(0), 5000); a.src = u;
  });
}
async function toWav(buf, maxSec, rate) {
  const sec = Math.min(buf.duration, maxSec), len = Math.max(1, Math.floor(sec * rate));
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oc = new OAC(1, len, rate), src = oc.createBufferSource();
  src.buffer = buf; src.connect(oc.destination); src.start(0);
  const out = await oc.startRendering(), d = out.getChannelData(0);
  if (buf.duration > maxSec) { const fade = Math.min(len, Math.floor(rate * 0.06)); for (let i = 0; i < fade; i++) d[len - 1 - i] *= i / fade; }
  const dv = new DataView(new ArrayBuffer(44 + len * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + len * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); str(36, 'data'); dv.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) { const v = Math.max(-1, Math.min(1, d[i])); dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true); }
  return { blob: new Blob([dv], { type: 'audio/wav' }), ms: Math.round(sec * 1000) };
}

/* ---------- Details: abspielen, Favorit, bearbeiten, löschen ---------- */
function openDetails(s) {
  const { mk, ico } = C;
  C.openModal(box => {
    const top = mk('div', 'sb-dtop');
    const big = mk('button', 'sb-dplay'); big.type = 'button'; big.dataset.clip = s.id; big.setAttribute('aria-label', `${s.name} abspielen`);
    big.append(mk('span', 'sbt-e', s.emoji || '🔊'), mk('i', 'sbt-bar')); big.onclick = () => play(s);
    const tx = mk('div', 'grow');
    const who = s.created_by ? (s.created_by === C.me.id ? 'dir' : (C.users.get(s.created_by)?.username || '…')) : 'gelöschtem Konto';
    const when = new Date(s.created_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });
    tx.append(mk('h3', null, s.name), mk('small', 'stat', `${catName(s.category)} · ${C.fmtDur(s.duration_ms)} · von ${who} · ${when}`));
    top.append(big, tx); box.append(top);
    const row = mk('div', 'sb-dbtns');
    const pb = mk('button', 'ghost'); pb.type = 'button'; pb.dataset.clip = s.id; pb.append(ico('play'), ico('stop'), mk('span', null, 'Abspielen')); pb.classList.add('sb-pl');
    pb.onclick = () => play(s);
    const fb = mk('button', 'ghost'); fb.type = 'button';
    const drawFav = () => { fb.replaceChildren(ico('star'), mk('span', null, T.favs.has(s.id) ? 'Favorit ✓' : 'Zu Favoriten')); fb.classList.toggle('on', T.favs.has(s.id)); };
    fb.onclick = async () => { await toggleFav(s); drawFav(); };
    drawFav(); row.append(pb, fb); box.append(row);
    if (s.created_by && s.created_by !== C.me.id) {
      const rb = mk('button', 'ghost danger'); rb.type = 'button'; rb.append(ico('flag'), mk('span', null, 'Melden'));
      rb.onclick = () => openReport('sound', s.id, `${s.emoji || '🔊'} ${s.name}`); row.append(rb);
    }
    C.plPaint(true);
    if (!canEdit(s)) { box.append(mk('p', 'hint', 'Nur wer den Sound erstellt hat, kann ihn umbenennen oder löschen.')); return; }
    const form = mk('div'); box.append(form);
    const meta = metaFields(form, s);
    const save = mk('button', 'gold sb-save', 'Änderungen speichern'); save.type = 'button';
    const upd = () => { save.disabled = !meta.name.trim(); }; meta.onChange = upd;
    save.onclick = async () => {
      const v = { name: meta.name.trim().slice(0, 40), emoji: meta.emoji, category: meta.category };
      save.disabled = true;
      const { error } = await C.sb.from('sounds').update(v).eq('id', s.id);
      if (error) { save.disabled = false; if (C.isBanError(error)) C.setBanned(true); return C.toast('Speichern fehlgeschlagen: ' + error.message); }
      Object.assign(s, v); C.SND.set(s.id, { ...(C.SND.get(s.id) || {}), ...s });
      renderGrid(); C.closeModal(); C.toast('Gespeichert');
    };
    const del = mk('button', 'ghost danger leave', 'Sound löschen'); del.type = 'button';
    let armed = false;
    del.onclick = async () => {
      if (!armed) { armed = true; del.textContent = 'Wirklich löschen? Nochmal tippen'; setTimeout(() => { armed = false; del.textContent = 'Sound löschen'; }, 4000); return; }
      del.disabled = true;
      const { error } = await C.sb.from('sounds').delete().eq('id', s.id);
      if (error) { del.disabled = false; return C.toast('Löschen fehlgeschlagen: ' + error.message); }
      C.sb.storage.from('sounds').remove([s.path]);
      if (C.playing() === s.id) C.stopClip();
      T.list = T.list.filter(x => x.id !== s.id); T.favs.delete(s.id); C.SND.delete(s.id);
      renderGrid(); C.closeModal(); C.toast('Sound gelöscht');
    };
    if (s.created_by !== C.me.id) box.append(mk('p', 'hint', 'Du bearbeitest als Admin den Sound einer anderen Person.'));
    box.append(save, del);
  });
}

/* ---------- Im Chat: Sound auswählen und senden ---------- */
export async function openChatPicker() {
  const { mk, ico } = C;
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  let filter = T.favs.size ? 'fav' : 'all', q = '', touched = false;   // mit Favoriten starten, wenn es welche gibt
  C.openModal(box => {
    box.classList.add('sb-pick-sheet');
    box.append(mk('h3', null, 'Sound senden'));
    const s = mk('input'); s.type = 'search'; s.placeholder = 'Sounds durchsuchen…'; s.autocomplete = 'off'; s.setAttribute('aria-label', 'Sounds durchsuchen');
    const chips = mk('div', 'sb-chips'), list = mk('div', 'sb-list');
    box.append(s, chips, list);
    s.addEventListener('input', () => { q = s.value; draw(); });
    const drawChips = () => chipRow(chips, filter, k => { filter = k; touched = true; drawChips(); draw(); }, false);
    function draw() {
      if (!document.body.contains(list)) { sheetRefresh = null; return; }
      list.replaceChildren();
      if (T.err === 'missing') return list.append(mk('p', null, 'Das Soundboard ist noch nicht eingerichtet (migration-8.sql).'));
      if (T.err) return list.append(mk('p', null, 'Sounds konnten nicht geladen werden.'));
      if (!T.loaded) return list.append(mk('p', null, 'Lade…'));
      const nq = norm(q.trim());
      const items = T.list.filter(x => matches(x, filter, nq));
      if (!items.length) return list.append(mk('p', null, !T.list.length ? 'Noch keine Sounds. Lege im Tab „Soundboard“ den ersten an.' : filter === 'fav' && !nq ? 'Noch keine Favoriten. Tippe im Soundboard auf den Stern.' : 'Nichts gefunden.'));
      items.forEach(x => {
        const li = mk('div', 'li sb-li');
        const pb = mk('button', 'icon sb-lplay'); pb.type = 'button'; pb.dataset.clip = x.id; pb.setAttribute('aria-label', `${x.name} anhören`);
        pb.append(ico('play'), ico('stop')); pb.onclick = ev => { ev.stopPropagation(); play(x); };
        const g = mk('div', 'grow'); g.append(mk('b', null, `${x.emoji || '🔊'} ${x.name}`), mk('span', 'stat', `${catName(x.category)} · ${C.fmtDur(x.duration_ms)}`));
        const send = mk('button', 'ghost sm sb-send', 'Senden'); send.type = 'button';
        send.onclick = async ev => {
          ev.stopPropagation(); send.disabled = true;
          if (await C.sendSound(x)) C.closeModal(); else send.disabled = false;
        };
        li.onclick = () => play(x);
        li.append(pb, g, send); list.append(li);
      });
      C.plPaint(true);
    }
    sheetRefresh = draw;
    drawChips(); draw();
    load().then(() => { if (!touched) { filter = T.favs.size ? 'fav' : 'all'; drawChips(); } draw(); });
  });
}
