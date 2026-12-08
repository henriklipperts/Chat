// Tab „Rangliste“: Tagessieger, Wochensieger und All-Time-Sieger in allen Kategorien.
// Alles kommt mit EINER Abfrage (rank_board, migration-26.sql). Die Datenbank merkt sich das Ergebnis 60 Sekunden,
// die App ebenfalls (und zeigt beim Öffnen sofort den letzten Stand aus localStorage, während sie neu lädt).
// Kategorien liefert die Datenbank samt Titel, Symbol und Einheit: Eine neue Kategorie braucht hier keine Änderung.
//
// Eine Kategorie: { k, t: Titel, e: Emoji, unit, sub: Name der Zusatzzahl (z. B. Siege), f: n | sec | elo,
//                   rows: [[user_id, heute, woche, gesamt, zusatz_heute, zusatz_woche, zusatz_gesamt], …] }

let C = null, root = null;
const LS_KEY = 'rank-v1', TTL = 60e3;
const PERS = [['d', 'Heute'], ['w', 'Woche'], ['a', 'Gesamt']];
const R = { per: 'd', data: null, at: 0, err: null, loading: null, open: new Set(), posters: new Map() };

let cssP = null;
function loadCss() {
  cssP ||= new Promise(res => {
    if (document.querySelector('link[href="rank.css"]')) return res();
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'rank.css';
    l.onload = l.onerror = () => res(); document.head.append(l);
    setTimeout(res, 3000);
  });
  return cssP;
}

export async function show(ctx, el) {
  C = ctx; root = el;
  await loadCss();
  if (!root.dataset.ready) build();
  if (!R.data) {
    try { const c = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); if (c && c.me === C.me.id) { R.data = c.data; R.at = 0; } } catch {}
  }
  draw();
  if (Date.now() - R.at > TTL) load();
}
export function refresh() { R.at = 0; if (root?.classList.contains('on')) load(); }
// Kronen der letzten Woche wurden geladen (app.js): neu zeichnen
export function redraw() { if (root && R.data) draw(); }

function build() {
  root.dataset.ready = '1';
  const per = C.lsGet('rank_per'); if (PERS.some(p => p[0] === per)) R.per = per;
  const head = C.mk('div', 'side-head rk-head');
  head.append(C.mk('h1', 'side-title', 'Rangliste'));
  const rb = C.iconBtn('refresh', 'Neu laden', () => { R.at = 0; load(true); });
  rb.classList.add('rk-reload');
  head.append(rb);
  const seg = C.mk('div', 'rk-seg'); seg.setAttribute('role', 'tablist'); seg.setAttribute('aria-label', 'Zeitraum');
  PERS.forEach(([k, t]) => {
    const b = C.mk('button', null, t); b.type = 'button'; b.dataset.p = k; b.setAttribute('role', 'tab');
    b.onclick = () => { R.per = k; C.lsSet('rank_per', k); draw(); root.querySelector('.rk-scroll').scrollTop = 0; };
    seg.append(b);
  });
  const segWrap = C.mk('div', 'rk-segwrap'); segWrap.append(seg);
  root.append(head, segWrap, C.mk('div', 'rk-scroll'));
}

async function load(manual) {
  if (R.loading) return R.loading;
  root?.classList.add('rk-busy');
  R.loading = (async () => {
    const [{ data, error }] = await Promise.all([C.sb.rpc('rank_board'), C.allUsers().catch(() => null)]);
    if (error) { R.err = error; if (manual) C.toast('Rangliste konnte nicht geladen werden'); }
    else {
      R.err = null; R.data = data; R.at = Date.now();
      try { localStorage.setItem(LS_KEY, JSON.stringify({ me: C.me.id, data })); } catch {}
      // fehlende Profile (z. B. neue Mitglieder) nachladen
      const ids = new Set();
      (data?.cats || []).forEach(c => c.rows.forEach(r => ids.add(r[0])));
      Object.values(data?.vids || {}).forEach(l => l.forEach(v => ids.add(v.u)));
      const miss = [...ids].filter(id => id && !C.users.has(id));
      if (miss.length) await Promise.all(miss.map(id => C.userOf(id).catch(() => null)));
    }
  })().finally(() => { R.loading = null; root?.classList.remove('rk-busy'); draw(); });
  return R.loading;
}

