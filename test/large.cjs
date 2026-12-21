// Two real RTC peers. The receiver has OPFS but cannot share APK files.
const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const url=process.argv[2]||'http://127.0.0.1:18831/'
;(async()=>{
  const browser=await (process.env.WEBKIT?webkit:chromium).launch({executablePath:process.env.QD_BROWSER})
  try{
    const harmony=!!process.env.QD_HARMONY
    const a=await browser.newPage(), b=await browser.newPage({locale:'zh-CN',acceptDownloads:true,
      userAgent:harmony?'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 HuaweiBrowser/18.0 Mobile Safari/537.36':undefined})
    let size=233413017
    await b.addInitScript(harmony=>{
      window.showSaveFilePicker=harmony?async()=>{throw Error('unexpected picker')}:undefined
      Object.defineProperty(navigator,'canShare',{value:()=>harmony})
      Object.defineProperty(navigator,'share',{value:()=>{throw Error('unsupported')}})
      Object.defineProperty(navigator,'clipboard',{value:{writeText:v=>window.log=v}})
    },harmony)
    await Promise.all([a.goto(url),b.goto(url)])
    await a.waitForSelector('#code:visible')
    await b.fill('#target',await a.textContent('#code'))
    await b.click('#submit')
    await a.click('#accept')
    await b.waitForSelector('#ready:visible')
    const offer=n=>a.evaluate(n=>{
      const block=Uint8Array.from({length:1048576},(_,i)=>i%251)
      const data=new DataTransfer()
      data.items.add(new File([...Array(Math.floor(n/block.length)).fill(block),block.slice(0,n%block.length)],'fixture.apk'))
      document.querySelector('#files').files=data.files
      document.querySelector('#files').dispatchEvent(new Event('change'))
    },n)
    await offer(size)
    if(!await b.evaluate(()=>navigator.storage?.getDirectory?.().then(()=>true,()=>false))){
      await b.click('#folder button')
      await b.waitForSelector('#toast:has-text("32 MiB")')
      await b.click('#copyTransferLog')
      assert.ok((await b.evaluate(()=>window.log)).includes('OPFS open failed'))
      console.log('PASS no OPFS, rejected oversize file before transfer')
      size=4194321
      await offer(size)
      await b.waitForSelector('#folder .file:nth-child(2)')
      await b.waitForSelector('#toast',{state:'hidden'})
    }
    await b.click('#folder button')
    await b.waitForSelector('#folder button:has-text("保存文件"), #toast:visible',{timeout:120000})
    if(await b.isVisible('#toast'))throw Error(await b.textContent('#toast'))
    const [item]=await Promise.all([b.waitForEvent('download'),b.click('#folder button')])
    assert.equal(item.suggestedFilename(),'fixture.apk')
    let n=0
    for await(const chunk of fs.createReadStream(await item.path())){
      for(const v of chunk)if(v!==(n++%1048576)%251)throw Error('corrupt download')
    }
    assert.equal(n,size)
    await b.locator('#hostname').click({clickCount:5})
    const log=await b.evaluate(()=>window.log)
    if(harmony)assert.ok(log.includes('HarmonyOS skip save picker')&&!log.includes('opening save picker'))
    assert.ok(log.includes('rx complete bytes='+size)&&log.includes('save=download')&&!log.includes('fixture'))
    console.log('PASS RTC to download',n)
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
