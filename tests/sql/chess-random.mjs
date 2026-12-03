// Erzeugt SQL, das zufällige Schachpartien in der Datenbank nachspielt und mit chess-rules.js vergleicht
// (Brett, Rochaderechte, en passant, 50-Züge-Zähler, Ergebnis). Läuft in tests/sql/run.sh nach 45-chess-tests.sql.
// Aufruf: node tests/sql/chess-random.mjs [anzahl] | psql ...
import { startPos, legal, make, uci, posKey, outcome, castleText, mFrom, mTo, mPromo, typeOf } from '../../chess-rules.js';

const N = Number(process.argv[2]) || 24;
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const KAI = 'ac100000-0000-0000-0000-000000000001', LENA = 'ac200000-0000-0000-0000-000000000002';
const out = ['\\set ON_ERROR_STOP 1', 'set client_min_messages = warning;'];
const stats = {};
for (let n = 1; n <= N; n++) {
  const p = startPos(); let keys = [posKey(p)], moves = [], res = { status: 'active', reason: null };
  while (moves.length < 260) {
    const ms = legal(p);
    // Schlagzüge und Umwandlungen bevorzugen, damit Partien öfter enden
    const caps = ms.filter(m => p.b[mTo(m)] || mPromo(m) || (typeOf(p.b[mFrom(m)]) === 1 && mTo(m) === p.ep));
    const m = caps.length && rnd() < (n % 3 ? 0.6 : 0.15) ? caps[Math.floor(rnd() * caps.length)] : ms[Math.floor(rnd() * ms.length)];
    moves.push(uci(m)); make(p, m);
    keys = p.half === 0 ? [posKey(p)] : [...keys, posKey(p)];
    res = outcome(p, keys);
    if (res.status !== 'active') break;
  }
  stats[res.reason || 'offen'] = (stats[res.reason || 'offen'] || 0) + 1;
  const creator = n % 2 ? KAI : LENA;
  out.push(`do $$ declare g uuid; r public.games; begin
  g := test.chess_new('${creator}');
  r := test.chess_seq(g, '${moves.join(' ')}');
  perform test.ok(r.board = '{${p.b.join(',')}}'::smallint[] and r.turn = ${p.turn} and r.castling = '${castleText(p.castling)}'
    and coalesce(r.ep, -1) = ${p.ep} and r.halfmove = ${p.half} and r.status = '${res.status}' and r.reason is not distinct from ${res.reason ? `'${res.reason}'` : 'null'}
    and cardinality(r.history) = ${moves.length},
    'Zufallspartie ${n}: ${moves.length} Halbzüge, ${res.reason || 'offen'} wie in chess-rules.js');
  if r.status = 'active' then
    perform set_config('request.jwt.claim.sub', '${creator}', true);
    set local role authenticated; perform public.game_resign(g); reset role;
  end if;
end $$;`);
}
console.error('Zufallspartien:', JSON.stringify(stats));
console.log(out.join('\n'));
