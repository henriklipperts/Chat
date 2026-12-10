// Handschrift → .goodnotes-Datei (GoodNotes 5/6), komplett im Browser gebaut, ohne Vorlage.
// Die Striche werden echte Kugelschreiber-Tinte: In GoodNotes lässt sich jeder Strich einzeln radieren,
// verschieben und umfärben. Das Papier (liniert, kariert …) liegt als PDF-Hintergrund darunter.
//
// Das Format ist nicht offiziell beschrieben. Aufbau und Feldnummern stammen aus goodnotes-codec
// (MIT, © 2026 Taylor Nilsen, https://github.com/Taylor-Nilsen/goodnotes-codec), dessen
// Document.new() ein neues Notizbuch Ereignis für Ereignis wie ein GoodNotes-6-Export schreibt
// und in GoodNotes geöffnet wurde. Hier nach JavaScript übertragen, nur die Teile, die wir brauchen.
//
// Aufbau: ZIP mit schema.pb, index.notes.pb (Seiten), notes/<id> (Striche der Seite),
// index.attachments.pb + attachments/<id> (Papier-PDF) und index.events.pb (Ereignis-Log).
// Jede .pb-Datei ist eine Folge von [varint Länge][Protobuf-Nachricht].
// Einheiten: GoodNotes-Seiteneinheiten = PDF-Punkte · 11/6.

export const SCALE = 11 / 6;
export const SCHEMA_VERSION = 24;
const DJB2_EMPTY = 5381;
const te = new TextEncoder();

/* ---------- Protobuf schreiben ---------- */
const VARINT = 0, I64 = 1, LEN = 2, I32 = 5;
function varint(n) {
  let v = BigInt.asUintN(64, BigInt(n));
  const out = [];
  do { let b = Number(v & 0x7fn); v >>= 7n; if (v) b |= 0x80; out.push(b); } while (v);
  return out;
}
export function concat(parts) {
  let len = 0; for (const p of parts) len += p.length;
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// Nachricht als geordnete Feldliste [[nr, typ, wert]]; set() ersetzt ein vorhandenes Feld an seiner Stelle
// (wie goodnotes-codec), damit die Reihenfolge der Felder der eines echten Exports entspricht.
export class Msg {
  constructor(fields = []) { this.fields = fields; }
  _put(n, wt, v) { const f = this.fields.find(x => x[0] === n); if (f) { f[1] = wt; f[2] = v; } else this.fields.push([n, wt, v]); return this; }
  int(n, v) { return this._put(n, VARINT, BigInt.asUintN(64, BigInt(v))); }
  float(n, v) { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return this._put(n, I32, b); }
  double(n, v) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); return this._put(n, I64, b); }
  bytes(n, v) { return this._put(n, LEN, typeof v === 'string' ? te.encode(v) : v); }
  remove(n) { this.fields = this.fields.filter(f => f[0] !== n); return this; }
  sort() { this.fields.sort((a, b) => a[0] - b[0]); return this; }
  encode() {
    const parts = [];
    for (const [n, wt, v] of this.fields) {
      parts.push(Uint8Array.from(varint((n << 3) | wt)));
      if (wt === VARINT) parts.push(Uint8Array.from(varint(v)));
      else if (wt === LEN) { const b = v instanceof Msg ? v.encode() : v; parts.push(Uint8Array.from(varint(b.length)), b); }
      else parts.push(v);
    }
    return concat(parts);
  }
}
export function delimited(msgs) {
  const parts = [];
  for (const m of msgs) { const b = m instanceof Msg ? m.encode() : m; parts.push(Uint8Array.from(varint(b.length)), b); }
  return concat(parts);
}

