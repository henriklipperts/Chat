// Headless-Smoke-Test für den Tab „Schrift“ (hw.js, migration-38.sql), mit gemocktem supabase-js.
// Prüft: leerer Start, Zeichen aufnehmen (Kästchen, Speichern, weiter zum nächsten Zeichen, Variante löschen),
// Apple Pencil: Handballen (Finger) wird ignoriert, Schreiben mit Vorschau über mehrere Seiten, fehlende Zeichen,
// Einstellungen werden gespeichert, Export als .goodnotes und PDF, ohne migration-38 nur auf dem Gerät.
// Als „Handschrift“ dient die Hershey-Schreibschrift (tests/smoke/fixtures), damit die Screenshots echt aussehen.
// Aufruf:  node tests/smoke/handschrift.mjs [--shots <ordner>]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shotsIdx = process.argv.indexOf('--shots'); const SHOTS = shotsIdx > 0 ? process.argv[shotsIdx + 1] : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ORIGIN = 'http://localhost:8131';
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

function setup(sc) {
  const now = Date.now(), iso = ms => new Date(now - ms).toISOString();
  const id = n => `${n}0000000-0000-0000-0000-00000000000${n}`;
  const me = id(1);
  const profiles = ['alice', 'bob'].map((n, i) => ({ id: id(i + 1), username: n, color: 20 + i * 60, status: null, avatar_path: null, created_at: iso(5e9), banned_at: null }));
  const G = '38000000-0000-0000-0000-00000000000a';
  const rooms = [{ id: G, name: 'Klasse 8b', kind: 'group', is_public: false, created_at: iso(4e9), avatar_path: null }];
  const room_members = profiles.map(p => ({ room_id: G, user_id: p.id, role: 'member', last_read: iso(0), joined_at: iso(3e9) }));
  window.__calls = [];
  const store = window.__hw = { rows: (sc.rows || []).slice(), settings: sc.settings || {}, ver: 0 };
  const rpc = { is_site_admin: () => false };
  if (!sc.noMig) Object.assign(rpc, {
    hw_stamp: () => store.rows.length + ':' + store.ver,
    hw_font: () => ({ glyphs: JSON.parse(JSON.stringify(store.rows)), settings: store.settings, stamp: store.rows.length + ':' + store.ver }),
    hw_glyph_add: a => { const r = { id: crypto.randomUUID(), ch: a.p_ch, s: a.p_s, w: a.p_w }; store.rows.push(r); store.ver++; return r.id; },
    hw_glyph_delete: a => { const n = store.rows.length; store.rows = store.rows.filter(r => r.id !== a.p_id); store.ver++; return store.rows.length < n; },
    hw_glyph_clear: () => { const n = store.rows.length; store.rows = []; store.ver++; return n; },
    hw_settings_set: a => { store.settings = a.p; return null; },
  });
  window.__hwFiles = [];
  window.__hwSaved = async f => { const b = new Uint8Array(await f.arrayBuffer()); window.__hwFiles.push({ name: f.name, size: b.length, head: String.fromCharCode(...b.slice(0, 5)) }); };
  window.__MOCK = { me, banned: false, presence: {}, db: { profiles, rooms, room_members, messages: [], reactions: [], room_pins: [] }, rpc };
}

async function newPage(browser, sc, vp = { width: 1180, height: 820 }, scheme = 'light', opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || { viewport: vp, deviceScaleFactor: SHOTS ? 2 : 1 }), colorScheme: scheme, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERROR', e.message); fails++; });
  await page.route(ORIGIN + '/**', r => {
    let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    if (p === '/vendor/supabase.js') return r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'tests/smoke/mock-supabase.js')) });
    try { r.fulfill({ contentType: TYPES[extname(p)] || 'application/octet-stream', body: readFileSync(join(ROOT, p)) }); } catch { r.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript(() => { try { localStorage.setItem('tour-off', '1'); } catch {} });
  if (opts.text) await page.addInitScript(t => { try { if (!localStorage.getItem('hw-text')) localStorage.setItem('hw-text', t); } catch {} }, opts.text);
  await page.addInitScript(setup, sc);
  await page.goto(ORIGIN + '/');
  await page.waitForSelector('#app:not(.hidden)');
  await page.waitForTimeout(500);
  return { page, ctx };
}
const shot = async (page, name) => { if (SHOTS) { await page.mouse.move(0, 0); await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, name + '.png') }); } };
const openTab = async page => { await page.click('#tab-hw'); await page.waitForSelector('#hw .hw-wrap'); await page.waitForTimeout(400); };
const rpcCount = (page, name) => page.evaluate(n => window.__calls.filter(c => c[0] === 'rpc' && c[1] === n).length, name);
// ein „a“-ähnlicher Kringel mit der Maus in Kästchen i
async function scribble(page, i, kind = 'loop') {
  const box = await page.locator('.hw-padcv').boundingBox();
  const cell = await page.evaluate(i => { const c = window.__hwState().REC.cells[i]; return { x: c.left, b: c.base, U: c.U }; }, i);
  const X = box.x + cell.x + cell.U * 0.4, B = box.y + cell.b, U = cell.U;
  await page.mouse.move(X + U * 0.8, B - U * 0.8); await page.mouse.down();
  const pts = kind === 'loop' ? [[0.4, -1], [0.05, -0.6], [0.15, -0.05], [0.6, -0.3], [0.85, -0.95], [0.8, -0.2], [1.05, 0]] : [[0.2, -1.8], [0.25, -0.5], [0.3, 0]];
  for (const [dx, dy] of pts) await page.mouse.move(X + dx * U, B + dy * U, { steps: 4 });
  await page.mouse.up();
}

