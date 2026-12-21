let channel, uploadJob, downloadJob, list, count, active = false
document.querySelector('header .brand').addEventListener('click',event=>{
  if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
  if(active&&!confirm(tr('断开后共享文件夹会清空。确定断开？')))event.preventDefault()
})
function command(op, fields = {}) {
  if (channel?.readyState !== 'open') throw Error(tr('已断开连接'))
  channel.send(JSON.stringify({op,...fields}))
}
function stopTransfers() {
  hideDrop()
  peerFolder?.release()
  peerFolder=undefined
  list=[]
  $('folder').replaceChildren()
  downloadEvents=false
  lanHosts = undefined
  clearDirect()
  channel = undefined
  active = false
  httpProgress=undefined
  discardSaved()
  uploadJob?.fail(tr('传输中断'))
  clearDownload(tr('连接已结束'))
  $('upload').replaceChildren()
  $('send').disabled = false
}
let httpProgress
function showMeter(el,file) {
  el.hidden=!file
  if(!file)return
  if(!el.firstChild){
    const bar=document.createElement('progress')
    bar.setAttribute('aria-label',tr('下载中'))
    el.append(document.createElement('small'),bar)
  }
  const percent=file.size?Math.min(100,Math.floor(100*file.bytes/file.size)):0
  el.firstChild.textContent=percent+'%'
  el.lastChild.value=percent/100
}
function buttons() {
  const job=downloadJob
  const current=job?.web?job:httpProgress
  const zip=$('zip')
  zip.disabled=!!job
  zip.hidden=current?.id==='all'||(list||[]).filter(f=>f.source==='computer').length<2||!!peerFolder
  showMeter($('progress'),current?.id==='all'?current:null)
  for(const b of $('folder').querySelectorAll('button')){
    const id=b.dataset.file
    b.disabled=!!job
    b.hidden=current?.id===id
    b.textContent=tr(savedFile?.id===id?'分享或保存':'下载')
    showMeter(b.nextElementSibling,b.hidden?current:null)
    if(b.hidden&&job?.web)job.meter=b.nextElementSibling
  }
}
function archiveKey() {
  return list.filter(f => f.source === 'computer').map(f => f.id).join(',')
}
function clearDownload(message) {
  const job=downloadJob
  if(!job)return
  clearTimeout(job.timer)
  downloadJob=undefined
  closeDownloadTab(job)
  if(job.web)job.cancel()
  if(message)toast(message)
  buttons()
}
function download(id) {
  if(!active||downloadJob)return
  if(savedFile?.id===id)return shareSaved()
  if(peerFolder)return webDownload(list.find(f=>f.id===id))
  clearDirect()
  const request=downloadEvents?crypto.randomUUID():undefined
  downloadJob={id,request,archive:archiveKey(),timer:setTimeout(()=>clearDownload(tr('获取下载链接超时，请重试。')),15000)}
  startDownloadTab(downloadJob)
  buttons()
  connectionLog.note('request download')
  try{command('download',{id,request})}catch{clearDownload(tr('连接已结束'))}
}
function receiveControl(dc,event,hosts) {
  channel = dc
  switch(event.op) {
    case 'state':
      downloadEvents=event.downloadEvents===true&&!!crypto.randomUUID
      lanHosts = event.http ? hosts : undefined
      $('send').hidden = event.sendOnly===true

      active = event.phase === 'ready'
      phase(event)
      if(event.sending){
        const p=event.sending
        const matches=(list||[]).filter(f=>f.source==='computer'&&f.name===p.name&&f.size===p.size)
        const id=p.id||(directId==='all'?'all':matches.find(f=>f.id===directId)?.id)
          ||matches[0]?.id||httpProgress?.id||directId
        httpProgress={...p,id}
      }else httpProgress=undefined
      buttons()
      break
    case 'list':
      list = []
      count = event.count
      if (!count) { clearDirect(); renderFolder(list,download) }
      break
    case 'items':
      list.push(...event.items)
      if (list.length === count) {
        renderFolder(list,download)
        updateDirect()
        buttons()
      }
      break
    case 'downloadStarted': downloadStarted(event); break
    case 'downloadUrl': lanDownload(event); break
    case 'uploadCredit': uploadJob?.grant(event.n); break
    case 'uploaded': uploadJob?.done(); break
    case 'uploadError': connectionLog.note('peer upload error'); uploadJob?.fail(tr(event.error)); break
    case 'downloadError': connectionLog.note('peer download error'); clearDownload(tr(event.error)); break
  }
}
$('zip').onclick = () => download('all')
$('send').onclick = () => $('files').click()

