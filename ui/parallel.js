// The first connection is already paired. Only negotiate through that channel.
// Each extra lane has its own ICE, DTLS and SCTP association, never a relay.
const parallelThreshold=1024*1024
const payloadSize=16384-8
const blockWindow=36

function peerTransport(primary,primaryPC,host,disconnect){
  const lanes=[{id:0,dc:primary,pc:primaryPC,live:true}]
  const pending=new Map(), reorder=new Map()
  let closed=false, enabled=false, large=false, seq=0, next=1, ackTimer, recovery, serial=0
  const usable=l=>l.live&&l.dc?.readyState==='open'&&!['closed','failed'].includes(l.pc.connectionState)
  const open=()=>lanes.filter(usable)
  const link={
    get readyState(){return !closed&&open().length?'open':'closed'},
    get bufferedAmount(){return primary.bufferedAmount},
    set bufferedAmountLowThreshold(n){primary.bufferedAmountLowThreshold=n},
    get enabled(){return enabled},
    token(){return ++serial},
    prepare(size){
      if(size<parallelThreshold)return
      large=true
      if(enabled&&host)for(const id of [1,2])if(!lanes[id])negotiate(id)
    },
    paths(size){return size>=parallelThreshold?open():open().slice(0,1)},
    check(lane){if(!usable(lane))drop(lane)},
    send(data){
      if(closed)throw Error()
      if(!enabled || typeof data!=='string')return primary.send(data)
      if(pending.size>=2048)throw Error()
      const wire=JSON.stringify({seq:++seq,data})
      pending.set(seq,wire)
      control(wire)
    },
    close(){
      closed=true
      clearInterval(retry)
      clearTimeout(ackTimer)
      clearTimeout(recovery)
      for(const lane of lanes)if(lane){
        clearTimeout(lane.timer)
        // Allow the final disconnect frame to leave an auxiliary path.
        if(lane.id)setTimeout(()=>lane.pc?.close(),350)
      }
      pending.clear()
      reorder.clear()
      primary.onmessage=primary.onclose=primary.onbufferedamountlow=null
    }
  }
  function control(wire,alternate=false){
    const paths=open()
    const lane=paths[alternate?paths.length-1:0]
    if(!lane)return
    try{lane.dc.send(wire)}catch{drop(lane)}
  }
  // Control messages are ordered across failover. A cumulative ack permits
  // replaying unconfirmed commands without repeating an add, save or cancel.
  let lastAck=0, checked=0
  const retry=setInterval(()=>{
    if(closed||!pending.size)return
    if(lastAck===checked)for(const wire of pending.values())control(wire,true)
    checked=lastAck
  },1500)
  function drop(lane,notify=true){
    if(closed||!lane.live)return
    lane.live=false
    clearTimeout(lane.timer)
    lane.pc?.close()
    connectionLog.note('lane '+lane.id+' closed')
    if(!open().length)return disconnect()
    if(enabled&&notify)link.send(JSON.stringify({op:'retire',id:lane.id}))
    // Several paths can close together. Let queued retire notices drain
    // before replaying control messages on the surviving connection.
    clearTimeout(recovery)
    recovery=setTimeout(()=>{
      if(closed)return
      for(const wire of pending.values())control(wire)
      link.onpaths?.()
    },50)
  }
  function attach(lane,dc){
    lane.dc=dc
    dc.binaryType='arraybuffer'
    dc.onclose=()=>drop(lane)
    dc.onerror=()=>drop(lane)
    dc.onbufferedamountlow=()=>link.onbufferedamountlow?.()
    dc.onmessage=({data})=>{
      if(closed||!lane.live)return
      try{
        if(typeof data!=='string'){
          if(data.byteLength>16384)throw Error()
          return link.onmessage?.({data})
        }
        if(data.length>20000)throw Error()
        const m=JSON.parse(data)
        if(m.op==='parallel-v1'&&lane.id===0){
          if(!enabled){
            enabled=true
            if(!host)primary.send(JSON.stringify({op:'parallel-v1'}))
            if(large)link.prepare(parallelThreshold)
          }
          return
        }
        if(!enabled||(lane.id===0&&next===1&&m.op))return link.onmessage?.({data})
        if(Number.isSafeInteger(m.ack)){
          if(m.ack>seq)throw Error()
          while(lastAck<m.ack)pending.delete(++lastAck)
          return
        }
        if(!Number.isSafeInteger(m.seq)||m.seq<1||m.seq>=next+2048||typeof m.data!=='string')throw Error()
        if(m.seq>=next)reorder.set(m.seq,m.data)
        while(!closed&&reorder.has(next)){
          const raw=reorder.get(next)
          reorder.delete(next++)
          const cmd=JSON.parse(raw)
          if(cmd.op==='retire'&&[0,1,2].includes(cmd.id)){
            if(lanes[cmd.id])drop(lanes[cmd.id],false)
          }else if(cmd.op==='lane')signal(cmd)
          else link.onmessage?.({data:raw})
        }
        if(!ackTimer&&!closed)ackTimer=setTimeout(()=>{
          ackTimer=null
          if(!closed)control(JSON.stringify({ack:next-1}))
        },20)
      }catch{disconnect()}
    }
  }
  function signal({id,sdp}){
    if((id!==1&&id!==2)||typeof sdp!=='string'||sdp.length>1200)return
    if(!host&&!lanes[id])negotiate(id,sdp)
    else if(host&&lanes[id]?.live&&!lanes[id].answered){
      const lane=lanes[id]
      lane.answered=true
      try{lane.pc.setRemoteDescription(Pair.unpack(sdp,'answer').description).catch(()=>drop(lane))}
      catch{drop(lane)}
    }
  }
  async function negotiate(id,offer){
    const lane=lanes[id]={id,live:true}
    try{
      const pc=lane.pc=new RTCPeerConnection({iceServers:[]})
      const live=()=>!closed&&lane.live
      connectionLog.monitor(pc,live)
      lane.timer=setTimeout(()=>drop(lane),12000)
      pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed')drop(lane)}
      function bind(dc){
        if(!live()||lane.dc||dc.label!=='portal-lane-'+id||dc.protocol!=='portal-parallel-v1')return dc.close()
        attach(lane,dc)
        const ready=()=>{
          if(!live())return
          clearTimeout(lane.timer)
          connectionLog.note('lane '+id+' open')
          link.onpaths?.()
        }
        if(dc.readyState==='open')ready()
        else dc.onopen=ready
      }
      if(host){
        bind(pc.createDataChannel('portal-lane-'+id,{ordered:true,protocol:'portal-parallel-v1'}))
        await pc.setLocalDescription(await pc.createOffer())
      }else{
        const remote=Pair.unpack(offer,'offer')
        if(remote.native)throw Error()
        pc.ondatachannel=e=>bind(e.channel)
        await pc.setRemoteDescription(remote.description)
        await pc.setLocalDescription(await pc.createAnswer())
      }
      await Pair.gather(pc)
      if(live())link.send(JSON.stringify({op:'lane',id,sdp:(host?'web~':'reply~')+Pair.pack(pc.localDescription.sdp,true)}))
    }catch{drop(lane)}
  }
  attach(lanes[0],primary)
  link.primaryFailed=()=>drop(lanes[0])
  if(host)primary.send(JSON.stringify({op:'parallel-v1'}))
  return link
}

