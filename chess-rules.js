// Schachregeln und Computer-Gegner. Reines JavaScript ohne Oberfläche (auch in Node und im Web Worker nutzbar).
// Die Datenbank (migration-14.sql, chess_move) prüft dieselben Regeln bei echten Spielen.
//
// Brett: Array mit 64 Feldern, zeilenweise von oben links: 0 = a8, 7 = h8, 56 = a1, 63 = h1.
// Figuren: 0 leer, 1 Bauer, 2 Springer, 3 Läufer, 4 Turm, 5 Dame, 6 König (Weiß); Schwarz = Typ + 6 (7–12).
// Farbe am Zug: 1 = Weiß, 2 = Schwarz (wie games.turn; Weiß ist player_x).
// Rochaderechte als Text wie in FEN ('KQkq', '-'), en passant als Zielfeld (oder -1).

export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
export const START = [
  10, 8, 9, 11, 12, 9, 8, 10,
  7, 7, 7, 7, 7, 7, 7, 7,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 1, 1, 1, 1,
  4, 2, 3, 5, 6, 3, 2, 4,
];
export const LEVELS = [['easy', 'Leicht'], ['medium', 'Mittel'], ['hard', 'Schwer']];
export const colorOf = v => !v ? 0 : v <= 6 ? 1 : 2;
export const typeOf = v => v > 6 ? v - 6 : v;
export const sqName = s => 'abcdefgh'[s & 7] + (8 - (s >> 3));
export const sqIndex = n => (8 - Number(n[1])) * 8 + 'abcdefgh'.indexOf(n[0]);
const LETTER = ['', '', 'N', 'B', 'R', 'Q', 'K'];
const PROMO = { q: QUEEN, r: ROOK, b: BISHOP, n: KNIGHT };
const PROMO_CH = ['', '', 'n', 'b', 'r', 'q'];
export const DE_LETTER = ['', '', 'S', 'L', 'T', 'D', 'K'];   // deutsche Notation (Springer, Läufer, Turm, Dame, König)

const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const RD = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const BD = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
// vorberechnete Sprungziele
const JUMP = (dirs) => Array.from({ length: 64 }, (_, s) => dirs.map(([dr, dc]) => [(s >> 3) + dr, (s & 7) + dc]).filter(([r, c]) => r >= 0 && r < 8 && c >= 0 && c < 8).map(([r, c]) => r * 8 + c));
const KN_T = JUMP(KN), KG_T = JUMP(KG);

/* ---------- Stellung ---------- */
// pos: { b, turn, castling, ep, half }  (castling als Bitmaske: 1 = K, 2 = Q, 4 = k, 8 = q)
export function castleMask(t) { let m = 0; if (t) for (const ch of t) m |= ch === 'K' ? 1 : ch === 'Q' ? 2 : ch === 'k' ? 4 : ch === 'q' ? 8 : 0; return m; }
export function castleText(m) { const t = (m & 1 ? 'K' : '') + (m & 2 ? 'Q' : '') + (m & 4 ? 'k' : '') + (m & 8 ? 'q' : ''); return t || '-'; }
export function startPos() { return { b: START.slice(), turn: 1, castling: 15, ep: -1, half: 0 }; }
// aus einer Zeile der Tabelle games
export function fromRow(g) {
  return { b: (g.board || []).map(Number), turn: g.turn === 2 ? 2 : 1, castling: castleMask(g.castling), ep: g.ep == null ? -1 : Number(g.ep), half: g.halfmove || 0 };
}
export function clonePos(p) { return { b: p.b.slice(), turn: p.turn, castling: p.castling, ep: p.ep, half: p.half }; }
export function fromFen(fen) {
  const [pl, tu, ca, ep, half] = fen.trim().split(/\s+/);
  const b = []; const map = { p: 7, n: 8, b: 9, r: 10, q: 11, k: 12, P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6 };
  for (const ch of pl.replace(/\//g, '')) { if (/\d/.test(ch)) for (let i = 0; i < +ch; i++) b.push(0); else b.push(map[ch]); }
  return { b, turn: tu === 'b' ? 2 : 1, castling: castleMask(ca), ep: ep && ep !== '-' ? sqIndex(ep) : -1, half: Number(half) || 0 };
}
export function toFen(p, fullmove = 1) {
  let s = '';
  for (let r = 0; r < 8; r++) {
    let e = 0;
    for (let c = 0; c < 8; c++) { const v = p.b[r * 8 + c]; if (!v) { e++; continue; } if (e) { s += e; e = 0; } s += 'xPNBRQKpnbrqk'[v]; }
    if (e) s += e; if (r < 7) s += '/';
  }
  return `${s} ${p.turn === 1 ? 'w' : 'b'} ${castleText(p.castling)} ${p.ep >= 0 ? sqName(p.ep) : '-'} ${p.half} ${fullmove}`;
}

// Wird Feld sq von Farbe by (1/2) angegriffen?
export function attacked(b, sq, by) {
  const off = by === 1 ? 0 : 6, r = sq >> 3, c = sq & 7;
  const pr = by === 1 ? r + 1 : r - 1;
  if (pr >= 0 && pr < 8) {
    if (c > 0 && b[pr * 8 + c - 1] === PAWN + off) return true;
    if (c < 7 && b[pr * 8 + c + 1] === PAWN + off) return true;
  }
  for (const t of KN_T[sq]) if (b[t] === KNIGHT + off) return true;
  for (const t of KG_T[sq]) if (b[t] === KING + off) return true;
  for (const [dr, dc] of RD) {
    let rr = r + dr, cc = c + dc;
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) { const v = b[rr * 8 + cc]; if (v) { if (v === ROOK + off || v === QUEEN + off) return true; break; } rr += dr; cc += dc; }
  }
  for (const [dr, dc] of BD) {
    let rr = r + dr, cc = c + dc;
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) { const v = b[rr * 8 + cc]; if (v) { if (v === BISHOP + off || v === QUEEN + off) return true; break; } rr += dr; cc += dc; }
  }
  return false;
}
export const kingSq = (b, color) => b.indexOf(color === 1 ? KING : KING + 6);
export const inCheck = p => { const k = kingSq(p.b, p.turn); return k >= 0 && attacked(p.b, k, 3 - p.turn); };

