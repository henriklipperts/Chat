// Prüft die Snake-Regeln aus snake.js (ohne Browser). Aufruf: node tests/unit/snake.test.mjs
import { COLS, ROWS, MAX_SCORE, tickMs, newGame, placeFood, turn, step, lateTurn } from '../../snake.js';
let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };

let g = newGame(() => 0);
ok(g.snake.length === 3 && g.dir === 'right' && g.score === 0 && !g.over, 'neues Spiel: Schlange mit 3 Gliedern nach rechts');
ok(g.food && !g.snake.some(([x, y]) => x === g.food[0] && y === g.food[1]), 'Apfel nicht auf der Schlange');
ok(MAX_SCORE === COLS * ROWS - 3, 'Höchstpunktzahl = alle freien Felder');

// Lenken
ok(!turn(g, 'left'), 'umkehren geht nicht');
ok(!turn(g, 'right'), 'gleiche Richtung wird ignoriert');
ok(turn(g, 'up') && turn(g, 'left') && turn(g, 'down') && !turn(g, 'right'), 'höchstens 3 Wünsche im Voraus');
ok(g.queue.join() === 'up,left,down', 'Wünsche in Reihenfolge');
g.queue.pop();
g.food = [0, 0];
const [hx, hy] = g.snake[0];
step(g); ok(g.snake[0][0] === hx && g.snake[0][1] === hy - 1 && g.dir === 'up', 'erster Schritt nach oben');
step(g); ok(g.snake[0][0] === hx - 1 && g.dir === 'left', 'zweiter Schritt nach links');
ok(g.snake.length === 3, 'ohne Apfel bleibt die Länge');

// Späte Kurve: gerader Schritt wird gleich danach in die neue Richtung umgelenkt
g = newGame(() => 0); g.food = [0, 0];
const [ax, ay] = g.snake[0];
ok(lateTurn(g, 'up') === null, 'vor dem ersten Schritt keine späte Kurve');
ok(step(g) === 'move' && g.snake[0][0] === ax + 1, 'gerade nach rechts');
ok(lateTurn(g, 'left') === null && lateTurn(g, 'right') === null, 'späte Kurve: Umkehren und gleiche Richtung gehen nicht');
ok(lateTurn(g, 'up') === 'move' && g.snake[0][0] === ax && g.snake[0][1] === ay - 1 && g.dir === 'up' && g.snake.length === 3 && g.steps === 1, 'späte Kurve biegt im vorigen Feld nach oben ab');
ok(lateTurn(g, 'left') === null, 'nur eine späte Kurve pro Schritt');
step(g); turn(g, 'left');
ok(lateTurn(g, 'right') === null, 'keine späte Kurve, wenn schon ein Wunsch wartet');
g = newGame(() => 0); g.food = [6, g.snake[0][1]]; step(g);
ok(lateTurn(g, 'up') === null && g.score === 1, 'keine späte Kurve nach dem Fressen');
g = newGame(() => 0); g.food = null; g.snake = [[5, 0], [4, 0], [3, 0]]; g.dir = 'right'; step(g);
ok(lateTurn(g, 'up') === 'stall' && !g.over && step(g) === 'die' && g.over, 'späte Kurve in die Wand: Halt, dann vorbei');

