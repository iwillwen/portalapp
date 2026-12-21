// Local receiver-only benchmark. No real network, file picker or user storage.
const {chromium,webkit}=require('playwright')
const engine=process.env.WEBKIT?webkit:chromium
function workerMain(){
  let access,parts=[]
  self.onmessage=async({data})=>{
    try{
      if(data.file)access=await data.file.createSyncAccessHandle({mode:'readwrite-unsafe'})
      else if(data.close){access.flush();access.close()}
      else if(data.part)parts.push(data.part)
      else if(data.merge){postMessage(new Blob(parts));parts=[];return}
      else if(access.write(data.buf,{at:data.pos})!==data.buf.byteLength)throw Error('short write')
      postMessage(null)
    }catch(e){postMessage({error:e.name})}
  }
}

async function benchmark(){
  const root=await navigator.storage.getDirectory().catch(()=>null)
  const width=131008,blocks=256
  const rpc=(w,data,transfer=[])=>new Promise((resolve,reject)=>{
    w.onmessage=e=>e.data?.error?reject(Error(e.data.error)):resolve(e.data)
    w.onerror=()=>reject(Error('worker'))
    w.postMessage(data,transfer)
  })
  const results={}
  for(const mode of root?['stream','sync1','sync3','blobs']:['blobs']){
    const name=crypto.randomUUID()
    const file=root&&await root.getFileHandle(name,{create:true})
    const sync=mode.startsWith('sync')
    const n=mode==='sync1'?1:3
    const workers=mode==='stream'?[]:Array.from({length:n},()=>new Worker('/w.js'))
    const times=[]
    try{
      for(let round=0;round<4;round++){
        const chunks=Array.from({length:blocks},(_,i)=>new Uint8Array(width).fill(i))
        const start=performance.now()
        const writer=file&&!sync?await file.createWritable():null
        let built
        if(mode==='blobs'){
          const blobs=await Promise.all(workers.map(async(w,i)=>{
            // Each worker owns a contiguous interval, independent of network arrival order.
            for(const part of chunks.slice(Math.floor(i*blocks/n),Math.floor((i+1)*blocks/n))){
              await rpc(w,{part},[part.buffer])
            }
            return rpc(w,{merge:true})
          }))
          built=new Blob(blobs)
          if(writer)await writer.write(built)
        }else{
          if(sync)await Promise.all(workers.map(w=>rpc(w,{file})))
          let next=0
          await Promise.all(Array.from({length:n},async(_,index)=>{
            while(next<blocks){
              const i=next++,pos=i*width,buf=chunks[i]
              if(sync)await rpc(workers[index],{buf,pos},[buf.buffer])
              else await writer.write({type:'write',position:pos,data:buf})
            }
          }))
        }
        if(writer)await writer.close()
        if(sync)await Promise.all(workers.map(w=>rpc(w,{close:true})))
        if(round)times.push(Math.round(performance.now()-start))
        const bytes=new Uint8Array(await (file?await file.getFile():built).arrayBuffer())
        if(bytes.length!==blocks*width||!bytes.every((v,i)=>v===Math.floor(i/width)))throw Error('bad data')
      }
      results[mode]=times
    }catch(e){
      if(!sync||!['NoModificationAllowedError','NotSupportedError','TypeError'].includes(e.message))throw e
      results[mode]='unsupported'
    }finally{
      workers.forEach(w=>w.terminate())
      if(root)await root.removeEntry(name).catch(()=>{})
    }
  }
  return {bytes:blocks*width,storage:root?'OPFS':'memory only',milliseconds:results}
}

;(async()=>{
  const browser=await engine.launch({executablePath:process.env.QD_BROWSER})
  try{
    const page=await browser.newPage()
    const url='http://127.0.0.1:18710/'
    await page.route(url+'**',route=>route.fulfill(route.request().url()===url+'w.js'
      ?{contentType:'text/javascript',body:'('+workerMain.toString()+')()'}
      :{contentType:'text/html',body:'<!doctype html>'}))
    await page.goto(url)
    console.log(engine.name(),await page.evaluate(benchmark))
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
