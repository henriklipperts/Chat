// Service Worker: macht die Seite installierbar und lädt schneller.
// - App-Dateien: Netz zuerst (immer aktuell), bei langsamem oder fehlendem Netz nach 3 s der gespeicherte Stand.
// - Fotos aus Chats (signierte Links von Supabase): einmal geladen, kommen sie danach vom Gerät. Der Schlüssel ist der
//   Dateipfad ohne das wechselnde Token, Fotos ändern sich unter ihrem Pfad nie. Spart Ladezeit und Datenvolumen
//   (Supabase-Freikontingent). Höchstens 400 Fotos, die ältesten fliegen raus. Abmelden löscht diesen Speicher (app.js).
const V = 'chat-v67';
const IMG = 'img-v1';
const ASSETS = ['./', './index.html', './style.css', './extras.css', './app.js', './vendor/supabase.js', './polls.js', './extras.js', './voice.js', './files.js', './media.js', './admin.js', './emoji.js', './links.js', './videos.js', './videos.css', './video-links.js', './games.js', './snake.js', './snake.css', './imposter.js', './game-rules.js', './chess-ui.js', './rps.js', './chess-rules.js', './chess-pieces.js', './chess-ai-worker.js', './chess-feel.js', './chess-review.js', './calls.js', './calls.css', './config.js', './legal.js', './login.js', './fragen.js', './tour.js', './tour.css', './tour-videos.js', './tour-imposter.js', './tour-imposter.css', './tour-shooter.js', './tour-shooter.css', './ffa-room.js', './rank.js', './rank.css', './awards.js', './awards.css', './legal.css', './streaks.js', './hw.js', './hw.css', './hw-engine.js', './hw-paper.js', './hw-pdf.js', './hw-goodnotes.js', './hw-ki.js', './theme-init.js', './manifest.json', './icon-192.png'];

self.addEventListener('install', e => {
  // reload: nicht die alte Fassung aus dem Browser-Zwischenspeicher übernehmen
  e.waitUntil(caches.open(V).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== IMG && !k.startsWith('vid-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const isChatPhoto = (req, u) => req.method === 'GET' && req.destination === 'image' && u.hostname.endsWith('.supabase.co') && /^\/storage\/v1\/object\/sign\/chat-media\//.test(u.pathname);
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (isChatPhoto(e.request, u)) { e.respondWith(photo(e.request, u)); return; }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (e.request.headers.has('range')) return;   // Videos in Stücken (Erklärvideo): direkt vom Netz, der Speicher kann keine Teilstücke
  e.respondWith(netFirst(e.request));
});
function netFirst(req) {
  // nach einem Update sofort die neue Datei: beim Server nachfragen statt den Browser-Zwischenspeicher (GitHub Pages: 10 min) zu nehmen
  let fresh = req; try { if (req.mode !== 'navigate') fresh = new Request(req, { cache: 'no-cache' }); } catch {}
  const net = fetch(fresh).then(r => {
    if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(req, cp)); }
    return r;
  });
  // langsames Netz: nach 3 s den gespeicherten Stand nehmen (falls vorhanden), das Netz aktualisiert im Hintergrund
  const slow = new Promise(res => setTimeout(res, 3000)).then(() => caches.match(req)).then(hit => hit || net);
  return Promise.race([net.catch(() => caches.match(req).then(hit => hit || Promise.reject(new Error('offline')))), slow]);
}
let puts = 0;
async function photo(req, u) {
  const key = u.origin + u.pathname, c = await caches.open(IMG);
  const hit = await c.match(key);
  if (hit) return hit;
  let r;
  try { r = await fetch(req.url, { mode: 'cors', credentials: 'omit' }); }
  catch { return fetch(req); }   // ohne CORS-Freigabe: normal laden, nur nicht speichern
  if (r.ok && r.type === 'cors') {
    await c.put(key, r.clone());
    if (++puts % 20 === 0) c.keys().then(ks => Promise.all(ks.slice(0, Math.max(0, ks.length - 400)).map(k => c.delete(k))));
  }
  return r;
}
// Web Push: Der Server (Edge Function send-push) schickt { title, body, tag, url }.
// iOS verlangt, dass jede Push-Nachricht eine sichtbare Benachrichtigung zeigt.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch {}
  // Frage vom Admin: offene App-Fenster sehen sofort nach (falls deren Live-Verbindung gerade hängt)
  if (/^frage-/.test(d.tag || '')) self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l.forEach(c => c.postMessage({ type: 'fragen' }))).catch(() => {});
  e.waitUntil(self.registration.showNotification(d.title || 'Neue Nachricht', {
    body: d.body || '', icon: d.icon || 'icon-192.png', badge: 'icon-192.png',
    tag: d.tag, renotify: !!d.tag, data: { url: d.url || '' },
    // Videoanruf: bleibt stehen, bis man reagiert, und vibriert länger
    ...(d.call ? { requireInteraction: true, vibrate: [500, 250, 500, 250, 500] } : {}),
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '', self.registration.scope).href;
  const room = (url.match(/#room=([0-9a-f-]+)/i) || [])[1];
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const c = list[0];
    if (c) {
      if (room) c.postMessage({ type: 'open-room', room });
      if (/#frage/.test(url)) c.postMessage({ type: 'fragen' });   // Frage vom Admin: sofort nachsehen (migration-27.sql)
      const vh = (url.match(/#videos?=[\w-]+/) || [])[0]; if (vh) c.postMessage({ type: 'open-hash', hash: vh });   // Video-Mitteilungen (migration-25.sql)
      return c.focus();
    }
    return self.clients.openWindow(url);
  }));
});
