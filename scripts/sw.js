// Made By Harsh Khatri (Harsh02709)
const scope = self.registration.scope
const prefix = 'tinytitan:' + scope + ':'
const version = '__VERSION__'
const cacheName = prefix + version
const assets = new Map(Object.entries(__ASSETS__).map(([file, integrity]) => [scope + file, integrity]))

// Let the browser wait for all old tabs to close before activating an update.
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    try {
      const requests = Array.from(assets, ([url, integrity]) =>
        new Request(url, { cache: 'reload', mode: 'same-origin', redirect: 'error', integrity }))
      await cache.addAll(requests)
    } catch (error) {
      await caches.delete(cacheName)
      throw error
    }
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const path = request.url.split('#', 1)[0]
  const url = path === scope ? scope + 'index.html' : path
  if (request.method !== 'GET' || request.headers.has('range') || !assets.has(url)) return
  event.respondWith(caches.match(url, { cacheName }).then(hit => hit || fetch(request)))
})
