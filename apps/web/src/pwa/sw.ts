/// <reference lib="webworker" />
// Vite injects a static shell and a closed list of build assets. No runtime
// response, pairing URL or file ever becomes a Cache Storage entry.
declare const PORTAL_BUILD: { version: string; assets: string[]; shell: string }
const worker = globalThis as unknown as ServiceWorkerGlobalScope
const scopeURL = new URL(worker.registration.scope)
const prefix = 'portal-shell:' + scopeURL.pathname + ':'
const cacheName = prefix + PORTAL_BUILD.version
const assets = new Set(PORTAL_BUILD.assets.map((path) => new URL(path, scopeURL).href))

worker.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll([...assets])))
})
worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key)
      }
      await worker.clients.claim()
    })(),
  )
})
worker.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(scopeURL.href)) return
  if (assets.has(request.url)) {
    event.respondWith(
      fetch(request).catch(async () => {
        const asset = await caches.match(request, { cacheName })
        return asset ?? Response.error()
      }),
    )
    return
  }
  // Offline navigation always opens a clean home screen, never a stale invite.
  if (request.mode === 'navigate' && request.url === scopeURL.href) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(PORTAL_BUILD.shell, {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'Content-Security-Policy':
                "default-src 'self'; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
            },
          }),
      ),
    )
  }
})
