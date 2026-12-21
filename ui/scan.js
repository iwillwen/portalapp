// Camera frames and photos stay on the device. Only follow validated Portal invitations.
(()=>{
  const dialog=$('scanner'), video=$('preview'), hint=$('scanHint')
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  let generation=0, timer, stream,decoder
  const current=id=>dialog.open&&generation===id
  function release(){
    generation++
    clearTimeout(timer)
    stream?.getTracks().forEach(t=>t.stop())
    stream=null
    video.srcObject=null
    canvas.width=canvas.height=0
  }
  function close(){
    release()
    dialog.close()
  }
  function join(text){
    let url
    try{
      url=new URL(text)
      const root=new URL('s/',location.href)
      if(url.origin!==root.origin||url.username||url.password||url.search||
        !url.pathname.startsWith(root.pathname)||!(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/).test(url.pathname.slice(root.pathname.length)))throw Error()
      const [offer,code,...extra]=url.hash.slice(1).split('!')
      const {native}=Pair.unpack(offer,'offer')
      if(extra.length||(native?code!==undefined:!code||!/^[A-Z2-9]{8}(?:[A-Z2-9]{4})?$/.test(code)))throw Error()
      if(code&&code===$('code').textContent.replaceAll(' ','')){
        hint.textContent=tr('这是本机的二维码，请扫描另一台设备。')
        return
      }
    }catch{
      hint.textContent=tr('请使用本站生成的 Portal 连接二维码。')
      return
    }
    close()
    stop()
    location.assign(url.href)
  }
  async function read(source,w,h,limit,id){
    decoder??=(await import('./decoder.js')).default
    if(!current(id))return
    const scale=Math.min(1,limit/Math.max(w,h))
    canvas.width=Math.max(1,Math.round(w*scale))
    canvas.height=Math.max(1,Math.round(h*scale))
    ctx.drawImage(source,0,0,canvas.width,canvas.height)
    const frame=ctx.getImageData(0,0,canvas.width,canvas.height)
    const code=decoder(frame.data,frame.width,frame.height,{inversionAttempts:'attemptBoth'})
    if(code)join(code.data)
    else if(source!==video)hint.textContent=tr('未识别到二维码，请选择更清晰的图片。')
  }
  async function camera(){
    release()
    const id=generation
    hint.textContent=tr('请允许相机访问，或从相册选择图片。')
    try{
      const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280}},audio:false})
      if(!current(id)){media.getTracks().forEach(t=>t.stop());return}
      stream=media
      video.srcObject=media
      await video.play()
      if(!current(id))return
      hint.textContent=tr('将对方的二维码放入框内')
      async function frame(){
        if(!current(id))return
        try{
          if(video.readyState>=2)await read(video,video.videoWidth,video.videoHeight,900,id)
          if(current(id))timer=setTimeout(frame,200)
        }catch{
          if(current(id)){release();hint.textContent=tr('无法识别画面，请尝试从相册选择。')}
        }
      }
      frame()
    }catch{
      if(current(id)){
        release()
        hint.textContent=tr('相机不可用，请检查相机权限，或从相册选择图片。')
      }
    }
  }
  $('scanOpen').onclick=()=>{
    dialog.showModal()
    camera()
  }
  $('scanClose').onclick=close
  dialog.onclose=()=>{if(!dialog.open)release()}
  $('choosePhoto').onclick=()=>$('photo').click()
  $('photo').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file||!dialog.open)return
    release()
    const id=generation
    hint.textContent=tr('正在识别…')
    let image
    try{
      image=await createImageBitmap(file)
      await read(image,image.width,image.height,1800,id)
    }catch{
      if(current(id))hint.textContent=tr('图片无法识别，请选择二维码截图。')
    }finally{image?.close()}
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden&&dialog.open)release()
    else if(dialog.open&&!stream)camera()
  })
  window.addEventListener('pagehide',close)
})()
