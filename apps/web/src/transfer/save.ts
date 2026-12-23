import { baseURL } from '../shared/base'
import { tr } from '../i18n'
import { buttons } from './session'
import { rangeSize } from '@sdk/ranges'
import { connectionLog, toast } from '../shared/ui'
// Dedicated workers only receive handles for new, private OPFS files.
// A user-selected file stays on its transactional createWritable() path.
function sinkWorker(i: number) {
  const worker = new Worker(new URL('./workers/writer.worker.ts', import.meta.url), {
    type: 'module',
    name: 'portal-writer-' + i,
  })
  const pending = new Map()
  let serial = 0,
    stopped = false
  function stop() {
    if (stopped) return
    stopped = true
    worker.terminate()
    for (const p of pending.values()) {
      clearTimeout(p.timer)
      p.reject(Error())
    }
    pending.clear()
  }
  worker.onerror = (e) => {
    connectionLog.error('writer worker', e.error)
    e.preventDefault()
    stop()
  }
  worker.onmessageerror = stop
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id)
    if (!p) return
    clearTimeout(p.timer)
    pending.delete(data.id)
    if (data.failed) p.reject(data.quota ? storageError() : Error())
    else p.resolve(data.blob)
  }
  function call(op: string, fields = {}, transfer: Transferable[] = []) {
    if (stopped) return Promise.reject(Error())
    return new Promise<Blob>((resolve, reject) => {
      const id = ++serial
      const timer = setTimeout(stop, op === 'open' ? 4000 : op === 'abort' ? 1000 : 30000)
      pending.set(id, { resolve, reject, timer })
      try {
        worker.postMessage({ id, op, ...fields }, transfer)
      } catch {
        stop()
      }
    })
  }
  return { call, stop }
}

async function openWritePool(handle: FileSystemFileHandle | null, size: number, exclusive = false) {
  const pool: ReturnType<typeof sinkWorker>[] = []
  const span = Math.ceil(size / (3 * rangeSize))
  async function abort() {
    await Promise.allSettled(pool.map((w) => w.call('abort')))
    for (const w of pool) w.stop()
  }
  try {
    for (let i = 0; i < (exclusive ? 1 : 3); i++) pool.push(sinkWorker(i))
    // Probe all handles before any transfer starts. Some browsers only
    // allow exclusive access, even when they accept the mode option.
    const opened = await Promise.allSettled(pool.map((w) => w.call('open', { handle, exclusive })))
    if (opened.some((r) => r.status === 'rejected')) throw Error()
  } catch {
    connectionLog.note('writer pool unavailable')
    await abort()
    return null
  }
  return {
    abort,
    count: pool.length,
    writeAt(position: number, chunk: Uint8Array<ArrayBuffer>, index: number) {
      // Disk writes are disjoint. In-memory parts must form contiguous thirds.
      const i = handle ? index % pool.length : Math.floor(index / span)
      return pool[i].call('write', { position, chunk, slot: index % span }, [chunk.buffer])
    },
    async close() {
      const blobs = await Promise.all(pool.map((w) => w.call('close')))
      for (const w of pool) w.stop()
      return handle ? null : blobs
    },
  }
}

// Only this namespace participates in lock-based recovery. Older clients may
// still own portal-<uuid> folders without a lock, so leave them untouched.
const managedTemp = /^portal-rx-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
async function cleanAbandoned() {
  if (!navigator.locks?.request || !navigator.storage?.getDirectory) return
  const root = await navigator.storage.getDirectory()
  for await (const [key, entry] of root.entries()) {
    if (entry.kind !== 'directory' || !managedTemp.test(key)) continue
    await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
      if (lock) await root.removeEntry(key, { recursive: true }).catch(() => {})
    })
  }
}
const cleanupReady = cleanAbandoned().catch(() => {})

// Acquire before creating the directory. Hold the lease through the share
// sheet, including cancelled share attempts, until the file is discarded.
async function tempLease(): Promise<{ key: string; release: () => void }> {
  const id = crypto.randomUUID()
  if (navigator.locks?.request) {
    const key = 'portal-rx-' + id
    try {
      return await new Promise((resolve, reject) => {
        navigator.locks
          .request(
            key,
            () =>
              new Promise<void>((release) => {
                resolve({ key, release })
              }),
          )
          .catch(reject)
      })
    } catch {}
  }
  return { key: 'portal-' + id, release() {} }
}

