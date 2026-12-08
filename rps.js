// Schere, Stein, Papier: Spiel-Karte im Chat und Spiel gegen den Computer.
// Wird von games.js geladen und benutzt dessen Hilfen (initRps). Datenbank: migration-30.sql
// (geheime Wahl in rps_picks, aufgedeckt wird erst, wenn beide gewählt haben: games.rps_rounds, z. B. ['rs', 'pp']).

let H = null;   // Hilfen aus games.js: { C, btn, name, pieceOf, isBusy, myPick(id), act: { pick, join, resign, rematch }, rematchOf }
export function initRps(h) { H = h; }
const mk = (...a) => H.C.mk(...a);

export const HANDS = { r: '✊', p: '✋', s: '✌️' };
export const NAMES = { r: 'Stein', p: 'Papier', s: 'Schere' };
export const ORDER = ['r', 'p', 's'];
// 1 = a gewinnt, 2 = b gewinnt, 0 = gleich
export const beats = (a, b) => a === b ? 0 : (a === 'r' && b === 's') || (a === 's' && b === 'p') || (a === 'p' && b === 'r') ? 1 : 2;
const WHY = { rs: 'Stein schlägt Schere', sp: 'Schere schneidet Papier', pr: 'Papier wickelt Stein ein' };
// „Stein schlägt Schere“ (Gewinner zuerst); Gleichstand = Runde wird wiederholt
export function why(a, b) {
  const w = beats(a, b); if (!w) return `Beide ${NAMES[a]}: Gleichstand, nochmal!`;
  return WHY[w === 1 ? a + b : b + a];
}
export function score(rounds) {
  let x = 0, o = 0;
  (rounds || []).forEach(r => { const w = beats(r[0], r[1]); if (w === 1) x++; else if (w === 2) o++; });
  return [x, o];
}
export const bestLabel = b => b === 1 ? 'Eine Runde' : 'Best of 3';

