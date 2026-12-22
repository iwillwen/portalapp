import {home, entry, guides, assets} from './templates.mjs'

function respond(status, body = '', type = 'text/plain') {
  return new Response(new TextEncoder().encode(body), {
    status, headers: {'Content-Type': type + '; charset=utf-8'}
  })
}
const ok = (value = '') => respond(200, JSON.stringify(value), 'application/json')
const valid = s => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s)

const issueLimit = 60
async function sourceKey(request) {
  // Only use Cloudflare's edge header. Group rotating IPv6 addresses by /64.
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  let network = ip
  if (ip.includes(':')) {
    const [left,right=''] = ip.split('::')
    const head = left ? left.split(':') : []
    const tail = right ? right.split(':') : []
    const groups = [...head, ...Array(8-head.length-tail.length).fill('0'), ...tail]
    network = groups.slice(0,4).map(v=>parseInt(v,16).toString(16)).join(':')
  }
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(network))
  return Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,'0')).join('')
}

async function pair(request, db, scope) {
  if (request.method !== 'POST') return respond(405)
  // Browser pairing is same-origin. Native desktop and CLI clients omit Origin.
  const origin = request.headers.get('Origin')
  if (origin !== null && origin !== new URL(request.url).origin) return respond(403)
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type'))) return respond(415)
  let input
  try {
    const bytes = new Uint8Array(4096)
    let offset = 0
    for await (const chunk of request.body) {
      if (offset + chunk.length > bytes.length) return respond(413)
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    input = JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset)))
  } catch { return respond(400) }
  if (!valid(input?.id) || Object.keys(input).some(k =>
    !['op','id','envelope','owner'].includes(k) || typeof input[k] !== 'string')) return respond(400)
  const {op, owner, envelope} = input
  if (!['create','reply','get','answer','take','cancel'].includes(op)) return respond(400)
  if (['create','reply','answer'].includes(op) && !/^[a-f0-9]{56,3000}$/i.test(envelope)) return respond(400)
  if (['create','reply','take','cancel'].includes(op) && !valid(owner)) return respond(400)
  const id = scope + input.id
  const stmt = (sql, ...args) => db.prepare(sql).bind(...args)
  const live = 'id=? AND expires>unixepoch()'
  if (op === 'create' || op === 'reply') {
    const source = await sourceKey(request)
    const nonce = crypto.randomUUID()
    // One atomic D1 batch across all store paths and both mailbox creation modes.
    const [,,,insert] = await db.batch([
      db.prepare('DELETE FROM rooms WHERE expires<=unixepoch()'),
      db.prepare('DELETE FROM pair_issues WHERE expires<=unixepoch()'),
      stmt(`INSERT INTO pair_issues(nonce,source,expires)
        SELECT ?,?,unixepoch()+300
        WHERE (SELECT count(*) FROM pair_issues WHERE source=?) < ?
          AND NOT EXISTS (SELECT 1 FROM rooms WHERE id=?)
          AND (SELECT count(*) FROM rooms)<1024`, nonce, source, source, issueLimit, id),
      stmt(`INSERT INTO rooms(id,owner,offer,reply,expires)
        SELECT ?,?,?,?,expires FROM pair_issues WHERE nonce=?`,
        id, owner, op === 'create' ? envelope : '', op === 'reply' ? envelope : null, nonce)
    ])
    if (insert.meta.changes) return ok()
    if (await stmt('SELECT 1 FROM rooms WHERE '+live, id).first()) return respond(409)
    const oldest = await stmt('SELECT min(expires)-unixepoch() AS wait FROM pair_issues WHERE source=?',source).first()
    const limited = respond(429)
    limited.headers.set('Retry-After',String(Math.max(1,oldest?.wait || 30)))
    return limited
  }
  if (op === 'answer') {
    const result = await stmt('UPDATE rooms SET reply=? WHERE '+live+' AND reply IS NULL', envelope, id).run()
    if (result.meta.changes) return ok()
  }
  if (op === 'take' || op === 'cancel') {
    // Only the successful atomic deletion can release a reply.
    const deleted = await stmt('DELETE FROM rooms WHERE '+live+' AND owner=?'+
      (op === 'take' ? ' AND reply IS NOT NULL' : '')+' RETURNING reply', id, owner).first()
    if (deleted) return ok(deleted.reply ?? '')
  }
  const room = await stmt('SELECT owner,offer,reply IS NULL AS pending FROM rooms WHERE '+live, id).first()
  if (!room) return respond(404)
  if (op === 'get' && room.pending) return ok(room.offer)
  if (op === 'take' && room.owner === owner) return ok()
  return respond(409)
}

async function route(request, env) {
  const url = new URL(request.url)
  const scope = url.pathname.match(/^\/store\/[a-f0-9]{32}(?=\/)/)?.[0] ?? ''
  const path = url.pathname.slice(scope.length)
  if (path === '/pair') return pair(request, env.PAIR_DB, scope)
  if (!['GET','HEAD'].includes(request.method)) return respond(405)
  if(path === '/cli'||path === '/download') return respond(200,home,'text/html')
  if (path === '/tsconnect.html') return respond(200, '<!doctype html><meta charset="utf-8"><script type="module" src="./tsconnect.js"></script>', 'text/html')
  if (path === '/health') return respond(200, 'ok')
  if (path === '/' || /^\/s\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(path)) {
    const lang = (request.headers.get('Accept-Language') || 'en').split(/[,;]/)[0].toLowerCase()
    const guide = guides[lang.startsWith('zh') ? (/-((hant)|(tw)|(hk)|(mo))\b/.test(lang)?2:1) : ({ja:3,ko:4,de:5,fr:6,ru:7}[lang.split('-')[0]] ?? 0)]
    const prefix = path === '/' ? './' : '../'
    const page = /micromessenger/i.test(request.headers.get('user-agent'))
      ? guide.replace('/style.css', prefix+'style.css').replace('{{home}}',prefix)
      : path === '/' ? home : entry
    return respond(200, page, 'text/html')
  }
  if (!assets.includes(path.slice(1))) return respond(404)
  url.pathname = path
  return env.ASSETS.fetch(new Request(url, request))
}

export default {
  async fetch(request, env) {
    const target = new URL(request.url)
    if (target.hostname === 'www.portalapp.link' || (target.hostname === 'portalapp.link' && target.protocol === 'http:')) {
      target.host = 'portalapp.link'
      target.protocol = 'https:'
      return Response.redirect(target.href, 308)
    }
    const result = await route(request, env)
    const response = new Response(request.method === 'HEAD' ? null : result.body, result)
    response.headers.set('Cache-Control','no-store, no-transform')
    response.headers.set('Referrer-Policy','same-origin')
    response.headers.set('X-Content-Type-Options','nosniff')
    response.headers.set('Content-Security-Policy',"default-src 'self'; connect-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    const filename = new URL(request.url).pathname.split('/').pop()
    if (result.ok && filename === 'tsconnect.html') {
      response.headers.set('Referrer-Policy','no-referrer')
      response.headers.set('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: https://*.tailscale.com wss://*.tailscale.com; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
    }
    if(result.ok && assets.includes(filename) && /\.(dmg|exe|tgz)$/.test(filename)){
      response.headers.set('Content-Disposition','attachment; filename="'+filename+'"')
      response.headers.set('Content-Type','application/octet-stream')
    }
    return response
  }
}
