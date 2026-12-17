// Headless-Smoke-Test für die KI-Hilfe im Tab „Schrift“ (hw-ki.js, migration-39.sql) mit gemockter Edge Function schrift-ki.
// Prüft: Karte nur mit migration-39 und wenn eingeschaltet, Aufgabe als Text und als Foto (verkleinert, JPEG),
// Vorschlag bearbeiten, Kürzer/Anders, „In Handschrift“ mit passender Vorlage (Mathe → kariert), Zähler „heute noch“,
// freundliche Meldungen (Kontingent aufgebraucht, nicht eingerichtet), Tageslimit, Admin-Schalter im Admin-Bereich.
// Aufruf:  node tests/smoke/ki.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8132';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.json': 'application/json' };
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };

/* ---------- Hershey-Schreibschrift → Glyphen wie aus dem Aufnahmefeld (3 leicht verschiedene Varianten) ---------- */
function hersheyRows() {
  const src = readFileSync(join(ROOT, 'tests/smoke/fixtures/hershey-scripts.jhf'), 'latin1').replace(/\r?\n/g, '');
  const glyphs = []; let p = 0;
  while (p < src.length) {
    const cnt = parseInt(src.slice(p + 5, p + 8), 10); if (!cnt) break;
    const body = src.slice(p + 8, p + 8 + cnt * 2); p += 8 + cnt * 2;
    const strokes = []; let cur = [];
    for (let i = 2; i < body.length; i += 2) {
      if (body[i] === ' ' && body[i + 1] === 'R') { if (cur.length) strokes.push(cur); cur = []; continue; }
      cur.push([body.charCodeAt(i) - 82, body.charCodeAt(i + 1) - 82]);
    }
    if (cur.length) strokes.push(cur);
    glyphs.push(strokes);
  }
  const of = c => glyphs[c.charCodeAt(0) - 32];
  const x = of('x').flat(), base = Math.max(...x.map(q => q[1])), U = base - Math.min(...x.map(q => q[1]));
  const rows = []; let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?-:;"\'()/+=&%@*#';
  for (const ch of chars) {
    const g = of(ch); if (!g?.length) continue;
    for (let v = 0; v < 3; v++) {
      const sx = 1 + (rnd() - 0.5) * 0.08, sh = (rnd() - 0.5) * 0.08, wob = (rnd() - 0.5) * 0.06;
      let t = 0;
      const strokes = g.map(st => st.map(([hx, hy], i) => {
        const yy = (hy - base) / U, xx = hx / U;
        t += 14;
        return [Math.round((xx * sx - yy * sh + wob * Math.sin(yy * 2)) * 100), Math.round(yy * 100), Math.round(45 + 30 * Math.sin(i / 3 + v)), t];
      }));
      let minX = Infinity, maxX = -Infinity;
      for (const s of strokes) for (const q of s) { minX = Math.min(minX, q[0]); maxX = Math.max(maxX, q[0]); }
      rows.push({ id: `${ch}-${v}-${rows.length}`, ch, w: maxX - minX, s: strokes.map(s => s.flatMap(q => [q[0] - minX, q[1], q[2], q[3]])) });
    }
  }
  return rows;
}
const FONT = hersheyRows();