/* ---------- Bausteine ---------- */
// Eine Hand (optional mit Schnick-Schnack-Schnuck-Animation: erst schüttelt die Faust, dann kommt die Wahl)
function hand(pick, cls = '', anim = false, flip = false) {
  const el = mk('span', 'rps-h' + (cls ? ' ' + cls : '') + (flip ? ' flip' : '') + (anim ? ' anim' : ''));
  el.setAttribute('aria-hidden', 'true');
  if (anim) el.append(mk('span', 'rps-fist', HANDS.r));
  el.append(mk('span', 'rps-real', pick ? HANDS[pick] : '❔'));
  return el;
}
// Aufgedeckte Runde groß: links ich (bzw. Spieler X), rechts der Gegner
function revealEl(rd, left, anim, names) {
  const a = rd[left === 1 ? 0 : 1], b = rd[left === 1 ? 1 : 0], w = beats(a, b);
  const box = mk('div', 'rps-rev' + (anim ? ' anim' : ''));
  const side = (p, nm, won, flip) => {
    const s = mk('div', 'rps-side' + (won ? ' won' : ''));
    s.append(hand(p, 'big', anim, flip), mk('small', null, nm));
    return s;
  };
  box.append(side(a, names[0], w === 1, false), mk('span', 'rps-vs', 'gegen'), side(b, names[1], w === 2, true));
  const res = mk('div', 'rps-res');
  res.textContent = why(a, b);
  box.append(res);
  box.setAttribute('aria-label', `${names[0]}: ${NAMES[a]}, ${names[1]}: ${NAMES[b]}. ${why(a, b)}.`);
  box.setAttribute('role', 'img');
  return box;
}
// Drei Knöpfe zum Wählen
function pickRow(onPick, disabled, chosen) {
  const row = mk('div', 'rps-picks'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Wähle Schere, Stein oder Papier');
  ORDER.forEach(k => {
    const b = H.btn('rps-pick' + (chosen === k ? ' on' : ''), null, () => onPick(k));
    b.append(mk('span', 'rps-e', HANDS[k]), mk('small', null, NAMES[k]));
    b.setAttribute('aria-label', NAMES[k]);
    b.disabled = !!disabled;
    row.append(b);
  });
  return row;
}
// Bisherige Runden als kleine Reihe
function historyEl(rounds, left) {
  const ul = mk('ol', 'rps-hist'); ul.setAttribute('aria-label', 'Bisherige Runden');
  rounds.forEach((rd, i) => {
    const a = rd[left === 1 ? 0 : 1], b = rd[left === 1 ? 1 : 0], w = beats(a, b);
    const li = mk('li', w === 1 ? 'w' : w === 2 ? 'l' : 'd');
    li.title = `Runde ${i + 1}: ${NAMES[a]} gegen ${NAMES[b]}`;
    li.append(mk('span', null, HANDS[a]), mk('i', null, ':'), mk('span', null, HANDS[b]));
    ul.append(li);
  });
  return ul;
}
function scoreEl(names, sc, best, onL, onR) {
  const el = mk('div', 'rps-score');
  const pp = (nm, on, won) => { const p = mk('span', 'gm-pp' + (on ? ' on' : '') + (won ? ' won' : '')); p.append(mk('span', 'gm-pn', nm)); return p; };
  el.append(pp(names[0], onL, false), mk('b', 'rps-num', `${sc[0]} : ${sc[1]}`), pp(names[1], onR, false));
  el.append(mk('small', 'rps-best', bestLabel(best)));
  return el;
}

/* ---------- Spiel-Karte im Chat ---------- */
export function statusText(g) {
  const C = H.C, me = C.me.id, pc = H.pieceOf(g), opp = pc === 1 ? g.player_o : g.player_x;
  if (g.status !== 'active' || !pc) return null;
  if (g.rps_ready & pc) return `Warte auf ${H.name(opp)}…`;
  return 'Du bist dran: wähle geheim';
}
export function drawCard(slot, g) {
  const C = H.C, me = C.me.id, pc = H.pieceOf(g), mine = pc > 0;
  const rounds = g.rps_rounds || [], best = g.rps_best || 3;
  const left = pc === 2 ? 2 : 1;   // eigene Seite links
  const ids = left === 1 ? [g.player_x, g.player_o] : [g.player_o, g.player_x];
  const names = ids.map(id => id ? H.name(id) : 'offen');
  // neue Runde aufgedeckt, seit die Karte zuletzt gezeichnet wurde: Animation
  const prevN = slot._rn; slot._rn = rounds.length;
  const anim = prevN !== undefined && rounds.length > prevN;
  slot.classList.add('rps');
  const big = slot.classList.contains('big');

  const head = mk('div', 'gm-head');
  const myTurn = g.status === 'active' && mine && !(g.rps_ready & pc);
  head.append(mk('span', 'gm-t', 'Schere, Stein, Papier'),
    mk('span', 'gm-st' + (myTurn ? ' turn' : g.status === 'won' && g.winner === me ? ' good' : ''), H.statusText(g)));
  const sc = score(rounds), scL = left === 1 ? sc : [sc[1], sc[0]];
  const readyBit = id => id === g.player_x ? 1 : id === g.player_o ? 2 : 0;
  const parts = [head];
  if (g.status !== 'waiting') parts.push(scoreEl(names, scL, best, g.status === 'active' && !(g.rps_ready & readyBit(ids[0])), g.status === 'active' && !(g.rps_ready & readyBit(ids[1]))));
  else parts.push(mk('div', 'rps-wait', `${bestLabel(best)} · ${HANDS.r} ${HANDS.p} ${HANDS.s}`));
  if (rounds.length) parts.push(revealEl(rounds.at(-1), left, anim, names));

  if (g.status === 'active') {
    if (mine) {
      const myPick = H.myPick(g.id);
      const picked = !!(g.rps_ready & pc) || H.isBusy(g.id);
      if (!picked) {
        parts.push(mk('div', 'rps-ask', rounds.length ? `Runde ${rounds.length + 1}: Was nimmst du?` : 'Was nimmst du?'));
        parts.push(pickRow(k => H.act.pick(g.id, k), C.isBanned()));
      } else {
        const wait = mk('div', 'rps-mine');
        wait.append(mk('span', 'rps-e', myPick ? HANDS[myPick] : '🤫'),
          mk('span', null, (myPick ? `Du hast ${NAMES[myPick]} gewählt.` : 'Du hast gewählt.') + ' ' + (g.rps_ready & (3 - pc) ? 'Gleich wird aufgedeckt…' : `${H.name(ids[1])} wählt noch…`)));
        parts.push(wait);
      }
      const oppReady = !!(g.rps_ready & (3 - pc));
      if (oppReady && !(g.rps_ready & pc)) parts.push(mk('div', 'rps-note', `${H.name(ids[1])} hat schon gewählt (geheim).`));
    } else {
      const st = [g.player_x, g.player_o].map(id => `${H.name(id)} ${g.rps_ready & readyBit(id) ? 'hat gewählt' : 'überlegt'}`).join(' · ');
      parts.push(mk('div', 'rps-note', st));
    }
  }
  if (rounds.length > 1) parts.push(historyEl(rounds, left));

  const acts = mk('div', 'gm-acts');
  if (!big && g.status !== 'waiting' && g.status !== 'cancelled') acts.append(H.fullBtn(() => H.openBig(g.id)));
  if (g.status === 'waiting' && g.player_x !== me && !C.isBanned()) acts.append(H.btn('gold sm', 'Mitspielen', () => H.act.join(g.id)));
  if (g.status === 'waiting' && g.player_x === me) acts.append(H.btn('ghost', 'Zurückziehen', () => H.act.resign(g.id)));
  if (g.status === 'active' && mine) {
    const b = H.btn('ghost danger', 'Aufgeben', () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich aufgeben?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = 'Aufgeben'; } }, 3500); return; }
      H.act.resign(g.id);
    });
    acts.append(b);
  }
  if ((g.status === 'won' || g.status === 'draw') && mine && !C.isBanned()) {
    const rm = H.rematchOf(g.id);
    acts.append(H.btn(rm ? 'ghost' : 'gold sm', rm ? 'Zur Revanche' : 'Revanche', () => { if (big) C.closeModal(); rm ? C.jumpToGame(rm) : H.act.rematch(g.id); }));
  }
  if (acts.childNodes.length) parts.push(acts);
  slot.replaceChildren(...parts);
}

