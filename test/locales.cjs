const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const base=process.argv[2] || 'http://127.0.0.1:8788/'
const catalog=require('../apps/web/src/i18n/locales.json')
;(async()=>{
 const b=await (process.env.WEBKIT?webkit:chromium).launch({executablePath:process.env.QD_BROWSER})
 try{
  for(const [i,locale] of ['en','zh-CN','zh-TW','ja','ko','de','fr','ru'].entries()){
   const p=await b.newPage({locale,viewport:{width:375,height:812}})
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   for(const [path,key] of [['download','下载 Portal'],['','连接另一台设备'],['s/Browser','请扫描对方最新的 Portal 二维码。']]){
    await p.goto(new URL(path,base).href)
    if(!path)await p.waitForSelector('#code:visible')
    await p.waitForSelector('.language',{timeout:5000})
    const expected=i!==1?catalog[key][i===0?0:i-1]:key
    assert.equal(await p.getAttribute('html','lang'),locale)
    await p.getByText(expected,{exact:false}).first().waitFor({state:'attached',timeout:5000})
    assert.ok((await p.innerText('body')).includes(expected),locale+' '+path)
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),locale+' overflow')
    if(path==='download'){
      const back=p.locator('#back a[data-slot=button]')
      assert.equal(await back.getAttribute('href'),'./')
      assert.equal(await back.locator('svg').count(),1)
      assert.equal(await back.innerText(),i!==1?catalog['返回网页版'][i===0?0:i-1]:'返回网页版')
      assert.equal(await p.locator('[download] svg.lucide-arrow-down').count(),2)
    }
    if(path==='download'||!path){
      const selector = path ? '.storeLinks' : '#home .homeStores'
      await p.locator(selector).waitFor()
      const icons = p.locator(selector+' a img')
      assert.equal(await icons.count(),2)
      assert.deepEqual(await icons.evaluateAll(async images => Promise.all(images.map(async img => {
        await img.decode()
        return new URL(img.src).pathname.split('/').pop()
      }))),['chrome.svg','edge.svg'])
      const stores = await p.locator(selector+' a[target="_blank"]:not([download])').evaluateAll(links => links.map(a => a.href))
      assert.deepEqual(stores, ['https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd','https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh'])
      for(const file of ['README.md','README.zh-CN.md']){
        const readme = require('node:fs').readFileSync(file,'utf8')
        for(const url of stores) assert.ok(readme.includes(url))
      }
      if(process.env.SCREENSHOTS)await p.screenshot({path:'build/release/'+locale+'.png',fullPage:true})
    }
   }
   assert.deepEqual(errors,[])
   await p.close()
   console.log('PASS',locale)
  }
 }finally{await b.close()}
})()
