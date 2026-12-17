// Chat-Extras: kleines Menü, Wischen zum Antworten, Weiterleiten, @-Erwähnungen.
// app.js ruft initExtras(ctx) einmal auf und hängt sich mit kleinen Haken an diese Funktionen.
let C = null;
export function initExtras(ctx) { C = ctx; }

/* ---------- Kleines Menü an einem Knopf (z. B. Anhängen: Foto oder Umfrage) ---------- */
let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }
document.addEventListener('click', e => { if (menuEl && !e.target.closest?.('.amenu')) closeMenu(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
export function popMenu(anchor, items) {
  closeMenu();
  const m = C.mk('div', 'amenu'); m.setAttribute('role', 'menu');
  items.forEach(([icon, label, fn]) => {
    const b = C.mk('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    b.append(C.ico(icon), C.mk('span', null, label));
    b.onclick = ev => { ev.stopPropagation(); closeMenu(); fn(); };
    m.append(b);
  });
  document.body.append(m); menuEl = m;
  const r = anchor.getBoundingClientRect(), v = window.visualViewport, vw = v?.width || innerWidth, vy = v?.offsetTop || 0;
  m.style.left = Math.max(8, Math.min(vw - m.offsetWidth - 8, r.left)) + 'px';
  m.style.top = Math.max(vy + 8, r.top - m.offsetHeight - 8) + 'px';
  m.querySelector('button')?.focus({ preventScroll: true });
}

/* ---------- Namen (migration-36.sql) ---------- */
// Anzeigename: 2 bis 24 Zeichen (ein Emoji zählt als eins), Emoji, Leerzeichen, Umlaute und Sonderzeichen erlaubt.
// Nicht erlaubt: @ (Erwähnungen) und unsichtbare Steuer- und Richtungszeichen. Gleiche Regeln wie display_name_clean().
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('de', { granularity: 'grapheme' }) : null;
export const glyphs = s => SEG ? [...SEG.segment(s || '')].map(x => x.segment) : Array.from(s || '');
export const nameLen = s => glyphs(s).length;
// Erstes sichtbares Zeichen für den Profilbild-Buchstaben (ganzes Emoji statt halbem Zeichen)
export const firstGlyph = (s, dflt = '?') => (glyphs((s || '').trim())[0] || dflt).toUpperCase();
const BAD_CH = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/;
export function cleanName(v) {
  const name = String(v || '').replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ').trim();
  let error = null;
  if (BAD_CH.test(name)) error = 'Keine unsichtbaren Zeichen.';
  else if (name.includes('@')) error = 'Kein @ (das ist für Erwähnungen).';
  else if (name && nameLen(name) < 2) error = 'Mindestens 2 Zeichen.';
  else if (nameLen(name) > 24 || name.length > 64) error = 'Höchstens 24 Zeichen.';
  return { name, error };
}
// Benutzername zum Anmelden: strenge Regeln wie früher
export const LOGIN_RE = /^[A-Za-z0-9_.-]{3,20}$/;

/* ---------- @-Erwähnungen ---------- */
// Anzeigenamen dürfen seit migration-36.sql Emoji, Leerzeichen und Sonderzeichen enthalten („@Max 🔥“). Erkannt wird darum
// nur, was zu einem bekannten Namen passt. Danach darf kein Buchstabe und keine Zahl folgen; ein Punkt direkt nach dem
// Namen (Satzende) gehört nicht dazu.
const NAME_CH = /[\p{L}\p{N}_-]/u;
const endsOk = (t, i) => !(NAME_CH.test(t[i] || '') || (t[i] === '.' && NAME_CH.test(t[i + 1] || '')));
const startOk = (t, i) => i === 0 || !/[\p{L}\p{N}_.@-]/u.test(t[i - 1]);
// Erwähnte Namen im Text (aus einer Liste bekannter Namen, längster Treffer zuerst)
export function findMentions(text, names) {
  const out = []; if (!text || !names.length || !text.includes('@')) return out;
  const low = names.map(n => [n, n.toLowerCase()]).sort((a, b) => b[1].length - a[1].length), t = text, tl = text.toLowerCase();
  for (let i = t.indexOf('@'); i >= 0; i = t.indexOf('@', i + 1)) {
    if (!startOk(t, i)) continue;
    const hit = low.find(([, l]) => tl.startsWith(l, i + 1) && endsOk(t, i + 1 + l.length));
    if (hit) { out.push({ start: i, end: i + 1 + hit[1].length, name: hit[0] }); i += hit[1].length; }
  }
  return out;
}
const groupNames = () => { const r = C.rooms().get(C.active()); if (r?.kind !== 'group') return []; return r.members.map(id => C.users().get(id)?.username).filter(Boolean); };
export function mentionsMe(body, myName) { return !!myName && findMentions(body || '', [myName]).length > 0; }
// Text mit hervorgehobenen @Namen (nur Namen von Mitgliedern der offenen Gruppe)
export function mentionText(text) {
  const f = document.createDocumentFragment(), hits = findMentions(text, groupNames());
  if (!hits.length) { f.append(document.createTextNode(text)); return f; }
  const me = C.me() && C.users().get(C.me().id)?.username?.toLowerCase(); let pos = 0;
  hits.forEach(h => {
    if (h.start > pos) f.append(document.createTextNode(text.slice(pos, h.start)));
    const s = C.mk('span', 'mention' + (h.name.toLowerCase() === me ? ' me' : ''), text.slice(h.start, h.end));
    const r = C.rooms().get(C.active()), id = r?.members.find(x => C.users().get(x)?.username === h.name);
    if (id) { s.setAttribute('role', 'link'); s.tabIndex = 0; s.onclick = ev => { ev.stopPropagation(); C.openProfile(id); }; }
    f.append(s); pos = h.end;
  });
  if (pos < text.length) f.append(document.createTextNode(text.slice(pos)));
  return f;
}

// Vorschläge beim Tippen von „@“ (nur in Gruppen). Tastatur: Pfeile, Enter/Tab übernimmt, Escape schließt.
const MN = { el: null, items: [], sel: 0, start: -1 };
export function initMentions(inp) {
  const close = () => { MN.el?.remove(); MN.el = null; MN.items = []; MN.start = -1; };
  const pick = name => {
    const end = inp.selectionStart ?? inp.value.length, v = inp.value.slice(0, MN.start) + '@' + name + ' ' + inp.value.slice(end);
    if (inp.maxLength > 0 && v.length > inp.maxLength) return close();
    inp.value = v; const c = MN.start + name.length + 2; inp.setSelectionRange(c, c); close(); C.afterInput(); inp.focus();
  };
  const draw = () => {
    if (!MN.items.length) return close();
    if (!MN.el) { MN.el = C.mk('div', 'mlist'); MN.el.setAttribute('role', 'listbox'); MN.el.setAttribute('aria-label', 'Person erwähnen'); document.body.append(MN.el); }
    MN.el.replaceChildren();
    MN.items.forEach((u, i) => {
      const b = C.mk('button', i === MN.sel ? 'on' : ''); b.type = 'button'; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(i === MN.sel));
      b.append(C.avatar(u, 'sm'), C.mk('span', null, u.username));
      b.onpointerdown = ev => ev.preventDefault();   // Fokus bleibt im Eingabefeld (Tastatur bleibt offen)
      b.onclick = ev => { ev.stopPropagation(); pick(u.username); };
      MN.el.append(b);
    });
    MN.el.children[MN.sel]?.scrollIntoView({ block: 'nearest' });
    const c = document.getElementById('composer').getBoundingClientRect(), v = window.visualViewport;
    MN.el.style.left = (c.left + 8) + 'px'; MN.el.style.width = Math.min(320, c.width - 16) + 'px';
    MN.el.style.bottom = ((v ? v.height + v.offsetTop : innerHeight) - c.top + 6) + 'px';
  };
  const update = () => {
    const r = C.rooms().get(C.active());
    if (r?.kind !== 'group') return close();
    const caret = inp.selectionStart ?? inp.value.length, mt = inp.value.slice(0, caret).match(/(^|[\s(])@([^@\n]{0,40})$/);   // Namen mit Leerzeichen: weiter vorschlagen, solange etwas passt
    if (!mt) return close();
    const q = mt[2].toLowerCase(); MN.start = caret - mt[2].length - 1;
    const prev = MN.items[MN.sel]?.id;
    MN.items = r.members.filter(id => id !== C.me().id).map(id => C.users().get(id)).filter(u => u && u.username.toLowerCase().includes(q))
      .sort((a, b) => (b.username.toLowerCase().startsWith(q) - a.username.toLowerCase().startsWith(q)) || a.username.localeCompare(b.username, 'de'));   // alle Mitglieder, die Liste scrollt
    MN.sel = Math.max(0, MN.items.findIndex(u => u.id === prev));
    draw();
  };
  inp.addEventListener('input', update);
  inp.addEventListener('click', update);
  inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp) close(); }, 150));
  // vor dem Senden mit Enter (app.js) abfangen
  document.addEventListener('keydown', ev => {
    if (ev.target !== inp || !MN.el) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); MN.sel = (MN.sel + (ev.key === 'ArrowDown' ? 1 : -1) + MN.items.length) % MN.items.length; draw(); }
    else if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); ev.stopImmediatePropagation(); pick(MN.items[MN.sel].username); }
    else if (ev.key === 'Escape') { ev.stopImmediatePropagation(); close(); }
  }, true);
  return { close };
}

