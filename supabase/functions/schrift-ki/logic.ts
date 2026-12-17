// Reine Logik der Edge Function schrift-ki (ohne Netz), damit sie auch unter Node getestet werden kann
// (tests/unit/ki.test.mjs läuft mit node --experimental-strip-types). Nur Typen, die Node wegstreichen kann.

export const MODES: Record<string, { t: string; how: string }> = {
  aufsatz: {
    t: "Aufsatz / Erörterung",
    how: "Schreibe einen zusammenhängenden Aufsatz bzw. eine Erörterung mit Einleitung, Hauptteil (Argumente mit Begründung und Beispiel) und Schluss. Absätze durch eine Leerzeile trennen. Keine Zwischenüberschriften, außer die Aufgabe verlangt sie.",
  },
  mathe: {
    t: "Mathe mit Rechenweg",
    how: "Löse die Aufgabe Schritt für Schritt mit vollständigem Rechenweg, so wie man ihn ins Heft schreibt: jede Umformung in eine eigene Zeile, kurze Erklärung nur wo nötig, am Ende eine Zeile, die mit „Antwort:“ oder „Ergebnis:“ beginnt. Teilaufgaben mit a), b), c) kennzeichnen. Rechne sorgfältig und prüfe das Ergebnis.",
  },
  vokabeln: {
    t: "Vokabeln",
    how: "Erstelle eine Vokabelliste: pro Zeile genau ein Eintrag im Format „Fremdwort - deutsche Bedeutung“. Bei Verben die Grundform, bei Nomen den Artikel. Keine Einleitung, keine Nummerierung.",
  },
  zusammenfassung: {
    t: "Zusammenfassung",
    how: "Schreibe eine sachliche Zusammenfassung im Präsens: zuerst ein Einleitungssatz (Titel, Autor/Quelle, Thema, falls bekannt), dann die wichtigsten Inhalte in sinnvoller Reihenfolge, ohne eigene Wertung und ohne wörtliche Rede.",
  },
  protokoll: {
    t: "Protokoll",
    how: "Schreibe ein Protokoll (z. B. Versuchsprotokoll oder Stundenprotokoll) mit diesen Zeilen als Gliederung, jeweils als eigene Zeile mit Doppelpunkt: Thema:, Datum:, Material:, Durchführung:, Beobachtung:, Auswertung: (nur die Teile, die zur Aufgabe passen). Unter jedem Punkt kurze, vollständige Sätze.",
  },
  antwort: {
    t: "Fragen beantworten",
    how: "Beantworte die Fragen bzw. Aufgaben der Reihe nach in vollständigen Sätzen. Nummerierung der Aufgabe übernehmen (1., 2., a), b) …).",
  },
};
export const LENGTHS: Record<string, { t: string; words: string; tokens: number }> = {
  kurz: { t: "Kurz", words: "etwa 80 bis 150 Wörter", tokens: 2048 },
  mittel: { t: "Mittel", words: "etwa 200 bis 350 Wörter", tokens: 3072 },
  lang: { t: "Lang", words: "etwa 400 bis 650 Wörter", tokens: 4096 },
};
export const TONES: Record<string, { t: string; how: string }> = {
  schueler: { t: "Wie ein Schüler", how: "Schreibe natürlich, so wie ein guter Schüler dieser Klassenstufe selbst schreiben würde: einfache, klare Sätze, keine Fremdwörter, die man in dem Alter nicht benutzt, keine perfekt polierten Formulierungen." },
  sachlich: { t: "Sachlich", how: "Schreibe sachlich und klar." },
  locker: { t: "Locker", how: "Schreibe locker und persönlich, aber trotzdem ordentlich und ohne Umgangssprache, die in der Schule nicht passt." },
};
export const ACTIONS: Record<string, string> = {
  kuerzer: "Kürze den Text deutlich (ungefähr auf zwei Drittel), behalte die wichtigsten Punkte.",
  laenger: "Mache den Text ausführlicher (ungefähr anderthalbmal so lang): mehr Begründungen, Beispiele oder Zwischenschritte.",
  anders: "Formuliere den Text komplett neu mit anderen Worten und anderem Satzbau, gleicher Inhalt und gleiche Länge.",
  einfacher: "Schreibe den Text einfacher: kürzere Sätze, leichtere Wörter, gleicher Inhalt.",
};
export const MAX_TASK = 6000;
export const MAX_PREV = 12000;
export const MAX_IMAGE_B64 = 5_600_000;   // ~4 MB Bild
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

export type KiInput = {
  mode: string; grade: number; length: string; tone: string; task: string;
  image?: { mime: string; data: string } | null; prev?: string; action?: string;
};

