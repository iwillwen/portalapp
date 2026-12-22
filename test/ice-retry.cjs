// Suppress both directions of the initial ICE exchange, then use real
// candidates on the replacement connection. Pairing must still be approved.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const direct=!!process.env.QD_DIRECT
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try {
    const [host,join]=await Promise.all([browser.newPage({locale:'zh-CN',userAgent:direct?undefined:'Mozilla/5.0 (Linux; Android 14) Chrome/159 Mobile'}),browser.newPage({locale:'zh-CN'})])
    if(direct) {
      const {networkInterfaces}=require('node:os')
      const interfaces=Object.values(networkInterfaces()).flat()
      const ip=interfaces.find(v=>!v.internal&&v.family==='IPv4'&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v.address))
      assert.ok(ip,'requires a private IPv4 interface')
      await host.addInitScript(ip=>window.testAddress=ip,ip.address)
    }
    await host.addInitScript(()=>{
      const query=navigator.permissions.query.bind(navigator.permissions)
      navigator.permissions.query=desc=>desc.name==='local-network'
        ? Promise.resolve({state:'denied'}) : query(desc)
    })
    for(const page of [host,join]){
      page.setDefaultTimeout(30000)
      await page.addInitScript(()=>{
        window.rounds=window.added=0
        const proto=RTCPeerConnection.prototype
        const original=proto.setRemoteDescription
        const add=proto.addIceCandidate
        const local=Object.getOwnPropertyDescriptor(proto,'localDescription').get
        Object.defineProperty(proto,'localDescription',{get(){
          const desc=local.call(this)
          if(!desc||desc.type!=='answer'||window.rounds!==1)return desc
          return {type:'answer',sdp:desc.sdp.replace(/^(a=candidate:\S+ 1 udp \d+ )\S+/gmi,'$1test-peer.local')}
        }})
        proto.setRemoteDescription=function(desc){
          window.rounds++
          if(window.rounds===1)return original.call(this,{...desc,sdp:desc.sdp.replace(/^a=candidate:.*\r\n/gm,'')})
          return original.call(this,desc)
        }
        proto.addIceCandidate=function(c){
          if(window.rounds===1){window.manual=c.candidate;if(!window.testAddress)return Promise.resolve()}
          window.added++
          return add.call(this,c)
        }
      })
    }
    await Promise.all([host.goto(base),join.goto(base)])
    await host.waitForSelector('#code:visible')
    await join.fill('#target',await host.textContent('#code'))
    await join.click('#submit')
    await host.waitForSelector('#icePermission:has-text("禁止本站访问本地网络")')
    if(direct){
      await host.waitForSelector('#peerIP:visible')
      await host.fill('#peerIP','8.8.8.8')
      await host.click('#iceAddress button')
      assert.equal(await host.evaluate(()=>window.manual),undefined)
      await host.fill('#peerIP',await host.evaluate(()=>window.testAddress))
      await host.click('#iceAddress button')
    }else{
      assert.match(await host.textContent('#icePermission'),/附近的设备/)
      await host.waitForSelector('#peerIP:visible')
      await host.fill('#peerIP','240e:1234:abcd::5')
      await host.click('#iceAddress button')
      assert.match(await host.evaluate(()=>window.manual),/ 240e:1234:abcd::5 /)
    }
    await host.waitForSelector('#confirm:visible')
    await join.waitForSelector('#pending:visible')
    for(const page of [host,join]){
      assert.equal(await page.evaluate(()=>window.rounds),direct?1:2)
      if(!direct)assert.ok(await page.evaluate(()=>window.added)>0)
      assert.equal(await page.inputValue('#peerIP'),'')
      assert.ok(await page.isHidden('#icePermission'))
    }
    assert.equal(await host.textContent('.digits'),await join.textContent('.digits'))
    await host.click('#accept')
    await join.waitForSelector('#ready:visible')
    console.log('PASS',engine.name(),direct?'manual direct ICE and approval':'initial ICE stall, private address validation, automatic retry, approval')
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