/* ---------- Wischen zum Antworten ---------- */
// Nachricht nach rechts ziehen (Touch): ab 56 px erscheint der Antwort-Pfeil kräftig, Loslassen setzt die Antwort.
// Senkrecht scrollt die Liste wie gewohnt (touch-action: pan-y). Nicht am linken Rand (iOS-Zurück-Geste) und nicht auf
// Wellenform, Links, Umfragen, Reaktionen oder der Aktionsleiste.
export function initSwipe(box, onReply) {
  let st = null, swallow = 0;
  const reset = () => {
    if (!st) return; const s = st; st = null;
    if (s.col) { s.col.style.transition = 'transform .2s ease'; s.col.style.transform = ''; setTimeout(() => { s.col.style.transition = ''; }, 220); }
    s.hint?.remove(); s.el.classList.remove('swiping');
  };
  box.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'mouse' || !ev.isPrimary || st) return;
    const el = ev.target.closest('.m'); if (!el || !el.dataset.id || el.classList.contains('pending')) return;
    if (ev.clientX < 28 || ev.target.closest('.vp-wave, a, button, input, textarea, .acts, .poll, .rx, .mention')) return;
    st = { el, col: el.querySelector('.mcol'), x: ev.clientX, y: ev.clientY, lock: null, armed: false, id: ev.pointerId };
  }, { passive: true });
  box.addEventListener('pointermove', ev => {
    if (!st || ev.pointerId !== st.id) return;
    const dx = ev.clientX - st.x, dy = ev.clientY - st.y;
    if (!st.lock) {
      if (Math.hypot(dx, dy) < 10) return;
      if (!(dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.4)) { st = null; return; }
      st.lock = 'x'; st.el.classList.add('swiping');
      st.hint = C.mk('div', 'swipe-hint'); st.hint.append(C.ico('reply')); st.el.append(st.hint);
    }
    const d = Math.max(0, Math.min(88, dx * 0.6));
    st.col.style.transform = `translateX(${d}px)`;
    st.hint.style.opacity = String(Math.min(1, d / 56)); st.hint.style.transform = `scale(${0.6 + 0.4 * Math.min(1, d / 56)})`;
    const armed = d >= 56;
    if (armed && !st.armed) try { navigator.vibrate?.(8); } catch {}
    st.armed = armed; st.hint.classList.toggle('on', armed);
  });
  const end = ev => {
    if (!st || ev.pointerId !== st.id) return;
    const s = st;
    if (s.lock) { swallow = Date.now(); if (s.armed && ev.type === 'pointerup') onReply(s.el.dataset.id); }
    reset();
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('click', ev => { if (Date.now() - swallow < 400) { ev.stopPropagation(); ev.preventDefault(); } }, true);
}