/* ---------- kleine Helfer wie in goodnotes-codec ---------- */
export const newUuid = () => crypto.randomUUID().toUpperCase();
const rand32 = () => crypto.getRandomValues(new Uint32Array(1))[0];
function rand63() { const a = crypto.getRandomValues(new Uint32Array(2)); return ((BigInt(a[0] & 0x7fffffff) << 32n) | BigInt(a[1])) || 1n; }
// {1 Bearbeitungszähler, 2 Zufallsmarke}: die CRDT-Version, die GoodNotes neben die meisten Werte schreibt
function stamp(counter = 1) { const m = new Msg(); if (counter) m.int(1, counter); return m.int(2, rand32()); }
// {1 Wert, 2 Stempel}: Register „letzter Schreiber gewinnt“
function lww(value, counter = 0) {
  const m = new Msg();
  if (typeof value === 'string' || value instanceof Uint8Array || value instanceof Msg) m.bytes(1, value);
  else if (value === true) m.int(1, 1);
  else if (typeof value === 'number' && value) m.int(1, value);
  return m.bytes(2, stamp(counter));
}
function color(rgba) { const m = new Msg(); rgba.forEach((c, i) => { if (c) m.float(i + 1, c); }); return m; }
function point(x, y) { const m = new Msg(); if (x) m.float(1, x); if (y) m.float(2, y); return m; }
// Die Striche einer Seite liegen in notes/<Seiten-ID + 1>
export function uuidPlus(u, n = 1) {
  const hex = ((BigInt('0x' + u.replace(/-/g, '')) + BigInt(n)) % (1n << 128n)).toString(16).padStart(32, '0').toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
// Reihenfolge der Seiten: Schlüssel, als ASCII verglichen; anhängen = letzte Stelle um eins erhöhen
const KEY_ALPHABET = '!-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~';
export function keyAfter(a) {
  if (!a) return '40';
  const d = [...a].map(c => Math.max(0, KEY_ALPHABET.indexOf(c)));
  for (let i = d.length - 1; i >= 0; i--) {
    if (d[i] < KEY_ALPHABET.length - 1) return d.slice(0, i).map(x => KEY_ALPHABET[x]).join('') + KEY_ALPHABET[d[i] + 1] + KEY_ALPHABET[1].repeat(d.length - i - 1);
  }
  return a + KEY_ALPHABET[KEY_ALPHABET.length >> 1];
}

/* ---------- Geometrie: „tpl“-Körper in einem bv41-Rahmen ---------- */
// Kugelschreiber-Schema: Version, Dicke, Befehlsarten (0 move, 1 quad), moves, quads (cx, cy, x, y), 1, Breiten
export const BALLPOINT = 'vuA(v)A(S(uu))A(S(uuuu))vA(f)';
export function ballpointTpl(thickness, subpaths) {
  const kinds = [], moves = [], quads = [];
  for (const pts of subpaths) {
    if (!pts.length) continue;
    kinds.push(0); moves.push(pts[0]);
    if (pts.length === 1) { kinds.push(1); quads.push([pts[0][0], pts[0][1], pts[0][0] + 0.01, pts[0][1]]); continue; }   // Punkt (i-Punkt)
    // geglättet wie GoodNotes speichert: Kontrollpunkt = Messpunkt, Endpunkt = Mitte zum nächsten
    for (let i = 1; i < pts.length; i++) {
      const c = pts[i], e = i < pts.length - 1 ? [(c[0] + pts[i + 1][0]) / 2, (c[1] + pts[i + 1][1]) / 2] : c;
      kinds.push(1); quads.push([c[0], c[1], e[0], e[1]]);
    }
  }
  const sig = te.encode(BALLPOINT + '\0');
  const size = 8 + sig.length + 2 + 4 + 4 + kinds.length * 2 + 4 + moves.length * 8 + 4 + quads.length * 16 + 2 + 4;
  const buf = new Uint8Array(size), dv = new DataView(buf.buffer);
  buf.set(te.encode('tpl\0')); dv.setUint32(4, size, true); buf.set(sig, 8);
  let o = 8 + sig.length;
  const u16 = v => { dv.setUint16(o, v, true); o += 2; }, f32 = v => { dv.setFloat32(o, v, true); o += 4; }, u32 = v => { dv.setUint32(o, v, true); o += 4; };
  u16(2); f32(thickness);
  u32(kinds.length); kinds.forEach(u16);
  u32(moves.length); moves.forEach(([x, y]) => { f32(x); f32(y); });
  u32(quads.length); quads.forEach(q => q.forEach(f32));
  u16(1); u32(0);
  return buf;
}
// bv41: Blöcke zu höchstens 32 KiB, jeder als gültiger LZ4-Block aus einem einzigen Literal-Lauf, Ende „bv4$“
export function bv41(body) {
  const parts = [];
  for (let i = 0; i < Math.max(body.length, 1); i += 32768) {
    const chunk = body.subarray(i, i + 32768), n = chunk.length;
    let head;
    if (n < 15) head = [n << 4];
    else { const rest = n - 15; head = [0xf0, ...new Array(Math.floor(rest / 255)).fill(0xff), rest % 255]; }
    const payload = concat([Uint8Array.from(head), chunk]);
    const h = new Uint8Array(12), dv = new DataView(h.buffer);
    h.set(te.encode('bv41')); dv.setUint32(4, n, true); dv.setUint32(8, payload.length, true);
    parts.push(h, payload);
  }
  parts.push(te.encode('bv4$'));
  return concat(parts);
}

/* ---------- ZIP ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function deflateRaw(data) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); }
  catch { return null; }
}
export async function zip(files) {
  const locals = [], centrals = []; let off = 0;
  const now = new Date(), dosT = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosD = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [name, data] of files) {
    const n = te.encode(name), crc = crc32(data);
    let comp = data.length > 64 ? await deflateRaw(data) : null, method = 8;
    if (!comp || comp.length >= data.length) { comp = data; method = 0; }
    const lh = new Uint8Array(30 + n.length), dv = new DataView(lh.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, method, true);
    dv.setUint16(10, dosT, true); dv.setUint16(12, dosD, true); dv.setUint32(14, crc, true);
    dv.setUint32(18, comp.length, true); dv.setUint32(22, data.length, true); dv.setUint16(26, n.length, true); lh.set(n, 30);
    const ch = new Uint8Array(46 + n.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true);
    cv.setUint16(12, dosT, true); cv.setUint16(14, dosD, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, n.length, true); cv.setUint32(42, off, true); ch.set(n, 46);
    locals.push(lh, comp); centrals.push(ch); off += lh.length + comp.length;
  }
  const cd = concat(centrals), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cd.length, true); ev.setUint32(16, off, true);
  return concat([...locals, cd, end]);
}

/* ---------- Notizbuch bauen ---------- */
// pages: [{ strokes: [{ pts: [[x, y], …] }] }] in PDF-Punkten (Ursprung oben links).
// paperPdf: einseitiges PDF in Seitengröße (pt), wird Hintergrund aller Seiten.
// opts: { title, sizePt: [w, h], color: [r, g, b, a] (0..1), thickness (Seiteneinheiten) }
export async function buildGoodnotes(pages, paperPdf, opts) {
  const { title = 'Handschrift', sizePt, color: rgba = [0.05, 0.1, 0.35, 1], thickness = 1.56 } = opts;
  const size = [sizePt[0] * SCALE, sizePt[1] * SCALE];
  const did = newUuid(), tid = newUuid(), aid = newUuid();
  const device = rand63();
  const now = Date.now();
  const files = new Map([['schema.pb', new Msg().int(1, SCHEMA_VERSION).encode()], ['document.info.pb', new Uint8Array(0)],
    ['index.notes.pb', new Uint8Array(0)], ['index.attachments.pb', new Uint8Array(0)], ['index.events.pb', new Uint8Array(0)]]);
  const add = (name, bytes) => files.set(name, concat([files.get(name) || new Uint8Array(0), bytes]));
  const events = [];
  const tail = (body, versionField = 15) => body.double(10, now).bytes(11, newUuid()).bytes(12, new Uint8Array(0)).int(13, device).int(14, now).int(versionField, SCHEMA_VERSION);
  const event = (kind, target, body, versionField = 15) => {
    body.double(10, now).bytes(11, newUuid()).int(13, device).int(14, now + (rand32() & 255)).int(versionField, SCHEMA_VERSION);
    events.push(new Msg().bytes(1, target).bytes(kind, body));
  };

  // 30: Dokument angelegt
  const folder = newUuid();
  const created = new Msg().bytes(1, did).bytes(2, lww(title, 1)).bytes(3, lww(folder, 1)).bytes(6, lww(size[0] <= size[1] ? 'P' : 'L', 1))
    .bytes(7, lww(folder, 1)).bytes(9, 'auto');
  tail(created, 20);
  created.bytes(17, new Uint8Array(0)).bytes(18, new Uint8Array(0)).bytes(19, new Msg([[2, LEN, stamp(1)]])).remove(12).sort();
  events.push(new Msg().bytes(1, did).bytes(30, created));

  // 6 (+105): Papier-PDF als Anhang
  files.set('attachments/' + aid, paperPdf);
  add('index.attachments.pb', delimited([new Msg().bytes(1, aid).bytes(2, 'attachments/' + aid)]));
  const att = new Msg().bytes(1, aid).bytes(2, aid).int(5, paperPdf.length).bytes(6, did).double(10, now).bytes(11, newUuid())
    .bytes(12, new Msg().int(1, 1).int(2, 1)).int(14, device).int(15, now).int(16, SCHEMA_VERSION);
  events.push(new Msg().bytes(1, aid).bytes(6, att));
  event(105, aid, new Msg().bytes(2, did).bytes(3, aid));

  // 2: Papier-Ebene (für alle Seiten dieselbe)
  const std = [455.04 * SCALE, 588.45 * SCALE], mx = 44 * size[0] / std[0], my = 58.6667 * size[1] / std[1];
  const area = new Msg([[1, LEN, new Msg([[1, LEN, new Msg([[1, LEN, point(mx, my)], [2, LEN, point(size[0] - 2 * mx, size[1] - 2 * my)]])]])]]);
  area.float(2, 28.416668).float(3, 0.9166667).int(5, 1);
  const SP = 29.33333396911621;
  const layer = new Msg().bytes(1, did).bytes(2, tid).bytes(4, aid).int(5, 1).int(6, 1).double(7, SP).bytes(8, point(size[0], size[1]))
    .double(10, now).bytes(11, newUuid()).bytes(12, new Msg().double(1, SP).bytes(2, stamp(1))).bytes(13, lww(true, 1))
    .int(15, device).int(16, now).bytes(17, lww(1, 1)).bytes(18, area).bytes(19, new Msg([[2, LEN, stamp(1)]])).int(21, SCHEMA_VERSION);
  events.push(new Msg().bytes(1, tid).bytes(2, layer));

  // Ablage-, Index- und „geändert“-Ereignisse einer Notizgruppe (105, 104, 102)
  const notesEvents = (nid, version = 0n) => {
    const store = new Msg().int(1, 1).bytes(2, did).bytes(4, nid);
    if (version) store.int(5, version);
    store.bytes(6, 'auto');
    event(105, nid, store);
    const ni = new Msg().bytes(1, did).bytes(2, nid).double(10, now).bytes(11, newUuid());
    if (version) ni.int(12, version);
    ni.bytes(13, 'auto').int(14, 1).bytes(15, newUuid()).int(17, device).int(18, now).int(19, SCHEMA_VERSION);
    events.push(new Msg().bytes(1, nid).bytes(104, ni));
    const upd = new Msg().bytes(1, nid);
    event(102, nid, upd);
    upd.bytes(16, did);
  };

  // 54: Seiten
  let key = null, seq = 0;
  const pageNotes = [];
  for (let i = 0; i < pages.length; i++) {
    const pid = newUuid();
    key = keyAfter(key);
    const pe = new Msg().bytes(1, did).bytes(2, pid).bytes(3, lww(tid, 1)).bytes(4, lww(key, 1));
    tail(pe);
    const canvas = new Msg([[2, LEN, new Msg([[1, LEN, color([0.8667, 0.8667, 0.8667, 1])], [2, LEN, color([1, 1, 1, 1])]])]]);
    pe.bytes(17, new Msg([[1, LEN, canvas], [2, LEN, stamp(1)]]));
    events.push(new Msg().bytes(1, pid).bytes(54, pe));
    const nid = uuidPlus(pid);
    add('index.notes.pb', delimited([new Msg().bytes(1, nid).bytes(2, 'notes/' + nid)]));
    files.set('notes/' + nid, new Uint8Array(0));
    notesEvents(nid);
    pageNotes.push({ pid, nid });
  }
  // 10: aktuelle Seite
  const cur = new Msg().bytes(1, did).bytes(2, pageNotes[0].pid).bytes(3, 'PagingViewServiceUpdater:' + newUuid());
  events.push(new Msg().bytes(1, did).bytes(10, tail(cur)));

  // Striche: je Strich ein Metadaten- und ein Tinten-Datensatz; Seiten mit Strichen bekommen eine neue Notizversion
  for (let i = 0; i < pages.length; i++) {
    const recs = [];
    for (const s of pages[i].strokes) {
      const subs = (s.subpaths || [s.pts]).map(pts => pts.map(([x, y]) => [x * SCALE, y * SCALE])).filter(p => p.length);
      if (!subs.length) continue;
      const sid = newUuid(), st = stamp();
      recs.push(new Msg().bytes(1, sid).bytes(2, st).int(8, device).int(9, ++seq).int(14, DJB2_EMPTY).int(16, SCHEMA_VERSION));
      const b = new Msg().bytes(1, sid).bytes(2, bv41(ballpointTpl(s.thickness ?? thickness, subs))).bytes(4, color(s.color || rgba))
        .bytes(6, new Uint8Array(0)).bytes(7, new Msg([[1, LEN, stamp()]])).bytes(9, new Uint8Array(0)).bytes(15, st)
        .bytes(20, new Uint8Array(0)).int(21, SCHEMA_VERSION);
      recs.push(new Msg([[7, LEN, b]]));
    }
    if (recs.length) {
      files.set('notes/' + pageNotes[i].nid, delimited(recs));
      notesEvents(pageNotes[i].nid, rand63());
    }
  }
  files.set('index.events.pb', delimited(events));
  return zip([...files]);
}
