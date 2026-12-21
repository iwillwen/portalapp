const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base=new URL(process.argv[2]||'http://127.0.0.1:8788/')
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.QD_BROWSER})
  try{
    const ctx=await browser.newContext({locale:'zh-CN',hasTouch:true,isMobile:true,viewport:{width:360,height:800}})
    const page=await ctx.newPage()
    page.setDefaultTimeout(10000)
    for(const scope of ['', 'store/012345678901234567890123456789ab/']){
      const start=new URL(scope,base)
      await page.goto(start.href)
      await page.waitForSelector('#code:visible')
      await page.waitForFunction(url=>navigator.serviceWorker.controller?.scriptURL===url,new URL('sw.js',start).href)
      const manifest=await page.evaluate(async()=>await (await fetch(document.querySelector('[rel=manifest]').href)).json())
      assert.equal(manifest.display,'standalone')
      assert.equal(new URL(manifest.start_url,start).href,start.href)
      for(const icon of manifest.icons){
        const dims=await page.evaluate(async path=>{
          const img=new Image()
          img.src=path
          await img.decode()
          return img.width+'x'+img.height
        },icon.src)
        assert.equal(dims,icon.sizes)
      }
      const paths=await page.evaluate(async()=>{
        const urls=[]
        for(const key of await caches.keys())for(const request of await (await caches.open(key)).keys())urls.push(request.url)
        return urls
      })
      assert.ok(paths.length>5&&paths.every(path=>/\.(js|css|webmanifest|svg|png)$/.test(path)))
      await ctx.setOffline(true)
      await page.reload()
      await page.waitForSelector('#time:has-text("当前离线")')
      assert.ok(await page.isHidden('#code'))
      await ctx.setOffline(false)
      await page.waitForSelector('#code:visible')
      console.log('PASS manifest, scoped static cache, offline launch, fresh online pairing',scope||'/')
    }
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
