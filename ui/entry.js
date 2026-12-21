// Retire only the previous release's registration. Other apps on the host
// may use their own scopes. No registration or download depends on this.
async function retireLegacyDownload() {
  try {
    const scope = new URL('../',location.href)
    const old = await navigator.serviceWorker?.getRegistration(scope.href)
    if (old?.scope === scope.href && old.active?.scriptURL === new URL('download-sw.js',scope).href)
      await old.unregister()
  } catch {}
}
retireLegacyDownload()
const el = id => document.getElementById(id)
const hostname = location.pathname.split('/').pop()
const invitation = location.hash.slice(1)
const go = el('go')
el('hostname').textContent = hostname==='Browser'?tr('端到端直连'):hostname

// Only explicit Wi-Fi reports count. effectiveType describes speed, not transport.
function networkType() {
  if (navigator.onLine === false) return 'offline'
  const type = navigator.connection?.type
  if (type === 'wifi' || type === 'cellular') return type
  if (type === 'none') return 'offline'
  return 'unknown'
}

// Keep a bounded, in-memory timeline. Never pass free-form errors, URLs,
// clipboard contents, SDP, candidate addresses or peer messages to this log.
const connectionLog = (() => {
  const start = performance.now()
  const started = new Date().toISOString()
  const events = []
  let attempt = 0
  function note(event) {
    events.push('+'+((performance.now()-start)/1000).toFixed(2)+'s #'+attempt+' '+event)
    if (events.length>120) events.shift()
  }
  function error(stage, e) {
    const known = ['TypeError','SyntaxError','NotAllowedError','InvalidStateError','AbortError',
      'NotSupportedError','OperationError','SecurityError','NetworkError','TimeoutError','RTCError']
    note(stage+' failed '+(known.includes(e?.name)?e.name:'Error'))
  }
  function begin(manual) {
    attempt++
    note((manual?'manual':'auto')+' network='+networkType())
  }
  function monitor(pc,dc,live) {
    const record = message => { if (live()) note(message) }
    for (const [event,key] of [['iceconnectionstatechange','iceConnectionState'],
      ['icegatheringstatechange','iceGatheringState'],['connectionstatechange','connectionState']]) {
      pc.addEventListener(event,()=>record(key+'='+pc[key]))
    }
    pc.addEventListener('icecandidateerror',e=>record('ice error '+Number(e.errorCode)))
    let candidates=0
    pc.addEventListener('icecandidate',e=>{
      if (e.candidate) candidates++
      else record('local candidates='+candidates)
    })
    dc.addEventListener('open',()=>record('channel open'))
    dc.addEventListener('error',()=>record('channel error'))
  }
  const ua = navigator.userAgent
  const browser = /(?:HuaweiBrowser|XLook|EdgA?|CriOS|Chrome|Firefox|FxiOS|Version)\/\d+/ig
  const platform = /HarmonyOS|OpenHarmony|Android|iPhone|iPad|Macintosh|Windows/i
  const info = ['Portal · '+hostname+' · '+started,
    (ua.match(platform)?.[0]||'unknown')+' '+(ua.match(browser)||['unknown']).join(' '),
    'secure='+window.isSecureContext+' webrtc='+!!window.RTCPeerConnection].join('\n')
  const panel=el('logPanel')
  const text=el('logText')
  el('closeLog').onclick=()=>{
    panel.hidden=true
    text.value=''
    el('hostname').focus()
  }
  let taps=0, first=0
  el('hostname').addEventListener('click',async()=>{
    const now=performance.now()
    if (!taps || now-first>3000) { taps=0; first=now }
    if (++taps<5) return
    taps=0
    const log=[info,...events,'current network='+networkType()].join('\n')
    try {
      await navigator.clipboard.writeText(log)
      toast(tr('连接日志已复制'))
    } catch {
      text.value=log
      panel.hidden=false
      text.focus()
      text.select()
    }
  })
  window.addEventListener('offline',()=>note('offline'))
  window.addEventListener('online',()=>note('online network='+networkType()))
  navigator.connection?.addEventListener?.('change',()=>note('network change='+networkType()))
  document.addEventListener('visibilitychange',()=>note(document.hidden?'hidden':'visible network='+networkType()))
  return {note,error,begin,monitor}
})()