function upload(file,position) {
  return new Promise((resolve,reject)=>{
    const dc = channel
    let offset=0, credit=0, running=false, finished=false
    const job = uploadJob = {
      fail(message) { uploadJob=undefined; reject(Error(message)) },
      done() { uploadJob=undefined; resolve() },
      grant(n) { credit+=n; pump() }
    }
    dc.bufferedAmountLowThreshold = 256*1024
    dc.onbufferedamountlow = () => {if (uploadJob===job) pump()}
    async function pump() {
      if (running || finished) return
      running=true
      try {
        while (offset < file.size && credit && dc.bufferedAmount < 512*1024) {
          const chunk=await file.slice(offset,offset+16384).arrayBuffer()
          if (uploadJob!==job) return
          if (!chunk.byteLength) throw Error()
          dc.send(chunk)
          credit--
          offset+=chunk.byteLength
        }
        $('upload').replaceChildren()
        progress($('upload'),position,{name:file.name,size:file.size,bytes:offset})
        if (offset === file.size) {
          finished=true
          command('finish')
        }
      } catch {
        if (uploadJob===job) {
          job.fail(tr('读取或发送文件失败'))
          if (dc.readyState==='open') command('abortUpload')
        }
      } finally {running=false}
    }
    command('upload',{name:file.name,size:file.size})
  })
}
$('files').onchange = event => {
  const files=Array.from(event.target.files)
  event.target.value=''
  sendFiles(files)
}

function canDrop() {
  return active && !$('ready').hidden && !$('send').hidden && !$('send').disabled && channel?.readyState==='open'
}
function hideDrop() { $('dropHint').hidden=true }
function fileDrag(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}
for (const type of ['dragenter','dragover']) {
  window.addEventListener(type,event=>{
    if (!fileDrag(event)) return
    event.preventDefault()
    const allowed=canDrop()
    event.dataTransfer.dropEffect=allowed?'copy':'none'
    $('dropHint').hidden=!allowed
  })
}
window.addEventListener('dragleave',event=>{
  if (!event.relatedTarget) hideDrop()
})
window.addEventListener('dragend',hideDrop)
window.addEventListener('blur',hideDrop)
window.addEventListener('drop',event=>{
  hideDrop()
  if (!fileDrag(event)) return
  event.preventDefault()
  if (!canDrop()) return
  const items=Array.from(event.dataTransfer.items || [])
  if (items.some(item=>item.webkitGetAsEntry?.()?.isDirectory)) {
    return toast(tr('请拖入文件，暂不支持文件夹'))
  }
  sendFiles(Array.from(event.dataTransfer.files))
})

async function sendFiles(files) {
  const owner=channel
  if (!active || uploadJob || !files.length) return
  if(peerFolder)return peerFolder.add(files)
  $('send').disabled=true
  let count=0
  try {
    for (const file of files) {
      if (channel!==owner) return
      await upload(file,(count+1)+'/'+files.length)
      count++
    }
    toast(tr('已添加 ')+count+tr(' 个文件'))
  } catch(e) {
    if(channel===owner) toast(tr('已添加 ')+count+tr(' 个。')+e.message)
  } finally {
    if(channel===owner) {
      $('send').disabled=false
      $('upload').replaceChildren()
    }
  }
}

// The browser-to-browser path uses 16 KiB frames and a bounded credit window.
async function webDownload(file){
  if(!file||file.source!=='computer')return
  if(savedFile)return toast(tr('请先保存已接收的文件。'))
  const job=downloadJob={web:true,id:file.id,file,size:file.size,bytes:0,queue:Promise.resolve(),credit:8,cancel(){
    this.sink?.cancel()
    if(channel?.readyState==='open')command('abortDownload',{id:this.id})
  }}
  buttons()
  try{
    const sink=await openSink(file.name,file.size)
    if(job!==downloadJob)return sink.cancel()
    job.sink=sink
    command('download',{id:file.id})
    watchWeb(job)
  }catch(e){
    if(job===downloadJob)clearDownload(e.name==='AbortError'?'':e.message)
  }
}
function watchWeb(job){
  clearTimeout(job.timer)
  job.timer=setTimeout(()=>{if(job===downloadJob)clearDownload(tr('下载超时'))},45000)
}
function webChunk(data){
  const job=downloadJob
  if(!job?.web||!job.sink||job.ending)return
  if(--job.credit<0)throw Error()
  job.queue=job.queue.then(async()=>{
    if(job!==downloadJob)return
    await job.sink.write(data)
    if(job!==downloadJob)return
    watchWeb(job)
    job.credit++
    command('credit',{id:job.id})
    job.bytes=job.sink.bytes
    if(job.meter)showMeter(job.meter,job)
  }).catch(()=>{if(job===downloadJob)clearDownload(tr('文件写入失败'))})
}
function webEnd(event){
  const job=downloadJob
  if(!job?.web||job.id!==event.id||job.ending)return
  job.ending=true
  job.queue.then(async()=>{
    if(job!==downloadJob)return
    const result=await job.sink.close()
    if(job!==downloadJob)return result?.remove()
    clearTimeout(job.timer)
    downloadJob=undefined
    if(result)savedFile={...result,id:job.id}
    else toast(tr('文件已保存'))
    buttons()
  }).catch(()=>{if(job===downloadJob)clearDownload(tr('文件接收不完整'))})
}

