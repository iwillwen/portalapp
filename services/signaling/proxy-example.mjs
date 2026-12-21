// Mount on the integrating app's origin at /pair. Configure a per-client
// rate limit there too: the upstream sees the proxy's egress address.
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== '/pair' || url.search) return new Response(null, { status: 404 })
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 })
    if (!/^application\/json(;|$)/i.test(request.headers.get('Content-Type') || ''))
      return new Response(null, { status: 415 })
    const reader = request.body?.getReader()
    if (!reader) return new Response(null, { status: 400 })
    const bytes = new Uint8Array(4096)
    let offset = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (offset + value.byteLength > bytes.length) {
        await reader.cancel()
        return new Response(null, { status: 413 })
      }
      bytes.set(value, offset)
      offset += value.byteLength
    }
    // Configure your own upstream on the server, never from invitation data.
    if (!env.PORTAL_SIGNALING_URL) return new Response(null, { status: 503 })
    const response = await fetch(env.PORTAL_SIGNALING_URL, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: bytes.subarray(0, offset),
    })
    const headers = new Headers({ 'Cache-Control': 'no-store', 'Content-Type': 'application/json' })
    if (response.headers.has('Retry-After'))
      headers.set('Retry-After', response.headers.get('Retry-After'))
    return new Response(response.body, { status: response.status, headers })
  },
}
