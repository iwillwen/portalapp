const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.argv[2] || 'http://127.0.0.1:8788/'
const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36'
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.QD_BROWSER })
  try {
    for (const [ua, expected, width, brand] of [
      [chrome, 'chrome', 1280, 'Google Chrome'], [chrome+' Edg/145.0', 'edge', 1280, 'Microsoft Edge'],
      [chrome, null, 1280, 'Brave'],
      [chrome, 'chrome', 320], [chrome+' Edg/145.0', 'edge', 375],
      [chrome+' Mobile', null, 375], [chrome+' OPR/100', null, 1024],
      ['Mozilla/5.0 Firefox/140.0', null, 1024], ['Mozilla/5.0 Version/18.0 Safari/605.1.15', null, 1024],
    ]) {
      const page = await browser.newPage({userAgent:ua,viewport:{width,height:800}})
      await page.addInitScript(brand => Object.defineProperty(navigator, 'userAgentData', {
        value: brand ? { mobile: false, brands: [{brand:'Chromium'}, {brand}] } : undefined,
      }), brand)
      await page.goto(base)
      await page.waitForSelector('#home',{timeout:6000})
      const link = page.locator('header .homeStores a[target="_blank"]')
      assert.equal(await link.count(),expected ? 1 : 0)
      if (expected) {
        assert.equal(new URL(await link.getAttribute('href')).hostname,
          expected==='chrome'?'chromewebstore.google.com':'microsoftedge.microsoft.com')
        assert.equal(await link.locator('img').evaluate(async img=>{
          await img.decode()
          return new URL(img.src).pathname.split('/').pop()
        }),expected+'.svg')
        assert.ok((await link.boundingBox()).x > width/2)
      }
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      await page.close()
      console.log('PASS',expected,width)
    }
  } finally { await browser.close() }
})()