// Browser peers share the same folder. File handles always stay on the owner.
let peerFolder
function openPeerFolder(dc,disconnect){
  const local=new Map()
  const remote=new Set()
  let output
  channel=dc
  active=true
  lanHosts=undefined
  list=[]
  $('send').hidden=false
  document.body.className='mobile'
  phase({phase:'ready'})
  $('end').onclick=()=>{
    if(!confirm(tr('断开后共享文件夹会清空。确定断开？')))return
    command('end')
    disconnect()
  }
  function refresh(){
    renderFolder(list,download)
    $('zip').hidden=true
    buttons()
  }
  refresh()
  peerFolder={release(){
    output=null
    local.clear()
    dc.onmessage=dc.onbufferedamountlow=null
    $('end').onclick=null
  },add(files){
    for(const file of files){
      if(local.size>=1000){toast(tr('最多共享 1000 个文件'));break}
      const info={id:crypto.randomUUID(),name:file.name,size:file.size}
      if(file.name.length>255){toast(tr('文件名过长'));continue}
      command('add',info)
      local.set(info.id,file)
      list.push({...info,source:'phone'})
    }
    refresh()
  }}
  const live=()=>channel===dc && dc.readyState==='open'
  async function pump(){
    const job=output
    if(!job||job.busy)return
    job.busy=true
    try{
      while(job.credit && job.pos<job.file.size && dc.bufferedAmount<524288){
        const data=await job.file.slice(job.pos,job.pos+16384).arrayBuffer()
        if(!live()||job!==output)return
        if(!data.byteLength)throw Error()
        dc.send(data)
        job.pos+=data.byteLength
        job.credit--
      }
      $('upload').replaceChildren()
      if(job.pos===job.file.size){
        command('webEnd',{id:job.id})
        output=null
      }else progress($('upload'),tr('发送中'),{name:job.file.name,size:job.file.size,bytes:job.pos})
    }catch{
      if(live()&&job===output){
        output=null
        $('upload').replaceChildren()
        command('downloadError',{id:job.id})
      }
    }finally{job.busy=false}
  }
  dc.bufferedAmountLowThreshold=262144
  dc.onbufferedamountlow=pump
  dc.onmessage=({data})=>{
    if(!live())return
    try{
      if(typeof data!=='string'){
        if(data.byteLength>16384)throw Error()
        return webChunk(data)
      }
      if(data.length>16384)throw Error()
      const m=JSON.parse(data)
      switch(m.op){
        case 'add':
          if(remote.size>=1000||typeof m.id!=='string'||!/^[-\da-f]{36}$/.test(m.id)||
            local.has(m.id)||remote.has(m.id)||!Number.isSafeInteger(m.size)||m.size<0||
            typeof m.name!=='string'||!m.name||m.name.length>255)throw Error()
          remote.add(m.id)
          list.push({id:m.id,name:m.name,size:m.size,source:'computer'})
          refresh()
          break
        case 'download':{
          const file=local.get(m.id)
          if(!file||output)return command('downloadError',{id:m.id})
          output={file,id:m.id,pos:0,credit:8}
          pump()
          break
        }
        case 'credit':
          if(output&&output.id===m.id&&output.credit<8){output.credit++;pump()}
          break
        case 'abortDownload':
          if(output?.id===m.id){output=null;$('upload').replaceChildren()}
          break
        case 'downloadError':
          if(downloadJob?.id===m.id)clearDownload(tr('文件暂不可用'))
          break
        case 'webEnd':webEnd(m);break
        case 'ended':case 'end':disconnect();break
      }
    }catch{disconnect()}
  }
}
