// Rechnet den Zug des Schach-Computers im Hintergrund, damit die Seite nicht hängt.
// Nachricht: { id, history: ['e2e4', …], level } → Antwort: { id, move: 'e7e5' | null }
import { replay, aiMove } from './chess-rules.js';

self.onmessage = e => {
  const { id, history, level } = e.data || {};
  let move = null;
  try { const r = replay(history || []); move = aiMove(r.pos, level, r.keys); } catch {}
  self.postMessage({ id, move });
};