// Regression (sw chat-v50/51): Am Rand starb man, sobald man den Kopf im Randfeld ankommen sah. Die Regeln setzen den Kopf
// am Anfang eines Schritts ins neue Feld, gezeichnet wird er aber erst am Ende dort. Wer abbiegt, wenn er den Kopf im Randfeld
// sieht, muss also noch einen Schritt Zeit haben.
{
  const T = 150, seen = (g, acc) => { const [a, b] = [g.snake[1], g.snake[0]], f = g.stall ? 1 : acc / T; return a[0] + (b[0] - a[0]) * f; };
  g = newGame(() => 0); g.food = null; g.snake = [[15, 5], [14, 5], [13, 5]];
  ok(step(g) === 'move' && g.snake[0][0] === 16, 'Kopf (Regeln) im vorletzten Feld');
  ok(step(g) === 'move' && g.snake[0][0] === COLS - 1, 'Kopf (Regeln) im letzten Feld, gezeichnet erst bei ' + seen(g, 0));
  ok(seen(g, T * .99) < COLS - 1, 'gezeichnet erreicht der Kopf das Randfeld erst am Ende des Schritts');
  // jetzt ist der Schritt um: früher war hier sofort Schluss
  ok(step(g) === 'stall' && !g.over && g.snake[0][0] === COLS - 1, 'am Rand: Halt statt Tod');
  ok(seen(g, 0) === COLS - 1, 'im Halt steht der Kopf sichtbar im Randfeld');
  ok(!turn(g, 'left'), 'im Halt: umkehren in den Körper geht weiter nicht');
  ok(turn(g, 'down') && step(g) === 'move' && g.snake[0][0] === COLS - 1 && g.snake[0][1] === 6 && !g.stall, 'im Halt abbiegen: Schlange fährt am Rand entlang');
  for (let i = 0; i < 5; i++) ok(step(g) === 'move', 'am Rand entlang ' + (i + 1));
  ok(turn(g, 'left') && step(g) === 'move' && g.snake[0][0] === COLS - 2, 'vom Rand weg nach links');
  // Halt durch eine Kurve in die Wand: weiter in die alte Richtung abbiegen geht, rechts herum nicht (das wäre umkehren)
  g = newGame(() => 0); g.food = null; g.snake = [[5, 0], [4, 0], [3, 0]]; g.dir = 'right';
  turn(g, 'up'); ok(step(g) === 'stall' && g.snake[0][1] === 0, 'Kurve nach oben in die Wand: Halt');
  ok(!turn(g, 'left') && turn(g, 'right') && step(g) === 'move' && g.snake[0][0] === 6, 'im Halt geht es nach rechts weiter, nicht zurück');
  // ganz unten links in der Ecke ohne Ausweg: Halt, dann vorbei
  g = newGame(() => 0); g.food = null; g.snake = [[0, ROWS - 1], [1, ROWS - 1], [1, ROWS - 2]]; g.dir = 'left';
  ok(step(g) === 'stall' && turn(g, 'up') && step(g) === 'move', 'Ecke: im Halt nach oben');
  // Punkte und Tempo ändern sich durch den Halt nicht
  g = newGame(() => 0); g.food = null; g.snake = [[COLS - 1, 3], [COLS - 2, 3], [COLS - 3, 3]];
  const s0 = g.steps; step(g); ok(g.steps === s0 && g.score === 0, 'Halt zählt keinen Schritt');
}

// Fressen
g = newGame(() => 0); g.food = [6, g.snake[0][1]];
ok(step(g) === 'eat' && g.score === 1 && g.snake.length === 4, 'Apfel fressen: 1 Punkt, Schlange wächst');
ok(g.food && !g.snake.some(([x, y]) => x === g.food[0] && y === g.food[1]), 'neuer Apfel auf freiem Feld');

// Wand
g = newGame(); g.food = null;
let r; for (let i = 0; i < COLS + 1; i++) { r = step(g); if (r === 'die') break; }
ok(r === 'die' && g.over && g.snake[0][0] === COLS - 1, 'gegen die rechte Wand: vorbei (Kopf im letzten Feld)');
ok(step(g) === 'die', 'nach dem Ende passiert nichts mehr');

// in den eigenen Körper
g = newGame(); g.food = null;
g.snake = [[5, 5], [4, 5], [4, 6], [5, 6], [6, 6]]; g.dir = 'right';
turn(g, 'down');
ok(step(g) === 'stall' && !g.over, 'in den eigenen Körper: erst Halt');
ok(step(g) === 'die' && g.over, 'ohne Kurve dann vorbei');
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
