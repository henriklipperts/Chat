// Edge Function schrift-ki
// KI-Hilfe im Tab „Schrift“ (hw-ki.js): Aufgabe als Text oder Foto rein, fertiger Text zum Abschreiben raus.
// Die App spricht nie selbst mit Google: Nur diese Funktion kennt den Gemini-Schlüssel.
// Jede Anfrage wird vorher per ki_begin() abgebucht (Tageslimit pro Person, falls eingestellt; Ein/Aus im Admin-Bereich,
// migration-39.sql + migration-40.sql)
// und zurückgebucht, wenn Google nicht antwortet.
//
// Deploy:  supabase functions deploy schrift-ki --no-verify-jwt
//          (die Funktion prüft die Anmeldung selbst über ki_begin(); so klappt es auch mit den neuen Supabase-Schlüsseln)
// Secret:  GEMINI_API_KEY  (Google AI Studio → „Get API key“; kostenloser Tarif)
// (SUPABASE_URL, SUPABASE_ANON_KEY und SUPABASE_SERVICE_ROLE_KEY sind in Edge Functions automatisch vorhanden.)
//
// Aufruf:  sb.functions.invoke('schrift-ki', { body: { mode, grade, length, tone, task, image?: { mime, data }, prev?, action? } })
// Antwort: { text, left, limit, model }  oder  { error, code }   (code z. B. quota_day, quota_minute, limit, off)
//          left/limit sind null, wenn es kein Tageslimit gibt

import { createClient } from "npm:@supabase/supabase-js@2";
import { buildRequest, mapGeminiError, modelChain, readAnswer, validate } from "./logic.ts";

const KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// Fehler kommen mit Status 200 und { error, code } zurück, damit supabase-js die Meldung an die App durchreicht
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed", code: "method" }, 405);
  if (!KEY) return json({ error: "Die KI ist noch nicht eingerichtet (GEMINI_API_KEY fehlt).", code: "setup" });

  let body: unknown;
  try { body = await req.json(); } catch { return json({ error: "Ungültige Anfrage", code: "bad" }); }
  const v = validate(body);
  if ("error" in v) return json({ error: v.error, code: "bad" });
  const input = v.input;

  // Mit dem Token der Person: abbuchen (prüft Anmeldung, Sperre, Ein/Aus, Tageslimit)
  const auth = req.headers.get("authorization") ?? "";
  const user = createClient(URL_, ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who } = await user.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!who?.user) return json({ error: "Nicht angemeldet", code: "auth" }, 401);
  const begin = await user.rpc("ki_begin");
  if (begin.error) {
    const m = begin.error.message ?? "";
    if (m.includes("KI_AUS")) return json({ error: "Die KI-Hilfe ist gerade ausgeschaltet.", code: "off" });
    if (m.includes("KI_LIMIT")) return json({ error: m.replace(/^.*KI_LIMIT:\s*/, ""), code: "limit", left: 0 });
    if (/ki_begin|PGRST202|schema cache/i.test(m + (begin.error.code ?? ""))) return json({ error: "Die KI ist noch nicht eingerichtet (migration-39.sql fehlt).", code: "setup" });
    return json({ error: m || "Fehler", code: "denied" });
  }
  const { model, photo_model, left, limit } = begin.data as { model: string; photo_model?: string; left: number | null; limit: number | null };
  const back = left == null ? null : left + 1;   // nach dem Zurückbuchen

  const payload = JSON.stringify(buildRequest(input));
  let fail: ReturnType<typeof mapGeminiError> | null = null;
  for (const m of modelChain(model, photo_model || undefined, !!input.image)) {
    let r: Response;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": KEY, "Content-Type": "application/json" },
        body: payload,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      console.error("gemini fetch", m, String(e));
      fail = { status: 504, code: "timeout", error: "Die KI hat zu lange gebraucht. Versuch es mit einer kürzeren Aufgabe noch einmal." };
      break;
    }
    if (r.ok) {
      const ans = readAnswer(await r.json().catch(() => null));
      if ("text" in ans) return json({ text: ans.text, left, limit, model: m });
      await admin.rpc("ki_refund", { p_user: who.user.id });
      return json({ ...ans, left: back, limit });
    }
    const t = await r.text().catch(() => "");
    console.error("gemini", m, r.status, t.slice(0, 500));
    const e = mapGeminiError(r.status, t, m);
    // Kontingent-Meldungen sind die hilfreichsten: nicht von einem späteren „Modell fehlt“ überschreiben lassen
    if (!fail || !fail.code.startsWith("quota") || e.code.startsWith("quota")) fail = e;
    if (!e.retry) break;
  }
  await admin.rpc("ki_refund", { p_user: who.user.id });
  return json({ error: fail!.error, code: fail!.code, left: back, limit });
});
