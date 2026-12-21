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
  const picker=document.createElement('select')
  picker.className='language'
  picker.setAttribute('aria-label',translate('语言'))
  codes.forEach((c,i)=>picker.add(new Option(names[i],c,false,c===code)))
  picker.onchange=()=>{
    try {localStorage.setItem('portal.language',picker.value)}catch{picker.value=code;return}
    location.reload()
  }
  document.querySelector('footer').append(picker)
  return translate
})()