const browser = await chromium.launch();

// 1) iPad quer, hell, leere Handschrift: Start, Aufnehmen, Speichern, Variante löschen
{
  const { page, ctx } = await newPage(browser, {});
  ok(await page.locator('#tab-hw').isVisible() && (await page.locator('#tab-hw').innerText()).includes('Schrift'), 'Tab „Schrift“ in der Leiste');
  await openTab(page);
  await page.evaluate(() => import('./hw.js').then(m => { window.__hwState = m._state; }));
  ok(await page.locator('#hw .hw-start').isVisible(), 'leer: Hinweis „Zuerst deine Handschrift aufnehmen“');
  ok(await rpcCount(page, 'hw_stamp') === 1 && await rpcCount(page, 'hw_font') === 1, 'Handschrift einmal geladen');
  await shot(page, 'ipad-quer-hell-start');
  await page.click('#hw .hw-start .gold'); await page.waitForTimeout(200);
  ok(await page.locator('#hw .hw-tile').count() === 26, 'Kleinbuchstaben als Kacheln');
  ok((await page.locator('#hw .hw-go').innerText()).includes('„a“'), 'Weiter mit „a“');
  await page.click('#hw .hw-go'); await page.waitForSelector('.hw-rec');
  ok(await page.locator('.hw-rec .hw-big').innerText() === 'a', 'Aufnahme für „a“ offen');
  ok(await page.evaluate(() => window.__hwState().REC.cells.length) === 3, 'drei Kästchen (3 Varianten)');
  await scribble(page, 0); await scribble(page, 1); await scribble(page, 2);
  await scribble(page, 2, 'line');
  ok(await page.evaluate(() => window.__hwState().REC.strokes.length) === 4, 'vier Striche aufgenommen');
  await shot(page, 'ipad-quer-hell-aufnahme');
  await page.click('.hw-rec button:has-text("Rückgängig")');
  ok(await page.evaluate(() => window.__hwState().REC.strokes.length) === 3, 'Rückgängig entfernt den letzten Strich');
  const pr = await page.evaluate(() => window.__hwState().REC.strokes[0].pts.map(p => p[2]));
  ok(pr.every(p => p >= 0.14 && p <= 0.9) && new Set(pr.map(p => p.toFixed(2))).size > 1, 'Maus: Druck aus dem Tempo berechnet');
  await page.click('.hw-rec .hw-save'); await page.waitForTimeout(500);
  ok(await rpcCount(page, 'hw_glyph_add') === 3, 'drei Varianten gespeichert');
  const saved = await page.evaluate(() => window.__hw.rows);
  ok(saved.every(r => r.ch === 'a' && r.s.length === 1 && r.s[0].length % 4 === 0 && Math.min(...r.s[0].filter((_, i) => i % 4 === 0)) === 0 && r.w > 50 && r.w < 200), 'Glyphe: links auf 0, Breite ca. eine x-Höhe');
  const ys = saved[0].s[0].filter((_, i) => i % 4 === 1);
  ok(Math.min(...ys) > -140 && Math.min(...ys) < -60 && Math.max(...ys) > -20 && Math.max(...ys) < 20, 'Glyphe sitzt auf der Grundlinie, Höhe ca. 1');
  ok(await page.locator('.hw-rec .hw-big').innerText() === 'b', 'weiter zu „b“');
  await page.click('.hw-rec .hw-recnav .icon >> nth=0'); await page.waitForTimeout(200);
  ok(await page.locator('.hw-rec .hw-mini').count() === 3, 'zurück bei „a“: drei gespeicherte Varianten');
  await page.click('.hw-rec .hw-mini .icon >> nth=0'); await page.waitForTimeout(300);
  ok(await rpcCount(page, 'hw_glyph_delete') === 1 && await page.locator('.hw-rec .hw-mini').count() === 2, 'Variante gelöscht');
  ok(await page.evaluate(() => window.__hwState().REC.cells.length) === 1, 'nur noch ein Kästchen fehlt');
  // Apple Pencil: Stift zeichnet, Finger (Handballen) danach nicht
  const pen = await page.evaluate(() => {
    const cv = document.querySelector('.hw-padcv'), r = cv.getBoundingClientRect(), c = window.__hwState().REC.cells[0];
    const ev = (type, t, x, y, id) => cv.dispatchEvent(new PointerEvent(type, { pointerType: t, pointerId: id, clientX: r.left + x, clientY: r.top + y, pressure: 0.7, bubbles: true, cancelable: true }));
    ev('pointerdown', 'pen', c.left + 20, c.base - 20, 5); ev('pointermove', 'pen', c.left + 40, c.base - 10, 5); ev('pointerup', 'pen', c.left + 40, c.base - 10, 5);
    ev('pointerdown', 'touch', c.left + 60, c.base - 30, 6); ev('pointermove', 'touch', c.left + 80, c.base, 6); ev('pointerup', 'touch', c.left + 80, c.base, 6);
    const S = window.__hwState().REC.strokes; return { n: S.length, p: S[0]?.pts[0][2], penSeen: window.__hwState().REC.penSeen };
  });
  ok(pen.n === 1 && Math.abs(pen.p - 0.7) < 1e-3 && pen.penSeen, 'Stift: echter Druck; Finger danach ignoriert (Handballen)');
  ok((await page.locator('.hw-pentip').innerText()).includes('Apple Pencil erkannt'), 'Hinweis „Apple Pencil erkannt“');
  await page.click('.hw-rec .hw-rech .icon >> nth=0'); await page.waitForTimeout(200);
  ok(await page.locator('.hw-rec').count() === 0, 'Aufnahme geschlossen');
  ok(await page.locator('#hw .hw-tile.part', { hasText: 'a' }).count() === 1, 'Kachel „a“: angefangen');
  await ctx.close();
}

