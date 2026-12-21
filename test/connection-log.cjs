// Simulate failures without using an actual guest credential or OS clipboard.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const base=new URL(process.argv[2]||'http://127.0.0.1:38417/')
const engine=process.env.WEBKIT?webkit:chromium
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try {
  const page=await browser.newPage({locale:'zh-CN',hasTouch:true,isMobile:true,viewport:{width:375,height:812}})
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.name))
  await page.addInitScript(()=>{
    window.copies=[]
    const network=Object.assign(new EventTarget(),{type:'cellular'})
    Object.defineProperty(navigator,'connection',{value:network})
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copies.push(value)}})
  })
  page.on('request',r=>{if(r.url().includes('guest-wifi'))errors.push('obsolete request')})
  await page.goto(new URL('s/LogQA?lan=FixtureURL',base).href)
  await page.waitForSelector('#message:has-text("请扫描对方")')
  const tap=async n=>{for(let i=0;i<n;i++) await page.tap('#hostname')}
  await tap(4)
  assert.equal(await page.evaluate(()=>copies.length),0)
  await tap(1)
  await page.waitForFunction(()=>copies.length===1)
  await page.evaluate(()=>{navigator.connection.type='wifi'; navigator.connection.dispatchEvent(new Event('change'))})
  await page.waitForSelector('#message:has-text("请扫描对方")')
  await tap(5)
  await page.waitForFunction(()=>copies.length===2)
  assert.ok(await page.evaluate(()=>['cellular','wifi','invalid invitation','LogQA'].every(v=>copies[1].includes(v))))
  assert.ok(await page.evaluate(()=>!copies.join('').match(/Fixture|192\.168|http:|https:|[a-f0-9]{32}/)))
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied')}})
  await tap(5)
  await page.waitForSelector('#logText:visible')
  assert.ok(await page.evaluate(()=>document.querySelector('#logText').value.includes('invalid invitation')))
  await page.click('#closeLog')
  assert.ok(!await page.isVisible('#logText'))
  assert.ok(await page.isEnabled('#go'))
  assert.deepEqual(errors,[])
  console.log('PASS',engine.name(),'5 taps, network change + invalid invitation, redaction and manual copy')
 }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.stack?.split('\n').find(s=>s.includes('connection-log.cjs:')));process.exitCode=1})
