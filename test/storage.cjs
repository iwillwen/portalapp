// Disposable Chromium origin with real OPFS and Web Locks. No user files.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const url=process.argv[2]||'http://127.0.0.1:8788/'
;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.QD_BROWSER})
  try{
    const ctx=await browser.newContext({locale:'zh-CN'})
    await require('./fixture.cjs')(ctx,url)
    await ctx.addInitScript(()=>{
      window.showSaveFilePicker=undefined
      Object.defineProperty(navigator,'canShare',{value:()=>true})
      Object.defineProperty(navigator,'share',{value:async({files})=>{
        window.shared=await files[0].text()
      }})
    })
    const open=async()=>{
      const p=await ctx.newPage()
      await p.goto(url)
      await p.waitForFunction(()=>typeof openSink==='function')
      await p.evaluate(()=>cleanupReady)
      return p
    }
    const dirs=p=>p.evaluate(async()=>{
      const root=await navigator.storage.getDirectory()
      const result=[]
      for await(const name of root.keys())result.push(name)
      return result.sort()
    })
    const a=await open()
    await a.evaluate(async()=>{
      const root=await navigator.storage.getDirectory()
      await root.getDirectoryHandle('unrelated',{create:true})
      await root.getDirectoryHandle('portal-'+crypto.randomUUID(),{create:true})
      window.pendingSink=await openSink('data.bin',3)
      const ready=await openSink('waiting.txt',3)
      await ready.write(new TextEncoder().encode('abc'))
      window.waiting=await ready.close()
    })
    const locked=await dirs(a)
    assert.equal(locked.filter(n=>n.startsWith('portal-rx-')).length,2)
    const b=await open()
    assert.deepEqual(await dirs(b),locked)
    await a.evaluate(async()=>{
      await waiting.share()
      await waiting.remove()
      await pendingSink.cancel()
    })
    assert.equal(await a.evaluate(()=>window.shared),'abc')
    const untouched=locked.filter(n=>!n.startsWith('portal-rx-'))
    assert.deepEqual(await dirs(b),untouched)
    // Bypass the normal session cleanup to model an interrupted tab.
    await a.evaluate(async()=>{
      const lost=await openSink('orphan.bin',1)
      await lost.write(new Uint8Array([42]))
      window.unsaved=await lost.close()
    })
    await a.close()
    assert.equal((await dirs(b)).length,untouched.length+1)
    const c=await open()
    assert.deepEqual(await dirs(c),untouched)
    console.log('PASS active transfer, pending share, orphan recovery and unrelated files')
    const quota=await c.evaluate(async()=>{
      const storage=navigator.storage
      storage.estimate=async()=>({quota:1024,usage:1000})
      const messages=[]
      channel={readyState:'open',ranges:true,send:text=>messages.push(JSON.parse(text).op)}
      await webDownload({id:'1',source:'computer',name:'quota.bin',size:25})
      channel=undefined
      const warning=document.querySelector('#toast').textContent
      storage.estimate=async()=>{throw Error()}
      const sink=await openSink('unknown.bin',25)
      await sink.cancel()
      return {warning,messages}
    })
    assert.match(quota.warning,/临时空间不足/)
    assert.deepEqual(quota.messages,[])
    assert.deepEqual(await dirs(c),untouched)
    console.log('PASS insufficient quota before download, unavailable estimate allows streaming')
    const cap=await c.evaluate(()=>{
      let cancelled=false
      const job=downloadJob={web:true,token:1,size:rangeSize*100,ranges:new Map(),written:new Uint8Array(13),cancel(){cancelled=true}}
      for(let i=0;i<=maxBufferedRanges;i++){
        const data=new ArrayBuffer(payloadSize+8)
        const view=new DataView(data)
        view.setUint32(0,1)
        view.setUint32(4,i*framesPerRange)
        rangeReceive(job,data,null)
      }
      return {cancelled,peak:job.ranges.size*rangeSize,normal:canBufferRanges(10*1024**3),huge:canBufferRanges(2*1024**4)}
    })
    assert.ok(cap.cancelled&&cap.peak<=2*1024**2&&cap.normal&&!cap.huge)
    console.log('PASS bounded receive window and bitmap')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,260));process.exitCode=1})
