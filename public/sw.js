// Keeps the newest page and its files, so the app opens without a connection. Matches still need one.
const CACHE = 'bughouse'

/** Stores a fresh page with the files it uses, and drops the files of older versions. */
async function keep(page) {
  const files = [...new Set((await page.clone().text()).match(/\/assets\/[^"]+/g))]
  const cache = await caches.open(CACHE)
  for (const file of files) if (!(await cache.match(file))) await cache.add(file)
  await cache.put('/', page)
  for (const { url } of await cache.keys()) {
    const { pathname } = new URL(url)
    if (pathname !== '/' && !files.includes(pathname)) await cache.delete(url)
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(fetch('/', { cache: 'no-cache' }).then((page) => (page.ok ? keep(page) : Promise.reject(new Error('No page to keep')))))
})
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== location.origin) return
  if (request.mode === 'navigate' && pathname === '/') {
    event.respondWith(
      fetch(request).then((page) => {
        if (page.ok) event.waitUntil(keep(page.clone()).catch(() => {}))
        return page
      }, () => caches.match('/').then((page) => page ?? Response.error())),
    )
  } else if (pathname.startsWith('/assets/')) {
    event.respondWith(caches.match(request).then((file) => file ?? fetch(request)))
  }
})
