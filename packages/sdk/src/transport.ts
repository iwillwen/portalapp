import { Pair } from './pair'
import { payloadSize } from './ranges'
export const rangeWindow = 4
// The first connection is already paired. Only negotiate through that channel.
// Each extra lane has its own ICE, DTLS and SCTP association, never a relay.
export const parallelThreshold = 1024 * 1024

export const blockWindow = 36

export type Transport = ReturnType<typeof peerTransport>
export type Path = Lane & { dc: RTCDataChannel; pc: RTCPeerConnection }
export type Reader = {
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
  timer?: ReturnType<typeof setTimeout>
  flush?: ReturnType<typeof setTimeout> | null
  batch?: { token: number; indices: Set<number> } | null
}
export function peerTransport(
  primary: RTCDataChannel,
  primaryPC: RTCPeerConnection,
  host: boolean,
  disconnect: () => void,
  connectionLog: {
    note(message: string): void
    monitor(pc: RTCPeerConnection, live: () => boolean): void
  },
  createPC = () => new RTCPeerConnection({ iceServers: [] }),
  ranges = true,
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
    ackTimer: ReturnType<typeof setTimeout> | null = null,
    recovery: ReturnType<typeof setTimeout> | undefined,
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
      } else if (!lane.flush) lane.flush = globalThis.setTimeout(flush, 20)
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
  const retry = globalThis.setInterval(() => {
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
    recovery = globalThis.setTimeout(() => {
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
            link.ranges = ranges && m.ranges === true
            if (!host) primary.send(JSON.stringify({ op: 'parallel-v1', ranges }))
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
          ackTimer = globalThis.setTimeout(() => {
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
      const pc = (lane.pc = createPC())
      const live = () => !closed && lane.live
      connectionLog.monitor(pc, live)
      lane.timer = globalThis.setTimeout(() => drop(lane), 12000)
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

  if (host) primary.send(JSON.stringify({ op: 'parallel-v1', ranges }))
  return link
}

// A bounded send window keeps at most 36 frames in flight per direction.
// Reschedule only unacknowledged frames on a lost or stalled path.
export function stripedSend(
  link: Transport,
  job: { file: Pick<Blob, 'slice'>; size: number; token: number; bytes: number },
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
  const timer = globalThis.setInterval(pump, 350)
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
