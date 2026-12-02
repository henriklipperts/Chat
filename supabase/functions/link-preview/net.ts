// SSRF-Schutz und sicheres Abrufen für die Edge Function link-preview.
// Nur http/https auf Port 80/443, Hostnamen werden aufgelöst und alle privaten, Loopback-,
// Link-Local- und Metadaten-Adressen geblockt (bei jedem Redirect erneut). Höchstens 3 Weiterleitungen,
// höchstens 1 MB Antwort, gemeinsamer Timeout über den übergebenen AbortSignal.

export const USER_AGENT = "ChatLinkPreview/1.0";
export const MAX_BYTES = 1024 * 1024;
export const MAX_REDIRECTS = 3;

// Fehler mit kurzem Grund (nur fürs Log, der Client erfährt nur "keine Vorschau").
export class PreviewError extends Error {
  reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

/* ---------- IP-Adressen ---------- */

export function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

// IPv6 (auch "::", "::ffff:1.2.3.4") in 8 Gruppen à 16 Bit zerlegen
export function parseIPv6(input: string): number[] | null {
  let s = input.replace(/^\[|\]$/g, "");
  const z = s.indexOf("%");
  if (z >= 0) s = s.slice(0, z);
  if (!/^[0-9a-f:.]+$/i.test(s) || !s.includes(":")) return null;
  let tail: number[] = [];
  const last = s.slice(s.lastIndexOf(":") + 1);
  if (last.includes(".")) {
    const v4 = parseIPv4(last);
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    s = s.slice(0, s.lastIndexOf(":") + 1) + "0:0";
  }
  const parts = s.split("::");
  if (parts.length > 2) return null;
  const grp = (p: string) => (p === "" ? [] : p.split(":"));
  const head = grp(parts[0]), rest = parts.length === 2 ? grp(parts[1]) : [];
  if (parts.length === 1 && head.length !== 8) return null;
  if (parts.length === 2 && head.length + rest.length > 7) return null;
  const all = parts.length === 2
    ? [...head, ...Array(8 - head.length - rest.length).fill("0"), ...rest]
    : head;
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  const nums = all.map((g) => parseInt(g, 16));
  if (tail.length) { nums[6] = tail[0]; nums[7] = tail[1]; }
  return nums;
}

export function isBlockedIPv4(o: number[]): boolean {
  const [a, b, c] = o;
  return a === 0 || a === 10 || a === 127 || a >= 224                  // 0/8, 10/8, loopback, Multicast und reserviert (inkl. 255.255.255.255)
    || (a === 100 && b >= 64 && b <= 127)                              // 100.64/10 (CGNAT)
    || (a === 169 && b === 254)                                        // 169.254/16 (Link-Local, Cloud-Metadaten)
    || (a === 172 && b >= 16 && b <= 31)                               // 172.16/12
    || (a === 192 && b === 0 && (c === 0 || c === 2))                  // 192.0.0/24, 192.0.2/24
    || (a === 192 && b === 168)                                        // 192.168/16
    || (a === 192 && b === 88 && c === 99)                             // 6to4-Relay
    || (a === 198 && (b === 18 || b === 19))                           // Benchmark
    || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113); // Dokumentation
}

export function isBlockedIPv6(g: number[]): boolean {
  if ((g[0] & 0xe000) !== 0x2000) return true;                         // nur globales Unicast 2000::/3 erlaubt (blockt ::, ::1, fc00::/7, fe80::/10, ff00::/8, ::ffff:x, 64:ff9b::/96 …)
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true;  // Dokumentation, Teredo
  if (g[0] === 0x2002) return isBlockedIPv4([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255]); // 6to4 mit eingebetteter IPv4
  return false;
}

// Unlesbare Adressen gelten als geblockt
export function isBlockedIp(ip: string): boolean {
  const v4 = parseIPv4(ip);
  if (v4) return isBlockedIPv4(v4);
  const v6 = parseIPv6(ip);
  return v6 ? isBlockedIPv6(v6) : true;
}

// Hostnamen, die nie öffentlich sind (ohne DNS-Abfrage prüfbar)
export function isBlockedHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/\.+$/, "");
  if (!h || !h.includes(".")) return true;                             // "localhost", "intranet", "redis" …
  return h === "localhost" || /\.(localhost|internal|local|localdomain|home\.arpa|in-addr\.arpa|ip6\.arpa)$/.test(h);
}

// Nur für Bild-/Favicon-URLs, die an den Client gehen: https, kein Login, keine interne Adresse
export function isPublicHttpsUrl(u: URL): boolean {
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (u.hostname.startsWith("[") || parseIPv4(u.hostname)) return !isBlockedIp(u.hostname);
  return !isBlockedHostname(u.hostname);
}

