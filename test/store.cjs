const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const fs=require('node:fs')
const base=process.argv[2],first=process.env.FIRST_INVITE,second=process.env.SECOND_INVITE
const local=process.env.QD_TEST_LAN==='1'
const engine=process.env.WEBKIT?webkit:chromium
const size=Number(process.env.QD_RTC_MIB||2)*1024*1024+17
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 const p=await browser.newPage({locale:'zh-CN',viewport:{width:392,height:850},hasTouch:true,acceptDownloads:true,serviceWorkers:"block"})
 if (engine===chromium && base.startsWith('https:')) {
   await p.context().grantPermissions(['local-network-access'],{origin:new URL(base).origin})
 }
 await p.addInitScript(()=>{
   Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.qaLog=value}}})
 })
 p.setDefaultTimeout(17000)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.name))
 p.on('request',r=>{if(new URL(r.url()).pathname.includes('/rtc/'))errors.push('public signal')})
 if(local){
   await p.addInitScript(()=>Object.defineProperty(window,'RTCPeerConnection',{value:undefined}))
   const hosts=new Set([first,second].flatMap(invite=>{
     const url=new URL(invite)
     assert.equal(url.protocol,'http:')
     assert.match(url.hostname,/^\d+\.\d+\.\d+\.\d+$/)
     assert.match(url.hash,/^#lan-[a-f0-9]{64}$/)
     return [url.hostname]
   }))
   await p.context().route('**/*',route=>{
     const url=new URL(route.request().url())
     if(hosts.has(url.hostname)&&url.pathname!=='/pair')return route.continue()
     errors.push('nonlocal request')
     return route.abort()
   })
 }else p.on('request',r=>{if(new URL(r.url()).hostname.endsWith('.local'))errors.push('mDNS')})
 try{
  const wx=await browser.newPage({locale:'zh-CN',userAgent:'MicroMessenger/8'})
  await wx.goto(second)
  assert.equal(await wx.locator('script,button,input').count(),0)
  await wx.close()
  p.on('request',r=>{if(r.isNavigationRequest()&&new URL(r.url()).pathname.includes('/portal/answer/'))errors.push('pairing navigation')})
  await p.goto(second,{waitUntil:'commit'})
  await p.waitForSelector('#pending:visible')
  assert.equal(await p.locator('.digits span').count(),4)
  assert.equal(await p.locator('#folder .file').count(),0)
  await p.waitForSelector('#ready:visible')
  let uploads=0
  p.on('request',r=>{if(r.method()==='POST'&&(!local||r.url().endsWith('/upload')))uploads++})
  await p.waitForFunction(() => document.querySelector('#fileCount').textContent==='4')
  console.log('PASS',engine.name(),'pairing')
  await p.setInputFiles('#files',[{name:'photo.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(2097153,42)},{name:'0.txt',mimeType:'text/plain',buffer:Buffer.alloc(0)}])
  await p.waitForFunction(()=>document.querySelector('#fileCount').textContent==='6')
  if (process.env.QD_PREVIEW) await p.screenshot({path:'dist/界面预览/共享文件夹.png',fullPage:true})
  assert.equal(uploads,local?2:0)
  console.log('PASS uploads',local?'HTTP':'RTC')
  p.on('request',r=>{if(r.isNavigationRequest()&&new URL(r.url()).pathname.startsWith('/f/')&&r.frame()===p.mainFrame())errors.push('download navigated main frame')})
  const download=async name=>{
    const button=name==='zip'?p.locator('#zip'):p.locator('.file').filter({hasText:name}).first().locator('button')
    const original=p.url()
    const started=p.waitForEvent('download',{timeout:16000})
    await button.click()
    {
      const file=await started
      assert.ok(file.url().startsWith('http://'))
      assert.equal(file.suggestedFilename(),name==='zip'?'Portal.zip':name)
      const path=await file.path()
      if(name==='zip')execFileSync('unzip',['-tq',path])
      if(name==='large.bin'){
        assert.equal(fs.statSync(path).size,size)
        for await(const buf of fs.createReadStream(path))assert.ok(buf.every(v=>v===0))
      }
      if(name==='报告.txt')assert.equal(fs.readFileSync(path,'utf8'),'hello world')
      if(name==='empty.txt')assert.equal(fs.statSync(path).size,0)
    }
    assert.equal(p.url(),original)
    assert.ok(p.context().pages().every(tab=>tab===p||!tab.url()||tab.url()==='about:blank'))
    assert.equal(await p.locator('#linkHelp,#direct,#copyDirect').count(),0)
    console.log('PASS HTTP',name)
  }
  await download('报告.txt')
  await download('报告.txt') // Retry from the same file row.
  await download('empty.txt')
  await download('large.bin')
  await download('zip')
  await p.evaluate(()=>{window.open=()=>{throw Error('unexpected popup')}})
  const [fallback]=await Promise.all([p.waitForEvent('download'),p.locator('.file').filter({hasText:'报告.txt'}).first().locator('button').click()])
  assert.equal(fs.readFileSync(await fallback.path(),'utf8'),'hello world')
  assert.ok(p.context().pages().every(tab=>tab===p||!tab.url()||tab.url()==='about:blank'))
  assert.deepEqual(errors,[])
  console.log('PASS download without window.open')
  for(let i=0;i<5;i++) await p.tap('#hostname')
  await p.waitForFunction(()=>!!window.qaLog)
  assert.ok(await p.evaluate(local=>[...(local?['LAN HTTP']:['LAN answer','channel open']),'pairing pending','pairing ready','native download requested','HTTP download started'].every(s=>qaLog.includes(s)),local))
  assert.ok(await p.evaluate(()=>!qaLog.match(/报告|large\.bin|photo\.bin|http:\/\/|[a-f0-9]{32}|(?:\d+\.){3}\d+|a=candidate|a=fingerprint/)))
  console.log('PASS live connection diagnostics and redaction')
  if(local){
    let drops=4
    const pattern='**/portal/state'
    await p.route(pattern,route=>drops-->0?route.abort():route.continue())
    await p.waitForSelector('#idle:visible')
    await p.unroute(pattern)
    await p.click('#go')
    await p.waitForSelector('#ready:visible')
    await p.waitForFunction(()=>document.querySelector('#fileCount').textContent==='6')
    console.log('PASS dropped polls, session and files preserved')
  }
  const expired=fallback.url()
  await p.click('#end')
  await p.click('#disconnect-confirm')
  await p.waitForSelector('#idle:visible')
  // Check the revoked URL outside browser mixed-content policy.
  const ended=await fetch(expired,{method:'HEAD',redirect:'manual'}).catch(()=>null)
  assert.ok(!ended || !ended.ok)
  {
    const origin=new URL(second).origin
    const retry=await p.locator('#go').isVisible()
    assert.ok(retry)
    await p.click('#go')
    await p.waitForSelector('#pending:visible')
    await p.waitForSelector('#ready:visible')
    assert.equal(await p.locator('#folder .file').count(),0)
    assert.equal(new URL(p.url()).origin,origin)
    // Desktop ends this session immediately after approval.
    await p.waitForSelector('#idle:visible')
    await p.click('#go')
    await p.waitForSelector('#pending:visible')
    await p.waitForSelector('#ready:visible')
    assert.equal(await p.locator('#folder .file').count(),0)
    await p.click('#end')
    await p.click('#disconnect-confirm')
    await p.waitForSelector('#idle:visible')
    console.log('PASS re-pair without rescan, empty new session')
  }
  await p.goto(first)
  await p.waitForSelector('#pending:visible')
  await p.waitForSelector('#idle:visible')
  assert.deepEqual(errors,[])
  console.log('PASS rejection, cleanup',local?'and LAN only':'and no mDNS')
 }catch(e){
   console.error('UI:',await p.locator('#title,#message').allTextContents().catch(()=>[]),errors,e.name,e.stack?.split('\n').find(l=>l.includes('store.cjs:')))
   process.exitCode=1
 }finally{await browser.close()}
})()