/* ---------- Züge ----------
   Zug als Zahl: from | to << 6 | promo << 12 (promo = Figurentyp 2–5 oder 0) */
export const mFrom = m => m & 63, mTo = m => (m >> 6) & 63, mPromo = m => (m >> 12) & 7;
export const mkMove = (f, t, pr = 0) => f | (t << 6) | (pr << 12);

function pseudo(p, out, capsOnly = false) {
  const b = p.b, me = p.turn, off = me === 1 ? 0 : 6, op = 3 - me;
  const enemy = v => v && (me === 1 ? v > 6 : v <= 6);
  for (let s = 0; s < 64; s++) {
    const v = b[s]; if (!v || colorOf(v) !== me) continue;
    const t = v - off, r = s >> 3, c = s & 7;
    if (t === PAWN) {
      const dir = me === 1 ? -1 : 1, last = me === 1 ? 0 : 7, startR = me === 1 ? 6 : 1;
      const r1 = r + dir;
      if (r1 < 0 || r1 > 7) continue;
      const push = (to) => { if (r1 === last) for (const pr of [QUEEN, KNIGHT, ROOK, BISHOP]) out.push(mkMove(s, to, pr)); else out.push(mkMove(s, to)); };
      if (!b[r1 * 8 + c] && (!capsOnly || r1 === last)) {
        push(r1 * 8 + c);
        if (r === startR && !b[(r + 2 * dir) * 8 + c] && !capsOnly) out.push(mkMove(s, (r + 2 * dir) * 8 + c));
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc; if (cc < 0 || cc > 7) continue;
        const to = r1 * 8 + cc;
        if (enemy(b[to])) push(to);
        else if (to === p.ep && !b[to]) out.push(mkMove(s, to));
      }
      continue;
    }
    if (t === KNIGHT || t === KING) {
      for (const to of (t === KNIGHT ? KN_T : KG_T)[s]) { const w = b[to]; if (!w ? !capsOnly : colorOf(w) === op) out.push(mkMove(s, to)); }
      if (t === KING && !capsOnly) {
        // Rochade: König und Turm auf Grundposition, Felder dazwischen leer, König steht nicht im Schach und zieht nicht über/auf bedrohte Felder
        const home = me === 1 ? 60 : 4, kBit = me === 1 ? 1 : 4, qBit = me === 1 ? 2 : 8;
        if (s === home && !attacked(b, home, op)) {
          if ((p.castling & kBit) && b[home + 3] === ROOK + off && !b[home + 1] && !b[home + 2] && !attacked(b, home + 1, op) && !attacked(b, home + 2, op)) out.push(mkMove(s, home + 2));
          if ((p.castling & qBit) && b[home - 4] === ROOK + off && !b[home - 1] && !b[home - 2] && !b[home - 3] && !attacked(b, home - 1, op) && !attacked(b, home - 2, op)) out.push(mkMove(s, home - 2));
        }
      }
      continue;
    }
    const dirs = t === ROOK ? RD : t === BISHOP ? BD : KG;
    for (const [dr, dc] of dirs) {
      let rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
        const to = rr * 8 + cc, w = b[to];
        if (!w) { if (!capsOnly) out.push(mkMove(s, to)); }
        else { if (colorOf(w) === op) out.push(mkMove(s, to)); break; }
        rr += dr; cc += dc;
      }
    }
  }
  return out;
}

