const $ = id => document.getElementById(id)
const lines = {
  camera: '<path d="M10 3h4l2 3h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4z"/><circle cx="12" cy="13" r="4"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="3"/><path d="M12 17v4M7 21h10"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v7a2 2 0 0 0 2 2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2c-1 .7-2 1-2 2m0 4h.01"/>',
  check: '<path d="m4 13 5 5L20 6"/>',
  unlink: '<path d="m17 7-10 10m14-5a5 5 0 0 1-1 6l-2 2a5 5 0 0 1-6 1M3 12a5 5 0 0 1 1-6l2-2a5 5 0 0 1 6-1M3 21l18-18"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5"/>'
}
function icon(name) {
  const span = document.createElement('span')
  span.className = 'glyph'
  span.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + lines[name] + '</svg>'
  return span
}
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon))
function label(el, text) {
  el.replaceChildren(icon(el.dataset.icon), document.createTextNode(text))
}
let toastTimer
function toast(message) {
  clearTimeout(toastTimer)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 3200)
}
function phase(state) {
  for (const section of document.querySelectorAll('main > section')) section.hidden = section.id !== state.phase
  const digits = document.querySelector('.digits')
  if (state.phase === 'pending') {
    if (digits.textContent !== state.code) digits.replaceChildren(...[...state.code].map(n => element('span', n)))
    $('timer').textContent = tr('{} 秒后失效').replace('{}',state.seconds)
  } else digits.replaceChildren()
  if (state.phase !== 'ready') {
    for (const id of ['folder', 'progress']) $(id).replaceChildren()
  }
}
function element(tag, text) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
function bytes(size) {
  let i = 0
  while (size >= 1024 && i < 4) { size /= 1024; i++ }
  return size.toFixed(i ? 1 : 0) + [' B', ' KB', ' MB', ' GB', ' TB'][i]
}
function renderFolder(files, download) {
  $('fileCount').textContent = files.length
  $('zip').hidden = files.filter(file => file.source === 'computer').length < 2
  $('emptyFolder').hidden = files.length !== 0
  const list = $('folder')
  list.replaceChildren()
  for (const file of [...files].reverse()) {
    const computer = file.source === 'computer'
    const row = document.createElement('div')
    row.className = 'file'
    row.dataset.source = file.source
    const details = document.createElement('div')
    const name = element('div', file.name)
    name.dir = 'auto'
    name.title = file.name
    const source=lanHosts?(computer?tr('电脑'):tr('手机')):(computer?tr('对方'):tr('本机'))
    details.append(name, element('small', source + ' · ' + bytes(file.size) + (file.done ? tr(' · 已传输') : '')))
    row.append(icon('file'), details)
    if (computer) {
      const button = element('button', tr('下载'))
      button.className = 'text'
      button.dataset.file = file.id
      button.onclick = () => download(file.id)
      const meter = document.createElement('span')
      meter.className = 'meter'
      meter.hidden = true
      row.append(button, meter)
    } else if (peerFolder && file.sending) {
      const meter = file.sending.meter = document.createElement('span')
      meter.className = 'meter'
      row.append(meter)
      showMeter(meter,file.sending,true)
    }
    list.append(row)
  }
}
function progress(el, title, file) {
  const bar = document.createElement('progress')
  bar.max = file.size || 1
  bar.value = file.bytes
  const percent=file.size?Math.floor(file.bytes/file.size*100):0
  bar.setAttribute('aria-label',tr('发送中'))
  el.append(element('small', tr('发送中')+' '+percent+'% · '+title+' · '+file.name+' · '+bytes(file.bytes)+' / '+bytes(file.size)),bar)
}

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
  const known=['TypeError','SyntaxError','ReferenceError','RangeError','NotAllowedError','InvalidStateError','AbortError',
    'NotSupportedError','OperationError','SecurityError','NetworkError','TimeoutError','RTCError','DataCloneError',
    'NotReadableError','NotFoundError','InvalidModificationError','NoModificationAllowedError','QuotaExceededError']
  function error(stage,e){diagnostic(stage+' failed',e)}
  // Only include known code locations and diagnostic categories. Console
  // arguments, stack strings and rejection reasons may contain invitations.
  function locationOf(stack){
    const frame=typeof stack==='string'&&stack.match(/\/(phone|parallel|save|lan|desk|entry|ui|pair|scan|i18n|language|decoder|qr)\.js:(\d{1,7})(?::(\d{1,7}))?/)
    return frame?' '+frame[1]+'.js:'+frame[2]+(frame[3]?':'+frame[3]:''):''
  }
  function diagnostic(stage,e,source='',message=''){
    if(!$('ready')?.hidden&&$('copyTransferLog'))$('copyTransferLog').hidden=false
    try{
      const name=known.includes(e?.name)?e.name:stage==='console.warn'?'Warning':'Error'
      const text=e?.message||(typeof message==='string'?message:'')
      const category=typeof text==='string'&&[
        [/quota|disk full/i,'quota'],[/out of memory|allocation failed/i,'memory'],
        [/not a function/i,'not callable'],[/not defined/i,'undefined'],
        [/cannot read propert/i,'property access'],[/permission|not allowed/i,'permission'],
        [/failed to fetch/i,'fetch'],[/Language menu unavailable/,'language menu']
      ].find(([pattern])=>pattern.test(text))?.[1]
      note(stage+' '+name+(category?' '+category:'')+(locationOf(e?.stack)||locationOf(source)))
    }catch{note(stage)}
  }
  window.addEventListener('error',event=>{
    if(event.target instanceof HTMLScriptElement){
      note('script load failed'+locationOf(event.target.src+':0'))
    }else if(event.target===window){
      diagnostic('JS error',event.error,event.filename+':'+event.lineno+':'+event.colno,event.message)
    }
  },true)
  window.addEventListener('unhandledrejection',event=>diagnostic('JS rejection',event.reason))
  for(const level of ['error','warn']){
    const original=console[level]
    console[level]=function(...args){
      try{
        const err=args.find(v=>v instanceof Error||v instanceof DOMException)
        diagnostic('console.'+level,err,new Error().stack?.split('\n').slice(2).join('\n'),args[0])
      }catch{note('console.'+level)}
      return original.apply(console,args)
    }
  }
  function begin(manual) {
    attempt++
    note((manual?'manual':'auto')+' network='+networkType())
  }
  function monitor(pc,live) {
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
  }
  function channel(dc,live) {
    const record = message => { if (live()) note(message) }
    dc.addEventListener('open',()=>record('channel open'))
    dc.addEventListener('error',()=>record('channel error'))
  }
  const ua = navigator.userAgent
  const browser = /(?:HuaweiBrowser|XLook|EdgA?|CriOS|Chrome|Firefox|FxiOS|Version)\/\d+/ig
  const platform = /HarmonyOS|OpenHarmony|Android|iPhone|iPad|Macintosh|Windows/i
  const info = ['Portal · '+($('go')?'join':'host')+' · '+started,
    (ua.match(platform)?.[0]||'unknown')+' '+(ua.match(browser)||['unknown']).join(' '),
    'secure='+window.isSecureContext+' webrtc='+!!window.RTCPeerConnection,
    'picker='+!!window.showSaveFilePicker+' opfs='+!!navigator.storage?.getDirectory+' share='+!!navigator.share+' canShare='+!!navigator.canShare].join('\n')
  const panel=$('logPanel')
  const text=$('logText')
  let trigger
  $('closeLog').onclick=()=>{
    panel.hidden=true
    text.value=''
    trigger?.focus()
  }
  let taps=0, first=0
  $('hostname').addEventListener('click',()=>{
    const now=performance.now()
    if (!taps || now-first>3000) { taps=0; first=now }
    if (++taps<5) return
    taps=0
    copy($('hostname'))
  })
  for(const button of [$('copyLog'),$('copyJoinLog'),$('copyTransferLog')]){
    if(button)button.onclick=()=>copy(button)
  }
  async function copy(button){
    trigger=button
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
  }
  window.addEventListener('offline',()=>note('offline'))
  window.addEventListener('online',()=>note('online network='+networkType()))
  navigator.connection?.addEventListener?.('change',()=>note('network change='+networkType()))
  document.addEventListener('visibilitychange',()=>note(document.hidden?'hidden':'visible network='+networkType()))
  return {note,error,begin,monitor,channel}
})()
