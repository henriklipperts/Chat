// Admin-Bereich für den Betreiber (Site-Admin).
// Wird von app.js nur per dynamic import geladen, wenn rpc('is_site_admin') true liefert.
// Sicherheit hängt NICHT an diesem Code: Jede admin_*-Funktion in der Datenbank prüft selbst
// is_site_admin(), und Privatchats liefert die Datenbank nur als Metadaten (siehe migration-7.sql).

import { LOGIN_DOMAIN } from './login.js';

let C = null;          // Kontext aus app.js (Supabase-Client, Hilfsfunktionen, Zustand)
let A = null;          // Zustand des Admin-Bereichs
const STD_ROOM = '00000000-0000-0000-0000-000000000001';   // „Allgemein“ kann nicht gelöscht werden
const PAGE = 50;
const STORAGE_WARN = 800 * 1024 ** 2;   // Warnung ab 800 MB (Gratis-Plan: 1 GB Speicher)
const BUCKETS = { 'chat-media': 'Medien', avatars: 'Bilder', sounds: 'Sounds', videos: 'Videos' };

const TABS = [['overview', 'Übersicht'], ['questions', 'Fragen'], ['reports', 'Meldungen'], ['groups', 'Gruppen'], ['dms', 'Privatchats'], ['users', 'Nutzer'], ['videos', 'Videos'], ['log', 'Protokoll']];
const ACTIONS = {
  delete_message: 'Nachricht gelöscht', remove_member: 'Mitglied entfernt', ban_user: 'Nutzer gesperrt',
  unban_user: 'Nutzer entsperrt', delete_sound: 'Sound gelöscht', rename_group: 'Gruppe umbenannt',
  set_call_max: 'Videoanrufe: Höchstzahl geändert', delete_video: 'Video gelöscht', delete_video_comment: 'Video-Kommentar gelöscht', resolve_video_reports: 'Meldungen erledigt', resolve_report: 'Meldung erledigt', delete_reported: 'Gemeldetes gelöscht', delete_group: 'Gruppe gelöscht',
  create_question: 'Frage gestellt', close_question: 'Frage beendet', delete_question: 'Frage gelöscht', remind_question: 'An Frage erinnert',
  rename_user: 'Name geändert', set_status: 'Status geändert', clear_status: 'Status gelöscht', clear_avatar: 'Profilbild gelöscht',
  clear_group_avatar: 'Gruppenbild entfernt', add_member: 'Zu Gruppe hinzugefügt', make_group_admin: 'Zum Gruppen-Admin gemacht',
  remove_group_admin: 'Gruppen-Admin entzogen', delete_user_messages: 'Alle Gruppennachrichten gelöscht', sign_out_user: 'Überall abgemeldet',
};

