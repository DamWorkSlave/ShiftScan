const VERSION = '__VERSION__';
const PREFIX = 'shiftscan-' + self.registration.scope + '-';
const CACHE = PREFIX + VERSION;
const FILES = /*__FILES__*/ [];
const scoped = (file) => new URL(file, self.registration.scope).href;
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    for (let i = 0; i < FILES.length; i += 20) await cache.addAll(FILES.slice(i, i + 20).map((file) => new Request(scoped(file), { cache: 'reload' })));
  }).catch(async (error) => { await caches.delete(CACHE); throw error; }));
});
self.addEventListener('message', (event) => {
  if (event.data === 'ACTIVATE_UPDATE') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = event.request.mode === 'navigate' ? scoped('index.html') : event.request;
    return await cache.match(key) || fetch(event.request);
  })());
});
