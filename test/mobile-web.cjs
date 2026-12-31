const { chromium } = require('playwright'),
  fs = require('fs'),
  { spawn } = require('child_process'),
  assert = require('assert/strict')
const root = fs.mkdtempSync('/tmp/portalweb-'),
  pause = (ms) => new Promise((r) => setTimeout(r, ms))
const child = spawn('xcrun', [
  'simctl',
  'spawn',
  process.argv[2],
  require('path').resolve(process.argv[3]),
])
const out = require('readline')
  .createInterface({ input: child.stdout })
  [Symbol.asyncIterator]()
async function call(op = 'view', args = {}) {
  child.stdin.write(JSON.stringify({ op, ...args }) + '\n')
  let r = JSON.parse((await out.next()).value)
  if (r.error || r.notice) throw Error(r.error || r.notice)
  return r
}
;(async () => {
  const b = await chromium.launch({ executablePath: process.env.QD_BROWSER })
  const p = await b.newPage({ locale: 'zh-CN', acceptDownloads: true })
  p.setDefaultTimeout(18000)
  try {
    await call('start', { root, localPairTest: true })
    await p.goto('http://127.0.0.1:18788/')
    await p.waitForSelector('#code:visible')
    let s = await call()
    assert.equal(s.phase, 'idle')
    assert(s.invite && !s.files?.length)
    if (process.env.QD_PHONE_HOST) {
      await p.locator('#scanOpen').evaluate((button) => button.click())
      await p.locator('#scanPhoto').setInputFiles({
        name: 'phone.png',
        mimeType: 'image/png',
        buffer: await require('qrcode').toBuffer(s.invite, { scale: 8 }),
      })
    } else {
      const im = await p.evaluate(() => {
        let c = document.querySelector('#invite')
        return [
          c.width,
          Array.from(
            c.getContext('2d').getImageData(0, 0, c.width, c.height).data,
          ),
        ]
      })
      const url = require('jsqr')(
        new Uint8ClampedArray(im[1]),
        im[0],
        im[0],
      ).data
      assert(url.includes('#web~'))

      await assert.rejects(
        call('scan', { url: url.replace('127.0.0.1', 'localhost') }),
      )
      await assert.rejects(call('scan', { url: url.slice(0, -1) + '!' }))
      await call('scan', { url })
      assert.equal((await call('end')).phase, 'idle')
      const changed = url.replace(/#web~./, (x) =>
        x.endsWith('A') ? '#web~B' : '#web~A',
      )
      await call('scan', { url: changed })
      await assert.rejects(async () => {
        for (let i = 0; i < 100; i++) {
          await pause(100)
          await call()
        }
      }, /网页配对失败/)
      assert.equal((await call()).phase, 'idle')
      console.log(
        'PASS foreign origin, invalid ID, cancellation and altered offer',
      )
      s = await call('scan', { url })
      assert.equal(s.phase, 'dialing')
    }
    for (let i = 0; i < 100 && s.phase !== 'pending'; i++) {
      await pause(250)
      s = await call()
    }
    assert.equal(s.phase, 'pending')
    assert.equal(s.files.length, 0)
    await p.waitForSelector('#pending:visible')
    assert((await p.textContent('.digits')).trim() === s.code)
    if (process.env.QD_SCREENSHOTS)
      await p.screenshot({
        path: process.env.QD_SCREENSHOTS + '/web-pending.png',
      })
    assert(await p.isHidden('#ready'))
    await call('approve', { id: s.id })
    await p.waitForSelector('#ready:visible')
    console.log('approved')
    const buf = Buffer.alloc(1048832, 53)
    await p.setInputFiles('#files', {
      name: 'web.bin',
      mimeType: 'application/octet-stream',
      buffer: buf,
    })
    for (let i = 0; i < 100 && !fs.existsSync(root + '/Received/web.bin'); i++)
      await pause(150)
    assert(fs.readFileSync(root + '/Received/web.bin').equals(buf))
    console.log('web to sim PASS')
    fs.writeFileSync(root + '/ios.bin', Buffer.alloc(1048577, 84))
    await call('share', { id: s.id, paths: [root + '/ios.bin'] })
    const button = p.locator('button[data-file]').first()
    await button.waitFor()
    if (process.env.QD_SCREENSHOTS)
      await p.screenshot({
        path: process.env.QD_SCREENSHOTS + '/web-ready.png',
      })
    const pending = p.waitForEvent('download')
    await button.click()
    const download = await pending
    assert(
      fs
        .readFileSync(await download.path())
        .equals(fs.readFileSync(root + '/ios.bin')),
    )
    console.log('sim to web PASS')
  } catch (e) {
    console.error(
      e.name,
      e.stack.split('\n').find((l) => l.includes('mobile-web.cjs:')),
    )
    process.exitCode = 1
  } finally {
    await b.close()
    child.stdin.end()
    fs.rmSync(root, { recursive: true, force: true })
  }
})()
