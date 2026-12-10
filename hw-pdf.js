// Kleiner PDF-Schreiber für das Handschrift-Tool (ohne Bibliothek): mehrere Seiten, Papier und Tinte als Vektoren.
// Die Strichbreite folgt dem Stiftdruck: Jeder Strich wird in kurze Stücke mit eigener Breite geteilt (runde Enden),
// das sieht aus wie Kugelschreiber/Füller mit wechselndem Druck. Inhalte werden mit FlateDecode gepackt, wenn
// der Browser CompressionStream kann.

const te = new TextEncoder();
const n = v => (Math.round(v * 100) / 100).toString();

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
  catch { return null; }
}
function cat(parts) {
  let len = 0; for (const p of parts) len += p.length;
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// Tinte einer Seite als PDF-Befehle. strokes: [{ pts: [[x, y, p], …] }], y von oben; width = Grundbreite in pt.
export function inkOps(strokes, h, { rgb = [0.05, 0.1, 0.35], width = 0.85, pressure = 0.6 } = {}) {
  const ops = [`${rgb.map(n).join(' ')} RG 1 J 1 j`];
  // Druck 0..1 → Breitenfaktor; pressure = wie stark der Druck wirkt (0 = gleichmäßig wie Kugelschreiber)
  const wf = p => 1 + pressure * ((p ?? 0.5) - 0.5) * 1.2;
  for (const s of strokes) {
    const pts = s.pts; if (!pts?.length) continue;
    const base = s.width ?? width;
    if (pts.length === 1) { const [x, y, p] = pts[0]; ops.push(`${n(base * wf(p))} w ${n(x)} ${n(h - y)} m ${n(x + 0.01)} ${n(h - y)} l S`); continue; }
    // Stücke mit (fast) gleicher Breite zusammenfassen, damit die Datei klein bleibt
    let curW = null, run = [];
    const flush = () => { if (run.length > 1) ops.push(`${n(curW)} w ${run.map((q, i) => `${n(q[0])} ${n(h - q[1])} ${i ? 'l' : 'm'}`).join(' ')} S`); };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const w = Math.round(base * wf(((a[2] ?? 0.5) + (b[2] ?? 0.5)) / 2) * 20) / 20;
      if (w !== curW) { flush(); curW = w; run = [a]; }
      run.push(b);
    }
    flush();
  }
  return ops;
}

// pages: [{ ops: [string] }], size [w, h] in pt. Gibt die PDF-Bytes zurück.
export async function buildPdf(pages, size, { title = 'Handschrift' } = {}) {
  const [w, h] = size;
  const objs = [];   // Index i = Objekt i + 1
  const pageIds = pages.map((_, i) => 3 + i * 2);
  objs.push(te.encode('<< /Type /Catalog /Pages 2 0 R >>'));
  objs.push(te.encode(`<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map(id => id + ' 0 R').join(' ')}] >>`));
  for (let i = 0; i < pages.length; i++) {
    const contentId = pageIds[i] + 1;
    objs.push(te.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(w)} ${n(h)}] /Contents ${contentId} 0 R /Resources << >> >>`));
    const raw = te.encode(pages[i].ops.join('\n'));
    const z = raw.length > 200 ? await deflate(raw) : null;
    const data = z && z.length < raw.length ? z : raw;
    objs.push(cat([te.encode(`<< /Length ${data.length}${data === z ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), data, te.encode('\nendstream')]));
  }
  const esc = s => s.replace(/[\\()]/g, m => '\\' + m).replace(/[^\x20-\x7e]/g, '');
  objs.push(te.encode(`<< /Title (${esc(title)}) /Producer (Chat Handschrift) >>`));
  const infoId = objs.length;
  const parts = [te.encode('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')];
  let off = parts[0].length;
  const offsets = [];
  objs.forEach((o, i) => {
    const head = te.encode(`${i + 1} 0 obj\n`), tail = te.encode('\nendobj\n');
    offsets.push(off); parts.push(head, o, tail); off += head.length + o.length + tail.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  parts.push(te.encode(xref + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${off}\n%%EOF\n`));
  return cat(parts);
}
