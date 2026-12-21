const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const base=process.argv[2] || 'http://127.0.0.1:8788/'
;(async()=>{
  const b=await (process.env.WEBKIT?webkit:chromium).launch({executablePath:process.env.QD_BROWSER})
  try{
    for(const mobile of [false,true]){
      const p=await b.newPage({locale:'en',hasTouch:mobile,isMobile:mobile,viewport:mobile?{width:375,height:812}:{width:1024,height:768}})
      p.setDefaultTimeout(8000)
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      await p.goto(new URL('download',base).href)
      const trigger=p.locator('button.language')
      const menu=p.getByRole('menu')
      await p.mouse.move(1,1)
      await trigger.scrollIntoViewIfNeeded()
      if(mobile)await trigger.tap()
      else await trigger.press('Enter')
      await menu.waitFor()
      assert.deepEqual(await menu.getByRole('menuitemradio').allInnerTexts(),['English','简体中文','繁體中文','日本語','한국어','Deutsch','Français','Русский'])
      assert.equal(await menu.getByRole('menuitemradio',{checked:true}).innerText(),'English')
      const box=await menu.boundingBox()
      assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=p.viewportSize().width && box.y+box.height<=p.viewportSize().height)
      if(process.env.SCREENSHOTS)await p.screenshot({path:'build/menu/'+mobile+'.png'})
      if(mobile)await menu.getByText('Русский').tap()
      else{
        await p.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        await p.locator('button.language:focus').waitFor()
        await trigger.press('Enter')
        await menu.waitFor()
        await p.locator('[role=menuitemradio]:focus').waitFor()
        await p.keyboard.press('ArrowDown')
        await p.locator('[role=menuitemradio][lang=zh-CN]:focus').waitFor()
        await p.keyboard.press('Enter')
      }
      const lang=mobile?'ru':'zh-CN'
      await p.waitForFunction(lang=>document.documentElement.lang===lang,lang)
      await p.goto(base)
      await trigger.waitFor()
      assert.equal(await p.getAttribute('html','lang'),lang)
      assert.deepEqual(errors,[])
      console.log('PASS',mobile?'touch':'keyboard',lang)
      await p.close()
    }
  }finally{await b.close()}
})()
