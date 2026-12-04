// Fragen vom Admin („Frage an alle“, migration-21.sql) als Pflicht-Popup im Vollbild.
// - Beim Start, beim Zurückkommen in die App (sichtbar, Fokus, pageshow), wenn das Netz zurück ist und alle 90 s,
//   solange die App sichtbar ist: offene Fragen holen (my_open_questions).
// - Push (migration-27.sql): Wer die App zu hat, bekommt „Neue Frage vom Admin“ aufs Handy; Tippen öffnet sie.
// - Live: neue Fragen kommen über den Realtime-Kanal „fragen“ sofort an. Die Datenbank schickt sie nur an die,
//   an die sie gerichtet sind (Policy auf site_questions). Schläft die Verbindung (Akku, app.js), holt check() sie beim Aufwachen.
// - Das Popup lässt sich erst schließen, wenn die Frage beantwortet ist. Antworten sieht nur der Admin.
// Fehlt migration-21.sql, passiert nichts.

let C = null;
const F = { ok: true, ch: null, queue: [], el: null, busy: false, last: 0, pend: false, shown: new Set(), seen: new Set(), seenOk: true, poll: null };
export const KINDS = { poll: 'Umfrage', yesno: 'Ja/Nein', text: 'Freitext', stars: 'Sterne-Bewertung', notice: 'Ankündigung' };

export function initFragen(ctx) { C = ctx; }
const mk = (...a) => C.mk(...a);
const missing = e => /PGRST202|my_open_questions|could not find|does not exist|42883/i.test((e?.code || '') + ' ' + (e?.message || ''));

// Offene Fragen holen. force: sofort (Live-Ereignis, Push), sonst höchstens alle 3 s (Zurückkommen, Fokus, Netz zurück)
export async function check(force) {
  if (!F.ok || !C.me()) return;
  startPoll();
  if (!force && Date.now() - F.last < 3000) return;
  if (F.busy) { F.pend = true; return; }
  F.busy = true; F.last = Date.now();
  try {
    const { data, error } = await C.sb.rpc('my_open_questions');
    if (error) { if (missing(error)) { F.ok = false; stopLive(); } return; }
    const list = Array.isArray(data) ? data : [];
    const ids = new Set(list.map(q => q.id));
    // Nicht mehr offene Fragen (beendet, gelöscht) verschwinden, neue kommen hinten dazu
    F.queue = F.queue.filter(q => ids.has(q.id));
    list.forEach(q => { if (!F.queue.some(x => x.id === q.id)) F.queue.push(q); });
    draw();
    if (!F.ch && !F.paused) subscribe();
  } catch {} finally {
    F.busy = false;
    if (F.pend) { F.pend = false; check(true); }
  }
}

/* Sicherheitsnetz, falls die Live-Verbindung still hängt (passiert auf Handys nach Funkloch oder Standby):
   Solange die App sichtbar ist, alle 90 s kurz nachsehen. Im Hintergrund nie (Akku); dort kommt der Push (migration-27.sql). */
const POLL_MS = window.__fragenPollMs || 90000;   // (Tests setzen eine kürzere Zeit)
function startPoll() {
  if (F.poll || !F.ok) return;
  F.poll = setInterval(() => { if (!document.hidden && F.ok && C.me()) check(true); }, POLL_MS);
}
// Zurückkommen in die App: iOS meldet je nach Lage nur eins davon (visibilitychange kommt aus app.js)
const resume = () => { if (!document.hidden) check(); };
addEventListener('focus', resume);
addEventListener('pageshow', resume);
addEventListener('online', () => check(true));

// „Gesehen“ an den Admin melden (Reichweite, migration-27.sql). Fehlt die Migration, passiert nichts.
function markSeen(id) {
  if (!F.seenOk || F.seen.has(id) || id === 'vorschau') return;
  F.seen.add(id);
  C.sb.rpc('question_seen', { p_ids: [id] }).then(({ error }) => {
    if (!error) return;
    if (/PGRST202|could not find|question_seen|42883/i.test((error.code || '') + ' ' + (error.message || ''))) F.seenOk = false;
    else F.seen.delete(id);   // z. B. kein Netz: beim nächsten Anzeigen nochmal
  }, () => F.seen.delete(id));
}

