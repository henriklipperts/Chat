// Edge Function send-push
// Wird vom Datenbank-Trigger "messages_push" bei jeder neuen Nachricht aufgerufen
// und verschickt Web-Push-Nachrichten an alle anderen Mitglieder des Raums.
// Außerdem vom Trigger "video_notifications_push" (migration-25.sql): Likes, Kommentare, neue Follower
// und neue Videos von Leuten, denen man folgt, an genau eine Person (abschaltbar in video_prefs).
// Außerdem (migration-27.sql): Trigger "site_questions_push" / "site_questions_remind_push" bei einer neuen Frage
// vom Admin bzw. einer Erinnerung → Push an alle, an die die Frage geht und die noch nicht geantwortet haben.
// Außerdem (migration-42.sql): Trigger "game_pushes_push" → „Du bist dran“, Remis-Angebot, Herausforderung angenommen/abgelehnt,
// Spiel vorbei, jeweils an genau eine Person.
//
// Deploy:  supabase functions deploy send-push --no-verify-jwt
// Secrets: WEBHOOK_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
// (SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY sind in Edge Functions automatisch vorhanden.)

import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET") ?? "";
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

let vapidReady = false;
function initVapid(): boolean {
  if (vapidReady) return true;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return false;
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  return vapidReady = true;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Vergleich ohne frühen Abbruch, damit die Antwortzeit nichts über das Secret verrät.
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

// Auf 100 Zeichen kürzen, ohne Emojis in der Mitte zu zerschneiden.
function clip(s: string, max = 100): string {
  const chars = Array.from(s.replace(/\s+/g, " ").trim());
  return chars.length <= max ? chars.join("") : chars.slice(0, max - 1).join("") + "…";
}

// Kommt „@name“ im Text vor? Davor kein Namenszeichen, danach weder Namenszeichen noch „.“ plus Namenszeichen.
// Namen dürfen seit migration-36.sql Leerzeichen, Emoji und Umlaute enthalten („@Max 🔥“); Namenszeichen sind alle Buchstaben.
function mentions(text: string, name: string): boolean {
  const t = text.toLowerCase(), n = "@" + name.toLowerCase(), ch = /[\p{L}\p{N}_-]/u;
  for (let i = t.indexOf(n); i >= 0; i = t.indexOf(n, i + 1)) {
    const before = i === 0 ? "" : t[i - 1], after = t[i + n.length] ?? "", after2 = t[i + n.length + 1] ?? "";
    if (before && /[\p{L}\p{N}_.@-]/u.test(before)) continue;
    if (ch.test(after) || (after === "." && ch.test(after2))) continue;
    return true;
  }
  return false;
}

interface MessageRecord {
  id: number;
  room_id: string;
  user_id: string;
  body: string | null;
  media_type: string | null;
  media?: unknown[] | null;
  call_id?: string | null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  const secret = req.headers.get("x-webhook-secret") ?? "";
  if (!WEBHOOK_SECRET || !safeEqual(secret, WEBHOOK_SECRET)) return json(401, { error: "unauthorized" });

  if (!initVapid()) {
    console.error("VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY oder VAPID_SUBJECT fehlt");
    return json(500, { error: "vapid not configured" });
  }

  let payload: { type?: string; table?: string; record?: MessageRecord };
  try { payload = await req.json(); } catch { return json(400, { error: "invalid json" }); }
  if (payload.table === "video_notifications") {
    if (payload.type !== "INSERT") return json(200, { skipped: "not new" });
    return await videoPush(payload.record as unknown as VideoNotification);
  }
  if (payload.table === "game_pushes") {
    if (payload.type !== "INSERT") return json(200, { skipped: "not new" });
    return await gamePush(payload.record as unknown as GamePushRecord);
  }
  if (payload.table === "site_questions") return await questionPush(payload.type ?? "", payload.record as unknown as QuestionRecord);
  const m = payload.record;
  if (payload.type !== "INSERT" || !m?.room_id || !m.user_id) return json(200, { skipped: "not a new message" });

  // Alle Mitglieder außer dem Absender. Stumm geschaltete Chats (migration-24.sql, room_members.muted) bekommen keinen
  // Push, außer bei einer @-Erwähnung oder einem Anruf. Ohne migration-24.sql fehlt die Spalte: dann wie früher alle.
  // (Chat-Anfragen brauchen hier nichts: Wer angefragt wird, ist noch kein Mitglied und bekommt deshalb keinen Push.)
  type Mem = { user_id: string; muted?: boolean };
  let memRes: { data: Mem[] | null; error: unknown } = await sb.from("room_members").select("user_id,muted").eq("room_id", m.room_id).neq("user_id", m.user_id);
  if (memRes.error) memRes = await sb.from("room_members").select("user_id").eq("room_id", m.room_id).neq("user_id", m.user_id);
  const { data: members, error: eM } = memRes;
  if (eM) { console.error("room_members", eM); return json(500, { error: "db error" }); }
  const userIds = (members ?? []).map((x) => x.user_id as string);
  const muted = new Set((members ?? []).filter((x) => x.muted === true).map((x) => x.user_id as string));
  if (!userIds.length) return json(200, { sent: 0 });

  const { data: allSubs, error: eS } = await sb
    .from("push_subscriptions").select("endpoint,p256dh,auth,user_id").in("user_id", userIds);
  if (eS) { console.error("push_subscriptions", eS); return json(500, { error: "db error" }); }
  if (!allSubs?.length) return json(200, { sent: 0 });

  const [{ data: sender }, roomRes] = await Promise.all([
    sb.from("profiles").select("username,avatar_path").eq("id", m.user_id).maybeSingle(),
    sb.from("rooms").select("name,kind,avatar_path").eq("id", m.room_id).maybeSingle(),
  ]);
  // Rückfall für den Fall, dass migration-4.sql (Spalte rooms.avatar_path) noch nicht ausgeführt wurde
  const room = roomRes.error
    ? (await sb.from("rooms").select("name,kind").eq("id", m.room_id).maybeSingle()).data as { name: string | null; kind: string; avatar_path?: string | null } | null
    : roomRes.data;
  const who = sender?.username ?? "Neue Nachricht";
  const title = room?.kind === "group" ? `${who} in ${room.name ?? "Gruppe"}` : who;
  const nPics = Array.isArray(m.media) ? m.media.length : 1;
  const body = m.media_type === "image" ? (m.body ? `📷 ${clip(m.body)}` : nPics > 1 ? `📷 ${nPics} Fotos` : "📷 Foto")
    : m.media_type === "audio" ? "🎤 Sprachnachricht"
    : m.media_type === "sound" ? `🔊 ${clip(m.body ?? "Sound")}`
    : m.media_type === "video" ? (m.body ? `🎬 ${clip(m.body)}` : "🎬 Video")
    : m.media_type === "file" ? `📎 ${clip(m.body || (Array.isArray(m.media) ? String((m.media[0] as { n?: string })?.n ?? "") : "") || "Datei")}`
    : clip(m.body ?? "");

  // Bild der Benachrichtigung: Gruppenbild, im Privatchat das Profilbild des Absenders (öffentlicher Bucket "avatars")
  const avatarPath = room?.kind === "group" ? room?.avatar_path : sender?.avatar_path;
  const icon = avatarPath ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/avatars/${avatarPath}` : undefined;
  // Videoanruf (migration-16.sql): eigene Mitteilung, bleibt stehen, bis man reagiert
  if (m.call_id) {
    const callTitle = room?.kind === "group" ? `📹 ${who} startet einen Videoanruf in ${room.name ?? "der Gruppe"}` : `📹 ${who} ruft dich an`;
    const callMsg = JSON.stringify({ title: callTitle, body: "Videoanruf · Tippe, um die App zu öffnen", tag: `call-${m.call_id}`, url: `#room=${m.room_id}`, icon, call: true });
    let sentC = 0, removedC = 0;
    await Promise.all(allSubs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, callMsg, { TTL: 60, urgency: "high" });
        sentC++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint); removedC++; }
        else console.error("push failed", code, (e as Error).message);
      }
    }));
    return json(200, { sent: sentC, removed: removedC, call: true });
  }
  const message = JSON.stringify({ title, body, tag: m.room_id, url: `#room=${m.room_id}`, icon });
  // @-Erwähnungen in Gruppen: Erwähnte bekommen „… hat dich in … erwähnt“ (gleiche Regeln wie extras.js in der App)
  const mentioned = new Set<string>();
  if (room?.kind === "group" && (m.body ?? "").includes("@")) {
    const { data: names } = await sb.from("profiles").select("id,username").in("id", userIds);
    for (const u of names ?? []) if (mentions(m.body ?? "", u.username as string)) mentioned.add(u.id as string);
  }
  const mentionMessage = JSON.stringify({ title: `${who} hat dich in ${room?.name ?? "einer Gruppe"} erwähnt`, body, tag: m.room_id, url: `#room=${m.room_id}`, icon });
  const subs = allSubs.filter((s) => !muted.has(s.user_id) || mentioned.has(s.user_id));
  if (!subs.length) return json(200, { sent: 0, muted: muted.size });

  let sent = 0, removed = 0, failed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        mentioned.has(s.user_id) ? mentionMessage : message,
        { TTL: 60 * 60 * 24, urgency: "high" },
      );
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) {
        // Gerät hat sich abgemeldet oder die Anmeldung ist abgelaufen
        await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        removed++;
      } else {
        failed++;
        console.error("push failed", code, (e as Error).message);
      }
    }
  }));

  return json(200, { sent, removed, failed });
});