// 2) volle Handschrift: Schreiben, Vorschau, mehrere Seiten, Einstellungen, Export
const TEXT = 'Liebe Klasse 8b,\nmorgen schreiben wir den Test über die Weimarer Republik. Bitte denkt an eure Hefte und einen Füller! Wer Fragen hat, kann mir gerne schreiben. Viele Grüße, Henrik';
{
  const { page, ctx } = await newPage(browser, { rows: FONT }, undefined, 'light', { text: TEXT });
  await openTab(page);
  ok(await page.locator('#hw .hw-start').count() === 0 && await page.locator('#hw .hw-canvas').isVisible(), 'mit Handschrift: Vorschau statt Hinweis');
  ok((await page.locator('#hw .hw-pg').innerText()) === 'Seite 1 von 1', 'eine Seite');
  const inked = await page.evaluate(() => { const c = document.querySelector('.hw-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120 && d[i] < 80) n++; return n; });
  ok(inked > 500, 'Tinte in der Vorschau');
  ok(!(await page.locator('#hw .hw-miss').isVisible()), 'keine fehlenden Zeichen (ü aus u gebaut, ß als ss)');
  await page.fill('#hw .hw-text', TEXT + ' ✓'); await page.waitForTimeout(700);
  ok(await page.locator('#hw .hw-miss').isVisible() && (await page.locator('#hw .hw-miss').innerText()).includes('✓'), 'fehlendes Zeichen ✓ gemeldet');
  await page.fill('#hw .hw-text', TEXT); await page.waitForTimeout(700);
  await page.click('#hw .hw-more summary'); await page.waitForTimeout(150);
  await shot(page, 'ipad-quer-hell-schreiben');
  await page.selectOption('#hw .hw-opts select >> nth=0', 'squared'); await page.waitForTimeout(300);
  ok(await page.locator('#hw .hw-opts details[open]').count() === 1, 'Einstellungen bleiben offen');
  await page.waitForTimeout(1500);
  ok((await page.evaluate(() => window.__hw.settings.pattern)) === 'squared', 'Vorlage „Kariert“ gespeichert');
  await page.selectOption('#hw .hw-opts select >> nth=3', 'cream');
  await page.selectOption('#hw .hw-opts select >> nth=4', 'navy');
  await page.waitForTimeout(300);
  await shot(page, 'ipad-quer-hell-kariert');
  // langer Text → mehrere Seiten
  await page.fill('#hw .hw-text', Array(12).fill(TEXT).join('\n')); await page.waitForTimeout(700);
  const pages = +(await page.locator('#hw .hw-pg').innerText()).match(/von (\d+)/)[1];
  ok(pages >= 2, `langer Text: ${pages} Seiten`);
  await page.click('#hw .hw-nav .icon >> nth=1'); await page.waitForTimeout(200);
  ok((await page.locator('#hw .hw-pg').innerText()).startsWith('Seite 2'), 'zur zweiten Seite blättern');
  // Export
  await page.click('#hw .hw-ex-gn'); await page.waitForFunction(() => window.__hwFiles.length === 1, null, { timeout: 15000 });
  await page.click('#hw .hw-ex-pdf'); await page.waitForFunction(() => window.__hwFiles.length === 2, null, { timeout: 15000 });
  const files = await page.evaluate(() => window.__hwFiles);
  ok(files[0].name.endsWith('.goodnotes') && files[0].head.startsWith('PK') && files[0].size > 5000, `.goodnotes exportiert (${files[0].size} Bytes)`);
  ok(files[1].name.endsWith('.pdf') && files[1].head === '%PDF-' && files[1].size > 5000, `PDF exportiert (${files[1].size} Bytes)`);
  ok(await rpcCount(page, 'send_message') === 0 && !(await page.evaluate(() => window.__calls.some(c => c[0] === 'insert' && c[1] === 'messages'))), 'nichts im Chat geteilt');
  // Neu würfeln ändert das Bild
  const before = await page.evaluate(() => document.querySelector('.hw-canvas').toDataURL().length);
  await page.click('#hw .hw-dice'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.querySelector('.hw-canvas').toDataURL().length) !== before, 'Neu würfeln: andere Varianten');
  await ctx.close();
}

// 3) ohne migration-38: Handschrift nur auf dem Gerät, bleibt nach Neuladen
{
  const { page, ctx } = await newPage(browser, { noMig: true });
  await openTab(page);
  await page.evaluate(() => import('./hw.js').then(m => { window.__hwState = m._state; }));
  await page.click('#hw .hw-seg button[data-v="record"]'); await page.waitForTimeout(200);
  ok(await page.locator('#hw .hw-note').isVisible() && (await page.locator('#hw .hw-note').innerText()).includes('migration-38'), 'Hinweis: nur auf diesem Gerät');
  await page.click('#hw .hw-go'); await page.waitForSelector('.hw-rec');
  await scribble(page, 0); await page.click('.hw-rec .hw-save'); await page.waitForTimeout(300);
  ok(await page.evaluate(() => JSON.parse(localStorage.getItem('hw-local-v1:10000000-0000-0000-0000-000000000001')).rows.length) === 1, 'im localStorage gespeichert');
  await page.reload(); await page.waitForSelector('#app:not(.hidden)'); await page.waitForTimeout(300);
  await openTab(page);
  ok(await page.locator('#hw .hw-tile.part', { hasText: 'a' }).count() === 1, 'nach Neuladen noch da');
  await ctx.close();
}

// 4) Handy: Tab-Leiste passt, Screenshots
for (const scheme of ['light', 'dark']) {
  const tag = scheme === 'light' ? 'hell' : 'dunkel';
  const { page, ctx } = await newPage(browser, { rows: FONT.filter((r, i) => scheme === 'light' || r.ch !== 'z') }, null, scheme, { device: devices['iPhone 13'], text: TEXT });
  const fit = await page.locator('#tabbar button').evaluateAll(bs => bs.map(b => b.scrollWidth <= b.clientWidth + 1));
  ok(fit.length === 6 && fit.every(Boolean), `Handy ${tag}: sechs Tabs, alle Beschriftungen passen`);
  await openTab(page);
  await shot(page, `handy-${tag}-schreiben`);
  await page.locator('#hw .hw-prev').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  await shot(page, `handy-${tag}-vorschau`);
  await page.click('#hw .hw-seg button[data-v="record"]'); await page.waitForTimeout(200);
  await shot(page, `handy-${tag}-handschrift`);
  await page.evaluate(() => import('./hw.js').then(m => { window.__hwState = m._state; }));
  await page.click('#hw .hw-tile >> nth=25'); await page.waitForSelector('.hw-rec');
  if (scheme === 'dark') { await scribble(page, 0); }
  await shot(page, `handy-${tag}-aufnahme`);
  ok(await page.locator('.hw-rec .hw-save').isVisible(), `Handy ${tag}: Speichern-Knopf sichtbar`);
  await ctx.close();
}
if (SHOTS) {
  const { page, ctx } = await newPage(browser, { rows: FONT }, null, 'dark', { device: devices['iPad Mini'], text: TEXT });
  await openTab(page);
  await page.locator('#hw .hw-prev').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  await shot(page, 'ipad-hoch-dunkel-vorschau');
  await ctx.close();
}

await browser.close();
console.log(fails ? `${fails} Fehler` : 'Alles ok');
process.exit(fails ? 1 : 0);
