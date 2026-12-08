// Imposter im stummen Modus (migration-28.sql): Wortspiel für Gruppen mit 3 bis 10 Leuten, alles wird getippt.
// Alle bekommen geheim ein Wort, der Imposter nur die Kategorie. Reihum tippt jede Person einen Hinweis, dann wird abgestimmt.
// Wird der Imposter erwischt, darf er das Wort raten. Die Datenbank prüft jeden Schritt und verrät das Wort nur der
// jeweiligen Person (imp_role). Geladen von games.js (Spiel-Karte im Chat, Spiele-Tab, Spiel-Knopf im Chat).
let C = null, H = null;              // Hilfen aus app.js (C) und games.js (H: btn, fail, redrawHome)
const IG = new Map();                // Spiel-id → Zeile aus imp_games
const ROLE = new Map();              // Spiel-id → eigene Rolle {player, imposter, word, category}
const SHOWN = new Set();             // Spiele, bei denen man das eigene Wort aufgedeckt hat
const MYVOTE = new Map();            // 'Spiel-id:Runde' → wen ich gewählt habe oder SKIP (die Datenbank zeigt es erst nach der Abstimmung)
const SKIP = 'skip';
const busy = new Set();
let skew = 0;                        // Server-Uhr minus eigene Uhr (ms)
let fetchQ = new Set(), fetchT = null, timer = null;
const LIVE = ['lobby', 'clues', 'vote', 'guess'];
const VOTE_SECS = 60, GUESS_SECS = 45, MAX_CLUE = 80;
const REASONS = ['Beleidigung oder Mobbing', 'Bedrohung oder Gewalt', 'Unangemessen oder nicht jugendfrei', 'Spam', 'Sonstiges'];
const CATS_FALLBACK = ['Berufe', 'Essen', 'Feste', 'Gaming', 'Orte', 'Schule', 'Sport', 'Tiere', 'Zuhause'];
const MAX_ROUNDS = 5;
const RT = { ch: null, retry: 0, t: null, off: false };

export function init(ctx, helpers) {
  C = ctx; H = helpers;
  subscribe();
  clearInterval(timer);
  timer = setInterval(tick, 1000);
}

