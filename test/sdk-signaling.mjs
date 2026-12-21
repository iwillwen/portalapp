// Run against the standalone Rust server with PORTAL_ORIGINS=http://127.0.0.1:18846
import { chromium, webkit } from 'playwright'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const sdk = await readFile(process.argv[3] || 'packages/sdk/dist/index.js')
const endpoint = process.argv[2] || 'http://127.0.0.1:8080/pair'
const browser = await (process.env.WEBKIT ? webkit : chromium).launch({
  executablePath: process.env.QD_BROWSER,
})
const servers = []
async function page(port) {
  const server = createServer((req, res) => {
    const module = req.url === '/sdk.js'
    res.setHeader('Content-Type', module ? 'text/javascript' : 'text/html')
    res.end(module ? sdk : '<!doctype html><title>SDK integration</title>')
  })
  servers.push(server)
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const p = await browser.newPage()
  await p.goto('http://127.0.0.1:' + server.address().port)
  await p.evaluate(async (signaling) => {
    const { Portal } = await import('/sdk.js')
    window.client = new Portal({ baseURL: location.origin, signaling })
  }, endpoint)
  return p
}
try {
  const blocked = await page(0)
  assert.equal(await blocked.evaluate(async (url) => {
    try {
      await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      return false
    } catch (error) {
      return error instanceof TypeError
    }
  }, endpoint), true)
  const host = await page(18846)
  const peer = await browser.newPage()
  await peer.goto(host.url())
  const id = await host.evaluate(async () => {
    window.session = await window.client.create()
    return window.session.invitation.id
  })
  await peer.evaluate(async ({ id, signaling }) => {
    const { Portal } = await import('/sdk.js')
    window.session = await new Portal({ baseURL: location.origin, signaling }).join(id)
  }, { id, signaling: endpoint })
  for (const p of [host, peer]) await p.waitForFunction(() => window.session.code)
  const code = await peer.evaluate(() => window.session.code)
  assert.equal(await host.evaluate(() => window.session.code), code)
  await host.evaluate(code => window.session.allow(code), code)
  await peer.evaluate(() => window.session.ready())
  await host.evaluate(() => window.session.share([new File(['hello 世界'], 'hello.txt')]))
  await peer.waitForFunction(() => window.session.files().length === 1)
  const text = await peer.evaluate(async () => {
    const chunks = []
    await window.session.download(window.session.files()[0].id, {
      writable: new WritableStream({ write(chunk) { chunks.push(chunk) } }),
    })
    return new Blob(chunks).text()
  })
  assert.equal(text, 'hello 世界')
  await host.evaluate(() => window.session.close())
  console.log('PASS signaling origin allowlist, pairing and UTF-8 transfer')
} finally {
  await browser.close()
  for (const server of servers) server.close()
}