/* ---------- DNS ---------- */

async function dohLookup(host: string, type: "A" | "AAAA", signal: AbortSignal): Promise<string[]> {
  const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
    headers: { accept: "application/dns-json" }, signal,
  });
  if (!r.ok) throw new Error("doh " + r.status);
  const j = await r.json() as { Answer?: { type: number; data: string }[] };
  const want = type === "A" ? 1 : 28;
  return (j.Answer ?? []).filter((a) => a.type === want).map((a) => a.data);
}

// Alle A- und AAAA-Adressen. Zuerst der Systemresolver; ist Deno.resolveDns in der Umgebung nicht verfügbar,
// Rückfall auf DNS-over-HTTPS.
export async function resolveAll(host: string, signal: AbortSignal): Promise<string[]> {
  const out: string[] = [];
  let fallback = false;
  for (const type of ["A", "AAAA"] as const) {
    try {
      out.push(...await Deno.resolveDns(host, type));
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) continue;               // keine Einträge dieses Typs
      fallback = true;
    }
  }
  if (!out.length && fallback) {
    for (const type of ["A", "AAAA"] as const) {
      try { out.push(...await dohLookup(host, type, signal)); } catch { /* weiter */ }
    }
  }
  return out;
}

export async function assertSafeUrl(u: URL, signal: AbortSignal): Promise<void> {
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new PreviewError("blocked: protocol");
  if (u.username || u.password) throw new PreviewError("blocked: credentials");
  if (u.port && u.port !== "80" && u.port !== "443") throw new PreviewError("blocked: port");
  const host = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (host.startsWith("[") || parseIPv4(host)) {                       // IP-Adresse direkt (der URL-Parser normalisiert 0x7f.1, 2130706433 usw. zu a.b.c.d)
    if (isBlockedIp(host)) throw new PreviewError("blocked: ip");
    return;
  }
  if (isBlockedHostname(host)) throw new PreviewError("blocked: hostname");
  const ips = await resolveAll(host, signal);
  if (!ips.length) throw new PreviewError("dns: no records");
  if (ips.some(isBlockedIp)) throw new PreviewError("blocked: resolves to private address");
}

/* ---------- Abrufen ---------- */

export interface Fetched {
  finalUrl: URL;
  contentType: string;
  bytes: Uint8Array;
}

// Folgt Weiterleitungen von Hand (jeder Schritt wird neu geprüft) und liest höchstens MAX_BYTES.
// accept: erlaubte Content-Types (ohne Parameter), z. B. ["text/html", "application/xhtml+xml"].
// stopAt: Lesen beenden, sobald dieses (ASCII-)Muster im Strom vorkam, z. B. /<\/head\s*>/i.
export async function safeFetch(
  start: URL,
  opts: { signal: AbortSignal; accept: string[]; stopAt?: RegExp },
): Promise<Fetched> {
  let cur = start;
  for (let hop = 0; ; hop++) {
    await assertSafeUrl(cur, opts.signal);
    const res = await fetch(cur.href, {
      method: "GET",
      redirect: "manual",
      signal: opts.signal,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept": opts.accept.join(",") + ",*/*;q=0.1",
        "Accept-Language": "de,en;q=0.8",
      },
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      await res.body?.cancel();
      if (!loc) throw new PreviewError("redirect without location");
      if (hop >= MAX_REDIRECTS) throw new PreviewError("too many redirects");
      try { cur = new URL(loc, cur); } catch { throw new PreviewError("bad redirect"); }
      continue;
    }
    if (!res.ok) { await res.body?.cancel(); throw new PreviewError("http " + res.status); }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const mime = contentType.split(";")[0].trim();
    if (!opts.accept.includes(mime)) { await res.body?.cancel(); throw new PreviewError("not html: " + (mime || "none")); }
    if (!res.body) throw new PreviewError("empty body");

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0, scan = "";
    try {
      while (total < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        const room = MAX_BYTES - total;
        const part = value.length > room ? value.subarray(0, room) : value;
        chunks.push(part); total += part.length;
        if (opts.stopAt) {
          scan = (scan.slice(-32) + new TextDecoder("latin1").decode(part));
          if (opts.stopAt.test(scan)) break;
        }
      }
    } finally {
      try { await reader.cancel(); } catch { /* egal */ }               // Stream abbrechen, nichts weiter laden
    }
    const bytes = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { bytes.set(c, off); off += c.length; }
    return { finalUrl: cur, contentType, bytes };
  }
}