/* ---------- Hilfen ---------- */
const nf = new Intl.NumberFormat('de-DE');
const num = n => nf.format(Number(n) || 0);
function bytes(n) {
  n = Number(n) || 0;
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' GB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}
function fmtDate(t) { return t ? new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' }) : '–'; }
function fmtDateTime(t) { return t ? new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–'; }
function fmtRel(t) {
  if (!t) return 'nie';
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 60) return 'gerade eben';
  if (s < 3600) return `vor ${Math.floor(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.floor(s / 3600)} Std.`;
  if (s < 172800) return 'gestern';
  if (s < 7 * 86400) return `vor ${Math.floor(s / 86400)} Tagen`;
  return fmtDate(t);
}
const pct = (a, b) => b ? Math.round(a * 100 / b) : 0;
function btn(cls, text, fn) { const b = C.mk('button', cls, text); b.type = 'button'; if (fn) b.onclick = fn; return b; }
async function rpc(name, args) {
  const { data, error } = await C.sb.rpc(name, args);
  if (error) throw new Error(error.message || 'Fehler');
  return data;
}
const errText = e => String(e?.message || e || 'Fehler');

// Bestätigungsdialog (Sheet). confirmText: Text, den man eintippen muss (z. B. Gruppenname)
function confirmSheet({ title, text, ok, danger = true, input, confirmText, onOk }) {
  C.openModal(box => {
    box.append(C.mk('h3', null, title));
    if (text) box.append(C.mk('p', null, text));
    let field = null;
    if (input || confirmText != null) {
      field = C.mk('input'); field.type = 'text'; field.autocomplete = 'off'; field.spellcheck = false;
      field.placeholder = input?.placeholder || confirmText || ''; field.maxLength = input?.maxLength || 200;
      field.setAttribute('aria-label', input?.label || title);
      if (input?.value) field.value = input.value;
      box.append(field);
    }
    const go = btn(danger ? 'gold danger-fill' : 'gold', ok), cancel = btn('ghost', 'Abbrechen', C.closeModal);
    const check = () => { go.disabled = confirmText != null && field.value.trim() !== confirmText; };
    if (field) field.addEventListener('input', check);
    check();
    go.onclick = async () => {
      go.disabled = true;
      try { await onOk(field ? field.value.trim() : null); C.closeModal(); }
      catch (e) { C.toast(errText(e)); go.disabled = false; }
    };
    const row = C.mk('div', 'adm-btns'); row.append(go, cancel); box.append(row);
  });
}

/* ---------- Öffnen und Schließen ---------- */
export function openAdmin(ctx) {
  C = ctx;
  if (A?.root?.isConnected) { A.root.classList.remove('hidden'); return; }
  A = { tab: 'overview', timer: 0, group: null, stats: null, lists: {} };
  const root = C.mk('div', 'adm'); root.id = 'admin'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Admin-Bereich');
  const head = C.mk('header', 'adm-head');
  const back = C.iconBtn('back', 'Zurück', () => goBack()); back.classList.add('icon', 'acc');
  const tt = C.mk('div', 'grow'); tt.append(C.mk('div', 'adm-title', 'Admin-Bereich'));
  A.sub = C.mk('div', 'adm-sub', ''); tt.append(A.sub);
  const ref = C.iconBtn('refresh', 'Aktualisieren', () => refresh()); ref.classList.add('icon');
  head.append(back, tt, ref);
  const tabs = C.mk('nav', 'adm-tabs'); tabs.setAttribute('role', 'tablist');
  A.tabBtns = TABS.map(([k, t]) => {
    const b = btn('', t, () => selectTab(k)); b.setAttribute('role', 'tab'); b.dataset.k = k; tabs.append(b); return b;
  });
  A.body = C.mk('div', 'adm-body');
  A.view = C.mk('div', 'adm-view hidden');
  root.append(head, tabs, A.body, A.view);
  document.body.append(root);
  A.root = root;
  if (C.mobileMq.matches) history.pushState({ admin: 'main' }, '');
  addEventListener('popstate', onPop);
  document.addEventListener('keydown', onKey, true);   // vor app.js: ein offenes Sheet schließt zuerst nur das Sheet
  document.addEventListener('visibilitychange', onVis);
  selectTab('overview');
}
function closeAdmin() {
  stopTimers();
  removeEventListener('popstate', onPop);
  document.removeEventListener('keydown', onKey, true);
  document.removeEventListener('visibilitychange', onVis);
  A?.root?.remove(); A = null;
}
function onPop() {
  if (!A) return;
  const st = history.state?.admin;
  if (!st) return closeAdmin();
  if (st === 'main' && A.group) closeGroup(true);
}
function onKey(e) {
  if (e.key !== 'Escape' || !A) return;
  if (!document.getElementById('modal')?.classList.contains('hidden')) return;   // erst das Sheet schließen (macht app.js)
  if (document.querySelector('.lightbox')) return;
  goBack();
}
function onVis() { if (!document.hidden && A) { if (A.group) pollGroup(); else if (A.tab === 'overview') loadOverview(); } }
function goBack() {
  if (!A) return;
  if (C.mobileMq.matches && history.state?.admin) { history.back(); return; }
  if (A.group) closeGroup(true); else closeAdmin();
}
function stopTimers() { if (A) { clearInterval(A.timer); A.timer = 0; clearInterval(A.gtimer); A.gtimer = 0; } }
function refresh() { if (A.group) pollGroup(true); else selectTab(A.tab); }

function selectTab(k) {
  A.tab = k; stopTimers();
  A.tabBtns.forEach(b => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  A.body.replaceChildren(); A.body.scrollTop = 0;
  const wrap = C.mk('div', 'adm-wrap'); A.body.append(wrap); A.wrap = wrap;
  ({ overview: tabOverview, questions: tabQuestions, reports: tabReports, groups: tabGroups, dms: tabDms, users: tabUsers, videos: tabVideos, log: tabLog })[k](wrap);
}

/* ---------- Übersicht ---------- */
function tabOverview(wrap) {
  wrap.append(C.mk('p', 'adm-note', 'Lade Kennzahlen…'));
  loadOverview();
  A.timer = setInterval(() => { if (!document.hidden && A?.tab === 'overview' && !A.group) loadOverview(); }, 60000);
}
async function loadOverview() {
  const wrap = A.wrap;
  try {
    const s = await rpc('admin_stats');
    if (!A || A.tab !== 'overview' || A.wrap !== wrap) return;
    A.stats = s; drawOverview(wrap, s);
  } catch (e) { if (A?.wrap === wrap) { wrap.replaceChildren(C.mk('p', 'adm-note bad', 'Kennzahlen konnten nicht geladen werden: ' + errText(e))); } }
}
function tile(label, value, sub, cls) {
  const t = C.mk('div', 'adm-tile' + (cls ? ' ' + cls : ''));
  t.append(C.mk('div', 'adm-tl', label), C.mk('div', 'adm-tv', value));
  if (sub) t.append(C.mk('div', 'adm-ts', sub));
  return t;
}
function drawOverview(wrap, s) {
  const y = wrap.closest('.adm-body')?.scrollTop || 0;
  wrap.replaceChildren();
  A.sub.textContent = 'Stand ' + new Date(s.generated_at || Date.now()).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' · aktualisiert jede Minute';
  const storage = s.storage_bytes || {}, stTotal = Object.values(storage).reduce((a, b) => a + Number(b || 0), 0);
  const grid = C.mk('div', 'adm-tiles');
  grid.append(
    tile('Nutzer', num(s.users_total), `+${num(s.users_today)} heute · +${num(s.users_7d)} in 7 Tagen`),
    tile('Jetzt online', num(C.onlineCount()), 'Geräte mit offener App', 'live'),
    tile('Aktive Nutzer', num(s.active_24h), `24 Std. · ${num(s.active_7d)} in 7 Tagen`),
    tile('Nachrichten', num(s.messages_total), `${num(s.messages_today)} heute · ${num(s.messages_7d)} in 7 Tagen`),
    tile('Reaktionen', num(s.reactions_total)),
    tile('Gruppen', num(Number(s.groups_public) + Number(s.groups_private)), `${num(s.groups_public)} öffentlich · ${num(s.groups_private)} privat`),
    tile('Privatchats', num(s.dms)),
    tile('Push-Geräte', num(s.push_devices)),
    tile('Speicher', bytes(stTotal), (stTotal >= STORAGE_WARN ? 'Fast voll! Gratis-Plan: 1 GB. ' : 'von 1 GB im Gratis-Plan · ')
      + (Object.entries(storage).map(([k, v]) => `${BUCKETS[k] || k} ${bytes(v)}`).join(' · ') || 'leer'), stTotal >= STORAGE_WARN ? 'warn' : ''),
    tile('Datenbank', bytes(s.db_bytes), 'von 500 MB im Gratis-Plan'),
    tile('Gesperrt', num(s.banned), s.banned ? 'Konten' : 'niemand', s.banned ? 'warn' : ''),
  );
  wrap.append(grid);

  // Anteil Text, Bild, Audio
  const tot = Number(s.messages_total) || 0;
  const mix = C.mk('div', 'adm-card');
  mix.append(C.mk('h4', null, 'Nachrichten nach Art'));
  [['Text', s.messages_text], ['Bild', s.messages_image], ['Audio', s.messages_audio]].forEach(([l, v]) => {
    const r = C.mk('div', 'adm-mix'), bar = C.mk('div', 'adm-mixbar'), fill = C.mk('i');
    fill.style.width = pct(v, tot) + '%'; bar.append(fill);
    r.append(C.mk('span', 'adm-mixl', l), bar, C.mk('span', 'adm-mixv', `${pct(v, tot)} % · ${num(v)}`));
    mix.append(r);
  });

  const charts = C.mk('div', 'adm-charts');
  charts.append(chartCard('Nachrichten pro Tag', s.daily || [], 'messages', 'Nachrichten'), chartCard('Neue Nutzer pro Tag', s.daily || [], 'users', 'neue Nutzer'));
  wrap.append(charts);

  const top = C.mk('div', 'adm-card');
  top.append(C.mk('h4', null, 'Aktivste Gruppen (7 Tage)'));
  if (!s.top_groups?.length) top.append(C.mk('p', 'adm-note', 'Noch keine Gruppen.'));
  (s.top_groups || []).forEach((g, i) => {
    const li = C.mk('div', 'li adm-li');
    li.append(C.mk('span', 'adm-rank', String(i + 1)), C.groupAvatar(g.name, 'sm', g.avatar_path));
    const t = C.mk('div', 'grow'); t.append(C.mk('b', null, g.name || 'Gruppe'), C.mk('span', 'stat', `${num(g.messages_7d)} Nachrichten · zuletzt ${fmtRel(g.last_activity)}`));
    li.append(t, chev()); li.onclick = () => openGroup(g.id); top.append(li);
  });
  const two = C.mk('div', 'adm-two'); two.append(top, mix); wrap.append(two);
  wrap.append(callCard(), kiCard());
  const b = wrap.closest('.adm-body'); if (b) b.scrollTop = y;
}
// Videoanrufe: Höchstzahl der Personen pro Anruf (migration-17.sql)
function callCard() {
  const card = C.mk('div', 'adm-card adm-call');
  card.append(C.mk('h4', null, 'Videoanrufe'));
  const row = C.mk('label', 'adm-callrow');
  row.append(C.mk('span', 'grow', 'Höchstens Personen pro Anruf'));
  const sel = C.mk('select'); sel.disabled = true; sel.setAttribute('aria-label', 'Höchstens Personen pro Anruf');
  for (let n = 2; n <= 8; n++) { const o = C.mk('option', null, String(n) + (n === 4 ? ' (Standard)' : '')); o.value = String(n); sel.append(o); }
  row.append(sel);
  const note = C.mk('p', 'adm-note');
  const hint = n => {
    note.classList.toggle('bad', n >= 6);
    note.textContent = n <= 4 ? 'Läuft auch auf älteren Handys flüssig.'
      : n === 5 ? 'Jedes Gerät schickt sein Bild an alle anderen. Bei 5 Personen klappt das auf neueren Handys mit gutem WLAN meist noch gut; die Bildqualität wird automatisch gesenkt.'
      : `Bei ${n} Personen schickt jedes Handy ${n - 1} Videos gleichzeitig. Auf älteren Handys, im Mobilfunk und in schwachem WLAN ruckelt es dann oft, und der Akku wird schnell warm. Die Bildqualität wird automatisch stark gesenkt.`;
  };
  card.append(row, note);
  C.sb.from('call_settings').select('max_people').maybeSingle().then(({ data, error }) => {
    if (error) { note.classList.add('bad'); note.textContent = 'Noch nicht eingerichtet: migration-17.sql im SQL Editor ausführen.'; return; }
    sel.value = String(data?.max_people || 4); sel.disabled = false; hint(Number(sel.value));
  });
  sel.onchange = async () => {
    const n = Number(sel.value); sel.disabled = true;
    try { await rpc('admin_set_call_max', { p_max: n }); hint(n); C.toast(`Videoanrufe: jetzt bis zu ${n} Personen`); }
    catch (e) { C.toast(errText(e)); }
    finally { sel.disabled = false; }
  };
  return card;
}
// KI-Hilfe im Tab „Schrift“ (migration-39.sql + migration-40.sql, Edge Function schrift-ki):
// Ein/Aus, Anfragen pro Person und Tag (Standard: ohne Limit), Modell für getippte Aufgaben und Modell für Fotos
const KI_MODELS = ['gemma-4-31b-it', 'gemma-4-26b-a4b-it', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest'];
function kiCard() {
  const card = C.mk('div', 'adm-card adm-call adm-ki');
  card.append(C.mk('h4', null, 'KI im Tab „Schrift“'));
  const note = C.mk('p', 'adm-note', 'Lädt …');
  card.append(note);
  const draw = d => {
    card.replaceChildren(C.mk('h4', null, 'KI im Tab „Schrift“'));
    const on = C.mk('label', 'adm-callrow');
    const cb = C.mk('input'); cb.type = 'checkbox'; cb.checked = !!d.enabled; cb.className = 'adm-kion';
    on.append(C.mk('span', 'grow', 'KI-Hilfe eingeschaltet'), cb);
    const lim = C.mk('label', 'adm-callrow');
    const sel = C.mk('select'); sel.className = 'adm-kilimit'; sel.setAttribute('aria-label', 'Anfragen pro Person und Tag');
    const cur = d.limit == null ? -1 : d.limit;
    for (const n of [-1, 10, 20, 50, 100, 200, 500, 1000, 0]) {
      const o = C.mk('option', null, n === -1 ? 'ohne Limit (Standard)' : n === 0 ? '0 (niemand)' : String(n)); o.value = String(n); sel.append(o);
    }
    if (![...sel.options].some(o => +o.value === cur)) { const o = C.mk('option', null, String(cur)); o.value = String(cur); sel.append(o); }
    sel.value = String(cur);
    lim.append(C.mk('span', 'grow', 'Anfragen pro Person und Tag'), sel);
    const dl = C.mk('datalist'); dl.id = 'adm-kimodels'; KI_MODELS.forEach(m => { const o = C.mk('option'); o.value = m; dl.append(o); });
    const modelRow = (label, cls, value, key) => {
      const row = C.mk('label', 'adm-callrow');
      const inp = C.mk('input'); inp.className = cls; inp.value = value || ''; inp.setAttribute('list', 'adm-kimodels'); inp.autocapitalize = 'off'; inp.spellcheck = false;
      inp.setAttribute('aria-label', label);
      row.append(C.mk('span', 'grow', label), inp);
      inp.onchange = () => { const v = inp.value.trim().toLowerCase(); if (v && v !== value) save({ [key]: v }); else inp.value = value || ''; };
      return [row, inp];
    };
    const [mod, inp] = modelRow('Modell für getippte Aufgaben', 'adm-kimodel', d.model, 'p_model');
    const [pmod, pinp] = modelRow('Modell für Fotos', 'adm-kiphoto', d.photo_model, 'p_photo_model');
    const use = C.mk('p', 'adm-note', `Heute ${num(d.today)} Anfragen von ${num(d.people_today)} ${d.people_today === 1 ? 'Person' : 'Personen'} · ${num(d.week)} in 7 Tagen`
      + (d.top?.length ? ' · ' + d.top.map(t => `${t.username} ${t.n}`).join(', ') : ''));
    const hint = C.mk('p', 'adm-note', 'Kostenloser Gemini-Tarif: Google begrenzt die Anfragen pro Tag für das ganze Projekt. Gemma (getippte Aufgaben) hat etwa 14.400 pro Tag, Flash-Lite (Fotos) etwa 500, Flash nur etwa 20. Ist ein Modell aufgebraucht oder gibt es nicht mehr, nimmt die App automatisch das nächste. Sind alle aufgebraucht, sehen alle eine freundliche Meldung bis zum nächsten Morgen.');
    card.append(on, lim, mod, pmod, dl, use, hint);
    const save = async args => {
      cb.disabled = sel.disabled = inp.disabled = pinp.disabled = true;
      try {
        const r = await rpc('admin_ki_set', args);
        C.toast(r.enabled ? `KI an · ${r.limit == null ? 'ohne Limit' : r.limit + ' pro Tag'} · ${r.model}` : 'KI-Hilfe ausgeschaltet'); draw(r);
      } catch (e) { C.toast(errText(e)); draw(d); }
    };
    cb.onchange = () => save({ p_enabled: cb.checked });
    sel.onchange = () => save({ p_limit: Number(sel.value) });
  };
  rpc('admin_ki_get').then(draw, e => {
    note.classList.add('bad');
    note.textContent = /admin_ki_get|PGRST202|schema cache|Funktion fehlt/i.test(errText(e)) ? 'Noch nicht eingerichtet: migration-39.sql und migration-40.sql im SQL Editor ausführen.' : 'Konnte nicht geladen werden: ' + errText(e);
  });
  return card;
}
function chev() { const s = C.ico('chev'); s.classList.add('adm-chev'); return s; }

// Säulendiagramm als SVG (ohne Bibliothek). Tippen oder Zeigen auf einen Tag zeigt die Zahl.
function chartCard(title, daily, key, unit) {
  const card = C.mk('div', 'adm-card adm-chart');
  const total = daily.reduce((a, d) => a + Number(d[key] || 0), 0);
  const h = C.mk('div', 'adm-chead'); h.append(C.mk('h4', null, title), C.mk('span', 'adm-csum', `${num(total)} in 30 Tagen`));
  const box = C.mk('div', 'adm-cbox'), tip = C.mk('div', 'adm-tip hidden');
  box.append(tip); card.append(h, box);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const dayName = d => new Date(d + 'T12:00:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
  let sel = -1;
  const draw = () => {
    const W = Math.max(200, box.clientWidth || 300), H = 132, top = 18, bottom = 22, n = daily.length || 1;
    const max = Math.max(1, ...daily.map(d => Number(d[key] || 0)));
    const plotH = H - top - bottom, step = W / n, bw = Math.max(2, step - 2);
    box.querySelector('svg')?.remove();
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `${title}: ${num(total)} in 30 Tagen, höchstens ${num(max)} an einem Tag` });
    svg.append(el('line', { x1: 0, x2: W, y1: H - bottom + .5, y2: H - bottom + .5, class: 'adm-base' }));
    svg.append(Object.assign(el('text', { x: 0, y: 11, class: 'adm-ax' }), { textContent: 'max. ' + num(max) }));
    daily.forEach((d, i) => {
      const v = Number(d[key] || 0), bh = v ? Math.max(3, plotH * v / max) : 0, x = i * step + 1, yy = H - bottom - bh;
      if (bh) {
        const r = Math.min(3, bw / 2, bh);
        svg.append(el('path', { class: 'adm-col' + (i === sel ? ' on' : ''), d: `M${x},${H - bottom} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${H - bottom} Z` }));
      }
      const hit = el('rect', { x: i * step, y: 0, width: step, height: H, class: 'adm-hit' });
      hit.addEventListener('pointerenter', ev => { if (ev.pointerType === 'mouse') show(i); });
      hit.addEventListener('click', ev => { ev.stopPropagation(); show(i); });
      svg.append(hit);
    });
    if (daily.length) {
      svg.append(Object.assign(el('text', { x: 0, y: H - 6, class: 'adm-ax' }), { textContent: dayName(daily[0].day) }));
      svg.append(Object.assign(el('text', { x: W, y: H - 6, class: 'adm-ax', 'text-anchor': 'end' }), { textContent: 'heute' }));
    }
    svg.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') { sel = -1; tip.classList.add('hidden'); draw(); } });
    box.append(svg);
    if (sel >= 0) place(sel, step, W);
  };
  const place = (i, step, W) => {
    const d = daily[i]; tip.textContent = `${dayName(d.day)}: ${num(d[key])} ${unit}`; tip.classList.remove('hidden');
    const x = i * step + step / 2, w = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(W - w, x - w / 2)) + 'px';
  };
  const show = i => { sel = i; draw(); };
  new ResizeObserver(() => draw()).observe(box);
  requestAnimationFrame(draw);
  return card;
}

/* ---------- Listen (Gruppen, Privatchats, Nutzer, Protokoll) ---------- */
// Liste mit Suche und "Mehr laden". load(search, offset) → { items, total }
function listTab(wrap, { placeholder, extra, load, item, empty }) {
  const bar = C.mk('div', 'adm-bar');
  let q = null;
  if (placeholder) {
    q = C.mk('input', 'adm-search'); q.type = 'search'; q.placeholder = placeholder; q.autocomplete = 'off'; q.setAttribute('aria-label', placeholder);
    bar.append(q);
  }
  if (extra) bar.append(extra);
  const count = C.mk('div', 'adm-count'), list = C.mk('div', 'adm-list'), more = btn('ghost adm-more hidden', 'Mehr laden');
  wrap.append(bar, count, list, more);
  let items = [], seq = 0, t = 0;
  const run = async (append) => {
    const my = ++seq;
    if (!append) { items = []; list.replaceChildren(C.mk('p', 'adm-note', 'Lade…')); }
    more.disabled = true;
    try {
      const r = await load(q ? q.value.trim() : null, items.length);
      if (my !== seq || !wrap.isConnected) return;
      if (!append) list.replaceChildren();
      items = items.concat(r.items || []);
      (r.items || []).forEach(x => list.append(item(x)));
      if (!items.length) list.append(C.mk('p', 'adm-note', empty));
      count.textContent = r.total != null ? `${num(r.total)} ${r.total === 1 ? 'Eintrag' : 'Einträge'}` : '';
      more.classList.toggle('hidden', items.length >= (r.total || 0));
    } catch (e) { if (my === seq) list.replaceChildren(C.mk('p', 'adm-note bad', errText(e))); }
    more.disabled = false;
  };
  more.onclick = () => run(true);
  if (q) q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => run(false), 300); });
  run(false);
  return { reload: () => run(false) };
}

