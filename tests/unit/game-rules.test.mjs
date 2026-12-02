// Prüft Regeln und Computer-Gegner aus game-rules.js. Aufruf: node tests/unit/game-rules.test.mjs
import { SPECS, emptyBoard, landing, legalMoves, lineThrough, findLine, result, aiMove } from '../../game-rules.js';
let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };
const T = SPECS.ttt, C = SPECS.c4;

// Regeln
ok(emptyBoard(T).length === 9 && emptyBoard(C).length === 42, 'leere Bretter');
let b = emptyBoard(C);
ok(landing(C, b, 3) === 38, 'Stein fällt in die unterste Reihe');
b[38] = 1; ok(landing(C, b, 3) === 31, 'nächster Stein liegt darüber');
ok(landing(C, b, 7) === -1 && landing(C, b, -1) === -1 && landing(C, b, 1.5) === -1, 'ungültige Spalten');
for (let r = 0; r < 6; r++) b[r * 7] = 2; ok(landing(C, b, 0) === -1 && !legalMoves(C, b).includes(0), 'volle Spalte');
ok(JSON.stringify(lineThrough(T, [1,1,1,0,0,0,0,0,0], 1, 1)) === '[0,1,2]', 'TTT waagerecht');
ok(JSON.stringify(findLine(T, [2,0,0,0,2,0,0,0,2], 2)) === '[0,4,8]', 'TTT Diagonale');
ok(findLine(T, [1,2,1,1,2,2,2,1,1], 1) === null && result(T, [1,2,1,1,2,2,2,1,1], 8, 1).status === 'draw', 'TTT Unentschieden');
b = emptyBoard(C); [35, 29, 23, 17].forEach(i => b[i] = 1);
ok(JSON.stringify(lineThrough(C, b, 23, 1)) === '[17,23,29,35]', '4G Diagonale wie in der Datenbank');
b = emptyBoard(C); b[6] = b[7] = b[8] = b[9] = 1;   // 6 ist rechter Rand oben, 7-9 nächste Zeile: kein Sieg
ok(findLine(C, b, 1) === null, '4G kein Sieg über den Zeilenumbruch');

// Computer: alle Stufen machen gültige Züge
for (const lv of ['easy', 'medium', 'hard']) for (const s of [T, C]) {
  const bb = emptyBoard(s); bb[s.kind === 'ttt' ? 4 : 38] = 1;
  const m = aiMove(s, bb, 2, lv); ok(landing(s, bb, m) >= 0, `${s.kind} ${lv}: gültiger Zug`);
}
// Mittel/Schwer: gewinnt sofort und blockt
ok(aiMove(T, [2,2,0, 1,1,0, 0,0,0], 2, 'hard') === 2, 'TTT schwer: gewinnt sofort');
ok(aiMove(T, [2,0,0, 1,1,0, 0,0,0], 2, 'medium') === 5, 'TTT mittel: blockt');
b = emptyBoard(C); b[35] = b[36] = b[37] = 1; b[28] = b[29] = 2;
ok(aiMove(C, b, 2, 'hard') === 3 && aiMove(C, b, 2, 'medium') === 3, '4G: blockt drei in einer Reihe');
b = emptyBoard(C); b[35] = b[28] = b[21] = 2; b[36] = b[37] = 1;
ok(aiMove(C, b, 2, 'hard') === 0, '4G schwer: gewinnt senkrecht');

// TTT schwer ist unschlagbar: gegen alle möglichen Spielverläufe (Mensch beginnt)
function allGames(board, human) {
  for (const m of legalMoves(T, board)) {
    const bb = board.slice(); bb[m] = human;
    if (lineThrough(T, bb, m, human)) return false;
    if (!bb.includes(0)) continue;
    const a = aiMove(T, bb, 3 - human, 'hard'); bb[a] = 3 - human;
    if (lineThrough(T, bb, a, 3 - human) || !bb.includes(0)) continue;
    if (!allGames(bb, human)) return false;
  }
  return true;
}
ok(allGames(emptyBoard(T), 1), 'TTT schwer verliert nie (alle Spielverläufe)');

// 4G: schwer schlägt leicht fast immer; Zeit pro Zug messen
let wins = 0, maxMs = 0;
for (let g = 0; g < 20; g++) {
  const bb = emptyBoard(C); let pc = g % 2 ? 1 : 2, res = 'active';
  while (res === 'active') {
    const t = performance.now();
    const m = aiMove(C, bb, pc, pc === 1 ? 'hard' : 'easy');
    if (pc === 1) maxMs = Math.max(maxMs, performance.now() - t);
    const i = landing(C, bb, m); bb[i] = pc; res = result(C, bb, i, pc).status;
    if (res === 'won' && pc === 1) wins++;
    pc = 3 - pc;
  }
}
ok(wins >= 18, `4G schwer gewinnt gegen leicht (${wins}/20)`);
ok(maxMs < 1500, `4G schwer rechnet schnell genug (max. ${Math.round(maxMs)} ms)`);
console.log(`Alle ${n} Regel-Prüfungen bestanden (4G schwer: ${wins}/20 Siege, max. ${Math.round(maxMs)} ms pro Zug)`);