/* ---------- Fragen vom Admin (migration-21.sql + migration-27.sql) ---------- */
interface QuestionRecord {
  id: string;
  kind: string;
  title: string;
  audience: string[] | null;
  created_by: string | null;
  ends_at: string | null;
  closed_at: string | null;
}

async function questionPush(type: string, q: QuestionRecord | undefined): Promise<Response> {
  if ((type !== "INSERT" && type !== "UPDATE") || !q?.id) return json(200, { skipped: "not a question event" });
  if (q.closed_at || (q.ends_at && Date.parse(q.ends_at) <= Date.now())) return json(200, { skipped: "question not open" });
  const reminder = type === "UPDATE";

  // Empfänger: an wen die Frage geht (null = alle), ohne gesperrte Konten, ohne den Admin selbst, ohne wer schon geantwortet hat.
  // Bewusst ohne Stumm-Schalter: Fragen vom Admin sind wichtig und kommen immer.
  let pq = sb.from("profiles").select("id").is("banned_at", null);
  if (Array.isArray(q.audience)) pq = pq.in("id", q.audience);
  const [{ data: people, error: eP }, { data: answered, error: eA }] = await Promise.all([
    pq,
    sb.from("site_question_answers").select("user_id").eq("question_id", q.id),
  ]);
  if (eP || eA) { console.error("question targets", eP ?? eA); return json(500, { error: "db error" }); }
  const done = new Set((answered ?? []).map((a) => a.user_id as string));
  const userIds = (people ?? []).map((p) => p.id as string).filter((id) => id !== q.created_by && !done.has(id));
  if (!userIds.length) return json(200, { sent: 0 });

  // In Portionen, damit die Liste in der Adresszeile nicht zu lang wird
  const subs: { endpoint: string; p256dh: string; auth: string }[] = [];
  for (let i = 0; i < userIds.length; i += 100) {
    const { data, error } = await sb.from("push_subscriptions").select("endpoint,p256dh,auth").in("user_id", userIds.slice(i, i + 100));
    if (error) { console.error("push_subscriptions", error); return json(500, { error: "db error" }); }
    subs.push(...(data ?? []));
  }
  if (!subs.length) return json(200, { sent: 0 });

  const notice = q.kind === "notice";
  const title = reminder
    ? (notice ? "📢 Erinnerung: Ankündigung vom Admin" : "❓ Erinnerung: Frage vom Admin wartet auf dich")
    : (notice ? "📢 Neue Ankündigung vom Admin" : "❓ Neue Frage vom Admin");
  const body = clip(q.title ?? "") + (notice ? "" : " · Tippe zum Antworten");
  // So lange zustellen, wie die Frage offen ist (höchstens 3 Tage)
  const ttl = Math.max(60, Math.min(3 * 24 * 3600, q.ends_at ? Math.floor((Date.parse(q.ends_at) - Date.now()) / 1000) : 3 * 24 * 3600));
  const message = JSON.stringify({ title, body, tag: `frage-${q.id}`, url: "#frage" });

  let sent = 0, removed = 0, failed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message, { TTL: ttl, urgency: "high" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint); removed++; }
      else { failed++; console.error("push failed", code, (e as Error).message); }
    }
  }));
  return json(200, { sent, removed, failed, question: q.id, reminder });
}

