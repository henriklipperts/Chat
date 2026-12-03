// Prüft Schachregeln und Computer-Gegner aus chess-rules.js. Aufruf: node tests/unit/chess-rules.test.mjs
// Perft-Zahlen (Anzahl aller Zugfolgen) aus https://www.chessprogramming.org/Perft_Results
import {
  startPos, fromFen, toFen, legal, make, unmake, findMove, parseUci, uci, san, outcome, replay, insufficient,
  posKey, aiMove, sqIndex, inCheck, clonePos,
} from '../../chess-rules.js';
let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };

function perft(p, d) {
  if (d === 0) return 1;
  let s = 0;
  for (const m of legal(p)) { const before = p.b.join(); const u = make(p, m); s += perft(p, d - 1); unmake(p, m, u); if (d > 2 && p.b.join() !== before) throw new Error('unmake'); }
  return s;
}
const PERFT = [
  ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', [20, 400, 8902, 197281]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
  ['r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10', [46, 2079, 89890]],
];
for (const [fen, want] of PERFT) want.forEach((w, i) => ok(perft(fromFen(fen), i + 1) === w, `Perft ${i + 1} für ${fen}: ${w}`));

// FEN hin und zurück
ok(toFen(startPos()) === 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'Startstellung als FEN');

// Notation
let r = replay(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5c6', 'd7c6', 'e1g1']);
ok(r.sans.join(' ') === 'e4 e5 Sf3 Sc6 Lb5 a6 Lxc6 dxc6 O-O', 'deutsche Kurznotation: ' + r.sans.join(' '));
ok(r.captured[1].length === 1 && r.captured[2].length === 1, 'geschlagene Figuren');
let p = fromFen('6k1/5ppp/8/8/8/8/8/R3K2R w KQ - 0 1');
let p2 = fromFen('2k5/8/8/R7/8/8/4K3/R6R w - - 0 1');
ok(san(p2, findMove(p2, sqIndex('a1'), sqIndex('d1'))) === 'Rad1' && san(p2, findMove(p2, sqIndex('a1'), sqIndex('a3'))) === 'R1a3', 'Mehrdeutigkeit');
p2 = fromFen('7k/8/8/8/8/8/8/R3K3 w Q - 0 1');
ok(san(p2, findMove(p2, sqIndex('a1'), sqIndex('a8'))) === 'Ra8+', 'Schach-Zeichen');
ok(san(p, findMove(p, sqIndex('a1'), sqIndex('a8'))) === 'Ra8#', 'Matt-Zeichen');

// Schäfermatt
r = replay(['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7']);
ok(r.sans.at(-1) === 'Dxf7#' && outcome(r.pos, r.keys).status === 'won' && outcome(r.pos).reason === 'checkmate', 'Schäfermatt erkannt');
// Patt
p = fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
ok(outcome(p).status === 'draw' && outcome(p).reason === 'stalemate', 'Patt');
// Material
ok(insufficient(fromFen('8/8/4k3/8/8/2B5/4K3/8 w - - 0 1').b), 'K+L gegen K');
ok(!insufficient(fromFen('8/8/4k3/8/8/2Bb4/4K3/8 w - - 0 1').b), 'L gegen L auf verschiedenen Farben gilt als genug');
ok(insufficient(fromFen('8/2b5/4k3/8/8/2B5/4K3/8 w - - 0 1').b), 'L gegen L auf gleicher Farbe');
ok(!insufficient(fromFen('8/8/4k3/8/8/2N5/4K1N1/8 w - - 0 1').b), 'zwei Springer gelten als genug');
ok(!insufficient(startPos().b), 'Start: genug Material');
// Wiederholung
r = replay(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
ok(outcome(r.pos, r.keys).reason === 'repetition', 'dreifache Wiederholung');
// 50 Züge
p = fromFen('7k/8/8/8/8/8/8/R6K w - - 99 80');
make(p, findMove(p, sqIndex('a1'), sqIndex('a2')));
ok(outcome(p).reason === 'fifty', '50-Züge-Regel');

// Rochade
p = fromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
ok(findMove(p, 60, 62) >= 0 && findMove(p, 60, 58) >= 0, 'beide Rochaden möglich');
p = fromFen('r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1');      // f2-Turm: König im Schach? Nein, f1 bedroht
ok(findMove(p, 60, 62) < 0, 'keine Rochade über bedrohtes Feld');
p = fromFen('r3k2r/8/8/8/8/8/4r3/R3K2R w KQkq - 0 1');
ok(findMove(p, 60, 62) < 0 && findMove(p, 60, 58) < 0, 'keine Rochade aus dem Schach');
p = fromFen('r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1');
ok(findMove(p, 60, 62) < 0, 'ohne Recht keine Rochade');
p = fromFen('r3k2r/8/8/8/8/8/8/RN2K2R w KQkq - 0 1');
ok(findMove(p, 60, 58) < 0, 'lange Rochade blockiert');
p = fromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
make(p, findMove(p, 63, 62)); make(p, findMove(p, 0, 1));    // Th1-g1, Ta8-b8
ok(posKey(p).includes('|1Qk|'), 'Rochaderechte nach Turmzug: ' + posKey(p));
p = fromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
make(p, findMove(p, 60, 62));
ok(p.b[61] === 4 && p.b[62] === 6 && !p.b[63] && !p.b[60], 'kurze Rochade setzt den Turm');

// en passant
r = replay(['e2e4', 'a7a6', 'e4e5', 'd7d5']);
ok(r.pos.ep === sqIndex('d6'), 'en-passant-Feld gesetzt');
ok(parseUci(r.pos, 'e5d6') >= 0, 'en passant erlaubt');
const q = clonePos(r.pos); make(q, parseUci(q, 'e5d6'));
ok(!q.b[sqIndex('d5')] && q.b[sqIndex('d6')] === 1, 'en passant schlägt den Bauern');
r = replay(['e2e4', 'a7a6', 'e4e5', 'd7d5', 'a2a3', 'a6a5']);
ok(parseUci(r.pos, 'e5d6') < 0, 'en passant nur sofort');
r = replay(['e2e4', 'd7d5']);
ok(r.pos.ep === -1, 'kein en-passant-Feld ohne Bauern daneben');

// Umwandlung
p = fromFen('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1');
ok(findMove(p, 12, 4) >= 0 && findMove(p, 12, 4, 'n') !== findMove(p, 12, 4, 'q'), 'Umwandlung mit Figurenwahl');
const pm = findMove(p, 12, 4, 'n'); make(p, pm);
ok(p.b[4] === 2, 'Springer-Umwandlung'); ok(uci(pm) === 'e7e8n', 'UCI mit Umwandlung');

// gefesselte Figur
p = fromFen('4k3/4r3/8/8/8/8/4B3/4K3 w - - 0 1');
ok(legal(p).every(m => (m & 63) !== sqIndex('e2') || ((m >> 6) & 63) % 8 === 4), 'gefesselter Läufer darf nicht weg');

// Computer: nimmt Matt in 1, schlägt hängende Dame, liefert legale Züge
p = fromFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
for (const lv of ['medium', 'hard']) ok(aiMove(p, lv) === 'd1d8', lv + ': Grundreihenmatt');
p = fromFen('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1');
ok(aiMove(p, 'medium') === 'd1d5', 'mittel: schlägt die Dame');
p = startPos(); const keys = [posKey(p)];
for (let i = 0; i < 30; i++) {
  const lv = ['easy', 'medium', 'hard'][i % 3];
  const mv = aiMove(p, lv, keys); if (!mv) break;
  ok(parseUci(p, mv) >= 0, 'Computerzug legal: ' + mv);
  make(p, parseUci(p, mv)); keys.push(posKey(p));
  if (outcome(p, keys).status !== 'active') break;
}
ok(!inCheck(startPos()), 'Start: kein Schach');
console.log(`${n} Prüfungen ok`);
