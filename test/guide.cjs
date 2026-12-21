const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:18779/'
;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try{
    const page=await browser.newPage({locale:'zh-CN'})
    page.setDefaultTimeout(10000)
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
        if(window.rejectCopy)throw Error()
        window.copied=text
      }}})
    })
    await page.goto(base)
    await page.locator('.steps button').nth(3).click()
    assert.equal(await page.locator('.diagram > g:visible').getAttribute('id'),'agentScene')
    assert.equal(await page.locator('#agentScene').evaluate(el=>getComputedStyle(el).animationName),'scene-in')
    await page.locator('.scenes a').click()
    await page.waitForURL('**/cli')
    for(const lang of ['en','zh-CN','zh-TW','ja','ko','de','fr','ru']){
      await page.evaluate(lang=>localStorage.setItem('portal.language',lang),lang)
      await page.reload()
      await page.waitForSelector('.language')
      await page.click('#agentCopy')
      assert.match(await page.evaluate(()=>window.copied),/npm install -g @getportalapp\/cli/)
      await page.locator('.command button').first().click()
      assert.equal(await page.evaluate(()=>window.copied),'npm install -g @getportalapp/cli')
      await page.evaluate(()=>window.rejectCopy=true)
      await page.click('#agentCopy')
      assert.match(await page.evaluate(()=>getSelection().toString()),/portal-cli --help/)
      for(const width of [375,1024]){
        await page.setViewportSize({width,height:820})
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),lang+' '+width)
      }
    }
    console.log('PASS',engine.name(),'slides, agent instructions, clipboard fallback, 8 locales, mobile & desktop')
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