const memoryLimit = 32 * 1024 * 1024
let retainedBytes = 0
// Some Android WebViews expose a picker that creates "(invalid)" despite
// suggestedName. Via can also present a Chrome UA without a WebView token.
function androidPickerUnsafe() {
  const ua = navigator.userAgent
  return /Android/i.test(ua) && (/\b(?:wv|Via)\b/i.test(ua) || (!navigator.share && !navigator.canShare))
}
// Some HarmonyOS browsers map both the picker and share sheet to upload UI.
// Use one policy for receiving and exporting, including Android-compatible UAs.
function isXLook() {
  return /\bXLook\b/i.test(navigator.userAgent)
}
function harmonyDownload() {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
  return isXLook() || /HarmonyOS|OpenHarmony|\bOHOS\b|HuaweiBrowser|ArkWeb/i.test(
    [navigator.userAgent, navigator.platform, platform].join(' '),
  )
}
export function usesPicker() {
  return !!window.showSaveFilePicker && !harmonyDownload() && !androidPickerUnsafe()
}
// Report only known markers and capability flags. Never log the raw UA,
// platform string, filename, object URL or local attachment token.
function logSaveEnvironment() {
  const hints = (navigator as Navigator & {
    userAgentData?: { platform?: string; brands?: { brand: string }[] }
  }).userAgentData
  const markers = (value = '') =>
    value.match(/XLook|HuaweiBrowser|ArkWeb|HarmonyOS|OpenHarmony|OHOS|Android|Linux|Windows|MacIntel|iPhone|iPad|Chromium|Chrome|WebView|\bwv\b|\bVia\b/gi)
      ?.slice(0, 8).join(',') || 'other'
  connectionLog.note(
    'save-env ua=' + markers(navigator.userAgent) + ' platform=' + markers(navigator.platform) +
    ' hints=' + markers(hints?.platform) + ' brands=' + markers(hints?.brands?.map(b => b.brand).join(' ')),
  )
  connectionLog.note(
    'save-api anchor=' + ('download' in document.createElement('a')) +
    ' objectURL=' + !!URL.createObjectURL + ' sw=' + !!navigator.serviceWorker +
    ' controlled=' + !!navigator.serviceWorker?.controller + ' directory=' + ('showDirectoryPicker' in window) +
    ' locks=' + !!navigator.locks + ' standalone=' + matchMedia('(display-mode: standalone)').matches,
  )
}
function storageError() {
  return new DOMException('Insufficient temporary storage', 'QuotaExceededError')
}
export function writeFailure(error: unknown, fallback = '文件写入失败') {
  return error instanceof DOMException && error.name === 'QuotaExceededError'
    ? tr('浏览器临时空间不足，请释放空间后重试。')
    : tr(fallback)
}
async function checkSpace(size: number) {
  // Estimates are optional and cannot reserve space. Still handle write failures.
  let estimate
  try {
    estimate = await navigator.storage.estimate()
  } catch {
    return
  }
  const { quota, usage } = estimate || {}
  if (quota === undefined || usage === undefined || !Number.isFinite(quota) || !Number.isFinite(usage))
    return
  connectionLog.note('OPFS free MiB=' + Math.floor((quota - usage) / 1048576))
  if (size > Math.max(0, quota - usage)) throw storageError()
}

// OPFS snapshots can lack a MIME type. Keep the backing Blob intact for large files.
const shareTypes = new Map(Object.entries({
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
}))

function fileType(name: string) {
  return shareTypes.get(/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '')
}

function shareCandidate(file: File) {
  if (!navigator.share) return null
  const type = fileType(file.name)
  if (type && (!file.type || file.type === 'application/octet-stream')) {
    const typed = new File([file], file.name, { type, lastModified: file.lastModified })
    if (navigator.canShare?.({ files: [typed] })) return typed
  }
  return navigator.canShare?.({ files: [file] }) ? file : null
}

