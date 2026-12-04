// Service worker: delovanje brez povezave (offline-first za teren).
// Lupina aplikacije se predpomni ob namestitvi; /api/ zahtevke vedno
// pošljemo v omrežje (AI), ob padcu pa ostaneta na voljo lokalni razlagalnik
// in vsi shranjeni projekti.
const CACHE = 'roksal-wpc-v3';
const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './manifest.webmanifest',
  './js/main.js',
  './js/state.js',
  './js/geometry.js',
  './js/copilot.js',
  './js/voice.js',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== 'GET') return;
  // AI in dinamične vsebine: omrežje prvo, predpomnilnik kot nadomestilo
  if (url.pathname.startsWith('/api/')) {
    ev.respondWith(
      fetch(ev.request).catch(() => caches.match(ev.request))
    );
    return;
  }
  if (url.origin !== self.location.origin) return;
  // statika: predpomnilnik prvo, osvežitev v ozadju (stale-while-revalidate)
  ev.respondWith(
    caches.match(ev.request).then((cached) => {
      const refresh = fetch(ev.request)
        .then((resp) => {
          if (resp && resp.status === 200) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(ev.request, copy));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || refresh;
    })
  );
});
