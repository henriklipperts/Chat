// Edge Function link-preview
// Holt eine Webseite serverseitig und liefert Titel, Beschreibung, Vorschaubild-URL, Seitenname und Favicon als JSON.
// Aufruf aus dem Browser (supabase-js): sb.functions.invoke('link-preview', { body: { url } })
//
// Deploy:  supabase functions deploy link-preview
//          (OHNE --no-verify-jwt: nur angemeldete Nutzer dürfen die Function aufrufen)
// Voraussetzung: migration-6.sql (Tabelle link_previews als Cache).
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY sind in Edge Functions automatisch vorhanden.
//
// Antwort: { ok: true, url, final_url, title, description, image, site_name, favicon }
//      oder { ok: false, url }   (keine Vorschau möglich: blockiert, kein HTML, Fehler, Zeitüberschreitung)

import { createClient } from "npm:@supabase/supabase-js@2";
import { PreviewError, safeFetch } from "./net.ts";
import { decodeBody, parseHtml, cleanText, resolveHttps, type Preview } from "./parse.ts";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const TIMEOUT_MS = 5000;
const TTL_OK_MS = 7 * 24 * 3600 * 1000;   // erfolgreiche Vorschauen: 7 Tage
const TTL_NEG_MS = 3600 * 1000;           // "keine Vorschau": 1 Stunde
const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const IMAGE_PATH = /\.(?:jpe?g|png|gif|webp|avif|bmp|svg)$/i;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Normalisierte URL für den Cache: Schema und Host klein (macht der URL-Parser), Standardport weg, ohne #Fragment
function normalize(u: URL): string {
  const c = new URL(u.href);
  c.hash = "";
  return c.href;
}

const isYouTube = (h: string) => /^(?:(?:www|m|music)\.)?youtube\.com$/.test(h) || h === "youtu.be";
const isConsent = (h: string) => h === "consent.youtube.com" || h === "consent.google.com";

// YouTube: oEmbed liefert Titel, Kanal und Thumbnail, auch wenn die HTML-Seite nur eine Zustimmungsseite zeigt
async function youtubeOembed(u: URL, signal: AbortSignal): Promise<Preview | null> {
  const api = new URL("https://www.youtube.com/oembed");
  api.searchParams.set("url", u.href);
  api.searchParams.set("format", "json");
  try {
    const r = await safeFetch(api, { signal, accept: ["application/json"] });
    const j = JSON.parse(new TextDecoder().decode(r.bytes)) as { title?: unknown; author_name?: unknown; thumbnail_url?: unknown };
    const title = cleanText(typeof j.title === "string" ? j.title : null, 120);
    if (!title) return null;
    return {
      title,
      description: cleanText(typeof j.author_name === "string" ? j.author_name : null, 200),
      image: resolveHttps(typeof j.thumbnail_url === "string" ? j.thumbnail_url : null, api),
      site_name: "YouTube",
      favicon: resolveHttps("/favicon.ico", api),
    };
  } catch (e) {
    console.error("oembed failed:", (e as Error).message);
    return null;
  }
}

type Result = { ok: true; url: string; final_url: string } & Preview | { ok: false; url: string };

async function build(u: URL): Promise<{ result: Result; cache: boolean }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  const fail = (reason: string, cache: boolean) => {
    console.error("no preview:", u.hostname, reason);
    return { result: { ok: false, url: u.href } as Result, cache };
  };
  try {
    let pv: Preview | null = null;
    let finalUrl = u;
    try {
      const page = await safeFetch(u, { signal: ac.signal, accept: HTML_TYPES, stopAt: /<\/head\s*>/i });
      finalUrl = page.finalUrl;
      if (!isConsent(finalUrl.hostname)) pv = parseHtml(decodeBody(page.bytes, page.contentType), finalUrl);
    } catch (e) {
      if (!isYouTube(u.hostname)) throw e;
    }
    if (isYouTube(u.hostname) && !pv?.title) pv = await youtubeOembed(u, ac.signal) ?? pv;

    if (!pv || (!pv.title && !pv.description && !pv.image)) return fail("no metadata", true);
    return {
      result: { ok: true, url: u.href, final_url: finalUrl.href, ...pv, title: pv.title ?? pv.site_name },
      cache: true,
    };
  } catch (e) {
    const reason = e instanceof PreviewError ? e.reason : ac.signal.aborted ? "timeout" : (e as Error).message;
    // Blockierte Ziele nicht zwischenspeichern (DNS kann sich ändern), alles andere kurz
    return fail(reason, !(e instanceof PreviewError && /^(blocked|dns)/.test(e.reason)));
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  // Nur angemeldete Konten. Die Plattform prüft die JWT-Signatur; zusätzlich muss es ein echter Nutzer sein
  // (der öffentliche anon-Key ist auch ein gültiges JWT, hat aber keinen Nutzer).
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "unauthorized" });
  const { data: auth, error: eA } = await sb.auth.getUser(token);
  if (eA || !auth.user || auth.user.is_anonymous) return json(401, { error: "unauthorized" });

  let input: unknown;
  try { input = (await req.json())?.url; } catch { return json(400, { error: "invalid json" }); }
  if (typeof input !== "string" || input.length > 2048) return json(400, { error: "invalid url" });
  let u: URL;
  try { u = new URL(input.trim()); } catch { return json(400, { error: "invalid url" }); }
  if (u.protocol !== "http:" && u.protocol !== "https:") return json(400, { error: "invalid url" });
  u.hash = "";

  // Direkte Bild-Links bekommen keine Karte
  if (IMAGE_PATH.test(u.pathname)) return json(200, { ok: false, url: u.href });

  const key = normalize(u);
  const hash = await sha256(key);

  const { data: row, error: eC } = await sb.from("link_previews").select("data,fetched_at").eq("url_hash", hash).maybeSingle();
  if (eC) console.error("cache read:", eC.message);
  if (row?.data) {
    const age = Date.now() - new Date(row.fetched_at as string).getTime();
    const d = row.data as { ok?: boolean };
    if (age < (d.ok ? TTL_OK_MS : TTL_NEG_MS)) return json(200, row.data);
  }

  const { result, cache } = await build(u);
  if (cache) {
    const { error: eW } = await sb.from("link_previews").upsert({ url_hash: hash, url: key, data: result, fetched_at: new Date().toISOString() });
    if (eW) console.error("cache write:", eW.message);
  }
  return json(200, result);
});
