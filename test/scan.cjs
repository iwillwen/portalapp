const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2]||'http://127.0.0.1:18381/'
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try{
  const host=await browser.newPage({locale:'zh-CN'})
  const mobile=await browser.newPage({locale:'zh-CN',isMobile:true,hasTouch:true,viewport:{width:390,height:844}})
  for(const p of [host,mobile]){
    p.setDefaultTimeout(14000)
    p.on('pageerror',e=>console.log('error',e.name))
  }
  const hits=[]
  mobile.on('request',r=>{
    if(r.url().includes('guest-wifi')||new URL(r.url()).origin!==new URL(base).origin)hits.push('unexpected')
  })
  await mobile.addInitScript(()=>{
    window.attempts=0
    Object.defineProperty(navigator,'mediaDevices',{value:{async getUserMedia(){
      window.attempts++
      if(!window.fixture)throw new Error()
      const img=new Image()
      img.src=window.fixture
      await img.decode()
      const canvas=document.createElement('canvas')
      canvas.width=1080
      canvas.height=1920
      const ctx=canvas.getContext('2d')
      const stream=canvas.captureStream(10)
      ctx.fillStyle='#eee'
      ctx.fillRect(0,0,1080,1920)
      ctx.translate(540,960)
      ctx.rotate(0.09)
      window.paint=setInterval(()=>ctx.drawImage(img,-160,-160,320,320),60)
      return stream
    }}})
  })
  assert.equal((await mobile.request.get(new URL('guest-wifi',base).href)).status(),404)
  await Promise.all([mobile.goto(base),host.goto(base)])
  await host.waitForSelector('#code:visible')
  await mobile.waitForSelector('#code:visible')
  assert.ok(await host.isVisible('.scan > .lan-note:has-text("同一局域网")'))
  assert.ok(await mobile.isHidden('.scan > .lan-note'))
  const button=await mobile.locator('#scanOpen').boundingBox()
  const note=await mobile.locator('#scanOpen + .lan-note').boundingBox()
  const row=await mobile.locator('.scan-action').boundingBox()
  assert.equal(button.width,row.width)
  assert.ok(note.y>=button.y+button.height && note.y-button.y-button.height<15)
  assert.ok(await host.isHidden('#scanOpen'))
  assert.ok(await mobile.isHidden('.scenes'))
  const qrBounds=await host.locator('#invite').boundingBox()
  for(const i of [1,2,3,0]){
    await host.locator('.steps button').nth(i).click()
    assert.ok(await host.locator('.scenes article').nth(i).isVisible())
    assert.equal(await host.locator('.diagram > g:visible').count(),1)
    assert.deepEqual(await host.locator('#invite').boundingBox(),qrBounds)
  }
  assert.equal(await mobile.evaluate(()=>window.attempts),0)
  await mobile.click('#scanOpen')
  await mobile.waitForSelector('#scanHint:has-text("相机不可用")')
  assert.ok(await mobile.isVisible('#scanner .lan-note'))
  const image=async(p,other=false)=>Buffer.from(await p.evaluate(other=>{
    const c=document.createElement('canvas')
    if(other)PortalQR.draw(c,'https://example.org/')
    return (other?c:document.querySelector('#invite')).toDataURL().split(',')[1]
  },other),'base64')
  const photo=buffer=>mobile.setInputFiles('#photo',{name:'invite.png',mimeType:'image/png',buffer})
  await photo(await image(host,true))
  await mobile.waitForSelector('#scanHint:has-text("本站")')
  await photo(await image(mobile))
  await mobile.waitForSelector('#scanHint:has-text("本机")')
  const qr=await image(host)
  if(engine===chromium){
    await mobile.click('#scanClose')
    // Use a same-origin image so the real canvas decoder sees video frames under CSP.
    const src=new URL('camera-test.png',base).href
    await mobile.route(src,r=>r.fulfill({contentType:'image/png',body:qr}))
    await mobile.evaluate(src=>window.fixture=src,src)
    await mobile.click('#scanOpen')
  }else await photo(qr)
  await host.waitForSelector('#confirm:visible')
  await mobile.waitForSelector('#pending:visible')
  for(const p of [host,mobile])assert.ok(await p.isVisible('main .lan-note:visible'))
  assert.equal(await host.textContent('.digits'),await mobile.textContent('.digits'))
  await host.click('#accept')
  await mobile.waitForSelector('#ready:visible')
  assert.ok(await mobile.isHidden('main > .lan-note'))
  assert.deepEqual(hits,[])
  console.log('PASS',engine.name(),engine===chromium?'camera stream':'album','pair, invalid/self QR, no Wi-Fi service')
 }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.stack.split('\n').find(l=>l.includes('scan.cjs:')));process.exitCode=1})
