import assert from 'node:assert/strict'
import wrtc from '@roamhq/wrtc'
import { randomBytes } from 'node:crypto'
import { Portal } from '../packages/sdk/dist/index.js'
assert.throws(() => new Portal(), /BASE_URL_REQUIRED/)
assert.throws(() => new Portal({ baseURL: 'https://portalapp.link/' }), /SELF_HOSTED_SIGNALING_REQUIRED/)
assert.throws(() => new Portal({
  baseURL: 'https://app.example/', signaling: 'https://portalapp.link/pair'
}), /SELF_HOSTED_SIGNALING_REQUIRED/)
const portal = new Portal({
  baseURL: process.argv[2],
  createPeer: () => new wrtc.RTCPeerConnection({ iceServers: [] }),
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const wait = async (f) => {
  for (let i = 0; i < 200; i++) {
    if (f()) return
    await sleep(50)
  }
  throw Error('TIMEOUT ' + f)
}
async function run(link) {
  const a = await portal.create()
  const { id, url } = a.invitation
  assert.equal(portal.parseInvite(url).id, id)
  a.on('error', console.error)
  const b = await portal.join(link ? url : id)
  b.on('error', console.error)
  await wait(() => a.code && a.code === b.code)
  assert.throws(() => a.allow('invalid'))
  a.allow(a.code)
  await b.ready()
  console.log('ready', link ? 'link' : 'ID')
  await assert.rejects(portal.join(id))
  const send = async (x, y, size) => {
    const bytes = randomBytes(size)
    const [id] = x.share([new File([bytes], '中文.bin')])
    await wait(() => y.files().some((f) => f.id === id))
    if (size >= 1048576) await wait(() => y.paths === 3)
    const chunks = []
    await y.download(id, {
      writable: new WritableStream({
        write(v) {
          chunks.push(v)
        },
      }),
    })
    assert.deepEqual(Buffer.concat(chunks), bytes)
    await sleep(100)
    x.revoke(id)
    await wait(() => !y.files().some((f) => f.id === id))
  }
  await Promise.all([send(a, b, link ? 0 : 4000001), send(b, a, link ? 18345 : 3100033)])
  console.log('PASS both directions paths', a.paths, b.paths)
  a.close()
  await wait(() => b.state === 'closed')
}
try {
  await run(false)
  await run(true)
  process.exit(0)
} catch (e) {
  console.error(e)
  process.exit(1)
}