// kleines PNG (2400×1800, „Aufgabenblatt“) zum Hochladen
function png(w, h) {
  const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3, line = y % 60 < 3; raw[i] = raw[i + 1] = line ? 120 : 250; raw[i + 2] = line ? 200 : 250; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const MATHE = 'a) 3x + 5 = 20   | -5\n3x = 15   | :3\nx = 5\n\nProbe: 3 · 5 + 5 = 20\nAntwort: x = 5';
function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const me = id(1);
  const profiles = ['alice', 'bob'].map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 60, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '39000000-0000-0000-0000-00000000000a';
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const room_members = profiles.map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) }));
  window.__calls = [];
  const store = { rows: sc.rows || [], settings: {} };
  const ki = window.__ki = { enabled: sc.enabled !== false, limit: 'limit' in sc ? sc.limit : 10, used: sc.used ?? 0, model: 'gemma-4-31b-it', photo_model: 'gemini-3.5-flash-lite', bodies: [], reply: sc.reply || null };
  const rpc = {
    is_site_admin: () => !!sc.admin,
    hw_stamp: () => store.rows.length + ':0',
    hw_font: () => ({ glyphs: store.rows, settings: store.settings, stamp: store.rows.length + ':0' }),
    hw_settings_set: a => { store.settings = a.p; window.__hwSettings = a.p; return null; },
  };
  if (!sc.noMig) Object.assign(rpc, {
    ki_status: () => ({ enabled: ki.enabled, limit: ki.limit, used: ki.used }),
    admin_ki_get: () => ({ enabled: ki.enabled, limit: ki.limit, model: ki.model, photo_model: ki.photo_model, today: 7, people_today: 2, week: 31, top: [{ username: 'alice', n: 5 }, { username: 'bob', n: 2 }] }),
    admin_ki_set: a => { if (a.p_enabled != null) ki.enabled = a.p_enabled; if (a.p_limit != null) ki.limit = a.p_limit === -1 ? null : a.p_limit; if (a.p_model) ki.model = a.p_model; if (a.p_photo_model) ki.photo_model = a.p_photo_model; window.__kiSet = a; return rpc.admin_ki_get(); },
    admin_stats: () => ({ users_total: 3, users_today: 0, users_7d: 1, active_24h: 2, active_7d: 3, banned: 0, messages_total: 10, messages_today: 1, messages_7d: 5, messages_text: 10, messages_image: 0, messages_audio: 0, reactions_total: 0, groups_public: 0, groups_private: 1, dms: 0, push_devices: 0, storage_bytes: {}, db_bytes: 1e6, daily: [], top_groups: [], generated_at: new Date().toISOString() }),
  });
  const functions = sc.noFn ? {} : {
    'schrift-ki': async b => {
      ki.bodies.push(b);
      await new Promise(r => setTimeout(r, 250));
      if (ki.reply) return ki.reply;
      if (ki.limit != null && ki.used >= ki.limit) return { error: 'Du hast heute schon ' + ki.limit + ' KI-Anfragen gestellt.', code: 'limit', left: 0, limit: ki.limit };
      ki.used++;
      const text = b.action === 'kuerzer' ? '3x + 5 = 20   | -5\n3x = 15   | :3\nx = 5'
        : b.action === 'anders' ? 'Gleichung: 3x + 5 = 20\nMinus 5: 3x = 15\nGeteilt durch 3: x = 5'
        : b.mode === 'mathe' ? window.__MATHE
        : 'Handys in der Schule haben Vor- und Nachteile. Einerseits kann man schnell etwas nachschlagen, andererseits lenken sie im Unterricht ab. Ich finde, sie sollten in den Pausen erlaubt sein.';
      return { text, left: ki.limit == null ? null : ki.limit - ki.used, limit: ki.limit, model: ki.model };
    },
  };
  window.__MATHE = sc.mathe;
  window.__MOCK = { me, banned: false, presence: {}, db: { profiles, rooms, room_members, messages: [], reactions: [], room_pins: [] }, rpc, functions };
}

async function newPage(browser, sc, opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: { width: 1180, height: 820 }, deviceScaleFactor: SHOTS ? 2 : 1 }), colorScheme: opts.scheme || 'light', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(() => { try { localStorage.setItem('tour-off', '1'); } catch {} });
  await page.addInitScript(setup, { rows: FONT, mathe: MATHE, ...sc });
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(400);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openTab = async page => { await page.click('#tab-hw'); await page.waitForSelector('#hw .hw-wrap'); await page.waitForTimeout(500); };
const bodies = page => page.evaluate(() => window.__ki.bodies);
const waitDone = page => page.waitForFunction(() => !document.querySelector('#hw .hw-kigo')?.textContent.includes('schreibt'), null, { timeout: 5000 });

const browser = await chromium.launch();