/* ---------- Anzeige ---------- */
const idx = p => ({ d: 1, w: 2, a: 3 })[p];
const nameOf = id => C.users.get(id)?.username || '…';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function fmt(cat, v, per) {
  if (cat.f === 'sec') {
    const m = Math.floor(v / 60);
    if (m < 60) return m < 1 && v > 0 ? '< 1 Min.' : `${m} Min.`;
    return `${Math.floor(m / 60)} Std. ${m % 60} Min.`;
  }
  if (cat.f === 'elo') return per === 'a' ? `${v} Elo` : `${v > 0 ? '+' : ''}${v} Elo`;
  return `${v.toLocaleString('de-DE')} ${v === 1 ? ONE[cat.unit] || cat.unit : cat.unit}`;
}
const subText = (cat, x, per) => {
  if (!cat.sub || x == null) return '';
  if (cat.sub === 'Siege') return plural(x, 'Sieg', 'Siege');
  if (cat.sub === 'Partien') return plural(x, 'Partie', 'Partien');
  if (cat.sub === 'Runden') return plural(x, 'Runde', 'Runden');
  return `${x} ${cat.sub}`;
};

// Rangliste einer Kategorie für den Zeitraum: nur wer etwas hat (Elo gesamt: alle mit Partien; Elo heute/woche: wer gespielt hat)
function ranked(cat, per) {
  const i = idx(per);
  const rows = cat.rows.map(r => ({ id: r[0], v: Number(r[i]) || 0, x: r[i + 3] == null ? null : Number(r[i + 3]) }))
    .filter(r => cat.f === 'elo' ? (per === 'a' || r.x > 0) : r.v > 0)
    .sort((a, b) => b.v - a.v || (b.x ?? 0) - (a.x ?? 0) || nameOf(a.id).localeCompare(nameOf(b.id), 'de'));
  let rank = 0, prev = null;
  rows.forEach((r, n) => { const key = r.v + '/' + (r.x ?? ''); if (key !== prev) rank = n + 1; prev = key; r.rank = rank; });
  return rows;
}

