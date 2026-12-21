const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const url=process.argv[2]||'http://127.0.0.1:8788/'
;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try{
    const [a,b]=await Promise.all([browser.newPage({locale:'zh-CN'}),browser.newPage({locale:'zh-CN'})])
    const errors=[]
    for(const page of [a,b]){
      page.setDefaultTimeout(18000)
      page.on('pageerror',e=>errors.push(e.name||'transport error'))
      await page.addInitScript(sender=>{
        window.pcs=[]
        window.counts={}
        window.writes=[]
        window.workers=[]
        const WorkerClass=window.Worker
        window.Worker=class extends WorkerClass {
          constructor(url,options){super(url,options);workers.push(options?.name)}
        }
        const delayed=[]
        const Native=window.RTCPeerConnection
        window.RTCPeerConnection=class extends Native{
          constructor(...args){super(...args);pcs.push(this)}
        }
        const send=RTCDataChannel.prototype.send
        if(sender)RTCDataChannel.prototype.send=function(data){
          if(typeof data!=='string'){
            counts[this.label]=(counts[this.label]||0)+1
            if(window.hold&&!window.slowLabel)window.slowLabel=this.label
            if(window.hold && this.label===window.slowLabel){
              delayed.push([this,data])
              return
            }
            if(window.hold && Object.values(counts).reduce((a,b)=>a+b,0)-delayed.length>=160){
              window.hold=false
              window.heldCount=delayed.length
              for(const [dc,packet] of delayed.splice(0))send.call(dc,packet)
            }
            // Lose a frame silently, then take down two independent associations.
            if(window.breakLinks && this.label==='portal-lane-2' && !window.lost){
              window.lost=true
              return
            }
            if(window.breakLinks && counts[this.label]===25 && this.label!=='portal-lane-2'){
              const index=this.label==='portal-v1'?0:1
              pcs[index].close()
              return
            }
          }
          return send.call(this,data)
        }
        window.showSaveFilePicker=async()=>({createWritable:async()=>{
          let n=0,valid=true
          const offsets=new Set()
          return {
            async seek(){},
            async write(data){
              let pos=n
              if(data.type==='write'){
                pos=data.position
                if(offsets.has(pos))valid=false
                offsets.add(pos)
                data=data.data
              }
              for(const v of new Uint8Array(data))if(v!==(pos++*17%251))valid=false
              n+=data.byteLength
            },
            async close(){writes.push({n,valid})},async abort(){}
          }
        }})
      },page===a)
      await page.goto(url)
      await page.waitForSelector('#code:visible')
    }
    await b.fill('#target',await a.textContent('#code'))
    await b.click('#submit')
    await a.click('#accept')
    await b.waitForSelector('#ready:visible')
    async function send(name,size,fail=false){
      await a.evaluate(({name,size,fail})=>{
        window.counts={}
        window.breakLinks=fail
        window.hold=name==='slow.bin'
        window.workers=[]
        if(name==='fallback.bin'){
          window.originalWorker=window.Worker
          window.Worker=class{constructor(){throw Error()}}
        }else if(window.originalWorker)window.Worker=window.originalWorker
        const data=new Uint8Array(size)
        for(let i=0;i<size;i++)data[i]=i*17%251
        const t=new DataTransfer()
        t.items.add(new File([data],name))
        const input=document.querySelector('#files')
        input.files=t.files
        input.dispatchEvent(new Event('change'))
      },{name,size,fail})
      const button=b.locator('#folder .file').filter({hasText:name}).locator('button')
      await button.waitFor()
      if(size>1024*1024)await a.waitForFunction(()=>pcs.filter(pc=>pc.connectionState==='connected').length===3)
      const before=await b.evaluate(()=>writes.length)
      const start=Date.now()
      await button.click()
      await b.waitForFunction(i=>writes.length>i,before)
      const elapsed=Date.now()-start
      assert.deepEqual(await b.evaluate(()=>writes.at(-1)),{n:size,valid:true})
      const stats=await a.evaluate(()=>({channels:Object.keys(counts).sort(),pcs:pcs.length,lost:!!window.lost}))
      if(size>1024*1024){
        assert.deepEqual(stats.channels,['portal-lane-1','portal-lane-2','portal-v1'])
        assert.equal(stats.pcs,3)
        assert.equal(stats.lost,fail)
      }else assert.ok(stats.channels.length<=1)
      if(name==='slow.bin'){
        const result=await a.evaluate(()=>({workers:workers.sort(),held:heldCount}))
        assert.deepEqual(result.workers,['portal-reader-0','portal-reader-1','portal-reader-2'])
        assert.ok(result.held>0&&result.held<=32)
        console.log('PASS independent windows, 160 frames while one lane stalled, held',result.held)
      }
      console.log('PASS',engine.name(),name,stats.channels.length,'paths',elapsed,'ms')
    }
    await send('small.bin',48001)
    assert.equal(await a.evaluate(()=>pcs.length),1)
    await send('large.bin',8*1024*1024+13)
    await send('slow.bin',8*1024*1024+17)
    await send('fallback.bin',2*1024*1024+7)
    await send('failover.bin',8*1024*1024+15,true)
    await send('survivor.bin',80293)
    await send('empty.bin',0)
    assert.equal(await a.evaluate(()=>pcs.filter(pc=>pc.connectionState==='connected').length),1)
    await a.click('#end')
    await a.click('#disconnect-confirm')
    await b.waitForSelector('#idle:visible')
    await b.waitForFunction(()=>pcs.every(pc=>pc.connectionState==='closed'))
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.stack.split('\n').find(l=>l.includes('parallel.cjs:')));process.exitCode=1})
