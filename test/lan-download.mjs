import { chromium, devices } from 'playwright'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const cli = 'target/release/portal-cli'
const ip = execFileSync(cli, ['list-ips'], { encoding: 'utf8' }).trim().split(/\s+/).at(-1)
const file = 'apps/web/src/i18n/locales.json'
const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER })
const child = spawn(cli, ['send', '--lan', '--ip', ip, '--json', '--', file])
try {
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const page = await browser.newPage({ ...devices['Pixel 7'] })
  page.setDefaultTimeout(10000)
  let popups = 0
  page.on('popup', () => popups++)
  await page.goto(JSON.parse((await lines.next()).value).url)
  await page.locator('.digits span').first().waitFor()
  child.stdin.write((await page.locator('.digits').textContent()) + '\n')
  const button = page.locator('button[data-file]').first()
  await button.waitFor()
  const original = page.url()
  for (let i = 0; i < 2; i++) {
    const pending = page.waitForEvent('download')
    await button.click()
    const download = await pending
    assert.ok(new URL(download.url()).pathname.endsWith('/locales.json'))
    assert.equal(download.suggestedFilename(), 'locales.json')
    assert.deepEqual(await readFile(await download.path()), await readFile(file))
    assert.equal(page.url(), original)
    assert.equal(popups, 0)
    assert.ok(await button.isVisible())
  }
  console.log('PASS mobile LAN downloads, bytes, filename, no popup, session retained')
} finally {
  child.kill()
  await browser.close()
}
