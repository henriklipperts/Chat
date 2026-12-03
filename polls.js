// Umfragen in Gruppen (migration-11.sql): Daten, Karte in der Nachricht, Erstellen-Sheet, Stimmen-Übersicht, Live-Updates.
// Eine Umfrage hängt an einer normalen Nachricht mit body „📊 Frage“. Ohne Migration bleibt sie einfach diese Textnachricht.
let C = null;   // Kontext aus app.js (initPolls)
const PREFIX = '📊 ';
const P = { byMsg: new Map(), byId: new Map(), asked: new Set(), off: false, ch: null, timers: new Map(), busy: new Set() };

export function initPolls(ctx) { C = ctx; }
export const isPollText = m => !m.media_type && typeof m.body === 'string' && m.body.startsWith(PREFIX);
const missing = e => ['PGRST202', 'PGRST205', '42P01', '42883'].includes(e?.code) || /could not find|does not exist|schema cache/i.test(e?.message || '');
const notReady = 'Umfragen sind noch nicht eingerichtet (migration-11.sql im Supabase SQL Editor ausführen).';

function store(p) {
  const votes = (p.poll_votes || p.votes || []).map(v => ({ user_id: v.user_id, option_idx: v.option_idx }));
  const o = { ...p, votes }; delete o.poll_votes;
  P.byMsg.set(o.message_id, o); P.byId.set(o.id, o);
  return o;
}
function drop(id) { const p = P.byId.get(id); if (!p) return; P.byId.delete(id); P.byMsg.delete(p.message_id); }

// Alle Umfragen eines Raums (ein Aufruf beim Öffnen des Chats)
export async function loadRoomPolls(roomId) {
  if (P.off) return;
  const { data, error } = await C.sb.from('polls').select('*, poll_votes(user_id,option_idx)').eq('room_id', roomId).order('created_at', { ascending: false }).limit(300);
  if (error) { if (missing(error)) P.off = true; return; }
  (data || []).forEach(store);
  listen();
}
// Umfrage zu einer Nachricht. Unbekannt, aber „📊 …“: einmal nachladen (z. B. neue Umfrage live) und die Nachricht neu zeichnen.
export function pollOf(m) {
  const p = P.byMsg.get(m.id); if (p) return p;
  if (P.off || !isPollText(m) || P.asked.has(m.id) || typeof m.id !== 'number') return null;
  P.asked.add(m.id);
  C.sb.from('polls').select('*, poll_votes(user_id,option_idx)').eq('message_id', m.id).maybeSingle().then(({ data, error }) => {
    if (error) { if (missing(error)) P.off = true; return; }
    if (data) { store(data); listen(); C.refreshMsg(m.id); }
  });
  return null;
}

/* ---------- Live ---------- */
// Akku: Im Hintergrund schließt app.js alle Live-Kanäle (pauseLive) und baut sie beim Zurückkommen wieder auf (resumeLive).
export function pauseLive() { P.was = !!P.ch; P.ch = null; }   // den Kanal selbst schließt app.js (removeAllChannels)
export async function resumeLive(roomId) {
  if (P.off || !P.was) return;
  P.was = false; listen();
  // Stimmen, die in der Pause dazugekommen sind, für den offenen Chat nachladen
  if (!roomId) return;
  const before = new Map([...P.byId.values()].filter(p => p.room_id === roomId).map(p => [p.id, JSON.stringify(p)]));
  await loadRoomPolls(roomId);
  [...P.byId.values()].filter(p => p.room_id === roomId && before.get(p.id) !== JSON.stringify(p)).forEach(p => C.refreshMsg(p.message_id));
}
function listen() {
  if (P.ch || P.off) return;
  P.ch = C.sb.channel('polls')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'polls' }, ev => {
      if (ev.eventType === 'DELETE') { const p = P.byId.get(ev.old?.id); drop(ev.old?.id); if (p) C.refreshMsg(p.message_id); return; }
      const row = ev.new; if (!row?.id) return;
      const cur = P.byId.get(row.id);
      store({ ...row, votes: cur ? cur.votes : [] });
      C.refreshMsg(row.message_id);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, ev => {
      const row = ev.new?.poll_id ? ev.new : ev.old; if (row?.poll_id && P.byId.has(row.poll_id)) reloadVotes(row.poll_id);
    })
    .subscribe();
}
// Stimmen einer Umfrage neu laden (gebündelt, falls viele gleichzeitig abstimmen)
function reloadVotes(id) {
  clearTimeout(P.timers.get(id));
  P.timers.set(id, setTimeout(async () => {
    P.timers.delete(id);
    if (P.busy.has(id)) return reloadVotes(id);   // eigene Abstimmung läuft noch: danach laden
    const { data, error } = await C.sb.from('poll_votes').select('user_id,option_idx').eq('poll_id', id);
    const p = P.byId.get(id); if (error || !p) return;
    p.votes = data || []; C.refreshMsg(p.message_id);
  }, 250));
}

