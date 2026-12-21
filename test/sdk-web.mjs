import { chromium, webkit } from 'playwright'
import wrtc from '@roamhq/wrtc'
import assert from 'node:assert/strict'
import { Portal } from '../packages/sdk/dist/index.js'
const engine = process.env.WEBKIT ? webkit : chromium
const b = await engine.launch({ executablePath: process.env.QD_BROWSER })
const baseURL = process.argv[2]
const portal = new Portal({ baseURL, createPeer: () => new wrtc.RTCPeerConnection({ iceServers: [] }) })
const wait = async (f) => {
  for (let i = 0; i < 400; i++) {
    if (f()) return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw Error('TIMEOUT ' + f)
}
async function run(host) {
  const p = await b.newPage({ locale: 'zh-CN' })
  p.setDefaultTimeout(24000)
  await p.addInitScript(() => {
    window.showSaveFilePicker = async () => ({
      createWritable: async () => {
        let size = 0,
          valid = true
        return {
          async write(buf) {
            size += buf.byteLength
            valid = valid && new Uint8Array(buf).every((v) => v === 42)
          },
          async close() {
            window.saved = { size, valid }
          },
          async abort() {},
        }
      },
    })
  })
  let s
  if (host) {
    s = await portal.create()
    await p.goto(s.invitation.url)
    await p.waitForSelector('#pending:visible')
    await wait(() => s.code)
    assert.equal(await p.textContent('.digits'), s.code)
    s.allow(s.code)
  } else {
    await p.goto(baseURL)
    await p.waitForSelector('#code:visible')
    s = await portal.join(await p.textContent('#code'))
    await p.waitForSelector('#confirm:visible')
    await wait(() => s.code)
    assert.equal(await p.textContent('.digits'), s.code)
    await p.click('#accept')
  }
  await p.waitForSelector('#ready:visible')
  await s.ready()
  s.on('error', (e) => console.log(e.name))
  const size = 2097155
  const [id] = s.share([new File([Buffer.alloc(size, 42)], 'sdk.bin')])
  await p.setInputFiles('#files', {
    name: 'web.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(size, 96),
  })
  await wait(() => s.files().length === 2)
  await wait(() => s.paths === 3)
  console.log(engine.name(), host ? 'SDK host' : 'Web host', '3 paths')
  const chunks = []
  await Promise.all([
    p.click('[data-file="' + id + '"]'),
    s.download(s.files().find((f) => f.source === 'peer').id, {
      writable: new WritableStream({
        write(chunk) {
          chunks.push(chunk)
        },
      }),
    }),
  ])
  assert.ok(Buffer.concat(chunks).equals(Buffer.alloc(size, 96)))
  await p.waitForFunction(() => window.saved)
  assert.deepEqual(await p.evaluate(() => window.saved), { size, valid: true })
  console.log('PASS simultaneous web / SDK transfers')
  s.close()
  await p.close()
}
let code = 0
try {
  await run(true)
  await run(false)
} catch (e) {
  console.log(e.message.split('\n')[0].slice(0, 90))
  code = 1
}
await b.close()
process.exit(code)
