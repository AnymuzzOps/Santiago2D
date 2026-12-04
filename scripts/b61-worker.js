/* global version, files */
const prefix = 'santiago2d-b61:';
const name = prefix + version;
const scope = new URL(self.registration.scope);
const maxBytes = 24 * 1024 * 1024;
const maxEntries = 180;
let writes = Promise.resolve();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== name) await caches.delete(key);
  await self.clients.claim();
})()));

async function valid(response, [length, hash]) {
  if (!response.ok) return false;
  const body = await response.arrayBuffer();
  if (body.byteLength !== length) return false;
  const digest = await crypto.subtle.digest('SHA-256', body);
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('') === hash;
}

async function store(cache, request, response) {
  const requests = await cache.keys();
  let bytes = requests.reduce((sum, entry) => sum + (files[new URL(entry.url).pathname.slice(scope.pathname.length)]?.[0] ?? 0), 0);
  const size = files[new URL(request.url).pathname.slice(scope.pathname.length)][0];
  if (size > maxBytes) return;
  while (requests.length >= maxEntries || bytes + size > maxBytes) {
    const entry = requests.shift();
    bytes -= files[new URL(entry.url).pathname.slice(scope.pathname.length)]?.[0] ?? 0;
    await cache.delete(entry);
  }
  await cache.put(request, response);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope.origin || url.search || !url.pathname.startsWith(scope.pathname)
    || request.headers.has('range') || request.cache === 'reload' || request.cache === 'no-store') return;
  const key = url.pathname.slice(scope.pathname.length);
  if (!Object.hasOwn(files, key)) return;
  const metadata = files[key];
  function notify(hit) {
    if (event.clientId) void self.clients.get(event.clientId)
      .then((client) => client?.postMessage({ type: 'b61-cache', key, hit, bytes: metadata[0] })).catch(() => {});
  }
  const operation = (async () => {
    let cache;
    try { cache = await caches.open(name); } catch { return { response: await fetch(request) }; }
    const hit = await cache.match(request).catch(() => null);
    if (hit && await valid(hit.clone(), metadata).catch(() => false)) {
      notify(true);
      return { response: hit };
    }
    if (hit) await cache.delete(request).catch(() => {});
    notify(false);
    const response = await fetch(request, hit ? { cache: 'reload' } : undefined);
    if (!response.ok) return { response };
    const copy = response.clone();
    writes = writes.catch(() => {}).then(async () => {
      if (await valid(copy.clone(), metadata)) await store(cache, request, copy);
    });
    return { response, cacheWrite: writes };
  })();
  event.respondWith(operation.then(({ response }) => response));
  event.waitUntil(operation.then(({ cacheWrite }) => cacheWrite).catch(() => {}));
});