/* ---------- Hilfen ---------- */
const mk = (...a) => C.mk(...a);
const btn = (...a) => H.btn(...a);
const me = () => C.me.id;
const name = id => !id ? '…' : id === me() ? 'Du' : (C.users.get(id)?.username || '…');
const nameAcc = id => !id ? '…' : id === me() ? 'dich' : name(id);
const isLive = g => LIVE.includes(g?.status);
const inGame = (g, id = me()) => !!g && Array.isArray(g.players) && g.players.includes(id);
const current = g => g.status === 'clues' && Array.isArray(g.players) ? g.players[g.turn] : null;
// Nach jeder Runde wird abgestimmt (migration-33.sql); vor der letzten Runde darf man überspringen
const canSkip = g => g.status === 'vote' && g.round < g.rounds;
const voteKey = g => g.id + ':' + g.round;
function uuids(v) {
  if (Array.isArray(v) || v == null) return v || [];
  if (typeof v === 'string') return v.replace(/[{}"]/g, '').split(',').filter(Boolean);
  return [];
}
function norm(row) {
  if (!row) return row;
  let clues = row.clues; if (typeof clues === 'string') try { clues = JSON.parse(clues); } catch { clues = []; }
  let votes = row.votes; if (typeof votes === 'string') try { votes = JSON.parse(votes); } catch { votes = null; }
  let polls = row.polls; if (typeof polls === 'string') try { polls = JSON.parse(polls); } catch { polls = []; }
  return { ...row, players: uuids(row.players), voted: uuids(row.voted), clues: Array.isArray(clues) ? clues : [], votes: votes || null, polls: Array.isArray(polls) ? polls : [] };
}
function ensureUsers(g, redraw) {
  const ids = [...(g.players || []), g.created_by, g.imposter].filter(id => id && !C.users.has(id));
  if (ids.length) Promise.all([...new Set(ids)].map(C.userOf)).then(redraw).catch(() => {});
}
const now = () => Date.now() + skew;
function noteSkew(serverIso) { const t = Date.parse(serverIso || ''); if (t) skew = t - Date.now(); }
// Ende des laufenden Abschnitts (ms, Server-Uhr) oder null
function deadline(g) {
  if (!g?.turn_started) return null;
  const s = Date.parse(g.turn_started);
  if (g.status === 'clues') return s + g.secs * 1000;
  if (g.status === 'vote') return s + VOTE_SECS * 1000;
  if (g.status === 'guess') return s + GUESS_SECS * 1000;
  return null;
}
const left = g => { const d = deadline(g); return d == null ? null : Math.max(0, Math.ceil((d - now()) / 1000)); };
const fmtSecs = s => s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`;
const missing = e => /imp_|schema cache|PGRST202|Could not find|Funktion fehlt|does not exist/i.test(e?.message || '');
function fail(e) {
  if (/imp_cats|imp_word|imp_cat_clear/i.test(e?.message || '') && missing(e)) return C.toast('Eigene Wörter sind noch nicht eingerichtet (migration-33.sql fehlt).');
  if (missing(e)) return C.toast('Imposter ist noch nicht eingerichtet (migration-28.sql fehlt).');
  H.fail(e);
}
async function rpc(fn, args) {
  const r = await C.sb.rpc(fn, args);
  if (!r.error && r.data && typeof r.data === 'object' && r.data.updated_at) noteSkew(r.data.updated_at);
  return r;
}

/* ---------- Laden und Echtzeit ---------- */
function queueFetch(id) {
  fetchQ.add(id); clearTimeout(fetchT);
  fetchT = setTimeout(async () => {
    const ids = [...fetchQ]; fetchQ = new Set();
    const { data, error } = await C.sb.from('imp_games').select('*').in('id', ids);
    if (error) { ids.forEach(id => document.querySelectorAll(`.im-card[data-imp="${id}"]`).forEach(s => s.replaceChildren(mk('div', 'gm-load', missing(error) ? 'Imposter ist noch nicht eingerichtet.' : 'Spiel konnte nicht geladen werden.')))); return; }
    (data || []).forEach(r => put(r));
    ids.forEach(redraw);
  }, 30);
}
// Neue Zeile übernehmen, wenn sie nicht älter ist als die bekannte. Gibt die vorherige Zeile zurück (oder undefined)
function put(row) {
  row = norm(row); if (!row?.id) return null;
  const cur = IG.get(row.id);
  if (cur && cur.updated_at && row.updated_at && new Date(row.updated_at) < new Date(cur.updated_at)) return null;
  IG.set(row.id, row);
  return { prev: cur, row };
}
function subscribe() {
  if (RT.ch || RT.off || !C.sb.channel) return;
  const ch = C.sb.channel('imposter')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'imp_games' }, p => { if (p.new?.id) onChange(p.new); });
  RT.ch = ch;
  ch.subscribe(st => {
    if (ch !== RT.ch) return;
    if (st === 'SUBSCRIBED') { if (RT.retry) refresh(); RT.retry = 0; }
    else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') {
      // Tabelle fehlt (migration-28.sql) oder Netz weg: ein paar Mal neu versuchen, dann aufgeben
      if (RT.retry >= 4) { RT.off = true; return; }
      clearTimeout(RT.t);
      RT.t = setTimeout(() => { if (ch === RT.ch) { try { C.sb.removeChannel(ch); } catch {} RT.ch = null; subscribe(); } }, Math.min(30000, 2000 * 2 ** RT.retry++));
    }
  });
}
// Akku (app.js sleepLive/resumeLive): eigenen Kanal schließen und wieder öffnen
export function pauseLive() { clearTimeout(RT.t); const ch = RT.ch; RT.ch = null; if (ch) try { C.sb.removeChannel(ch); } catch {} }
export function resumeLive() { RT.off = false; RT.retry = 0; subscribe(); refresh(); }
export function refresh() {
  const ids = new Set([...IG.values()].filter(isLive).map(g => g.id));
  document.querySelectorAll('.im-card[data-imp]').forEach(s => { const g = IG.get(s.dataset.imp); if (!g || isLive(g)) ids.add(s.dataset.imp); });
  ids.forEach(queueFetch);
}
function onChange(row) {
  const r = put(row); if (!r) return;
  const g = r.row, prev = r.prev;
  noteSkew(g.updated_at);
  if (g.status !== 'lobby' && inGame(g) && !ROLE.has(g.id)) loadRole(g.id);
  redraw(g.id);
  const away = C.activeRoom() !== g.room_id || document.body.dataset.tab !== 'chats';
  if (prev && away && inGame(g)) {
    if (current(g) === me() && current(prev) !== me()) C.toast('Imposter: Du bist dran mit deinem Hinweis');
    else if (g.status === 'vote' && prev.status !== 'vote') C.toast(canSkip(g) ? 'Imposter: Abstimmen oder überspringen?' : 'Imposter: Jetzt wird abgestimmt');
    else if (g.status === 'clues' && prev.status === 'vote') C.toast(`Imposter: Niemand fliegt raus, weiter mit Runde ${g.round}`);
    else if (g.status === 'clues' && prev.status === 'lobby') C.toast('Imposter geht los! Schau dir dein Wort an');
  }
}
async function loadRole(id) {
  ROLE.set(id, null);   // lädt
  const { data, error } = await C.sb.rpc('imp_role', { p_game: id });
  if (error) { ROLE.delete(id); return; }
  if (data?.now) noteSkew(data.now);
  ROLE.set(id, data || { player: false });
  redraw(id);
}

/* ---------- Karte im Chat ---------- */
export function fillCard(slot, m) {
  slot.classList.add('gm-card', 'im-card'); slot.dataset.imp = m.imp_id;
  const g = IG.get(m.imp_id);
  if (g) paint(slot, g);
  else { slot.replaceChildren(mk('div', 'gm-load', m.body || 'Imposter wird geladen…')); queueFetch(m.imp_id); }
  slot.addEventListener('click', ev => ev.stopPropagation());
}
function paint(slot, g) {
  // eigenes Eingabefeld beim Neuzeichnen behalten (Text, Fokus, Cursor)
  const inp = slot.querySelector('.im-in input'), keep = inp && { v: inp.value, f: document.activeElement === inp, a: inp.selectionStart, b: inp.selectionEnd, k: inp.dataset.k };
  const draw = () => drawCard(slot, g);
  if (C.keepView && slot.closest('#msgs') && document.body.dataset.tab === 'chats') C.keepView(draw); else draw();
  const n = slot.querySelector('.im-in input');
  if (keep && n && n.dataset.k === keep.k) {
    n.value = keep.v; n.dispatchEvent(new Event('input'));
    if (keep.f) { n.focus({ preventScroll: true }); try { n.setSelectionRange(keep.a, keep.b); } catch {} }
  }
}
function redraw(id) {
  const g = IG.get(id); if (!g) return;
  document.querySelectorAll(`.im-card[data-imp="${id}"]`).forEach(s => paint(s, g));
  H.redrawHome?.();
}
function statusLine(g) {
  const cur = current(g);
  switch (g.status) {
    case 'lobby': return g.created_by === me() ? 'Warte auf Mitspieler…' : `${name(g.created_by)} sucht Mitspieler`;
    case 'clues': return cur === me() ? 'Du bist dran!' : `${name(cur)} ist dran`;
    case 'vote': return canSkip(g) ? 'Abstimmen oder überspringen?' : 'Wer ist der Imposter?';
    case 'guess': return g.imposter === me() ? 'Erwischt! Rate das Wort' : `${name(g.imposter)} war der Imposter!`;
    case 'cancelled': return 'Beendet';
    case 'done': {
      const imp = g.imposter === me(), won = inGame(g) && ((g.winner === 'imposter') === imp);
      if (!inGame(g)) return g.winner === 'imposter' ? 'Der Imposter gewinnt' : 'Die Gruppe gewinnt';
      return won ? 'Du hast gewonnen! 🎉' : g.winner === 'imposter' ? 'Der Imposter gewinnt' : 'Die Gruppe gewinnt';
    }
  }
  return '';
}
function drawCard(slot, g) {
  ensureUsers(g, () => paint(slot, IG.get(g.id) || g));
  const big = slot.classList.contains('big');
  if (g.status !== 'lobby' && inGame(g) && !ROLE.has(g.id) && isLive(g)) loadRole(g.id);
  const head = mk('div', 'gm-head');
  const myTurn = current(g) === me();
  head.append(mk('span', 'gm-t', '🕵️ Imposter'),
    mk('span', 'gm-st' + (myTurn || (g.status === 'guess' && g.imposter === me()) ? ' turn' : g.status === 'done' && statusLine(g).startsWith('Du hast') ? ' good' : ''), statusLine(g)));
  const parts = [head];
  if (g.status === 'lobby') parts.push(...lobby(g));
  else if (g.status === 'cancelled') parts.push(mk('div', 'im-info', `${g.players.length} Leute · ${g.category ? 'Kategorie ' + g.category : 'nicht gestartet'}`));
  else if (g.status === 'done') parts.push(...result(g, big));
  else parts.push(...running(g));
  // Vollbild-Knopf in die letzte Knopfzeile (oder eine eigene)
  if (!big && g.status !== 'cancelled') {
    let acts = parts.at(-1);
    if (!acts?.classList?.contains('gm-acts')) { acts = mk('div', 'gm-acts'); parts.push(acts); }
    acts.append(H.fullBtn(() => openBig(g.id)));
  }
  if (big) head.querySelector('.gm-st').setAttribute('aria-live', 'polite');
  slot.replaceChildren(...parts);
}
// Vollbild: zweite Karte im Fenster, redraw() aktualisiert sie mit
function openBig(id) {
  H.openFull(box => {
    const slot = mk('div', 'gm-card im-card big'); slot.dataset.imp = id;
    slot.addEventListener('click', ev => ev.stopPropagation());
    box.append(slot);
    redraw(id);
  }, 'im-modal');
}
const settingsText = g => `${g.cat_pick || 'Zufällige Kategorie'} · ${g.rounds === 1 ? '1 Runde' : `bis zu ${g.rounds} Runden`} · ${g.secs} s pro Hinweis`;
function chips(g, opts = {}) {
  const box = mk('div', 'im-pls');
  g.players.forEach((id, i) => {
    const u = C.users.get(id);
    const c = mk('span', 'im-pl' + (opts.cur === id ? ' on' : '') + (opts.done && opts.done.has(id) ? ' ok' : '') + (opts.imp === id ? ' imp' : ''));
    if (u) c.append(C.avatar(u, 'sm')); else c.append(mk('span', 'avatar sm gm-q', '?'));
    c.append(mk('span', 'gm-pn', (opts.num ? (i + 1) + '. ' : '') + name(id)));
    if (opts.done && opts.done.has(id)) c.append(mk('span', 'im-chk', '✓'));
    box.append(c);
  });
  return box;
}
function lobby(g) {
  const mine = inGame(g), host = g.created_by === me(), n = g.players.length;
  const out = [mk('div', 'im-info', settingsText(g)), chips(g)];
  out.push(mk('div', 'im-hint', n < 3 ? `Noch ${3 - n} ${3 - n === 1 ? 'Person' : 'Leute'}, dann kann es losgehen (höchstens 10).` : `${n} von höchstens 10 dabei.`));
  const acts = mk('div', 'gm-acts');
  if (!C.isBanned()) {
    if (!mine && n < 10) acts.append(btn('gold sm', 'Mitmachen', () => act(g.id, 'imp_join')));
    if (mine && !host) acts.append(btn('ghost', 'Doch nicht', () => act(g.id, 'imp_leave')));
    if (host) {
      const go = btn('gold sm', n >= 3 ? `Los geht's (${n})` : 'Los geht\'s', () => act(g.id, 'imp_start'));
      go.disabled = n < 3 || busy.has(g.id);
      acts.append(go, sure(btn('ghost', 'Abbrechen'), 'Wirklich abbrechen?', () => act(g.id, 'imp_leave')));
    }
  }
  if (acts.childNodes.length) out.push(acts);
  return out;
}
// Knopf, der beim ersten Tippen nachfragt
function sure(b, ask, fn) {
  const label = b.textContent;
  b.onclick = ev => {
    ev.stopPropagation();
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = ask; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = label; } }, 3500); return; }
    fn();
  };
  return b;
}
// Eigenes Wort (verdeckt, bis man tippt: Nachbarn sollen es nicht sehen)
function secret(g) {
  const r = ROLE.get(g.id);
  if (!inGame(g)) return mk('div', 'im-secret watch', 'Du schaust zu. Wörter sehen nur die Mitspieler.');
  if (!r) return mk('div', 'im-secret', 'Dein Wort wird geladen…');
  const open = SHOWN.has(g.id);
  const b = btn('im-secret tap' + (r.imposter ? ' imp' : '') + (open ? ' open' : ''), null, () => { open ? SHOWN.delete(g.id) : SHOWN.add(g.id); redraw(g.id); });
  b.setAttribute('aria-expanded', String(open));
  if (!open) { b.append(mk('b', null, '👀 Dein Wort anzeigen'), mk('small', null, 'Tippen. Achte darauf, dass niemand mitliest.')); return b; }
  if (r.imposter) b.append(mk('b', null, '🕵️ Du bist der Imposter!'), mk('small', null, `Kategorie: ${r.category}. Finde das Wort heraus und fall nicht auf. Tippen zum Verdecken.`));
  else b.append(mk('small', null, `Kategorie: ${r.category}`), mk('b', 'im-word', r.word), mk('small', null, 'Beschreibe es, ohne es zu verraten. Tippen zum Verdecken.'));
  return b;
}
function timerEl(g) {
  const s = left(g); if (s == null) return null;
  const total = g.status === 'clues' ? g.secs : g.status === 'vote' ? VOTE_SECS : GUESS_SECS;
  const t = mk('div', 'im-timer' + (s <= 10 ? ' low' : '')); t.dataset.imp = g.id;
  const bar = mk('span', 'im-bar'); bar.style.setProperty('--p', String(Math.min(1, s / total)));
  t.append(bar, mk('span', 'im-secs', s ? fmtSecs(s) : 'Zeit um'));
  return t;
}
// Hinweise nach Runden
function clueList(g, report) {
  const box = mk('div', 'im-clues');
  if (!g.clues.length) { box.append(mk('div', 'im-empty', 'Noch keine Hinweise.')); return box; }
  const polls = g.polls || [], shown = new Set();
  const addPoll = r => { const p = polls.find(x => x.r === r); if (p && !shown.has(r)) { shown.add(r); box.append(pollEl(p, g)); } };
  let r = 0;
  g.clues.forEach((c, i) => {
    if (c.r !== r) { if (r) addPoll(r); r = c.r; if (g.rounds > 1) box.append(mk('div', 'im-rnd', `Runde ${r}`)); }
    const row = mk('div', 'im-clue' + (c.u === me() ? ' me' : '') + (g.imposter && c.u === g.imposter ? ' imp' : ''));
    const u = C.users.get(c.u);
    row.append(u ? C.avatar(u, 'sm') : mk('span', 'avatar sm gm-q', '?'));
    const t = mk('div', 'grow');
    t.append(mk('b', null, name(c.u)), c.t == null ? mk('i', 'im-skip', 'keine Antwort (Zeit um)') : mk('span', 'im-txt', c.t));
    row.append(t);
    if (report && c.t != null && c.u !== me()) {
      const f = btn('icon im-flag', null, () => openReport(g, i, c));
      f.title = 'Hinweis melden'; f.setAttribute('aria-label', `Hinweis von ${name(c.u)} melden`); f.append(C.ico('flag'));
      row.append(f);
    }
    box.append(row);
  });
  polls.filter(p => p.r >= r).forEach(p => addPoll(p.r));
  return box;
}
// Ergebnis einer Abstimmung, nach der weitergespielt wurde: {r, v: {Wähler: Ziel oder null}}
function pollEl(p, g) {
  const v = p.v || {}, cnt = new Map(), none = Math.max(0, (g.players?.length || 0) - Object.keys(v).length);
  Object.values(v).forEach(t => cnt.set(t || SKIP, (cnt.get(t || SKIP) || 0) + 1));
  const parts = [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t === SKIP ? '⏭️ Überspringen' : name(t)} ${n}`);
  if (none) parts.push(`${none} ohne Stimme`);
  const skipN = (cnt.get(SKIP) || 0) + none, top = Math.max(0, ...[...cnt.entries()].filter(([t]) => t !== SKIP).map(([, n]) => n));
  const el = mk('div', 'im-poll');
  el.append(mk('b', null, `🗳️ Abstimmung nach Runde ${p.r}: ${skipN >= top && skipN ? 'übersprungen' : parts.length ? 'Gleichstand' : 'niemand hat abgestimmt'}`));
  if (parts.length) el.append(mk('small', null, parts.join(' · ')));
  const who = Object.entries(v).map(([u, t]) => `${name(u)} → ${t ? name(t) : '⏭️'}`);
  if (who.length) el.append(mk('small', 'im-who', who.join(', ')));
  return el;
}
function inputRow(g, kind) {
  const wrap = mk('form', 'im-in');
  const inp = mk('input'); inp.type = 'text'; inp.dataset.k = g.id + ':' + kind + ':' + (kind === 'clue' ? g.round + '.' + g.turn : '');
  inp.maxLength = kind === 'clue' ? MAX_CLUE : 40; inp.autocomplete = 'off'; inp.enterKeyHint = 'send';
  inp.placeholder = kind === 'clue' ? 'Dein Hinweis (kurzer Satz)' : 'Welches Wort ist es?';
  inp.setAttribute('aria-label', kind === 'clue' ? 'Dein Hinweis' : 'Dein Tipp für das Wort');
  const cnt = mk('span', 'im-cnt', kind === 'clue' ? String(MAX_CLUE) : '');
  inp.oninput = () => { if (kind === 'clue') cnt.textContent = String(MAX_CLUE - inp.value.length); send.disabled = !inp.value.trim() || busy.has(g.id); };
  const send = btn('gold sm', kind === 'clue' ? 'Senden' : 'Raten'); send.type = 'submit'; send.disabled = true;
  wrap.onsubmit = async ev => {
    ev.preventDefault(); ev.stopPropagation();
    const v = inp.value.trim(); if (!v || busy.has(g.id)) return;
    send.disabled = true;
    const ok = await act(g.id, kind === 'clue' ? 'imp_clue' : 'imp_guess', { p_text: v });
    if (!ok && inp.isConnected) { send.disabled = false; inp.focus({ preventScroll: true }); }
  };
  inp.addEventListener('click', ev => ev.stopPropagation());
  const fld = mk('span', 'im-field'); fld.append(inp, cnt);
  wrap.append(fld, send);
  return wrap;
}
function running(g) {
  const out = [secret(g)];
  const cur = current(g);
  out.push(mk('div', 'im-info', `Kategorie: ${g.category || '…'} · ${g.status === 'clues' ? `Runde ${g.round} von ${g.rounds}` : g.status === 'vote' ? `Abstimmung nach Runde ${g.round} von ${g.rounds}` : ''}`.replace(/ · $/, '')));
  if (g.status === 'clues') {
    out.push(chips(g, { cur, num: true }));
    const t = timerEl(g); if (t) out.push(t);
    out.push(clueList(g, true));
    if (cur === me() && !C.isBanned()) out.push(inputRow(g, 'clue'));
  } else if (g.status === 'vote') {
    const voted = new Set(g.voted), skip = canSkip(g);
    out.push(mk('div', 'im-hint', `${voted.size} von ${g.players.length} haben abgestimmt. ` + (skip
      ? `Wer die meisten Stimmen hat, fliegt raus. Bei Gleichstand oder wenn „Überspringen“ vorn liegt, geht es mit Runde ${g.round + 1} weiter. Wer nicht abstimmt, überspringt.`
      : 'Letzte Runde: Bei Gleichstand entkommt der Imposter.')));
    const t = timerEl(g); if (t) out.push(t);
    out.push(clueList(g, true));
    if (inGame(g) && !C.isBanned()) {
      const mv = MYVOTE.get(voteKey(g));
      const box = mk('div', 'im-vote'); box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', 'Wer ist der Imposter?');
      g.players.filter(id => id !== me()).forEach(id => {
        const u = C.users.get(id);
        const b = btn('im-vb' + (mv === id ? ' on' : ''), null, () => vote(g.id, id));
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(mv === id));
        b.append(u ? C.avatar(u, 'sm') : mk('span', 'avatar sm gm-q', '?'), mk('span', 'gm-pn', name(id)), mk('span', 'im-chk', voted.has(id) ? '✓' : ''));
        box.append(b);
      });
      if (skip) {
        const b = btn('im-vb im-skipb' + (mv === SKIP ? ' on' : ''), null, () => vote(g.id, SKIP));
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(mv === SKIP));
        b.append(mk('span', 'im-skico', '⏭️'), mk('span', 'gm-pn', 'Überspringen, noch eine Runde'));
        box.append(b);
      }
      out.push(mk('div', 'im-q', voted.has(me()) ? 'Deine Stimme ist abgegeben. Umentscheiden geht, bis alle abgestimmt haben.'
        : skip ? 'Wer ist der Imposter? Oder noch eine Runde Hinweise?' : 'Tippe auf die Person, die du für den Imposter hältst:'), box);
    } else out.push(chips(g, { done: voted }));
  } else if (g.status === 'guess') {
    out.push(votesEl(g));
    const t = timerEl(g); if (t) out.push(t);
    if (g.imposter === me() && !C.isBanned()) out.push(mk('div', 'im-q', 'Errätst du das Wort, gewinnst du doch noch!'), inputRow(g, 'guess'));
    else out.push(mk('div', 'im-hint', `${name(g.imposter)} darf jetzt das Wort raten. Liegt ${g.imposter === me() ? 'du' : name(g.imposter)} richtig, gewinnt doch noch der Imposter.`));
    const d = mk('details', 'im-more'); d.append(mk('summary', null, 'Hinweise ansehen'), clueList(g, true)); out.push(d);
  }
  const acts = mk('div', 'gm-acts');
  const stale = Date.now() + skew - Date.parse(g.updated_at || 0) > 5 * 60000;
  if (g.created_by === me() || (inGame(g) && stale)) acts.append(sure(btn('ghost danger', 'Spiel beenden'), 'Wirklich beenden?', () => act(g.id, 'imp_cancel')));
  if (acts.childNodes.length) out.push(acts);
  return out;
}
// Wer hat wen gewählt
function votesEl(g) {
  const box = mk('div', 'im-votes');
  const by = new Map();
  Object.entries(g.votes || {}).forEach(([v, t]) => { if (!by.has(t)) by.set(t, []); by.get(t).push(v); });
  if (!by.size) { box.append(mk('div', 'im-hint', 'Niemand hat abgestimmt.')); return box; }
  [...by.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([t, vs]) => {
    const row = mk('div', 'im-vrow' + (t === g.imposter ? ' imp' : ''));
    row.append(mk('b', null, `${name(t)}: ${vs.length} ${vs.length === 1 ? 'Stimme' : 'Stimmen'}`), mk('small', null, 'von ' + vs.map(name).join(', ')));
    box.append(row);
  });
  return box;
}
function result(g, big) {
  const imp = g.imposter, out = [];
  const why = {
    tie: 'Gleichstand bei der Abstimmung: Der Imposter ist entkommen.',
    wrong: `Ihr habt ${nameAcc(g.vote_out)} rausgewählt, aber das war nicht der Imposter.`,
    guessed: `${name(imp)} wurde erwischt, hat aber das Wort erraten („${g.guess || ''}“).`,
    missed: `${name(imp)} wurde erwischt und hat falsch geraten („${g.guess || ''}“).`,
    timeout: `${name(imp)} wurde erwischt und hat nicht rechtzeitig geraten.`,
  }[g.reason] || '';
  const ban = mk('div', 'im-res ' + (g.winner === 'imposter' ? 'imp' : 'crew'));
  ban.append(mk('b', null, g.winner === 'imposter' ? '🕵️ Der Imposter gewinnt!' : '🎉 Die Gruppe gewinnt!'), mk('span', null, why));
  out.push(ban);
  const facts = mk('div', 'im-facts');
  const f1 = mk('div'); f1.append(mk('small', null, 'Das Wort'), mk('b', 'im-word', g.word || '…'), mk('small', null, g.category || ''));
  const f2 = mk('div'); f2.append(mk('small', null, 'Imposter'), mk('b', null, name(imp)));
  facts.append(f1, f2);
  out.push(facts, votesEl(g));
  const d = mk('details', 'im-more'); d.append(mk('summary', null, `Alle Hinweise (${g.clues.length})`), clueList(g, true)); out.push(d);
  if (inGame(g) && !C.isBanned()) {
    const nx = [...IG.values()].find(x => x.again_of === g.id);
    const acts = mk('div', 'gm-acts');
    acts.append(btn(nx ? 'ghost' : 'gold sm', nx ? 'Zur neuen Runde' : 'Nochmal mit denselben Leuten', () => { if (big) C.closeModal(); nx ? C.jumpToGame(nx.id) : again(g.id); }));
    out.push(acts);
  }
  return out;
}

/* ---------- Aktionen ---------- */
async function act(id, fn, extra = {}) {
  if (busy.has(id)) return false;
  busy.add(id); redraw(id);
  const { data, error } = await rpc(fn, { p_game: id, ...extra });
  busy.delete(id);
  if (error) { fail(error); queueFetch(id); redraw(id); return false; }
  if (data?.id) put(data);
  if (fn === 'imp_start' && data?.id) loadRole(id);
  if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
  redraw(id);
  return true;
}
async function vote(id, target) {
  const g = IG.get(id); if (!g) return;
  const key = voteKey(g), prev = MYVOTE.get(key);
  MYVOTE.set(key, target); redraw(id);
  const ok = await act(id, 'imp_vote', { p_target: target === SKIP ? null : target });
  if (!ok) { if (prev) MYVOTE.set(key, prev); else MYVOTE.delete(key); redraw(id); }
}
async function again(id) {
  const { data, error } = await rpc('imp_again', { p_game: id });
  if (error) return fail(error);
  await afterCreate(data);
  redraw(id);
}
// Zeit abgelaufen: der Datenbank melden (sie prüft mit ihrer eigenen Uhr). Wer dran ist, meldet sofort, die anderen etwas später.
const ticking = new Map();
function tick() {
  for (const g of IG.values()) {
    if (!isLive(g) || g.status === 'lobby') continue;
    const els = document.querySelectorAll(`.im-timer[data-imp="${g.id}"]`);
    const s = left(g);
    els.forEach(t => {
      const total = g.status === 'clues' ? g.secs : g.status === 'vote' ? VOTE_SECS : GUESS_SECS;
      t.classList.toggle('low', s <= 10);
      t.querySelector('.im-bar')?.style.setProperty('--p', String(Math.min(1, s / total)));
      const x = t.querySelector('.im-secs'); if (x) x.textContent = s ? fmtSecs(s) : 'Zeit um';
    });
    if (s == null || s > 0 || !els.length && !inGame(g)) continue;
    const key = g.id + ':' + g.status + ':' + g.turn_started;
    const mineNow = current(g) === me() || (g.status === 'guess' && g.imposter === me());
    const wait = mineNow ? 2500 : 4000 + Math.random() * 3000;
    const t0 = ticking.get(key);
    if (t0 && Date.now() - t0 < 8000) continue;
    if (!t0 && deadline(g) + wait > now()) continue;
    ticking.set(key, Date.now());
    C.sb.rpc('imp_tick', { p_game: g.id }).then(({ data, error }) => {
      if (error) { if (/läuft noch/i.test(error.message || '')) queueFetch(g.id); return; }
      if (data?.id) { put(data); redraw(g.id); }
    });
  }
}

/* ---------- Melden ---------- */
function openReport(g, idx, c) {
  C.openModal(box => {
    box.append(mk('h3', null, 'Hinweis melden'));
    box.append(mk('p', 'lg-what', `${name(c.u)}: ${c.t}`));
    box.append(mk('p', null, 'Der Betreiber sieht diesen Hinweis und entscheidet, ob die Person verwarnt oder gesperrt wird. Wer gemeldet hat, erfährt niemand.'));
    const list = mk('div', 'lg-reasons');
    REASONS.forEach(r => {
      const b = btn('ghost', r, async () => {
        list.querySelectorAll('button').forEach(x => { x.disabled = true; });
        const { data, error } = await C.sb.rpc('imp_report', { p_game: g.id, p_idx: idx, p_reason: r });
        C.closeModal();
        if (error) return fail(error);
        C.toast(data === 'schon' ? 'Schon gemeldet. Danke!' : 'Danke! Der Betreiber schaut es sich an.');
      });
      list.append(b);
    });
    box.append(list, mk('p', 'hint', 'In akuter Gefahr: Polizei 110. Hilfe für Kinder und Jugendliche: Nummer gegen Kummer 116 111.'));
  });
}

/* ---------- Spiel starten ---------- */
// Kategorien einer Gruppe: allgemeine plus eigene (imp_cats, migration-33.sql), spielbar ab 3 Wörtern.
// Ohne migration-33 die alte Liste (imp_categories), ohne migration-28 eine feste.
async function loadCats(roomId) {
  const r = await C.sb.rpc('imp_cats', { p_room: roomId });
  if (!r.error && Array.isArray(r.data) && r.data.length) return r.data.filter(x => x.words >= 3);
  const { data, error } = await C.sb.rpc('imp_categories');
  if (error || !Array.isArray(data) || !data.length) return CATS_FALLBACK.map(c => ({ category: c, words: 30, custom: 0 }));
  return data.map(x => ({ category: x.category, words: x.words, custom: 0 }));
}
// Einstellungen und Start. back: Zurück-Knopf (z. B. zur Gruppenwahl)
export function openSettings(roomId, back) {
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  const r = C.rooms().get(roomId); if (!r) return;
  const st = { rounds: Math.min(MAX_ROUNDS, Number(C.lsGet('imp_rounds', '3')) || 3), secs: Number(C.lsGet('imp_secs', '60')) || 60, cat: C.lsGet('imp_cat', '') };
  C.openModal(async box => {
    box.replaceChildren(mk('h3', null, '🕵️ Imposter starten'));
    box.append(mk('p', 'hint', `In „${C.roomTitle(r)}“. Alle bekommen geheim dasselbe Wort, nur der Imposter kennt bloß die Kategorie. Reihum tippt jede Person einen Hinweis. Nach jeder Runde stimmt ihr ab oder überspringt. 3 bis 10 Leute.`));
    const seg = (label, opts, key, cast) => {
      const w = mk('div', 'im-set'); w.append(mk('div', 'im-setl', label));
      const s = mk('div', 'gm-seg'); s.setAttribute('role', 'radiogroup'); s.setAttribute('aria-label', label);
      opts.forEach(([v, t]) => {
        const b = btn('chip' + (String(st[key]) === String(v) ? ' on' : ''), t, () => {
          st[key] = cast(v); C.lsSet('imp_' + key, String(v));
          s.querySelectorAll('.chip').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
        });
        b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(String(st[key]) === String(v)));
        s.append(b);
      });
      w.append(s); return w;
    };
    const sets = mk('div', 'im-sets'); box.append(sets);   // eigener Rahmen, damit die Tour (tour-imposter.js) alle Einstellungen markieren kann
    sets.append(seg('Runden (höchstens)', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], 'rounds', Number));
    sets.append(seg('Zeit pro Hinweis', [[30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s']], 'secs', Number));
    const catBox = mk('div'); sets.append(catBox);
    const list = await loadCats(roomId);
    const names = list.map(c => c.category);
    if (st.cat && !names.includes(st.cat)) st.cat = '';
    const cs = seg('Kategorie', [['', 'Zufall'], ...list.map(c => [c.category, (c.custom && c.custom === c.words ? '✏️ ' : '') + c.category])], 'cat', String);
    cs.querySelector('.gm-seg').classList.add('im-cats');
    const own = btn('ghost im-ownb', '✏️ Eigene Wörter', () => openWords(roomId, () => openSettings(roomId, back), st.cat));
    cs.append(own);
    catBox.replaceWith(cs);
    const acts = mk('div', 'gm-acts');
    if (back) acts.append(btn('ghost', 'Zurück', back));
    const go = btn('gold sm', 'Spiel starten', async () => {
      go.disabled = true;
      const { data, error } = await C.sb.rpc('imp_create', { p_room: roomId, p_rounds: st.rounds, p_secs: st.secs, p_cat: st.cat || null });
      if (error) { go.disabled = false; return fail(error); }
      C.closeModal();
      if (C.activeRoom() !== roomId) await C.openRoom(roomId);
      await afterCreate(data);
    });
    acts.append(go);
    box.append(acts, mk('p', 'hint', 'Nach dem Start erscheint eine Karte im Chat. Dort tippen die anderen auf „Mitmachen“.'));
  });
}
// Eigene Wörter der Gruppe (migration-33.sql). Man sieht nur die eigenen Wörter, von den anderen nur die Anzahl.
async function openWords(roomId, back, cat0) {
  const r = C.rooms().get(roomId); if (!r) return;
  C.openModal(async function fill(box, note) {
    const bar = box.querySelector(':scope > .mbar');
    box.replaceChildren(...(bar ? [bar] : []), mk('h3', null, '✏️ Eigene Wörter'));
    box.append(mk('p', 'hint', `Für „${C.roomTitle(r)}“. Legt eine eigene Kategorie an (zum Beispiel „Unsere Klasse“) oder ergänzt eine bestehende. Deine Wörter sieht niemand außer dir. Wer ein Wort eingetragen hat, wird bei diesem Wort nie Imposter.`));
    const { data, error } = await C.sb.rpc('imp_word_list', { p_room: roomId });
    if (error) {
      box.append(mk('p', 'im-hint', missing(error) ? 'Eigene Wörter sind noch nicht eingerichtet (migration-33.sql fehlt).' : 'Konnte nicht geladen werden.'));
      const a = mk('div', 'gm-acts'); a.append(btn('ghost', 'Zurück', back)); box.append(a); return;
    }
    const info = data || {}, mineW = info.mine || [], cats = info.cats || [];
    // Eingabe
    const form = mk('form', 'im-wform');
    const cl = mk('label', 'im-setl', 'Kategorie'); const ci = mk('input'); ci.type = 'text'; ci.maxLength = 24; ci.placeholder = 'z. B. Unsere Klasse'; ci.autocomplete = 'off';
    ci.value = C.lsGet('imp_wcat', '') || cat0 || '';
    const dl = mk('datalist'); dl.id = 'im-wcats-' + roomId.slice(0, 8);
    const all = await loadCats(roomId).catch(() => []);
    [...new Set([...cats.map(c => c.c), ...all.map(c => c.category)])].forEach(c => { const o = mk('option'); o.value = c; dl.append(o); });
    ci.setAttribute('list', dl.id);
    const wl = mk('label', 'im-setl', 'Wörter (mit Komma oder neuer Zeile trennen)'); const wi = mk('textarea'); wi.rows = 3; wi.maxLength = 2000; wi.placeholder = 'Herr Meier, Klassenfahrt, Pausenbrot';
    cl.append(ci); wl.append(wi);
    const add = btn('gold sm', 'Hinzufügen'); add.type = 'submit';
    const sync = () => { add.disabled = ci.value.trim().length < 2 || !wi.value.trim(); };
    ci.oninput = sync; wi.oninput = sync; sync();
    form.onsubmit = async ev => {
      ev.preventDefault(); ev.stopPropagation();
      add.disabled = true;
      const res = await C.sb.rpc('imp_word_add', { p_room: roomId, p_cat: ci.value.trim(), p_words: wi.value });
      if (res.error) { sync(); return fail(res.error); }
      const d = res.data || {}, sk = d.skipped || [];
      C.lsSet('imp_wcat', d.category || ci.value.trim());
      const why = { schon: 'schon drin', beleidigung: 'nicht erlaubt', 'länge': '2 bis 30 Zeichen' };
      fill(box, `${d.added || 0} ${d.added === 1 ? 'Wort' : 'Wörter'} in „${d.category}“ eingetragen.` + (sk.length ? ` Nicht übernommen: ${sk.map(x => `${x.w} (${why[x.why] || x.why})`).join(', ')}.` : ''));
    };
    form.append(cl, dl, wl, wi);
    const fa = mk('div', 'gm-acts'); fa.append(add); form.append(fa);
    box.append(form);
    if (note) { const n = mk('p', 'im-note', note); n.setAttribute('role', 'status'); box.append(n); }
    // Kategorien der Gruppe mit eigenen Wörtern
    if (cats.length) {
      box.append(mk('div', 'im-setl im-wh', `Eigene Wörter in dieser Gruppe (${info.total || 0} von 400)`));
      const cl2 = mk('div', 'im-wcats');
      cats.forEach(c => {
        const row = mk('div', 'im-wcat');
        const t = mk('div', 'grow'); t.append(mk('b', null, c.c), mk('small', null, `${c.n} eigene ${c.n === 1 ? 'Wort' : 'Wörter'}${c.base ? ' + allgemeine' : c.n < 3 ? ' · ab 3 spielbar' : ''}`));
        row.append(t);
        if (info.admin) row.append(sure(btn('ghost danger sm', 'Leeren'), 'Wirklich leeren?', async () => {
          const res = await C.sb.rpc('imp_cat_clear', { p_room: roomId, p_cat: c.c });
          if (res.error) return fail(res.error);
          fill(box, `„${c.c}“ geleert.`);
        }));
        cl2.append(row);
      });
      box.append(cl2);
    }
    // meine Wörter
    box.append(mk('div', 'im-setl im-wh', mineW.length ? `Deine Wörter (${mineW.length})` : 'Du hast hier noch keine Wörter eingetragen.'));
    if (mineW.length) {
      const ul = mk('div', 'im-wlist');
      let lastC = null;
      mineW.forEach(w => {
        if (w.c !== lastC) { lastC = w.c; ul.append(mk('div', 'im-rnd', w.c)); }
        const row = mk('div', 'im-wrow');
        row.append(mk('span', 'grow', w.w));
        const x = btn('icon im-wdel', null, async () => {
          x.disabled = true;
          const res = await C.sb.rpc('imp_word_del', { p_id: w.id });
          if (res.error) { x.disabled = false; return fail(res.error); }
          row.remove();
        });
        x.title = 'Löschen'; x.setAttribute('aria-label', `${w.w} löschen`); x.append(C.ico('close'));
        row.append(x);
        ul.append(row);
      });
      box.append(ul);
    }
    const acts = mk('div', 'gm-acts'); acts.append(btn('ghost', 'Zurück zum Start', back)); box.append(acts);
  });
}
// Aus dem Spiele-Tab: erst eine Gruppe wählen
export function openPick() {
  if (C.isBanned()) return C.toast('Dein Konto ist gesperrt');
  const groups = [...C.rooms().values()].filter(r => r.kind === 'group' && !(r.members?.length && r.members.length < 3))
    .sort((a, b) => C.roomTitle(a).localeCompare(C.roomTitle(b), 'de'));
  C.openModal(function fill(box) {
    box.replaceChildren(mk('h3', null, '🕵️ Imposter: Gruppe wählen'));
    box.append(mk('p', 'hint', 'Imposter spielt ihr in einer Gruppe mit 3 bis 10 Leuten. In welcher Gruppe soll die Einladung erscheinen?'));
    if (!groups.length) { box.append(mk('p', 'im-nogroup', 'Du bist in keiner Gruppe mit mindestens 3 Leuten. Erstelle zuerst eine Gruppe (Chats → Neue Gruppe).')); return; }
    const list = mk('div', 'im-groups');
    groups.forEach(r => {
      const b = btn('gm-row', null, () => openSettings(r.id, () => fill(box)));
      if (C.roomAvatar) b.append(C.roomAvatar(r, 'sm')); else b.append(mk('div', 'avatar sm gm-q', '#'));
      const t = mk('div', 'grow'); t.append(mk('b', null, C.roomTitle(r)), mk('small', null, r.members?.length ? `${r.members.length} Mitglieder` : 'Gruppe'));
      b.append(t, C.ico('chev'));
      list.append(b);
    });
    box.append(list);
  });
}
// Neues Spiel: Zeile und Karte holen und hinspringen
async function afterCreate(id) {
  const [{ data: g }, { data: m }] = await Promise.all([
    C.sb.from('imp_games').select('*').eq('id', id).maybeSingle(),
    C.sb.from('messages').select('*, reactions(emoji,user_id)').eq('imp_id', id).maybeSingle(),
  ]);
  if (g) { put(g); if (g.status !== 'lobby') loadRole(id); }
  if (m) { C.addIncoming(m, true); C.jumpToGame(id, g?.room_id); }
}

/* ---------- Spiele-Tab ---------- */
let mine = null;
// Laufende Imposter-Spiele, bei denen ich dabei bin (die Datenbank zeigt nur Spiele aus eigenen Chats)
export async function loadMine() {
  const { data, error } = await C.sb.from('imp_games').select('*').in('status', LIVE).order('updated_at', { ascending: false }).limit(30);
  mine = error ? [] : (data || []).map(norm).filter(g => inGame(g));
  mine.forEach(g => put(g));
  return mine;
}
export function mineRows(onPick) {
  const list = [...IG.values()].filter(g => isLive(g) && inGame(g) && Date.now() + skew - Date.parse(g.updated_at || 0) < 30 * 60000);
  list.sort((a, b) => ((current(b) === me()) - (current(a) === me())) || (new Date(b.updated_at) - new Date(a.updated_at)));
  return list.map(g => {
    const r = C.rooms().get(g.room_id);
    const row = btn('gm-row', null, () => onPick(g));
    row.append(mk('div', 'avatar sm gm-q im-ava', '🕵️'));
    const t = mk('div', 'grow');
    const what = { lobby: `wartet auf Mitspieler (${g.players.length})`, clues: `Runde ${g.round} von ${g.rounds}`, vote: 'Abstimmung läuft', guess: 'Imposter rät' }[g.status];
    t.append(mk('b', null, 'Imposter'), mk('small', null, what + (r ? ' · ' + C.roomTitle(r) : '')));
    row.append(t);
    if (current(g) === me() || (g.status === 'vote' && !g.voted.includes(me())) || (g.status === 'guess' && g.imposter === me())) row.append(mk('span', 'gm-badge', 'Du bist dran'));
    row.append(C.ico('chev'));
    return row;
  });
}
export async function leaderboard(room) {
  const { data, error } = await C.sb.rpc('imp_leaderboard', { p_room: room });
  return error ? [] : (data || []);
}
export const has = id => IG.has(id);
export const get = id => IG.get(id);
