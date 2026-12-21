const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const randomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(8)),v=>alphabet[v%32]).join('')
let session
function show(id){
  for(const section of document.querySelectorAll('main > section'))section.hidden=section.id!==id
}
function stop(){
  const old=session
  session=null
  if(!old)return
  clearTimeout(old.timer)
  clearTimeout(old.poll)
  clearInterval(old.tick)
  old.mail?.('cancel').catch(()=>{})
  if(old.dc && peerFolder?.primary===old.dc){
    stopTransfers()
    setTimeout(()=>old.pc.close(),350)
  }else if(old.dc?.readyState==='open'){
    old.dc.send('{"op":"ended"}')
    old.dc.onmessage=null
    setTimeout(()=>old.pc.close(),350)
  }else old.pc?.close()
  document.body.className='portal'
}
function reset(message,failure=false){
  $('copyLog').hidden=!failure
  stop()
  show('home')
  $('invite').hidden=$('code').hidden=true
  $('time').textContent=message
  $('renew').hidden=false
}
async function invite(event){
  reset(tr('正在生成连接 ID…'))
  $('renew').hidden=true
  connectionLog.begin(event?.type==='click')
  const s=session={}
  try{
    const pc=s.pc=new RTCPeerConnection({iceServers:[]})
    const dc=s.dc=pc.createDataChannel('portal-v1',{ordered:true,protocol:'portal-rtc-v1'})
    connectionLog.monitor(pc,()=>session===s)
    connectionLog.channel(dc,()=>session===s)
    pc.addEventListener('connectionstatechange',()=>{
      if(pc.connectionState==='failed'&&peerFolder?.primary===dc)return peerFolder.primaryFailed()
      if(session===s && pc.connectionState==='failed')reset(tr('请确认双方在同一局域网，并允许访问本地网络。'),true)
    })
    dc.binaryType='arraybuffer'
    await pc.setLocalDescription(await pc.createOffer())
    await Pair.gather(pc)
    if(s!==session)return
    const offer='web~'+Pair.pack(pc.localDescription.sdp,true)
    const code=randomCode()
    const mail=s.mail=await Exchange.open(code)
    if(s!==session)return
    await mail('create',offer)
    if(s!==session)return mail('cancel').catch(()=>{})
    const link=new URL('s/Browser',location.href)
    link.hash=offer+'!'+code
    PortalQR.draw($('invite'),link.href)
    $('invite').hidden=$('code').hidden=false
    $('code').textContent=code.match(/..../g).join(' ')
    $('code').onclick=async()=>{
      try{await navigator.clipboard.writeText(code);toast(tr('已复制连接 ID'))}
      catch{window.getSelection()?.selectAllChildren($('code'))}
    }
    const end=Date.now()+300000
    function tick(){
      const left=Math.ceil((end-Date.now())/1000)
      if(left<=0)return reset(tr('连接 ID 已过期'))
      $('time').textContent=tr('本机连接 ID  ·  ')+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+tr(' 后失效')
    }
    tick()
    s.tick=setInterval(tick,1000)
    dc.onopen=()=>{if(session===s)pair(s)}
    dc.onclose=()=>{if(session===s)reset(tr('连接已结束'),!s.connected)}
    async function poll(){
      try{
        const answer=await mail('take')
        if(s!==session)return
        if(!answer){s.poll=setTimeout(poll,1400);return}
        s.mail=null
        clearInterval(s.tick)
        $('time').textContent=tr('正在建立端到端连接…')
        $('code').hidden=$('invite').hidden=true
        connectionLog.note('answer received')
        s.timer=setTimeout(()=>{
          connectionLog.note('connection timeout ice='+pc.iceConnectionState+' state='+pc.connectionState)
          reset(tr('请确认双方在同一局域网，并允许访问本地网络。'),true)
        },20000)
        await pc.setRemoteDescription(Pair.unpack(answer,'answer').description)
      }catch(e){
        if(session!==s)return
        connectionLog.error(s.mail?'take':'remote answer',e)
        reset(tr('连接 ID 已失效，请重新生成。'),true)
      }
    }
    poll()
  }catch(e){
    if(s!==session)return
    connectionLog.error('invite',e)
    reset(e.status===429||e.message===tr('没有可用的局域网地址，请检查网络权限。')?e.message:tr('无法生成连接 ID，请检查网络与浏览器权限。'),true)
  }
}
$('renew').onclick=invite
$('join').onsubmit=async e=>{
  e.preventDefault()
  $('copyJoinLog').hidden=true
  connectionLog.note('join by ID')
  $('submit').disabled=true
  $('error').textContent=''
  try{
    const id=$('target').value.replace(/[\s-]/g,'').toUpperCase()
    if($('code').textContent.replaceAll(' ','')===id)throw Error()
    const mail=await Exchange.open(id)
    const offer=await mail('get')
    if(Pair.unpack(offer,'offer').native)throw Error()
    const url=new URL('s/Browser',location.href)
    url.hash=offer+'!'+id
    stop()
    location.assign(url.href)
  }catch(e){
    connectionLog.error('join',e)
    $('copyJoinLog').hidden=false
    $('error').textContent=tr('请检查对方的 8 位连接 ID，或请对方重新生成。')
    $('submit').disabled=false
  }
}
function pair(s){
  s.connected=true
  if($('scanner').open)$('scanner').close()
  clearTimeout(s.timer)
  const dc=s.dc
  const send=(op,fields={})=>dc.send(JSON.stringify({op,...fields}))
  const code=String(crypto.getRandomValues(new Uint16Array(1))[0]%10000).padStart(4,'0')
  document.querySelector('.digits').replaceChildren(...[...code].map(n=>element('span',n)))
  show('confirm')
  const expires=Date.now()+60000
  function pending(){
    const seconds=Math.ceil((expires-Date.now())/1000)
    if(seconds<=0)return reset(tr('配对请求已超时'))
    send('state',{phase:'pending',code,seconds})
  }
  pending()
  s.tick=setInterval(pending,1000)
  $('reject').onclick=()=>reset(tr('连接已结束'))
  dc.onmessage=({data})=>{if(data!=='{"op":"ping"}')reset(tr('连接已取消'))}
  $('accept').onclick=()=>{
    if(Date.now()>=expires)return reset(tr('配对请求已超时'))
    clearInterval(s.tick)
    send('state',{phase:'ready'})
    openPeerFolder(dc,s.pc,()=>reset(tr('连接已结束')),true)
  }
}
window.addEventListener('pagehide',stop)
window.addEventListener('pageshow',e=>{if(e.persisted)invite()})
invite()

// Keep the QR and join form stationary while the illustrated examples change.
function setupScenes(){
  const slides=[...document.querySelectorAll('.scenes article')]
  const drawings=document.querySelectorAll('.diagram > g')
  const steps=document.querySelector('.steps')
  let current=0
  function select(index){
    current=index
    slides.forEach((slide,i)=>{
      slide.hidden=i!==index
      drawings[i].toggleAttribute('hidden',i!==index)
      steps.children[i].setAttribute('aria-pressed',String(i===index))
    })
  }
  for(const [i,slide] of slides.entries()){
    const button=document.createElement('button')
    button.type='button'
    button.setAttribute('aria-label',slide.querySelector('h1').textContent)
    button.onclick=()=>{clearInterval(timer);select(i)}
    steps.append(button)
  }
  select(0)
  const reduced=matchMedia('(prefers-reduced-motion:reduce)')
  const timer=setInterval(()=>{
    if(document.hidden||reduced.matches||!steps.offsetWidth||steps.closest('.scenes').matches(':hover,:focus-within'))return
    select((current+1)%slides.length)
  },6500)
}
setupScenes()
