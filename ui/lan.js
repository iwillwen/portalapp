// Accept only the private host from the scanned invitation.
let lanHosts, directTimer, directId, directArchive
function lanUrl(value) {
  const url = new URL(value)
  if (url.protocol!=='http:' || !lanHosts?.includes(url.hostname) || !url.port ||
      url.username || url.password || url.search || url.hash ||
      !/^\/f\/[a-f0-9]{64}$/.test(url.pathname)) throw Error(tr('无效的设备地址'))
  return url.href
}
function clearDirect() {
  clearTimeout(directTimer)
  directId=undefined
  $('direct').removeAttribute('href')
  $('linkHelp').hidden=true
}
function updateDirect() {
  if (directId && (directId==='all' ? directArchive!==archiveKey() : !list.some(f=>f.id===directId))) clearDirect()
}
$('copyDirect').onclick=async()=>{
  try {
    await navigator.clipboard.writeText($('direct').href)
    toast(tr('已复制，仅限本机本次连接使用。'))
  } catch { toast(tr('请长按「直接下载」复制链接。')) }
}
// Only close an untouched window opened by this click. A browser download
// manager or a tab the user navigated elsewhere never belongs to Portal.
let downloadEvents=false
function closeDownloadTab(job){
  const tab=job.tab
  if(!tab)return
  try{
    if(tab!==window&&!tab.closed&&tab.document===job.doc)tab.close()
  }catch{}
  job.tab=job.doc=null
}
function startDownloadTab(job){
  if(!downloadEvents)return
  // Safari handles attachment responses in the current tab.
  if(/AppleWebKit/i.test(navigator.userAgent)&&!/Chrome\/|Chromium\/|Android/i.test(navigator.userAgent)){
    job.sameTab=true
    return
  }
  try{
    const tab=window.open('about:blank','_blank')
    if(!tab||tab===window||tab.closed)return
    job.tab=tab
    const doc=job.doc=tab.document
    tab.opener=null
    doc.title=tr('Portal · 准备下载')
    const viewport=doc.createElement('meta')
    viewport.name='viewport'
    viewport.content='width=device-width, initial-scale=1'
    const style=doc.createElement('link')
    style.rel='stylesheet'
    style.href=new URL('../style.css',location.href).href
    doc.head.append(viewport,style)
    doc.documentElement.lang=document.documentElement.lang
    doc.body.className='mobile'
    const main=doc.createElement('main')
    const card=doc.createElement('section')
    card.className='center'
    const logo=doc.createElement('span')
    logo.className='logo'
    const title=doc.createElement('h1')
    title.textContent=tr('正在准备下载…')
    const note=doc.createElement('p')
    note.textContent=tr('下载开始后，此页会自动关闭。')
    const back=doc.createElement('button')
    back.textContent=tr('返回共享文件夹')
    back.onclick=()=>{if(downloadJob===job)clearDownload();else closeDownloadTab(job)}
    card.append(logo,title,note,back)
    main.append(card)
    doc.body.append(main)
  }catch{closeDownloadTab(job)}
}
function downloadStarted(event){
  const job=downloadJob
  if(!job?.navigating||event.request!==job.request)return
  connectionLog.note('HTTP download started')
  clearDownload()
}

function lanDownload(event) {
  const job=downloadJob
  if(!job || job.web || job.id!==event.id || (event.request && event.request!==job.request))return
  try{
    const url=lanUrl(event.url)
    if(job.id==='all'?job.archive!==archiveKey():!list.some(f=>f.id===job.id&&f.source==='computer'))throw Error()
    directId=job.id
    directArchive=job.archive
    $('direct').href=url
    $('linkHelp').hidden=false
    directTimer=setTimeout(clearDirect,180000)
    connectionLog.note('native download requested')
    if(job.tab?.closed)return clearDownload(tr('请点「直接下载」继续。'))
    if((job.sameTab || (job.tab && job.doc===job.tab.document)) && event.request===job.request){
      let link=$('direct')
      if(!job.sameTab){
        link=job.doc.createElement('a')
        link.href=url
        link.rel='noreferrer'
        link.textContent=tr('未开始？点击重试')
        job.doc.querySelector('p').after(link)
      }
      job.navigating=true
      clearTimeout(job.timer)
      job.timer=setTimeout(()=>{
        if(downloadJob===job)clearDownload(tr('未收到下载确认，请用「直接下载」重试。'))
      },30000)
      link.click()
      return
    }
    clearDownload()
    $('direct').click()
  }catch{clearDownload(tr('无效的下载地址，请重新连接。'))}
}
