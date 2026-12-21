import { confirmDisconnect } from '../components/Modal'
import { tr } from '../i18n'
import { $, connectionLog, phase } from '../shared/ui'
import { textUploads, receiveControl, stopTransfers, type LocalChannel } from '../transfer/session'
import { progress } from '../transfer/Files'
import { invitation } from './invitation'

export function connectLocal(key = invitation.slice(4), manual = false) {
  const controller = new AbortController()
  // Keep the one-use re-pairing credential in this page only.
  document.querySelector<HTMLElement>('.homeLink')?.remove()
  document.querySelector('header .brand')?.removeAttribute('href')
  let token = key
  let reconnect = ''
  let failures = 0
  let resuming = false
  const go = $('go')
  go.disabled = true
  go.hidden = true
  go.onclick = null
  if (manual) {
    $('title').textContent = tr('正在连接')
    $('message').textContent = tr('正在建立端到端连接…')
  }
  let paired = false
  let timer: number | undefined
  let previous = ''
  let lastPhase = ''
  connectionLog.begin(manual)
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
    if (!response.ok) throw response
    return response
  }
  function idle(retry?: () => void) {
    stopTransfers()
    previous = ''
    lastPhase = ''
    phase({ phase: 'idle' })
    $('title').textContent = tr('连接已结束')
    $('message').textContent = tr(retry ? '连接已结束，请重新配对。' : '请扫描对方最新的 Portal 二维码。')
    $('copyLog').hidden = false
    go.hidden = go.disabled = !retry
    go.textContent = tr('重新连接')
    go.onclick = retry ? () => {
      go.disabled = true
      $('title').textContent = tr('正在连接')
      retry()
    } : null
  }
  function end(notify = true) {
    if (controller.signal.aborted) return
    controller.abort()
    clearTimeout(timer)
    if (paired && notify)
      void fetch('/portal/end', {
        method: 'POST',
        keepalive: true,
        redirect: 'error',
        headers: { 'X-Portal': token },
      }).catch(() => {})
    idle(reconnect ? () => connectLocal(reconnect, true) : undefined)
  }
  const dc: LocalChannel = {
    readyState: 'open',
    async download(id, request) {
      const response = await post('download', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'download', id, request, named: true }),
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
        if (textUploads.has(file)) xhr.setRequestHeader('X-Portal-Text', '1')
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
      const { files, starts, reconnect: ticket, ...state } = await (await post('state')).json()
      if (controller.signal.aborted) return
      failures = 0
      resuming = false
      if (ticket) reconnect = ticket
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
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof Response && [403, 410].includes(error.status)) {
        end(false)
        if (resuming && reconnect) connectLocal(reconnect, true)
      } else if (++failures <= 3) {
        // A dropped poll is not a disconnect. Keep the session and its files.
        timer = window.setTimeout(poll, 400 * failures)
      } else {
        idle(() => {
          failures = 0
          resuming = true
          void poll()
        })
      }
    }
  }
  $('cancel').onclick = () => end()
  $('end').onclick = () => {
    confirmDisconnect(() => end())
  }
  window.addEventListener('pagehide', () => end(), { once: true, signal: controller.signal })
  if (!/^lan-[0-9a-f]{64}$/.test(invitation)) return end()
  async function join(attempt = 0): Promise<void> {
    try {
      const { session, sendOnly } = await (await post('join')).json()
      if (controller.signal.aborted) return
      token = session
      dc.sendOnly = sendOnly
      paired = true
      await poll()
    } catch (error) {
      if (controller.signal.aborted) return
      // Allow the server to retire the old session and honor its pairing cooldown.
      if (error instanceof Response && (error.status === 429 ||
          (manual && error.status === 409 && attempt < 2)) && attempt < 8) {
        timer = window.setTimeout(() => void join(attempt + 1), 450)
        return
      }
      if (!(error instanceof Response) || error.status >= 500 || error.status === 429)
        reconnect = key
      end(false)
    }
  }
  void join()
}