/* ---------- Karte in der Nachricht ---------- */
const mineOf = p => p.votes.filter(v => v.user_id === C.me().id).map(v => v.option_idx);
const canManage = p => { const r = C.rooms().get(p.room_id); return p.created_by === C.me().id || r?.role === 'admin'; };
export function canDeletePoll(m) { const p = P.byMsg.get(m.id); return !!p && canManage(p); }

export function pollCard(m) {
  const p = pollOf(m); if (!p) return null;
  const card = C.mk('div', 'poll' + (p.closed_at ? ' closed' : ''));
  card.addEventListener('click', ev => ev.stopPropagation());   // Tippen in der Umfrage öffnet nicht das Nachrichtenmenü
  card.append(C.mk('div', 'poll-q', p.question));
  const voters = new Set(p.votes.map(v => v.user_id)).size;
  const sub = [p.closed_at ? 'Beendet' : p.multi ? 'Mehrere Antworten möglich' : 'Eine Antwort wählen'];
  card.append(C.mk('div', 'poll-sub', sub.join(' · ')));
  const mine = mineOf(p), list = C.mk('div', 'poll-opts');
  list.setAttribute('role', p.multi ? 'group' : 'radiogroup'); list.setAttribute('aria-label', p.question);
  const top = Math.max(0, ...p.options.map((_, i) => p.votes.filter(v => v.option_idx === i).length));
  p.options.forEach((txt, i) => {
    const n = p.votes.filter(v => v.option_idx === i).length, pct = voters ? Math.round(n / voters * 100) : 0, on = mine.includes(i);
    const b = C.mk('button', 'popt' + (on ? ' mine' : '') + (p.closed_at && n && n === top ? ' win' : '')); b.type = 'button';
    b.setAttribute('role', p.multi ? 'checkbox' : 'radio'); b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', `${txt}, ${n} ${n === 1 ? 'Stimme' : 'Stimmen'}`);
    b.disabled = !!p.closed_at;
    const bar = C.mk('span', 'pbar'); bar.style.width = pct + '%';
    const chk = C.mk('span', 'pchk' + (p.multi ? ' sq' : '')); if (on) chk.append(C.ico('check'));
    b.append(bar, chk, C.mk('span', 'ptxt', txt), C.mk('span', 'pn', String(n)));
    b.onclick = ev => { ev.stopPropagation(); vote(p, i); };
    list.append(b);
  });
  card.append(list);
  const foot = C.mk('div', 'poll-foot');
  const who = C.mk('button', 'plink', voters ? `${voters} ${voters === 1 ? 'Person hat' : 'Personen haben'} abgestimmt` : 'Noch keine Stimmen'); who.type = 'button';
  who.onclick = ev => { ev.stopPropagation(); openVoters(p); };
  foot.append(who);
  if (canManage(p)) {
    const cl = C.mk('button', 'plink', p.closed_at ? 'Wieder öffnen' : 'Beenden'); cl.type = 'button';
    cl.onclick = ev => { ev.stopPropagation(); closePoll(p, !p.closed_at); };
    foot.append(cl);
  }
  card.append(foot);
  return card;
}

async function vote(p, i) {
  if (C.banned()) return C.toast('Dein Konto ist gesperrt');
  if (p.closed_at) return C.toast('Die Umfrage ist beendet.');
  if (P.busy.has(p.id)) return;
  const before = p.votes, mine = mineOf(p);
  const next = p.multi ? (mine.includes(i) ? mine.filter(x => x !== i) : [...mine, i]) : (mine.includes(i) ? [] : [i]);
  p.votes = [...p.votes.filter(v => v.user_id !== C.me().id), ...next.map(x => ({ user_id: C.me().id, option_idx: x }))];
  C.refreshMsg(p.message_id);
  P.busy.add(p.id);
  const { error } = await C.sb.rpc('vote_poll', { p_poll: p.id, p_options: next });
  P.busy.delete(p.id);
  if (error) {
    p.votes = before; C.refreshMsg(p.message_id);
    if (C.isBanError(error)) { C.setBanned(true); return C.toast('Dein Konto ist gesperrt'); }
    return C.toast(missing(error) ? notReady : (error.message || 'Abstimmen fehlgeschlagen'));
  }
}
async function closePoll(p, close) {
  const { data, error } = await C.sb.rpc('close_poll', { p_poll: p.id, p_closed: close });
  if (error) return C.toast(error.message || 'Nicht möglich');
  store({ ...p, ...(data || {}), closed_at: data ? data.closed_at : (close ? new Date().toISOString() : null), votes: p.votes });
  C.refreshMsg(p.message_id); C.toast(close ? 'Umfrage beendet' : 'Umfrage wieder geöffnet');
}
// Löschen durch Gruppen-Admins (eigene Umfragen löscht das normale Löschen der Nachricht)
export async function deletePoll(m) {
  const p = P.byMsg.get(m.id); if (!p) return false;
  const { error } = await C.sb.rpc('delete_poll', { p_poll: p.id });
  if (error) { C.toast(error.message || 'Löschen nicht möglich'); return false; }
  drop(p.id); return true;
}