/* ---------- Weiterleiten ---------- */
const extOf = p => (p.match(/\.([a-z0-9]{2,5})$/i) || [, 'bin'])[1];
export function canForward(m) { return !!m && typeof m.id === 'number' && !m._state && !(typeof m.body === 'string' && m.body.startsWith('📊 ') && !m.media_type); }
export function openForward(m) {
  if (C.banned()) return C.toast('Dein Konto ist gesperrt');
  const chosen = new Set();
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Weiterleiten'));
    box.append(C.mk('div', 'fw-prev', C.previewText(m)));
    const q = C.mk('input'); q.type = 'search'; q.placeholder = 'Chat suchen…'; q.autocomplete = 'off'; q.setAttribute('aria-label', 'Chat suchen');
    const list = C.mk('div', 'fw-list'), go = C.mk('button', 'gold', 'Senden'); go.type = 'button';
    box.append(q, list, go);
    const rooms = [...C.rooms().values()].sort((a, b) => new Date(b.lastTs) - new Date(a.lastTs));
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
      let ok = 0;
      for (const rid of chosen) { const r = await forwardTo(m, rid); if (r === 'banned') break; if (r) ok++; }
      C.closeModal();
      if (ok) C.toast(ok === 1 ? 'Weitergeleitet' : `An ${ok} Chats weitergeleitet`);
    };
  });
}
// Kopiert Medien in den Ordner des Ziel-Chats (die Speicher-Regeln erlauben Zugriff nur je Chat) und legt eine neue Nachricht an.
async function forwardTo(m, rid) {
  const st = C.sb.storage.from('chat-media'), copied = [];
  const copy = async p => {
    const pre = /\/([vf])-[^/]+$/.exec(p)?.[1];   // Videos/Dateien (v-…/f-…) zählen weiter zum Kontingent (migration-43.sql)
    const to = `${rid}/${pre ? pre + '-' : ''}${crypto.randomUUID()}${pre && p.endsWith('-poster.jpg') ? '-poster' : ''}.${extOf(p)}`;
    const { error } = await st.copy(p, to);
    if (error) {   // Rückfall: herunterladen und neu hochladen
      const url = await C.mediaUrl(p); if (!url) throw new Error('Datei nicht erreichbar');
      const blob = await (await fetch(url)).blob();
      const { error: e2 } = await st.upload(to, blob, { contentType: blob.type || undefined }); if (e2) throw e2;
    }
    copied.push(to); return to;
  };
  try {
    const row = { room_id: rid, user_id: C.me().id, body: m.body || '' };
    if (m.media_type) row.media_type = m.media_type;
    if (m.media_type === 'sound') row.sound_id = m.sound_id || null;
    if (m.media_path) row.media_path = await copy(m.media_path);
    if (Array.isArray(m.media) && m.media.length) row.media = await Promise.all(m.media.map(async (x, i) => ({ ...x, p: i === 0 && row.media_path && x.p === m.media_path ? row.media_path : await copy(x.p) })));
    const extra = { forwarded: true };
    if (m.media_duration) extra.media_duration = m.media_duration;
    if (Array.isArray(m.waveform)) extra.waveform = m.waveform;
    let { data, error } = await C.sb.from('messages').insert({ ...row, ...extra }).select('*, reactions(emoji,user_id)').single();
    if (error && C.isMissingColumn(error)) ({ data, error } = await C.sb.from('messages').insert(row).select('*, reactions(emoji,user_id)').single());
    if (error) throw error;
    C.addIncoming(data, true);
    return true;
  } catch (e) {
    if (copied.length) st.remove(copied);
    if (C.isBanError(e)) { C.setBanned(true); C.toast('Dein Konto ist gesperrt'); return 'banned'; }
    C.toast('Weiterleiten fehlgeschlagen: ' + (e.message || e)); return false;
  }
}
