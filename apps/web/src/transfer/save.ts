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

async function openWritePool(handle: FileSystemFileHandle | null, size: number) {
  const pool: ReturnType<typeof sinkWorker>[] = []
  const span = Math.ceil(size / (3 * rangeSize))
  async function abort() {
    await Promise.allSettled(pool.map((w) => w.call('abort')))
    for (const w of pool) w.stop()
  }
  try {
    for (let i = 0; i < 3; i++) pool.push(sinkWorker(i))
    // Probe all three handles before any transfer starts. Some browsers only
    // allow exclusive access, even when they accept the mode option.
    const opened = await Promise.allSettled(pool.map((w) => w.call('open', { handle })))
    if (opened.some((r) => r.status === 'rejected')) throw Error()
  } catch {
    connectionLog.note('writer pool unavailable')
    await abort()
    return null
  }
  return {
    abort,
    writeAt(position: number, chunk: Uint8Array<ArrayBuffer>, index: number) {
      // Disk writes are disjoint. In-memory parts must form contiguous thirds.
      const i = handle ? index % 3 : Math.floor(index / span)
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
  // Some HarmonyOS browsers expose a save picker backed by an upload dialog.
  // Receive privately first and export on a fresh tap in the browser instead.
  const harmony = /HarmonyOS|OpenHarmony|\bOHOS\b|HuaweiBrowser\//i.test(navigator.userAgent)
  const picker = !harmony && !!window.showSaveFilePicker
  if (harmony) connectionLog.note('HarmonyOS skip save picker')
  const remove = async () => {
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
    writer = await handle.createWritable()
  } else {
    try {
      await cleanupReady
      root = await navigator.storage.getDirectory()
      await checkSpace(size)
      lease = await tempLease()
      const dir = await root.getDirectoryHandle(lease.key, { create: true })
      handle = await dir.getFileHandle(name, { create: true })
      if (parallel) pool = await openWritePool(handle, size)
      if (!pool) writer = await handle.createWritable()
    } catch (e) {
      connectionLog.error('OPFS open', e)
      await remove()
      if (e instanceof DOMException && e.name === 'QuotaExceededError') throw Error(writeFailure(e))
      // Some private sessions cannot open OPFS. Keep only one small file
      // for export without an unbounded memory fallback.
      if (size > memoryLimit)
        throw Error(
          tr('浏览器临时存储不可用，只能分享 32 MiB 以内的文件。请切换到普通窗口或使用桌面端。'),
        )
      if (parallel) pool = await openWritePool(null, size)
      parts = []
    }
  }
  connectionLog.note(
    'sink=' + (picker ? 'picker' : parts ? 'memory' : 'OPFS') + ' writers=' + (pool ? 3 : 1),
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
      if (pool) await pool.writeAt(position, data, index)
      else if (parts) parts[index] = data
      else await writer.write({ type: 'write', position, data })
      bytes += length
    },
    async write(chunk: Uint8Array<ArrayBuffer> | ArrayBuffer) {
      if (!chunk.byteLength || chunk.byteLength > 16384 || bytes + chunk.byteLength > size) throw Error()
      if (parts) parts.push(chunk)
      else await writer.write(chunk)
      bytes += chunk.byteLength
    },
    async close() {
      if (bytes !== size) throw Error()
      if (pool) {
        const blobs = await pool.close()
        if (blobs) parts = blobs
      } else if (!parts) await writer.close()
      if (picker) return null
      const file = parts ? new File(parts, name) : await handle.getFile()
      if (file.size !== size) throw Error()
      // Sharing policy depends on both type and size. Test the completed
      // file only, and keep the next user gesture for the actual export.
      let share = false
      try {
        share =
          !(harmony && /HuaweiBrowser\//i.test(navigator.userAgent)) &&
          !!navigator.share &&
          !!navigator.canShare?.({ files: [file] })
      } catch (e) {
        connectionLog.error('canShare', e)
      }
      connectionLog.note('save=' + (share ? 'share' : 'download'))
      return { name, remove, file, share: share ? () => navigator.share({ files: [file] }) : null }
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
export let savedFile: (ExportFile & { id: string; busy?: boolean }) | null = null
export function keepSaved(result: ExportFile, id: string) {
  savedFile = { ...result, id }
}
export function discardSaved() {
  savedFile?.remove()
  savedFile = null
  buttons()
}
export async function shareSaved() {
  const result = savedFile
  if (!result || result.busy) return
  result.busy = true
  try {
    if (!result.share) {
      const link = document.createElement('a')
      link.download = result.name
      link.href = URL.createObjectURL(result.file)
      try {
        document.body.append(link)
        link.click()
        connectionLog.note('browser download requested')
        // Keep the backing file alive while the download manager reads it.
        savedFile = null
        buttons()
        setTimeout(result.remove, 60000)
      } finally {
        link.remove()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      }
      return
    }
    await result.share()
    if (savedFile === result) discardSaved()
  } catch (e) {
    connectionLog.error(result.share ? 'share' : 'download', e)
    if (result.share && !(e instanceof Error && e.name === 'AbortError')) {
      result.share = null
      buttons()
    }
    if (savedFile === result) toast(tr('尚未保存，可再次点击。'))
  } finally {
    result.busy = false
  }
}
window.addEventListener('pagehide', discardSaved)