function subscribe() {
  if (!F.ok || F.ch) return;
  const ch = F.ch = C.sb.channel('fragen')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'site_questions' }, () => check(true))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'site_questions' }, p => {
      const id = p.old?.id; if (id && F.queue.some(q => q.id === id)) { F.queue = F.queue.filter(q => q.id !== id); draw(); }
    })
    .subscribe(st => {
      if (ch !== F.ch) return;
      // Nach (Wieder-)Verbinden einmal nachsehen: in der Lücke könnte eine Frage gekommen sein
      if (st === 'SUBSCRIBED') check(true);
      else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') {
        clearTimeout(F.retry);
        F.retry = setTimeout(() => { if (ch === F.ch && !F.paused) { stopLive(); subscribe(); } }, 15000);
      }
    });
}
function stopLive() { const ch = F.ch; F.ch = null; clearTimeout(F.retry); if (ch) try { C.sb.removeChannel(ch); } catch {} }
// Akku: app.js schließt alle Kanäle (removeAllChannels) und ruft danach resumeLive()
export function pauseLive() { F.paused = true; F.ch = null; clearTimeout(F.retry); }
export function resumeLive() { F.paused = false; if (!F.ok || !C.me()) return; subscribe(); check(true); }

/* ---------- Popup ---------- */
function blockKeys(e) { if (e.key === 'Escape' && F.el) { e.stopImmediatePropagation(); e.preventDefault(); } }
function draw() {
  const q = F.queue[0];
  if (!q) { close(); return; }
  if (!document.hidden) markSeen(q.id);
  if (F.el && F.el.dataset.id === q.id) { const n = F.el.querySelector('.ask-n'); if (n) n.textContent = counter(); return; }
  close();
  F.el = render(q, { onDone: () => { F.queue = F.queue.filter(x => x.id !== q.id); draw(); } });
  document.body.append(F.el);
  document.addEventListener('keydown', blockKeys, true);
  if (!F.shown.has(q.id)) { F.shown.add(q.id); try { navigator.vibrate?.(60); } catch {} }
}
function close() {
  if (!F.el) return;
  F.el.remove(); F.el = null;
  document.removeEventListener('keydown', blockKeys, true);
}
const counter = () => F.queue.length > 1 ? `1 von ${F.queue.length}` : '';

// Vorschau für den Admin (nichts wird gespeichert, lässt sich schließen)
export function preview(q) {
  const el = render({ id: 'vorschau', ...q }, { preview: true, onDone: () => el.remove() });
  document.body.append(el);
}

