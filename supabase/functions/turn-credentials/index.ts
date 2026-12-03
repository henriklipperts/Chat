// Edge Function turn-credentials
// Gibt angemeldeten, nicht gesperrten Konten kurzlebige TURN-Zugangsdaten für Videoanrufe (calls.js).
// TURN leitet das Video weiter, wenn zwei Geräte sich nicht direkt erreichen (strenge WLANs, Mobilfunk).
// Anbieter: Cloudflare Realtime TURN (1.000 GB im Monat kostenlos).
//
// Deploy:  supabase functions deploy turn-credentials --no-verify-jwt
//          (die Funktion prüft das Anmelde-Token selbst, siehe unten; so klappt es auch mit den neuen Supabase-Schlüsseln)
// Secrets: TURN_KEY_ID, TURN_KEY_API_TOKEN  (Cloudflare Dashboard → Realtime → TURN Server → Create: ID und Token)
// (SUPABASE_URL, SUPABASE_ANON_KEY und SUPABASE_SERVICE_ROLE_KEY sind in Edge Functions automatisch vorhanden.)

import { createClient } from "npm:@supabase/supabase-js@2";

const TURN_KEY_ID = Deno.env.get("TURN_KEY_ID") ?? "";
const TURN_KEY_API_TOKEN = Deno.env.get("TURN_KEY_API_TOKEN") ?? "";
const TTL = 4 * 60 * 60;   // 4 Stunden

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  if (!TURN_KEY_ID || !TURN_KEY_API_TOKEN) return json(500, { error: "TURN nicht eingerichtet" });

  // Wer fragt? (Token aus dem Browser prüfen)
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user }, error } = await admin.auth.getUser(token);
  if (error || !user) return json(401, { error: "Nicht angemeldet" });
  const { data: prof } = await admin.from("profiles").select("banned_at").eq("id", user.id).maybeSingle();
  if (!prof || prof.banned_at) return json(403, { error: "Dein Konto ist gesperrt" });

  const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: TTL }),
  });
  if (!r.ok) { console.error("cloudflare turn", r.status, await r.text()); return json(502, { error: "TURN-Anbieter nicht erreichbar" }); }
  const data = await r.json();
  const list = Array.isArray(data?.iceServers) ? data.iceServers : data?.iceServers ? [data.iceServers] : [];
  // Browser mögen keine TURN-Adressen auf Port 53 (manche Anbieter liefern sie): herausfiltern
  const iceServers = list.map((s: { urls: string | string[]; username?: string; credential?: string }) => ({
    ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => !/:53(\?|$)/.test(u)),
  })).filter((s: { urls: string[] }) => s.urls.length);
  return json(200, { iceServers, ttl: TTL });
});