// The receiver grants credits only after the previous writes have completed.
export async function openSink(name: string, size: number, parallel = false) {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    typeof name !== 'string' ||
    !name ||
    name.length > 255 ||
    /[\\/\x00-\x1f]/.test(name) ||
    /^\.{1,2}$/.test(name)
  )
    throw Error(tr('无效的文件信息'))
  let handle: FileSystemFileHandle, root: FileSystemDirectoryHandle
  let lease: Awaited<ReturnType<typeof tempLease>> | null = null
  let writer: FileSystemWritableFileStream
  let parts: BlobPart[] | undefined
  let pool: Awaited<ReturnType<typeof openWritePool>> = null
  const harmony = harmonyDownload()
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const picker = usesPicker()
  try {
    logSaveEnvironment()
  } catch {
    connectionLog.note('save-env unavailable')
  }
  connectionLog.note('save-policy picker=' + picker + ' harmony=' + harmony + ' xlook=' + isXLook())
  if (!harmony && androidPickerUnsafe()) connectionLog.note('Android skip save picker')
  connectionLog.note('rx name=' + (/^\(invalid\)(?: \(\d+\))?$/i.test(name) ? 'invalid' : 'present'))
  if (harmony) connectionLog.note('HarmonyOS skip save picker')
  let retained = 0
  const remove = async () => {
    retainedBytes -= retained
    retained = 0
    if (!lease) return
    const { key, release } = lease
    lease = null
    try {
      await root.removeEntry(key, { recursive: true })
    } catch {
    } finally {
      release()
    }
  }
  if (picker) {
    connectionLog.note('opening save picker')
    handle = await window.showSaveFilePicker!({ suggestedName: name })
    connectionLog.note('picker name=' + (handle.name === name ? 'match' : handle.name ? 'changed' : 'empty'))
    writer = await handle.createWritable()
  } else if (ios && !parallel && size <= 4 * 1024 * 1024 && size + retainedBytes <= memoryLimit) {
    // Avoid an OPFS commit and snapshot for small iOS shares.
    parts = []
  } else {
    try {
      await cleanupReady
      root = await navigator.storage.getDirectory()
      await checkSpace(size)
      lease = await tempLease()
      const dir = await root.getDirectoryHandle(lease.key, { create: true })
      handle = await dir.getFileHandle(name, { create: true })
      // iOS supports exclusive access even when concurrent OPFS handles fail.
      // Keep network ranges parallel and serialize only the disk writes.
      if (ios) pool = await openWritePool(handle, size, true)
      else if (parallel) pool = await openWritePool(handle, size)
      if (!pool) writer = await handle.createWritable()
    } catch (e) {
      connectionLog.error('OPFS open', e)
      await remove()
      if (e instanceof DOMException && e.name === 'QuotaExceededError') throw Error(writeFailure(e))
      // Some private sessions cannot open OPFS. Keep only one small file
      // for export without an unbounded memory fallback.
      if (size <= memoryLimit && size + retainedBytes > memoryLimit)
        throw Error(tr('临时内存不足，请先保存部分文件。'))
      if (size > memoryLimit)
        throw Error(
          tr('浏览器临时存储不可用，只能分享 32 MiB 以内的文件。请切换到普通窗口或使用桌面端。'),
        )
      if (parallel) pool = await openWritePool(null, size)
      parts = []
    }
  }
  connectionLog.note(
    'sink=' + (picker ? 'picker' : parts ? 'memory' : 'OPFS') + ' writers=' + (pool?.count ?? 1),
  )
  let bytes = 0
  return {
    get bytes() {
      return bytes
    },
    randomAccess: !!pool || !!parts || typeof writer!.seek === 'function',
    async writeAt(position: number, data: Uint8Array<ArrayBuffer>, index: number) {
      if (position !== index * rangeSize || data.byteLength !== Math.min(rangeSize, size - position))
        throw Error()
      const length = data.byteLength
      if (data.byteOffset || length !== data.buffer.byteLength) data = data.slice()
      if (pool) await pool.writeAt(position, data, index)
      else if (parts) parts[index] = data
      else await writer.write({ type: 'write', position, data })
      bytes += length
    },
    async write(chunk: Uint8Array<ArrayBuffer> | ArrayBuffer) {
      if (!chunk.byteLength || chunk.byteLength > 16384 || bytes + chunk.byteLength > size) throw Error()
      // Striped frames carry an 8-byte header outside the payload view.
      // Pass only the payload even on writers that consume the whole buffer.
      const payload = chunk instanceof ArrayBuffer ? chunk
        : chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength
          ? chunk.buffer : chunk.slice().buffer
      const length = payload.byteLength
      if (parts) parts.push(payload)
      else if (pool) await pool.writeAt(bytes, new Uint8Array(payload), 0)
      else await writer.write(payload)
      bytes += length
    },
    async close() {
      if (bytes !== size) throw Error()
      if (pool) {
        const blobs = await pool.close()
        if (blobs) parts = blobs
      } else if (!parts) await writer.close()
      if (picker) return null
      let file = parts ? new File(parts, name) : await handle.getFile()
      if (!parts && file.size !== size) {
        // A newly committed snapshot can lag behind the last write.
        for (const ms of [50, 150, 400]) {
          await new Promise((resolve) => setTimeout(resolve, ms))
          file = await handle.getFile()
          if (file.size === size) break
        }
      }
      if (file.size !== size) {
        connectionLog.note('rx size mismatch expected=' + size + ' actual=' + file.size)
        throw Error()
      }
      // Sharing policy depends on both type and size. Test the completed
      // file only, and keep the next user gesture for the actual export.
      let share: (() => Promise<void>) | null = null
      try {
        const candidate = harmony ? null : shareCandidate(file)
        if (candidate) share = () => navigator.share({ files: [candidate] })
      } catch (e) {
        connectionLog.error('canShare', e)
      }
      if (parts) {
        retained = file.size
        retainedBytes += retained
      }
      connectionLog.note('snapshot nameMatch=' + (file.name === name) + ' typed=' + !!file.type)
      connectionLog.note('save=' + (share ? 'share' : 'download'))
      return { name, remove, file, share }
    },
    async cancel() {
      if (pool) await pool.abort()
      else if (parts) parts = []
      else
        try {
          await writer.abort()
        } catch {}
      await remove()
    },
  }
}
type ExportFile = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof openSink>>['close']>>>
const saved = new Map<string, ExportFile & { busy?: boolean; retryBlob?: boolean; lastRequest?: number }>()
export function savedFile(id: string) {
  return saved.get(id)
}
export function keepSaved(result: ExportFile, id: string) {
  saved.get(id)?.remove()
  saved.set(id, result)
}
export function discardSaved() {
  for (const result of saved.values()) void result.remove()
  saved.clear()
  buttons()
}
// Only navigate a hidden frame after our own worker acknowledges the file.
// Acknowledgement means the response started, not that the device saved it.
async function localAttachment(file: File): Promise<boolean> {
  const worker = navigator.serviceWorker?.controller
  if (!worker || worker.scriptURL !== new URL('sw.js', baseURL).href) {
    connectionLog.note('attachment sw=' + (worker ? 'different' : 'uncontrolled'))
    return false
  }
  connectionLog.note('attachment sw=' + worker.state)
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.referrerPolicy = 'no-referrer'
    function finish(started: boolean) {
      clearTimeout(timer)
      port1.close()
      if (started) setTimeout(() => frame.remove(), 60000)
      else frame.remove()
      resolve(started)
    }
    const timer = setTimeout(() => {
      connectionLog.note('attachment timeout=' + (frame.isConnected ? 'fetch' : 'registration'))
      finish(false)
    }, 2500)
    port1.onmessage = ({ data }) => {
      if (data === 'started') {
        connectionLog.note('attachment response started')
        return finish(true)
      }
      if (typeof data !== 'string' || !data.startsWith(new URL('_download/', baseURL).href)) return finish(false)
      connectionLog.note('attachment registered')
      frame.src = data
      document.body.append(frame)
    }
    try {
      worker.postMessage({ type: 'portal-export', file }, [port2])
    } catch (e) {
      connectionLog.error('attachment message', e)
      finish(false)
    }
  })
}
// A directory grant lets us choose the name without passing through the
// browser download manager. Never open an existing file for writing.
async function saveInFolder(result: ExportFile) {
  connectionLog.note('directory opening')
  const dir = await window.showDirectoryPicker!({ mode: 'readwrite' })
  connectionLog.note('directory selected')
  const { name, file } = result
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = name.slice(stem.length)
  const write = async () => {
    for (let i = 0; i < 1000; i++) {
      const candidate = i ? stem + ' (' + i + ')' + ext : name
      try {
        await dir.getFileHandle(candidate)
        continue
      } catch (e) {
        if (e instanceof DOMException && e.name === 'TypeMismatchError') continue
        if (!(e instanceof DOMException && e.name === 'NotFoundError')) throw e
      }
      const target = await dir.getFileHandle(candidate, { create: true })
      if (target.name !== candidate || (await target.getFile()).size !== 0) throw Error()
      await file.stream().pipeTo(await target.createWritable())
      if ((await target.getFile()).size !== file.size) throw Error()
      connectionLog.note('directory saved renamed=' + !!i)
      return
    }
    throw Error()
  }
  if (navigator.locks?.request) await navigator.locks.request('portal-folder-export', write)
  else await write()
}
export async function shareSaved(id: string, folder = false) {
  const result = saved.get(id)
  if (!result || result.busy) return
  result.busy = true
  buttons()
  try {
    connectionLog.note('save tap active=' + (navigator.userActivation?.isActive ?? 'unknown') +
      ' share=' + !!result.share + ' retry=' + !!result.retryBlob)
    if (folder) {
      await saveInFolder(result)
      if (saved.get(id) === result) {
        saved.delete(id)
        void result.remove()
        buttons()
      }
      toast(tr('文件已保存'))
      return
    }
    if (!result.share) {
      // Android WebViews may resolve the Blob and inspect the anchor asynchronously.
      // Preserve the file metadata without reading the OPFS snapshot into RAM.
      const android = /Android/i.test(navigator.userAgent)
      const harmony = harmonyDownload()
      const named = android || harmony
      const file = named
        ? new File([result.file], result.name, {
            type: fileType(result.name) || result.file.type || 'application/octet-stream',
            lastModified: result.file.lastModified,
          })
        : result.file
      // XLook ignores blob: downloads. Keep the original available for a
      // fresh attachment request if the browser hands off to another app.
      if (isXLook()) {
        if (!(await localAttachment(file))) {
          connectionLog.note('XLook attachment unavailable')
          toast(tr('浏览器无法启动下载，请重试或改用华为浏览器接收。'))
          return
        }
        connectionLog.note('XLook attachment requested')
        const requested = result.lastRequest = Date.now()
        setTimeout(() => {
          if (saved.get(id) !== result || result.busy || result.lastRequest !== requested) return
          saved.delete(id)
          buttons()
          void result.remove()
        }, 60000)
        return
      }
      if (!harmony && android && !result.retryBlob && (await localAttachment(file))) {
        connectionLog.note('Android attachment requested')
        // A WebView can hand the URL to an external manager outside the worker.
        // Keep a direct Blob retry available without receiving the file again.
        result.retryBlob = true
        setTimeout(() => {
          if (saved.get(id) !== result || result.busy) return
          saved.delete(id)
          buttons()
          void result.remove()
        }, 60000)
        return
      }
      const link = document.createElement('a')
      link.download = result.name
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      const objectURL = URL.createObjectURL(file)
      link.href = objectURL
      link.hidden = true
      if (named) link.textContent = result.name
      try {
        document.body.append(link)
        let click: MouseEvent | undefined
        link.addEventListener('click', event => { click = event }, { once: true })
        link.click()
        connectionLog.note('anchor blob nameMatch=' + (link.download === result.name) +
          ' click=' + (click ? (click.defaultPrevented ? 'cancelled' : 'dispatched') : 'missing'))
        connectionLog.note(harmony ? 'HarmonyOS anchor download requested' : 'browser download requested')
        // Keep the backing file alive while the download manager reads it.
        if (saved.get(id) === result) saved.delete(id)
        buttons()
        setTimeout(result.remove, 60000)
      } finally {
        if (!named) link.remove()
        setTimeout(() => {
          link.remove()
          URL.revokeObjectURL(objectURL)
        }, 60000)
      }
      return
    }
    await result.share()
    connectionLog.note('share resolved')
    if (saved.get(id) === result) {
      saved.delete(id)
      void result.remove()
      buttons()
    }
  } catch (e) {
    if (folder) {
      connectionLog.error('directory save', e)
      if (!(e instanceof Error && e.name === 'AbortError')) toast(tr('浏览器无法启动下载，请重试或改用华为浏览器接收。'))
      return
    }
    connectionLog.error(result.share ? 'share' : 'download', e)
    if (result.share && !(e instanceof Error && e.name === 'AbortError')) {
      result.share = null
      buttons()
    }
    if (saved.get(id) === result) toast(tr('尚未保存，可再次点击。'))
  } finally {
    result.busy = false
    if (saved.get(id) === result) buttons()
  }
}
window.addEventListener('pagehide', discardSaved)
