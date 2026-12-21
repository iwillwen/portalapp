const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try{
  const host=await browser.newPage({locale:'zh-CN'})
  const join=await browser.newPage({locale:'zh-CN'})
  for(const p of [host,join]) {
    p.setDefaultTimeout(12000)
    p.on('pageerror',e=>console.error(e.name))
  }
  await join.addInitScript(()=>{
    const Native=window.RTCPeerConnection
    window.peers=[]
    window.RTCPeerConnection=class extends Native {
      constructor(...args){super(...args);window.peers.push(this)}
    }
  })
  await Promise.all([host.goto(base),join.goto(base)])
  await host.waitForSelector('#code:visible')
  await join.fill('#target',await host.textContent('#code'))
  await join.click('#submit')
  async function approve(){
    await host.waitForSelector('#confirm:visible')
    await join.waitForSelector('#pending:visible')
    assert.equal(await host.textContent('.digits'),await join.textContent('.digits'))
    await host.click('#accept')
    await join.waitForSelector('#ready:visible')
    assert.equal(await join.locator('#folder .file').count(),0)
  }
  await approve()
  // Consume an answer, then fail ICE before the first pairing state arrives.
  await host.evaluate(()=>{
    const proto=RTCPeerConnection.prototype
    const original=proto.setRemoteDescription
    proto.setRemoteDescription=function(desc){
      if(desc.type!=='answer')return original.call(this,desc)
      proto.setRemoteDescription=original
      window.failedAnswer=true
      Object.defineProperty(this,'connectionState',{value:'failed'})
      this.dispatchEvent(new Event('connectionstatechange'))
      return Promise.resolve()
    }
  })
  await join.click('#end')
  await join.click('#disconnect-confirm')
  await join.waitForSelector('#idle:visible')
  await join.click('#go')
  await host.waitForFunction(()=>window.failedAnswer)
  await host.waitForSelector('#code:visible')
  await join.evaluate(()=>{
    const pc=window.peers.at(-1)
    Object.defineProperty(pc,'connectionState',{value:'failed'})
    pc.dispatchEvent(new Event('connectionstatechange'))
  })
  await join.waitForSelector('#idle:visible')
  await join.click('#go')
  await approve()
  console.log('PASS',engine.name(),'fresh invitation after failed ICE, new approval')
  for(const page of [join,host,null]){
    await host.setInputFiles('#files',{name:'before.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
    await join.waitForSelector('#folder .file')
    if(page){
      await page.click('#end')
      await page.click('#disconnect-confirm')
    }else await join.evaluate(()=>window.peers.forEach(pc=>pc.close()))
    await join.waitForSelector('#idle:visible')
    await join.click('#go')
    await approve()
    console.log('PASS',engine.name(),!page?'lost RTC':page===join?'join ended':'host ended','new approval, empty session')
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