function tabGroups(wrap) {
  A.sub.textContent = 'Alle Gruppen, auch private';
  let sort = 'active';
  const seg = C.mk('div', 'tabs adm-seg'); seg.style.gridTemplateColumns = 'repeat(3,1fr)';
  const opts = [['active', 'Aktivste'], ['new', 'Neueste'], ['members', 'Mitglieder']];
  const bs = opts.map(([k, t]) => { const b = btn(k === sort ? 'on' : '', t, () => { sort = k; bs.forEach((x, i) => x.classList.toggle('on', opts[i][0] === k)); L.reload(); }); seg.append(b); return b; });
  const L = listTab(wrap, {
    placeholder: 'Gruppen suchen…', extra: seg, empty: 'Keine Gruppen gefunden.',
    load: (s, off) => rpc('admin_list_rooms', { p_kind: 'group', p_search: s || null, p_limit: PAGE, p_offset: off, p_sort: sort }),
    item: g => {
      const li = C.mk('div', 'li adm-li'); li.append(C.groupAvatar(g.name, '', g.avatar_path));
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, g.name || 'Gruppe');
      nm.append(C.mk('span', 'adm-pill', g.is_public ? 'öffentlich' : 'privat'));
      t.append(nm, C.mk('span', 'stat', `${num(g.member_count)} Mitglieder · ${num(g.message_count)} Nachrichten · aktiv ${fmtRel(g.last_activity)}`));
      t.append(C.mk('span', 'stat', `Erstellt ${fmtDate(g.created_at)}${g.created_by ? ' von ' + g.created_by.username : ''}`));
      li.append(t, chev()); li.onclick = () => openGroup(g.id); return li;
    },
  });
  A.lists.groups = L;
}

function pairAvatars(ps) {
  const w = C.mk('div', 'adm-pair');
  (ps || []).slice(0, 2).forEach(p => w.append(C.avatar(p, 'sm')));
  return w;
}
const pairName = ps => (ps || []).map(p => p.username).join(' & ') || 'Unbekannt';
function tabDms(wrap) {
  A.sub.textContent = 'Nur Metadaten, Inhalte sind nicht einsehbar';
  wrap.append(privacyNote());
  listTab(wrap, {
    placeholder: 'Nach Namen suchen…', empty: 'Keine Privatchats gefunden.',
    load: (s, off) => rpc('admin_list_rooms', { p_kind: 'dm', p_search: s || null, p_limit: PAGE, p_offset: off }),
    item: d => {
      const li = C.mk('div', 'li adm-li'); li.append(pairAvatars(d.participants));
      const t = C.mk('div', 'grow'); t.append(C.mk('b', null, pairName(d.participants)),
        C.mk('span', 'stat', `${num(d.message_count)} Nachrichten · ${num(d.media_count)} Medien · zuletzt ${fmtRel(d.last_activity)}`));
      li.append(t, chev()); li.onclick = () => openDmSheet(d); return li;
    },
  });
}
function privacyNote() {
  const n = C.mk('div', 'adm-privacy'); n.append(C.ico('lock'), C.mk('span', null, 'Inhalte von Privatchats sind nicht einsehbar'));
  return n;
}
function openDmSheet(d) {
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Privatchat'));
    box.append(privacyNote());
    (d.participants || []).forEach(p => {
      const li = C.mk('div', 'li'); li.append(C.avatar(p, 'sm'));
      const g = C.mk('div', 'grow'); g.append(C.mk('b', null, p.username)); li.append(g, chev());
      li.onclick = () => openUser(p.id); box.append(li);
    });
    const grp = C.mk('div', 'sgrp');
    [['Nachrichten', num(d.message_count)], ['Medien', num(d.media_count)], ['Erste Aktivität', fmtDateTime(d.first_activity)], ['Letzte Aktivität', fmtDateTime(d.last_activity)]]
      .forEach(([k, v]) => { const r = C.mk('div', 'srow'); r.append(C.mk('span', 'grow', k), C.mk('b', null, v)); grp.append(r); });
    box.append(C.mk('h4', null, 'Metadaten'), grp);
  });
}

function tabUsers(wrap) {
  A.sub.textContent = 'Keine E-Mail-Adressen, nur Profildaten';
  A.lists.users = listTab(wrap, {
    placeholder: 'Nutzer suchen…', empty: 'Niemand gefunden.',
    load: (s, off) => rpc('admin_list_users', { p_search: s || null, p_limit: PAGE, p_offset: off }),
    item: u => {
      const li = C.mk('div', 'li adm-li'); li.append(C.avatar(u, ''));
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, u.username);
      if (u.banned) nm.append(C.mk('span', 'adm-pill bad', 'gesperrt'));
      if (u.is_site_admin) nm.append(C.mk('span', 'badge-admin', 'Site-Admin'));
      t.append(nm);
      if (u.status) t.append(C.mk('span', 'stat', u.status));
      t.append(C.mk('span', 'stat', `${num(u.message_count)} Nachrichten · ${num(u.group_count)} Gruppen · aktiv ${fmtRel(u.last_active)}`));
      li.append(t, chev()); li.onclick = () => openUser(u.id); return li;
    },
  });
}

