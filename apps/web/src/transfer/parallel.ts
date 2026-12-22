import { webPeer } from '../pairing/pair'
import { tr } from '../i18n'
import { connectionLog } from '../shared/ui'
import { writeFailure } from './save'
import { downloadJob, command, channel, clearDownload, showMeter, watchWeb } from './session'
import { readRange, rangeSize, framesPerRange, payloadSize } from '@sdk/ranges'
import type { Incoming, Outgoing } from './session'
import {
  peerTransport as connect,
  parallelThreshold,
  blockWindow,
  rangeWindow,
  type Transport,
  type Lane,
  type Reader,
  type Path,
} from '@sdk/transport'
export {
  stripedSend,
  parallelThreshold,
  type Transport,
  type Lane,
} from '@sdk/transport'
export function peerTransport(
  primary: RTCDataChannel,
  pc: RTCPeerConnection,
  host: boolean,
  disconnect: () => void,
) {
  return connect(primary, pc, host, disconnect, connectionLog, () => webPeer())
}
export function stripedReceive(job: Incoming, data: ArrayBuffer) {
  if (!job.sink || job.ending || data.byteLength < 9) return
  const header = new DataView(data)
  if (header.getUint32(0) !== job.token) return
  const i = header.getUint32(4)
  if (i < job.next || job.parts.has(i)) return
  if (
    i >= job.next + blockWindow ||
    data.byteLength - 8 !== Math.min(payloadSize, job.size - i * payloadSize)
  )
    throw Error()
  job.parts.set(i, new Uint8Array(data, 8))
  if (job.writing || !job.parts.has(job.next)) return
  job.writing = true
  job.queue = job.queue
    .then(async () => {
      while (job === downloadJob && job.parts.has(job.next)) {
        const part = job.parts.get(job.next)!
        await job.sink!.write(part)
        if (job !== downloadJob) return
        job.parts.delete(job.next++)
        job.bytes = job.sink!.bytes
        watchWeb(job)
        if (job.meter) showMeter(job.meter, job)
        if (job.next % 4 === 0 || job.bytes === job.size)
          command('written', { token: job.token, n: job.next })
      }
      job.writing = false
    })
    .catch((e) => {
      connectionLog.error('rx write', e)
      if (job === downloadJob) clearDownload(writeFailure(e))
    })
}

// Range mode: one independent reader and credit window per connection.
// An 8-frame range is the unit of disk I/O, acknowledgement and replay.

