import { tr } from './i18n'
import { Pair } from './pair'
import { connectionLog } from './ui'
import { writeFailure } from './save'
import { downloadJob, command, channel, clearDownload, showMeter, watchWeb } from './phone'
import { readRange, rangeSize, framesPerRange, payloadSize } from './ranges'
// The first connection is already paired. Only negotiate through that channel.
// Each extra lane has its own ICE, DTLS and SCTP association, never a relay.
export const parallelThreshold = 1024 * 1024

const blockWindow = 36

import type { Incoming, Outgoing } from './phone'
export type Transport = ReturnType<typeof peerTransport>
type Path = Lane & { dc: RTCDataChannel; pc: RTCPeerConnection }
type Reader = {
  path: Path
  worker: Worker | null
  load: number
  index: number
  reading: boolean
  paused: boolean
}
export type Lane = {
  id: number
  live: boolean
  dc?: RTCDataChannel
  pc?: RTCPeerConnection
  answered?: boolean
  timer?: number
  flush?: number | null
  batch?: { token: number; indices: Set<number> } | null
}
export function peerTransport(
  primary: RTCDataChannel,
  primaryPC: RTCPeerConnection,
  host: boolean,
  disconnect: () => void,
) {
  const lanes: Lane[] = [{ id: 0, dc: primary, pc: primaryPC, live: true }]
  const pending = new Map(),
    reorder = new Map(),
    retired = new Set()
  let closed = false,
    enabled = false,
    large = false,
    seq = 0,
    next = 1,
    ackTimer: number | null = null,
    recovery: number | undefined,
    serial = 0
  const usable = (l: Lane): l is Path =>
    !!l.pc &&
    l.live &&
    l.dc?.readyState === 'open' &&
    !['closed', 'failed'].includes(l.pc.connectionState) &&
    !['closed', 'failed'].includes(l.pc.sctp?.transport?.state ?? '')
  const open = () => lanes.filter(usable)
  const link = {
    ranges: false,
    onpaths: null as null | (() => void),
    onbufferedamountlow: null as null | (() => void),
    rangeAck: null as null | ((token: number, index: number) => void),
    onmessage: null as null | ((e: { data: string | ArrayBuffer; lane?: Lane }) => void),
    primaryFailed: () => drop(lanes[0]),
    get readyState() {
      return !closed && open().length ? 'open' : 'closed'
    },
    get bufferedAmount() {
      return primary.bufferedAmount
    },
    set bufferedAmountLowThreshold(n: number) {
      primary.bufferedAmountLowThreshold = n
    },
    get enabled() {
      return enabled
    },
    token() {
      return ++serial
    },
    prepare(size: number) {
      if (size < parallelThreshold) return
      large = true
      if (enabled && host) for (const id of [1, 2]) if (!lanes[id]) negotiate(id)
    },
    paths(size: number) {
      return size >= parallelThreshold ? open() : open().slice(0, 1)
    },
    check(lane: Lane) {
      if (!usable(lane)) drop(lane)
    },
    // Coalesce disk completions on each path. A late ACK on a retired path
    // is unnecessary: replay on a survivor is idempotent.
    written(lane: Lane, token: number, index: number) {
      if (closed || !usable(lane)) return
      if (lane.batch?.token !== token) lane.batch = { token, indices: new Set() }
      lane.batch.indices.add(index)
      if (lane.batch.indices.size >= rangeWindow) {
        clearTimeout(lane.flush ?? undefined)
        flush()
      } else if (!lane.flush) lane.flush = window.setTimeout(flush, 20)
      function flush() {
        lane.flush = null
        const batch = lane.batch!
        lane.batch = null
        if (closed || !usable(lane)) return
        try {
          lane.dc!.send(
            JSON.stringify({ op: 'rangeAck', token: batch.token, indices: [...batch.indices] }),
          )
        } catch {
          drop(lane)
        }
      }
    },
    send(data: string | ArrayBuffer) {
      if (closed) throw Error()
      if (typeof data !== 'string') return primary.send(data)
      if (!enabled) return primary.send(data)
      if (pending.size >= 2048) throw Error()
      const wire = JSON.stringify({ seq: ++seq, data })
      pending.set(seq, wire)
      control(wire)
    },
    close() {
      closed = true
      clearInterval(retry)
      clearTimeout(ackTimer ?? undefined)
      clearTimeout(recovery)
      for (const lane of lanes)
        if (lane) {
          clearTimeout(lane.timer)
          clearTimeout(lane.flush ?? undefined)
          // Allow the final disconnect frame to leave an auxiliary path.
          if (lane.id) setTimeout(() => lane.pc?.close(), 350)
        }
      pending.clear()
      reorder.clear()
      primary.onmessage = primary.onclose = primary.onbufferedamountlow = null
    },
  }
  function control(wire: string, alternate = false) {
    const paths = open()
    const lane = paths[alternate ? paths.length - 1 : 0]
    if (!lane) return
    try {
      lane.dc!.send(wire)
    } catch {
      drop(lane)
    }
  }
  // Control messages are ordered across failover. A cumulative ack permits
  // replaying unconfirmed commands without repeating an add, save or cancel.
  let lastAck = 0,
    checked = 0
  const retry = window.setInterval(() => {
    if (closed || !pending.size) return
    if (lastAck === checked) for (const wire of pending.values()) control(wire, true)
    checked = lastAck
  }, 1500)
  function drop(lane: Lane, notify = true) {
    if (closed || !lane.live) return
    lane.live = false
    connectionLog.note('RTC path dropped ' + lane.id)
    clearTimeout(lane.timer)
    lane.pc?.close()
    connectionLog.note('lane ' + lane.id + ' closed')
    if (!open().length) return disconnect()
    if (enabled && notify) retired.add(lane.id)
    // Coalesce simultaneous failures before selecting a surviving path.
    clearTimeout(recovery)
    recovery = window.setTimeout(() => {
      if (closed) return
      for (const wire of pending.values()) control(wire)
      for (const id of retired) link.send(JSON.stringify({ op: 'retire', id }))
      retired.clear()
      link.onpaths?.()
    }, 30)
  }
  function attach(lane: Lane, dc: RTCDataChannel) {
    lane.dc = dc
    dc.binaryType = 'arraybuffer'
    dc.onclose = () => drop(lane)
    dc.onerror = () => drop(lane)
    dc.onbufferedamountlow = () => link.onbufferedamountlow?.()
    dc.onmessage = ({ data }) => {
      if (closed || !lane.live) return
      try {
        if (typeof data !== 'string') {
          if (data.byteLength > 16384) throw Error()
          return link.onmessage?.({ data, lane })
        }
        if (data.length > 20000) throw Error()
        const m = JSON.parse(data)
        if (m.op === 'parallel-v1' && lane.id === 0) {
          if (!enabled) {
            enabled = true
            link.ranges = m.ranges === true
            if (!host) primary.send(JSON.stringify({ op: 'parallel-v1', ranges: true }))
            if (large) link.prepare(parallelThreshold)
          }
          return
        }
        if (link.ranges && m.op === 'rangeAck') {
          if (!Array.isArray(m.indices) || m.indices.length > 64) throw Error()
          for (const i of m.indices) link.rangeAck?.(m.token, i)
          return
        }
        if (!enabled || (lane.id === 0 && next === 1 && m.op)) return link.onmessage?.({ data, lane })
        if (Number.isSafeInteger(m.ack)) {
          if (m.ack > seq) throw Error()
          while (lastAck < m.ack) pending.delete(++lastAck)
          return
        }
        if (
          !Number.isSafeInteger(m.seq) ||
          m.seq < 1 ||
          m.seq >= next + 2048 ||
          typeof m.data !== 'string'
        )
          throw Error()
        if (m.seq >= next) reorder.set(m.seq, m.data)
        while (!closed && reorder.has(next)) {
          const raw = reorder.get(next)
          reorder.delete(next++)
          const cmd = JSON.parse(raw)
          if (cmd.op === 'retire' && [0, 1, 2].includes(cmd.id)) {
            if (lanes[cmd.id]) drop(lanes[cmd.id], false)
          } else if (cmd.op === 'lane') signal(cmd)
          else link.onmessage?.({ data: raw })
        }
        if (!ackTimer && !closed)
          ackTimer = window.setTimeout(() => {
            ackTimer = null
            if (!closed) control(JSON.stringify({ ack: next - 1 }))
          }, 20)
      } catch {
        disconnect()
      }
    }
  }
  function signal({ id, sdp }: { id: number; sdp: string }) {
    if ((id !== 1 && id !== 2) || typeof sdp !== 'string' || sdp.length > 1200) return
    if (!host && !lanes[id]) negotiate(id, sdp)
    else if (host && lanes[id]?.live && !lanes[id].answered) {
      const lane = lanes[id]
      lane.answered = true
      try {
        lane.pc!.setRemoteDescription(Pair.unpack(sdp, 'answer').description).catch(() => drop(lane))
      } catch {
        drop(lane)
      }
    }
  }
  async function negotiate(id: number, offer?: string) {
    const lane: Lane = (lanes[id] = { id, live: true })
    try {
      const pc = (lane.pc = new RTCPeerConnection({ iceServers: [] }))
      const live = () => !closed && lane.live
      connectionLog.monitor(pc, live)
      lane.timer = window.setTimeout(() => drop(lane), 12000)
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') drop(lane)
      }
      function bind(dc: RTCDataChannel) {
        if (
          !live() ||
          lane.dc ||
          dc.label !== 'portal-lane-' + id ||
          dc.protocol !== 'portal-parallel-v1'
        )
          return dc.close()
        attach(lane, dc)
        const ready = () => {
          if (!live()) return
          clearTimeout(lane.timer)
          connectionLog.note('lane ' + id + ' open')
          link.onpaths?.()
        }
        if (dc.readyState === 'open') ready()
        else dc.onopen = ready
      }
      if (host) {
        bind(
          pc.createDataChannel('portal-lane-' + id, { ordered: true, protocol: 'portal-parallel-v1' }),
        )
        await pc.setLocalDescription(await pc.createOffer())
      } else {
        const remote = Pair.unpack(offer!, 'offer')
        if (remote.native) throw Error()
        pc.ondatachannel = (e) => bind(e.channel)
        await pc.setRemoteDescription(remote.description)
        await pc.setLocalDescription(await pc.createAnswer())
      }
      await Pair.gather(pc)
      if (live())
        link.send(
          JSON.stringify({
            op: 'lane',
            id,
            sdp: (host ? 'web~' : 'reply~') + Pair.pack(pc.localDescription!.sdp, true),
          }),
        )
    } catch {
      drop(lane)
    }
  }
  attach(lanes[0], primary)

  if (host) primary.send(JSON.stringify({ op: 'parallel-v1', ranges: true }))
  return link
}

