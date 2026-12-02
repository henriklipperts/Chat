// HTML → Vorschau-Daten (Open Graph, Twitter Cards, <title>, meta description).
// Es wird nie HTML weitergereicht: alle Texte werden von Tags befreit, Entities dekodiert und gekürzt.

import { isPublicHttpsUrl } from "./net.ts";

export interface Preview {
  title: string | null;
  description: string | null;
  image: string | null;
  site_name: string | null;
  favicon: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  eacute: "é", egrave: "è", ecirc: "ê", aacute: "á", agrave: "à", acirc: "â", iacute: "í", oacute: "ó", uacute: "ú",
  ccedil: "ç", ntilde: "ñ", aring: "å", oslash: "ø", aelig: "æ",
  hellip: "…", ndash: "–", mdash: "—", middot: "·", bull: "•", laquo: "«", raquo: "»",
  lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", deg: "°", times: "×", shy: "",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return "";
      return String.fromCodePoint(cp);
    }
    return ENTITIES[e] ?? m;
  });
}

// Auf max Zeichen kürzen, ohne Emojis zu zerschneiden
export function clip(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max - 1).join("").trimEnd() + "…";
}

// Tags entfernen, Entities dekodieren, Steuer- und Bidi-Zeichen entfernen, Leerraum zusammenfassen
export function cleanText(raw: string | undefined | null, max: number): string | null {
  if (!raw) return null;
  const t = decodeEntities(raw.replace(/<[^>]*>/g, " "))
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ")
    .replace(/\s+/g, " ").trim();
  return t ? clip(t, max) : null;
}

// Attribute eines Tags: name="x" name='x' name=x
function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

const TAG = (name: string) => new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, "gi");

// Relative zu absoluten URLs; nur https, ohne Login, keine interne Adresse (die URL geht an den Client)
export function resolveHttps(raw: string | undefined | null, base: URL): string | null {
  if (!raw) return null;
  const v = decodeEntities(raw).trim();
  if (!v || v.length > 2048) return null;
  try {
    const u = new URL(v, base);
    return isPublicHttpsUrl(u) && u.href.length <= 2048 ? u.href : null;
  } catch { return null; }
}

export function parseHtml(htmlIn: string, base: URL): Preview {
  let html = htmlIn
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ");
  const end = html.search(/<\/head\s*>/i);
  if (end >= 0) html = html.slice(0, end);

  const meta = new Map<string, string>();
  for (const m of html.matchAll(TAG("meta"))) {
    const a = attrs(m[1]);
    if (a.content === undefined) continue;
    for (const k of [a.property, a.name, a.itemprop]) {
      const key = k?.trim().toLowerCase();
      if (key && !meta.has(key)) meta.set(key, a.content);
    }
  }
  const pick = (...keys: string[]) => {
    for (const k of keys) { const v = meta.get(k); if (v && v.trim()) return v; }
    return undefined;
  };

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1];
  const title = cleanText(pick("og:title", "twitter:title") ?? titleTag, 120);
  const description = cleanText(pick("og:description", "twitter:description", "description"), 200);
  const image = resolveHttps(pick("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"), base);
  const siteName = cleanText(pick("og:site_name", "application-name"), 60)
    ?? base.hostname.replace(/^www\./, "");

  // Favicon: apple-touch-icon bevorzugt (größer), sonst icon, sonst /favicon.ico
  let icon: string | undefined, touch: string | undefined;
  for (const m of html.matchAll(TAG("link"))) {
    const a = attrs(m[1]);
    const rel = (a.rel ?? "").toLowerCase().split(/\s+/);
    if (!a.href) continue;
    if (rel.includes("apple-touch-icon") && !touch) touch = a.href;
    else if (rel.includes("icon") && !icon) icon = a.href;
  }
  const favicon = resolveHttps(touch ?? icon, base) ?? resolveHttps("/favicon.ico", base);

  return { title, description, image, site_name: siteName, favicon };
}

// Zeichensatz: Header, dann <meta charset>, sonst UTF-8 (deutsche Seiten liefern teils ISO-8859-1)
export function decodeBody(bytes: Uint8Array, contentType: string): string {
  let label = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1];
  if (!label) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
    label = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}
