// Run against a local Pages build. Never use an account or contact a real IdP.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const base=new URL(process.argv[2]||'http://127.0.0.1:8788/')
assert.ok(['127.0.0.1','localhost'].includes(base.hostname))
;(async()=>{
  const b=await chromium.launch({executablePath:process.env.QD_BROWSER})
  try{
    const ctx=await b.newContext({locale:'zh-CN',serviceWorkers:'block',viewport:{width:375,height:800}})
    const p=await ctx.newPage()
    p.setDefaultTimeout(8000)
    let loads=0
    await ctx.route('**/tsconnect.js',r=>{
      loads++
      return r.fulfill({contentType:'text/javascript',body:`
        parent.postMessage({type:'auth',url:'https://login.tailscale.com/test'},location.origin)
        window.approve=()=>{
          parent.postMessage({type:'peers',peers:[{name:'laptop',address:'100.64.2.5'},{name:'ignore',address:'127.0.0.1'}]},location.origin)
          parent.postMessage({type:'running'},location.origin)
        }`})
    })
    await ctx.route('https://login.tailscale.com/**',r=>r.fulfill({contentType:'text/html',body:'Sign in'}))
    await p.goto(base.href)
    await p.waitForSelector('#code:visible')
    assert.equal(loads,0)
    for(const cancel of [true,false]){
      const [tab]=await Promise.all([ctx.waitForEvent('page'),p.getByRole('button',{name:'登录 Tailscale'}).click()])
      await tab.waitForURL('https://login.tailscale.com/test')
      assert.equal(await tab.evaluate(()=>!!opener),false)
      assert.equal(p.url(),base.href)
      if(cancel){
        await tab.close()
        await p.locator('.tailnet button').first().click()
        await p.waitForSelector('iframe[src*="tsconnect"]',{state:'detached'})
        continue
      }
      await p.frame({url:/tsconnect\.html/}).evaluate(()=>window.approve())
      const choice=p.locator('select[aria-label="Tailscale"]')
      await choice.waitFor()
      assert.equal(await choice.locator('option').count(),2)
      await choice.selectOption('100.64.2.5')
      await Promise.all([p.waitForEvent('load'),p.locator('.portal-modal .primary').click()])
      assert.equal(await p.evaluate(()=>localStorage.getItem('portal.tailnet.stun')),'100.64.2.5:3478')
    }
    console.log('PASS lazy login, isolated tab, cancel, simulated peer list and save')
  }finally{await b.close()}
})().catch(e=>{console.error(e.name,e.stack.split('\n').find(l=>l.includes('tailnet-login.cjs')));process.exitCode=1})