const CASTLE_CLEAR = new Array(64).fill(15);
CASTLE_CLEAR[60] = 15 & ~3; CASTLE_CLEAR[63] = 15 & ~1; CASTLE_CLEAR[56] = 15 & ~2;
CASTLE_CLEAR[4] = 15 & ~12; CASTLE_CLEAR[7] = 15 & ~4; CASTLE_CLEAR[0] = 15 & ~8;

// Zug ausführen (verändert p). Gibt Daten zum Zurücknehmen zurück.
export function make(p, m) {
  const b = p.b, f = mFrom(m), t = mTo(m), pr = mPromo(m), v = b[f], typ = typeOf(v), me = p.turn;
  const u = { cap: b[t], capSq: t, castling: p.castling, ep: p.ep, half: p.half, rook: -1 };
  if (typ === PAWN && t === p.ep && !b[t]) { u.capSq = t + (me === 1 ? 8 : -8); u.cap = b[u.capSq]; b[u.capSq] = 0; }
  b[t] = pr ? pr + (me === 1 ? 0 : 6) : v; b[f] = 0;
  if (typ === KING && Math.abs(t - f) === 2) {
    const rf = t > f ? f + 3 : f - 4, rt = t > f ? f + 1 : f - 1;
    b[rt] = b[rf]; b[rf] = 0; u.rook = rf;
  }
  p.castling &= CASTLE_CLEAR[f] & CASTLE_CLEAR[t];
  p.ep = -1;
  if (typ === PAWN && Math.abs(t - f) === 16) {
    // en passant nur merken, wenn ein gegnerischer Bauer daneben steht (wie in der Datenbank)
    const c = t & 7, opP = me === 1 ? 7 : 1;
    if ((c > 0 && b[t - 1] === opP) || (c < 7 && b[t + 1] === opP)) p.ep = (f + t) >> 1;
  }
  p.half = typ === PAWN || u.cap ? 0 : p.half + 1;
  p.turn = 3 - me;
  return u;
}
export function unmake(p, m, u) {
  const b = p.b, f = mFrom(m), t = mTo(m), pr = mPromo(m);
  p.turn = 3 - p.turn;
  const me = p.turn;
  b[f] = pr ? PAWN + (me === 1 ? 0 : 6) : b[t];
  b[t] = 0;
  if (u.capSq !== t || u.cap) b[u.capSq] = u.cap;
  if (u.rook >= 0) { const rt = t > f ? f + 1 : f - 1; b[u.rook] = b[rt]; b[rt] = 0; }
  p.castling = u.castling; p.ep = u.ep; p.half = u.half;
}

// Alle legalen Züge (als Zahlen)
export function legal(p, capsOnly = false) {
  const out = [], all = pseudo(p, [], capsOnly), me = p.turn;
  for (const m of all) {
    const u = make(p, m);
    const k = kingSq(p.b, me);
    if (!attacked(p.b, k, 3 - me)) out.push(m);
    unmake(p, m, u);
  }
  return out;
}

// Ist der Zug from→to (mit Umwandlung promo 'q'/'r'/'b'/'n') erlaubt? Gibt die Zugzahl zurück oder -1.
export function findMove(p, from, to, promo) {
  const pr = promo ? PROMO[promo] || 0 : 0;
  for (const m of legal(p)) if (mFrom(m) === from && mTo(m) === to && (!mPromo(m) || mPromo(m) === (pr || QUEEN))) return m;
  return -1;
}
export const needsPromo = (p, from, to) => typeOf(p.b[from]) === PAWN && ((to >> 3) === 0 || (to >> 3) === 7);
export const uci = m => sqName(mFrom(m)) + sqName(mTo(m)) + (mPromo(m) ? PROMO_CH[mPromo(m)] : '');
export function parseUci(p, s) { if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s || '')) return -1; return findMove(p, sqIndex(s.slice(0, 2)), sqIndex(s.slice(2, 4)), s[4]); }

