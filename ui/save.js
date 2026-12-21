// Dedicated workers only receive handles for new, private OPFS files.
// A user-selected file stays on its transactional createWritable() path.
const sinkScript=typeof document==='undefined'?null:document.currentScript.src
if(!sinkScript){
  let access,parts=[]
  self.onmessage=async({data:{id,op,handle,position,chunk,slot}})=>{
    try{
      let blob
      if(op==='open'){
        if(handle)access=await handle.createSyncAccessHandle({mode:'readwrite-unsafe'})
      }else if(op==='write'){
        if(access){
          if(access.write(chunk,{at:position})!==chunk.byteLength)throw Error()
        }else parts[slot]=chunk
      }else if(op==='close'){
        if(access){
          try{access.flush()}finally{access.close();access=null}
        }else blob=new Blob(parts)
        parts=[]
      }else if(op==='abort'){
        access?.close()
        access=null
        parts=[]
      }
      self.postMessage({id,blob})
    }catch{self.postMessage({id,failed:true})}
  }
}

function sinkWorker(i){
  const worker=new Worker(sinkScript,{name:'portal-writer-'+i})
  const pending=new Map()
  let serial=0,stopped=false
  function stop(){
    if(stopped)return
    stopped=true
    worker.terminate()
    for(const p of pending.values()){
      clearTimeout(p.timer)
      p.reject(Error())
    }
    pending.clear()
  }
  worker.onerror=e=>{e.preventDefault();stop()}
  worker.onmessageerror=stop
  worker.onmessage=({data})=>{
    const p=pending.get(data.id)
    if(!p)return
    clearTimeout(p.timer)
    pending.delete(data.id)
    if(data.failed)p.reject(Error())
    else p.resolve(data.blob)
  }
  function call(op,fields={},transfer=[]){
    if(stopped)return Promise.reject(Error())
    return new Promise((resolve,reject)=>{
      const id=++serial
      const timer=setTimeout(stop,op==='open'?4000:op==='abort'?1000:30000)
      pending.set(id,{resolve,reject,timer})
      try{worker.postMessage({id,op,...fields},transfer)}catch{stop()}
    })
  }
  return {call,stop}
}

async function openWritePool(handle,size){
  const pool=[]
  const span=Math.ceil(size/(3*rangeSize))
  async function abort(){
    await Promise.allSettled(pool.map(w=>w.call('abort')))
    for(const w of pool)w.stop()
  }
  try{
    for(let i=0;i<3;i++)pool.push(sinkWorker(i))
    // Probe all three handles before any transfer starts. Some browsers only
    // allow exclusive access, even when they accept the mode option.
    const opened=await Promise.allSettled(pool.map(w=>w.call('open',{handle})))
    if(opened.some(r=>r.status==='rejected'))throw Error()
  }catch{
    await abort()
    return null
  }
  return {
    abort,
    writeAt(position,chunk,index){
      // Disk writes are disjoint. In-memory parts must form contiguous thirds.
      const i=handle?index%3:Math.floor(index/span)
      return pool[i].call('write',{position,chunk,slot:index%span},[chunk.buffer])
    },
    async close(){
      const blobs=await Promise.all(pool.map(w=>w.call('close')))
      for(const w of pool)w.stop()
      return handle?null:blobs
    }
  }
}

// The receiver grants credits only after the previous writes have completed.
async function openSink(name,size,parallel=false) {
  if(!Number.isSafeInteger(size)||size<0||typeof name!=='string'||!name||
    name.length>255||/[\\/\x00-\x1f]/.test(name)||/^\.{1,2}$/.test(name))throw Error(tr('无效的文件信息'))
  let handle,root,key,writer,parts,pool
  const remove=async()=>{
    if(root&&key)await root.removeEntry(key,{recursive:true}).catch(()=>{})
  }
  if(window.showSaveFilePicker) {
    handle=await window.showSaveFilePicker({suggestedName:name})
    writer=await handle.createWritable()
  } else {
    if(!navigator.canShare||!navigator.share)
      throw Error(tr('请使用支持保存文件或系统分享的浏览器。'))
    if(!navigator.canShare({files:[new File([],name)]}))
      throw Error(tr('此浏览器无法分享这种文件。'))
    try{
      root=await navigator.storage.getDirectory()
      key='portal-'+crypto.randomUUID()
      const dir=await root.getDirectoryHandle(key,{create:true})
      handle=await dir.getFileHandle(name,{create:true})
      if(parallel)pool=await openWritePool(handle,size)
      if(!pool)writer=await handle.createWritable()
    }catch{
      await remove()
      // Some private sessions cannot open OPFS. Keep only one small file
      // for the native Share sheet. Never construct an object URL.
      if(size>32*1024*1024)throw Error(tr('浏览器临时存储不可用，只能分享 32 MiB 以内的文件。请切换到普通窗口或使用桌面端。'))
      root=null
      if(parallel)pool=await openWritePool(null,size)
      parts=[]
      writer={write:chunk=>parts.push(chunk),abort:()=>{parts=[]},close:()=>{}}
      handle={getFile:()=>new File(parts,name)}
    }
  }
  const share=!window.showSaveFilePicker
  let bytes=0
  return {
    get bytes(){return bytes},
    randomAccess:!!pool||!!parts||typeof writer.seek==='function',
    async writeAt(position,data,index){
      if(position!==index*rangeSize||data.byteLength!==Math.min(rangeSize,size-position))throw Error()
      const length=data.byteLength
      if(pool)await pool.writeAt(position,data,index)
      else if(parts)parts[index]=data
      else await writer.write({type:'write',position,data})
      bytes+=length
    },
    async write(chunk){
      if(!chunk.byteLength||chunk.byteLength>16384||bytes+chunk.byteLength>size)throw Error()
      await writer.write(chunk)
      bytes+=chunk.byteLength
    },
    async close(){
      if(bytes!==size)throw Error()
      if(pool){
        const blobs=await pool.close()
        if(blobs)parts=blobs
      }else await writer.close()
      if(!share)return null
      const file=await handle.getFile()
      if(file.size!==size)throw Error()
      return {name,remove,share:()=>navigator.share({files:[file]})}
    },
    async cancel(){
      if(pool)await pool.abort()
      else try{await writer.abort()}catch{}
      await remove()
    }
  }
}
let savedFile
function discardSaved(){
  savedFile?.remove()
  savedFile=null
  buttons()
}
async function shareSaved(){
  const result=savedFile
  if(result.busy)return
  result.busy=true
  try{
    await result.share()
    if(savedFile===result)discardSaved()
  }catch{
    if(savedFile===result)toast(tr('尚未保存，可再次点击。'))
  }finally{result.busy=false}
}
if(sinkScript)window.addEventListener('pagehide',discardSaved)
