// Simulate the dense default-mode desktop invitation at varied distances and focus levels.
const {chromium}=require('playwright')
const qr=require('qrcode')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(process.argv[2] || 'build/web')
const base='https://portalapp.link/'
const invite=(process.env.QD_LEGACY ? 'https://portalapp.pages.dev/' : base)+'s/Studio-Mac#1~192.168.1.139~52342~abcD123456789012~abcdefghijklmnopqrstuvwxyzABCDEF~'+'F07A4BE3'.repeat(8)+'~52123~'+'ad23b09e'.repeat(4)
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.QD_BROWSER})
 try {
 const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block'})
 const image=await qr.toDataURL(invite,{scale:6,color:{dark:'#122332'}})
 await page.route('**/*',r=>{
   const u=new URL(r.request().url())
   if(u.origin!==new URL(base).origin && u.origin!==new URL(invite).origin)return r.abort()
   if(u.pathname.startsWith('/s/'))return r.fulfill({contentType:'text/html',body:'paired'})
   if(u.pathname==='/pair')return r.fulfill({status:204})
   return r.fulfill({path:path.join(root,u.pathname==='/'?'index.html':u.pathname)})
 })
 await page.addInitScript(image=>{
  Object.defineProperty(window,'BarcodeDetector',{value:undefined});Object.defineProperty(navigator,'mediaDevices',{value:{async getUserMedia(){
    const img=new Image();img.src=image;await img.decode()
    const c=document.createElement('canvas');c.width=1080;c.height=1920
    const ctx=c.getContext('2d'),stream=c.captureStream(15)
    const [size,angle,blur]=window.sample
    ctx.translate(560,935);ctx.rotate(angle);ctx.scale(.85,1)
    setInterval(()=>{
      ctx.filter='none';ctx.fillStyle='#999';ctx.fillRect(-2000,-2000,4000,4000)
      ctx.filter='blur('+blur+'px)';ctx.drawImage(img,-size/2,-size/2,size,size)
    },65)
    return stream
  }}})
 },image)
 const times=[],miss=[]
 for(const size of [165,190,220,255,310,560,850]) for(const [angle,blur] of [[.08,0],[.13,1],[-.22,1.5]]){
  await page.goto(base)
  await page.evaluate(v=>window.sample=v,[size,angle,blur])
  await page.waitForSelector('#scanOpen',{timeout:4000})
  const start=Date.now()
  await page.click('#scanOpen')
  try {await page.waitForURL('**/s/Studio-Mac#*',{timeout:1500})}
  catch {miss.push([size,blur]);continue}
  assert.equal(page.url(),invite)
  times.push(Date.now()-start)
 }
 console.log({hits:times.length,miss,medianMs:times.sort((a,b)=>a-b)[Math.floor(times.length/2)]})
 assert.ok(times.length>=20)
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
