import { textPanel, textBytes } from './Text'
import { keepAwake, resetWakeLock } from './wake'
import { confirmDisconnect, closeModal } from '../components/Modal'
import { tr } from '../i18n'
import { $, connectionLog, toast, phase } from '../shared/ui'
import { bytes } from '../shared/format'
import { renderFolder, progress } from './Files'
import {
  clearDirect,
  updateDirect,
  directId,
  downloadEvents,
  nativeSession,
  downloadStarted,
  lanDownload,
} from './http'
import { keepSaved, openSink, writeFailure, discardSaved, shareSaved, savedFile, usesPicker } from './save'
import { rangeSize, payloadSize } from '@sdk/ranges'
import {
  rangeReceive,
  rangeSend,
  stripedReceive,
  stripedSend,
  canBufferRanges,
  peerTransport,
  parallelThreshold,
} from './parallel'
import type { SharedFile } from './Files'
import type { Lane, Transport } from './parallel'
import type { HttpJob } from './http'
type Meter = {
  bytes: number
  size: number
  meter?: HTMLElement
  sample?: { time: number; bytes: number }
  logStep?: number
  rate?: string
  web?: boolean
  info?: SharedFile
}
type Upload = {
  size: number
  confirmed: number
  blocks: number
  started?: boolean
  report: (bytes: number) => void
  grant: (n: number) => void
  fail: (message: string) => void
  done: () => void
}
export type Outgoing = Meter & {
  file: File
  info: SharedFile
  id: string
  pos: number
  credit: number
  token: number
  receipt: boolean
  busy?: boolean
  ending?: boolean
  timer?: ReturnType<typeof setTimeout>
  stripes?: { close(): void; pump(): void; ack?(n: number): void }
}
type NativeEvent =
  | {
      op: 'state'
      downloadEvents?: boolean
      http: boolean
      sendOnly?: boolean
      phase: string
      receiving?: Meter
      sending?: Meter & { name: string; id?: string }
    }
  | { op: 'list'; count: number }
  | { op: 'items'; items: SharedFile[] }
  | { op: 'downloadStarted'; request: string }
  | { op: 'downloadUrl'; id: string; url: string; request?: string }
  | { op: 'uploadCredit'; n: number }
  | { op: 'uploaded' }
  | { op: 'uploadError' | 'downloadError'; error: string }

export interface LocalChannel {
  readyState: 'open'
  sendOnly?: boolean
  upload(file: File, position: string): Promise<void>
  download(id: string, request?: string): Promise<void>
}
export let channel: RTCDataChannel | Transport | LocalChannel | undefined
let uploadJob: Upload | undefined,
  count = 0,
  active = false
