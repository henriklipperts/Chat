// KI-Hilfe im Tab „Schrift“: Aufgabe eintippen oder abfotografieren, Google Gemini schreibt eine Lösung,
// man bearbeitet sie und gibt sie dann in der eigenen Handschrift aus (weiter in hw.js: Vorschau, PDF, .goodnotes).
//   * Die App fragt nur die Edge Function „schrift-ki“ (supabase/functions/schrift-ki). Der Gemini-Schlüssel liegt dort.
//   * Ein/Aus und ein optionales Tageslimit pro Person stellt der Admin ein (migration-39.sql/-40.sql, Admin-Bereich → Übersicht).
//     limit = null heißt „ohne Limit“ (Standard seit migration-40).
//   * Ohne migration-39 oder wenn ausgeschaltet: Die Karte erscheint gar nicht.
// Fotos werden vor dem Senden verkleinert (längste Seite 1600 px, JPEG) und nirgends gespeichert.

export const KI_MODES = [
  ['aufsatz', 'Aufsatz / Erörterung', 'ruled'],
  ['mathe', 'Mathe mit Rechenweg', 'squared'],
  ['vokabeln', 'Vokabeln', 'ruled_margin'],
  ['zusammenfassung', 'Zusammenfassung', 'ruled'],
  ['protokoll', 'Protokoll', 'ruled_margin'],
  ['antwort', 'Fragen beantworten', 'ruled'],
];
const LENGTHS = [['kurz', 'Kurz'], ['mittel', 'Mittel'], ['lang', 'Lang']];
const TONES = [['schueler', 'Wie ein Schüler'], ['sachlich', 'Sachlich'], ['locker', 'Locker']];
const ACTIONS = [['kuerzer', 'Kürzer'], ['laenger', 'Länger'], ['anders', 'Anders formulieren'], ['einfacher', 'Einfacher']];
const PAPER_T = { ruled: 'Liniert', ruled_margin: 'Liniert mit Rand', squared: 'Kariert' };
export const paperFor = mode => (KI_MODES.find(m => m[0] === mode) || KI_MODES[5])[2];

const K = { status: null, checked: 0, image: null, busy: false, err: '' };
let C = null;

// Status holen (höchstens alle 60 s). null = Funktion fehlt (migration-39 nicht ausgeführt)
async function loadStatus(force) {
  if (!force && K.checked && Date.now() - K.checked < 60000) return K.status;
  try {
    const { data, error } = await C.sb.rpc('ki_status', {});
    K.status = error ? null : data; K.checked = Date.now();
  } catch { K.status = null; }
  return K.status;
}

/* Karte für die Ansicht „Schreiben“. onUse(text, paper) übernimmt den Text in die Handschrift. */
export function kiCard(ctx, { onUse, card, btn, select }) {
  C = ctx;
  const c = card(null, 'hw-ki hidden');
  const fill = () => {
    const st = K.status;
    if (!st || !st.enabled) { c.classList.add('hidden'); return; }
    c.classList.remove('hidden');
    build(c, { onUse, btn, select });
  };
  if (K.checked) fill();
  loadStatus().then(fill);
  return c;
}

const get = (k, d) => C.lsGet('hw-ki-' + k, d);
const set = (k, v) => C.lsSet('hw-ki-' + k, v);

