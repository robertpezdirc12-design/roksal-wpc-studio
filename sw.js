// Service worker: delovanje brez povezave (offline-first za teren, network-first za posodobitve).
// Ob vsaki novi izdaji se predpomnilnik zamenja (CACHE verzija), navigacija in glavni JS/CSS
// pa najprej preverijo omrežje, da uporabnik takoj prejme najnovejšo vstopno stran in varnostne popravke.
const CACHE = 'roksal-wpc-v211';
const SHELL = [
  '/',
  '/index.html',
  '/css/app.css',
  '/manifest.webmanifest',
  '/docs/icons/icon-192.png',
  '/docs/icons/icon-512.png',
  '/js/app.bundle.js',
  '/docs/help/sl/manifest.json',
  '/docs/help/sl/tutorials.json',
  '/docs/help/sl/articles/start-first-project.json',
  '/docs/help/sl/articles/measure-basics.json',
  '/docs/help/sl/articles/config-fence.json',
  '/docs/help/sl/articles/trouble-sync.json',
  '/docs/help/sl/media/merjenje-visina.svg',
  '/docs/help/sl/media/razmik-stebrov.svg',
  '/docs/help/sl/media/pritrditev.svg',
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
  if (url.origin !== self.location.origin) return;

  // API, HTML navigacija in JS/CSS paketi: vedno najprej omrežje (brez zastarelega UI po objavi na Vercel),
  // ob nedosegljivem omrežju na terenu pa padec na predpomnilnik.
  const isApi = url.pathname.startsWith('/api/');
  const isAppCodeOrHtml = ev.request.mode === 'navigate'
    || url.pathname === '/'
    || url.pathname.endsWith('.html')
    || url.pathname.endsWith('.js')
    || url.pathname.endsWith('.css');

  if (isApi || isAppCodeOrHtml) {
    ev.respondWith(
      fetch(ev.request)
        .then((resp) => {
          if (!isApi && resp && resp.status === 200) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(ev.request, copy));
          }
          return resp;
        })
        .catch(() => caches.match(ev.request))
    );
    return;
  }

  // Ikone, manifest in ostala statika: predpomnilnik prvo + osvežitev v ozadju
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
