// Service worker: app utilizzabile offline; i tile del terreno restano nella loro cache.
const SHELL = 'creste-shell';
const DEM = 'creste-dem-v1';
const FILES = [
  './',
  "css/app.css",
  "fonts/barlow-condensed-latin-500-normal.woff2",
  "fonts/barlow-condensed-latin-600-normal.woff2",
  "fonts/barlow-condensed-latin-700-normal.woff2",
  "fonts/ibm-plex-mono-latin-400-normal.woff2",
  "fonts/ibm-plex-mono-latin-500-normal.woff2",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon.svg",
  "data/peaks-piemonte-vda.json",
  "index.html",
  "js/app.js",
  "js/ar.js",
  "js/dem.js",
  "js/geo.js",
  "js/horizon-core.js",
  "js/horizon.worker.js",
  "js/info.js",
  "js/packs.js",
  "js/peaks.js",
  "js/relief.js",
  "js/render.js",
  "js/scheda.js",
  "js/sensors.js",
  "js/sole.js",
  "js/sun.js",
  "js/ui.js",
  "js/vette.js",
  "js/zone.js",
  "manifest.webmanifest",
  "vendor/leaflet/images/layers-2x.png",
  "vendor/leaflet/images/layers.png",
  "vendor/leaflet/images/marker-icon-2x.png",
  "vendor/leaflet/images/marker-icon.png",
  "vendor/leaflet/images/marker-shadow.png",
  "vendor/leaflet/leaflet-src.esm.js",
  "vendor/leaflet/leaflet.css",
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('creste-shell-') && k !== SHELL).map((k) => caches.delete(k)),
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.includes('elevation-tiles-prod')) {
    e.respondWith(caches.open(DEM).then(async (c) => (await c.match(req.url)) || fetch(req)));
    return;
  }
  if (url.origin === location.origin) {
    // rete prima: ogni deploy arriva subito; senza campo si usa la copia salvata
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok) { const c = await caches.open(SHELL); c.put(req, res.clone()); }
        return res;
      } catch {
        return (await caches.match(req, { ignoreSearch: true })) || (await caches.match('./index.html'));
      }
    })());
  }
});