export let downloadJob: HttpJob | Incoming | undefined
export let list: SharedFile[] = []
document.querySelector<HTMLAnchorElement>('header .brand')!.addEventListener('click', (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (!active) return
  event.preventDefault()
  const href = (event.currentTarget as HTMLAnchorElement).href
  confirmDisconnect(() => location.assign(href))
})
export function command(op: string, fields = {}) {
  if (channel?.readyState !== 'open' || !('send' in channel)) throw Error(tr('已断开连接'))
  channel.send(JSON.stringify({ op, ...fields }))
}
export function stopTransfers() {
  textPanel(null)
  resetWakeLock()
  closeModal()
  hideDrop()
  peerFolder?.release()
  peerFolder = undefined
  list = []
  renderFolder([], download)
  nativeSession()
  clearDirect()
  channel = undefined
  active = false
  httpProgress = undefined
  queued.clear()
  discardSaved()
  uploadJob?.fail(tr('传输中断'))
  clearDownload(tr('连接已结束'))
  progress()
  if ($('copyTransferLog')) $('copyTransferLog').hidden = true
  photoChannel = null
  $('send').disabled = $('sendText').disabled = $('takePhoto').disabled = false
}
const nativeDownload = {}
let httpProgress: (Meter & { id?: string }) | undefined
export function showMeter(
  el: Element | null | undefined,
  file: Meter | null | undefined,
  sending = false,
) {
  if (!(el instanceof HTMLElement)) return
  el.hidden = !file
  if (!file) return
  if (!el.firstChild) {
    const bar = document.createElement('progress')
    bar.setAttribute('aria-label', sending ? tr('发送中') : tr('接收中'))
    el.append(document.createElement('small'), bar)
  }
  const percent = file.size ? Math.min(100, Math.floor((100 * file.bytes) / file.size)) : 0
  const shown = sending ? Math.min(percent, 99) : percent
  let value = shown + '%'
  if (file.web || file.info) {
    const step = Math.floor(percent / 10)
    if (step !== file.logStep) {
      file.logStep = step
      connectionLog.note((sending ? 'tx' : 'rx') + ' progress=' + percent + '% bytes=' + file.bytes)
    }
    const now = performance.now()
    file.sample ??= { time: now, bytes: file.bytes }
    const elapsed = now - file.sample.time
    if (elapsed >= 400) {
      file.rate = bytes(((file.bytes - file.sample.bytes) * 1000) / elapsed) + '/s'
      file.sample = { time: now, bytes: file.bytes }
    }
    if (file.rate) value += ' · ' + file.rate
  }
  if (el.firstChild!.textContent === value) return
  el.firstChild!.textContent = value
  ;(el.lastChild as HTMLProgressElement).value = shown / 100
}
export function buttons() {
  const job = downloadJob
  const current = job?.web ? job : httpProgress
  const zip = $('zip')
  zip.disabled = !!job
  zip.hidden =
    current?.id === 'all' ||
    (list || []).filter((f) => f.source === 'computer').length < 2 ||
    !!peerFolder
  showMeter($('progress'), current?.id === 'all' ? current : null)
  for (const b of $('folder').querySelectorAll('button')) {
    if (b.dataset.folder) {
      const item = savedFile(b.dataset.folder)
      b.hidden = !item || !!item.share
      b.disabled = !!item?.busy
      continue
    }
    const id = b.dataset.file
    if (!id) continue
    const saved = savedFile(id)
    b.disabled = saved ? !!saved.busy : !!job && (!job.web || usesPicker())
    b.hidden = current?.id === id
    b.textContent = tr(saved?.retryBlob ? '备用保存' : saved ? '保存' : queued.has(id) ? '取消排队' : '下载')
    showMeter(b.nextElementSibling, b.hidden ? current : null)
    if (b.hidden && job?.web) job.meter = b.nextElementSibling as HTMLElement
  }
}
export function archiveKey() {
  return list
    .filter((f) => f.source === 'computer')
    .map((f) => f.id)
    .join(',')
}
export function clearDownload(message?: string) {
  const job = downloadJob
  if (!job) return
  clearTimeout(job.timer)
  downloadJob = undefined
  keepAwake(job, false)
  if (job.web) {
    connectionLog.note('rx stopped bytes=' + job.bytes + '/' + job.size)
    job.cancel()
    queueMicrotask(nextDownload)
  }
  if (message) {
    if ($('copyTransferLog') && active) $('copyTransferLog').hidden = false
    toast(message)
  }
  buttons()
}
// Local HTTP pages lack randomUUID. The desktop echoes a 36-character request ID.
function downloadRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(18)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

