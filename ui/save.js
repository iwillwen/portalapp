// The receiver grants credits only after the previous writes have completed.
async function openSink(name,size) {
  if(!Number.isSafeInteger(size)||size<0||typeof name!=='string'||!name||
    name.length>255||/[\\/\x00-\x1f]/.test(name)||/^\.{1,2}$/.test(name))throw Error(tr('无效的文件信息'))
  let handle,root,key,writer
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
      writer=await handle.createWritable()
    }catch{
      await remove()
      // Some private sessions cannot open OPFS. Keep only one small file
      // for the native Share sheet. Never construct an object URL.
      if(size>32*1024*1024)throw Error(tr('浏览器临时存储不可用，只能分享 32 MiB 以内的文件。请切换到普通窗口或使用桌面端。'))
      root=null
      let parts=[]
      writer={write:chunk=>parts.push(chunk),abort:()=>{parts=[]},close:()=>{}}
      handle={getFile:()=>new File(parts,name)}
    }
  }
  const share=!window.showSaveFilePicker
  let bytes=0
  return {
    get bytes(){return bytes},
    async write(chunk){
      if(!chunk.byteLength||chunk.byteLength>16384||bytes+chunk.byteLength>size)throw Error()
      await writer.write(chunk)
      bytes+=chunk.byteLength
    },
    async close(){
      if(bytes!==size)throw Error()
      await writer.close()
      if(!share)return null
      const file=await handle.getFile()
      return {name,remove,share:()=>navigator.share({files:[file]})}
    },
    async cancel(){try{await writer.abort()}catch{}await remove()}
  }
}
let savedFile
function discardSaved(){
  savedFile?.remove()
  savedFile=null
  const b=document.getElementById('save')
  b.hidden=true
  b.onclick=null
}
function presentSave(result,notify){
  if(!result)return notify(tr('文件已保存'))
  savedFile=result
  const b=document.getElementById('save')
  b.hidden=false
  b.textContent=tr('分享或保存 · ')+result.name
  b.onclick=async()=>{
    try{await result.share();if(savedFile===result)discardSaved()}
    catch{notify(tr('尚未保存，可再次点击。'))}
  }
}
window.addEventListener('pagehide',discardSaved)