/* ---------- Wer hat was gewählt ---------- */
function openVoters(p) {
  C.openModal(box => {
    box.append(C.mk('h3', null, p.question));
    box.append(C.mk('p', null, p.closed_at ? 'Die Umfrage ist beendet.' : p.multi ? 'Mehrere Antworten möglich.' : 'Eine Antwort pro Person.'));
    p.options.forEach((txt, i) => {
      const ids = p.votes.filter(v => v.option_idx === i).map(v => v.user_id);
      const h = C.mk('h4', 'pv-h'); h.append(C.mk('span', 'grow', txt), C.mk('span', 'pv-n', `${ids.length} ${ids.length === 1 ? 'Stimme' : 'Stimmen'}`));
      box.append(h);
      if (!ids.length) { box.append(C.mk('p', 'pv-none', 'Noch niemand')); return; }
      ids.sort((a, b) => ((b === C.me().id) - (a === C.me().id)) || C.nameOf(a).localeCompare(C.nameOf(b), 'de'));
      ids.forEach(id => {
        const li = C.mk('div', 'li'); li.append(C.avatar(C.users().get(id), 'sm'), C.mk('b', 'grow', C.nameOf(id)));
        li.onclick = () => C.openProfile(id); box.append(li);
      });
    });
  });
}

/* ---------- Umfrage erstellen ---------- */
export function openCreatePoll(roomId) {
  if (C.banned()) return C.toast('Dein Konto ist gesperrt');
  if (P.off) return C.toast(notReady);
  C.openModal(box => {
    box.classList.add('pollnew');
    box.append(C.mk('h3', null, 'Neue Umfrage'));
    const q = C.mk('input'); q.type = 'text'; q.maxLength = 200; q.placeholder = 'Frage stellen…'; q.setAttribute('aria-label', 'Frage');
    box.append(q, C.mk('h4', null, 'Antworten'));
    const list = C.mk('div', 'pn-opts'); box.append(list);
    const add = C.mk('button', 'ghost pn-add', '＋ Antwort hinzufügen'); add.type = 'button';
    const multiL = C.mk('label', 'chk'), multi = C.mk('input'); multi.type = 'checkbox';
    multiL.append(multi, document.createTextNode('Mehrere Antworten erlauben'));
    const go = C.mk('button', 'gold', 'Umfrage senden'); go.type = 'button';
    const hint = C.mk('p', 'pn-hint');
    box.append(add, multiL, hint, go);
    const inputs = () => [...list.querySelectorAll('input')];
    const check = () => {
      const vals = inputs().map(i => i.value.trim()).filter(Boolean);
      const dup = new Set(vals.map(v => v.toLowerCase())).size !== vals.length;
      hint.textContent = dup ? 'Jede Antwort nur einmal.' : vals.length < 2 ? 'Mindestens 2 Antworten.' : '';
      go.disabled = !q.value.trim() || vals.length < 2 || dup;
      add.classList.toggle('hidden', inputs().length >= 10);
      list.querySelectorAll('.pn-x').forEach(x => { x.disabled = inputs().length <= 2; });
    };
    const row = (val = '') => {
      const r = C.mk('div', 'pn-row'), i = C.mk('input'); i.type = 'text'; i.maxLength = 80; i.value = val;
      const n = inputs().length + 1; i.placeholder = `Antwort ${n}`; i.setAttribute('aria-label', `Antwort ${n}`);
      i.addEventListener('input', check);
      i.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); const all = inputs(), k = all.indexOf(i); if (all[k + 1]) all[k + 1].focus(); else if (all.length < 10) { row(); inputs().at(-1).focus(); } } });
      const x = C.iconBtn('close', 'Antwort entfernen', () => { if (inputs().length > 2) { r.remove(); renumber(); check(); } }); x.classList.add('icon', 'pn-x');
      r.append(i, x); list.append(r); check(); return i;
    };
    const renumber = () => inputs().forEach((i, k) => { i.placeholder = `Antwort ${k + 1}`; i.setAttribute('aria-label', `Antwort ${k + 1}`); });
    row(); row();
    add.onclick = () => { if (inputs().length < 10) row().focus(); };
    q.addEventListener('input', check);
    q.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); inputs()[0]?.focus(); } });
    go.onclick = async () => {
      go.disabled = true;
      const { data, error } = await C.sb.rpc('create_poll', { p_room: roomId, p_question: q.value, p_options: inputs().map(i => i.value), p_multi: multi.checked });
      if (error) {
        check();
        if (C.isBanError(error)) { C.setBanned(true); C.closeModal(); return C.toast('Dein Konto ist gesperrt'); }
        return C.toast(missing(error) ? notReady : (error.message || 'Senden fehlgeschlagen'));
      }
      store({ ...data.poll, votes: [] }); listen();
      C.closeModal();
      C.addIncoming({ ...data.message, reactions: [] }, true);
    };
    check();
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => q.focus(), 30);
  });
}
