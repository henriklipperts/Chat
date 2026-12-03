// Leistungsmessung Videoanrufe: echte WebRTC-Verbindungen zwischen Browser-Seiten (Chromium mit Test-Kamera),
// simulierte Netzlaufzeit für Datenbank und Realtime (--rtt, Standard 80 ms).
// Aufruf:  node tests/perf/calls-perf.mjs [--root <ordner mit der App>] [--rtt 80] [--json datei]
// Misst: Annehmen bis Bild in beide Richtungen (Privatchat), Gruppe mit 5 Personen bis alle Bilder laufen,
// Signal-Nachrichten, wie oft Videos beim Zeichnen angehalten wurden, gesendete Auflösung/Bitrate in der Gruppe,
// und ob ein verkleinerter Anruf noch Bild empfängt.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { writeFileSync } from 'node:fs';
import { newPage, reset, SV, ALICE, BOB, CARL, DORA, STD, sleep, openChat, ROOT, RTT } from './calls-base.mjs';
const EMIL = '50000000-0000-0000-0000-000000000005';
const argv = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'] });
const R = { root: ROOT, rtt: RTT };
const allVideo = (page, n) => page.waitForFunction(n => { const t = [...document.querySelectorAll('#callv .cv-tile')]; return t.length === n && t.every(x => (x.querySelector('video')?.videoWidth || 0) > 0 && !x.querySelector('.cv-conn')); }, n, { timeout: 30000, polling: 20 });
// Wie oft wurden Video-Elemente aus dem Dokument genommen (Neuaufbau der Anzeige: Video hält an und startet neu)?
const countPauses = page => page.evaluate(() => { window.__pauses = 0; new MutationObserver(ms => ms.forEach(m => m.removedNodes.forEach(n => { if (n.nodeType === 1) window.__pauses += (n.tagName === 'VIDEO' ? 1 : 0) + n.querySelectorAll('video').length; }))).observe(document.body, { childList: true, subtree: true }); });
// Was schickt diese Seite tatsächlich? (Auflösung, Bilder/s, Bitrate je Verbindung, aus getStats)
async function sendStats(page) {
  return page.evaluate(async () => {
    const pcs = window.__pcs || []; const out = [];
    for (const pc of pcs) {
      if (pc.connectionState !== 'connected') continue;
      const a = await pc.getStats(); await new Promise(r => setTimeout(r, 1000)); const b = await pc.getStats();
      let o1, o2; a.forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video') o1 = r; }); b.forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video') o2 = r; });
      if (!o2) continue;
      out.push({ h: o2.frameHeight || 0, fps: Math.round(o2.framesPerSecond || 0), kbps: o1 ? Math.round((o2.bytesSent - o1.bytesSent) * 8 / ((o2.timestamp - o1.timestamp))) : 0 });
    }
    return out;
  });
}
const trackPcs = () => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = function (...a) { const pc = new O(...a); window.__pcs.push(pc); return pc; }; window.RTCPeerConnection.prototype = O.prototype; Object.assign(window.RTCPeerConnection, O); };

// 1) Privatchat (2 Durchläufe, Median)
const dm = [];
for (let run = 0; run < 3; run++) {
  reset();
  const A = await newPage(browser, ALICE), B = await newPage(browser, BOB);
  await openChat(A.page, 'bob');
  await A.page.click('#btn-call');
  await B.page.waitForSelector('#callv.ring .cv-b.green', { timeout: 15000 });
  await countPauses(A.page); await countPauses(B.page);
  const t0 = Date.now();
  await B.page.click('#callv .cv-b.green');
  await Promise.all([allVideo(A.page, 1), allVideo(B.page, 1)]);
  const ms = Date.now() - t0;
  await sleep(1500);
  dm.push({ ms, pauses: await A.page.evaluate(() => window.__pauses) + await B.page.evaluate(() => window.__pauses), signals: { ...SV.stats } });
  await A.page.click('#callv .cv-b.red').catch(() => {});
  await A.ctx.close(); await B.ctx.close();
}
dm.sort((a, b) => a.ms - b.ms);
R['Privatchat: Annehmen bis Bild beidseitig (ms)'] = dm[1].ms;
R['Privatchat: Signal-Nachrichten'] = dm[1].signals;
R['Privatchat: Video-Elemente neu eingehängt'] = dm[1].pauses;

// 2) Gruppe mit 5 Personen
{
  reset();
  const ids = [ALICE, BOB, CARL, DORA, EMIL];
  const P = [];
  for (const u of ids) { const p = await newPage(browser, u, {}, { width: 1000, height: 700 }); await p.page.evaluate(trackPcs).catch(() => {}); P.push(p); }
  // RTCPeerConnection-Zähler muss vor calls.js greifen: Seiten neu mit Init-Skript
  for (const p of P) { await p.page.addInitScript(trackPcs); await p.page.reload(); await p.page.waitForSelector('#app:not(.hidden)'); }
  SV.pages.clear(); ids.forEach((u, i) => SV.pages.set(u, P[i].page));
  await openChat(P[0].page, 'Klasse 8b');
  await P[0].page.click('#btn-call');
  for (const p of P.slice(1)) await p.page.waitForSelector('#callv.ring .cv-b.green', { timeout: 15000 });
  for (const p of P) await countPauses(p.page);
  const t0 = Date.now();
  await Promise.all(P.slice(1).map(p => p.page.click('#callv .cv-b.green')));
  await Promise.all(P.map(p => allVideo(p.page, 4)));
  R['Gruppe (5): Annehmen bis alle Bilder laufen (ms)'] = Date.now() - t0;
  await sleep(9000);
  let pauses = 0; for (const p of P) pauses += await p.page.evaluate(() => window.__pauses);
  R['Gruppe (5): Video-Elemente neu eingehängt'] = pauses;
  R['Gruppe (5): Signal-Nachrichten'] = Object.values(SV.stats).reduce((a, b) => a + b, 0);
  const st = await sendStats(P[0].page);
  R['Gruppe (5): alice sendet je Verbindung'] = st;
  R['Gruppe (5): alice Upload gesamt (kbit/s)'] = st.reduce((a, x) => a + x.kbps, 0);
  // bob verkleinert den Anruf: bekommt er noch Bild? (alice → bob)
  await P[1].page.click('#callv .cv-min');
  await sleep(3500);
  const bobRx = await P[1].page.evaluate(async () => {
    let n = 0; for (const pc of window.__pcs) { if (pc.connectionState !== 'connected') continue;
      const a = await pc.getStats(); await new Promise(r => setTimeout(r, 1500)); const b = await pc.getStats();
      let i1, i2; a.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') i1 = r; }); b.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') i2 = r; });
      if (i1 && i2) n += Math.round((i2.bytesReceived - i1.bytesReceived) * 8 / (i2.timestamp - i1.timestamp)); }
    return n;
  });
  R['Gruppe (5): bob verkleinert, empfängt noch (kbit/s)'] = bobRx;
  for (const p of P) await p.ctx.close();
}
await browser.close();
console.log(JSON.stringify(R, null, 2));
const jf = argv('json'); if (jf) writeFileSync(jf, JSON.stringify(R, null, 2));