// Schlüssel für die Stellungswiederholung (wie in der Datenbank: Brett, Farbe, Rochaderechte, en passant)
export const posKey = p => p.b.join(',') + '|' + p.turn + castleText(p.castling) + '|' + p.ep;

// Zu wenig Material für ein Matt: K gegen K, K+Leichtfigur gegen K, nur Läufer auf gleichfarbigen Feldern
export function insufficient(b) {
  let minors = 0, bishops = [], knights = 0;
  for (let s = 0; s < 64; s++) {
    const t = typeOf(b[s]);
    if (!t || t === KING) continue;
    if (t === PAWN || t === ROOK || t === QUEEN) return false;
    minors++;
    if (t === KNIGHT) knights++; else bishops.push(((s >> 3) + (s & 7)) & 1);
  }
  if (minors <= 1) return true;
  return knights === 0 && bishops.every(x => x === bishops[0]);
}

// Kurznotation (international: N B R Q K; mit de = true deutsch: S L T D K)
export function san(p, m, de = false) {
  const b = p.b, f = mFrom(m), t = mTo(m), v = b[f], typ = typeOf(v), L = de ? DE_LETTER : LETTER;
  let s;
  if (typ === KING && Math.abs(t - f) === 2) s = t > f ? 'O-O' : 'O-O-O';
  else {
    const cap = !!b[t] || (typ === PAWN && t === p.ep);
    if (typ === PAWN) s = (cap ? 'abcdefgh'[f & 7] + 'x' : '') + sqName(t) + (mPromo(m) ? '=' + L[mPromo(m)] : '');
    else {
      const others = legal(p).filter(x => x !== m && mTo(x) === t && b[mFrom(x)] === v && mFrom(x) !== f);
      let dis = '';
      if (others.length) {
        const sameFile = others.some(x => (mFrom(x) & 7) === (f & 7)), sameRank = others.some(x => (mFrom(x) >> 3) === (f >> 3));
        dis = !sameFile ? 'abcdefgh'[f & 7] : !sameRank ? String(8 - (f >> 3)) : sqName(f);
      }
      s = L[typ] + dis + (cap ? 'x' : '') + sqName(t);
    }
  }
  const q = clonePos(p); make(q, m);
  if (inCheck(q)) s += legal(q).length ? '+' : '#';
  return s;
}

// Ergebnis der Stellung p (nach einem Zug). keys = Stellungsschlüssel seit dem letzten Bauernzug/Schlagen (inkl. aktueller).
// { status: 'active'|'won'|'draw', reason, check }
export function outcome(p, keys = []) {
  const check = inCheck(p), moves = legal(p).length;
  if (!moves) return check ? { status: 'won', reason: 'checkmate', check } : { status: 'draw', reason: 'stalemate', check };
  if (insufficient(p.b)) return { status: 'draw', reason: 'material', check };
  const k = posKey(p);
  if (keys.filter(x => x === k).length >= 3) return { status: 'draw', reason: 'repetition', check };
  if (p.half >= 100) return { status: 'draw', reason: 'fifty', check };
  return { status: 'active', reason: null, check };
}
export const REASON = {
  checkmate: 'Schachmatt', stalemate: 'Patt', material: 'Zu wenig Material', repetition: 'Dreifache Wiederholung',
  fifty: '50-Züge-Regel', agreed: 'Remis vereinbart', resign: 'Aufgabe', timeout: 'Zeit abgelaufen',
};

// Partie aus der Zugliste (UCI) nachspielen: Stellung, Notation, geschlagene Figuren, Wiederholungs-Schlüssel
export function replay(history = []) {
  const p = startPos(), sans = [], captured = { 1: [], 2: [] };   // captured[1] = von Weiß geschlagene (schwarze) Figuren
  let keys = [posKey(p)], last = null;
  for (const u of history) {
    const m = parseUci(p, u);
    if (m < 0) break;
    sans.push(san(p, m, true));
    const before = p.b.slice(), me = p.turn;
    const un = make(p, m);
    if (un.cap) captured[me].push(un.cap);
    keys = p.half === 0 ? [posKey(p)] : [...keys, posKey(p)];
    last = { from: mFrom(m), to: mTo(m), before };
  }
  return { pos: p, sans, captured, keys, last };
}

