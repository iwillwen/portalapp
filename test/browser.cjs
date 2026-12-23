const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const url=process.argv[2]||'http://127.0.0.1:18381/'
;(async()=>{
 const b=await engine.launch({executablePath:process.env.QD_BROWSER})
 const a=await b.newPage({locale:'zh-CN',viewport:{width:1024,height:760}})
 const c=await b.newPage({locale:'zh-CN',hasTouch:true,isMobile:true,viewport:{width:360,height:800}})
 try{
  for(const p of [a,c]){
   p.on('pageerror',e=>console.log('page error',e.name))
   p.on('request',r=>{if(r.method()==='POST'){
     assert.equal(new URL(r.url()).pathname,new URL('pair',url).pathname)
     assert.ok(!/a=candidate|ice-ufrag|file\.bin/.test(r.postData()))
   }})
   p.setDefaultTimeout(18000)
   await p.addInitScript(opfs=>{
     window.locks={requests:0,held:0,max:0}
     Object.defineProperty(navigator,'wakeLock',{value:{async request(type){
       if(type!=='screen')throw Error('unexpected lock')
       const state=window.locks
       state.requests++
       state.max=Math.max(state.max,++state.held)
       const lock=new EventTarget()
       lock.release=async()=>{
         if(lock.released)return
         lock.released=true
         state.held--
         lock.dispatchEvent(new Event('release'))
       }
       return lock
     }}})
     if(opfs){
       window.showSaveFilePicker=undefined
       Object.defineProperty(navigator,'canShare',{value:()=>true})
       Object.defineProperty(navigator,'share',{value:async({files:[file]})=>{
         if(!window.cancelled){
           window.cancelled=true
           throw new DOMException('Cancelled','AbortError')
         }
         const buf=new Uint8Array(await file.arrayBuffer())
         window.saved={size:buf.length,valid:buf.every(v=>v===42)}
       }})
       return
     }
     window.showSaveFilePicker=async()=>({
       createWritable:async()=>{
         let size=0,valid=true
         return {async write(buf){size+=buf.byteLength;valid=valid&&new Uint8Array(buf).every(v=>v===42)},
           async close(){window.saved={size,valid}},async abort(){}}
       }
     })
   },!!process.env.QD_OPFS)
  }
  await Promise.all([a.goto(url),c.goto(url)])
  await a.waitForSelector('#code:visible')
  const code=await a.textContent('#code')
  assert.match(code,/^[A-Z2-9]{4} [A-Z2-9]{4}$/)
  await c.waitForSelector('#code:visible')
  await c.fill('#target',code)
  // The original invite and typed ID must still work after a locale change.
  for(const lang of ['en','zh-CN']){
    await Promise.all([a,c].map(async page=>{
      await page.click('button.language')
      await page.click('[role=menuitemradio][lang="'+lang+'"]')
      await page.waitForFunction(l=>document.documentElement.lang===l,lang)
    }))
  }
  assert.ok(await a.textContent('#code')===code && await c.inputValue('#target')===code)
  await c.click('#submit')
  await a.waitForSelector('#confirm:visible')
  await c.waitForSelector('#pending:visible')
  assert.equal(await a.textContent('.digits'),await c.textContent('.digits'))
  await a.click('#accept')
  await c.waitForSelector('#ready:visible')
  console.log('PASS',engine.name(),'ID and confirmation')
  if(engine===chromium){
    await a.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:s=>window.iceLog=s}}))
    await a.locator('#hostname').click({clickCount:5})
    const log=await a.evaluate(()=>window.iceLog)
    assert.match(log,/local ICE endpoints=\d+ mdns=\d+ srflx=\d+/)
    assert.match(log,/remote ICE endpoints=\d+ mdns=\d+ srflx=\d+/)
    assert.match(log,/ICE selected local=(host|srflx|prflx|relay|unknown) remote=(host|srflx|prflx|relay|unknown)/)
    assert.doesNotMatch(log,/addresses?=|gathered=|(?:\d+\.){3}\d+|\.local\b|ice-ufrag|ice-pwd|fingerprint:|web~|reply~/)
    console.log('PASS ICE counts and types without addresses or credentials')
  }
  const f={name:'file.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(4194307,42)}
  for(const page of [a,c]){
    assert.equal(await page.getAttribute('body','class'),'mobile')
    assert.equal(await page.textContent('#hostname'),'端到端直连')
    assert.ok(await page.isVisible('#ready #send'))
    assert.ok(await page.isVisible('#emptyFolder'))
  }
  const drag=await a.evaluateHandle(size=>{
    const data=new DataTransfer()
    data.items.add(new File([new Uint8Array(size).fill(42)],'file.bin'))
    return data
  },f.buffer.length)
  await a.dispatchEvent('#emptyFolder','dragover',{dataTransfer:drag})
  assert.ok(await a.isVisible('#dropHint'))
  await a.dispatchEvent('#emptyFolder','dragleave',{dataTransfer:drag})
  assert.ok(await a.isHidden('#dropHint'))
  await a.dispatchEvent('#ready','dragover',{dataTransfer:drag})
  await a.dispatchEvent('#ready','drop',{dataTransfer:drag})
  await drag.dispose()
  assert.ok(await a.isHidden('#dropHint'))
  console.log('PASS drag and drop')
  await c.setInputFiles('#files',{...f,name:'other.bin'})
  for(const page of [a,c]){
    await page.waitForFunction(()=>document.querySelectorAll('#folder .file').length===2)
    assert.equal(await page.locator('#folder button').count(),1)
    assert.ok(await page.isHidden('#zip'))
    assert.ok(!await page.evaluate(()=>window.saved))
  }
  assert.match(await a.locator('#folder .file:has(button)').innerText(),/other.bin/)
  assert.match(await c.locator('#folder .file:has(button)').innerText(),/file.bin/)
  if(process.env.QD_PREVIEW){
    await c.setViewportSize({width:390,height:844})
    await c.screenshot({path:'build/portal/peer-mobile.png'})
    await a.screenshot({path:'build/portal/peer-desktop.png'})
  }
  for(const p of [a,c])await p.evaluate(()=>{
    const poll=()=>{if(document.querySelector('#folder [data-source="phone"] progress')?.value>0)window.sentProgress=true}
    new MutationObserver(poll).observe(document.querySelector('#folder'),{attributes:true,childList:true,subtree:true})
  })
  for(const p of [a,c])assert.equal(await p.evaluate(()=>window.locks.requests),0)
  await a.click('#folder button')
  await a.waitForSelector('#folder .meter progress:visible')
  assert.ok(await a.isHidden('#folder button'))
  await c.click('#folder button')
  if(process.env.QD_OPFS){
    await c.waitForSelector('#folder button:has-text("保存")')
    assert.equal(await c.locator('#save').count(),0)
    await c.click('#folder button')
    await c.waitForSelector('#toast:has-text("尚未保存")')
    await c.click('#folder button:has-text("保存")')
    await c.waitForSelector('#folder button:has-text("下载")')
  }
  await c.waitForFunction(()=>window.saved)
  if(process.env.QD_OPFS)await c.waitForFunction(async()=>{
    let dir
    try{dir=await navigator.storage.getDirectory()}catch{return window.saved?.valid===true}
    for await(const k of dir.keys())if(k.startsWith('portal-'))return false
    return true
  })
  assert.deepEqual(await c.evaluate(()=>window.saved),{size:f.buffer.length,valid:true})
  console.log('PASS browser RTC download')
  if(process.env.QD_OPFS){
    await a.click('#folder button:has-text("保存")')
    await a.waitForSelector('#toast:has-text("尚未保存")')
    await a.click('#folder button:has-text("保存")')
  }
  await a.waitForFunction(()=>window.saved)
  if(process.env.QD_OPFS)await a.waitForFunction(async()=>{
    let dir
    try{dir=await navigator.storage.getDirectory()}catch{return window.saved?.valid===true}
    for await(const k of dir.keys())if(k.startsWith('portal-'))return false
    return true
  })
  assert.deepEqual(await a.evaluate(()=>window.saved),{size:f.buffer.length,valid:true})
  console.log('PASS browser RTC upload')
  for(const p of [a,c]){
    await p.waitForSelector('#folder [data-source="phone"] small:has-text("已传输")')
    assert.ok(await p.evaluate(()=>window.sentProgress))
    const locks=await p.evaluate(()=>window.locks)
    assert.ok(locks.requests>0)
    assert.equal(locks.max,1)
    assert.equal(locks.held,0)
    assert.equal(await p.locator('#folder [data-source="phone"] progress').count(),0)
  }
  console.log('PASS confirmed sender progress in both directions')
  assert.ok(await a.isHidden('#takePhoto'))
  const camera=c.getByRole('button',{name:'拍照发送'})
  const rect=await camera.boundingBox()
  assert.ok(rect&&rect.width===rect.height&&rect.x+rect.width<=c.viewportSize().width)
  const capture=async()=>{
    const [chooser]=await Promise.all([c.waitForEvent('filechooser'),camera.tap()])
    assert.equal(await chooser.element().getAttribute('capture'),'environment')
    return chooser
  }
  const before=await a.locator('#folder .file').count()
  await (await capture()).setFiles([])
  await (await capture()).setFiles({name:'shot.jpg',mimeType:'image/jpeg',buffer:Buffer.alloc(1024,42)})
  await a.waitForSelector('#folder .file:has-text("shot.jpg")')
  assert.equal(await a.locator('#folder .file').count(),before+1)
  assert.equal(await c.inputValue('#photo'),'')
  console.log('PASS mobile camera, cancellation, automatic sharing')
  await a.evaluate(()=>{
    const data=new DataTransfer()
    data.setData('text/plain','fallback')
    data.items.add(new File(['abc'],'paste.bin'))
    data.items.add(new File(['png'],'paste.png',{type:'image/png'}))
    document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true}))
  })
  for(const name of ['paste.bin','paste.png'])await c.waitForSelector('#folder .file:has-text("'+name+'")')
  assert.equal(await a.locator('.portal-modal').count(),0)
  console.log('PASS paste images and files')
  const sample='你好 🌏\n  <b>Portal</b> & "copy"'
  for (const p of [a,c]) await p.evaluate(value=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      readText:async()=>value,writeText:async text=>{window.copied=text},
    }})
  },sample)
  for(const [sender,receiver] of [[a,c],[c,a]]){
    await sender.evaluate(text=>{
      const data=new DataTransfer()
      data.setData('text/plain',text)
      document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true}))
    },sample)
    assert.equal(await sender.inputValue('.portal-modal textarea'),sample)
    const field=sender.locator('.portal-modal textarea')
    await field.fill('中'.repeat(1366))
    assert.ok(await sender.isDisabled('.portal-modal .primary'))
    await field.fill('')
    await sender.click('.portal-modal button:has-text("粘贴")')
    assert.equal(await field.inputValue(),sample)
    await sender.click('.portal-modal .primary')
    await receiver.click('#folder [data-source="computer"] button:has-text("复制文本")')
    assert.equal(await receiver.inputValue('.portal-modal textarea'),sample)
    await receiver.click('.portal-modal .primary')
    await receiver.waitForFunction(value=>window.copied===value,sample)
    await receiver.click('.portal-modal button:has-text("关闭")')
  }
  await c.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}))
  await c.click('#sendText')
  await c.click('.portal-modal button:has-text("粘贴")')
  await c.waitForSelector('.portal-modal :text("请在输入框中手动粘贴")')
  await c.click('.portal-modal button:has-text("取消")')
  await c.click('#folder [data-source="computer"] button:has-text("复制文本")')
  await c.click('.portal-modal .primary')
  await c.waitForSelector('.portal-modal :text("已选中，请手动复制")')
  assert.ok(await c.locator('.portal-modal textarea').evaluate(el=>
    el.selectionStart===0 && el.selectionEnd===el.value.length))
  await c.click('.portal-modal button:has-text("关闭")')
  console.log('PASS bidirectional plain text, clipboard fallback and byte limit')
  await a.click('header .brand')
  await a.click('#disconnect-cancel')
  assert.ok(await a.isVisible('#ready'))
  await a.click('header .brand')
  await a.click('#disconnect-confirm')
  await a.waitForSelector('#home:visible')
  await c.waitForSelector('#idle:visible')
 }catch(e){
  console.error(e.name, e.stack.split('\n').find(l=>l.includes('browser.cjs')))
  for (const p of [a,c]) console.log(await p.locator('#time,#message,#error,#toast').allTextContents().catch(()=>[]))
  process.exitCode=1
 }finally{await b.close()}
})()
