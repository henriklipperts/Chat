// Erzeugt SQL, das für viele Stellungen die legalen Züge der Datenbank (chess_legal) mit chess-rules.js vergleicht.
// Viele Stellungen mit König im Schach, besonders am Brettrand und in der Ecke. Läuft in tests/sql/run.sh.
// Aufruf: node tests/sql/chess-legal-compare.mjs [partien] | psql ...
import { startPos, fromFen, legal, make, mFrom, mTo, castleText, inCheck, kingSq } from '../../chess-rules.js';

const N = Number(process.argv[2]) || 120;
let seed = 777;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const FENS = [
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  '7k/8/8/8/8/8/8/K6R w - - 0 1',
  'k7/8/8/8/8/8/1q6/7K w - - 0 1',
];
const pos = [];
let checks = 0, edge = 0;
for (let g = 0; g < N; g++) {
  const p = g % 3 === 0 ? fromFen(FENS[g / 3 % FENS.length]) : startPos();
  for (let i = 0; i < 120; i++) {
    const ms = legal(p); if (!ms.length) break;
    const chk = inCheck(p), k = kingSq(p.b, p.turn), onEdge = (k & 7) === 0 || (k & 7) === 7 || (k >> 3) === 0 || (k >> 3) === 7;
    if (i % 4 === 0 || chk) {
      pos.push([p.b.join(','), p.turn, castleText(p.castling), p.ep < 0 ? 'null' : p.ep, [...new Set(ms.map(m => mFrom(m) * 64 + mTo(m)))].sort((a, b) => a - b).join(',')]);
      if (chk) { checks++; if (onEdge) edge++; }
    }
    make(p, ms[Math.floor(rnd() * ms.length)]);
  }
}
console.error(`Stellungen: ${pos.length}, davon im Schach: ${checks}, König am Rand im Schach: ${edge}`);
console.log(`\\set ON_ERROR_STOP 1
set client_min_messages = warning;
create temp table legal_cmp(id int, b smallint[], turn int, c text, ep int, mv int[]);
insert into legal_cmp values ${pos.map((x, i) => `(${i},'{${x[0]}}',${x[1]},'${x[2]}',${x[3]},'{${x[4]}}')`).join(',\n')};
do $$ declare bad int; ex text; begin
  select count(*), min(id::text) into bad, ex from legal_cmp
   where coalesce((select array_agg(distinct x order by x) from unnest(public.chess_legal(b, turn, c, ep)) x), '{}') <> mv;
  perform test.ok(bad = 0, 'chess_legal = chess-rules.js in ${pos.length} Stellungen (${checks} im Schach, ${edge} mit König am Rand)' || coalesce(' — abweichend z. B. Nr. ' || ex, ''));
end $$;`);
