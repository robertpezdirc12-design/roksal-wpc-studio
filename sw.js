// Service worker: delovanje brez povezave (offline-first za teren).
// Lupina aplikacije se predpomni ob namestitvi; /api/ zahtevke vedno
// pošljemo v omrežje (AI), ob padcu pa ostaneta na voljo lokalni razlagalnik
// in vsi shranjeni projekti.
const CACHE = 'roksal-wpc-v5';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './docs/icons/icon-192.png',
  './docs/icons/icon-512.png',
  './js/aiextras.js',
  './js/bcf.js',
  './js/contextmenu.js',
  './js/copilot.js',
  './js/cutplan.js',
  './js/deck.js',
  './js/dims.js',
  './js/dokumentacija.js',
  './js/draw.js',
  './js/editor.js',
  './js/export.js',
  './js/facade.js',
  './js/formmap.js',
  './js/geometry.js',
  './js/kontrola.js',
  './js/kpis.js',
  './js/main.js',
  './js/measure.js',
  './js/model3d.js',
  './js/norms.js',
  './js/operations.js',
  './js/output.js',
  './js/palette.js',
  './js/photo.js',
  './js/photoview.js',
  './js/pisarna.js',
  './js/projects.js',
  './js/qr.js',
  './js/quickactions.js',
  './js/settings.js',
  './js/share.js',
  './js/snow.js',
  './js/stairs.js',
  './js/state.js',
  './js/symbols.js',
  './js/sync.js',
  './js/templates.js',
  './js/tools.js',
  './js/tour.js',
  './js/variants.js',
  './js/versions.js',
  './js/voice.js',
  './js/welcome.js',
  './js/wind.js',
  './js/wizard.js',
  './js/workshop.js',
  './js/wpcfence.js',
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
