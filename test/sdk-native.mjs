import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const baseURL = process.argv[2]
const child = spawn(
  'node',
  ['packages/cli/portal.cjs', 'send', '--json', '--auto-approve', '--', 'apps/web/src/i18n/locales.json'],
  { env: { ...process.env, QD_PUBLIC_BASE: baseURL }, detached: true },
)
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER })
try {
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const first = await lines.next()
  assert.ok(!first.done)
  const { url } = JSON.parse(first.value)
  const p = await browser.newPage()
  await p.route(new URL('sdk.js', baseURL).href, (r) =>
    r.fulfill({ path: 'packages/sdk/dist/index.js', contentType: 'text/javascript' }),
  )
  await p.route(baseURL, (r) => r.fulfill({ body: '<html></html>', contentType: 'text/html' }))
  await p.goto(baseURL)
  const link = await p.evaluate(async (url) => {
    const { Portal } = await import('./sdk.js')
    const s = await new Portal({ baseURL: location.origin }).join(url)
    const files = s.files().length
      ? s.files()
      : new Promise((r) =>
          s.on('files', (f) => {
            if (f.length) r(f)
          }),
        )
    await s.ready()
    if (!s.sendOnly) throw Error('expected read-only')
    const [file] = await files
    window.session = s
    return s.downloadUrl(file.id)
  }, url)
  const r = await fetch(link, { redirect: 'error' })
  assert.equal(r.status, 200)
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(await readFile('apps/web/src/i18n/locales.json')))
  console.log('PASS legacy send / browser SDK HTTP download')
  await p.evaluate(() => window.session.close())
} finally {
  await browser.close()
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {}
}