// One incoming stream per peer. Completed exports remain independent of the queue.
const queued = new Set<string>()
function nextDownload() {
  if (!active || !peerFolder || downloadJob) return
  for (const id of queued) {
    queued.delete(id)
    const file = list.find((f) => f.id === id && f.source === 'computer')
    if (file && !savedFile(id)) return void webDownload(file)
  }
}
function download(id: string, folder = false) {
  if (!active) return
  if (savedFile(id)) return shareSaved(id, folder)
  if (folder) return
  if (downloadJob) {
    if (downloadJob.web && peerFolder && !usesPicker() && downloadJob.id !== id) {
      if (!queued.delete(id)) queued.add(id)
      buttons()
    }
    return
  }
  if (peerFolder) return webDownload(list.find((f) => f.id === id))
  clearDirect()
  const request = downloadEvents ? downloadRequestId() : undefined
  downloadJob = {
    id,
    request,
    archive: archiveKey(),
    timer: setTimeout(() => clearDownload(tr('获取下载链接超时，请重试。')), 15000),
  }
  buttons()
  keepAwake(downloadJob, true)
  connectionLog.note('request download')
  try {
    if (channel && 'download' in channel) {
      const owner = channel
      void owner.download(id, request).catch(() => {
        if (channel === owner) clearDownload(tr('下载中断，请检查源文件并重试'))
      })
    } else command('download', { id, request, named: true })
  } catch {
    clearDownload(tr('连接已结束'))
  }
}
export function receiveControl(
  dc: RTCDataChannel | LocalChannel,
  event: NativeEvent,
  hosts: string[] | null,
) {
  channel = dc
  switch (event.op) {
    case 'state':
      nativeSession(event.http ? (hosts ?? undefined) : undefined, event.downloadEvents === true)
      $('send').hidden = event.sendOnly === true

      if (uploadJob && event.receiving?.size === uploadJob.size) uploadJob.report(event.receiving.bytes)
      active = event.phase === 'ready'
      phase(event)
      if (event.sending) {
        const p = event.sending
        const matches = (list || []).filter(
          (f) => f.source === 'computer' && f.name === p.name && f.size === p.size,
        )
        const id =
          p.id ||
          (directId === 'all' ? 'all' : matches.find((f) => f.id === directId)?.id) ||
          matches[0]?.id ||
          httpProgress?.id ||
          directId
        httpProgress = { ...p, id }
      } else httpProgress = undefined
      keepAwake(nativeDownload, active && !!httpProgress)
      buttons()
      break
    case 'list':
      list = []
      count = event.count
      if (!count) {
        clearDirect()
        renderFolder(list, download, !peerFolder)
      }
      break
    case 'items':
      list.push(...event.items)
      if (list.length === count) {
        renderFolder(list, download, !peerFolder)
        updateDirect()
        buttons()
      }
      break
    case 'downloadStarted':
      downloadStarted(event)
      break
    case 'downloadUrl':
      lanDownload(event)
      break
    case 'uploadCredit':
      uploadJob?.grant(event.n)
      break
    case 'uploaded':
      uploadJob?.done()
      break
    case 'uploadError':
      connectionLog.note('peer upload error')
      uploadJob?.fail(tr(event.error))
      break
    case 'downloadError':
      connectionLog.note('peer download error')
      clearDownload(tr(event.error))
      break
  }
}
$('zip').onclick = () => download('all')
$('send').onclick = () => $('files').click()