// Prüft die Eingabe aus dem Browser. Gibt eine deutsche Fehlermeldung oder die bereinigte Eingabe zurück.
export function validate(b: unknown): { error: string } | { input: KiInput } {
  const o = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const mode = String(o.mode ?? "antwort");
  if (!MODES[mode]) return { error: "Unbekannte Art der Aufgabe" };
  const length = String(o.length ?? "mittel");
  if (!LENGTHS[length]) return { error: "Unbekannte Länge" };
  const tone = String(o.tone ?? "schueler");
  if (!TONES[tone]) return { error: "Unbekannter Ton" };
  const grade = Math.round(Number(o.grade ?? 8));
  if (!(grade >= 1 && grade <= 13)) return { error: "Klassenstufe 1 bis 13" };
  const task = typeof o.task === "string" ? o.task.trim() : "";
  if (task.length > MAX_TASK) return { error: `Die Aufgabe ist zu lang (höchstens ${MAX_TASK} Zeichen).` };
  let image: KiInput["image"] = null;
  if (o.image != null) {
    const im = o.image as Record<string, unknown>;
    const mime = String(im.mime ?? ""), data = String(im.data ?? "");
    if (!IMAGE_TYPES.includes(mime)) return { error: "Dieses Bildformat geht nicht. Bitte JPG oder PNG." };
    if (!data || data.length > MAX_IMAGE_B64 || !/^[A-Za-z0-9+/]+=*$/.test(data)) return { error: "Das Foto ist zu groß oder kaputt." };
    image = { mime, data };
  }
  const action = o.action == null ? undefined : String(o.action);
  if (action !== undefined && !ACTIONS[action]) return { error: "Unbekannte Änderung" };
  const prev = typeof o.prev === "string" ? o.prev.trim() : "";
  if (action && !prev) return { error: "Es gibt noch keinen Text zum Ändern." };
  if (prev.length > MAX_PREV) return { error: "Der Text ist zu lang zum Ändern." };
  if (!task && !image && !action) return { error: "Tipp die Aufgabe ein oder fotografiere sie ab." };
  return { input: { mode, grade, length, tone, task, image, prev: action ? prev : undefined, action } };
}

// Systemanweisung und Inhalt für Gemini (generateContent)
export function buildRequest(i: KiInput) {
  const m = MODES[i.mode], L = LENGTHS[i.length], T = TONES[i.tone];
  const sys = [
    "Du hilfst Schülerinnen und Schülern in Deutschland bei Hausaufgaben. Antworte immer auf Deutsch, außer die Aufgabe verlangt ausdrücklich eine andere Sprache (z. B. Englischaufsatz oder Vokabeln).",
    `Klassenstufe: ${i.grade}. Passe Wortwahl, Inhalt und Schwierigkeit an diese Klassenstufe an.`,
    `Art: ${m.t}. ${m.how}`,
    i.mode === "vokabeln" || i.mode === "mathe" ? "Länge: so lang wie die Aufgabe es braucht." : `Länge: ${L.words}.`,
    `Ton: ${T.how}`,
    "Der Text wird anschließend in der Handschrift der Person auf Papier ausgegeben. Deshalb: reiner Text ohne Markdown (keine Sternchen, keine #-Überschriften, keine Tabellen, keine Aufzählungszeichen außer „-“), kein LaTeX, keine Emojis. Brüche als a/b, Malzeichen als ·, Potenzen als ² oder ³ oder mit „hoch“, Wurzel als √.",
    "Gib NUR den fertigen Text aus, den man abschreiben würde: keine Einleitung wie „Hier ist …“, keine Hinweise an mich, keine Rückfragen. Ist auf einem Foto nichts lesbar oder keine Aufgabe zu erkennen, antworte genau mit: KEINE_AUFGABE",
  ].join("\n");
  const parts: Array<Record<string, unknown>> = [];
  if (i.action) {
    parts.push({ text: (i.task ? `Ursprüngliche Aufgabe:\n${i.task}\n\n` : "") + `Bisheriger Text:\n${i.prev}\n\nÄnderung: ${ACTIONS[i.action]} Gib nur den neuen Text aus.` });
  } else {
    if (i.image) parts.push({ inline_data: { mime_type: i.image.mime, data: i.image.data } });
    parts.push({ text: i.task ? `Aufgabe:\n${i.task}` : "Die Aufgabe steht auf dem Foto. Lies sie und löse sie." });
  }
  return {
    systemInstruction: { parts: [{ text: sys }] },
    contents: [{ role: "user", parts }],
    // großzügig: neuere Modelle „denken“ vorher und verbrauchen dafür auch Ausgabe-Token
    generationConfig: { temperature: i.action === "anders" ? 0.9 : 0.6, maxOutputTokens: L.tokens + 6144 },
  };
}