async function openUser(id) {
  let u;
  try { u = await rpc('admin_get_user', { p_user: id }); } catch (e) { return C.toast(errText(e)); }
  C.openModal(box => {
    const w = C.mk('div', 'pf'); box.append(w);
    w.append(C.avatar(u, 'xl'), C.mk('h3', 'pf-name', u.username));
    if (u.status) w.append(C.mk('p', 'pf-status', u.status));
    if (u.is_site_admin) w.append(C.mk('span', 'badge-admin', 'Site-Admin'));
    if (u.banned) w.append(C.mk('span', 'adm-pill bad big', 'Gesperrt seit ' + fmtDateTime(u.banned_at)));
    const grp = C.mk('div', 'sgrp');
    [['Registriert', fmtDate(u.created_at)], ['Zuletzt aktiv', u.last_active ? fmtDateTime(u.last_active) : 'nie'], ['Nachrichten', num(u.message_count)], ['Privatchats', num(u.dm_count)]]
      .forEach(([k, v]) => { const r = C.mk('div', 'srow'); r.append(C.mk('span', 'grow', k), C.mk('b', null, v)); grp.append(r); });
    if (u.banned && u.ban_reason) { const r = C.mk('div', 'srow'); r.append(C.mk('span', 'grow', 'Grund'), C.mk('b', 'adm-wrap-text', u.ban_reason)); grp.append(r); }
    box.append(grp);
    // Benutzername zum Anmelden (migration-36.sql); fehlt die Migration, bleibt die Zeile weg
    rpc('admin_login_name', { p_user: u.id }).then(ln => {
      if (!ln || !grp.isConnected) return;
      const r = C.mk('div', 'srow adm-login'); r.append(C.mk('span', 'grow', 'Benutzername (Anmelden)'), C.mk('b', null, ln)); grp.insertBefore(r, grp.firstChild);
    }).catch(() => {});
    box.append(C.mk('h4', null, `Gruppen (${u.groups.length})`));
    if (!u.groups.length) box.append(C.mk('p', null, 'In keiner Gruppe.'));
    u.groups.forEach(g => {
      const li = C.mk('div', 'li'); li.append(C.groupAvatar(g.name, 'sm', g.avatar_path));
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, g.name || 'Gruppe'); if (g.role === 'admin') nm.append(C.mk('span', 'badge-admin', 'Admin'));
      t.append(nm); li.append(t, chev()); li.onclick = () => { C.closeModal(); openGroup(g.id); }; box.append(li);
    });
    // Profil bearbeiten (migration-22.sql)
    box.append(C.mk('h4', null, 'Profil bearbeiten'));
    const pg = C.mk('div', 'sgrp'); box.append(pg);
    pg.append(actRow('edit', 'Name ändern', u.username, () => confirmSheet({
      title: 'Name ändern', danger: false, ok: 'Speichern',
      text: '2 bis 24 Zeichen, Emoji, Leerzeichen und Sonderzeichen erlaubt (kein @). Der neue Name ist sofort für alle sichtbar, der Benutzername zum Anmelden bleibt gleich. Die Person kann den Namen danach 24 Stunden lang nicht selbst ändern.',
      input: { value: u.username, label: 'Neuer Name', maxLength: 64, placeholder: 'Neuer Name' },
      onOk: async v => {
        if (v === u.username) return;
        const r = await mig22(() => rpc('admin_set_username', { p_user: u.id, p_name: v }));
        C.toast(`${u.username} heißt jetzt ${r.username}`); reopenUser(u.id);
      },
    })));
    pg.append(actRow('smile', u.status ? 'Status ändern' : 'Status setzen', u.status || 'Kein Status', () => confirmSheet({
      title: 'Status ändern', danger: false, ok: 'Speichern',
      text: 'Höchstens 60 Zeichen. Leer lassen, um den Status zu löschen.',
      input: { value: u.status || '', label: 'Status', maxLength: 60, placeholder: 'Kein Status' },
      onOk: async v => {
        await mig22(() => rpc('admin_set_status', { p_user: u.id, p_status: v || null }));
        C.toast(v ? 'Status geändert' : 'Status gelöscht'); reopenUser(u.id);
      },
    })));
    if (u.status) pg.append(actRow('close', 'Status löschen', `„${u.status}“`, () => confirmSheet({
      title: 'Status löschen?', ok: 'Löschen', text: `Der Status von ${u.username} wird entfernt.`,
      onOk: async () => { await mig22(() => rpc('admin_set_status', { p_user: u.id, p_status: null })); C.toast('Status gelöscht'); reopenUser(u.id); },
    }), true));
    if (u.avatar_path) pg.append(actRow('image', 'Profilbild löschen', 'Bild wird auch aus dem Speicher entfernt', () => confirmSheet({
      title: 'Profilbild löschen?', ok: 'Löschen',
      text: `Das Profilbild von ${u.username} wird für alle entfernt und aus dem Speicher gelöscht. Danach erscheinen wieder die Anfangsbuchstaben.`,
      onOk: async () => {
        const r = await mig22(() => rpc('admin_clear_avatar', { p_user: u.id }));
        const failed = await removeFiles('avatars', r?.paths);
        C.toast(failed ? 'Profilbild entfernt, die Datei konnte nicht gelöscht werden' : 'Profilbild gelöscht'); reopenUser(u.id);
      },
    }), true));
    pg.append(actRow('plus', 'Zu einer Gruppe hinzufügen', 'Person direkt in eine Gruppe aufnehmen', () => addToGroup(u)));
    // Wochensieger-Banner (migration-32.sql): nur wenn die Person eins hat
    C.sb.rpc('profile_awards', { p_user: u.id }).then(({ data }) => {
      if (!data?.banner || !pg.isConnected) return;
      pg.append(actRow('image', 'Profil-Banner löschen', data.banner.img ? 'Banner mit eigenem Bild, Datei wird entfernt' : 'Farben und Muster', () => confirmSheet({
        title: 'Profil-Banner löschen?', ok: 'Löschen',
        text: `Das Banner von ${u.username} wird für alle entfernt${data.banner.img ? ' und das Bild aus dem Speicher gelöscht' : ''}. Als Wochensieger kann die Person später ein neues gestalten.`,
        onOk: async () => {
          const old = await rpc('admin_clear_banner', { p_user: u.id });
          const failed = old ? await removeFiles('avatars', [old]) : false;
          C.toast(failed ? 'Banner entfernt, die Datei konnte nicht gelöscht werden' : 'Banner gelöscht'); reopenUser(u.id);
        },
      }), true));
    }, () => {});

    box.append(C.mk('h4', null, 'Moderation'));
    const mg = C.mk('div', 'sgrp'); box.append(mg);
    const self = u.id === C.me.id;
    if (!self) mg.append(actRow('lock', 'Auf allen Geräten abmelden',
      u.logout_at ? 'Zuletzt abgemeldet ' + fmtDateTime(u.logout_at) : 'Muss sich danach neu anmelden', () => confirmSheet({
        title: `${u.username} abmelden?`, ok: 'Abmelden',
        text: `${u.username} wird auf allen Geräten abgemeldet, Push-Benachrichtigungen werden ausgeschaltet und der Online-Status zurückgesetzt. Mit dem Passwort kann sich die Person sofort wieder anmelden (zum dauerhaften Aussperren: Sperren).`,
        onOk: async () => {
          const r = await mig22(() => rpc('admin_sign_out_user', { p_user: u.id }));
          C.toast(r?.sessions_deleted === false ? `${u.username} wird abgemeldet, sobald die App offen ist` : `${u.username} ist abgemeldet`); reopenUser(u.id);
        },
      }), true));
    if (!self) mg.append(actRow('key', 'Passwort zurücksetzen', 'Vorläufiges Passwort, wenn jemand seins vergessen hat', () => {
      let res = null;
      confirmSheet({
        title: `Passwort von ${u.username} zurücksetzen?`, ok: 'Zurücksetzen', danger: false,
        text: `${u.username} bekommt ein vorläufiges Passwort, das du gleich einmal angezeigt bekommst, und wird auf allen Geräten abgemeldet. Gib es der Person persönlich weiter, nicht in einem Gruppenchat.`,
        onOk: async () => {
          try { res = await rpc('admin_reset_password', { p_user: u.id, p_domain: LOGIN_DOMAIN }); }
          catch (e) { throw noFn(e) ? new Error('Dafür fehlt noch migration-23.sql in der Datenbank (Supabase → SQL Editor).') : e; }
          setTimeout(() => showTempPassword(res), 0);
        },
      });
    }));
    const gm = u.group_message_count ?? null;
    if (!self && (gm == null || gm > 0)) mg.append(actRow('trash', 'Alle Gruppennachrichten löschen',
      (gm == null ? '' : `${num(gm)} Nachrichten in Gruppen. `) + 'Privatchats bleiben unberührt', () => confirmSheet({
        title: 'Alle Gruppennachrichten löschen?', ok: 'Endgültig löschen', confirmText: u.username,
        text: `Alle Nachrichten, Bilder und Sprachnachrichten von ${u.username} in allen Gruppen werden gelöscht (z. B. bei Spam). Privatchats bleiben unberührt. Das kann nicht rückgängig gemacht werden. Tippe zur Bestätigung den Namen ein.`,
        onOk: async () => {
          const r = await mig22(() => rpc('admin_delete_user_messages', { p_user: u.id }));
          const failed = await removeFiles('chat-media', r?.media_paths);
          C.toast(`${num(r?.deleted)} Nachrichten gelöscht` + (failed ? ', einige Dateien konnten nicht entfernt werden' : '')); reopenUser(u.id);
        },
      }), true));
    if (!mg.children.length) mg.remove();
    if (u.is_site_admin || self) {
      box.append(C.mk('p', null, self ? 'Du kannst dich nicht selbst sperren.' : 'Site-Admins können nicht gesperrt werden.'));
    } else if (u.banned) {
      box.append(btn('gold', 'Entsperren', () => confirmSheet({
        title: `${u.username} entsperren?`, text: 'Die Person kann danach wieder schreiben, reagieren und sich anmelden.', ok: 'Entsperren', danger: false,
        onOk: async () => { await rpc('admin_set_banned', { p_user: u.id, p_banned: false, p_reason: null }); C.toast(`${u.username} ist entsperrt`); afterUserChange(); },
      })));
    } else {
      box.append(C.mk('p', null, 'Gesperrte Nutzer können weiter lesen, aber nichts mehr senden, reagieren, bearbeiten, Gruppen erstellen oder beitreten. Die Anmeldung wird ebenfalls gesperrt.'));
      box.append(btn('gold danger-fill', 'Sperren', () => confirmSheet({
        title: `${u.username} sperren?`, text: 'Grund (nur für Admins sichtbar, optional):', ok: 'Sperren',
        input: { placeholder: 'z. B. Spam, Beleidigungen', label: 'Grund', maxLength: 500 },
        onOk: async reason => { await rpc('admin_set_banned', { p_user: u.id, p_banned: true, p_reason: reason || null }); C.toast(`${u.username} ist gesperrt`); afterUserChange(); },
      })));
    }
  });
}
function afterUserChange() { if (A?.tab === 'users' && !A.group) A.lists.users?.reload(); }
function reopenUser(id) { afterUserChange(); setTimeout(() => { if (A) openUser(id); }, 0); }
// Eine Zeile in einer Aktionsliste (Sheet)
function actRow(icon, title, sub, fn, danger) {
  const r = C.mk('div', 'srow adm-entry adm-act' + (danger ? ' adm-act-danger' : ''));
  r.tabIndex = 0; r.setAttribute('role', 'button');
  const t = C.mk('div', 'grow'); t.append(C.mk('b', null, title)); if (sub) t.append(C.mk('small', null, sub));
  r.append(C.ico(icon), t);
  r.onclick = fn; r.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
  return r;
}
// Dateien über die Storage-API löschen (in Hunderter-Paketen). Rückgabe: Anzahl fehlgeschlagener Pakete
async function removeFiles(bucket, paths) {
  let failed = 0; paths = paths || [];
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await C.sb.storage.from(bucket).remove(paths.slice(i, i + 100)); if (error) failed++;
  }
  return failed;
}
// Vorläufiges Passwort einmal anzeigen (admin_reset_password, migration-23.sql)
function showTempPassword(r) {
  if (!r?.password) return;
  C.openModal(box => {
    box.classList.add('rc-box');
    box.append(C.mk('h3', null, 'Neues Passwort'));
    box.append(C.mk('p', null, `${r.username} meldet sich jetzt mit diesem Passwort an. Es wird nur jetzt angezeigt.`));
    const login = r.login || r.username;   // migration-36.sql: Benutzername zum Anmelden, getrennt vom Anzeigenamen
    const kv = C.mk('div', 'rc-kv');
    kv.append(C.mk('span', null, 'Benutzername'), C.mk('b', null, login), C.mk('span', null, 'Passwort'), C.mk('b', 'rc-pw', r.password));
    box.append(kv);
    const cp = btn('ghost', 'Kopieren', async () => { try { await navigator.clipboard.writeText(`Benutzername: ${login}\nPasswort: ${r.password}`); C.toast('Kopiert'); } catch { C.toast('Kopieren ging nicht'); } });
    box.append(cp);
    box.append(C.mk('p', 'hint', 'Tipp für die Person: danach unter Einstellungen → Konto ein eigenes Passwort setzen und einen Wiederherstellungscode erstellen.'));
    box.append(btn('gold', 'Fertig', C.closeModal));
  });
}
const MIG22 = 'Dafür fehlt noch migration-22.sql in der Datenbank (Supabase → SQL Editor).';
const noFn = e => /could not find the function|does not exist|schema cache/i.test(errText(e));
async function mig22(fn) { try { return await fn(); } catch (e) { throw noFn(e) ? new Error(MIG22) : e; } }
// Person in eine Gruppe aufnehmen: Liste aller Gruppen, in denen sie noch nicht ist
async function addToGroup(u) {
  let list;
  try { list = (await rpc('admin_list_rooms', { p_kind: 'group', p_search: null, p_limit: 200, p_offset: 0, p_sort: 'new' })).items || []; }
  catch (e) { return C.toast(errText(e)); }
  const mine = new Set(u.groups.map(g => g.id));
  const rest = list.filter(g => !mine.has(g.id)).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'de'));
  C.openModal(box => {
    box.append(C.mk('h3', null, `${u.username} hinzufügen zu …`));
    if (!rest.length) box.append(C.mk('p', null, `${u.username} ist schon in allen Gruppen.`));
    rest.forEach(g => {
      const li = C.mk('div', 'li clk'); li.append(C.groupAvatar(g.name, 'sm', g.avatar_path));
      const t = C.mk('div', 'grow'); t.append(C.mk('b', null, g.name || 'Gruppe'), C.mk('span', 'stat', `${num(g.member_count)} Mitglieder · ${g.is_public ? 'öffentlich' : 'privat'}`));
      li.append(t, C.ico('plus'));
      li.onclick = () => confirmSheet({
        title: `Zu „${g.name}“ hinzufügen?`, ok: 'Hinzufügen', danger: false,
        text: `${u.username} wird Mitglied von „${g.name}“ und sieht ab sofort die Nachrichten der Gruppe.`,
        onOk: async () => { await mig22(() => rpc('admin_add_member', { p_room: g.id, p_user: u.id })); C.toast(`${u.username} ist jetzt in „${g.name}“`); reopenUser(u.id); },
      });
      box.append(li);
    });
  });
}

/* ---------- Meldungen (Nachrichten, Sounds, Nutzer, Videos, Kommentare) ---------- */
const RKIND = { message: 'Nachricht', sound: 'Sound', user: 'Person', video: 'Video', comment: 'Video-Kommentar' };
function tabReports(wrap) {
  A.sub.textContent = 'Gemeldete Inhalte. Aus Privatchats nur die gemeldete Nachricht';
  let open = true;
  const seg = C.mk('div', 'tabs adm-seg');
  const opts = [[true, 'Offen'], [false, 'Erledigt']];
  const bs = opts.map(([k, t]) => { const b = btn(k === open ? 'on' : '', t, () => { open = k; bs.forEach((x, i) => x.classList.toggle('on', opts[i][0] === k)); A.lists.reports.reload(); }); seg.append(b); return b; });
  A.lists.reports = listTab(wrap, {
    extra: seg, empty: open ? 'Keine offenen Meldungen. 🎉' : 'Noch nichts erledigt.',
    load: async (_, off) => {
      try { return await rpc('admin_list_reports', { p_open: open, p_limit: PAGE, p_offset: off }); }
      catch (e) { if (/PGRST202|Funktion fehlt|could not find/i.test(e.message)) throw new Error('migration-18.sql fehlt noch (siehe README, Abschnitt „Rechtliches und Sicherheit“).'); throw e; }
    },
    item: r => {
      const li = C.mk('div', 'li adm-li adm-rep');
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, RKIND[r.kind] || r.kind);
      if (r.kind === 'message') nm.append(C.mk('span', 'adm-pill', r.room_kind === 'dm' ? 'Privatchat' : (r.room_name || 'Gruppe')));
      if (Number(r.open_same) > 1) nm.append(C.mk('span', 'adm-pill bad', `${num(r.open_same)}× gemeldet`));
      if (!r.still_there) nm.append(C.mk('span', 'adm-pill', 'schon gelöscht'));
      t.append(nm);
      if (r.snapshot) t.append(C.mk('span', 'stat adm-wrap-text adm-snap', r.kind === 'user' ? '@' + r.snapshot : r.snapshot));
      else if (r.media_type) t.append(C.mk('span', 'stat', { image: '📷 Foto', audio: '🎤 Sprachnachricht', sound: '🔊 Sound', video: '🎬 Video', file: '📎 Datei' }[r.media_type] || r.media_type));
      t.append(C.mk('span', 'stat', `${r.kind === 'user' ? 'Person' : 'Von'}: ${r.target_name || 'gelöschtes Konto'} · Grund: ${r.reason || '–'}`));
      t.append(C.mk('span', 'stat', `gemeldet von ${r.reporter || 'gelöschtem Konto'} · ${fmtRel(r.created_at)}${r.resolved_at ? ' · erledigt ' + fmtRel(r.resolved_at) + (r.action === 'delete' ? ' (gelöscht)' : '') : ''}`));
      li.append(t);
      if (!r.resolved_at) {
        const acts = C.mk('div', 'adm-ract');
        if (r.src === 'v') {
          acts.append(btn('ghost sm', 'Im Reiter Videos', () => selectTab('videos')));
        } else {
          if ((r.kind === 'message' || r.kind === 'sound') && r.still_there) acts.append(btn('ghost sm danger', 'Löschen', () => confirmSheet({
            title: r.kind === 'message' ? 'Gemeldete Nachricht löschen?' : 'Gemeldeten Sound löschen?',
            text: 'Wird für alle gelöscht und die Meldung als erledigt markiert. Steht im Protokoll.', ok: 'Löschen',
            onOk: async () => {
              const res = await rpc('admin_resolve_report', { p_id: r.id, p_delete: true });
              if (res?.path) C.sb.storage.from(r.kind === 'sound' ? 'sounds' : 'chat-media').remove([res.path]).catch(() => {});
              C.toast('Gelöscht'); A.lists.reports.reload();
            },
          })));
          if (r.target_user) acts.append(btn('ghost sm', 'Person', () => openUser(r.target_user)));
          acts.append(btn('ghost sm', 'Erledigt', async () => {
            try { await rpc('admin_resolve_report', { p_id: r.id, p_delete: false }); C.toast('Als erledigt markiert'); A.lists.reports.reload(); }
            catch (e) { C.toast(errText(e)); }
          }));
        }
        li.append(acts);
      }
      return li;
    },
  });
}