function build(c, { onUse, btn, select }) {
  c.replaceChildren();
  const st = K.status, free = st.limit == null, left = free ? Infinity : Math.max(0, st.limit - st.used);
  const det = C.mk('details', 'hw-more hw-kidet');
  det.open = get('open', '1') === '1';
  det.ontoggle = () => set('open', det.open ? '1' : '0');
  const sum = C.mk('summary');
  sum.append(C.mk('span', 'hw-kit', 'KI-Hilfe: Aufgabe lösen lassen'), C.mk('span', 'hw-kileft', free ? '' : `heute noch ${left} von ${st.limit}`));
  det.append(sum);

  const body = C.mk('div', 'hw-kibody');
  const grid = C.mk('div', 'hw-grid');
  const mode = get('mode', 'aufsatz');
  grid.append(
    select('Art', mode, KI_MODES.map(m => [m[0], m[1]]), v => { set('mode', v); build(c, { onUse, btn, select }); }),
    select('Klasse', get('grade', '8'), Array.from({ length: 9 }, (_, i) => [String(i + 5), (i + 5) + '. Klasse']), v => set('grade', v)),
  );
  if (mode !== 'mathe' && mode !== 'vokabeln') grid.append(
    select('Länge', get('length', 'mittel'), LENGTHS, v => set('length', v)),
    select('Ton', get('tone', 'schueler'), TONES, v => set('tone', v)),
  );
  body.append(grid);

  const ta = C.mk('textarea', 'hw-text hw-kitask'); ta.rows = 4; ta.maxLength = 6000;
  ta.placeholder = mode === 'mathe' ? 'z. B. Löse die Gleichung 3x + 5 = 20 …' : mode === 'vokabeln' ? 'z. B. 15 Vokabeln Englisch zum Thema Wetter …'
    : 'Aufgabe eintippen, z. B. „Erörtere: Sollten Handys in der Schule erlaubt sein?“ … oder unten ein Foto der Aufgabe machen';
  ta.value = get('task', ''); ta.setAttribute('aria-label', 'Aufgabe');
  ta.oninput = () => set('task', ta.value);
  body.append(ta);

  // Foto
  const prow = C.mk('div', 'hw-kiphoto');
  const file = C.mk('input'); file.type = 'file'; file.accept = 'image/*'; file.className = 'hidden';
  file.onchange = async () => {
    const f = file.files?.[0]; file.value = '';
    if (!f) return;
    try { K.image = await shrink(f); build(c, { onUse, btn, select }); }
    catch { C.toast('Dieses Foto konnte nicht gelesen werden. Versuch ein anderes (JPG oder PNG).'); }
  };
  if (K.image) {
    const th = C.mk('div', 'hw-kithumb'); const im = C.mk('img'); im.src = K.image.url; im.alt = 'Foto der Aufgabe';
    const x = C.iconBtn('close', 'Foto entfernen', () => { K.image = null; build(c, { onUse, btn, select }); }); x.classList.add('icon');
    th.append(im, x); prow.append(th);
  }
  prow.append(btn('ghost sm hw-kicam', K.image ? 'Anderes Foto' : 'Foto der Aufgabe', () => file.click(), 'camera'), file);
  body.append(prow);

  const go = btn('gold hw-kigo', K.busy ? 'KI schreibt …' : left ? 'Lösen lassen' : 'Für heute aufgebraucht', () => ask(c, { onUse, btn, select }), 'star');
  go.disabled = K.busy || !left;
  body.append(go);
  if (K.err) body.append(C.mk('p', 'hw-kierr', K.err));

  // Ergebnis
  const res = get('result', '');
  if (res) {
    const rc = C.mk('div', 'hw-kires');
    rc.append(C.mk('h3', null, 'Vorschlag der KI'));
    const out = C.mk('textarea', 'hw-text hw-kiout'); out.rows = 10; out.maxLength = 20000; out.value = res;
    out.setAttribute('aria-label', 'Vorschlag der KI (bearbeitbar)');
    out.oninput = () => set('result', out.value);
    rc.append(out, C.mk('p', 'hw-hint', 'Lies den Text durch und ändere, was nicht passt. Die KI macht auch Fehler, gerade beim Rechnen.'));
    const acts = C.mk('div', 'hw-kiacts');
    for (const [k, t] of ACTIONS) { const b = btn('ghost sm', t, () => ask(c, { onUse, btn, select }, k)); b.disabled = K.busy || !left; b.dataset.act = k; acts.append(b); }
    rc.append(acts);
    const paper = paperFor(get('mode', 'aufsatz'));
    const lab = C.mk('label', 'hw-kipaper'); const cb = C.mk('input'); cb.type = 'checkbox'; cb.checked = get('paper', '1') === '1';
    cb.onchange = () => set('paper', cb.checked ? '1' : '0');
    lab.append(cb, C.mk('span', null, `Passende Vorlage nehmen (${PAPER_T[paper]})`));
    const use = btn('gold hw-kiuse', 'In Handschrift', () => {
      const t = out.value.trim(); if (!t) return C.toast('Der Text ist leer.');
      onUse(t, cb.checked ? paper : null);
    }, 'pen');
    rc.append(lab, use);
    body.append(rc);
  }
  body.append(C.mk('p', 'hw-hint', 'Die Aufgabe (und das Foto) gehen an Google Gemini. Schreib keine Namen oder anderen persönlichen Daten hinein. Google kann Eingaben im kostenlosen Tarif auswerten.'));
  det.append(body);
  c.append(det);
}

async function ask(c, h, action) {
  if (K.busy) return;
  const task = get('task', '').trim();
  const prev = get('result', '').trim();
  if (!action && !task && !K.image) { K.err = 'Tipp die Aufgabe ein oder mach ein Foto davon.'; build(c, h); return; }
  K.busy = true; K.err = ''; build(c, h);
  const body = { mode: get('mode', 'aufsatz'), grade: +get('grade', '8'), length: get('length', 'mittel'), tone: get('tone', 'schueler'), task };
  if (action) Object.assign(body, { action, prev });
  else if (K.image) body.image = { mime: 'image/jpeg', data: K.image.data };
  try {
    const { data, error } = await C.sb.functions.invoke('schrift-ki', { body });
    if (error) {
      const st = error.context?.status;
      K.err = st === 404 ? 'Die KI ist noch nicht eingerichtet (Edge Function „schrift-ki“ fehlt).'
        : st === 401 ? 'Bitte melde dich neu an.' : 'Keine Verbindung zur KI. Bist du online?';
    } else if (data?.error) {
      K.err = data.error;
      if (data.code === 'off') K.status = { ...K.status, enabled: false };
    } else if (data?.text) {
      set('result', data.text);
      if (!action) K.image = null;
    } else K.err = 'Die KI hat nichts geschickt. Versuch es noch einmal.';
    if (K.status && data && 'limit' in data) {
      if (data.limit == null) K.status = { ...K.status, limit: null };   // ohne Tageslimit
      else if (typeof data.left === 'number') K.status = { ...K.status, used: Math.max(0, data.limit - data.left), limit: data.limit };
    }
  } catch (e) { K.err = 'Keine Verbindung zur KI: ' + (e.message || e); }
  K.busy = false;
  if (!c.isConnected) c = document.querySelector('#hw .hw-ki') || c;   // Ansicht wurde inzwischen neu gezeichnet
  if (!K.status?.enabled) { c.classList.add('hidden'); C.toast(K.err || 'Die KI-Hilfe ist ausgeschaltet.'); return; }
  build(c, h);
  if (!K.err) c.querySelector('.hw-kires')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// Foto verkleinern: längste Seite höchstens 1600 px, JPEG. Gibt { data (Base64), url (Vorschau) } zurück.
async function shrink(f) {
  let src;
  try { src = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
  catch { src = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f); }); }
  const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
  if (!w0 || !h0) throw new Error('leer');
  const k = Math.min(1, 1600 / Math.max(w0, h0)), w = Math.round(w0 * k), h = Math.round(h0 * k);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h);
  const url = cv.toDataURL('image/jpeg', 0.85);
  return { url, data: url.slice(url.indexOf(',') + 1) };
}

export const _ki = () => K;
