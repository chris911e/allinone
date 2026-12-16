// Offline support: network first (always fresh when online), cache as fallback.
const CACHE = 'semester-tracker-v1';
const SHELL = [
  './', './index.html', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png',
  './styles/tokens.css', './styles/app.css',
  './src/main.js', './src/model.js', './src/grades.js', './src/stats.js', './src/forecast.js', './src/ops.js',
  './src/migrate.js', './src/store.js', './src/io.js', './src/seed.js',
  './src/ui/dom.js', './src/ui/toast.js', './src/ui/charts.js', './src/ui/dialogs.js', './src/ui/overview.js',
  './src/ui/stats.js', './src/ui/forecast.js', './src/ui/settings.js',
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
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))),
  );
});
