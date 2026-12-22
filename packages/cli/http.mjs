import { EventEmitter } from 'node:events'
import { isIPv4 } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'

// Only the scanned private IPv4 origin can receive credentials or file data.
export async function joinLocal(input) {
  const url = new URL(input)
  if (
    url.protocol !== 'http:' ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    !isIPv4(url.hostname) ||
    !/^(10\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) ||
    !/^\/s\/[A-Za-z0-9-]{1,63}$/.test(url.pathname) ||
    !/^#lan-[a-f0-9]{64}$/.test(url.hash)
  )
    throw Error('INVALID_LAN_LINK')
  const events = new EventEmitter()
  const abort = new AbortController()
  let key = url.hash.slice(5)
  async function post(op, body, headers, signal = abort.signal) {
    const res = await fetch(url.origin + '/portal/' + op, {
      method: 'POST',
      redirect: 'error',
      headers: { ...headers, 'X-Portal': key },
      body,
      signal,
    })
    if (!res.ok) throw Error('LAN_HTTP_' + res.status)
    return res.status === 204 ? null : res.json()
  }
  const { session, sendOnly } = await post('join')
  if (!/^[a-f0-9]{64}$/.test(session)) throw Error('INVALID_SESSION')
  key = session
  let files = [],
    last = '',
    ready = false,
    queue = Promise.resolve()
  const connected = Promise.withResolvers()
  const close = () => {
    if (abort.signal.aborted) return
    abort.abort()
    void post('end', null, {}, AbortSignal.timeout(2000)).catch(() => {})
    connected.reject(Error('CLOSED'))
    events.emit('closed')
  }
  async function poll() {
    while (!abort.signal.aborted) {
      const state = await post('state')
      if (state.phase === 'pending') {
        if (last !== state.code) events.emit('pending', { code: state.code })
        last = state.code
      } else if (state.phase === 'ready') {
        ready = true
        connected.resolve()
        const snapshot = JSON.stringify(state.files)
        if (snapshot !== last) {
          files = state.files.map(({ id, source, name, size, done }) => ({
            id,
            source: source === 'computer' ? 'peer' : 'local',
            name,
            size,
            done,
          }))
          events.emit('files', files)
          last = snapshot
        }
      } else throw Error('INVALID_STATE')
      await wait(350)
    }
  }
  void poll().catch(close)
  return Object.assign(events, {
    ready: () => connected.promise,
    close,
    files: () => files,
    share(sources) {
      if (!ready || sendOnly) throw Error('UPLOAD_UNAVAILABLE')
      for (const file of sources)
        queue = queue
          .then(async () => {
            const { name, size } = file
            events.emit('progress', { direction: 'send', bytes: 0, size })
            await post('upload', file.slice(0, size), {
              'X-Name': encodeURIComponent(name),
              'X-Size': String(size),
            })
            events.emit('progress', { direction: 'send', bytes: size, size })
            events.emit('sent', { name, size })
          })
          .catch((e) => events.emit('error', e))
    },
    async download(id, { writable, signal }) {
      const file = files.find((f) => f.id === id && f.source === 'peer')
      if (!file) throw Error('UNAVAILABLE')
      const grant = await post('download', JSON.stringify({ op: 'download', id }), {
        'Content-Type': 'application/json',
      })
      const link = new URL(grant.url)
      if (
        link.protocol !== 'http:' ||
        !link.port ||
        link.hostname !== url.hostname ||
        link.username ||
        link.password ||
        link.search ||
        link.hash ||
        !/^\/f\/[a-f0-9]{64}$/.test(link.pathname)
      )
        throw Error('INVALID_DOWNLOAD')
      const response = await fetch(link, {
        redirect: 'error',
        signal: AbortSignal.any([abort.signal, signal]),
      })
      if (response.status !== 200) throw Error('DOWNLOAD_FAILED')
      let bytes = 0
      for await (const chunk of response.body) {
        bytes += chunk.length
        if (bytes > file.size) throw Error('SIZE_MISMATCH')
        await writable.write(chunk)
        events.emit('progress', { direction: 'receive', bytes, size: file.size })
      }
      if (bytes !== file.size) throw Error('SIZE_MISMATCH')
      await writable.close()
    },
  })
}
