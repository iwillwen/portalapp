const {chromium,webkit}=require('playwright')
const engine=process.env.WEBKIT?webkit:chromium
const base=process.argv[2] || 'http://127.0.0.1:18831/'
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try{
  const a=await browser.newPage({locale:'zh-CN'}), b=await browser.newPage({locale:'zh-CN'})
  b.setDefaultTimeout(9000)
  await a.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async url=>window.url=url}}))
  await a.goto(base)
  await a.click('#copyInvite')
  const url=await a.evaluate(()=>window.url)
  await b.route('**/join-*.js',r=>r.abort(),{times:1})
  await b.goto(url)
  await b.getByRole('button',{name:'重新连接'}).click()
  await b.waitForSelector('#pending:visible')
  console.log('PASS',engine.name(),'retry after failed join import')
 }finally{await browser.close()}
})().catch(e=>{console.error(e.name,e.stack?.split('\n').find(l=>l.includes('retry-load.cjs:')));process.exitCode=1})
