// Prüft die Snake-Regeln aus snake.js (ohne Browser). Aufruf: node tests/unit/snake.test.mjs
import { COLS, ROWS, MAX_SCORE, tickMs, newGame, placeFood, turn, step } from '../../snake.js';
let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };

let g = newGame(() => 0);
ok(g.snake.length === 3 && g.dir === 'right' && g.score === 0 && !g.over, 'neues Spiel: Schlange mit 3 Gliedern nach rechts');
ok(g.food && !g.snake.some(([x, y]) => x === g.food[0] && y === g.food[1]), 'Apfel nicht auf der Schlange');
ok(MAX_SCORE === COLS * ROWS - 3, 'Höchstpunktzahl = alle freien Felder');

// Lenken
ok(!turn(g, 'left'), 'umkehren geht nicht');
ok(!turn(g, 'right'), 'gleiche Richtung wird ignoriert');
ok(turn(g, 'up') && turn(g, 'left') && !turn(g, 'down'), 'höchstens 2 Wünsche im Voraus');
ok(g.queue.join() === 'up,left', 'Wünsche in Reihenfolge');
g.food = [0, 0];
const [hx, hy] = g.snake[0];
step(g); ok(g.snake[0][0] === hx && g.snake[0][1] === hy - 1 && g.dir === 'up', 'erster Schritt nach oben');
step(g); ok(g.snake[0][0] === hx - 1 && g.dir === 'left', 'zweiter Schritt nach links');
ok(g.snake.length === 3, 'ohne Apfel bleibt die Länge');

// Fressen
g = newGame(() => 0); g.food = [6, g.snake[0][1]];
ok(step(g) === 'eat' && g.score === 1 && g.snake.length === 4, 'Apfel fressen: 1 Punkt, Schlange wächst');
ok(g.food && !g.snake.some(([x, y]) => x === g.food[0] && y === g.food[1]), 'neuer Apfel auf freiem Feld');

// Wand
g = newGame(); g.food = null;
let r; for (let i = 0; i < COLS; i++) { r = step(g); if (r === 'die') break; }
ok(r === 'die' && g.over, 'gegen die rechte Wand: vorbei');
ok(step(g) === 'die', 'nach dem Ende passiert nichts mehr');

// in den eigenen Körper
g = newGame(); g.food = null;
g.snake = [[5, 5], [4, 5], [4, 6], [5, 6], [6, 6]]; g.dir = 'right';
turn(g, 'down');
ok(step(g) === 'die', 'in den eigenen Körper: vorbei');
// in das Feld, das der Schwanz gerade verlässt: erlaubt
g = newGame(); g.food = null;
g.snake = [[5, 5], [6, 5], [6, 6], [5, 6]]; g.dir = 'left';
turn(g, 'down');
ok(step(g) === 'move' && !g.over, 'dem eigenen Schwanz hinterher geht');

// Apfel-Platz bei fast vollem Feld
g = newGame(); g.snake = []; for (let i = 0; i < COLS * ROWS - 1; i++) g.snake.push([i % COLS, Math.floor(i / COLS)]);
const f = placeFood(g); ok(f[0] === COLS - 1 && f[1] === ROWS - 1, 'letztes freies Feld wird gefunden');
g.snake.push([COLS - 1, ROWS - 1]); ok(placeFood(g) === null, 'volles Feld: kein Apfel');

// Tempo: wird schneller, nie unter 70 ms (die Datenbank verlangt mindestens 60 ms pro Punkt)
ok(tickMs(0) === 150 && tickMs(10) < tickMs(0) && tickMs(1000) === 70, 'Tempo');
console.log(`snake.test: ${n} Prüfungen ok`);
