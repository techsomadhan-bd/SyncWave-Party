/*!
 * SyncWave-Party by TechSomadhan — Service Worker
 * Bump CACHE_VERSION on every release so clients refresh the app shell.
 */
'use strict';

const CACHE_VERSION = 'v1.0.0';
const SHELL_CACHE = 'syncwave-shell-' + CACHE_VERSION;
const RUNTIME_CACHE = 'syncwave-runtime-' + CACHE_VERSION;

// App shell: index.html, styles.css and every js/*.js module.
const SHELL_ASSETS = [
  './',
  'index.html',
  'styles.css',
  'js/app.js',
  'js/api.js',
  'js/player.js',
  'js/webrtc.js',
  'manifest.json',
  'favicon.ico'
];

// ---- install: precache shell (tolerant: a missing optional file won't abort install) ----
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.allSettled(
        SHELL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch((err) => {
            console.warn('[SW] skip precache', url, err && err.message);
          })
        )
      )
    )
  );
});

// ---- activate: drop old caches, take control ----
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('syncwave-') && k !== SHELL_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      );
      if (self.registration.navigationPreload) {
        try { await self.registration.navigationPreload.enable(); } catch (e) { /* ignore */ }
      }
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// ---- fetch ----
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never touch signalling / media streams / range requests (PeerJS, audio/video seeking).
  if (req.headers.has('range')) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const sameOrigin = url.origin === self.location.origin;

  // Page navigations: cached shell first (zero flicker), refresh in background.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = (await cache.match('index.html')) || (await cache.match('./'));
        const refresh = (async () => {
          try {
            const preload = await event.preloadResponse;
            const fresh = preload || (await fetch(req));
            if (fresh && fresh.ok) cache.put('index.html', fresh.clone());
            return fresh;
          } catch (e) { return null; }
        })();
        if (cached) { event.waitUntil(refresh); return cached; }
        return (await refresh) || new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain' } });
      })()
    );
    return;
  }

  // Same-origin shell assets (css/js/html/json): cache-first + background revalidate.
  if (sameOrigin && /\.(?:js|css|html|json|ico|png|jpg|jpeg|svg|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(req, { ignoreSearch: true });
        const network = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        if (cached) { event.waitUntil(network); return cached; }
        return (await network) || new Response('', { status: 504, statusText: 'Offline' });
      })()
    );
    return;
  }

  // Cross-origin static libs (PeerJS / QR CDN scripts, fonts): stale-while-revalidate.
  if (!sameOrigin && /\.(?:js|css|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(RUNTIME_CACHE);
        const cached = await cache.match(req);
        const network = fetch(req)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        if (cached) { event.waitUntil(network); return cached; }
        return (await network) || new Response('', { status: 504, statusText: 'Offline' });
      })()
    );
  }
  // Everything else (WebSocket signalling, APIs, media): default network behaviour.
});
