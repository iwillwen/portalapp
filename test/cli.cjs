const {chromium,webkit}=require('playwright')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const {spawn,spawnSync}=require('node:child_process')
const {once}=require('node:events')
const readline=require('node:readline')
const bin=process.env.PORTAL_BIN||'target/release/portal-cli'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'portal-test-'))
const file=path.join(dir,'报告.txt')
const engine=process.env.WEBKIT?webkit:chromium
fs.writeFileSync(file,'hello portal')
const env={...process.env,PORTAL_HOSTNAME:'Portal-Agent'}
async function run(){
 const b=await engine.launch({executablePath:process.env.QD_BROWSER})
 try{
  for(const bg of [false,true]){
   const svg=path.join(dir,'code-'+bg+'.svg')
   const proc=spawn(bin,['send','--json','--qr','--svg',svg,...(bg?['--background','--auto-approve']:[]),file],{env})
   const exit=once(proc,'exit')
   let qr=''
   proc.stderr.on('data',chunk=>qr+=chunk)
   const stream=readline.createInterface({input:proc.stdout})[Symbol.asyncIterator]()
   const first=await stream.next()
   assert.ok(!first.done)
   const info=JSON.parse(first.value)
   assert.ok(info.url.includes('/s/Portal-Agent#1~')&&fs.readFileSync(svg,'utf8').includes('<svg'))
   if(bg)assert.equal((await exit)[0],0)
   assert.ok(qr.includes('█'))
   const page=await b.newPage({locale:'zh-CN',viewport:{width:390,height:844},acceptDownloads:true})
   page.setDefaultTimeout(17000)
   if(engine===chromium)await page.context().grantPermissions(['local-network-access'],{origin:new URL(info.url).origin})
   try{
    await page.goto(info.url,{waitUntil:'commit'})
    if(!bg){
     await page.waitForSelector('#pending:visible')
     proc.stdin.write((await page.textContent('.digits'))+'\n')
    }
    await page.waitForSelector('#ready:visible')
    assert.ok(await page.isHidden('#send'))
    await page.waitForSelector('#folder button')
    await page.setInputFiles('#files',{name:'reject.txt',mimeType:'text/plain',buffer:Buffer.from('x')})
    await page.waitForSelector('#toast:has-text("仅支持下载")')
    const download=engine===webkit?page.waitForEvent('download'):page.waitForEvent('popup').then(tab=>tab.waitForEvent('download'))
    const [d]=await Promise.all([download,page.click('#folder button')])
    assert.ok(d.url().startsWith('http://'))
    assert.equal(d.suggestedFilename(),'报告.txt')
    assert.equal(fs.readFileSync(await d.path(),'utf8'),'hello portal')
    await page.waitForSelector('#folder small:has-text("已传输")')
    if(!bg){
      const events=[]
      for await(const line of stream)events.push(JSON.parse(line).event)
      assert.deepEqual(events,['pending','ready','served','ended'])
      assert.equal((await exit)[0],0)
    }
    console.log('PASS',engine.name(),bg?'background':'manual','QR, receive-only, HTTP download')
   }finally{
    await page.close()
    if(proc.exitCode===null)proc.kill()
   }
  }
  const expired=spawnSync(bin,['send','--timeout','1',file],{env,timeout:15000})
  assert.equal(expired.status,1)
  assert.ok(expired.stderr.toString().includes('过期'))
  assert.equal(spawnSync(bin,['send','--background',file],{env}).status,1)
  assert.equal(spawnSync(bin,['send','--svg',file,file],{env}).status,1)
  assert.equal(fs.readFileSync(file,'utf8'),'hello portal')
  console.log('PASS expiry, explicit approval, no overwrite')
 }finally{await b.close();fs.rmSync(dir,{recursive:true,force:true})}
}
run().catch(e=>{console.error(e.name,e.stack?.split('\n').find(l=>l.includes('cli.cjs:')));process.exit(1)})
