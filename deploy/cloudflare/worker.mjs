import {home, entry, guides, download, cli, assets} from './templates.mjs'

function respond(status, body = '', type = 'text/plain') {
  return new Response(new TextEncoder().encode(body), {
    status, headers: {'Content-Type': type + '; charset=utf-8'}
  })
}
const ok = (value = '') => respond(200, JSON.stringify(value), 'application/json')
const valid = s => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s)

async function pair(request, db, scope) {
  if (request.method !== 'POST') return respond(405)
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
    const [,insert] = await db.batch([
      db.prepare('DELETE FROM rooms WHERE expires<=unixepoch()'),
      stmt(`INSERT OR IGNORE INTO rooms(id,owner,offer,reply,expires)
        SELECT ?,?,?,?,unixepoch()+300 WHERE (SELECT count(*) FROM rooms)<1024`,
        id, owner, op === 'create' ? envelope : '', op === 'reply' ? envelope : null)
    ])
    if (insert.meta.changes) return ok()
    return respond(await stmt('SELECT 1 FROM rooms WHERE '+live, id).first() ? 409 : 429)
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
  if(path === '/cli') return respond(200,cli,'text/html')
  if(path === '/download') return respond(200,download,'text/html')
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
    const result = await route(request, env)
    const response = new Response(request.method === 'HEAD' ? null : result.body, result)
    response.headers.set('Cache-Control','no-store, no-transform')
    response.headers.set('Referrer-Policy','same-origin')
    response.headers.set('X-Content-Type-Options','nosniff')
    response.headers.set('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    const filename = new URL(request.url).pathname.split('/').pop()
    if(result.ok && assets.includes(filename) && /\.(dmg|exe)$/.test(filename)){
      response.headers.set('Content-Disposition','attachment; filename="'+filename+'"')
      response.headers.set('Content-Type','application/octet-stream')
    }
    return response
  }
}