// 1) iPad quer, hell: Mathe als Text, Vorschlag, Kürzer, In Handschrift (kariert)
{
  const { page, ctx } = await newPage(browser, {});
  await openTab(page);
  ok(await page.locator('#hw .hw-ki').isVisible(), 'KI-Karte im Tab Schrift');
  ok((await page.locator('#hw .hw-kileft').innerText()) === 'heute noch 10 von 10', 'Zähler: heute noch 10 von 10');
  ok(await page.locator('#hw .hw-ki').evaluate(e => e.nextElementSibling?.querySelector('.hw-text') != null), 'Karte steht über dem Textfeld');
  await page.click('#hw .hw-kigo'); await page.waitForTimeout(100);
  ok((await page.locator('#hw .hw-kierr').innerText()).includes('Tipp die Aufgabe'), 'leer: Hinweis statt Anfrage');
  ok((await bodies(page)).length === 0, 'leer: nichts gesendet');
  await page.selectOption('#hw .hw-ki select >> nth=0', 'mathe'); await page.waitForTimeout(100);
  ok(await page.locator('#hw .hw-ki select').count() === 2, 'Mathe: nur Art und Klasse (keine Länge/Ton)');
  await page.selectOption('#hw .hw-ki select >> nth=1', '7');
  await page.fill('#hw .hw-kitask', 'Löse die Gleichung 3x + 5 = 20');
  await shot(page, 'ipad-quer-hell-ki-aufgabe');
  await page.click('#hw .hw-kigo');
  ok((await page.locator('#hw .hw-kigo').innerText()).includes('KI schreibt'), 'während der Anfrage: „KI schreibt …“');
  await waitDone(page);
  const b1 = (await bodies(page))[0];
  ok(b1.mode === 'mathe' && b1.grade === 7 && b1.task.includes('3x + 5') && !b1.image && !b1.action, 'Anfrage: Art, Klasse, Aufgabe');
  ok((await page.locator('#hw .hw-kiout').inputValue()) === MATHE, 'Vorschlag im bearbeitbaren Feld');
  ok((await page.locator('#hw .hw-kileft').innerText()) === 'heute noch 9 von 10', 'Zähler: 9 von 10');
  ok((await page.locator('#hw .hw-kipaper').innerText()).includes('Kariert'), 'passende Vorlage: Kariert');
  await shot(page, 'ipad-quer-hell-ki-vorschlag');
  await page.click('#hw .hw-kiacts button[data-act="kuerzer"]'); await waitDone(page);
  const b2 = (await bodies(page))[1];
  ok(b2.action === 'kuerzer' && b2.prev === MATHE, 'Kürzer: schickt den bisherigen Text mit');
  ok(!(await page.locator('#hw .hw-kiout').inputValue()).includes('Probe'), 'gekürzter Text da');
  await page.fill('#hw .hw-kiout', MATHE + '\nFertig!');
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await openTab(page);
  ok((await page.locator('#hw .hw-kiout').inputValue()).endsWith('Fertig!'), 'bearbeiteter Vorschlag bleibt nach Neuladen');
  await page.click('#hw .hw-kiuse'); await page.waitForTimeout(800);
  ok((await page.locator('#hw .hw-text:not(.hw-kitask):not(.hw-kiout)').inputValue()).startsWith('a) 3x + 5 = 20'), 'In Handschrift: Text im Textfeld');
  ok(await page.evaluate(() => localStorage.getItem('hw-text').endsWith('Fertig!')), 'Text gespeichert');
  await page.waitForTimeout(1500);
  ok((await page.evaluate(() => window.__hwSettings?.pattern)) === 'squared', 'Vorlage auf Kariert gestellt');
  const inked = await page.evaluate(() => { const c = document.querySelector('.hw-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120 && d[i] < 80) n++; return n; });
  ok(inked > 300, 'Vorschau in Handschrift');
  ok((await page.locator('#toast').innerText()).includes('Handschrift'), 'Hinweis „In deiner Handschrift …“');
  await page.locator('#hw .hw-prev').scrollIntoViewIfNeeded();
  await shot(page, 'ipad-quer-hell-ki-handschrift');
  await ctx.close();
}

// 2) Foto der Aufgabe: verkleinert als JPEG, danach weg
{
  const { page, ctx } = await newPage(browser, {});
  await openTab(page);
  await page.setInputFiles('#hw .hw-kiphoto input[type=file]', { name: 'aufgabe.png', mimeType: 'image/png', buffer: png(2400, 1800) });
  await page.waitForSelector('#hw .hw-kithumb img');
  ok(await page.locator('#hw .hw-kithumb').isVisible(), 'Vorschaubild des Fotos');
  await page.click('#hw .hw-kigo'); await waitDone(page);
  const b = (await bodies(page))[0];
  const dim = await page.evaluate(async d => { const i = new Image(); i.src = 'data:image/jpeg;base64,' + d; await i.decode(); return [i.width, i.height]; }, b.image?.data || '');
  ok(b.image?.mime === 'image/jpeg' && dim[0] === 1600 && dim[1] === 1200, `Foto als JPEG verkleinert (${dim.join('×')})`);
  ok(b.task === '' && b.mode === 'aufsatz' && b.length === 'mittel' && b.tone === 'schueler', 'Standard: Aufsatz, mittel, wie ein Schüler');
  ok(await page.locator('#hw .hw-kithumb').count() === 0, 'Foto nach der Antwort entfernt');
  ok((await page.locator('#hw .hw-kipaper').innerText()).includes('Liniert'), 'Aufsatz: Liniert');
  await page.click('#hw .hw-kiacts button[data-act="anders"]'); await waitDone(page);
  ok(!(await bodies(page))[1].image, 'Anders formulieren: Foto nicht noch einmal gesendet');
  await ctx.close();
}

// 3) Meldungen: Kontingent aufgebraucht, Edge Function fehlt, Tageslimit
{
  const { page, ctx } = await newPage(browser, { reply: { error: 'Das kostenlose KI-Kontingent ist für heute aufgebraucht. Morgen früh (ab etwa 9 Uhr) geht es wieder.', code: 'quota_day', left: 6, limit: 10 }, used: 3 });
  await openTab(page);
  await page.fill('#hw .hw-kitask', 'Erörtere: Hausaufgaben abschaffen?');
  await page.click('#hw .hw-kigo'); await waitDone(page);
  ok((await page.locator('#hw .hw-kierr').innerText()).includes('für heute aufgebraucht'), 'Kontingent: freundliche Meldung');
  ok((await page.locator('#hw .hw-kileft').innerText()) === 'heute noch 6 von 10', 'zurückgebucht: Zähler bleibt');
  await shot(page, 'ipad-quer-hell-ki-kontingent');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { noFn: true });
  await openTab(page);
  await page.fill('#hw .hw-kitask', 'Test');
  await page.click('#hw .hw-kigo'); await waitDone(page);
  ok((await page.locator('#hw .hw-kierr').innerText()).includes('noch nicht eingerichtet'), 'Edge Function fehlt: „noch nicht eingerichtet“');
  await ctx.close();
}
{
  const { page, ctx } = await newPage(browser, { used: 10 });
  await openTab(page);
  ok(await page.locator('#hw .hw-kigo').isDisabled() && (await page.locator('#hw .hw-kigo').innerText()).includes('aufgebraucht'), 'Tageslimit: Knopf „Für heute aufgebraucht“');
  await ctx.close();
}
{
  // ohne Tageslimit (Standard seit migration-40): kein Zähler, Knopf bleibt an
  const { page, ctx } = await newPage(browser, { limit: null, used: 250 });
  await openTab(page);
  ok((await page.locator('#hw .hw-kileft').innerText()) === '', 'ohne Limit: kein Zähler');
  ok(!(await page.locator('#hw .hw-kigo').isDisabled()), 'ohne Limit: auch nach 250 Anfragen geht es weiter');
  await page.fill('#hw .hw-kitask', 'Erörtere: Hausaufgaben abschaffen?');
  await page.click('#hw .hw-kigo'); await waitDone(page);
  ok((await page.locator('#hw .hw-kiout').inputValue()).includes('Handys'), 'ohne Limit: Vorschlag kommt');
  ok((await page.locator('#hw .hw-kileft').innerText()) === '' && !(await page.locator('#hw .hw-kigo').isDisabled()), 'ohne Limit: danach weiter frei');
  await ctx.close();
}
for (const [sc, what] of [[{ noMig: true }, 'ohne migration-39'], [{ enabled: false }, 'ausgeschaltet']]) {
  const { page, ctx } = await newPage(browser, sc);
  await openTab(page);
  ok(await page.locator('#hw .hw-ki:not(.hidden)').count() === 0 && await page.locator('#hw .hw-canvas').isVisible(), `${what}: keine KI-Karte, Schreiben geht weiter`);
  await ctx.close();
}

// 4) Admin-Bereich: Ein/Aus, Limit, Modell
{
  const { page, ctx } = await newPage(browser, { admin: true });
  await page.click('#btn-set');
  await page.getByText('Admin-Bereich', { exact: true }).click();
  await page.waitForSelector('#admin .adm-ki .adm-kion');
  ok((await page.locator('#admin .adm-ki').innerText()).includes('Heute 7 Anfragen von 2 Personen'), 'Admin: Nutzung heute');
  await page.locator('#admin .adm-ki').scrollIntoViewIfNeeded();
  await shot(page, 'ipad-quer-hell-ki-admin');
  await page.selectOption('#admin .adm-kilimit', '20'); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__kiSet)).p_limit === 20, 'Admin: Limit 20 gesetzt');
  await page.fill('#admin .adm-kimodel', 'Gemini-3.6-Flash'); await page.locator('#admin .adm-kimodel').press('Enter'); await page.locator('#admin .adm-kimodel').blur(); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__kiSet)).p_model === 'gemini-3.6-flash', 'Admin: Modell geändert');
  await page.fill('#admin .adm-kiphoto', 'gemini-3.1-flash-lite'); await page.locator('#admin .adm-kiphoto').press('Enter'); await page.locator('#admin .adm-kiphoto').blur(); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__kiSet)).p_photo_model === 'gemini-3.1-flash-lite', 'Admin: Foto-Modell geändert');
  await page.selectOption('#admin .adm-kilimit', '-1'); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__kiSet)).p_limit === -1 && (await page.locator('#toast').innerText()).includes('ohne Limit'), 'Admin: ohne Limit');
  await page.click('#admin .adm-kion'); await page.waitForTimeout(400);
  ok((await page.evaluate(() => window.__kiSet)).p_enabled === false && (await page.locator('#toast').innerText()).includes('ausgeschaltet'), 'Admin: ausgeschaltet');
  await ctx.close();
}

// 5) Handy hell/dunkel: Screenshots
for (const scheme of ['light', 'dark']) {
  const tag = scheme === 'light' ? 'hell' : 'dunkel';
  const { page, ctx } = await newPage(browser, { used: 2 }, { device: devices['iPhone 13'], scheme });
  await openTab(page);
  await page.fill('#hw .hw-kitask', 'Erörtere: Sollten Handys in der Schule erlaubt sein?');
  await shot(page, `handy-${tag}-ki-aufgabe`);
  await page.click('#hw .hw-kigo'); await waitDone(page); await page.waitForTimeout(500);
  ok(await page.locator('#hw .hw-kiuse').isVisible(), `Handy ${tag}: „In Handschrift“ sichtbar`);
  const fit = await page.locator('#hw .hw-ki').evaluate(e => e.scrollWidth <= e.clientWidth + 1);
  ok(fit, `Handy ${tag}: nichts ragt aus der Karte`);
  await shot(page, `handy-${tag}-ki-vorschlag`);
  await ctx.close();
}

await browser.close();
console.log(fails ? `${fails} Fehler` : 'Alles ok');
process.exit(fails ? 1 : 0);