/* ---------- Auswahl „Eine Runde“ / „Best of 3“ ---------- */
export function bestPicker() {
  const C = H.C;
  let cur = C.lsGet('rps_best', '3') === '1' ? 1 : 3;
  const el = mk('div', 'cs-tcs rps-bests'); el.setAttribute('role', 'radiogroup'); el.setAttribute('aria-label', 'Rundenzahl');
  [[1, 'Eine Runde', 'Wer sie gewinnt, gewinnt'], [3, 'Best of 3', 'Wer zuerst 2 Runden gewinnt']].forEach(([v, t, s]) => {
    const b = H.btn('cs-tcb' + (v === cur ? ' on' : ''), null, () => {
      cur = v; C.lsSet('rps_best', String(v));
      el.querySelectorAll('.cs-tcb').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
    });
    b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(v === cur));
    b.append(mk('b', null, t), mk('small', null, s));
    el.append(b);
  });
  return { el, value: () => cur };
}
// Vorschaubild
export function tileArt() {
  const a = mk('div', 'rps-art'); a.setAttribute('aria-hidden', 'true');
  ORDER.forEach(k => a.append(mk('span', null, HANDS[k])));
  return a;
}

/* ---------- Gegen den Computer (nur auf diesem Gerät) ---------- */
export const validAi = x => x && x.kind === 'rps' && Array.isArray(x.rounds);
export function newAi(level, prev) {
  const best = prev && prev.kind === 'rps' ? prev.best : (H.C.lsGet('rps_best', '3') === '1' ? 1 : 3);
  return { kind: 'rps', level, best, rounds: [], status: 'active', hist: prev?.kind === 'rps' ? (prev.hist || []).slice(-30) : [] };
}
const rnd = () => ORDER[Math.floor(Math.random() * 3)];
const counter = k => ({ r: 'p', p: 's', s: 'r' })[k];
// Leicht: Zufall. Mittel: rechnet manchmal damit, dass du deine letzte Wahl wiederholst. Schwer: merkt sich, was du nach deiner letzten Wahl gern nimmst.
export function aiPick(level, hist) {
  if (level === 'easy' || !hist.length) return rnd();
  if (level === 'medium') return Math.random() < .45 ? counter(hist.at(-1)) : rnd();
  const last = hist.at(-1), n = { r: 0, p: 0, s: 0 };
  for (let i = 0; i < hist.length - 1; i++) if (hist[i] === last) n[hist[i + 1]]++;
  const tot = n.r + n.p + n.s;
  if (!tot || Math.random() < .25) { hist.forEach(k => n[k]++); }
  const guess = ORDER.reduce((a, k) => n[k] > n[a] ? k : a, 'r');
  return Math.random() < .8 ? counter(guess) : rnd();
}
export function aiResult(st) {
  const [x, o] = score(st.rounds), need = st.best === 1 ? 1 : 2;
  if (x >= need) return 'w';
  if (o >= need) return 'l';
  if (st.rounds.length >= 15) return 'd';
  return null;
}
// opts: { load, save, addStat, stats, back, restart(level), levels, levelName }
export function drawAi(wrap, st, opts) {
  const C = H.C;
  const top = mk('div', 'gm-aitop');
  const back = H.btn('icon acc', null, opts.back); back.append(C.ico('back')); back.title = 'Zurück'; back.setAttribute('aria-label', 'Zurück zu den Spielen');
  const tt = mk('div', 'grow'); tt.append(mk('b', null, 'Schere, Stein, Papier'), mk('small', null, `Gegen den Computer · ${opts.levelName(st.level)} · ${bestLabel(st.best)}`));
  top.append(back, tt, opts.fsBtn());
  const res = st.status === 'active' ? null : st.status;
  const stEl = mk('div', 'gm-big-st' + (res === 'w' ? ' good' : res ? '' : ' turn'),
    res === 'w' ? 'Du hast gewonnen! 🎉' : res === 'l' ? 'Der Computer hat gewonnen' : res === 'd' ? 'Unentschieden' : st.rounds.length ? `Runde ${st.rounds.length + 1}: Was nimmst du?` : 'Was nimmst du?');
  stEl.setAttribute('aria-live', 'polite');
  const sc = score(st.rounds);
  const board = mk('div', 'rps-big');
  board.append(scoreEl(['Du', 'Computer'], sc, st.best, false, false));
  const anim = !!st.anim; if (st.anim) { delete st.anim; opts.save(st); }
  if (st.rounds.length) board.append(revealEl(st.rounds.at(-1), 1, anim, ['Du', 'Computer']));
  if (st.status === 'active') board.append(pickRow(k => play(k), false));
  if (st.rounds.length > 1) board.append(historyEl(st.rounds, 1));
  const play = k => {
    const s = opts.load(); if (!s || s.kind !== 'rps' || s.status !== 'active') return;
    const c = aiPick(s.level, s.hist || []);
    s.hist = [...(s.hist || []), k].slice(-30);
    s.rounds.push(k + c); s.anim = true;
    const r = aiResult(s);
    if (r) { s.status = r; opts.addStat('rps', s.level, r); }
    opts.save(s);
    if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
    opts.redraw();
  };
  const s = opts.stats('rps', st.level);
  const scoreBox = mk('div', 'gm-own');
  [['Siege', s.w], ['Niederlagen', s.l], ['Unentschieden', s.d]].forEach(([l, v]) => { const c = mk('div', 'gm-stat'); c.append(mk('b', null, String(v)), mk('small', null, l)); scoreBox.append(c); });
  const acts = mk('div', 'gm-acts');
  acts.append(H.btn(st.status === 'active' ? 'ghost' : 'gold', st.status === 'active' ? 'Neu starten' : 'Nochmal', () => opts.restart(st.level, st.best)));
  const bst = mk('div', 'gm-seg center');
  [[1, 'Eine Runde'], [3, 'Best of 3']].forEach(([v, t]) => bst.append(H.btn('chip' + (st.best === v ? ' on' : ''), t, () => { C.lsSet('rps_best', String(v)); opts.restart(st.level, v); })));
  const lv = mk('div', 'gm-seg center');
  opts.levels.forEach(([k, t]) => lv.append(H.btn('chip' + (st.level === k ? ' on' : ''), t, () => opts.restart(k, st.best))));
  wrap.append(top, stEl, board, acts, scoreBox, bst, lv);
}