export const textUploads = new WeakSet<File>()
function upload(file: File, position: string) {
  return new Promise<void>((resolve, reject) => {
    const dc = channel as RTCDataChannel
    let offset = 0,
      credit = 0,
      running = false,
      finished = false
    const job: Upload = (uploadJob = {
      size: file.size,
      confirmed: -1,
      blocks: 0,
      report(bytes) {
        if (!Number.isSafeInteger(bytes) || bytes <= this.confirmed || bytes > offset) return
        const previous = this.confirmed
        this.confirmed = bytes
        if (
          previous >= 0 &&
          Math.floor((previous * 100) / file.size) === Math.floor((bytes * 100) / file.size)
        )
          return
        progress(position, { name: file.name, size: file.size, bytes })
      },
      fail(message) {
        uploadJob = undefined
        reject(Error(message))
      },
      done() {
        uploadJob = undefined
        resolve()
      },
      grant(n) {
        // The initial grant opens the window. Further grants acknowledge written blocks.
        if (this.started) {
          this.blocks += n
          this.report(Math.min(file.size, this.blocks * 16384))
        }
        this.started = true
        credit += n
        pump()
      },
    })
    dc.bufferedAmountLowThreshold = 256 * 1024
    dc.onbufferedamountlow = () => {
      if (uploadJob === job) pump()
    }
    async function pump() {
      if (running || finished) return
      running = true
      try {
        while (offset < file.size && credit && dc.bufferedAmount < 512 * 1024) {
          const chunk = await file.slice(offset, offset + 16384).arrayBuffer()
          if (uploadJob !== job) return
          if (!chunk.byteLength) throw Error()
          dc.send(chunk)
          credit--
          offset += chunk.byteLength
        }
        if (offset === file.size) {
          finished = true
          command('finish')
        }
      } catch {
        if (uploadJob === job) {
          job.fail(tr('读取或发送文件失败'))
          if (dc.readyState === 'open') command('abortUpload')
        }
      } finally {
        running = false
      }
    }
    job.report(0)
    command('upload', { name: file.name, size: file.size, snippet: textUploads.has(file) || undefined })
  })
}
window.addEventListener('paste', event => {
  const data = event.clipboardData
  if (!data || event.defaultPrevented || !canDrop() || document.querySelector('[role="dialog"]:not([hidden])')) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
  if (data.files.length) {
    event.preventDefault()
    if (Array.from(data.items).some(item => item.webkitGetAsEntry?.()?.isDirectory)) {
      return toast(tr('请拖入文件，暂不支持文件夹'))
    }
    void sendFiles(Array.from(data.files))
  } else {
    const text = data.getData('text/plain')
    if (!text.trim()) return
    event.preventDefault()
    composeText(text)
  }
})
$('sendText').onclick = () => composeText()
function composeText(initial = '') {
  if (!canDrop()) return
  const owner = channel
  textPanel({ initial, send(text) {
    if (!canDrop() || channel !== owner || uploadJob) return false
    const file = new File([text], 'Portal-' + Date.now() + '.txt', { type: 'text/plain' })
    if (peerFolder) {
      // Escaping a command inside the reliable control envelope can expand its byte length.
      const fits = textBytes(JSON.stringify(JSON.stringify(text))) <= 14000
      peerFolder.add([file], fits ? text : undefined)
    } else {
      textUploads.add(file)
      void sendFiles([file])
    }
    return true
  } })
}
let photoChannel: typeof channel | null
$('takePhoto').onclick = () => {
  if (!canDrop()) return
  photoChannel = channel
  $('photo').click()
}
$('photo').oncancel = () => {
  photoChannel = null
}
$('photo').onchange = (event) => {
  const file = (event.target as HTMLInputElement).files?.[0]
  ;(event.target as HTMLInputElement).value = ''
  const owner = photoChannel
  photoChannel = null
  if (file && owner === channel && canDrop()) sendFiles([file])
}
$('files').onchange = (event) => {
  const files = Array.from((event.target as HTMLInputElement).files || [])
  ;(event.target as HTMLInputElement).value = ''
  sendFiles(files)
}

function canDrop() {
  return (
    active &&
    !$('ready').hidden &&
    !$('send').hidden &&
    !$('send').disabled &&
    channel?.readyState === 'open'
  )
}
function hideDrop() {
  $('dropHint').hidden = true
}
function fileDrag(event: DragEvent) {
  return Array.from(event.dataTransfer?.types || []).includes('Files')
}
for (const type of ['dragenter', 'dragover'] as const) {
  window.addEventListener(type, (event) => {
    if (!fileDrag(event)) return
    event.preventDefault()
    const allowed = canDrop()
    event.dataTransfer!.dropEffect = allowed ? 'copy' : 'none'
    $('dropHint').hidden = !allowed
  })
}
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) hideDrop()
})
window.addEventListener('dragend', hideDrop)
window.addEventListener('blur', hideDrop)
window.addEventListener('drop', (event) => {
  hideDrop()
  if (!fileDrag(event)) return
  event.preventDefault()
  if (!canDrop()) return
  const items = Array.from(event.dataTransfer!.items || [])
  if (items.some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
    return toast(tr('请拖入文件，暂不支持文件夹'))
  }
  sendFiles(Array.from(event.dataTransfer!.files))
})

async function sendFiles(files: File[]) {
  const owner = channel
  if (!active || uploadJob || $('send').disabled || !files.length) return
  if (peerFolder) return peerFolder.add(files)
  $('send').disabled = $('sendText').disabled = $('takePhoto').disabled = true
  let count = 0
  keepAwake(files, true)
  try {
    for (const file of files) {
      if (channel !== owner) return
      const position = count + 1 + '/' + files.length
      if (owner && 'upload' in owner) await owner.upload(file, position)
      else await upload(file, position)
      count++
    }
    toast(tr('已添加 ') + count + tr(' 个文件'))
  } catch (e) {
    connectionLog.error('upload', e)
    if (channel === owner)
      toast(
        tr('已添加 ') +
          count +
          tr(' 个。') +
          (e instanceof Error ? e.message : tr('读取或发送文件失败')),
      )
  } finally {
    keepAwake(files, false)
    if (channel === owner) {
      $('send').disabled = $('sendText').disabled = $('takePhoto').disabled = false
      progress()
    }
  }
}

