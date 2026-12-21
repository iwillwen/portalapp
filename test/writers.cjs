// Exercise the deployed sink in a disposable browser context. No real sharing.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:8788/'
;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try{
    const page=await browser.newPage()
    await require('./fixture.cjs')(page,base)
    await page.goto(base)
    await page.waitForFunction(()=>typeof openSink==='function')
    const results=await page.evaluate(async()=>{
      const Native=Worker
      const realStorage=navigator.storage
      const root=await realStorage.getDirectory().catch(()=>null)
      const stats=[]
      let file,active=0,writers
      window.showSaveFilePicker=undefined
      Object.defineProperty(navigator,'canShare',{value:()=>true})
      Object.defineProperty(navigator,'share',{value:async data=>{file=data.files[0]}})
      const noDisk={getDirectory:async()=>{throw Error()}}
      const size=33*1024*1024+321
      async function check(mode,length,cancel=false){
        Object.defineProperty(navigator,'userAgent',{configurable:true,value:mode==='disk-ios'?'iPhone Version/27':'Browser'})
        writers=new Set()
        file=null
        Object.defineProperty(navigator,'storage',{configurable:true,value:mode.startsWith('disk')?realStorage:noDisk})
        window.Worker=class extends Native{
          constructor(url,options){
            if(mode==='blocked'||(mode==='disk-fallback'&&options.name==='portal-writer-2'))throw Error()
            super(url,options)
            this.label=options.name
            active++
          }
          postMessage(message,transfer){
            if(message.op==='write')writers.add(this.label)
            super.postMessage(message,transfer)
          }
          terminate(){active--;super.terminate()}
        }
        const sink=await openSink('ranges.bin',length,true)
        const indices=Array.from({length:Math.ceil(length/rangeSize)},(_,i)=>i)
        // Interleave high and low offsets; use non-uniform file contents.
        let step=0
        while(indices.length){
          const writes=[]
          for(let i=0;i<12&&indices.length;i++){
            const index=step++===0?indices.splice(Math.floor(indices.length/2),1)[0]:step%2?indices.shift():indices.pop()
            const pos=index*rangeSize
            const chunk=new Uint8Array(Math.min(rangeSize,length-pos))
            for(let j=0;j<chunk.length;j++)chunk[j]=(pos+j)%251
            writes.push(sink.writeAt(pos,chunk,index))
          }
          await Promise.all(writes)
          if(cancel)break
        }
        if(cancel)await sink.cancel()
        else{
          const output=await sink.close()
          await output.share()
          const bytes=new Uint8Array(await file.arrayBuffer())
          if(bytes.length!==length||!bytes.every((v,i)=>v===i%251))throw Error('wrong bytes')
          await output.remove()
        }
        if(root)for await(const name of root.keys())if(name.startsWith('portal-'))throw Error('leaked file')
        if(active)throw Error('leaked worker')
        stats.push({mode,cancel,writers:writers.size})
      }
      if(root){
        await check('disk',size)
        await check('disk',size,true)
        await check('disk-fallback',size)
        await check('disk-ios',size)
        await check('disk-ios',size,true)
      }
      await check('blobs',4*1024*1024+717)
      await check('blobs',4*1024*1024+717,true)
      await check('blocked',2*1024*1024+1)
      let rejected=false
      try{await openSink('too-large.bin',size,true)}catch{rejected=true}
      if(!rejected)throw Error('missing memory limit')
      return stats
    })
    for(const r of results){
      if(r.mode==='disk-ios')assert.equal(r.writers,1)
      else if(r.mode==='disk'&&engine===webkit)assert.ok([0,3].includes(r.writers))
      else assert.equal(r.writers,['blocked','disk-fallback'].includes(r.mode)?0:3)
    }
    if(engine===chromium)assert.ok(results.some(r=>r.mode==='disk'))
    console.log('PASS',engine.name(),results,'integrity, cancellation, cleanup and memory cap')
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,250));process.exitCode=1})
