const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const engine=process.env.WEBKIT?webkit:chromium
const url=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try {
  const a=await browser.newPage(),b=await browser.newPage({locale:'zh-CN',userAgent:'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Version/27 Mobile Safari/604.1'})
  await b.addInitScript(()=>{
    window.showSaveFilePicker=undefined
    window.exports=[]
    Object.defineProperty(navigator,'canShare',{value:()=>true})
    Object.defineProperty(navigator,'share',{value:async({files:[f]})=>{
      if(!window.cancelled){window.cancelled=true;throw new DOMException('cancel','AbortError')}
      const bytes=new Uint8Array(await f.arrayBuffer())
      window.exports.push([f.name,bytes.length,bytes.every(v=>v===Number(f.name[0]))])
    }})
  })
  await Promise.all([a.goto(url),b.goto(url)])
  await a.waitForSelector('#code:visible')
  await b.fill('#target',await a.textContent('#code'))
  await b.click('#submit')
  await a.click('#accept')
  await b.waitForSelector('#ready:visible')
  const sizes=[4194321,258492,422121]
  await a.setInputFiles('#files',sizes.map((n,i)=>({name:(i+1)+'.bin',mimeType:'application/octet-stream',buffer:Buffer.alloc(n,i+1)})))
  await b.waitForSelector('#folder button[data-file]:visible')
  await b.waitForFunction(()=>document.querySelectorAll('#folder button[data-file]').length===3)
  const labels=await b.evaluate(()=>{
    const click=n=>[...document.querySelectorAll('#folder .file')].find(f=>f.textContent.includes(n+'.bin')).querySelector('button').click()
    click(1);click(2);click(3);click(3);click(3)
    return [...document.querySelectorAll('#folder button')].map(el=>el.textContent)
  })
  assert.equal(labels.filter(x=>x==='取消排队').length,2)
  await b.waitForFunction(()=>[...document.querySelectorAll('#folder button')].filter(el=>el.textContent==='保存').length===3)
  for(const n of [3,2,1,3])await b.locator('#folder .file').filter({hasText:n+'.bin'}).locator('button').click()
  await b.waitForFunction(()=>window.exports.length===3)
  assert.deepEqual(await b.evaluate(()=>window.exports),[2,1,3].map(n=>[n+'.bin',sizes[n-1],true]))
  console.log('PASS',engine.name(),'queue, dequeue, 3 pending files, cancel and retry share, bytes')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