// The browser-to-browser path uses 16 KiB frames and a bounded credit window.
export type Incoming = Meter & {
  web: true
  id: string
  file: import('./Files').SharedFile
  size: number
  bytes: number
  queue: Promise<void>
  credit: number
  cancel(): void
  requested?: boolean
  sink?: Awaited<ReturnType<typeof openSink>>
  token: number
  parts: Map<number, Uint8Array<ArrayBuffer>>
  next: number
  written?: Uint8Array
  writing?: boolean
  ending?: boolean
  timer?: ReturnType<typeof setTimeout>
  ranges: Map<number, { data: Uint8Array<ArrayBuffer>; seen: number; bytes: number }>
}
export async function webDownload(file?: Incoming['file']) {
  if (!file || file.source !== 'computer') return
  if (downloadJob || savedFile(file.id)) return
  connectionLog.note('rx start bytes=' + file.size)
  const job: Incoming = (downloadJob = {
    web: true as const,
    token: 0,
    parts: new Map(),
    ranges: new Map(),
    next: 0,
    id: file.id,
    file,
    size: file.size,
    bytes: 0,
    queue: Promise.resolve(),
    credit: 8,
    cancel(this: Incoming) {
      this.sink?.cancel()
      if (this.requested && channel?.readyState === 'open') command('abortDownload', { id: this.id })
    },
  })
  buttons()
  try {
    if (!channel || !('ranges' in channel)) throw Error(tr('已断开连接'))
    const parallel = channel.ranges && canBufferRanges(file.size)
    const sink = await openSink(file.name, file.size, parallel)
    if (job !== downloadJob) return sink.cancel()
    job.sink = sink
    keepAwake(job, true)
    if (channel.enabled && file.size > 0 && file.size <= payloadSize * 0xffffffff) {
      job.token = channel.token()
      if (parallel && sink.randomAccess) {
        job.written = new Uint8Array(Math.ceil(file.size / (rangeSize * 8)))
      }
    }
    command('download', { id: file.id, receipt: true, token: job.token, ranges: !!job.written })
    connectionLog.note(
      'rx request ranges=' + !!job.written + ' paths=' + channel.paths(file.size).length,
    )
    job.requested = true
    watchWeb(job)
  } catch (e) {
    const cancelled = e instanceof Error && e.name === 'AbortError'
    if (!cancelled) connectionLog.error('rx setup', e)
    if (job === downloadJob)
      clearDownload(cancelled ? '' : (e instanceof Error && e.message) || tr('文件写入失败'))
  }
}
export function watchWeb(job: Incoming) {
  clearTimeout(job.timer)
  job.timer = setTimeout(() => {
    if (job === downloadJob) {
      connectionLog.note('rx timeout')
      clearDownload(tr('下载超时'))
    }
  }, 45000)
}
function webChunk(data: ArrayBuffer, lane?: Lane) {
  const job = downloadJob
  if (!job?.web || !job.sink || job.ending) return
  if (job.written) return rangeReceive(job, data, lane!)
  if (job.token) return stripedReceive(job, data)
  if (--job.credit < 0) throw Error()
  job.queue = job.queue
    .then(async () => {
      if (job !== downloadJob) return
      await job.sink!.write(data)
      if (job !== downloadJob) return
      watchWeb(job)
      job.credit++
      command('credit', { id: job.id })
      job.bytes = job.sink!.bytes
      if (job.meter) showMeter(job.meter, job)
    })
    .catch((e) => {
      connectionLog.error('rx write', e)
      if (job === downloadJob) clearDownload(writeFailure(e))
    })
}
function webEnd(event: { id: string; receipt?: boolean }) {
  const job = downloadJob
  if (!job?.web || job.id !== event.id || job.ending) return
  job.ending = true
  job.queue
    .then(async () => {
      if (job !== downloadJob) return
      const result = await job.sink!.close()
      if (job !== downloadJob) return result?.remove()
      clearTimeout(job.timer)
      downloadJob = undefined
      keepAwake(job, false)
      if (event.receipt === true) command('received', { id: job.id })
      connectionLog.note('rx complete bytes=' + job.size)
      if (result) keepSaved(result, job.id)
      else toast(tr('文件已保存'))
      buttons()
      nextDownload()
    })
    .catch((e) => {
      connectionLog.error('rx close', e)
      if (job === downloadJob) clearDownload(writeFailure(e, '文件接收不完整'))
    })
}