// ---------- Video-Mitteilungen (migration-25.sql) ----------
interface VideoNotification {
  id: number;
  user_id: string;
  kind: "like" | "comment" | "reply" | "follow" | "new_video";
  video_id: string | null;
  actor_ids: string[] | null;
  body: string | null;
}
const PREF: Record<string, string> = { like: "push_likes", comment: "push_comments", reply: "push_comments", follow: "push_follows", new_video: "push_new_videos" };

async function videoPush(n: VideoNotification): Promise<Response> {
  if (!n?.user_id || !PREF[n.kind]) return json(200, { skipped: "invalid" });
  const { data: prefs } = await sb.from("video_prefs").select("*").eq("user_id", n.user_id).maybeSingle();
  if (prefs && (prefs as Record<string, unknown>)[PREF[n.kind]] === false) return json(200, { skipped: "turned off" });
  const { data: subs, error: eS } = await sb.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", n.user_id);
  if (eS) { console.error("push_subscriptions", eS); return json(500, { error: "db error" }); }
  if (!subs?.length) return json(200, { sent: 0 });
  const actor = n.actor_ids?.[0];
  const [{ data: who }, { data: video }] = await Promise.all([
    actor ? sb.from("profiles").select("username,avatar_path").eq("id", actor).maybeSingle() : Promise.resolve({ data: null }),
    n.video_id ? sb.from("videos").select("description,ext_title").eq("id", n.video_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const name = (who as { username?: string } | null)?.username ?? "Jemand";
  const v = video as { description?: string; ext_title?: string } | null;
  const what = clip(v?.description || v?.ext_title || "", 80);
  const text: Record<string, [string, string]> = {
    like: [`❤️ Dein Video gefällt ${name}`, what || "Tippe, um es anzusehen"],
    comment: [`💬 ${name} hat dein Video kommentiert`, clip(n.body ?? "")],
    reply: [`💬 ${name} hat auf deinen Kommentar geantwortet`, clip(n.body ?? "")],
    follow: [`${name} folgt dir jetzt`, "Videos · Tippe, um zurückzufolgen"],
    new_video: [`🎬 ${name} hat ein neues Video gepostet`, what || "Tippe, um es anzusehen"],
  };
  const [title, body] = text[n.kind];
  const avatarPath = (who as { avatar_path?: string } | null)?.avatar_path;
  const icon = avatarPath ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/avatars/${avatarPath}` : undefined;
  const url = n.kind === "follow" || !n.video_id ? "#videos=notifs" : `#video=${n.video_id}`;
  const msg = JSON.stringify({ title, body, tag: `vid-${n.kind}-${n.video_id ?? "f"}`, url, icon });
  let sent = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, msg, { TTL: 60 * 60 * 24, urgency: "normal" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint); removed++; }
      else console.error("push failed", code, (e as Error).message);
    }
  }));
  return json(200, { sent, removed, video: true });
}

