import { Portal } from '../packages/sdk/dist/index.js'
import wrtc from '@roamhq/wrtc'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const baseURL = process.argv[2]
assert.ok(baseURL)
const p = new Portal({ baseURL, createPeer: () => new wrtc.RTCPeerConnection({ iceServers: [] }) })
const wait = async (f) => {
  for (let i = 0; i < 500; i++) {
    if (f()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw Error('TIMEOUT')
}
const timeout = setTimeout(() => process.exit(2), 300000)
try {
  const a = await p.create(),
    b = await p.join(a.invitation.id)
  await wait(() => a.code && a.code === b.code)
  a.allow(a.code)
  await b.ready()
  const size = 1024 ** 3 + 173
  const expected = createHash('sha256')
  const received = createHash('sha256')
  const generate = (offset, n) => {
    const data = new Uint8Array(n)
    for (let i = 0; i < n; i++) data[i] = (offset + i) % 251
    return data
  }
  const [id] = a.share([
    { name: 'generated.bin', size, slice: (i, j) => new Blob([generate(i, Math.min(j, size) - i)]) },
  ])
  await wait(() => b.paths === 3 && b.files().length)
  const ac = new AbortController()
  let aborted = false
  await assert.rejects(
    b.download(id, {
      signal: ac.signal,
      writable: new WritableStream({
        write() {
          ac.abort()
        },
        abort() {
          aborted = true
        },
      }),
    }),
  )
  assert.ok(aborted)
  await new Promise((r) => setTimeout(r, 300))
  for (let i = 0; i < size; i += 1048576) expected.update(generate(i, Math.min(size - i, 1048576)))
  let n = 0
  const start = performance.now()
  await b.download(id, {
    writable: new WritableStream({
      write(data) {
        received.update(data)
        n += data.byteLength
      },
    }),
  })
  assert.equal(n, size)
  assert.equal(received.digest('hex'), expected.digest('hex'))
  console.log(
    'PASS cancel, restart and SHA256',
    n,
    'bytes',
    b.paths,
    'paths',
    Math.round(performance.now() - start),
    'ms',
  )
  a.close()
  b.close()
  clearTimeout(timeout)
  process.exit(0)
} catch (e) {
  console.error(e.message)
  process.exit(1)
}
