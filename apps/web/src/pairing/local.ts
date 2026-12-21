import { tr } from '../i18n'
import { $, connectionLog, phase } from '../shared/ui'
import { receiveControl, stopTransfers, type LocalChannel } from '../transfer/session'
import { progress } from '../transfer/Files'
import { invitation } from './invitation'

export function connectLocal() {
  const controller = new AbortController()
  // An offline host has no public home route. A new session needs a fresh scan.
  document.querySelector<HTMLElement>('.homeLink')?.remove()
  document.querySelector('header .brand')?.removeAttribute('href')
  let token = invitation.slice(4)
  let paired = false
  let timer: number | undefined
  let previous = ''
  let lastPhase = ''
  connectionLog.begin(false)
  connectionLog.note('LAN HTTP')
  async function post(op: string, init: RequestInit = {}) {
    const response = await fetch('/portal/' + op, {
      ...init,
      method: 'POST',
      mode: 'same-origin',
      redirect: 'error',
      signal: controller.signal,
      headers: { ...init.headers, 'X-Portal': token },
    })
    if (!response.ok) throw Error(tr('传输中断'))
    return response
  }
  function end() {
    if (controller.signal.aborted) return
    controller.abort()
    clearTimeout(timer)
    if (paired)
      void fetch('/portal/end', {
        method: 'POST',
        keepalive: true,
        redirect: 'error',
        headers: { 'X-Portal': token },
      }).catch(() => {})
    stopTransfers()
    phase({ phase: 'idle' })
    $('title').textContent = tr('连接已结束')
    $('message').textContent = tr('请扫描对方最新的 Portal 二维码。')
    $('copyLog').hidden = false
    $('go').hidden = true
  }
  const dc: LocalChannel = {
    readyState: 'open',
    async download(id, request) {
      const response = await post('download', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'download', id, request }),
      })
      const event = await response.json()
      if (!controller.signal.aborted) receiveControl(dc, event, [location.hostname])
    },
    upload(file, position) {
      return new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', '/portal/upload')
        xhr.setRequestHeader('X-Portal', token)
        xhr.setRequestHeader('X-Name', encodeURIComponent(file.name))
        xhr.setRequestHeader('X-Size', String(file.size))
        const abort = () => xhr.abort()
        controller.signal.addEventListener('abort', abort, { once: true })
        xhr.onloadend = () => {
          controller.signal.removeEventListener('abort', abort)
          if (xhr.status === 204) resolve()
          else reject(Error(tr('读取或发送文件失败')))
        }
        xhr.upload.onprogress = (e) =>
          progress(position, { name: file.name, size: file.size, bytes: e.loaded })
        progress(position, { name: file.name, size: file.size, bytes: 0 })
        xhr.send(file)
      })
    },
  }
  async function poll() {
    try {
      const { files, starts, ...state } = await (await post('state')).json()
      if (controller.signal.aborted) return
      if (state.phase !== lastPhase) connectionLog.note('pairing ' + (lastPhase = state.phase))
      receiveControl(
        dc,
        { ...state, op: 'state', http: true, downloadEvents: true, sendOnly: dc.sendOnly },
        [location.hostname],
      )
      const key = JSON.stringify(files)
      if (key !== previous) {
        previous = key
        receiveControl(dc, { op: 'list', count: files.length }, null)
        if (files.length) receiveControl(dc, { op: 'items', items: files }, null)
      }
      for (const request of starts ?? []) receiveControl(dc, { op: 'downloadStarted', request }, null)
      timer = window.setTimeout(poll, 350)
    } catch {
      end()
    }
  }
  $('cancel').onclick = end
  $('end').onclick = () => {
    if (confirm(tr('断开后共享文件夹会清空。确定断开？'))) end()
  }
  window.addEventListener('pagehide', end, { once: true })
  if (!/^lan-[0-9a-f]{64}$/.test(invitation)) return end()
  post('join')
    .then((r) => r.json())
    .then(({ session, sendOnly }) => {
      token = session
      dc.sendOnly = sendOnly
      paired = true
      return poll()
    })
    .catch(end)
}