// ---------- Spiele (migration-42.sql) ----------
interface GamePushRecord { id: number; user_id: string; game_id: string; kind: string; actor: string | null }
const GAME_TITLE: Record<string, string> = { chess: "Schach", ttt: "Tic Tac Toe", c4: "Vier gewinnt", rps: "Schere, Stein, Papier" };
const REASON: Record<string, string> = {
  checkmate: "Schachmatt", stalemate: "Patt", material: "zu wenig Material", repetition: "dreifache Wiederholung",
  fifty: "50-Züge-Regel", agreed: "Remis vereinbart", timeout: "Zeit abgelaufen",
};

async function gamePush(n: GamePushRecord): Promise<Response> {
  if (!n?.user_id || !n.game_id) return json(200, { skipped: "invalid" });
  const [{ data: g }, { data: subs, error: eS }] = await Promise.all([
    sb.from("games").select("id,room_id,kind,status,reason,winner,resigned,player_x,player_o,turn").eq("id", n.game_id).maybeSingle(),
    sb.from("push_subscriptions").select("endpoint,p256dh,auth").eq("user_id", n.user_id),
  ]);
  if (eS) { console.error("push_subscriptions", eS); return json(500, { error: "db error" }); }
  if (!g || !subs?.length) return json(200, { sent: 0 });
  // „Du bist dran“ nur, wenn es noch stimmt (der Push kommt evtl. Sekunden später)
  const me = n.user_id, pc = g.player_x === me ? 1 : g.player_o === me ? 2 : 0;
  if (n.kind === "turn" && (g.status !== "active" || g.turn !== pc)) return json(200, { skipped: "not your turn anymore" });
  const opp = pc === 1 ? g.player_o : g.player_x;
  const { data: who } = await sb.from("profiles").select("username,avatar_path").eq("id", n.actor ?? opp ?? "").maybeSingle();
  const name = (who as { username?: string } | null)?.username ?? "Dein Gegner";
  const game = GAME_TITLE[g.kind as string] ?? "Spiel";
  const icon = (who as { avatar_path?: string } | null)?.avatar_path
    ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/avatars/${(who as { avatar_path: string }).avatar_path}` : undefined;
  let title = "", body = "";
  if (n.kind === "turn") { title = `♟️ Du bist dran`; body = `${game} gegen ${name}`; }
  else if (n.kind === "draw") { title = `🤝 ${name} bietet Remis an`; body = `${game} · Tippe zum Annehmen oder Ablehnen`; }
  else if (n.kind === "accepted") { title = `✅ ${name} hat angenommen`; body = `${game} läuft. ${g.turn === pc ? "Du bist dran." : ""}`.trim(); }
  else if (n.kind === "declined") { title = `${name} hat abgelehnt`; body = game; }
  else if (n.kind === "over") {
    if (g.status === "cancelled") { title = `${game} abgebrochen`; body = `gegen ${name} · zählt nicht`; }
    else if (g.status === "draw") { title = `🤝 Remis gegen ${name}`; body = `${game}${g.reason && REASON[g.reason] ? " · " + REASON[g.reason] : ""}`; }
    else if (g.winner === me) { title = `🏆 Du hast gewonnen`; body = `${game} gegen ${name}${g.resigned ? " · aufgegeben" : g.reason && REASON[g.reason] ? " · " + REASON[g.reason] : ""}`; }
    else { title = `${game}: ${name} hat gewonnen`; body = g.reason && REASON[g.reason] ? REASON[g.reason] : "Revanche?"; }
  } else return json(200, { skipped: "unknown kind" });
  const msg = JSON.stringify({ title, body, tag: `game-${g.id}`, url: `#room=${g.room_id}`, icon });
  let sent = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, msg, { TTL: 60 * 60 * 24, urgency: "high" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { await sb.from("push_subscriptions").delete().eq("endpoint", s.endpoint); removed++; }
      else console.error("push failed", code, (e as Error).message);
    }
  }));
  return json(200, { sent, removed, game: true });
}
