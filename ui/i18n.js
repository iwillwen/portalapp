// The server prepends the same catalog as the desktop app.
const tr = (() => {
  const codes = ['zh-CN','zh-TW','en','ja','ko']
  const names = ['简体中文','繁體中文','English','日本語','한국어']
  const locale = navigator.language.toLowerCase()
  let code = locale.startsWith('zh') ? (/-((hant)|(tw)|(hk)|(mo))\b/.test(locale)?'zh-TW':'zh-CN') : locale.split('-')[0]
  try { code = localStorage.getItem('portal.language') || code } catch {}
  if (!codes.includes(code)) code='en'
  document.documentElement.lang=code
  const index = codes.indexOf(code)-1
  const translate = key => catalog[key]?.[index] ?? key
  // Run once before creating any user-supplied filenames or device names.
  const walk = document.createTreeWalker(document.documentElement,NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const node=walk.currentNode, key=node.data.trim()
    if(key && Object.hasOwn(catalog,key)) node.data=node.data.replace(key,translate(key))
  }
  for(const attr of ['aria-label','placeholder','title']) {
    for(const el of document.querySelectorAll('['+attr+']')) el.setAttribute(attr,translate(el.getAttribute(attr)))
  }
  const host=document.createElement('span')
  host.className='language-host'
  document.querySelector('footer').append(host)
  async function loadMenu(){
    let menu
    try { menu=await import('./language.js') }
    catch {
      // WebKit can cancel an in-flight import when a page reloads.
      if(document.visibilityState==='hidden')return
      menu=await import('./language.js?retry')
    }
    menu.mount(host,{codes,names,code,label:translate('语言')})
  }
  loadMenu().catch(error=>console.warn('Language menu unavailable',error))
  return translate
})()
