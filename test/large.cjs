// Two real RTC peers. The receiver has OPFS but cannot share APK files.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const url=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
  const browser=await (process.env.WEBKIT?webkit:chromium).launch({executablePath:process.env.QD_BROWSER})
  try{
    const android=!!process.env.QD_ANDROID
    const harmony=!!process.env.QD_HARMONY
    const a=await browser.newPage(), b=await browser.newPage({locale:'zh-CN',acceptDownloads:true,
      userAgent:android?'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/132.0 Mobile Safari/537.36 Via':process.env.QD_IOS?'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/27 Mobile Safari/604.1':harmony?'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 HuaweiBrowser/18.0 Mobile Safari/537.36':undefined})
    const sharing=!!process.env.QD_SHARE
    const name=android?'报告 2026 (1).zip':sharing?'fixture.mp4':'fixture.apk'
    let size=233413017
    await b.addInitScript(({harmony,sharing})=>{
      window.showSaveFilePicker=harmony?async()=>{throw Error('unexpected picker')}:undefined
      Object.defineProperty(navigator,'canShare',{value:({files})=>sharing?files[0].type==="video/mp4":harmony})
      Object.defineProperty(navigator,'share',{value:async({files:[file]})=>{
        if(!sharing)throw Error('unsupported')
        for(let pos=0;pos<file.size;pos+=1048576){
          const data=new Uint8Array(await file.slice(pos,pos+1048576).arrayBuffer())
          if(!data.every((v,i)=>v===i%251))throw Error('corrupt share')
        }
        window.shared=[file.name,file.size,file.type]
      }})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:v=>window.log=v}})
    },{harmony,sharing})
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
    await b.waitForSelector('#folder button:has-text("保存"), #toast:visible',{timeout:120000})
    if(await b.isVisible('#toast'))throw Error(await b.textContent('#toast'))
    if(sharing){
      await b.click('#folder button')
      await b.waitForFunction(()=>window.shared)
      assert.deepEqual(await b.evaluate(()=>window.shared),[name,size,'video/mp4'])
      console.log('PASS RTC to simulated system share',size)
      return
    }
    const [item]=await Promise.all([b.waitForEvent('download'),b.click('#folder button')])
    assert.equal(item.suggestedFilename(),name)
    if(android){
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
    if(harmony)assert.ok(log.includes('HarmonyOS skip save picker')&&!log.includes('opening save picker'))
    assert.ok(log.includes('rx complete bytes='+size)&&log.includes('save=download')&&!log.includes('fixture'))
    console.log('PASS RTC to download',n)
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