// A bounded send window keeps at most 36 frames in flight per direction.
// Reschedule only unacknowledged frames on a lost or stalled path.
function stripedSend(link,job,complete,failed){
  let first=0, next=0, cursor=0, reading=false, stopped=false
  const total=Math.ceil(job.size/payloadSize)
  const outstanding=new Map()
  const timer=setInterval(pump,350)
  function close(){
    stopped=true
    clearInterval(timer)
    outstanding.clear()
    link.onpaths=null
  }
  function dispatch(item){
    const paths=link.paths(job.size)
    const choices=paths.filter(p=>(paths.length===1||p!==item.path)&&p.dc.bufferedAmount<512*1024)
    if(!choices.length)return
    const path=choices[cursor++%choices.length]
    try{
      item.path=path
      item.at=performance.now()
      path.dc.send(item.frame)
      link.check(path)
    }catch{path.dc.close();link.check(path)}
  }
  async function pump(){
    if(stopped||reading)return
    reading=true
    try{
      for(const item of outstanding.values()){
        if(!item.path?.live||item.path.dc.readyState!=='open'||performance.now()-item.at>1800)dispatch(item)
      }
      while(!stopped&&next<total&&next<first+blockWindow){
        const end=Math.min(total,first+blockWindow)
        const bytes=new Uint8Array(await job.file.slice(next*payloadSize,end*payloadSize).arrayBuffer())
        if(stopped)return
        if(bytes.length!==Math.min(job.size,end*payloadSize)-next*payloadSize)throw Error()
        for(let offset=0;next<end;next++,offset+=payloadSize){
          const part=bytes.subarray(offset,offset+payloadSize)
          const frame=new Uint8Array(8+part.length)
          const header=new DataView(frame.buffer)
          header.setUint32(0,job.token)
          header.setUint32(4,next)
          frame.set(part,8)
          const item={frame}
          outstanding.set(next,item)
          dispatch(item)
        }
      }
    }catch{if(!stopped)failed()}finally{reading=false}
  }
  link.onpaths=pump
  return {close,pump,ack(n){
    if(stopped||!Number.isSafeInteger(n)||n<=first||n>next)return
    while(first<n)outstanding.delete(first++)
    job.bytes=Math.min(first*payloadSize,job.size)
    complete(first===total)
    if(first<total)pump()
  }}
}

function stripedReceive(job,data){
  if(!job.sink||job.ending||data.byteLength<9)return
  const header=new DataView(data)
  if(header.getUint32(0)!==job.token)return
  const i=header.getUint32(4)
  if(i<job.next||job.parts.has(i))return
  if(i>=job.next+blockWindow||data.byteLength-8!==Math.min(payloadSize,job.size-i*payloadSize))throw Error()
  job.parts.set(i,new Uint8Array(data,8))
  if(job.writing||!job.parts.has(job.next))return
  job.writing=true
  job.queue=job.queue.then(async()=>{
    while(job===downloadJob&&job.parts.has(job.next)){
      const part=job.parts.get(job.next)
      await job.sink.write(part)
      if(job!==downloadJob)return
      job.parts.delete(job.next++)
      job.bytes=job.sink.bytes
      watchWeb(job)
      if(job.meter)showMeter(job.meter,job)
      if(job.next%4===0||job.bytes===job.size)command('written',{token:job.token,n:job.next})
    }
    job.writing=false
  }).catch(()=>{if(job===downloadJob)clearDownload(tr('文件写入失败'))})
}
