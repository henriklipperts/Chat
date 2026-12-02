// Spielregeln und Computer-Gegner. Reines JavaScript ohne Oberfläche (auch in Node testbar).
// Die Datenbank (migration-13.sql, game_spec/game_line/game_move) prüft dieselben Regeln bei echten Spielen.
// Neues „n in einer Reihe“-Spiel: Eintrag in SPECS + in game_spec() der Datenbank.

export const SPECS = {
  ttt: { kind: 'ttt', title: 'Tic Tac Toe', rows: 3, cols: 3, need: 3, gravity: false, short: 'TTT' },
  c4:  { kind: 'c4',  title: 'Vier gewinnt', rows: 6, cols: 7, need: 4, gravity: true,  short: '4G' },
};
export const LEVELS = [['easy', 'Leicht'], ['medium', 'Mittel'], ['hard', 'Schwer']];

export const emptyBoard = spec => new Array(spec.rows * spec.cols).fill(0);

// Feld, auf dem ein Zug landet (Vier gewinnt: Zug = Spalte, der Stein fällt nach unten), sonst -1
export function landing(spec, board, move) {
  if (!Number.isInteger(move)) return -1;
  if (spec.gravity) {
    if (move < 0 || move >= spec.cols) return -1;
    for (let r = spec.rows - 1; r >= 0; r--) if (!board[r * spec.cols + move]) return r * spec.cols + move;
    return -1;
  }
  return move >= 0 && move < board.length && !board[move] ? move : -1;
}
export function legalMoves(spec, board) {
  const n = spec.gravity ? spec.cols : board.length, out = [];
  for (let m = 0; m < n; m++) if (landing(spec, board, m) >= 0) out.push(m);
  return out;
}

const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
// Gewinnreihe durch Feld idx für Stein pc (oder null)
export function lineThrough(spec, board, idx, pc) {
  const { rows, cols, need } = spec, r0 = Math.floor(idx / cols), c0 = idx % cols;
  for (const [dr, dc] of DIRS) {
    const line = [idx];
    for (const s of [1, -1]) {
      for (let k = 1; k < need; k++) {
        const r = r0 + dr * k * s, c = c0 + dc * k * s;
        if (r < 0 || r >= rows || c < 0 || c >= cols || board[r * cols + c] !== pc) break;
        line.push(r * cols + c);
      }
    }
    if (line.length >= need) return line.sort((a, b) => a - b).slice(0, need);
  }
  return null;
}
// Irgendeine Gewinnreihe für pc auf dem Brett
export function findLine(spec, board, pc) {
  for (let i = 0; i < board.length; i++) if (board[i] === pc) { const l = lineThrough(spec, board, i, pc); if (l) return l; }
  return null;
}
// Ergebnis nach einem Zug auf Feld idx: { status: 'won'|'draw'|'active', line }
export function result(spec, board, idx, pc) {
  const line = lineThrough(spec, board, idx, pc);
  if (line) return { status: 'won', line };
  return { status: board.includes(0) ? 'active' : 'draw', line: null };
}

/* ---------- Computer-Gegner ---------- */
const pick = a => a[Math.floor(Math.random() * a.length)];

// Zug, mit dem pc sofort gewinnt (oder -1)
function winningMove(spec, board, pc) {
  for (const m of legalMoves(spec, board)) {
    const i = landing(spec, board, m); board[i] = pc;
    const w = lineThrough(spec, board, i, pc); board[i] = 0;
    if (w) return m;
  }
  return -1;
}

