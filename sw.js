// Własne pliki: najpierw sieć, a bez internetu kopia. Skaner (przypięta wersja): najpierw kopia.
// Zapytań do intervals.icu i Open Food Facts (także wyszukiwania) nie zapisujemy.
const CACHE = 'kalorie-4';
const SHELL = ['./', 'css/app.css', 'js/app.js', 'js/version.js', 'js/calc.js', 'js/store.js', 'js/api.js', 'js/backends.js', 'js/scanner.js', 'js/foods.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];
const LIB = 'https://cdn.jsdelivr.net/npm/zxing-wasm@';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kalorie-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function store(request, response) {
  if (response.ok) await (await caches.open(CACHE)).put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  // Sprawdzanie wersji omija kopię: nowy numer obok starych plików udawałby bez internetu, że aplikacja jest już nowa.
  if (request.cache === 'no-store') return;
  if (request.url.startsWith(LIB)) {
    e.respondWith(caches.match(request.url).then((hit) => hit || fetch(request).then((r) => store(request.url, r))));
  } else if (request.url.startsWith(self.registration.scope)) {
    // no-cache: zawsze pytamy serwer o świeżą wersję, inaczej po aktualizacji mieszają się stare i nowe pliki.
    e.respondWith(fetch(request, { cache: 'no-cache' }).then((r) => store(request, r))
      .catch(async () => (await caches.match(request, { ignoreSearch: true })) || Response.error()));
  }
});
