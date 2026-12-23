const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = process.argv[2] || 'http://127.0.0.1:8788/'
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER })
  try {
    for (const locale of ['en','zh-CN','zh-TW','ja','ko','de','fr','ru']) {
      const page = await browser.newPage({ locale, viewport: {width:375,height:812} })
      page.setDefaultTimeout(6000)
      await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async value => { window.copiedConfig = value } },
      }))
      await page.goto(new URL('cli#mcp', base).href)
      await page.waitForSelector('#mcp code')
      await page.waitForFunction(() => {
        const box = document.getElementById('mcp').getBoundingClientRect()
        return box.top >= -1 && box.top < innerHeight / 2
      })
      await page.click('#mcp button')
      const json = JSON.parse(await page.evaluate(() => window.copiedConfig))
      for (const f of ['README.md','README.zh-CN.md','packages/mcp/README.md']) {
        const example = fs.readFileSync(f, 'utf8').split('```json\n')[1].split('```')[0]
        assert.deepEqual(json, JSON.parse(example))
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.doesNotMatch(await page.innerText('body'), /tailscale|tailnet/i)
      await page.close()
      console.log('PASS MCP',locale)
    }
  } finally { await browser.close() }
})()
