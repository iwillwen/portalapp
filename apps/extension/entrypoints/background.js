export default defineBackground(() => {
  const store = chrome.storage.session
  const popup = chrome.runtime.getURL('popup.html')
  const home = popup + '?window=1'
  const zh = chrome.i18n.getUILanguage().startsWith('zh')
  const menus = {
    selection: zh ? '用 Portal 发送选中文字' : 'Send selection with Portal',
    link: zh ? '用 Portal 发送链接' : 'Send link with Portal',
    page: zh ? '用 Portal 发送当前网址' : 'Send page with Portal'
  }
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      for (const [id,title] of Object.entries(menus))
        chrome.contextMenus.create({id,title,contexts:[id],documentUrlPatterns:['http://*/*','https://*/*']})
    })
  })

  // Serialize simultaneous clicks and keep drafts scoped to the window we own.
  let pending = Promise.resolve()
  function enqueue(task) {
    pending = pending.then(task).catch(error => console.error(error.message))
  }
  async function detach() {
    const {id} = await store.get('id')
    const tab = id && await chrome.tabs.get(id).catch(() => null)
    if (tab?.url === home) {
      await chrome.windows.update(tab.windowId,{focused:true})
      await chrome.tabs.update(id,{active:true})
    } else {
      const win = await chrome.windows.create({type:'popup',url:home,width:440,height:700})
      await store.set({id:win.tabs[0].id})
    }
  }
  chrome.contextMenus.onClicked.addListener(info => {
    const text = {selection:info.selectionText,page:info.pageUrl,link:info.linkUrl}[info.menuItemId]
    if (!text?.trim() || (info.menuItemId !== 'selection' && !/^https?:\/\//i.test(text))) return
    enqueue(async()=>{
      const {drafts=[]}=await store.get('drafts')
      drafts.push({key:crypto.randomUUID(),text})
      await store.set({drafts})
      try { await chrome.action.openPopup() }
      catch { await chrome.action.setBadgeText({text:String(drafts.length)}) }
    })
  })
  chrome.tabs.onRemoved.addListener(id => enqueue(async () => {
    if ((await store.get('id')).id === id) await store.remove('id')
  }))
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if (sender.url===chrome.runtime.getURL('offscreen.html')) {
      if (msg.url || msg.downloadId !== undefined) {
        async function download() {
          if (msg.url) {
            if (!msg.url.startsWith('blob:'+chrome.runtime.getURL(''))) throw Error('Invalid file URL')
            const filename = msg.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+|[. ]+$/g,'') || 'Portal'
            const id = await chrome.downloads.download({url:msg.url,filename,conflictAction:'uniquify'})
            return {id}
          }
          const [item] = await chrome.downloads.search({id:msg.downloadId})
          return {state:item?.state,error:item?.error}
        }
        download().then(reply,e=>reply({error:e.message}))
        return true
      }
      chrome.action.setBadgeText({text:msg.badge})
      return
    }
    if(sender.url!==home && sender.url!==popup)return
    enqueue(async()=>{
      try {
        if(msg.detach) await detach()
        else if(msg.remove){
          const {drafts=[]}=await store.get('drafts')
          await store.set({drafts:drafts.filter(d=>d.key!==msg.remove)})
        }else if(msg.stop){
          if(await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument()
          await store.remove(['drafts','input'])
          await chrome.action.setBadgeText({text:''})
        }else if(!await chrome.offscreen.hasDocument()){
          await chrome.offscreen.createDocument({url:'offscreen.html',reasons:['WEB_RTC'],justification:'Keep the paired WebRTC session and transfers alive while the Portal window is closed.'})
        }
        reply(true)
      }catch(e){reply(false)}
    })
    return true
  })
})
