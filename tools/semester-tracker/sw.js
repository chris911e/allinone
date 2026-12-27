// Offline support: network first (always fresh when online), cache as fallback.
const CACHE = 'semester-tracker-v5';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './styles/tokens.css', './styles/app.css',
  // Compiled from src/*.ts by `npm run build` (tsc). dist/types.js is empty and never requested.
  './dist/main.js', './dist/model.js', './dist/grades.js', './dist/stats.js', './dist/forecast.js', './dist/ops.js',
  './dist/migrate.js', './dist/store.js', './dist/io.js', './dist/seed.js', './dist/sync.js',
  './dist/ui/dom.js', './dist/ui/toast.js', './dist/ui/charts.js', './dist/ui/dialogs.js', './dist/ui/overview.js',
  './dist/ui/stats.js', './dist/ui/forecast.js', './dist/ui/settings.js', './dist/ui/connect.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const sheetjs = url.hostname === 'cdn.sheetjs.com';
  if (!sameOrigin && !sheetjs) return;
  if (sameOrigin && url.pathname.includes('/api/')) return; // sync API behind the same host: never cache
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
