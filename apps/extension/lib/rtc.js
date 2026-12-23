import { Portal } from '../../../packages/sdk/src/index'
const bus = new BroadcastChannel('portal')
const portal = new Portal({baseURL:__BASE__,createPeer:()=>new RTCPeerConnection({
  iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]
})})
let peer, invite, error='', saving=false, last=0, progress=''
let saved=''
async function save(id){
  const file=peer.files().find(f=>f.id===id && f.source==='peer')
  if(!file)throw Error('File unavailable')
  const root=await navigator.storage.getDirectory()
  const key='portal-incoming.tmp'
  const handle=await root.getFileHandle(key,{create:true})
  let url
  try{
    const writable=await handle.createWritable()
    try{await peer.download(id,{writable})}
    catch(e){await writable.abort().catch(()=>{});throw e}
    const snapshot=await handle.getFile()
    if(snapshot.size!==file.size)throw Error('Incomplete transfer')
    // An untyped OPFS snapshot can be treated as text/plain by Chromium.
    const types = new Map(Object.entries({
      mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',m4v:'video/x-m4v',
      jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',
      heic:'image/heic',pdf:'application/pdf',zip:'application/zip',txt:'text/plain',
      mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4'
    }))
    const type=types.get(file.name.split('.').pop().toLowerCase())||'application/octet-stream'
    url=URL.createObjectURL(new File([snapshot],file.name,{type}))
    const result=await chrome.runtime.sendMessage({url,name:file.name})
    if(result.id===undefined)throw Error(result.error||'Download failed')
    for(;;){
      const item=await chrome.runtime.sendMessage({downloadId:result.id})
      if(item.state==='complete')break
      if(item.state!=='in_progress')throw Error(item.error||'Download cancelled')
      await new Promise(resolve=>setTimeout(resolve,500))
    }
    progress=""
    saved=id
  }finally{
    if(url)URL.revokeObjectURL(url)
    await root.removeEntry(key).catch(()=>{})
  }
}
function sync(){
  const phase=peer?.state || (error?'closed':'starting')
  bus.postMessage({phase,invite:phase==='connecting'?invite:null,code:peer?.code,
    files:peer?.files()||[],error,progress,saving,saved})
  const badge=({pending:'!',ready:'ON',connecting:'QR'})[phase]||''
  if(sync.badge!==badge){
    sync.badge=badge
    chrome.runtime.sendMessage({badge}).catch(()=>{})
  }
}
bus.onmessage=async ({data:m})=>{
  if(!m.op)return
  if(m.op==='sync')return sync()
  try{
    error=''
    if(m.op==='allow')peer.allow(m.code)
    if(m.op==='text'){
      await peer.shareText(m.text)
      bus.postMessage({op:'textSent',text:m.text})
    }
    if(m.op==='share')await peer.share(m.files)
    if(m.op==='remove')peer.revoke(m.id)
    if(m.op==='save'&&!saving){
      saved=''
      saving=m.id
      sync()
      try{await save(m.id)}finally{saving=false;progress=''}
    }
  }catch(e){error=e.message}
  sync()
}
async function start(){
  try{
    const root=await navigator.storage.getDirectory().catch(()=>null)
    if(root)await root.removeEntry('portal-incoming.tmp').catch(()=>{})
    peer=await portal.create()
    const {id,url,expiresAt,toQR}=peer.invitation
    invite={id,url,expiresAt,qr:toQR()}
    for(const event of ['pending','ready','files','closed'])peer.on(event,sync)
    peer.on('error',e=>{error=e.message;sync()})
    peer.on('progress',p=>{
      if(Date.now()-last<250&&p.bytes!==p.size)return
      last=Date.now()
      progress=(p.direction==='send'?'↑ ':'↓ ')+Math.floor(p.bytes*100/Math.max(1,p.size))+'%'
      sync()
    })
  }catch(e){error=e.message}
  sync()
}
addEventListener('pagehide',()=>peer?.close())
start()
