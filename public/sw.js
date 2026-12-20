/* Canon Primores — service worker.
 *
 * Goal: the app opens instantly, keeps working with a bad connection, and never shows stale
 * data when online.
 *   - pages and /api/events:  network first, fall back to the last copy, then to /offline.html
 *   - /static/*:               stale-while-revalidate (always updates in the background)
 *   - /uploads/*:              cache first (photo names never change; profile photos revalidate)
 * Never touched: anything that is not a GET, and the whole /admin area (private, per user).
 */
const VERSION = 'v1';
const PAGES = `pages-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const PHOTOS = `photos-${VERSION}`;
const KEEP = [PAGES, ASSETS, PHOTOS];
const MAX_PHOTOS = 150; // keep the photo cache from growing without bound

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PAGES).then((c) => c.add('/offline.html')).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) cache.put(request, fresh.clone());
    return fresh;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const offline = await caches.match(fallbackUrl);
      if (offline) return offline;
    }
    throw err;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const refresh = fetch(request).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  return cached || (await refresh) || Response.error();
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) {
    await cache.put(request, res.clone());
    trim(cacheName, MAX_PHOTOS);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return; // fonts, map tiles, Leaflet: leave to the browser
  const path = url.pathname;
  if (path.startsWith('/admin')) return;      // private pages: always straight to the network

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, PAGES, '/offline.html'));
  } else if (path === '/api/events') {
    event.respondWith(networkFirst(request, PAGES));
  } else if (path.startsWith('/uploads/')) {
    event.respondWith(
      path.startsWith('/uploads/profile_') ? staleWhileRevalidate(request, PHOTOS) : cacheFirst(request, PHOTOS),
    );
  } else if (path.startsWith('/static/')) {
    event.respondWith(staleWhileRevalidate(request, ASSETS));
  }
});