// Tic Tac Toe: vollständige Suche (schwer = unschlagbar)
function tttScore(spec, board, pc, me, depth) {
  // Bewertung aus Sicht von "me"; pc ist am Zug
  let best = pc === me ? -Infinity : Infinity;
  for (const m of legalMoves(spec, board)) {
    board[m] = pc;
    let v;
    if (lineThrough(spec, board, m, pc)) v = pc === me ? 10 - depth : depth - 10;
    else if (!board.includes(0)) v = 0;
    else v = tttScore(spec, board, 3 - pc, me, depth + 1);
    board[m] = 0;
    best = pc === me ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}
function tttBest(spec, board, pc) {
  let best = -Infinity, moves = [];
  for (const m of legalMoves(spec, board)) {
    board[m] = pc;
    const v = lineThrough(spec, board, m, pc) ? 10 : !board.includes(0) ? 0 : tttScore(spec, board, 3 - pc, pc, 1);
    board[m] = 0;
    if (v > best) { best = v; moves = [m]; } else if (v === best) moves.push(m);
  }
  return pick(moves);
}

// Vier gewinnt: Negamax mit Alpha-Beta und einfacher Stellungsbewertung
function c4Eval(spec, b, pc) {
  const { rows, cols, need } = spec, op = 3 - pc;
  let s = 0;
  for (let r = 0; r < rows; r++) s += ((b[r * cols + 3] === pc) - (b[r * cols + 3] === op)) * 3;   // Mitte ist wertvoll
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (const [dr, dc] of DIRS) {
    const re = r + dr * (need - 1), ce = c + dc * (need - 1);
    if (re < 0 || re >= rows || ce < 0 || ce >= cols) continue;
    let mine = 0, his = 0;
    for (let k = 0; k < need; k++) { const v = b[(r + dr * k) * cols + c + dc * k]; if (v === pc) mine++; else if (v === op) his++; }
    if (mine && his) continue;
    if (mine === 3) s += 5; else if (mine === 2) s += 2;
    if (his === 3) s -= 4; else if (his === 2) s -= 1;
  }
  return s;
}
const ORDER = [3, 2, 4, 1, 5, 0, 6];
function negamax(spec, b, pc, depth, alpha, beta, ply) {
  const moves = ORDER.filter(m => m < spec.cols && landing(spec, b, m) >= 0);
  if (!moves.length) return 0;
  if (depth === 0) return c4Eval(spec, b, pc);
  let best = -Infinity;
  for (const m of moves) {
    const i = landing(spec, b, m); b[i] = pc;
    const v = lineThrough(spec, b, i, pc) ? 100000 - ply : -negamax(spec, b, 3 - pc, depth - 1, -beta, -alpha, ply + 1);
    b[i] = 0;
    if (v > best) best = v;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}
function c4Best(spec, board, pc, depth) {
  let best = -Infinity, moves = [];
  for (const m of ORDER.filter(m => landing(spec, board, m) >= 0)) {
    const i = landing(spec, board, m); board[i] = pc;
    const v = lineThrough(spec, board, i, pc) ? 100000 : -negamax(spec, board, 3 - pc, depth - 1, -Infinity, Infinity, 1);
    board[i] = 0;
    if (v > best) { best = v; moves = [m]; } else if (v === best) moves.push(m);
  }
  return pick(moves);
}

// Zug des Computers. level: 'easy' | 'medium' | 'hard'. Gibt einen Zug zurück (Feld bzw. Spalte).
export function aiMove(spec, board, pc, level = 'medium') {
  const b = board.slice(), moves = legalMoves(spec, b);
  if (!moves.length) return -1;
  const win = winningMove(spec, b, pc), block = winningMove(spec, b, 3 - pc);
  if (level === 'easy') {
    // gewinnt meistens, wenn es direkt geht, blockt aber selten
    if (win >= 0 && Math.random() < 0.7) return win;
    if (block >= 0 && Math.random() < 0.3) return block;
    return pick(moves);
  }
  if (spec.kind === 'ttt') {
    if (level === 'hard') return tttBest(spec, b, pc);
    if (win >= 0) return win;
    if (block >= 0) return block;
    return Math.random() < 0.5 ? tttBest(spec, b, pc) : pick(moves);
  }
  if (level === 'hard') return c4Best(spec, b, pc, 6);
  if (win >= 0) return win;
  if (block >= 0) return block;
  return c4Best(spec, b, pc, 2);
}
