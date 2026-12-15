// Prüft die Logik der Edge Function schrift-ki ohne Netz: Eingaben prüfen, Anfrage an Gemini bauen,
// Antwort säubern (kein Markdown/LaTeX in der Handschrift), Fehler von Google in deutsche Meldungen übersetzen.
// Aufruf: node --experimental-strip-types tests/unit/ki.test.mjs
import { validate, buildRequest, cleanOutput, readAnswer, mapGeminiError, modelChain, MODES } from '../../supabase/functions/schrift-ki/logic.ts';

let n = 0;
const ok = (c, what) => { if (!c) { console.error('FEHLGESCHLAGEN: ' + what); process.exit(1); } n++; };

// validate
ok('error' in validate({}), 'leere Anfrage abgelehnt');
ok(validate({ task: 'Was ist 2+2?' }).input?.mode === 'antwort', 'Standard: Fragen beantworten');
ok('error' in validate({ task: 'x', mode: 'hack' }), 'unbekannte Art abgelehnt');
ok('error' in validate({ task: 'x', grade: 14 }), 'Klasse 14 abgelehnt');
ok('error' in validate({ task: 'x'.repeat(6001) }), 'zu lange Aufgabe abgelehnt');
ok('error' in validate({ image: { mime: 'image/gif', data: 'AAAA' } }), 'GIF abgelehnt');
ok('error' in validate({ image: { mime: 'image/jpeg', data: 'ab$c' } }), 'kaputtes Base64 abgelehnt');
ok(validate({ image: { mime: 'image/jpeg', data: 'QUJD' } }).input?.image?.mime === 'image/jpeg', 'Foto ohne Text erlaubt');
ok('error' in validate({ action: 'kuerzer' }), 'Ändern ohne Text abgelehnt');
ok('error' in validate({ action: 'loeschen', prev: 'abc' }), 'unbekannte Änderung abgelehnt');
ok(validate({ action: 'kuerzer', prev: 'Ein Text.' }).input?.action === 'kuerzer', 'Kürzer mit Text erlaubt');

// buildRequest
const r1 = buildRequest(validate({ mode: 'mathe', grade: 7, task: 'Löse 3x+5=20', image: { mime: 'image/png', data: 'QUJD' } }).input);
const sys = r1.systemInstruction.parts[0].text;
ok(sys.includes('Klassenstufe: 7') && sys.includes('Rechenweg') && sys.includes('kein LaTeX'), 'Systemanweisung: Klasse, Art, Handschrift-Regeln');
ok(r1.contents[0].parts[0].inline_data?.mime_type === 'image/png' && r1.contents[0].parts[1].text.includes('3x+5=20'), 'Foto und Text im Inhalt');
ok(r1.generationConfig.maxOutputTokens >= 6000, 'genug Token, auch wenn das Modell vorher „denkt“');
const r2 = buildRequest(validate({ action: 'anders', prev: 'Alter Text', task: 'Aufgabe', image: { mime: 'image/png', data: 'QUJD' } }).input);
ok(r2.contents[0].parts.length === 1 && r2.contents[0].parts[0].text.includes('Alter Text') && r2.contents[0].parts[0].text.includes('neu'), 'Ändern: alter Text, kein Foto noch einmal');
for (const m of Object.keys(MODES)) ok(buildRequest(validate({ mode: m, task: 'x' }).input).systemInstruction.parts[0].text.length > 200, 'Anweisung für ' + m);

// cleanOutput
ok(cleanOutput('## Überschrift\n**fett** und *schräg*\n* Punkt\n\n\n\nEnde') === 'Überschrift\nfett und schräg\n- Punkt\n\nEnde', 'Markdown entfernt');
ok(cleanOutput('$x^2 + \\frac{1}{2} \\cdot 3$') === 'x² + 1/2 · 3', 'LaTeX vereinfacht');
ok(cleanOutput('Hier ist dein Aufsatz:\nDer Text') === 'Der Text', 'Einleitung „Hier ist …“ entfernt');
ok(cleanOutput('2 * 3 = 6') === '2 * 3 = 6', 'einzelnes Sternchen beim Rechnen bleibt');

// readAnswer
ok(readAnswer({ candidates: [{ content: { parts: [{ text: 'gedacht', thought: true }, { text: 'Antwort' }] } }] }).text === 'Antwort', 'Gedanken des Modells weggelassen');
ok(readAnswer({ candidates: [{ finishReason: 'SAFETY' }] }).code === 'blocked', 'gesperrt erkannt');
ok(readAnswer({ candidates: [{ content: { parts: [{ text: 'KEINE_AUFGABE' }] } }] }).code === 'unreadable', 'unlesbares Foto erkannt');
ok(readAnswer({}).code === 'empty', 'leere Antwort erkannt');

// mapGeminiError
ok(mapGeminiError(429, '{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}').code === 'quota_day', '429 pro Tag');
ok(mapGeminiError(429, 'per minute').code === 'quota_minute', '429 pro Minute');
ok(mapGeminiError(404, '').retry === true, '404: anderes Modell probieren');
ok(mapGeminiError(400, 'API key not valid').code === 'key', 'falscher Schlüssel');
ok(mapGeminiError(503, '').retry === true && mapGeminiError(500, '').retry !== true, '503 nochmal, 500 nicht');
ok(!/[A-Z]{3,}_/.test(JSON.stringify([429, 404, 400, 403, 500].map(s => mapGeminiError(s, '').error))), 'Meldungen ohne Fachbegriffe');

// modelChain
ok(JSON.stringify(modelChain('gemini-3.5-flash-lite')) === '["gemini-3.5-flash-lite","gemini-flash-lite-latest","gemini-flash-latest"]', 'Modell-Reihenfolge');
ok(modelChain('gemini-flash-latest').length === 2, 'keine doppelten Modelle');
ok(!modelChain('../x').includes('../x'), 'ungültiger Modellname nie in der URL');
console.log(`ok: ${n} Prüfungen`);
