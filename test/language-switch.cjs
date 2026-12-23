const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = process.argv[2] || 'http://127.0.0.1:8788/'
const catalog = require('../apps/web/src/i18n/locales.json')
async function change(page, lang) {
  const before = await page.evaluate(() => performance.timeOrigin)
  await page.locator('button.language').click()
  await page.locator('[role=menuitemradio][lang="' + lang + '"]').click()
  await page.waitForFunction(value => document.documentElement.lang === value, lang)
  await page.getByRole('menu').waitFor({state:'hidden'})
  assert.equal(await page.evaluate(() => performance.timeOrigin), before)
}
;(async () => {
  const browser = await chromium.launch({executablePath:process.env.QD_BROWSER})
  try {
    const p = await browser.newPage({locale:'en',viewport:{width:375,height:812}})
    p.setDefaultTimeout(10000)
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    await p.goto(base)
    await p.waitForSelector('#code:visible')
    const snapshot = () => p.evaluate(() => ({
      qr:document.querySelector('#invite').toDataURL(),
      id:document.querySelector('#code').textContent,
      input:document.querySelector('#target').value,
    }))
    await p.fill('#target','ABCD2345')
    const original = await snapshot()
    for (const [index,lang] of ['en','zh-CN','zh-TW','ja','ko','de','fr','ru','en'].entries()) {
      if (!index) continue
      await change(p,lang)
      const localized = key => lang==='zh-CN'?key:catalog[key][lang==='en'?0:index-1]
      assert.equal(await p.title(),localized('Portal · 文件互传'))
      assert.equal(await p.getAttribute('#target','placeholder'),localized('输入对方的连接 ID'))
      assert.match(await p.textContent('#time'),/\d+:\d\d/)
      const after = await snapshot()
      assert.ok(after.id===original.id && after.qr===original.qr && after.input===original.input)
    }
    console.log('PASS eight languages, same document, QR, ID, input and countdown')
    await p.goto(new URL('s/Browser',base).href)
    await p.getByText(catalog['请扫描对方最新的 Portal 二维码。'][0],{exact:true}).waitFor()
    await change(p,'zh-CN')
    assert.equal(await p.textContent('#message'),'请扫描对方最新的 Portal 二维码。')
    await p.goto(new URL('cli',base).href)
    assert.equal(await p.getAttribute('html','lang'),'zh-CN')
    await p.click('summary')
    await change(p,'en')
    assert.match(await p.innerText('#instructions'),/Set up Portal CLI/)
    await p.goto(new URL('download',base).href)
    await p.evaluate(()=>{Storage.prototype.setItem=()=>{throw Error('blocked')}})
    await change(p,'zh-CN')
    assert.equal(await p.title(),'下载 Portal')
    assert.deepEqual(errors,[])
    console.log('PASS pairing status, CLI instructions, persistence and blocked storage')
  } finally { await browser.close() }
})()
