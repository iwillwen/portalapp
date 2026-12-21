// Two real RTC peers. The receiver has OPFS but cannot share APK files.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const url=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
  const browser=await (process.env.WEBKIT?webkit:chromium).launch({executablePath:process.env.QD_BROWSER})
  try{
    const chrome=!!process.env.QD_ANDROID_CHROME
    const android=!chrome&&!!process.env.QD_ANDROID
    const fallback=!!process.env.QD_NO_SW
    const harmony=!!process.env.QD_HARMONY
    const xlook=process.env.QD_HARMONY==='xlook'
    const harmonyUA={
      generic:'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 Chrome/132.0 Mobile Safari/537.36',
      ark:'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/132.0 ArkWeb/4.1 Mobile Safari/537.36',
      xlook:'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 XLook/3.0 Mobile Safari/537.36',
    }[process.env.QD_HARMONY]
    const a=await browser.newPage(), b=await browser.newPage({locale:'zh-CN',acceptDownloads:true,serviceWorkers:fallback?'block':'allow',
      userAgent:harmonyUA || (chrome?'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/159.0 Mobile Safari/537.36':android&&!fallback?'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/148.0 Mobile Safari/537.36':android?'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/132.0 Mobile Safari/537.36 Via':process.env.QD_IOS?'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/27 Mobile Safari/604.1':harmony?'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 HuaweiBrowser/18.0 Mobile Safari/537.36':undefined)})
    const sharing=!!process.env.QD_SHARE
    const name=chrome?'Portal-Intro-EN-v5.mp4':android||harmony?'报告 2026 (1).zip':sharing?'fixture.mp4':'fixture.apk'
    let size=chrome?6537765:233413017
    await b.addInitScript(({harmony,sharing,android})=>{
      window.showSaveFilePicker=harmony||android?async()=>{throw Error('unexpected picker')}:undefined
      Object.defineProperty(navigator,'canShare',{value:android?undefined:({files})=>sharing?files[0].type==="video/mp4":harmony})
      Object.defineProperty(navigator,'share',{value:android?undefined:async({files:[file]})=>{
        if(!sharing)throw Error('unsupported')
        for(let pos=0;pos<file.size;pos+=1048576){
          const data=new Uint8Array(await file.slice(pos,pos+1048576).arrayBuffer())
          if(!data.every((v,i)=>v===i%251))throw Error('corrupt share')
        }
        window.shared=[file.name,file.size,file.type]
      }})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:v=>window.log=v}})
    },{harmony,sharing,android})
    if(process.env.QD_FOLDER)await b.addInitScript(name=>{
      let cancel=true
      window.showDirectoryPicker=async({mode})=>{
        if(mode!=='readwrite')throw Error()
        if(cancel){cancel=false;throw new DOMException('cancel','AbortError')}
        const root=await navigator.storage.getDirectory()
        const dir=window.testFolder=await root.getDirectoryHandle('test-output',{create:true})
        const existing=await dir.getFileHandle(name,{create:true})
        const writer=await existing.createWritable()
        await writer.write('original')
        await writer.close()
        return dir
      }
    },name)
    if(chrome)await b.addInitScript(()=>{
      window.showSaveFilePicker=async({suggestedName})=>{
        const root=await navigator.storage.getDirectory()
        window.picked=await root.getFileHandle(suggestedName,{create:true})
        return window.picked
      }
    })
    await Promise.all([a.goto(url),b.goto(url)])
    await a.waitForSelector('#code:visible')
    await b.fill('#target',await a.textContent('#code'))
    await b.click('#submit')
    await a.click('#accept')
    await b.waitForSelector('#ready:visible')
    const offer=n=>a.evaluate(({n,name})=>{
      const block=Uint8Array.from({length:1048576},(_,i)=>i%251)
      const data=new DataTransfer()
      data.items.add(new File([...Array(Math.floor(n/block.length)).fill(block),block.slice(0,n%block.length)],name))
      document.querySelector('#files').files=data.files
      document.querySelector('#files').dispatchEvent(new Event('change'))
    },{n,name})
    await offer(size)
    if(!await b.evaluate(()=>navigator.storage?.getDirectory?.().then(()=>true,()=>false))){
      await b.click('#folder button')
      await b.waitForSelector('#toast:has-text("32 MiB")')
      await b.click('#copyTransferLog')
      assert.ok((await b.evaluate(()=>window.log)).includes('OPFS open failed'))
      console.log('PASS no OPFS, rejected oversize file before transfer')
      size=4194321
      await offer(size)
      await b.waitForSelector('#folder .file:nth-child(2)')
      await b.waitForSelector('#toast',{state:'hidden'})
    }
    await b.click('#folder button')
    if(chrome){
      await b.waitForFunction(()=>!!window.picked)
      for(let i=0;i<100 && await b.evaluate(async()=>(await window.picked.getFile()).size)!==size;i++)await new Promise(r=>setTimeout(r,100))
      assert.equal(await b.evaluate(async()=>(await window.picked.getFile()).size),size)
      assert.equal(await b.evaluate(()=>window.picked.name),name)
      await b.locator('#hostname').click({clickCount:5})
      const pickerLog=await b.evaluate(()=>window.log)
      assert.ok(pickerLog.includes('picker name=match')&&!pickerLog.includes(name))
      console.log('PASS Android Chrome picker',size)
      return
    }
    await b.waitForSelector('#folder button:has-text("保存"), #toast:visible',{timeout:120000})
    if(await b.isVisible('#toast'))throw Error(await b.textContent('#toast'))
    if(sharing){
      await b.click('#folder button')
      await b.waitForFunction(()=>window.shared)
      assert.deepEqual(await b.evaluate(()=>window.shared),[name,size,'video/mp4'])
      console.log('PASS RTC to simulated system share',size)
      return
    }
    if(process.env.QD_FOLDER){
      await b.click('[data-folder]')
      await b.click('[data-folder]')
      await b.waitForSelector('#toast:has-text("文件已保存")')
      assert.ok(await b.evaluate(async({name,size})=>{
        const read=async n=>(await window.testFolder.getFileHandle(n)).getFile()
        if(await (await read(name)).text()!=='original')return false
        const copy=await read('报告 2026 (1) (1).zip')
        if(copy.size!==size)return false
        for(let pos=0;pos<size;pos+=1048576){
          const data=new Uint8Array(await copy.slice(pos,pos+1048576).arrayBuffer())
          if(!data.every((v,i)=>v===i%251))return false
        }
        return true
      },{name,size}))
      console.log('PASS folder cancellation, duplicate name and bytes',size)
      return
    }
    if(xlook && fallback){
      await b.click('#folder button')
      await b.waitForSelector('#toast:has-text("华为浏览器")')
      assert.equal(await b.locator('#folder button[data-file]').innerText(),'保存')
      assert.equal(await b.locator('a[href^="blob:"]').count(),0)
      await b.locator('#hostname').click({clickCount:5})
      assert.ok((await b.evaluate(()=>window.log)).includes('attachment sw=uncontrolled'))
      console.log('PASS XLook retains file without worker')
      return
    }
    const [item]=await Promise.all([b.waitForEvent('download'),b.click('#folder button')])
    assert.equal(item.suggestedFilename(),name)
    if(android && !fallback){
      assert.ok(item.url().includes('/_download/'))
      assert.ok(!item.url().includes('2026'))
      assert.equal(await b.evaluate(async url=>(await fetch(url)).status,item.url()),404)
      const [retry]=await Promise.all([b.waitForEvent('download'),b.click('#folder button:has-text("备用保存")')])
      assert.equal(retry.suggestedFilename(),name)
      assert.ok(retry.url().startsWith('blob:'))
    }
    if(xlook){
      assert.ok(item.url().includes('/_download/'))
      assert.equal(await b.locator('a[href^="blob:"]').count(),0)
      assert.equal(await b.locator('#folder button[data-file]').innerText(),'保存')
    }else if(android||harmony){
      const metadata=await b.evaluate(async()=>{
        const a=document.querySelector('a[download][href^="blob:"]')
        // WebView download handlers may reopen the object URL from the page.
        const response=await fetch(a.href,{headers:{Range:'bytes=0-15'}})
        const type=response.headers.get('content-type')
        const bytes=await response.arrayBuffer()
        return [a.download,a.textContent,type,bytes.byteLength]
      })
      assert.deepEqual(metadata,[name,name,'application/zip',16])
    }
    let n=0
    for await(const chunk of fs.createReadStream(await item.path())){
      for(const v of chunk)if(v!==(n++%1048576)%251)throw Error('corrupt download')
    }
    assert.equal(n,size)
    await b.locator('#hostname').click({clickCount:5})
    const log=await b.evaluate(()=>window.log)
    assert.ok(log.includes('save-env ua=')&&log.includes('save-api anchor=true')&&log.includes('save-policy picker=false'))
    assert.ok(log.includes('snapshot nameMatch=true')&&log.includes('save tap active='))
    assert.ok(!log.includes(name)&&!log.includes(item.url())&&!log.includes('Mozilla/5.0'))
    if(process.env.QD_HARMONY==='generic')assert.ok(log.includes('harmony=true xlook=false')&&!log.includes('XLook'))
    if(xlook||android&&!fallback)assert.ok(log.includes('attachment registered')&&log.includes('attachment response started'))
    if(!xlook)assert.ok(log.includes('anchor blob nameMatch=true click=dispatched'))
    if(android)assert.ok(log.includes('Android skip save picker')&&!log.includes('opening save picker')&&log.includes('rx name=present'))
    if(xlook)assert.ok(log.includes('XLook attachment requested')&&!log.includes('opening save picker'))
    else if(harmony)assert.ok(item.url().startsWith('blob:')&&log.includes('HarmonyOS anchor download requested')&&log.includes('HarmonyOS skip save picker')&&!log.includes('opening save picker'))
    assert.ok(log.includes('rx complete bytes='+size)&&log.includes('save=download')&&!log.includes('fixture'))
    console.log('PASS RTC to download',n)
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