function render(q, { preview: pv, onDone }) {
  const root = mk('div', 'ask'); root.dataset.id = q.id;
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'ask-t-' + q.id);
  const card = mk('div', 'ask-card');
  const top = mk('div', 'ask-top');
  const tag = mk('span', 'ask-tag'); tag.append(C.ico(q.kind === 'notice' ? 'info' : 'poll'), document.createTextNode(q.kind === 'notice' ? 'Ankündigung' : 'Frage vom Admin'));
  top.append(tag, mk('span', 'ask-n', pv ? 'Vorschau' : counter()));
  const h = mk('h2', 'ask-title', q.title); h.id = 'ask-t-' + q.id;
  card.append(top, h);
  if (q.body) card.append(mk('p', 'ask-body', q.body));
  if (q.ends_at) card.append(mk('p', 'ask-end', 'Offen bis ' + new Date(q.ends_at).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' Uhr'));

  const area = mk('div', 'ask-area'), msg = mk('p', 'msg-line ask-msg');
  const go = mk('button', 'gold ask-go', q.kind === 'notice' ? 'Verstanden' : 'Antwort senden'); go.type = 'button';
  let val = { choice: null, text: null, stars: null };
  const ready = () => { go.disabled = q.kind === 'notice' ? false : q.kind === 'text' ? !(val.text || '').trim() : q.kind === 'stars' ? !val.stars : val.choice == null; };

  if (q.kind === 'poll' || q.kind === 'yesno') {
    const opts = q.kind === 'yesno' ? ['Ja', 'Nein'] : (q.options || []);
    const list = mk('div', q.kind === 'yesno' ? 'ask-yn' : 'ask-opts'); list.setAttribute('role', 'radiogroup'); list.setAttribute('aria-label', 'Antworten');
    const bs = opts.map((o, i) => {
      const b = mk('button', 'ask-opt'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', 'false');
      b.append(mk('span', 'ask-radio'), mk('span', 'grow', o));
      b.onclick = () => { val.choice = i; bs.forEach((x, j) => { x.classList.toggle('on', j === i); x.setAttribute('aria-checked', String(j === i)); }); ready(); };
      list.append(b); return b;
    });
    area.append(list);
  } else if (q.kind === 'stars') {
    const row = mk('div', 'ask-stars'); row.setAttribute('role', 'radiogroup'); row.setAttribute('aria-label', 'Sterne');
    const lbl = mk('div', 'ask-starlbl', 'Tippe auf die Sterne');
    const words = ['', 'Gar nicht gut', 'Nicht so gut', 'Okay', 'Gut', 'Super'];
    const bs = [1, 2, 3, 4, 5].map(n => {
      const b = mk('button', 'ask-star', '★'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', n + (n === 1 ? ' Stern' : ' Sterne')); b.setAttribute('aria-checked', 'false');
      b.onclick = () => { val.stars = n; bs.forEach((x, j) => { x.classList.toggle('on', j < n); x.setAttribute('aria-checked', String(j + 1 === n)); }); lbl.textContent = words[n]; ready(); };
      row.append(b); return b;
    });
    area.append(row, lbl);
  } else if (q.kind === 'text') {
    const ta = mk('textarea', 'ask-text'); ta.maxLength = 2000; ta.rows = 4; ta.placeholder = 'Deine Antwort…'; ta.setAttribute('aria-label', 'Deine Antwort');
    const cnt = mk('div', 'ask-cnt', '0 / 2000');
    ta.addEventListener('input', () => { val.text = ta.value; cnt.textContent = `${ta.value.length} / 2000`; ready(); });
    area.append(ta, cnt);
  }
  ready();
  go.onclick = async () => {
    msg.textContent = '';
    if (pv) { onDone(); return; }
    go.disabled = true;
    const { error } = await C.sb.rpc('answer_question', { p_id: q.id, p_choice: val.choice, p_text: val.text, p_stars: val.stars });
    if (!error || /schon beantwortet|nicht mehr offen/i.test(error.message || '')) {
      if (!error) C.toast(q.kind === 'notice' ? 'Danke!' : 'Danke für deine Antwort!');
      onDone(); return;
    }
    msg.textContent = /fetch|network|netz/i.test(error.message || '') ? 'Keine Verbindung. Bitte gleich nochmal versuchen.' : error.message;
    ready();
  };
  card.append(area, go, msg);
  card.append(mk('p', 'ask-note', pv ? 'Vorschau: So sehen es die anderen. Nichts wird gespeichert.'
    : q.kind === 'notice' ? 'Bitte bestätige kurz, dass du es gelesen hast.' : 'Deine Antwort sieht nur der Admin, sonst niemand.'));
  if (pv) { const x = mk('button', 'ghost ask-x', 'Vorschau schließen'); x.type = 'button'; x.onclick = onDone; card.append(x); }
  root.append(card);
  setTimeout(() => (area.querySelector('button, textarea') || go).focus({ preventScroll: true }), 50);
  return root;
}