function guide() {
  let retryOnReturn = true
  let link
  function idle(message, retry = false) {
    const old = link
    link = undefined
    if (old) {
      clearTimeout(old.timeout)
      clearInterval(old.ping)
      if(old.dc?.readyState==='open'){
        old.dc.onmessage=null
        setTimeout(()=>old.pc.close(),350)
      }else old.pc.close()
    }
    stopTransfers()
    phase({phase:'idle'})
    retryOnReturn = retry
    go.disabled = false
    go.textContent = tr('重新连接')
    el('title').textContent = tr('连接 ') + el('hostname').textContent
    el('message').textContent = message
  }

  async function connect(manual = false) {
    if (link || document.hidden) return
    connectionLog.begin(manual)
    if (!window.isSecureContext || !window.RTCPeerConnection) {
      return idle(tr('当前浏览器无法使用端到端传输，请用支持 WebRTC的系统浏览器打开。'))
    }
    let pc, offer
    try {
      offer=Pair.unpack(invitation.split('!')[0],'offer')
      pc=new RTCPeerConnection({iceServers:[]})
    }catch{
      connectionLog.note('invalid invitation')
      return idle(tr('请扫描对方最新的 Portal 二维码。'),true)
    }
    const current=link={pc,hosts:offer.native?[offer.host]:null}
    go.disabled=true
    go.textContent=tr('正在连接…')
    el('title').textContent=tr('正在连接 ')+el('hostname').textContent
    el('message').textContent=tr('正在建立端到端连接…')
    const fail=(message,retry=true)=>{if(link===current)idle(message,retry)}
    current.timeout=setTimeout(()=>fail(tr('连接超时，请检查网络并重新扫码。')),offer.native?20000:180000)
    pc.onconnectionstatechange=()=>{
      if(['failed','closed'].includes(pc.connectionState))fail(tr('连接已结束，请重新扫码。'),false)
    }
    pc.ondatachannel=({channel:dc})=>{
      if(link!==current||current.dc||dc.label!=='portal-v1'||dc.protocol!==(offer.native?'portal-http-v1':'portal-rtc-v1'))return dc.close()
      current.dc=dc
      dc.binaryType='arraybuffer'
      connectionLog.monitor(pc,dc,()=>link===current)
      if(dc.readyState==='open')connectionLog.note('channel open')
      dc.onclose=()=>fail(tr('连接已结束，请重新扫码。'),false)
      dc.onmessage=({data})=>{
        if(link!==current)return
        try{
          if(typeof data!=='string')throw Error()
          const event=JSON.parse(data)
          if(event.op==='ended')return fail(tr('连接已结束，请重新扫码。'),false)
          if(event.op==='state'){
            if(!['pending','ready'].includes(event.phase))throw Error()
            event.http=offer.native
            if(current.phase!==event.phase)connectionLog.note('pairing '+event.phase)
            current.phase=event.phase
            clearTimeout(current.timeout)
            if(!offer.native && event.phase==='ready'){
              clearInterval(current.ping)
              return openPeerFolder(dc,()=>fail(tr('连接已结束，请重新配对。'),false))
            }
            if(!current.ping)current.ping=setInterval(()=>{
              if(dc.readyState==='open')dc.send('{"op":"ping"}')
            },15000)
          }
          receiveControl(dc,event,current.hosts)
        }catch(e){connectionLog.error('control',e);fail(tr('传输出现错误，请重新扫码。'),false)}
      }
    }
    try{
      await pc.setRemoteDescription(offer.description)
      await pc.setLocalDescription(await pc.createAnswer())
      if(!offer.native)await Pair.gather(pc)
      if(link!==current)return
      const reply=Pair.pack(pc.localDescription.sdp,!offer.native)
      connectionLog.note('LAN answer')
      if(offer.native && /AppleWebKit/.test(navigator.userAgent) && !/Chrome\//.test(navigator.userAgent)){
        const send=await Exchange.open(invitation.split('~')[7],true)
        await send('reply',reply)
      }else if(offer.native){
        if(document.readyState!=='complete')await new Promise(resolve=>window.addEventListener('load',resolve,{once:true}))
        await new Promise(resolve=>setTimeout(resolve,300))
        if(link===current){
          const a=document.createElement('a')
          a.href=offer.endpoint+encodeURIComponent(reply)
          a.rel='noreferrer'
          document.body.append(a)
          a.click()
          a.remove()
        }
      }else{
        const send=await Exchange.open(invitation.split('!')[1])
        await send('answer','reply~'+reply)
      }
    }catch(e){
      if(link===current)connectionLog.error('answer',e)
      fail(e.status===429?e.message:tr('无法建立连接，请检查本地网络访问权限后重试。'))
    }
  }

  function disconnect() {
    if (link) connectionLog.note('local disconnect')
    if (link?.dc?.readyState === 'open') link.dc.send('{"op":"end"}')
    idle(tr('已结束连接，可重新发起配对。'))
  }
  el('cancel').onclick = disconnect
  el('end').onclick = () => {
    if (confirm(tr('断开后共享文件夹会清空。确定断开？'))) disconnect()
  }
  go.onclick = () => connect(true)
  const refresh = () => { if (retryOnReturn && !link) connect() }
  navigator.connection?.addEventListener?.('change', refresh)
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('online',refresh)
  window.addEventListener('pagehide',disconnect)
  window.addEventListener('pageshow',e=>{if(e.persisted)connect()})
  if (location.search || location.hash) history.replaceState(null,'',location.pathname)
  connect()
}
guide()