/* ---------- Computer-Gegner ---------- */
const VAL = [0, 100, 320, 330, 500, 900, 0];
// Feldtabellen aus Sicht von Weiß (Index 0 = a8), nach Tomasz Michniewski
const PST = [null,
  [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
];
const KING_END = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];

// Bewertung aus Sicht der Farbe am Zug (Centipawns)
export function evaluate(p) {
  const b = p.b;
  let s = 0, heavy = 0;
  for (let i = 0; i < 64; i++) { const t = typeOf(b[i]); if (t === QUEEN) heavy += 2; else if (t === ROOK || t === BISHOP || t === KNIGHT) heavy += 1; }
  const endgame = heavy <= 5;
  for (let i = 0; i < 64; i++) {
    const v = b[i]; if (!v) continue;
    const t = typeOf(v), white = v <= 6, idx = white ? i : i ^ 56;
    const val = VAL[t] + (t === KING && endgame ? KING_END[idx] : PST[t][idx]);
    s += white ? val : -val;
  }
  return p.turn === 1 ? s : -s;
}

const MATE = 100000;

// ---------- Stellungs-Hash (Zobrist, zwei 32-Bit-Hälften → eine Zahl) für Wiederholungen und die Transpositionstabelle ----------
const ZB = (() => {
  let x = 0x9e3779b9 | 0;
  const r = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x | 0; };
  const t = new Int32Array((13 * 64 + 1 + 16 + 65) * 2);
  for (let i = 0; i < t.length; i++) t[i] = r();
  return t;
})();
const Z_TURN = 13 * 64, Z_CAS = Z_TURN + 1, Z_EP = Z_CAS + 16;
export function hashPos(p) {
  let a = 0, c = 0;
  const b = p.b;
  for (let s = 0; s < 64; s++) { const v = b[s]; if (v) { const i = (v * 64 + s) * 2; a ^= ZB[i]; c ^= ZB[i + 1]; } }
  if (p.turn === 2) { a ^= ZB[Z_TURN * 2]; c ^= ZB[Z_TURN * 2 + 1]; }
  const ci = (Z_CAS + p.castling) * 2; a ^= ZB[ci]; c ^= ZB[ci + 1];
  const ei = (Z_EP + (p.ep + 1)) * 2; a ^= ZB[ei]; c ^= ZB[ei + 1];
  return (a >>> 0) * 2097152 + ((c >>> 0) & 0x1fffff);
}
// Schlüssel (posKey-Text) → Hash, für die Wiederholungen aus der Partie
function hashKey(k) {
  const [bs, tc, ep] = k.split('|');
  return hashPos({ b: bs.split(',').map(Number), turn: Number(tc[0]), castling: castleMask(tc.slice(1).replace('-', '')), ep: Number(ep) });
}