// A bounded send window keeps at most 36 frames in flight per direction.
// Reschedule only unacknowledged frames on a lost or stalled path.
export function stripedSend(
  link: Transport,
  job: Outgoing,
  complete: (done: boolean) => void,
  failed: () => void,
) {
  let first = 0,
    next = 0,
    cursor = 0,
    reading = false,
    stopped = false
  const total = Math.ceil(job.size / payloadSize)
  const outstanding = new Map()
  const timer = window.setInterval(pump, 350)
  function close() {
    stopped = true
    clearInterval(timer)
    outstanding.clear()
    link.onpaths = null
  }
  function dispatch(item: { frame: Uint8Array<ArrayBuffer>; path?: Path; at?: number }) {
    const paths = link.paths(job.size)
    const choices = paths.filter(
      (p) => (paths.length === 1 || p !== item.path) && p.dc.bufferedAmount < 512 * 1024,
    )
    if (!choices.length) return
    const path = choices[cursor++ % choices.length]
    try {
      item.path = path
      item.at = performance.now()
      path.dc.send(item.frame)
      link.check(path)
    } catch {
      path.dc.close()
      link.check(path)
    }
  }
  async function pump() {
    if (stopped || reading) return
    reading = true
    try {
      for (const item of outstanding.values()) {
        if (!item.path?.live || item.path.dc.readyState !== 'open' || performance.now() - item.at > 1800)
          dispatch(item)
      }
      while (!stopped && next < total && next < first + blockWindow) {
        const end = Math.min(total, first + blockWindow)
        const bytes = new Uint8Array(
          await job.file.slice(next * payloadSize, end * payloadSize).arrayBuffer(),
        )
        if (stopped) return
        if (bytes.length !== Math.min(job.size, end * payloadSize) - next * payloadSize) throw Error()
        for (let offset = 0; next < end; next++, offset += payloadSize) {
          const part = bytes.subarray(offset, offset + payloadSize)
          const frame = new Uint8Array(8 + part.length)
          const header = new DataView(frame.buffer)
          header.setUint32(0, job.token)
          header.setUint32(4, next)
          frame.set(part, 8)
          const item = { frame }
          outstanding.set(next, item)
          dispatch(item)
        }
      }
    } catch {
      if (!stopped) failed()
    } finally {
      reading = false
    }
  }
  link.onpaths = pump
  return {
    close,
    pump,
    ack(n: number) {
      if (stopped || !Number.isSafeInteger(n) || n <= first || n > next) return
      while (first < n) outstanding.delete(first++)
      job.bytes = Math.min(first * payloadSize, job.size)
      complete(first === total)
      if (first < total) pump()
    },
  }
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

const rangeWindow = 4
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
      r.worker = new Worker(new URL('./reader.worker.ts', import.meta.url), {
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