function tabLog(wrap) {
  A.sub.textContent = 'Alle Moderationsaktionen, neueste zuerst';
  listTab(wrap, {
    empty: 'Noch keine Aktionen.',
    load: (_, off) => rpc('admin_get_audit_log', { p_limit: PAGE, p_offset: off }),
    item: l => {
      const d = l.details || {};
      const li = C.mk('div', 'adm-log');
      const top = C.mk('div', 'adm-logtop'); top.append(C.mk('b', null, ACTIONS[l.action] || l.action), C.mk('span', 'stat', fmtDateTime(l.created_at)));
      li.append(top);
      let target = '';
      if (l.action === 'delete_message') target = `in „${d.room_name || '?'}“ von ${d.author || '?'}${d.media_type ? ' (' + ({ image: 'Bild', video: 'Video', file: 'Datei' }[d.media_type] || 'Audio') + ')' : ''}`;
      else if (l.action === 'remove_member') target = `${d.username || '?'} aus „${d.room_name || '?'}“`;
      else if (l.action === 'ban_user') target = `${d.username || '?'}${d.reason ? ' · Grund: ' + d.reason : ''}`;
      else if (l.action === 'unban_user') target = d.username || '?';
      else if (l.action === 'set_call_max') target = `von ${d.from ?? '?'} auf ${d.to ?? '?'} Personen`;
      else if (l.action === 'delete_sound') target = `„${d.name || '?'}“ von ${d.author || '?'}`;
      else if (l.action === 'delete_video') target = `von ${d.author || '?'}${d.description ? ': „' + d.description + '“' : ''}`;
      else if (l.action === 'delete_video_comment') target = `von ${d.author || '?'}: „${d.body || ''}“`;
      else if (l.action === 'resolve_video_reports') target = `${num(d.reports)} Meldung${Number(d.reports) === 1 ? '' : 'en'} zu einem Video`;
      else if (/_question$/.test(l.action)) target = `„${d.title || '?'}“${d.kind ? ' · ' + (QKINDS[d.kind] || d.kind) : ''}${l.action === 'create_question' ? ' · an ' + (d.audience ? num(d.audience) + ' Personen' : 'alle') : ''}`;
      else if (l.action === 'rename_group') target = `„${d.old_name || ''}“ → „${d.new_name || ''}“`;
      else if (l.action === 'rename_user') target = `„${d.old_name || ''}“ → „${d.new_name || ''}“`;
      else if (l.action === 'set_status') target = `${d.username || '?'}: „${d.new_status || ''}“${d.old_status ? ' (vorher „' + d.old_status + '“)' : ''}`;
      else if (l.action === 'clear_status') target = `${d.username || '?'}${d.old_status ? ': „' + d.old_status + '“' : ''}`;
      else if (l.action === 'clear_avatar' || l.action === 'sign_out_user') target = d.username || '?';
      else if (l.action === 'clear_group_avatar') target = `„${d.room_name || '?'}“`;
      else if (['add_member', 'make_group_admin', 'remove_group_admin'].includes(l.action)) target = `${d.username || '?'} in „${d.room_name || '?'}“`;
      else if (l.action === 'delete_user_messages') target = `von ${d.username || '?'} · ${num(d.messages)} Nachrichten · ${num(d.files)} Dateien`;
      else if (l.action === 'delete_group') target = `„${d.name || '?'}“ · ${num(d.messages)} Nachrichten · ${num(d.members)} Mitglieder · ${num(d.files)} Dateien`;
      li.append(C.mk('div', 'adm-logt', target), C.mk('span', 'stat', 'durch ' + (l.admin_name || 'gelöschtes Konto')));
      return li;
    },
  });
}

/* ---------- Fragen an alle (migration-21.sql) ---------- */
// Antworten liefert nur admin_question_results (prüft is_site_admin). Andere Nutzer sehen weder Ergebnisse noch fremde Antworten.
const QKINDS = { poll: 'Umfrage', yesno: 'Ja/Nein', text: 'Freitext', stars: 'Sterne', notice: 'Ankündigung' };
const QHELP = { poll: 'Antwortmöglichkeiten', yesno: 'Ja oder Nein', text: 'Eigene Antwort', stars: '1 bis 5 Sterne', notice: 'Mit „Verstanden“' };
const QSTATUS = { open: ['offen', 'ok'], closed: ['beendet', ''], ended: ['abgelaufen', ''] };
const noMig21 = e => /PGRST202|could not find|Funktion fehlt|admin_list_questions|admin_question_results|admin_create_question/i.test(errText(e));
const MIG21 = 'migration-21.sql fehlt noch (siehe README, Abschnitt „Fragen an alle“).';
function tabQuestions(wrap) {
  A.sub.textContent = 'Fragen als Vollbild an alle. Antworten siehst nur du';
  const nb = btn('gold adm-qnew', 'Neue Frage', () => openNewQuestion()); nb.prepend(C.ico('plus'));
  A.lists.questions = listTab(wrap, {
    extra: nb, empty: 'Noch keine Fragen gestellt.',
    load: async (_, off) => {
      try { return await rpc('admin_list_questions', { p_limit: PAGE, p_offset: off }); }
      catch (e) { if (noMig21(e)) throw new Error(MIG21); throw e; }
    },
    item: q => {
      const li = C.mk('div', 'li adm-li');
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, q.title);
      const [st, cls] = QSTATUS[q.status] || [q.status, ''];
      t.append(nm, C.mk('span', 'stat', `${QKINDS[q.kind] || q.kind} · an ${q.to_all ? 'alle' : num(q.target) + ' Personen'} · ${fmtRel(q.created_at)}`));
      const st2 = C.mk('span', 'stat');
      st2.append(C.mk('span', 'adm-pill ' + cls, st)); st2.firstChild.style.marginLeft = '0';
      st2.append(document.createTextNode(` ${num(q.answered)} von ${num(q.target)} ${q.kind === 'notice' ? 'bestätigt' : 'beantwortet'} (${pct(q.answered, q.target)} %)${q.seen ? ` · ${num(q.seen)} gesehen` : ''}`));
      t.append(st2);
      li.append(t, chev()); li.onclick = () => openResults(q.id); return li;
    },
  });
}

async function allPeople() {
  const { data, error } = await C.sb.from('profiles').select('id,username,avatar_path,color,banned_at').order('username');
  if (error) throw new Error(error.message);
  return (data || []).filter(u => u.id !== C.me.id && !u.banned_at).sort((a, b) => a.username.localeCompare(b.username, 'de'));
}

function openNewQuestion(prev) {
  const f = prev || { kind: 'poll', title: '', body: '', options: ['', ''], toAll: true, sel: new Set(), end: false, endAt: '' };
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Neue Frage an alle'));
    box.append(C.mk('p', 'adm-qhint', 'Erscheint sofort als Vollbild und lässt sich erst nach dem Antworten schließen. Antworten siehst nur du.'));
    box.append(C.mk('span', 'adm-qlbl', 'Art'));
    const kinds = C.mk('div', 'adm-qkinds');
    Object.keys(QKINDS).forEach(k => {
      const b = btn('adm-qkind' + (f.kind === k ? ' on' : ''), '', () => { f.kind = k; kinds.querySelectorAll('.adm-qkind').forEach(x => x.classList.toggle('on', x.dataset.k === k)); drawOpts(); check(); });
      b.dataset.k = k; b.append(C.mk('b', null, k === 'stars' ? 'Sterne-Bewertung' : QKINDS[k]), C.mk('span', null, QHELP[k])); kinds.append(b);
    });
    box.append(kinds);
    box.append(C.mk('span', 'adm-qlbl', 'Titel'));
    const title = C.mk('input'); title.type = 'text'; title.maxLength = 200; title.placeholder = 'z. B. Wohin geht der Klassenausflug?'; title.value = f.title; title.setAttribute('aria-label', 'Titel');
    title.addEventListener('input', () => { f.title = title.value; check(); });
    box.append(title);
    box.append(C.mk('span', 'adm-qlbl', 'Text (optional)'));
    const body = C.mk('textarea', 'adm-qbody'); body.maxLength = 2000; body.placeholder = 'Mehr Infos zur Frage…'; body.value = f.body; body.setAttribute('aria-label', 'Text');
    body.addEventListener('input', () => { f.body = body.value; });
    box.append(body);
    const optWrap = C.mk('div');
    box.append(optWrap);
    const drawOpts = () => {
      optWrap.replaceChildren();
      if (f.kind !== 'poll') return;
      optWrap.append(C.mk('span', 'adm-qlbl', 'Antwortmöglichkeiten'));
      f.options.forEach((o, i) => {
        const row = C.mk('div', 'adm-qopt'), inp = C.mk('input'); inp.type = 'text'; inp.maxLength = 200; inp.placeholder = `Antwort ${i + 1}`; inp.value = o; inp.setAttribute('aria-label', `Antwort ${i + 1}`);
        inp.addEventListener('input', () => { f.options[i] = inp.value; check(); });
        row.append(inp);
        if (f.options.length > 2) { const x = C.iconBtn('close', 'Antwort entfernen', () => { f.options.splice(i, 1); drawOpts(); check(); }); x.classList.add('icon'); row.append(x); }
        optWrap.append(row);
      });
      if (f.options.length < 10) optWrap.append(btn('ghost adm-wide', '+ Antwort hinzufügen', () => { f.options.push(''); drawOpts(); optWrap.querySelectorAll('input')[f.options.length - 1]?.focus(); }));
    };
    drawOpts();
    // Wer bekommt die Frage?
    box.append(C.mk('span', 'adm-qlbl', 'An wen'));
    const seg = C.mk('div', 'tabs'), who = C.mk('div');
    const segs = [[true, 'Alle'], [false, 'Ausgewählte']].map(([k, t]) => { const b = btn(f.toAll === k ? 'on' : '', t, () => { f.toAll = k; segs.forEach((x, i) => x.classList.toggle('on', i === (k ? 0 : 1))); drawWho(); check(); }); seg.append(b); return b; });
    box.append(seg, who);
    let people = null;
    const drawWho = async () => {
      who.replaceChildren();
      if (f.toAll) return;
      const q = C.mk('input'); q.type = 'search'; q.placeholder = 'Personen suchen…'; q.setAttribute('aria-label', 'Personen suchen'); q.autocomplete = 'off';
      const cnt = C.mk('p', 'adm-qhint'), list = C.mk('div', 'adm-qusers');
      who.append(q, list, cnt);
      list.append(C.mk('p', 'adm-note', 'Lade…'));
      try { people ||= await allPeople(); } catch (e) { list.replaceChildren(C.mk('p', 'adm-note bad', errText(e))); return; }
      const paint = () => {
        const s = q.value.trim().toLowerCase();
        list.replaceChildren();
        people.filter(u => !s || u.username.toLowerCase().includes(s)).forEach(u => {
          const r = btn('adm-quser' + (f.sel.has(u.id) ? ' on' : ''), '', () => { if (f.sel.has(u.id)) f.sel.delete(u.id); else f.sel.add(u.id); r.classList.toggle('on', f.sel.has(u.id)); r.setAttribute('aria-checked', String(f.sel.has(u.id))); count(); check(); });
          r.setAttribute('role', 'checkbox'); r.setAttribute('aria-checked', String(f.sel.has(u.id)));
          const c = C.mk('span', 'adm-qcheck'); c.append(C.ico('check'));
          r.append(c, C.avatar(u, 'sm'), C.mk('span', 'grow', u.username)); list.append(r);
        });
        if (!list.childElementCount) list.append(C.mk('p', 'adm-note', 'Niemand gefunden.'));
      };
      const count = () => { cnt.textContent = f.sel.size ? `${f.sel.size} ${f.sel.size === 1 ? 'Person' : 'Personen'} ausgewählt` : 'Noch niemand ausgewählt'; };
      q.addEventListener('input', paint); paint(); count();
    };
    drawWho();
    // Ende (optional)
    box.append(C.mk('span', 'adm-qlbl', 'Ende'));
    const eseg = C.mk('div', 'tabs'), ewrap = C.mk('div');
    const esegs = [[false, 'Kein Ende'], [true, 'Endet am']].map(([k, t]) => { const b = btn(f.end === k ? 'on' : '', t, () => { f.end = k; esegs.forEach((x, i) => x.classList.toggle('on', i === (k ? 1 : 0))); drawEnd(); check(); }); eseg.append(b); return b; });
    box.append(eseg, ewrap);
    const drawEnd = () => {
      ewrap.replaceChildren();
      if (!f.end) return;
      const d = C.mk('input'); d.type = 'datetime-local'; d.setAttribute('aria-label', 'Endet am');
      if (!f.endAt) { const t = new Date(Date.now() + 7 * 864e5); t.setMinutes(0, 0, 0); f.endAt = new Date(t - t.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }
      d.value = f.endAt; d.addEventListener('input', () => { f.endAt = d.value; check(); });
      ewrap.append(d, C.mk('p', 'adm-qhint', 'Danach erscheint die Frage nicht mehr. Wer bis dahin nicht geantwortet hat, wird nicht mehr gefragt.'));
    };
    drawEnd();
    const msg = C.mk('p', 'msg-line');
    const go = btn('gold', 'Senden'), pv = btn('ghost', 'Vorschau', () => C.previewQuestion?.(draft()));
    const row = C.mk('div', 'adm-btns'); row.append(go, pv); box.append(row, msg);
    const draft = () => ({ kind: f.kind, title: f.title.trim() || 'Titel', body: f.body.trim() || null, options: f.options.map(o => o.trim()).filter(Boolean), ends_at: f.end && f.endAt ? new Date(f.endAt).toISOString() : null });
    const problem = () => {
      if (!f.title.trim()) return 'Titel fehlt';
      if (f.kind === 'poll' && f.options.filter(o => o.trim()).length < 2) return 'Mindestens 2 Antworten';
      if (!f.toAll && !f.sel.size) return 'Bitte Personen auswählen';
      if (f.end && !(f.endAt && new Date(f.endAt) > new Date())) return 'Das Ende muss in der Zukunft liegen';
      return '';
    };
    const check = () => { const p = problem(); go.disabled = !!p; go.title = p; };
    check();
    go.onclick = () => {
      const p = problem(); if (p) { msg.textContent = p; return; }
      const n = f.toAll ? null : f.sel.size;
      confirmSheet({
        title: 'Frage jetzt senden?', danger: false, ok: 'Jetzt senden',
        text: `„${f.title.trim()}“ erscheint sofort als Vollbild bei ${n == null ? 'allen' : n === 1 ? '1 Person' : n + ' Personen'}, die online sind, und bei allen anderen beim nächsten Öffnen. Schließen geht erst nach dem Antworten.`,
        onOk: async () => {
          const d = draft();
          try {
            await rpc('admin_create_question', { p_kind: d.kind, p_title: f.title.trim(), p_body: d.body, p_options: d.kind === 'poll' ? d.options : null,
              p_audience: f.toAll ? null : [...f.sel], p_ends_at: d.ends_at });
          } catch (e) {
            if (noMig21(e)) throw new Error(MIG21);
            throw e;
          }
          C.toast('Frage gesendet'); A?.lists.questions?.reload();
        },
      });
      // Bei Abbrechen bleibt die Eingabe erhalten: das Formular kommt zurück
      const box2 = document.getElementById('box');
      box2?.querySelector('.adm-btns .ghost')?.addEventListener('click', () => setTimeout(() => openNewQuestion(f), 0), { once: true });
    };
    setTimeout(() => title.focus({ preventScroll: true }), 50);
  });
}

