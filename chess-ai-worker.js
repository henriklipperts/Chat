// Rechnet für Schach im Hintergrund, damit die Seite nicht hängt.
// Nachrichten:
//   { id, history: ['e2e4', …], level }                 → { id, move: 'e7e5' | null }          (Zug des Computers)
//   { id, type: 'analyse', history, ms }                 → { id, res: { best, score, mate, depth } }  (Tipp, Bewertung)
//   { id, type: 'review', history, ms }                  → mehrmals { id, progress: i, n }, am Ende { id, res: [ {best, score, mate}, … ] }
//                                                          (Spielbericht: jede Stellung der Partie, 0 = Grundstellung)
import { replay, aiMove, analyse, startPos, parseUci, make, posKey } from './chess-rules.js';

self.onmessage = e => {
  const { id, type, history, level, ms } = e.data || {};
  try {
    if (type === 'analyse') {
      const r = replay(history || []);
      self.postMessage({ id, res: analyse(r.pos, r.keys, ms || 600) });
      return;
    }
    if (type === 'review') {
      const h = history || [], p = startPos(), out = [];
      let keys = [posKey(p)];
      for (let i = 0; i <= h.length; i++) {
        const a = analyse(p, keys, ms || 250);
        out.push({ best: a.best, score: a.score, mate: a.mate });
        self.postMessage({ id, progress: i + 1, n: h.length + 1 });
        if (i === h.length) break;
        const m = parseUci(p, h[i]); if (m < 0) break;
        make(p, m);
        keys = p.half === 0 ? [posKey(p)] : [...keys, posKey(p)];
      }
      self.postMessage({ id, res: out });
      return;
    }
    const r = replay(history || []);
    self.postMessage({ id, move: aiMove(r.pos, level, r.keys) });
  } catch (err) {
    self.postMessage({ id, move: null, res: null, error: String(err && err.message || err) });
  }
};