// Browser peers share the same folder. File handles always stay on the owner.
export let peerFolder:
  | { primary: RTCDataChannel; primaryFailed(): void; release(): void; add(files: File[], text?: string): void }
  | undefined
export function openPeerFolder(
  primary: RTCDataChannel,
  pc: RTCPeerConnection,
  disconnect: () => void,
  host = false,
) {
  const dc = peerTransport(primary, pc, host, disconnect)
  // WebKit may silently close a peer without emitting a channel close event.
  // Only leave the folder when every path is gone.
  const checkPaths = window.setInterval(() => {
    if (!ended && dc.readyState === 'closed') disconnect()
  }, 1000)
  const local = new Map<string, File>()
  const remote = new Set()
  let output: Outgoing | null = null,
    ended = false
  channel = dc
  active = true
  nativeSession()
  list = []
  $('send').hidden = false
  document.body.className = 'mobile'
  phase({ phase: 'ready' })
  $('end').onclick = () => confirmDisconnect(() => {
    ended = true
    command('end')
    disconnect()
  })
  function refresh() {
    renderFolder(list, download, false)
    for (const f of list) if (f.sending?.meter) showMeter(f.sending.meter, f.sending, true)
    $('zip').hidden = true
    buttons()
  }
  refresh()
  function finishOutput(done: boolean) {
    if (!output) return
    const job = output
    clearTimeout(job.timer)
    job.stripes?.close()
    if (!done && $('copyTransferLog')) $('copyTransferLog').hidden = false
    connectionLog.note('tx ' + (done ? 'complete' : 'stopped') + ' bytes=' + job.bytes + '/' + job.size)
    output = null
    keepAwake(job, false)
    delete job.info.sending
    job.info.done = done
    refresh()
  }
  peerFolder = {
    primary,
    primaryFailed: dc.primaryFailed,
    release() {
      clearInterval(checkPaths)
      if (!ended && dc.readyState === 'open') {
        try {
          command('ended')
        } catch {}
      }
      output?.stripes?.close()
      dc.close()
      clearTimeout(output?.timer)
      output = null
      local.clear()
      dc.onmessage = dc.onbufferedamountlow = null
      $('end').onclick = null
    },
    add(files, text) {
      for (const file of files) {
        if (local.size >= 1000) {
          toast(tr('最多共享 1000 个文件'))
          break
        }
        const info = { id: crypto.randomUUID(), name: file.name, size: file.size, text }
        if (file.name.length > 255) {
          toast(tr('文件名过长'))
          continue
        }
        dc.prepare(file.size)
        command('add', info)
        local.set(info.id, file)
        list.push({ ...info, source: 'phone' })
      }
      refresh()
    },
  }
  const live = () => channel === dc && dc.readyState === 'open'
  async function pump() {
    const job = output
    if (!job || job.stripes || job.busy || job.ending) return
    job.busy = true
    try {
      while (job.credit && job.pos < job.file.size && dc.bufferedAmount < 524288) {
        const data = await job.file.slice(job.pos, job.pos + 16384).arrayBuffer()
        if (!live() || job !== output) return
        if (!data.byteLength) throw Error()
        dc.send(data)
        job.pos += data.byteLength
        job.credit--
      }
      if (job.pos === job.size) {
        job.ending = true
        command('webEnd', { id: job.id, receipt: job.receipt })
        // Older receivers acknowledge writes but have no final close notification.
        if (!job.receipt && !job.size) finishOutput(true)
      }
    } catch (e) {
      connectionLog.error('tx read/send', e)
      if (live() && job === output) {
        finishOutput(false)
        command('downloadError', { id: job.id })
      }
    } finally {
      job.busy = false
    }
  }
  dc.bufferedAmountLowThreshold = 262144
  function watchOutput(job: Outgoing) {
    clearTimeout(job.timer)
    job.timer = setTimeout(() => {
      if (output !== job || !live()) return
      connectionLog.note('tx timeout')
      finishOutput(false)
      command('downloadError', { id: job.id })
    }, 60000)
  }
  dc.onbufferedamountlow = () => (output?.stripes ? output.stripes.pump() : pump())
  dc.onmessage = ({ data, lane }) => {
    if (!live()) return
    try {
      if (typeof data !== 'string') {
        if (data.byteLength > 16384) throw Error()
        return webChunk(data, lane)
      }
      if (data.length > 16384) throw Error()
      const m = JSON.parse(data)
      switch (m.op) {
        case 'add':
          if (
            remote.size >= 1000 ||
            typeof m.id !== 'string' ||
            !/^[-\da-f]{36}$/.test(m.id) ||
            local.has(m.id) ||
            remote.has(m.id) ||
            !Number.isSafeInteger(m.size) ||
            m.size < 0 ||
            typeof m.name !== 'string' ||
            !m.name ||
            m.name.length > 255
          )
            throw Error()
          remote.add(m.id)
          dc.prepare(m.size)
          list.push({ id: m.id, name: m.name, size: m.size, source: 'computer',
            text: typeof m.text === 'string' && m.text.length <= 4096 ? m.text : undefined })
          refresh()
          break
        case 'revoke':
          if (remote.delete(m.id)) {
            if (downloadJob?.id === m.id) clearDownload(tr('文件暂不可用'))
            list = list.filter((f) => f.id !== m.id)
            refresh()
          }
          break
        case 'download': {
          const file = local.get(m.id)
          if (!file || output) return command('downloadError', { id: m.id })
          const info = list.find((f) => f.id === m.id)!
          info.done = false
          connectionLog.note('tx start bytes=' + file.size + ' paths=' + dc.paths(file.size).length)
          output = {
            file,
            info,
            token: 0,
            id: m.id,
            size: file.size,
            pos: 0,
            bytes: 0,
            credit: 8,
            receipt: m.receipt === true,
          }
          keepAwake(output, true)
          info.sending = output
          refresh()
          watchOutput(output)
          if (
            dc.enabled &&
            file.size > 0 &&
            Number.isInteger(m.token) &&
            m.token > 0 &&
            m.token <= 0xffffffff
          ) {
            const job = output
            job.token = m.token
            const start =
              dc.ranges && m.ranges === true && file.size >= parallelThreshold ? rangeSend : stripedSend
            job.stripes = start(
              dc,
              job,
              (done) => {
                showMeter(job.meter, job, true)
                watchOutput(job)
                if (done) {
                  job.ending = true
                  job.stripes!.close()
                  command('webEnd', { id: job.id, receipt: true })
                }
              },
              () => {
                finishOutput(false)
                command('downloadError', { id: job.id })
              },
            )
            job.stripes.pump()
          } else pump()
          break
        }
        case 'written':
          if (output?.stripes && m.token === output.token) output.stripes.ack?.(m.n)
          break
        case 'credit':
          // Each credit follows a completed sink.write, not a local dc.send.
          if (output && output.id === m.id && output.credit < 8) {
            output.credit++
            output.bytes = Math.min(output.size, output.bytes + 16384)
            showMeter(output.meter, output, true)
            watchOutput(output)
            if (!output.receipt && output.ending && output.credit === 8) finishOutput(true)
            else pump()
          }
          break
        case 'received':
          if (output?.id === m.id && output?.ending && output.receipt && output.credit === 8)
            finishOutput(true)
          break
        case 'abortDownload':
          if (output && output.id === m.id) finishOutput(false)
          break
        case 'downloadError':
          if (downloadJob?.id === m.id) clearDownload(tr('文件暂不可用'))
          break
        case 'webEnd':
          webEnd(m)
          break
        case 'ended':
        case 'end':
          ended = true
          disconnect()
          break
      }
    } catch (e) {
      connectionLog.error('peer message', e)
      disconnect()
    }
  }
}