// Bound in-flight payloads (including buffers transferred to workers) separately
// from completion metadata. Very large files can still use ordered streaming.
const rangeBufferLimit = 2 * 1024 * 1024
export const maxBufferedRanges = Math.min(rangeWindow * 3 + 3, Math.floor(rangeBufferLimit / rangeSize))
const maxBitmapBytes = 1024 * 1024
export function canBufferRanges(size: number) {
  return size >= parallelThreshold && Math.ceil(size / (rangeSize * 8)) <= maxBitmapBytes
}
export function rangeSend(
  link: Transport,
  job: Outgoing,
  complete: (done: boolean) => void,
  failed: () => void,
) {
  const total = Math.ceil(job.size / rangeSize)
  const readers = new Map(),
    pending = new Map(),
    retries: number[] = []
  let cursor = 0,
    stopped = false
  const timer = window.setInterval(pump, 250)
  function close() {
    stopped = true
    clearInterval(timer)
    for (const r of readers.values()) r.worker?.terminate()
    readers.clear()
    pending.clear()
    link.onpaths = link.rangeAck = null
  }
  function reader(path: Path) {
    const r: Reader = { index: 0, worker: null, path, load: 0, reading: false, paused: false }
    path.dc.bufferedAmountLowThreshold = 256 * 1024
    readers.set(path, r)
    function fallback() {
      r.worker?.terminate()
      r.worker = null
      if (!stopped && r.reading) readLocal(r)
    }
    try {
      r.worker = new Worker(new URL('./workers/reader.worker.ts', import.meta.url), {
        type: 'module',
        name: 'portal-reader-' + path.id,
      })
      r.worker.onerror = (e) => {
        connectionLog.error('reader worker', e.error)
        e.preventDefault()
        fallback()
      }
      r.worker.onmessageerror = fallback
      r.worker.onmessage = ({ data }) => ready(r, data.index, data.frames)
      r.worker.postMessage({ file: job.file, token: job.token })
    } catch {
      fallback()
    }
    return r
  }
  function readLocal(r: Reader) {
    const i = r.index
    readRange(job.file, job.token, i).then(
      (frames) => ready(r, i, frames),
      () => ready(r, i),
    )
  }
  function ready(r: Reader, index: number, frames?: ArrayBuffer[]) {
    if (stopped || !r.reading || r.index !== index) return
    r.reading = false
    const task = pending.get(index)
    if (task?.reader !== r) return pump()
    if (!frames) return failed()
    task.sent = performance.now()
    try {
      for (const frame of frames) {
        if (!r.path.live || r.path.dc.readyState !== 'open') break
        r.path.dc.send(frame)
        link.check(r.path)
      }
    } catch {
      r.path.dc.close()
      link.check(r.path)
    }
    pump()
  }
  function pump() {
    if (stopped) return
    const paths = link.paths(job.size)
    if (!paths.length) return
    const now = performance.now()
    for (const [i, task] of pending) {
      const r = task.reader
      if (paths.includes(r.path) && now - task.sent < 2000) continue
      // An unresponsive reader must not pin the last range of the transfer.
      if (r.reading && r.index === i) {
        r.worker?.terminate()
        r.worker = null
        r.reading = false
      }
      r.paused = true
      r.load--
      pending.delete(i)
      retries.push(i)
    }
    const available = paths.map((p) => readers.get(p) || reader(p))
    if (available.every((r) => r.paused)) for (const r of available) r.paused = false
    for (const r of available) {
      if (r.paused || r.reading || r.load >= rangeWindow || r.path.dc.bufferedAmount > 512 * 1024)
        continue
      if (!retries.length && cursor === total) break
      const index = retries.length ? retries.shift() : cursor++
      pending.set(index, { reader: r, sent: now })
      r.load++
      r.reading = true
      r.index = index
      if (r.worker) r.worker.postMessage({ index })
      else readLocal(r)
    }
  }
  link.onpaths = pump
  link.rangeAck = (token, index) => {
    const task = pending.get(index)
    if (stopped || token !== job.token || !task) return
    pending.delete(index)
    task.reader.load--
    job.bytes += Math.min(rangeSize, job.size - index * rangeSize)
    complete(job.bytes === job.size)
    pump()
  }
  return { pump, close }
}

export function rangeReceive(job: Incoming, data: ArrayBuffer, lane: Lane) {
  if (job.ending || data.byteLength < 9) return
  const header = new DataView(data)
  if (header.getUint32(0) !== job.token) return
  const frame = header.getUint32(4),
    index = Math.floor(frame / framesPerRange)
  const start = index * rangeSize,
    length = Math.min(rangeSize, job.size - start)
  if (data.byteLength - 8 !== Math.min(payloadSize, job.size - frame * payloadSize)) throw Error()
  const mask = 1 << (index % 8)
  const ack = () => {
    if (channel && 'written' in channel) channel.written(lane, job.token, index)
  }
  if (job.written![index >> 3] & mask) {
    if (frame % framesPerRange === 0) ack()
    return
  }
  let part = job.ranges.get(index)
  if (!part) {
    if (job.ranges.size >= maxBufferedRanges) return clearDownload(tr('文件接收不完整'))
    part = { data: new Uint8Array(length), seen: 0, bytes: 0 }
    job.ranges.set(index, part)
  }
  const slot = frame % framesPerRange
  if (part.seen & (1 << slot)) return
  part.seen |= 1 << slot
  part.data.set(new Uint8Array(data, 8), slot * payloadSize)
  part.bytes += data.byteLength - 8
  if (part.bytes !== length) return
  job
    .sink!.writeAt(start, part.data, index)
    .then(() => {
      if (job !== downloadJob) return
      job.ranges.delete(index)
      job.written![index >> 3] |= mask
      job.bytes = job.sink!.bytes
      watchWeb(job)
      if (job.meter) showMeter(job.meter, job)
      ack()
    })
    .catch((e) => {
      connectionLog.error('rx write', e)
      if (job === downloadJob) clearDownload(writeFailure(e))
    })
}