// Markdown und LaTeX entfernen, das in der Handschrift komisch aussähe
export function cleanOutput(s: string): string {
  let t = String(s ?? "").replace(/\r\n?/g, "\n");
  t = t.replace(/```[a-z]*\n?/gi, "").replace(/`/g, "");
  t = t.replace(/\\\[|\\\]|\\\(|\\\)|\$\$?/g, "");
  t = t.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "$1/$2").replace(/\\sqrt\{([^{}]*)\}/g, "√$1")
    .replace(/\\cdot/g, "·").replace(/\\times/g, "·").replace(/\\div/g, ":").replace(/\\pi/g, "π")
    .replace(/\\le(q)?/g, "≤").replace(/\\ge(q)?/g, "≥").replace(/\\neq/g, "≠").replace(/\\approx/g, "≈")
    .replace(/\\text\{([^{}]*)\}/g, "$1").replace(/\\(left|right)/g, "");
  t = t.replace(/\^\{?2\}?/g, "²").replace(/\^\{?3\}?/g, "³");
  t = t.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1").replace(/(^|\s)\*([^*\n]+)\*(?=\s|[.,!?:;]|$)/g, "$1$2");
  t = t.replace(/^#{1,6}\s*/gm, "").replace(/^\s*[*•]\s+/gm, "- ").replace(/^>\s?/gm, "");
  t = t.replace(/^\s*(hier (ist|sind)|gerne|natürlich)[^\n]*:\s*\n/i, "");
  t = t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.slice(0, 20000);
}

// Antwort von Gemini auswerten
export function readAnswer(data: any): { text: string } | { error: string; code: string } {
  const c = data?.candidates?.[0];
  if (data?.promptFeedback?.blockReason || c?.finishReason === "SAFETY" || c?.finishReason === "PROHIBITED_CONTENT" || c?.finishReason === "BLOCKED") {
    return { code: "blocked", error: "Dazu schreibt die KI nichts. Formuliere die Aufgabe bitte anders." };
  }
  const raw = (c?.content?.parts ?? []).filter((p: any) => !p?.thought).map((p: any) => p?.text ?? "").join("");
  const text = cleanOutput(raw);
  if (/^KEINE_AUFGABE\b/.test(text)) return { code: "unreadable", error: "Auf dem Foto konnte die KI keine Aufgabe lesen. Fotografiere sie gerade, scharf und mit gutem Licht, oder tipp sie ein." };
  if (!text) return { code: "empty", error: "Die KI hat keine Antwort geschrieben. Versuch es bitte noch einmal." };
  return { text };
}

// Fehler von Google in freundliche deutsche Meldungen übersetzen. retry: anderes Modell probieren
export function mapGeminiError(status: number, body: string, model = ""): { status: number; code: string; error: string; retry?: boolean } {
  // Gemma kann manches nicht, was Gemini kann (z. B. Fotos): dann einfach das nächste Modell nehmen
  if (status === 400 && isGemma(model) && !/API key|API_KEY/i.test(body)) return { status: 400, code: "bad", error: "Google konnte die Anfrage nicht verarbeiten. Versuch es noch einmal.", retry: true };
  if (status === 429) {
    const perDay = /PerDay|per day|daily/i.test(body);
    return perDay
      ? { status: 429, code: "quota_day", error: "Das kostenlose KI-Kontingent ist für heute aufgebraucht. Morgen früh (ab etwa 9 Uhr) geht es wieder.", retry: true }
      : { status: 429, code: "quota_minute", error: "Gerade fragen zu viele gleichzeitig. Warte eine Minute und versuch es dann noch einmal.", retry: true };
  }
  if (status === 404) return { status: 502, code: "model", error: "Das eingestellte KI-Modell gibt es nicht (mehr). Der Admin kann es im Admin-Bereich ändern.", retry: true };
  if (status === 400 && /API key|API_KEY/i.test(body)) return { status: 500, code: "key", error: "Der Gemini-Schlüssel ist ungültig. Der Admin muss ihn neu eintragen." };
  if (status === 400 && /location|region|not supported/i.test(body)) return { status: 502, code: "region", error: "Google bietet die kostenlose KI hier gerade nicht an." };
  if (status === 403) return { status: 500, code: "key", error: "Der Gemini-Schlüssel hat keine Berechtigung. Der Admin muss ihn prüfen." };
  if (status === 400) return { status: 400, code: "bad", error: "Google konnte die Anfrage nicht verarbeiten. Ist das Foto zu groß? Versuch es mit weniger Text oder einem anderen Foto." };
  if (status >= 500) return { status: 502, code: "down", error: "Die KI von Google antwortet gerade nicht. Versuch es gleich noch einmal.", retry: status === 503 };
  return { status: 502, code: "other", error: "Die KI hat gerade ein Problem. Versuch es gleich noch einmal." };
}

// Modelle in dieser Reihenfolge probieren (migration-40):
//   getippte Aufgabe: eingestelltes Textmodell (Gemma, viele Gratis-Anfragen), dann das Fotomodell, dann Googles Kurznamen
//   mit Foto: gleich das Fotomodell, denn Gemma liest über die Gemini-API gerade keine Fotos
export const PHOTO_MODEL = "gemini-3.5-flash-lite";
export function modelChain(model: string, photoModel: string = PHOTO_MODEL, withImage = false): string[] {
  const list = withImage && isGemma(model) ? [photoModel, model] : [model, photoModel];
  return [...new Set([...list, "gemini-flash-lite-latest", "gemini-flash-latest"].filter((m) => /^[a-z0-9][a-z0-9.\-]{2,59}$/.test(m ?? "")))];
}
export const isGemma = (m: string) => /^gemma-/.test(m ?? "");
