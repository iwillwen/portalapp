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

// A local attachment response gives Android download handlers a filename
// even when they ignore the download attribute on blob: links.
const exportsByUrl = new Map<string, { file: File; port: MessagePort }>()
worker.addEventListener('message', (event) => {
  const port = event.ports[0]
  const file = event.data?.file
  if (event.data?.type !== 'portal-export' || !port || !(file instanceof File)) return
  const url = new URL('_download/' + crypto.randomUUID(), scopeURL).href
  exportsByUrl.set(url, { file, port })
  setTimeout(() => exportsByUrl.delete(url), 10000)
  port.postMessage(url)
})
worker.addEventListener('fetch', (event) => {
  const { url, method } = event.request
  if (method !== 'GET' || !url.startsWith(scopeURL.href + '_download/')) return
  const entry = exportsByUrl.get(url)
  if (!entry) {
    event.respondWith(new Response(null, { status: 404 }))
    return
  }
  exportsByUrl.delete(url)
  const { file, port } = entry
  const ascii = file.name.replace(/[^a-zA-Z0-9._ ()-]/g, '_')
  const encoded = encodeURIComponent(file.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))
  event.respondWith(new Response(file, { headers: {
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`,
    'Content-Type': 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(file.size),
    'Cache-Control': 'no-store',
  } }))
  port.postMessage('started')
})
