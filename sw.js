// Service Worker: macht die Seite installierbar und lädt schneller. Netz zuerst, Cache als Rückfall.
const V = 'chat-v25';
const ASSETS = ['./', './index.html', './style.css', './extras.css', './app.js', './polls.js', './extras.js', './voice.js', './media.js', './admin.js', './emoji.js', './links.js', './sounds.js', './videos.js', './videos.css', './games.js', './game-rules.js', './chess-ui.js', './chess-rules.js', './chess-pieces.js', './chess-ai-worker.js', './calls.js', './calls.css', './config.js', './legal.js', './legal.css', './theme-init.js', './manifest.json', './icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && !k.startsWith('vid-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); return r;
  }).catch(() => caches.match(e.request)));
});

// Web Push: Der Server (Edge Function send-push) schickt { title, body, tag, url }.
// iOS verlangt, dass jede Push-Nachricht eine sichtbare Benachrichtigung zeigt.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch {}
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
      return c.focus();
    }
    return self.clients.openWindow(url);
  }));
});
