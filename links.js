// Link-Erkennung für Nachrichtentext. Reine Funktionen ohne DOM, damit sie auch außerhalb des Browsers testbar sind.
// app.js baut daraus <a>-Elemente (nie HTML-Strings). Erlaubt sind nur http, https und mailto.

// Gängige Endungen für Adressen ohne http:// oder www. (z. B. beispiel.de/pfad).
const TLDS = 'de|com|org|net|edu|gov|info|eu|at|ch|io|co|uk|fr|it|es|nl|be|pl|se|dk|ru|us|ca|tv|me|ai|app|dev|xyz|online|shop|site|biz|ly|gl|cc|fm|gg|li|lu|cz|pt|gr|fi|ie|jp|cn|au|nz|br|mx';
const L = '\\p{L}\\p{N}';
const STOP = '\\s<>"«»“”„';   // beenden eine Adresse
const RE = new RegExp(
  // 1) http(s)://… oder www.…
  `(?:https?:\\/\\/|www\\.)[^${STOP}]+` +
  // 2) E-Mail-Adresse
  `|(?:mailto:)?[${L}._%+-]+@[${L}-]+(?:\\.[${L}-]+)*\\.\\p{L}{2,}` +
  // 3) Domain mit gängiger Endung, optional Port und Pfad
  `|(?:[${L}](?:[${L}-]*[${L}])?\\.)+(?:${TLDS})(?![${L}-]|\\.[${L}])(?::\\d{1,5})?(?:[/?#][^${STOP}]*)?`,
  'giu');
const BEFORE_BAD = /[\p{L}\p{N}_@/.:=&%+#~-]/u;   // davor darf kein Zeichen stehen, das mitten in einem Wort/einer Adresse liegt
const IMG_EXT = /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)$/i;
const MAX_LEN = 10000;                              // sehr lange Texte werden nicht durchsucht

const count = (s, ch) => s.split(ch).length - 1;

// Satzzeichen und überzählige schließende Klammern am Ende abschneiden
function trimEnd(s) {
  for (;;) {
    const c = s[s.length - 1];
    if (!c) return s;
    if ('.,;:!?\'*~'.includes(c)) { s = s.slice(0, -1); continue; }
    if ((c === ')' && count(s, ')') > count(s, '(')) || (c === ']' && count(s, ']') > count(s, '[')) || (c === '}' && count(s, '}') > count(s, '{'))) { s = s.slice(0, -1); continue; }
    return s;
  }
}

// Sehr lange Adressen kürzen: Domain + gekürzter Pfad. Der echte Link bleibt vollständig.
function shorten(text) {
  const d = text.replace(/^https?:\/\//i, '');
  if (d.length <= 48) return text;
  const i = d.search(/[/?#]/);
  if (i < 0) return d.slice(0, 47) + '…';
  const host = d.slice(0, i);
  return host + d.slice(i, i + Math.max(10, 44 - host.length)) + '…';
}

function toLink(raw) {
  const mail = /^(?:mailto:)?([^@/:]+@.+)$/i.exec(raw);
  if (mail && !/^(?:https?:\/\/|www\.)/i.test(raw) && !/[/?#]/.test(mail[1].split('@')[1])) {
    return { text: mail[1], href: 'mailto:' + mail[1], kind: 'mail' };
  }
  const hasScheme = /^https?:\/\//i.test(raw);
  const href = hasScheme ? raw : 'https://' + raw;
  let u; try { u = new URL(href); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;            // user:pass@host könnte ein anderes Ziel vortäuschen
  const h = u.hostname;
  if (!h.includes('.') || h.endsWith('.')) return null;
  if (!hasScheme && !/^www\./i.test(raw)) {
    // Bare Domain: Endung nur klein oder nur groß ("Ende.Es" am Satzanfang ohne Leerzeichen ist keine Adresse)
    const tldRaw = raw.split(/[/?#:]/)[0].split('.').pop();
    if (tldRaw !== tldRaw.toLowerCase() && tldRaw !== tldRaw.toUpperCase()) return null;
  }
  return { text: shorten(raw), href: u.href, kind: 'url', full: raw };
}

// Zerlegt Text in [{ text }] (normaler Text) und [{ text, href, title? }] (Link).
export function linkSegments(input) {
  const s = String(input ?? '');
  if (!s || s.length > MAX_LEN) return [{ text: s }];
  const out = []; let pos = 0;
  RE.lastIndex = 0;
  for (let m; (m = RE.exec(s));) {
    const start = m.index;
    if (start > 0 && BEFORE_BAD.test(s[start - 1])) continue;
    const raw = trimEnd(m[0]);
    if (!raw) continue;
    const link = toLink(raw);
    if (!link) continue;
    if (start > pos) out.push({ text: s.slice(pos, start) });
    const seg = { text: link.text, href: link.href };
    if (link.full && link.full !== link.text) seg.title = link.href;
    out.push(seg);
    pos = start + raw.length;
    RE.lastIndex = pos;
  }
  if (pos < s.length) out.push({ text: s.slice(pos) });
  return out.length ? out : [{ text: s }];
}

export const isImageUrl = href => { try { return IMG_EXT.test(new URL(href).pathname); } catch { return false; } };

// Erster http(s)-Link des Textes, für die Link-Vorschau (keine E-Mails, keine Direktlinks auf Bilder)
export function previewUrl(text) {
  for (const s of linkSegments(text)) if (s.href && s.href.startsWith('http') && !isImageUrl(s.href)) return s.href;
  return null;
}