async function openResults(id) {
  let r;
  try { r = await rpc('admin_question_results', { p_id: id }); } catch (e) { return C.toast(noMig21(e) ? MIG21 : errText(e)); }
  C.openModal(box => {
    const [st, cls] = QSTATUS[r.status] || [r.status, ''];
    const h = C.mk('h3', null, r.title); box.append(h);
    const meta = C.mk('p', 'adm-qhint'); meta.append(C.mk('span', 'adm-pill ' + cls, st)); meta.firstChild.style.marginLeft = '0';
    meta.append(document.createTextNode(` ${QKINDS[r.kind]} · an ${r.to_all ? 'alle' : num(r.target) + ' Personen'} · ${fmtDateTime(r.created_at)}${r.ends_at ? ' · bis ' + fmtDateTime(r.ends_at) : ''}`));
    box.append(meta);
    if (r.body) { const p = C.mk('p', 'adm-wrap-text', r.body); p.style.textAlign = 'left'; p.style.whiteSpace = 'pre-wrap'; box.append(p); }
    // Fortschritt
    const done = Number(r.answered) || 0, tg = Number(r.target) || 0;
    const card = C.mk('div', 'adm-card');
    card.append(C.mk('h4', null, `${num(done)} von ${num(tg)} ${r.kind === 'notice' ? 'haben bestätigt' : 'haben geantwortet'} · ${pct(done, tg)} %`));
    const pr = C.mk('div', 'adm-qprog'), pi = C.mk('i'); pi.style.width = pct(done, tg) + '%'; pr.append(pi); card.append(pr);
    // Reichweite (migration-27.sql): gesehen, aber noch offen / noch gar nicht gesehen / Push
    if (r.seen != null) {
      const seen = Number(r.seen) || 0, unseen = Math.max(0, tg - done - seen);
      const reach = C.mk('div', 'adm-qreach');
      [[done, r.kind === 'notice' ? 'bestätigt' : 'beantwortet', 'a'], [seen, 'gesehen, noch offen', 's'], [unseen, 'noch nicht gesehen', 'u']]
        .forEach(([v, l, c]) => { const d = C.mk('div', 'adm-qreach-' + c); d.append(C.mk('b', null, num(v)), C.mk('span', null, l)); reach.append(d); });
      card.append(reach);
      if (r.with_push != null) card.append(C.mk('p', 'adm-qhint', `🔔 ${num(r.with_push)} von ${num(tg)} haben Push-Mitteilungen an und bekommen neue Fragen sofort aufs Handy. Die anderen sehen sie beim nächsten Öffnen der App.`));
      if (r.reminded_at) card.append(C.mk('p', 'adm-qhint', 'Zuletzt erinnert: ' + fmtRel(r.reminded_at)));
    }
    box.append(card);
    const people = new Map((r.answers || []).map(a => [a.user_id, a]));
    const answerText = a => r.kind === 'poll' ? (r.options || [])[a.choice] ?? '?' : r.kind === 'yesno' ? (a.choice === 0 ? 'Ja' : 'Nein') : r.kind === 'stars' ? '★'.repeat(a.stars || 0) : r.kind === 'notice' ? 'Verstanden' : a.text;
    // Ergebnis
    if (r.kind === 'poll' || r.kind === 'yesno' || r.kind === 'stars') {
      const labels = r.kind === 'poll' ? r.options : r.kind === 'yesno' ? ['Ja', 'Nein'] : ['1 ★', '2 ★', '3 ★', '4 ★', '5 ★'];
      const counts = r.counts || [], max = Math.max(0, ...counts);
      const res = C.mk('div', 'adm-card'); res.style.marginTop = '10px';
      res.append(C.mk('h4', null, 'Ergebnis'));
      if (r.kind === 'stars') { const avg = C.mk('div', 'adm-qavg', r.avg_stars != null ? String(r.avg_stars).replace('.', ',') : '–'); avg.append(C.mk('span', null, '★')); res.append(avg, C.mk('p', 'adm-qhint', 'Durchschnitt')); }
      const grid = C.mk('div', 'adm-qres');
      const order = r.kind === 'stars' ? [4, 3, 2, 1, 0] : labels.map((_, i) => i);
      order.forEach(i => {
        const c = Number(counts[i]) || 0, bar = C.mk('div', 'adm-mixbar' + (max && c === max ? ' lead' : '')), b = C.mk('i'); b.style.width = pct(c, done) + '%'; bar.append(b);
        const wrapBar = C.mk('div', max && c === max ? 'lead' : ''); wrapBar.append(bar);
        grid.append(C.mk('span', 'l', labels[i]), wrapBar, C.mk('span', 'v', `${num(c)} · ${pct(c, done)} %`));
      });
      res.append(grid); box.append(res);
    }
    if (r.kind === 'text') {
      box.append(C.mk('span', 'adm-qlbl', `Antworten (${num(done)})`));
      if (!done) box.append(C.mk('p', 'adm-qhint', 'Noch keine Antworten.'));
      (r.answers || []).forEach(a => {
        const el = C.mk('div', 'adm-qans'), who = C.mk('div', 'who');
        who.append(C.avatar(a, 'sm'), C.mk('span', null, a.username || 'gelöschtes Konto'), C.mk('span', 'stat', fmtRel(a.at)));
        el.append(who, C.mk('p', null, a.text || '')); box.append(el);
      });
    }
    // Wer hat was geantwortet (nur du siehst das)
    if (r.kind !== 'text' && done) {
      const det = C.mk('details', 'adm-qdet'); det.append(C.mk('summary', null, r.kind === 'notice' ? `Bestätigt (${num(done)})` : `Wer hat was geantwortet (${num(done)})`));
      (r.answers || []).forEach(a => { const row = C.mk('div', 'adm-qrow'); row.append(C.avatar(a, 'sm'), C.mk('span', 'grow', a.username || 'gelöschtes Konto'), C.mk('span', 'stat', answerText(a))); det.append(row); });
      box.append(det);
    }
    if ((r.pending || []).length) {
      const det = C.mk('details', 'adm-qdet'); det.append(C.mk('summary', null, `Noch nicht geantwortet (${num(r.pending.length)})`));
      r.pending.forEach(u => {
        const row = C.mk('div', 'adm-qrow'); row.append(C.avatar(u, 'sm'), C.mk('span', 'grow', u.username));
        if (r.seen != null) {
          const bits = [u.seen_at ? 'gesehen ' + fmtRel(u.seen_at) : 'nicht gesehen'];
          if (!u.seen_at && u.last_seen) bits.push('zuletzt online ' + fmtRel(u.last_seen));
          if (!u.push) bits.push('kein Push');
          row.append(C.mk('span', 'stat', bits.join(' · ')));
        }
        det.append(row);
      });
      box.append(det);
    }
    box.append(C.mk('p', 'adm-qhint', '🔒 Ergebnisse und Antworten siehst nur du. Die anderen sehen nur ihre eigene Frage.'));
    const row = C.mk('div', 'adm-btns');
    row.append(btn('ghost', 'Aktualisieren', () => openResults(r.id)));
    if (r.status === 'open' && r.seen != null && (r.pending || []).length) row.append(btn('ghost', 'Erinnern', () => confirmSheet({
      title: 'Erinnerung schicken?', text: `Alle ${num(r.pending.length)}, die noch nicht geantwortet haben, bekommen eine Push-Mitteilung (wer Push an hat).`, ok: 'Erinnern', danger: false,
      onOk: async () => { await rpc('admin_remind_question', { p_id: r.id }); C.toast('Erinnerung geschickt'); },
    })));
    if (r.status === 'open') row.append(btn('ghost', 'Frage beenden', () => confirmSheet({
      title: 'Frage beenden?', text: 'Sie erscheint danach bei niemandem mehr. Die Antworten bleiben erhalten.', ok: 'Beenden', danger: false,
      onOk: async () => { await rpc('admin_close_question', { p_id: r.id }); C.toast('Frage beendet'); A?.lists.questions?.reload(); },
    })));
    row.append(btn('ghost danger', 'Löschen', () => confirmSheet({
      title: 'Frage löschen?', text: 'Die Frage und alle Antworten werden endgültig gelöscht.', ok: 'Löschen',
      onOk: async () => { await rpc('admin_delete_question', { p_id: r.id }); C.toast('Frage gelöscht'); A?.lists.questions?.reload(); },
    })));
    box.append(row);
  });
}

