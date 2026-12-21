const {chromium,webkit}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const engine=process.env.WEBKIT?webkit:chromium
 const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
 try {
  const ctx=await browser.newContext()
  const url='http://127.0.0.1:8788/'
  await require('./fixture.cjs')(ctx,url)
  const page=await ctx.newPage()
  await page.addInitScript(()=>{
    window.showSaveFilePicker=undefined
    const stream=window.FileSystemWritableFileStream?.prototype
    if(stream){
      const write=stream.write
      stream.write=function(chunk){
        return write.call(this,ArrayBuffer.isView(chunk)?chunk.buffer:chunk)
      }
    }
  })
  await page.goto(url)
  await page.waitForFunction(()=>typeof openSink==='function',null,{timeout:8000})
  for (const ios of [false,true]) for (const size of [258492,422121]) {
  const result=await page.evaluate(async ({ios,size})=>{
    if(ios && !navigator.userAgent.includes("iPhone")){
      Object.defineProperty(navigator,'userAgent',{value:'iPhone Version/27'})
      Object.defineProperty(navigator.storage,'getDirectory',{value:()=>{window.usedStorage=true;throw Error()}})
    }
    const sink=await openSink('sample.bin',size)
    try{
      for(let pos=0;pos<size;pos+=16376){
        const frame=new Uint8Array(8+Math.min(16376,size-pos))
        frame.fill(255,0,8)
        for(let i=8;i<frame.length;i++)frame[i]=(pos+i-8)%251
        await sink.write(frame.subarray(8))
      }
      const saved=await sink.close()
      const data=new Uint8Array(await saved.file.arrayBuffer())
      await saved.remove()
      return [data.length,data.every((v,i)=>v===i%251),!!window.usedStorage]
    }finally{await sink.cancel()}
  },{ios,size})
  assert.deepEqual(result,[size,true,false])
  }
  console.log(engine.name(),'PASS offset payload, size and all bytes')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
