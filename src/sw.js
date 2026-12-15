// Fable Drive service worker: keeps the app itself available offline.
// It only ever answers requests for the app's own static files. Requests to proxies (your files, your tokens) are never
// intercepted, cached or even looked at.
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const WARM = __WARM__;
const SHELL = 'fd-shell-' + VERSION;
const RUNTIME = 'fd-runtime-' + VERSION;
const scope = self.registration.scope;
const abs = (path) => new URL(path, scope).href;
const PAGES = new Set(__PAGES__.map(abs));
const FILES = new Set(PRECACHE.map(abs));
const ASSETS = abs('assets/');

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(PRECACHE.map((path) => new Request(abs(path), { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('fd-') && key !== SHELL && key !== RUNTIME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function warm() {
  const cache = await caches.open(RUNTIME);
  for (const path of WARM) {
    const url = abs(path);
    if (await cache.match(url, { ignoreVary: true })) continue;
    try {
      const response = await fetch(url);
      if (response.ok) await cache.put(url, response);
    } catch {
      return;   // offline: try again another time
    }
  }
}

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  else if (event.data === 'warm') event.waitUntil(warm());
});

async function page(request, key) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(key, { ignoreVary: true });
  if (hit) return hit;
  try {
    return await fetch(request);
  } catch {
    return (await cache.match(abs(''), { ignoreVary: true })) || Response.error();
  }
}

async function file(request, key) {
  const shell = await caches.open(SHELL);
  const hit = (await shell.match(key, { ignoreVary: true })) || (await caches.match(key, { cacheName: RUNTIME, ignoreVary: true }));
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok && response.type === 'basic' && key.startsWith(ASSETS)) {
    const copy = response.clone();
    caches.open(RUNTIME).then((cache) => cache.put(key, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const key = url.origin + url.pathname.replace(/\/index\.html$/, '/');
  if (request.mode === 'navigate') {
    if (PAGES.has(key)) event.respondWith(page(request, key));
  } else if (!url.search && (FILES.has(key) || key.startsWith(ASSETS))) {
    event.respondWith(file(request, key));
  }
});