function order(p, moves, S, ply, ttMove) {
  const b = p.b, k = S && S.killers[ply], h = S && S.hh;
  const sc = m => {
    if (m === ttMove) return 1e9;
    const cap = b[mTo(m)]; let v = 0;
    if (cap) v += 1e6 + 10 * VAL[typeOf(cap)] - VAL[typeOf(b[mFrom(m)])];
    if (mPromo(m)) v += 9e5 + VAL[mPromo(m)];
    if (!v && k) { if (k[0] === m) v = 8e5; else if (k[1] === m) v = 7e5; }
    if (!v && h) v = h[m & 4095] || 0;
    return v;
  };
  return moves.map(m => [sc(m), m]).sort((a, c) => c[0] - a[0]).map(x => x[1]);
}
function quiesce(p, alpha, beta, S, qd) {
  S.nodes++;
  const stand = evaluate(p);
  if (stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  if (qd <= 0) return stand;
  for (const m of order(p, legal(p, true))) {
    // aussichtslose Schlagzüge überspringen (Delta-Pruning)
    if (!mPromo(m) && stand + VAL[typeOf(p.b[mTo(m)])] + 200 < alpha) continue;
    const u = make(p, m);
    const v = -quiesce(p, -beta, -alpha, S, qd - 1);
    unmake(p, m, u);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}
const hasPieces = (p) => { const off = p.turn === 1 ? 0 : 6; for (let s = 0; s < 64; s++) { const v = p.b[s] - off; if (v >= KNIGHT && v <= QUEEN) return true; } return false; };
function search(p, depth, alpha, beta, ply, S, nullOk = true) {
  if ((++S.nodes & 1023) === 0 && Date.now() > S.deadline) S.stop = true;
  if (S.stop) return 0;
  const hash = hashPos(p);
  if (ply > 0) {
    if (p.half >= 100) return 0;
    if (S.hist.includes(hash)) return 0;   // Wiederholung = Remis
  }
  const chk = inCheck(p);
  if (chk && ply < 40) depth++;            // Schach: eine Stufe weiter rechnen
  if (depth <= 0) return S.quiesce ? quiesce(p, alpha, beta, S, 6) : evaluate(p);
  const e = S.tt.get(hash);
  if (e && ply > 0 && e.d >= depth && Math.abs(e.v) < MATE - 1000) {
    if (e.f === 0) return e.v;
    if (e.f === 1 && e.v >= beta) return e.v;
    if (e.f === 2 && e.v <= alpha) return e.v;
  }
  const moves = legal(p);
  if (!moves.length) return chk ? -MATE + ply : 0;
  // Null-Zug: selbst wenn ich aussetze, steht es noch ≥ beta → abschneiden
  if (nullOk && !chk && ply > 0 && depth >= 3 && S.nullMove && hasPieces(p) && evaluate(p) >= beta) {
    const ep = p.ep; p.ep = -1; p.turn = 3 - p.turn;
    const v = -search(p, depth - 3, -beta, -beta + 1, ply + 1, S, false);
    p.turn = 3 - p.turn; p.ep = ep;
    if (S.stop) return 0;
    if (v >= beta && Math.abs(v) < MATE - 1000) return beta;
  }
  const a0 = alpha;
  let best = -Infinity, bestM = 0;
  S.hist.push(hash);
  const ord = order(p, moves, S, ply, ply === 0 && S.pv >= 0 ? S.pv : e ? e.m : -1);
  for (const m of ord) {
    // an der Wurzel das Fenster um „noise“ weiter lassen, damit alle fast gleich guten Züge einen genauen Wert bekommen
    const a = ply === 0 && best > -Infinity ? Math.max(alpha, best) - S.noise - 1 : alpha;
    const quiet = !p.b[mTo(m)] && !mPromo(m);
    const u = make(p, m);
    const v = -search(p, depth - 1, -beta, -a, ply + 1, S);
    unmake(p, m, u);
    if (S.stop) break;
    if (ply === 0) S.scores.set(m, v);
    if (v > best) { best = v; bestM = m; }
    if (v > alpha) alpha = v;
    if (alpha >= beta) {
      if (quiet) {
        const k = S.killers[ply] || (S.killers[ply] = [0, 0]);
        if (k[0] !== m) { k[1] = k[0]; k[0] = m; }
        S.hh[m & 4095] += depth * depth;
      }
      break;
    }
  }
  S.hist.pop();
  if (!S.stop) {
    if (S.tt.size > 300000) S.tt.clear();
    S.tt.set(hash, { d: depth, v: best, f: best <= a0 ? 2 : best >= beta ? 1 : 0, m: bestM });
  }
  return best;
}
function newSearch(ms, keys, noise, opts = {}) {
  // hist = Pfad aus Stellungs-Hashes (Partie bis vor der aktuellen Stellung + Suchpfad) für Remis durch Wiederholung,
  // hh = Verlaufs-Heuristik für die Zugreihenfolge, killers = Killerzüge je Tiefe, tt = Transpositionstabelle
  return { nodes: 0, deadline: Date.now() + ms, stop: false, quiesce: opts.quiesce !== false, scores: new Map(), pv: -1, noise,
           tt: new Map(), killers: [], nullMove: opts.nullMove !== false, hist: keys.slice(0, -1).map(hashKey), hh: new Int32Array(4096) };
}
// Iterative Vertiefung. Gibt { scores: Map(Zug → Wert), best, score, depth } zurück.
function deepen(p, S, maxDepth) {
  let scores = null, best = -1, bestV = -Infinity, depth = 0;
  for (let d = 1; d <= maxDepth; d++) {
    S.scores = new Map(); S.stop = false;
    search(p, d, -Infinity, Infinity, 0, S);
    if (S.stop && scores) break;          // abgebrochene Tiefe verwerfen
    scores = S.scores; depth = d;
    bestV = -Infinity; for (const [m, v] of scores) if (v > bestV) { bestV = v; best = m; }
    S.pv = best;
    if (Math.abs(bestV) > MATE - 100) break;   // Matt gefunden
    if (Date.now() > S.deadline) break;
  }
  return { scores, best, score: bestV, depth };
}

// Computer-Gegner (migration-frei, läuft im Web Worker). Stufen: ältere Namen easy/medium/hard und die Computer b1–b8.
// depth = höchste Suchtiefe, ms = Bedenkzeit, noise = Spielraum in Centipawns (zufällig unter fast gleich guten Zügen),
// blunder = Anteil zufälliger Züge, hang = Anteil Züge, bei denen nur 1 Zug tief gerechnet wird (übersieht Drohungen)
export const BOT_CFG = {
  b1: { depth: 1, ms: 200, noise: 300, blunder: 0.35, hang: 0.5, quiesce: false },
  b2: { depth: 1, ms: 300, noise: 160, blunder: 0.15, hang: 0.35 },
  b3: { depth: 2, ms: 500, noise: 90, blunder: 0.07, hang: 0.2 },
  b4: { depth: 3, ms: 900, noise: 45, blunder: 0.03, hang: 0.08 },
  b5: { depth: 4, ms: 1300, noise: 22, blunder: 0, hang: 0.03 },
  b6: { depth: 6, ms: 1800, noise: 10, blunder: 0, hang: 0 },
  b7: { depth: 8, ms: 2600, noise: 4, blunder: 0, hang: 0 },
  b8: { depth: 30, ms: 4000, noise: 0, blunder: 0, hang: 0 },
};
const OLD_LEVEL = { easy: 'b2', medium: 'b4', hard: 'b7' };
export const botCfg = level => BOT_CFG[level] || BOT_CFG[OLD_LEVEL[level]] || BOT_CFG.b4;

// Zug des Computers. keys = bisherige Stellungsschlüssel (für Remis durch Wiederholung). Gibt einen UCI-Zug zurück oder null.
export function aiMove(pos, level = 'medium', keys = []) {
  const p = clonePos(pos), moves = legal(p);
  if (!moves.length) return null;
  const rnd = a => a[Math.floor(Math.random() * a.length)];
  const cfg = botCfg(level);
  if (cfg.blunder && Math.random() < cfg.blunder) return uci(rnd(moves));
  const shallow = cfg.hang && Math.random() < cfg.hang;
  const S = newSearch(cfg.ms, keys, cfg.noise, { quiesce: cfg.quiesce !== false && !shallow, nullMove: cfg.depth >= 4 });
  const r = deepen(p, S, shallow ? 1 : cfg.depth);
  const list = [...r.scores.entries()];
  const top = Math.max(...list.map(x => x[1]));
  // Matt nie verschenken: bei einem gefundenen Matt immer den Mattzug
  const noise = top > MATE - 100 ? 0 : cfg.noise;
  const good = list.filter(x => x[1] >= top - noise).map(x => x[0]);
  return uci(rnd(good.length ? good : moves));
}

// Bewertung einer Stellung für Tipp und Analyse. Gibt { best: UCI | null, score, mate, depth } zurück.
// score in Centipawns aus Sicht von Weiß; mate = Züge bis Matt (positiv: Weiß setzt matt), sonst null.
export function analyse(pos, keys = [], ms = 400, maxDepth = 30) {
  const p = clonePos(pos), moves = legal(p);
  const side = p.turn === 1 ? 1 : -1;
  if (!moves.length) {
    const mated = inCheck(p);
    return { best: null, score: mated ? -side * MATE : 0, mate: mated ? 0 : null, depth: 0, over: true };
  }
  const S = newSearch(ms, keys, 0);
  const r = deepen(p, S, maxDepth);
  let mate = null;
  if (Math.abs(r.score) > MATE - 1000) { const plies = MATE - Math.abs(r.score); mate = Math.sign(r.score) * side * Math.ceil(plies / 2); }
  return { best: r.best >= 0 ? uci(r.best) : null, score: side * r.score, mate, depth: r.depth };
}
// Gewinnchance (0–100) für Weiß aus Centipawns (Formel wie bei Lichess)
export const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1);