function draw() {
  if (!root) return;
  root.querySelectorAll('.rk-seg button').forEach(b => { const on = b.dataset.p === R.per; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  const sc = root.querySelector('.rk-scroll');
  const keep = sc.scrollTop;
  sc.replaceChildren();
  const wrap = C.mk('div', 'rk-wrap'); sc.append(wrap);
  if (!R.data) {
    if (R.err) {
      const missing = /rank_board|function|schema cache/i.test(R.err.message || '');
      const p = C.mk('div', 'rk-empty');
      p.append(C.mk('p', null, missing ? 'Die Rangliste ist noch nicht eingerichtet (migration-26.sql fehlt).' : 'Rangliste konnte nicht geladen werden.'));
      const b = C.mk('button', 'ghost', 'Nochmal versuchen'); b.type = 'button'; b.onclick = () => load(true); p.append(b);
      wrap.append(p);
    } else wrap.append(C.mk('p', 'rk-empty', 'Lade Rangliste…'));
    return;
  }
  const per = R.per, cats = R.data.cats || [];
  wrap.append(winners(cats, per));
  if (per === 'w') { const lw = lastWeek(); if (lw) wrap.append(lw); }
  wrap.append(videoCard(per));
  cats.forEach(c => wrap.append(catCard(c, per)));
  const at = R.at ? new Date(R.at) : null;
  wrap.append(C.mk('p', 'rk-foot', (per === 'd' ? 'Heute = seit 0 Uhr. ' : per === 'w' ? 'Woche = seit Montag 0 Uhr. ' : '') +
    'Alle Mitglieder sehen alle Ranglisten. Spiele: Sieg 3 Punkte, Unentschieden 1 Punkt. Snake: bester Lauf im Zeitraum.' +
    (C.crowns?.()?.w ? ' Wer am Sonntag um Mitternacht vorne liegt, ist Wochensieger: Krone am Profilbild für eine Woche, Abzeichen und eigenes Profil-Banner.' : '') + (at ? ` Stand: ${at.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr.` : '')));
  sc.scrollTop = keep;
}

// Sieger-Banner: wer in jeder Kategorie vorne liegt
function winners(cats, per) {
  const box = C.mk('section', 'rk-win');
  const h = C.mk('div', 'rk-win-h');
  h.append(C.mk('span', 'rk-crown', '👑'), C.mk('h2', null, per === 'd' ? 'Tagessieger' : per === 'w' ? 'Wochensieger' : 'All-Time-Sieger'));
  box.append(h);
  const row = C.mk('div', 'rk-win-row');
  let any = false;
  cats.forEach(c => {
    const rows = ranked(c, per);
    if (!rows.length || (c.f === 'elo' && per !== 'a' && rows[0].v <= 0)) return;
    const top = rows.filter(r => r.rank === 1);
    any = true;
    const b = C.mk('button', 'rk-wc' + (top.some(r => r.id === C.me.id) ? ' me' : '')); b.type = 'button';
    b.onclick = () => { R.open.add(c.k); draw(); root.querySelector(`.rk-cat[data-k="${c.k}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
    const av = C.mk('div', 'rk-wc-av');
    top.slice(0, 3).forEach(r => av.append(C.avatar(C.users.get(r.id), 'sm')));
    b.append(C.mk('span', 'rk-wc-cat', `${c.e} ${c.t}`), av,
      C.mk('b', 'rk-wc-name', top.length > 3 ? `${top.length} gleichauf` : top.map(r => nameOf(r.id)).join(' & ')),
      C.mk('small', null, fmt(c, top[0].v, per)));
    row.append(b);
  });
  if (!any) box.append(C.mk('p', 'rk-none', per === 'd' ? 'Heute hat noch niemand gepunktet. Schreib, spiel oder ruf an!' : 'Noch keine Sieger.'));
  else box.append(row);
  return box;
}

// Sieger der letzten Woche (migration-32.sql, kommt mit den Kronen aus app.js)
function lastWeek() {
  const cr = C.crowns?.(); const list = cr?.list || [];
  if (!cr?.w) return null;
  const box = C.mk('section', 'rk-sec rk-last');
  const h = C.mk('div', 'rk-sech');
  const from = new Date(cr.w + 'T12:00:00Z'), to = new Date(from.getTime() + 6 * 864e5);
  const d = (x, o) => x.toLocaleDateString('de-DE', { ...o, timeZone: 'UTC' });
  h.append(C.mk('h2', null, '👑 Sieger letzte Woche'), C.mk('span', 'rk-mine', `${d(from, { day: 'numeric', month: 'short' })} – ${d(to, { day: 'numeric', month: 'short' })}`));
  box.append(h);
  if (!list.length) { box.append(C.mk('p', 'rk-none', 'Letzte Woche hat niemand gepunktet.')); return box; }
  const ol = C.mk('ol', 'rk-list rk-lw');
  list.forEach(c => {
    const ids = c.u || [];
    const li = C.mk('li', 'rk-row' + (ids.includes(C.me.id) ? ' me' : ''));
    li.tabIndex = 0; li.setAttribute('role', 'button');
    const open = () => C.openProfile(ids.includes(C.me.id) ? C.me.id : ids[0]);
    li.onclick = open; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    li.append(C.mk('span', 'rk-rk medal', c.e || '🏅'));
    const av = C.mk('div', 'rk-lwav'); ids.slice(0, 3).forEach(id => av.append(C.avatar(C.users.get(id), 'sm')));
    const t = C.mk('div', 'rk-nm');
    t.append(C.mk('b', null, ids.length > 3 ? `${ids.length} gleichauf` : ids.map(id => nameOf(id) + (id === C.me.id ? ' (du)' : '')).join(' & ')), C.mk('small', null, c.t));
    const val = Number(c.val) || 0;
    li.append(av, t, C.mk('span', 'rk-val', fmt({ f: c.f || 'n', unit: c.unit || '' }, c.f === 'sec' ? val : Math.round(val), 'w')));
    ol.append(li);
  });
  box.append(ol);
  return box;
}

// Video des Tages / der Woche / All-Time
function videoCard(per) {
  const list = R.data.vids?.[per] || [];
  const box = C.mk('section', 'rk-sec rk-vid');
  const h = C.mk('div', 'rk-sech');
  h.append(C.mk('h2', null, `🎬 ${per === 'd' ? 'Video des Tages' : per === 'w' ? 'Video der Woche' : 'All-Time-Video'}`));
  box.append(h);
  if (!list.length) { box.append(C.mk('p', 'rk-none', per === 'd' ? 'Heute hat noch kein Video ein Like bekommen.' : per === 'w' ? 'Diese Woche hat noch kein Video ein Like bekommen.' : 'Noch keine Likes auf Videos.')); return box; }
  const [top, ...rest] = list;
  const hero = C.mk('button', 'rk-vhero'); hero.type = 'button'; hero.onclick = () => openVideo(top.id);
  hero.setAttribute('aria-label', `Video von ${nameOf(top.u)} öffnen`);
  const th = C.mk('div', 'rk-vthumb'); poster(th, top);
  th.append(C.mk('span', 'rk-vplay', '▶'));
  const info = C.mk('div', 'rk-vinfo');
  const who = C.mk('div', 'rk-vwho'); who.append(C.avatar(C.users.get(top.u), 'sm'), C.mk('b', null, nameOf(top.u)));
  info.append(C.mk('span', 'rk-badge', '🏆 Platz 1'), who);
  if (top.desc) info.append(C.mk('p', 'rk-vdesc', top.desc));
  info.append(C.mk('span', 'rk-vlikes', `❤️ ${plural(top.n, 'Like', 'Likes')}${per !== 'a' ? (per === 'd' ? ' heute' : ' diese Woche') : ''}`));
  hero.append(th, info);
  const body = C.mk('div', 'rk-vbody'); body.append(hero); box.append(body);
  if (rest.length) {
    const ol = C.mk('div', 'rk-vrest');
    rest.forEach((v, i) => {
      const b = C.mk('button', 'rk-vsmall'); b.type = 'button'; b.onclick = () => openVideo(v.id);
      const t = C.mk('div', 'rk-vthumb sm'); poster(t, v); t.append(C.mk('span', 'rk-vnum', String(i + 2)));
      b.append(t, C.mk('small', null, `${nameOf(v.u)} · ❤️ ${v.n}`));
      ol.append(b);
    });
    body.append(ol);
  }
  return box;
}
function openVideo(id) { location.hash = 'video=' + id; }
// Vorschaubild: Link-Videos haben eine Bild-Adresse, hochgeladene ein Bild im Speicher (kurz gültiger Link, gemerkt)
function poster(el, v) {
  if (v.thumb && /^https:\/\//.test(v.thumb)) { el.style.backgroundImage = `url("${v.thumb}")`; return; }
  if (!v.poster) return;
  const c = R.posters.get(v.poster);
  if (c && c.exp > Date.now()) { el.style.backgroundImage = `url("${c.url}")`; return; }
  C.sb.storage.from('videos').createSignedUrl(v.poster, 3600).then(({ data }) => {
    if (!data?.signedUrl) return;
    R.posters.set(v.poster, { url: data.signedUrl, exp: Date.now() + 3300e3 });
    el.style.backgroundImage = `url("${data.signedUrl}")`;
  }, () => {});
}

const ONE = { Nachrichten: 'Nachricht', Likes: 'Like', 'Pkt.': 'Pkt.' };
const MEDALS = ['🥇', '🥈', '🥉'];
const SHOW = 5;
function catCard(c, per) {
  const rows = ranked(c, per);
  const box = C.mk('section', 'rk-sec rk-cat'); box.dataset.k = c.k;
  const h = C.mk('div', 'rk-sech');
  h.append(C.mk('h2', null, `${c.e} ${c.t}`));
  const mine = rows.find(r => r.id === C.me.id);
  if (mine) h.append(C.mk('span', 'rk-mine', `Du: Platz ${mine.rank}`));
  box.append(h);
  if (!rows.length) box.append(C.mk('p', 'rk-none', per === 'd' ? 'Heute noch niemand.' : per === 'w' ? 'Diese Woche noch niemand.' : 'Noch niemand.'));
  const open = R.open.has(c.k);
  const list = C.mk('ol', 'rk-list');
  (open ? rows : rows.slice(0, SHOW)).forEach(r => list.append(rowEl(c, r, per)));
  // eigene Zeile immer zeigen, auch wenn sie weiter unten steht
  if (!open && mine && mine.rank > SHOW && !rows.slice(0, SHOW).includes(mine)) { list.append(C.mk('li', 'rk-gap', '…')); list.append(rowEl(c, mine, per)); }
  if (rows.length) box.append(list);
  // Wer noch nicht dabei ist (alle Mitglieder sichtbar)
  const inIds = new Set(rows.map(r => r.id));
  const zero = allIds().filter(id => !inIds.has(id));
  const more = rows.length - SHOW;
  if (more > 0 || zero.length) {
    const b = C.mk('button', 'rk-more'); b.type = 'button';
    b.textContent = open ? 'Weniger anzeigen' : more > 0 ? `Alle anzeigen (${rows.length + zero.length})` : `Alle Mitglieder anzeigen (+${zero.length})`;
    b.onclick = () => { open ? R.open.delete(c.k) : R.open.add(c.k); draw(); };
    if (open && zero.length) {
      const z = C.mk('div', 'rk-zero');
      z.append(C.mk('small', null, `Noch ohne ${c.f === 'elo' && per !== 'a' ? 'Partie' : c.unit} ${per === 'd' ? 'heute' : per === 'w' ? 'diese Woche' : ''}:`.replace(/ :$/, ':')));
      const names = C.mk('div', 'rk-znames');
      zero.sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'de')).forEach(id => {
        const n = C.mk('button', 'rk-zn' + (id === C.me.id ? ' me' : ''), nameOf(id)); n.type = 'button'; n.onclick = () => C.openProfile(id); names.append(n);
      });
      z.append(names); box.append(z);
    }
    box.append(b);
  }
  return box;
}
function rowEl(c, r, per) {
  const li = C.mk('li', 'rk-row' + (r.id === C.me.id ? ' me' : '') + (r.rank === 1 ? ' first' : ''));
  li.tabIndex = 0; li.setAttribute('role', 'button');
  li.onclick = () => C.openProfile(r.id);
  li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); C.openProfile(r.id); } };
  li.append(C.mk('span', 'rk-rk' + (r.rank <= 3 ? ' medal' : ''), r.rank <= 3 ? MEDALS[r.rank - 1] : String(r.rank)));
  li.append(C.avatar(C.users.get(r.id), 'sm'));
  const t = C.mk('div', 'rk-nm');
  t.append(C.mk('b', null, nameOf(r.id) + (r.id === C.me.id ? ' (du)' : '')));
  const st = subText(c, r.x, per); if (st) t.append(C.mk('small', null, st));
  li.append(t, C.mk('span', 'rk-val' + (c.f === 'elo' && per !== 'a' ? (r.v > 0 ? ' up' : r.v < 0 ? ' down' : '') : ''), fmt(c, r.v, per)));
  return li;
}
// alle Mitglieder (ohne Gesperrte), inklusive mir
function allIds() {
  const ids = new Set(C.allIds() || []); ids.add(C.me.id);
  return [...ids].filter(id => !C.users.get(id)?.banned_at);
}