/* ---------- Videos: Meldungen, Speicher, Löschen (migration-9.sql) ---------- */
const vurl = new Map();
async function videoSigned(path) {
  const c = vurl.get(path); if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await C.sb.storage.from('videos').createSignedUrl(path, 600);
  if (error || !data) return null;
  vurl.set(path, { url: data.signedUrl, exp: Date.now() + 540e3 });
  return data.signedUrl;
}
function tabVideos(wrap) {
  A.sub.textContent = 'Gemeldete Videos zuerst';
  const stats = C.mk('div', 'adm-tiles'); stats.append(C.mk('p', 'adm-note', 'Lade…'));
  wrap.append(stats);
  rpc('admin_video_stats').then(s => {
    const lim = s.limits || {}, max = Number(lim.max_total_bytes) || 500 * 1024 ** 2, used = Number(s.video_bytes) || 0;
    stats.replaceChildren(
      tile('Videos', num(s.videos), 'beliebig viele pro Person'),
      tile('Speicher Videos', bytes(used), `von ${bytes(max)} (${pct(used, max)} %)`, used >= max * 0.9 ? 'warn' : ''),
      tile('Offene Meldungen', num(s.open_reports), s.open_reports ? 'bitte ansehen' : 'keine', s.open_reports ? 'warn' : ''),
      tile('Likes · Kommentare', `${num(s.likes)} · ${num(s.comments)}`),
    );
  }).catch(e => { if (e.message?.includes('admin_video_stats') || /PGRST202|Funktion fehlt|could not find/i.test(e.message)) stats.replaceChildren(C.mk('p', 'adm-note bad', 'migration-9.sql fehlt noch (siehe README, Abschnitt Videos).')); else stats.replaceChildren(C.mk('p', 'adm-note bad', errText(e))); });
  let reported = true;
  const seg = C.mk('div', 'tabs adm-seg');
  const opts = [[true, 'Gemeldet'], [false, 'Alle']];
  const bs = opts.map(([k, t]) => { const b = btn(k === reported ? 'on' : '', t, () => { reported = k; bs.forEach((x, i) => x.classList.toggle('on', opts[i][0] === k)); A.lists.videos.reload(); }); seg.append(b); return b; });
  A.lists.videos = listTab(wrap, {
    extra: seg, empty: 'Keine Videos.',
    load: (_, off) => rpc('admin_list_videos', { p_reported: reported, p_limit: PAGE, p_offset: off }),
    item: v => {
      const li = C.mk('div', 'li adm-li'), th = C.mk('div', 'adm-vthumb');
      const isLink = v.kind === 'link', srcName = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', vimeo: 'Vimeo' }[v.source] || 'Link';
      if (isLink) { if (/^https:\/\//.test(v.ext_thumb || '')) th.style.backgroundImage = `url("${v.ext_thumb.replace(/"/g, '%22')}")`; }
      else if (v.poster_path) videoSigned(v.poster_path).then(u => { if (u) th.style.backgroundImage = `url("${u}")`; });
      li.append(th);
      const t = C.mk('div', 'grow'), nm = C.mk('b', null, v.username || 'gelöschtes Konto');
      if (Number(v.open_reports)) nm.append(C.mk('span', 'adm-pill bad', `${num(v.open_reports)} gemeldet`));
      t.append(nm);
      if (v.description || v.ext_title) t.append(C.mk('span', 'stat adm-wrap-text', v.description || v.ext_title));
      t.append(C.mk('span', 'stat', `${isLink ? 'Link · ' + srcName : `${Math.round(v.duration)} s · ${bytes(v.size_bytes)}`} · ${num(v.likes)} Likes · ${num(v.comments)} Kommentare · ${fmtRel(v.created_at)}`));
      li.append(t, chev()); li.onclick = () => openVideoAdmin(v); return li;
    },
  });
}
async function openVideoAdmin(v) {
  let reports = [], comments = [];
  try {
    [reports, comments] = await Promise.all([
      rpc('admin_get_video_reports', { p_video: v.id }),
      C.sb.from('video_comments').select('id,user_id,parent_id,body,created_at').eq('video_id', v.id).order('created_at', { ascending: true }).limit(500).then(r => { if (r.error) throw r.error; return r.data || []; }),
    ]);
  } catch (e) { return C.toast(errText(e)); }
  const names = new Map();
  await Promise.all([...new Set(comments.map(c => c.user_id))].map(async id => { const { data } = await C.sb.from('profiles').select('id,username').eq('id', id).maybeSingle(); if (data) names.set(id, data.username); }));
  C.openModal(box => {
    box.append(C.mk('h3', null, 'Video von ' + (v.username || 'gelöschtem Konto')));
    if (v.kind === 'link') {
      // Link-Video (migration-25.sql): nur Vorschaubild und Link zum Original, kein Player im Admin-Bereich
      const th = C.mk('div', 'adm-vthumb adm-vlink');
      if (/^https:\/\//.test(v.ext_thumb || '')) th.style.backgroundImage = `url("${v.ext_thumb.replace(/"/g, '%22')}")`;
      box.append(th);
      if (v.ext_title) box.append(C.mk('p', 'adm-wrap-text', v.ext_title));
      const a = C.mk('a', 'ghost adm-open', 'Original öffnen'); a.href = v.ext_url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; box.append(a);
    } else {
      const vid = document.createElement('video'); vid.className = 'adm-video'; vid.controls = true; vid.playsInline = true; vid.preload = 'metadata';
      videoSigned(v.path).then(u => { if (u) vid.src = u; });
      if (v.poster_path) videoSigned(v.poster_path).then(u => { if (u) vid.poster = u; });
      box.append(vid);
    }
    if (v.description) box.append(C.mk('p', 'adm-wrap-text', v.description));
    box.append(C.mk('h4', null, `Offene Meldungen (${reports.length})`));
    if (!reports.length) box.append(C.mk('p', null, 'Keine.'));
    reports.forEach(r => {
      const d = C.mk('div', 'adm-log'); const top = C.mk('div', 'adm-logtop');
      top.append(C.mk('b', null, r.reason || 'Ohne Grund'), C.mk('span', 'stat', fmtDateTime(r.created_at))); d.append(top);
      d.append(C.mk('div', 'adm-logt', r.comment_id ? `Kommentar von ${r.comment_author || '?'}: „${r.comment_body || 'gelöscht'}“` : 'Das Video selbst'));
      d.append(C.mk('span', 'stat', 'gemeldet von ' + (r.reporter || '?'))); box.append(d);
    });
    if (reports.length) box.append(btn('ghost adm-wide', 'Meldungen als erledigt markieren', () => confirmSheet({
      title: 'Meldungen erledigen?', text: 'Das Video bleibt online. Die Meldungen verschwinden aus der Liste.', ok: 'Erledigt', danger: false,
      onOk: async () => { await rpc('admin_resolve_video_reports', { p_video: v.id }); C.toast('Meldungen erledigt'); A.lists.videos?.reload(); },
    })));
    box.append(C.mk('h4', null, `Kommentare (${comments.length})`));
    if (!comments.length) box.append(C.mk('p', null, 'Keine.'));
    comments.forEach(c => {
      const r = C.mk('div', 'srow adm-vcom' + (c.parent_id ? ' reply' : '')), t = C.mk('div', 'grow');
      t.append(C.mk('b', null, names.get(c.user_id) || '?'), C.mk('span', 'stat adm-wrap-text', c.body));
      const del = btn('ghost sm danger', 'Löschen', () => confirmSheet({
        title: 'Kommentar löschen?', text: c.parent_id ? null : 'Antworten darauf werden mitgelöscht.', ok: 'Löschen',
        onOk: async () => { await rpc('admin_delete_video_comment', { p_comment: c.id }); C.toast('Kommentar gelöscht'); A.lists.videos?.reload(); },
      }));
      r.append(t, del); box.append(r);
    });
    box.append(C.mk('h4', null, 'Moderation'));
    box.append(C.mk('p', null, 'Um die Person zu sperren, öffne sie im Tab „Nutzer“.'));
    box.append(btn('gold danger-fill', 'Video löschen', () => confirmSheet({
      title: 'Video löschen?', text: 'Das Video wird mit allen Likes, Kommentaren und Meldungen gelöscht.', ok: 'Löschen',
      onOk: async () => {
        const r = await rpc('admin_delete_video', { p_video: v.id });
        if (r?.paths?.length) await C.sb.storage.from('videos').remove(r.paths);
        C.toast('Video gelöscht'); A.lists.videos?.reload();
      },
    })));
  });
}

/* ---------- Gruppe: schreibgeschützte Admin-Ansicht ---------- */
const urlCache = new Map();
async function mediaUrl(path) {
  const c = urlCache.get(path); if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await C.sb.storage.from('chat-media').createSignedUrl(path, 600);   // 10 Minuten
  if (error || !data) return null;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 540e3 });
  return data.signedUrl;
}

async function openGroup(id) {
  C.closeModal();
  stopTimers();
  const G = { id, msgs: [], users: {}, pins: [], room: null, hasMore: false, loading: false, sig: '' };
  A.group = G;
  if (C.mobileMq.matches) history.pushState({ admin: 'group' }, '');
  const v = A.view; v.replaceChildren(); v.classList.remove('hidden');
  const head = C.mk('header', 'adm-head');
  const back = C.iconBtn('back', 'Zurück zur Liste', () => goBack()); back.classList.add('icon', 'acc');
  G.av = C.mk('div', 'avatar'); G.title = C.mk('div', 'adm-title', 'Lade…'); G.sub = C.mk('div', 'adm-sub', '');
  const tt = C.mk('div', 'grow'); tt.append(G.title, G.sub);
  const mem = C.iconBtn('users', 'Mitglieder', () => openMembers()); mem.classList.add('icon');
  const ren = C.iconBtn('edit', 'Gruppe bearbeiten', () => renameGroup()); ren.classList.add('icon');
  const del = C.iconBtn('trash', 'Gruppe löschen', () => deleteGroup()); del.classList.add('icon', 'adm-danger');
  head.append(back, G.av, tt, mem, ren, del);
  const banner = C.mk('div', 'adm-ro'); banner.append(C.ico('eye'), C.mk('span', null, 'Admin-Ansicht, nur lesen. Mitglieder sehen davon nichts.'));
  G.pinbar = C.mk('div', 'pinbar hidden');
  G.box = C.mk('div', 'adm-msgs');
  G.box.addEventListener('scroll', () => { if (G.box.scrollTop < 80 && G.hasMore && !G.loading) loadOlder(); }, { passive: true });
  v.append(head, banner, G.pinbar, G.box);
  G.box.append(C.mk('div', 'day', 'Lade…'));
  try {
    const r = await rpc('admin_get_messages', { p_room: id, p_before: null, p_limit: PAGE });
    if (A?.group !== G) return;
    applyPage(G, r, 'replace');
    drawGroup(G, true);
  } catch (e) {
    if (A?.group !== G) return;
    G.box.replaceChildren(C.mk('div', 'day', errText(e)));
    G.title.textContent = 'Nicht verfügbar';
    return;
  }
  A.gtimer = setInterval(() => { if (!document.hidden && A?.group === G) pollGroup(); }, 10000);
}
function closeGroup() {
  if (!A?.group) return;
  clearInterval(A.gtimer); A.gtimer = 0;
  A.group = null; A.view.classList.add('hidden'); A.view.replaceChildren();
  selectTab(A.tab);   // Liste auffrischen (Namen, Zahlen)
}
function applyPage(G, r, mode) {
  Object.assign(G.users, r.users || {});
  if (r.room) G.room = r.room;
  G.pins = r.pins || [];
  const page = r.messages || [];
  if (mode === 'replace') { G.msgs = page; G.hasMore = !!r.has_more; }
  else if (mode === 'older') { G.msgs = page.concat(G.msgs.filter(m => !page.some(p => p.id === m.id))); G.hasMore = !!r.has_more; }
  else {   // neueste Seite: ältere Nachrichten behalten, das Fenster der neuesten ersetzen (erkennt neue, geänderte und gelöschte)
    if (!page.length) G.msgs = r.has_more ? G.msgs : [];
    else { const t0 = new Date(page[0].created_at).getTime(); G.msgs = G.msgs.filter(m => new Date(m.created_at).getTime() < t0 && !page.some(p => p.id === m.id)).concat(page); }
  }
}
async function pollGroup(manual) {
  const G = A?.group; if (!G || G.loading) return;
  try {
    const r = await rpc('admin_get_messages', { p_room: G.id, p_before: null, p_limit: PAGE });
    if (A?.group !== G) return;
    const before = G.sig;
    applyPage(G, r, 'newest');
    G.sig = sigOf(G);
    if (G.sig !== before) drawGroup(G, false);
    if (manual) C.toast('Aktualisiert');
  } catch (e) {
    if (A?.group !== G) return;
    if (/nicht gefunden/i.test(errText(e))) { C.toast('Diese Gruppe gibt es nicht mehr.'); closeGroup(); }
  }
}
async function loadOlder() {
  const G = A?.group; if (!G || !G.msgs.length) return;
  G.loading = true;
  try {
    const r = await rpc('admin_get_messages', { p_room: G.id, p_before: G.msgs[0].created_at, p_limit: PAGE });
    if (A?.group !== G) return;
    const h0 = G.box.scrollHeight, t0 = G.box.scrollTop;
    applyPage(G, r, 'older'); drawGroup(G, false, true);
    G.box.scrollTop = t0 + (G.box.scrollHeight - h0);
  } catch (e) { C.toast(errText(e)); }
  G.loading = false;
}
const sigOf = G => JSON.stringify([G.room?.name, G.room?.member_count, G.pins.map(p => p.id), G.msgs.map(m => [m.id, m.body, m.edited_at, m.reactions?.length])]);

function isFirst(m, prev) {
  return !prev || prev.user_id !== m.user_id || (new Date(m.created_at) - new Date(prev.created_at)) > 5 * 60000
    || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
}
function drawGroup(G, toBottom, keep) {
  const r = G.room || {};
  G.sig = sigOf(G);
  const av = C.groupAvatar(r.name, '', r.avatar_path); G.av.replaceWith(av); G.av = av;
  G.title.textContent = r.name || 'Gruppe';
  G.sub.textContent = `${num(r.member_count)} Mitglieder · ${r.is_public ? 'öffentlich' : 'privat'}`;
  // Pins
  if (G.pins.length) {
    G.pinbar.classList.remove('hidden');
    G.pinbar.replaceChildren(C.ico('pin'), C.mk('span', null, C.previewText(G.pins[0])));
    if (G.pins.length > 1) G.pinbar.append(C.mk('b', null, '+' + (G.pins.length - 1)));
    G.pinbar.onclick = () => jump(G, G.pins[0].id);
  } else G.pinbar.classList.add('hidden');
  const box = G.box, near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  box.replaceChildren();
  if (G.hasMore) box.append(btn('ghost adm-older', 'Ältere Nachrichten laden', () => loadOlder()));
  if (!G.msgs.length) box.append(C.mk('div', 'day', 'Noch keine Nachrichten.'));
  G.msgs.forEach((m, i) => {
    const prev = G.msgs[i - 1], next = G.msgs[i + 1];
    if (!prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()) box.append(C.mk('div', 'day', C.fmtDay(m.created_at)));
    box.append(msgEl(G, m, isFirst(m, prev), !next || isFirst(next, m)));
  });
  if (!keep && (toBottom || near)) {
    box.scrollTop = box.scrollHeight;
    if (toBottom) G.stick = Date.now() + 3000;
  }
}
function jump(G, id) {
  const el = G.box.querySelector(`.m[data-id="${id}"]`);
  if (!el) return C.toast('Diese Nachricht ist älter als die geladenen.');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}
function msgEl(G, m, first, last) {
  const u = G.users[m.user_id];
  const el = C.mk('div', 'm' + (first ? ' first' : '') + (last ? ' last' : '')); el.dataset.id = m.id;
  el.append(last ? C.avatar(u, 'sm') : C.mk('div', 'sp'));
  const col = C.mk('div', 'mcol'), b = C.mk('div', 'bub');
  if (first) b.append(C.mk('div', 'who', u?.username || '…'));
  if (m.reply_to) {
    const q = m.reply;
    b.append(C.mk('div', 'quote', q ? `${G.users[q.user_id]?.username || '…'}: ${C.previewText(q)}` : 'Nachricht nicht mehr vorhanden'));
  }
  if (m.media_type === 'image' && (m.media_path || m.media?.length)) {
    // mehrere Fotos (migration-12.sql): alle untereinander im Raster, sonst das eine Foto
    const paths = m.media?.length ? m.media.map(x => x.p) : [m.media_path];
    const box = paths.length > 1 ? C.mk('div', 'pics n' + Math.min(paths.length, 4) + ' all') : b;
    paths.forEach(p => {
      const img = C.mk('img', 'pic'); img.alt = 'Bild'; img.loading = 'lazy';
      mediaUrl(p).then(url => { if (url) img.src = url; });
      img.onload = () => { if (Date.now() < (G.stick || 0)) G.box.scrollTop = G.box.scrollHeight; };
      img.onclick = ev => { ev.stopPropagation(); C.lightbox(img.src); };
      if (box === b) b.append(img); else { const c = C.mk('div', 'pc'); c.append(img); box.append(c); }
    });
    if (box !== b) b.append(box);
  } else if (m.media_type === 'audio' && m.media_path) {
    const au = C.mk('audio'); au.controls = true; au.preload = 'none';
    mediaUrl(m.media_path).then(url => { if (url) au.src = url; });
    au.onclick = ev => ev.stopPropagation(); b.append(au);
  } else if (m.media_type === 'sound') b.append(C.mk('div', 'body', '🔊 ' + (m.body || 'Sound')));
  else if (m.media_type === 'video' && m.media?.length) {   // Video (migration-43.sql)
    const it = m.media.find(x => x?.k !== 'poster'), po = m.media.find(x => x?.k === 'poster');
    const v = C.mk('video', 'adm-vid'); v.controls = true; v.preload = 'none'; v.playsInline = true;
    if (it?.p) mediaUrl(it.p).then(url => { if (url) v.src = url; });
    if (po?.p) mediaUrl(po.p).then(url => { if (url) v.poster = url; });
    v.onclick = ev => ev.stopPropagation(); b.append(v);
  } else if (m.media_type === 'file' && m.media?.length) {   // Datei (migration-43.sql)
    const it = m.media[0], a = C.mk('a', 'ff'); a.target = '_blank'; a.rel = 'noopener'; a.href = '#';
    a.append(C.mk('span', 'ff-ic', '📎')); const meta = C.mk('span', 'ff-meta'); meta.append(C.mk('b', null, it.n || 'Datei'), C.mk('small', null, 'Öffnen')); a.append(meta);
    if (it.p) mediaUrl(it.p).then(url => { if (url) a.href = url; });
    a.onclick = ev => ev.stopPropagation(); b.append(a);
  }
  else if (m.media_type) b.append(C.mk('div', 'ph', m.media_type === 'image' ? '📷 Bild nicht verfügbar' : m.media_type === 'video' ? '🎬 Video nicht verfügbar' : m.media_type === 'file' ? '📎 Datei nicht verfügbar' : '🎤 Audio nicht verfügbar'));
  if (m.body && m.media_type !== 'sound') b.append(C.mk('div', 'body' + (C.isSysMsg(m.body) ? ' sys' : ''), m.body));
  const tm = C.mk('div', 'time');
  if (m.pinned) { const pm = C.mk('span', 'pinmark'); pm.append(C.ico('pin')); tm.append(pm); }
  if (m.edited_at) tm.append(C.mk('span', 'ed', 'bearbeitet'));
  tm.append(document.createTextNode(C.fmtTime(m.created_at)));
  b.append(tm);
  const acts = C.mk('div', 'acts');
  acts.append(C.iconBtn('trash', 'Nachricht löschen', ev => { ev.stopPropagation(); deleteMessage(G, m); }));
  col.append(acts, b);
  const rx = {}; (m.reactions || []).forEach(x => { (rx[x.emoji] ||= []).push(x.user_id); });
  if (Object.keys(rx).length) {
    const row = C.mk('div', 'rx ro');
    Object.entries(rx).forEach(([e, ids]) => {
      const s = C.mk('span', 'rxchip'); s.title = `${e} ${ids.map(id => G.users[id]?.username || '…').join(', ')}`;
      s.append(C.mk('span', 'rx-e', e), C.mk('span', 'rx-n', String(ids.length))); row.append(s);
    });
    col.append(row);
  }
  el.append(col);
  el.addEventListener('click', () => { G.box.querySelectorAll('.m.sel').forEach(x => x !== el && x.classList.remove('sel')); el.classList.toggle('sel'); });
  return el;
}

/* ---------- Moderation ---------- */
function deleteMessage(G, m) {
  const who = G.users[m.user_id]?.username || '…';
  confirmSheet({
    title: 'Nachricht löschen?', ok: 'Löschen',
    text: `Die Nachricht von ${who} (${C.fmtDay(m.created_at)}, ${C.fmtTime(m.created_at)}) wird für alle Mitglieder entfernt. Die Aktion landet im Protokoll.`,
    onOk: async () => {
      const r = await rpc('admin_delete_message', { p_message: m.id });
      const files = r?.media_paths?.length ? r.media_paths : r?.media_path ? [r.media_path] : [];
      if (files.length) await C.sb.storage.from('chat-media').remove(files).catch(() => {});
      G.msgs = G.msgs.filter(x => x.id !== m.id); G.pins = G.pins.filter(p => p.id !== m.id); drawGroup(G, false);
      C.toast('Nachricht gelöscht');
    },
  });
}
async function openMembers() {
  const G = A?.group; if (!G) return;
  let list;
  try { list = await rpc('admin_get_room_members', { p_room: G.id }); } catch (e) { return C.toast(errText(e)); }
  C.openModal(box => {
    box.append(C.mk('h3', null, `Mitglieder (${list.length})`));
    list.forEach(p => {
      const li = C.mk('div', 'li'); li.style.flexWrap = 'wrap'; li.append(C.avatar(p, 'sm'));
      const g = C.mk('div', 'grow'), nm = C.mk('b', null, p.username);
      if (p.role === 'admin') nm.append(C.mk('span', 'badge-admin', 'Admin'));
      if (p.banned) nm.append(C.mk('span', 'adm-pill bad', 'gesperrt'));
      g.append(nm, C.mk('span', 'stat', 'Dabei seit ' + fmtDate(p.joined_at)));
      g.classList.add('clk'); g.onclick = () => openUser(p.id);
      li.append(g);
      const admins = list.filter(x => x.role === 'admin').length;
      if (p.role === 'admin') {
        if (admins > 1) li.append(btn('ghost sm', 'Admin entziehen', () => confirmSheet({
          title: `${p.username} als Gruppen-Admin entfernen?`, ok: 'Entziehen', danger: false,
          text: `${p.username} bleibt Mitglied von „${G.room?.name || 'Gruppe'}“, kann die Gruppe aber nicht mehr verwalten.`,
          onOk: async () => { await mig22(() => rpc('admin_set_member_role', { p_room: G.id, p_user: p.id, p_role: 'member' })); C.toast(`${p.username} ist kein Gruppen-Admin mehr`); setTimeout(openMembers, 0); },
        })));
      } else li.append(btn('ghost sm', 'Zum Admin', () => confirmSheet({
        title: `${p.username} zum Gruppen-Admin machen?`, ok: 'Zum Admin machen', danger: false,
        text: `${p.username} kann danach „${G.room?.name || 'Gruppe'}“ umbenennen, das Bild ändern und Mitglieder verwalten.`,
        onOk: async () => { await mig22(() => rpc('admin_set_member_role', { p_room: G.id, p_user: p.id, p_role: 'admin' })); C.toast(`${p.username} ist jetzt Gruppen-Admin`); setTimeout(openMembers, 0); },
      })));
      li.append(btn('ghost sm danger', 'Entfernen', () => confirmSheet({
        title: `${p.username} entfernen?`, text: `${p.username} wird aus „${G.room?.name || 'Gruppe'}“ entfernt. Die Person kann über einen Einladungslink oder (bei öffentlichen Gruppen) selbst wieder beitreten.`, ok: 'Entfernen',
        onOk: async () => { await rpc('admin_remove_member', { p_room: G.id, p_user: p.id }); C.toast(`${p.username} entfernt`); pollGroup(); },
      })));
      box.append(li);
    });
  });
}
function renameGroup() {
  const G = A?.group; if (!G?.room) return;
  if (G.room.avatar_path) {   // mit Gruppenbild: erst wählen, was geändert werden soll
    return C.openModal(box => {
      box.append(C.mk('h3', null, 'Gruppe bearbeiten'));
      const g = C.mk('div', 'sgrp'); box.append(g);
      g.append(actRow('edit', 'Umbenennen', G.room.name || '', () => renameOnly(G)));
      g.append(actRow('image', 'Gruppenbild entfernen', 'Bild wird auch aus dem Speicher gelöscht', () => confirmSheet({
        title: 'Gruppenbild entfernen?', ok: 'Entfernen',
        text: `Das Bild von „${G.room.name || 'Gruppe'}“ wird für alle Mitglieder entfernt und aus dem Speicher gelöscht.`,
        onOk: async () => {
          const r = await mig22(() => rpc('admin_clear_group_avatar', { p_room: G.id }));
          const failed = await removeFiles('avatars', r?.paths);
          G.room.avatar_path = null; drawGroup(G, false);
          C.toast(failed ? 'Gruppenbild entfernt, die Datei konnte nicht gelöscht werden' : 'Gruppenbild entfernt');
        },
      }), true));
    });
  }
  renameOnly(G);
}
function renameOnly(G) {
  confirmSheet({
    title: 'Gruppe umbenennen', text: 'Der neue Name ist sofort für alle Mitglieder sichtbar.', ok: 'Speichern', danger: false,
    input: { value: G.room.name || '', label: 'Gruppenname', maxLength: 40, placeholder: 'Gruppenname' },
    onOk: async v => {
      if (!v) throw new Error('Der Gruppenname darf nicht leer sein.');
      const r = await rpc('admin_rename_group', { p_room: G.id, p_name: v });
      G.room.name = r.name; drawGroup(G, false); C.toast('Gruppe umbenannt');
    },
  });
}
function deleteGroup() {
  const G = A?.group; if (!G?.room) return;
  if (G.id === STD_ROOM) return C.toast('Die Standardgruppe „Allgemein“ kann nicht gelöscht werden.');
  const name = G.room.name || '';
  confirmSheet({
    title: 'Gruppe endgültig löschen?', ok: 'Endgültig löschen', confirmText: name,
    text: `Alle Nachrichten, Bilder, Sprachnachrichten, Reaktionen und Mitgliedschaften von „${name}“ werden gelöscht. Das kann nicht rückgängig gemacht werden. Tippe zur Bestätigung den Gruppennamen ein.`,
    onOk: async () => {
      const r = await rpc('admin_delete_group', { p_room: G.id });
      const media = r?.media_paths || [], avs = r?.avatar_paths || [];
      let failed = 0;
      for (let i = 0; i < media.length; i += 100) {
        const { error } = await C.sb.storage.from('chat-media').remove(media.slice(i, i + 100)); if (error) failed++;
      }
      if (avs.length) { const { error } = await C.sb.storage.from('avatars').remove(avs); if (error) failed++; }
      C.toast(failed ? 'Gruppe gelöscht, einige Dateien konnten nicht entfernt werden' : 'Gruppe gelöscht');
      if (C.mobileMq.matches && history.state?.admin === 'group') history.back(); else closeGroup();
    },
  });
}
