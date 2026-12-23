import '../../web/src/styles/base.css'
import '../../web/src/styles/dark.css'
import '../../web/src/styles/support.css'
import './popup.css'
import kofiIcon from '../../web/assets/kofi.png'
import { bindTooltips } from '../../web/src/shared/tooltip'
const $=id=>document.getElementById(id)
const t=(cn,en)=>navigator.language.startsWith('zh')?cn:en
const bus=new BroadcastChannel('portal')
const post=(op,data={})=>bus.postMessage({op,...data})
const worker=msg=>chrome.runtime.sendMessage(msg)
const labels={
  starting:t('准备连接…','Starting…'), connecting:t('等待扫码','Waiting for scan'),
  pending:t('核对配对码','Verify code'),ready:t('已连接','Connected'),closed:t('已断开','Disconnected')
}
const detached=location.search==='?window=1'
document.body.classList.toggle('detached',detached)
$('detach').hidden=detached
$('support').querySelector('img').src=kofiIcon
$('support').ariaLabel=t('请我喝杯奶茶','Buy me a milk tea')
bindTooltips(document.querySelector('.portal-tooltip'))
$('detach').dataset.tooltip=''
$('detach').ariaLabel=t('在独立窗口打开','Open in separate window')
$('detach').onclick=async()=>{
  await worker({detach:true})
  window.close()
}
let state={},draft,signature
$('title').textContent=t('连接另一台设备','Connect a device')
$('folder').textContent=t('共享文件','Shared files')
$('idLabel').textContent=t('连接 ID','Connection ID')
function updateTime(){
  const seconds=Math.max(0,Math.ceil(((state.invite?.expiresAt||0)-Date.now())/1000))
  $('time').textContent=seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):''
}
setInterval(updateTime,1000)
function size(bytes){
  const i=Math.min(4,Math.floor(Math.log2(Math.max(1,bytes))/10))
  return Number((bytes/1024**i).toFixed(1))+' '+['B','KB','MB','GB','TB'][i]
}
$('allow').textContent=t('确认连接','Connect')
$('copy').textContent=t('复制连接地址','Copy invitation')
$('pick').textContent=t('选择文件','Choose files')
$('send').textContent=t('发送文本','Send text')
$('text').placeholder=t('输入或粘贴文字','Type or paste text')
$('clear').textContent=t('清除','Clear')
$('note').textContent=t('关窗后继续传输。退出浏览器将断开连接。','Transfers continue with this window closed. Keep the browser running.')
function compose(){
  $('compose').hidden=!draft&&state.phase!=='ready'
  const bytes=new TextEncoder().encode($('text').value).length
  $('limit').textContent=bytes+' / 4096 B'
  $('limit').classList.toggle('over',bytes>4096)
  $('send').disabled=bytes>4096||state.phase!=='ready'||!$('text').value.trim()
}
let generation=0
async function next(){
  const token=++generation
  const {input,drafts=[]}=await chrome.storage.session.get(['input','drafts'])
  if(token!==generation)return
  draft=drafts[0]
  const value=input??draft?.text??''
  if($('text').value!==value)$('text').value=value
  compose()
}
chrome.storage.onChanged.addListener(changes=>{
  if(changes.input||changes.drafts)next()
})
$('clear').onclick=async()=>{
  if(draft)await worker({remove:draft.key})
  await chrome.storage.session.remove('input')
  next()
}
$('text').oninput=()=>{
  generation++
  chrome.storage.session.set({input:$('text').value})
  compose()
}
$('send').onclick=()=>{
  post('text',{text:$('text').value})
}
$('pick').onclick=()=>$('picker').click()
$('picker').onchange=e=>{
  post('share',{files:[...e.target.files]})
  e.target.value=''
}
$('copy').onclick=async()=>{
  await navigator.clipboard.writeText(state.invite.url)
  $('copy').textContent=t('已复制','Copied')
}
$('allow').onclick=()=>post('allow',{code:state.code})
$('stop').onclick=async()=>{
  if(!await worker({stop:true}))return
  bus.postMessage({op:'ended'})
  if(state.phase==='closed')location.reload()
  else window.close()
}
function row(f){
  const div=document.createElement('div'),name=document.createElement('span'),button=document.createElement('button')
  div.className='row'
  const own=f.source==='local'
  const icon=document.createElement('i')
  icon.textContent=own?'↑':'↓'
  div.classList.toggle('incoming',!own)
  div.append(icon)
  const meta=document.createElement('small')
  meta.textContent=(own?t('我发送的','Sent'):t('对方分享','Received'))+' · '+size(f.size)
  name.textContent=f.name
  name.title=f.name
  name.append(meta)
  button.textContent=own?t('撤下','Remove'):t('保存','Save')
  button.disabled=!own&&!!state.saving
  button.className=own?'text':'save'
  button.onclick=async()=>{
    if(own)return post('remove',{id:f.id})
    button.disabled=true
    post('save',{id:f.id})
  }
  if(state.saving===f.id)button.textContent=t('保存中…','Saving…')
  if(state.saved===f.id)button.textContent=t('已保存','Saved')
  if(f.text){
    name.textContent=f.text
    name.title=f.text
    name.append(meta)
    const copy=document.createElement('button')
    copy.className='save'
    copy.textContent=t('复制','Copy')
    copy.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(f.text)
        copy.textContent=t('已复制','Copied')
      }catch{ $('err').textContent=t('无法复制，请手动选择文字','Select the text to copy manually') }
    }
    name.className='snippet'
    div.append(name,copy)
    if(own)div.append(button)
    return div
  }
  div.append(name,button)
  return div
}
bus.onmessage=({data:s})=>{
  if(s.op==='ended')return window.close()
  if(s.op==='textSent' && $('text').value===s.text && document.hasFocus())$('clear').click()
  if(!s.phase)return
  clearInterval(timer)
  state=s
  const {phase,invite,files}=s
  $('state').classList.toggle('online',phase==='ready')
  $('state').textContent=labels[phase]
  $('stop').textContent=phase==='closed'?t('重新连接','Retry'):t('结束会话','End session')
  $('pair').hidden=phase==='ready'
  $('title').textContent=({pending:t('核对配对码','Verify pairing code'),closed:t('连接已结束','Session ended'),starting:labels.starting})[phase]||t('连接另一台设备','Connect a device')
  $('idLabel').hidden=!invite
  $('summary').textContent=files.length?files.length+t(' 个文件',' files')+' · '+size(files.reduce((n,f)=>n+f.size,0)):t('选择文件，或拖放到这里','Choose files or drop them here')
  updateTime()
  $('allow').hidden=phase!=='pending'
  $('copy').hidden=!invite
  if($('qr').dataset.id!==invite?.id){$('qr').innerHTML=invite?.qr||'';$('qr').dataset.id=invite?.id||''}
  $('code').textContent=invite?.id||s.code||''
  $('hint').hidden=!invite&&phase!=='pending'
  $('hint').textContent=invite?t('用另一台设备扫码或输入连接 ID','Scan or enter this ID on another device'):t('请确认两端配对码一致','Check the code on both devices')
  $('stop').disabled=!!s.saving
  $('room').hidden=phase!=='ready'
  $('err').textContent=s.error
  $('progress').textContent=s.progress
  const key=JSON.stringify([files,s.saving,s.saved])
  if(signature!==key)$('files').replaceChildren(...files.map(row))
  signature=key
  compose()
}
document.addEventListener('dragover',e=>e.preventDefault())
document.addEventListener('paste',e=>{
  const data=e.clipboardData
  if(!data||e.defaultPrevented||state.phase!=='ready')return
  const field=$('text')
  if(data.files.length){
    e.preventDefault()
    post('share',{files:[...data.files]})
  }else if(!e.target.isContentEditable&&!e.target.closest?.('input, textarea, select')){
    const text=data.getData('text/plain')
    if(!text.trim())return
    e.preventDefault()
    field.focus()
    field.setRangeText(text,field.value.length,field.value.length,'end')
    field.dispatchEvent(new Event('input'))
  }
})
document.addEventListener('drop',e=>{
  e.preventDefault()
  if(state.phase==='ready'&&e.dataTransfer.files.length)post('share',{files:[...e.dataTransfer.files]})
})
const timer=setInterval(()=>post('sync'),500)
$('state').textContent=labels.starting
next()
worker({start:true}).then(ok=>{
  if(ok)post('sync')
  else {clearInterval(timer);$('err').textContent=t('后台连接启动失败，请重试','Could not start background session. Retry.');$('stop').textContent='Retry';$('stop').onclick=()=>location.reload()}
})
