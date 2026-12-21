const $ = id => document.getElementById(id)
const lines = {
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
    details.append(name, element('small', source + ' · ' + bytes(file.size) + (computer && file.done ? tr(' · 已传输') : '')))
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
    }
    list.append(row)
  }
}
function progress(el, title, file) {
  const bar = document.createElement('progress')
  bar.max = file.size || 1
  bar.value = file.bytes
  el.append(element('small', title + ' · ' + file.name + ' · ' + bytes(file.bytes)), bar)
}
