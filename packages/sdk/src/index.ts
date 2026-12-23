import { NativePeer } from './native'
import { Exchange, Pair } from './pair'
import { parseInvite, register } from './invite'
import { peerTransport, stripedSend, blockWindow, type Transport } from './transport'
import { payloadSize } from './ranges'

export type Invitation = Awaited<ReturnType<typeof register>>['invitation']
export type SharedFile = { id: string; name: string; size: number; text?: string; source: 'local' | 'peer' }
export type Source = Pick<File, 'name' | 'size' | 'slice'>
export type Progress = {
  fileId: string
  transferId: string
  direction: 'send' | 'receive'
  bytes: number
  size: number
}
type Events = {
  pending: { code: string }
  ready: void
  files: SharedFile[]
  progress: Progress
  saved: { fileId: string }
  sent: { fileId: string }
  error: Error
  closed: void
}
type Timer = ReturnType<typeof setTimeout>
type Writer = {
  write(chunk: Uint8Array): Promise<unknown>
  close(): Promise<unknown>
  abort(reason?: unknown): Promise<unknown>
}
type Receive = {
  file: SharedFile
  writer: Writer
  token: number
  bytes: number
  next: number
  parts: Map<number, Uint8Array>
  writing: boolean
  ending: boolean
  resolve: () => void
  reject: (err: Error) => void
  cleanup: () => void
  timer?: Timer
}
type Send = {
  id: string
  file: Source
  size: number
  token: number
  bytes: number
  stripes?: ReturnType<typeof stripedSend>
  timer?: Timer
  ending?: boolean
}
export type Options = { baseURL: string; signaling?: string; createPeer?: () => RTCPeerConnection }
// Only the separately bundled official CLI targets the hosted pairing service.
declare const __PORTAL_CLI__: boolean
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const valid = (f: Source | SharedFile) =>
  typeof f.name === 'string' &&
  f.name.length > 0 &&
  f.name.length <= 255 &&
  Number.isSafeInteger(f.size) &&
  f.size >= 0 &&
  f.size <= payloadSize * 0xffffffff
const error = (e: unknown) => (e instanceof Error ? e : Error('TRANSFER_FAILED'))

export class Portal {
  private base: URL
  private endpoint: URL
  private make: () => RTCPeerConnection
  constructor(options: Options) {
    if (!options?.baseURL) throw Error('BASE_URL_REQUIRED')
    this.base = new URL(options.baseURL)
    if (!this.base.pathname.endsWith('/')) this.base.pathname += '/'
    this.endpoint = options.signaling
      ? new URL(options.signaling, globalThis.location?.href ?? this.base)
      : new URL('pair', this.base)
    for (const url of [this.base, this.endpoint]) {
      if (
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        !(
          url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
        )
      )
        throw Error('INVALID_ENDPOINT')
    }
    if (typeof __PORTAL_CLI__ === 'undefined' || !__PORTAL_CLI__) {
      const host = this.endpoint.hostname.replace(/\.$/, '')
      if (['portalapp.link', 'www.portalapp.link', 'portalapp.pages.dev'].includes(host))
        throw Error('SELF_HOSTED_SIGNALING_REQUIRED')
    }
    this.make = options.createPeer ?? (() => new RTCPeerConnection({ iceServers: [] }))
  }
  parseInvite(input: string) {
    return parseInvite(input.trim(), this.base)
  }
  async create() {
    const pc = this.make()
    try {
      const dc = pc.createDataChannel('portal-v1', { ordered: true, protocol: 'portal-rtc-v1' })
      await pc.setLocalDescription(await pc.createOffer())
      await Pair.gather(pc)
      const { mail, invitation } = await register(
        'web~' + Pair.pack(pc.localDescription!.sdp, true),
        this.base,
        (id) => Exchange.open(id, this.endpoint),
      )
      const session = new Session(pc, this.make, true)
      session.listen(dc)
      session.waitForAnswer(mail, invitation.expiresAt)
      return Object.assign(session, { invitation })
    } catch (e) {
      pc.close()
      throw e
    }
  }
  async join(input: string) {
    const invite = this.parseInvite(input)
    const mail = await Exchange.open(invite.id ?? invite.offer.split('~')[7], this.endpoint, !invite.id)
    const offer = Pair.unpack(invite.offer ?? (await mail('get')), 'offer')
    if (offer.native && invite.id) throw Error('UNSUPPORTED_OFFER')
    const pc = this.make()
    const session = new Session(pc, this.make, false, offer.native ? offer.host : undefined)
    try {
      pc.ondatachannel = (e) => session.listen(e.channel)
      await pc.setRemoteDescription(offer.description)
      await pc.setLocalDescription(await pc.createAnswer())
      if (offer.native) await mail('reply', Pair.pack(pc.localDescription!.sdp, false))
      else {
        await Pair.gather(pc)
        await mail('answer', 'reply~' + Pair.pack(pc.localDescription!.sdp, true))
      }
      return session
    } catch (e) {
      session.close()
      throw e
    }
  }
}

export class Session {
  private listeners = new EventTarget()
  private native?: NativePeer
  private nativeCancel?: AbortController
  get protocol() {
    return this.nativeHost ? 'portal-http-v1' : 'portal-rtc-v1'
  }
  get sendOnly() {
    return this.native?.sendOnly ?? false
  }
  private dc?: RTCDataChannel
  private link?: Transport
  private mail?: Awaited<ReturnType<typeof Exchange.open>>
  private timer?: Timer
  private local = new Map<string, Source>()
  private items = new Map<string, SharedFile>()
  private tx?: Send
  private rx?: Receive
  private phase: 'connecting' | 'pending' | 'ready' | 'closed' = 'connecting'
  private digits = ''
  get state() {
    return this.phase
  }
  get code() {
    return this.digits
  }
  get paths() {
    return this.link?.paths(Infinity).length ?? 0
  }
  constructor(
    private pc: RTCPeerConnection,
    private make: () => RTCPeerConnection,
    readonly host: boolean,
    private nativeHost?: string,
  ) {
    this.deadline(45000)
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        if (this.link) this.link.primaryFailed()
        else this.fail(Error('LAN_UNREACHABLE'))
      }
    }
  }
  on<K extends keyof Events>(name: K, fn: (value: Events[K]) => void) {
    const handler = (e: Event) => fn((e as CustomEvent<Events[K]>).detail)
    this.listeners.addEventListener(name, handler)
    return () => this.listeners.removeEventListener(name, handler)
  }
  private emit<K extends keyof Events>(name: K, detail: Events[K]) {
    this.listeners.dispatchEvent(new CustomEvent(name, { detail }))
  }
  private deadline(ms: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.fail(Error('PAIR_TIMEOUT')), ms)
  }
  private fail(e: unknown) {
    if (this.phase === 'closed') return
    this.emit('error', error(e))
    this.close()
  }
  /** @internal */
  async waitForAnswer(mail: Awaited<ReturnType<typeof Exchange.open>>, expires: number) {
    this.mail = mail
    this.deadline(expires - Date.now())
    try {
      while (this.mail) {
        const answer = await mail('take')
        if (!this.mail) return
        if (!answer) {
          await sleep(900)
          continue
        }
        this.mail = undefined
        this.deadline(30000)
        await this.pc.setRemoteDescription(Pair.unpack(answer, 'answer').description)
      }
    } catch (e) {
      this.fail(e)
    }
  }
  /** @internal */
  listen(dc: RTCDataChannel) {
    if (this.dc || this.phase === 'closed' || dc.label !== 'portal-v1' || dc.protocol !== this.protocol)
      return dc.close()
    this.dc = dc
    dc.binaryType = 'arraybuffer'
    dc.onclose = () => this.close()
    dc.onmessage = ({ data }) => {
      try {
        if (typeof data !== 'string' || data.length > 16384) throw Error('INVALID_STATE')
        const m = JSON.parse(data)
        if (m.op === 'ended' || m.op === 'end') return this.close()
        if (this.native) return this.native.message(data)
        if (this.host) {
          if (m.op !== 'ping') throw Error('INVALID_STATE')
          return
        }
        if (this.nativeHost && m.op === 'list' && m.count === 0) return
        if (m.op !== 'state') throw Error('INVALID_STATE')
        if (m.phase === 'ready') return this.activate(m.sendOnly === true)
        if (this.phase === 'connecting' && m.phase === 'pending' && /^\d{4}$/.test(m.code))
          this.pending(m.code)
      } catch (e) {
        this.fail(e)
      }
    }
    if (this.host)
      dc.onopen = () => {
        const code = String(crypto.getRandomValues(new Uint16Array(1))[0] % 10000).padStart(4, '0')
        dc.send(JSON.stringify({ op: 'state', phase: 'pending', code, seconds: 60 }))
        this.pending(code)
      }
  }
  private pending(code: string) {
    this.phase = 'pending'
    this.digits = code
    this.deadline(60000)
    this.emit('pending', { code })
  }
  allow(code: string) {
    if (!this.host || this.phase !== 'pending' || this.digits !== code)
      throw Error('INVALID_CONFIRMATION')
    this.dc!.send(JSON.stringify({ op: 'state', phase: 'ready' }))
    this.activate()
  }
  reject() {
    this.close()
  }
  ready(): Promise<void> {
    if (this.state === 'ready') return Promise.resolve()
    if (this.state === 'closed') return Promise.reject(Error('CLOSED'))
    return new Promise((resolve, reject) => {
      const off = this.on('ready', () => {
        end()
        off()
        resolve()
      })
      const end = this.on('closed', () => {
        off()
        end()
        reject(Error('CLOSED'))
      })
    })
  }
  private activate(sendOnly = false) {
    clearTimeout(this.timer)
    if (this.nativeHost) {
      this.native = new NativePeer(this.dc!, this.nativeHost, sendOnly, {
        files: (items) => {
          this.items = new Map(items.map((f) => [f.id, f]))
          this.emit('files', this.files())
        },
        sent: (fileId) => this.emit('sent', { fileId }),
        error: (e) => this.emit('error', e),
        progress: (id, bytes, size) => this.progress(id, 'send', bytes, size, 0),
      })
    } else {
      const link = (this.link = peerTransport(
        this.dc!,
        this.pc,
        this.host,
        () => this.close(),
        { note() {}, monitor() {} },
        this.make,
        false,
      ))
      link.onmessage = ({ data }) => {
        try {
          if (typeof data === 'string') this.control(data)
          else this.chunk(data)
        } catch (e) {
          this.fail(e)
        }
      }
    }
    this.phase = 'ready'
    this.digits = ''
    this.emit('ready', undefined)
  }
  files() {
    return Array.from(this.items.values(), (f) => ({ ...f }))
  }
  private send(op: string, fields = {}) {
    if (this.phase !== 'ready') throw Error('NOT_READY')
    this.link!.send(JSON.stringify({ op, ...fields }))
  }
  shareText(text: string) {
    const bytes = new TextEncoder()
    if (this.native) throw Error('UNSUPPORTED_PROTOCOL')
    if (!text.trim() || bytes.encode(text).length > 4096 ||
        bytes.encode(JSON.stringify(JSON.stringify(text))).length > 14000)
      throw Error('INVALID_TEXT')
    return this.publish([new File([text], 'Portal-' + Date.now() + '.txt', { type: 'text/plain' })], text)
  }
  share(files: Source[]) {
    return this.publish(files)
  }
  private publish(files: Source[], text?: string) {
    if (this.local.size + files.length > 1000 || !files.every(valid)) throw Error('INVALID_FILE')
    if (this.native) return this.native.upload(files)
    const ids = files.map((file) => {
      const id = crypto.randomUUID()
      const info = { id, name: file.name, size: file.size, ...(text !== undefined ? { text } : {}) }
      this.send('add', info)
      this.link!.prepare(file.size)
      this.local.set(id, file)
      this.items.set(id, { ...info, source: 'local' })
      return id
    })
    this.emit('files', this.files())
    return ids
  }
  revoke(id: string) {
    if (!this.local.has(id) || this.tx?.id === id) throw Error('UNAVAILABLE')
    this.send('revoke', { id })
    this.local.delete(id)
    this.items.delete(id)
    this.emit('files', this.files())
  }
  private control(raw: string) {
    if (raw.length > 16384) throw Error('INVALID_FRAME')
    const m = JSON.parse(raw)
    switch (m.op) {
      case 'end':
      case 'ended':
        this.close()
        break
      case 'add':
        if (
          typeof m.id !== 'string' ||
          !/^[-a-f0-9]{36}$/.test(m.id) ||
          this.items.has(m.id) ||
          !valid(m) ||
          this.items.size - this.local.size >= 1000
        )
          throw Error('INVALID_FILE')
        const inline = typeof m.text === 'string' && m.size <= 4096 &&
          new TextEncoder().encode(m.text).length === m.size
        this.items.set(m.id, { id: m.id, name: m.name, size: m.size, source: 'peer',
          ...(inline ? { text: m.text } : {}) })
        this.link!.prepare(m.size)
        this.emit('files', this.files())
        break
      case 'revoke':
        if (this.items.get(m.id)?.source === 'peer') {
          if (this.rx?.file.id === m.id) this.cancelReceive(Error('REVOKED'))
          this.items.delete(m.id)
          this.emit('files', this.files())
        }
        break
      case 'webEnd':
        if (this.rx && this.rx.file.id === m.id) {
          this.rx.ending = true
          void this.flush(this.rx)
        }
        break
      case 'download':
        this.upload(m.id, m.token)
        break
      case 'written':
        if (this.tx?.token === m.token) this.tx?.stripes?.ack(m.n)
        break
      case 'received':
        if (this.tx?.ending && this.tx.id === m.id) {
          this.endSend()
          this.emit('sent', { fileId: m.id })
        }
        break
      case 'abortDownload':
        if (this.tx?.id === m.id) this.endSend()
        break
      case 'downloadError':
        if (this.rx?.file.id === m.id) this.cancelReceive(Error('UNAVAILABLE'))
        break
      case 'credit':
        if (this.tx && !this.tx.token && this.tx.id === m.id) this.tx.stripes?.ack(1)
        break
    }
  }
  private progress(
    id: string,
    direction: Progress['direction'],
    bytes: number,
    size: number,
    token: number,
  ) {
    this.emit('progress', { fileId: id, direction, bytes, size, transferId: id + '-' + token })
  }
  private endSend() {
    clearTimeout(this.tx?.timer)
    this.tx?.stripes?.close()
    this.tx = undefined
  }
  private upload(id: string, token: number) {
    const file = this.local.get(id)
    if (!file || this.tx) return this.send('downloadError', { id })
    const tx: Send = { file, id, size: file.size, token: token || 0, bytes: 0 }
    this.tx = tx
    const failed = () => {
      if (tx !== this.tx) return
      this.endSend()
      this.send('downloadError', { id })
      this.emit('error', Error('SEND_FAILED'))
    }
    const update = (done: boolean) => {
      clearTimeout(tx.timer)
      tx.timer = setTimeout(failed, 60000)
      if (done && !tx.ending) {
        tx.ending = true
        tx.stripes?.close()
        this.send('webEnd', { id, receipt: true })
      }
      this.progress(id, 'send', tx.bytes, tx.size, tx.token)
    }
    update(!file.size)
    if (!file.size) return
    if (this.link!.enabled && Number.isInteger(token) && token > 0 && token <= 0xffffffff) {
      tx.stripes = stripedSend(this.link!, tx, update, failed)
      void tx.stripes.pump()
      return
    }
    // An immediate download can arrive before parallel-v1 is negotiated.
    tx.token = 0
    let pos = 0,
      busy = false,
      credit = 8
    const pump = async () => {
      if (busy) return
      busy = true
      try {
        while (credit > 0 && pos < file.size) {
          const buf = await file.slice(pos, pos + 16384).arrayBuffer()
          if (this.tx !== tx) return
          if (!buf.byteLength) throw Error()
          this.link!.send(buf)
          credit--
          pos += buf.byteLength
        }
        if (pos === file.size && this.tx === tx) update(true)
      } catch {
        failed()
      } finally {
        busy = false
      }
    }
    tx.stripes = {
      pump,
      close() {},
      ack() {
        if (credit < 8) {
          credit++
          tx.bytes = Math.min(tx.size, tx.bytes + 16384)
          update(false)
          void pump()
        }
      },
    }
    void pump()
  }
  downloadUrl(id: string) {
    if (!this.native || this.items.get(id)?.source !== 'peer') throw Error('UNAVAILABLE')
    return this.native.url(id)
  }
  private async fetchNative(file: SharedFile, writer: Writer, signal?: AbortSignal) {
    const ac = (this.nativeCancel = new AbortController())
    const cancel = () => ac.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    let written = 0
    try {
      const url = await this.downloadUrl(file.id)
      const r = await fetch(url, {
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: ac.signal,
      })
      if (r.status !== 200 || !r.body || r.headers.get('content-length') !== String(file.size))
        throw Error('DOWNLOAD_FAILED')
      const reader = r.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        written += value.byteLength
        if (written > file.size) throw Error('INVALID_SIZE')
        await writer.write(value)
        this.progress(file.id, 'receive', written, file.size, 0)
      }
      if (written !== file.size) throw Error('INCOMPLETE')
      await writer.close()
      this.emit('saved', { fileId: file.id })
    } catch (e) {
      ac.abort()
      await writer.abort(e)
      throw e
    } finally {
      if ('releaseLock' in writer && typeof writer.releaseLock === 'function') writer.releaseLock()
      signal?.removeEventListener('abort', cancel)
      this.nativeCancel = undefined
    }
  }
  download(
    id: string,
    { writable, signal }: { writable: WritableStream<Uint8Array> | Writer; signal?: AbortSignal },
  ) {
    const file = this.items.get(id)
    if (!file || file.source !== 'peer' || this.rx || this.nativeCancel || this.phase !== 'ready')
      throw Error('UNAVAILABLE')
    signal?.throwIfAborted()
    const writer = 'getWriter' in writable ? writable.getWriter() : writable
    if (this.native) return this.fetchNative(file, writer, signal)
    const token = this.link!.enabled && file.size ? this.link!.token() : 0
    return new Promise<void>((resolve, reject) => {
      const cancel = () => this.cancelReceive(Error('CANCELLED'))
      signal?.addEventListener('abort', cancel, { once: true })
      const rx: Receive = {
        file,
        writer,
        token,
        bytes: 0,
        next: 0,
        parts: new Map(),
        writing: false,
        ending: false,
        resolve,
        reject,
        cleanup: () => {
          signal?.removeEventListener('abort', cancel)
          if ('releaseLock' in writer && typeof writer.releaseLock === 'function') writer.releaseLock()
        },
      }
      this.rx = rx
      this.watch(rx)
      try {
        this.send('download', { id, token, receipt: true, ranges: false })
      } catch (e) {
        this.cancelReceive(error(e))
      }
    })
  }
  private watch(rx: Receive) {
    clearTimeout(rx.timer)
    rx.timer = setTimeout(() => this.cancelReceive(Error('RECEIVE_TIMEOUT')), 45000)
  }
  private cancelReceive(e: Error) {
    const rx = this.rx
    if (!rx) return
    this.rx = undefined
    clearTimeout(rx.timer)
    if (this.phase === 'ready')
      try {
        this.send('abortDownload', { id: rx.file.id })
      } catch {}
    void rx.writer
      .abort(e)
      .catch(() => {})
      .finally(() => {
        rx.cleanup()
        rx.reject(e)
      })
  }
  private chunk(data: ArrayBuffer) {
    const rx = this.rx
    if (!rx || rx.ending) return
    if (!(data instanceof ArrayBuffer) || data.byteLength > 16384) throw Error('INVALID_FRAME')
    const head = new DataView(data)
    if (rx.token && head.getUint32(0) !== rx.token) return
    const i = rx.token ? head.getUint32(4) : rx.next + rx.parts.size
    if (i < rx.next || rx.parts.has(i)) return
    const part = new Uint8Array(data, rx.token ? 8 : 0)
    const size = rx.token ? payloadSize : 16384
    if (
      i >= rx.next + (rx.token ? blockWindow : 8) ||
      !part.length ||
      part.length !== Math.min(size, rx.file.size - i * size)
    )
      throw Error('INVALID_FRAME')
    rx.parts.set(i, part)
    void this.flush(rx)
  }
  private async flush(rx: Receive) {
    if (rx.writing) return
    rx.writing = true
    const id = rx.file.id
    try {
      while (rx.parts.has(rx.next)) {
        const part = rx.parts.get(rx.next)!
        await rx.writer.write(part)
        if (rx !== this.rx) return
        rx.parts.delete(rx.next++)
        rx.bytes += part.length
        this.watch(rx)
        if (!rx.token) this.send('credit', { id })
        else if (rx.next % 4 === 0 || rx.bytes === rx.file.size)
          this.send('written', { token: rx.token, n: rx.next })
        this.progress(id, 'receive', rx.bytes, rx.file.size, rx.token)
        if (rx !== this.rx) return
      }
      if (rx.ending) {
        if (rx.bytes !== rx.file.size) throw Error('INCOMPLETE')
        await rx.writer.close()
        if (rx !== this.rx) return
        clearTimeout(rx.timer)
        this.rx = undefined
        rx.cleanup()
        rx.resolve()
        this.send('received', { id })
        this.emit('saved', { fileId: id })
      }
    } catch (e) {
      if (rx === this.rx) this.cancelReceive(error(e))
    } finally {
      rx.writing = false
    }
  }
  close() {
    if (this.phase === 'closed') return
    clearTimeout(this.timer)
    const mail = this.mail
    this.mail = undefined
    void mail?.('cancel').catch(() => {})
    try {
      if (this.link) this.send('end')
      else if (this.dc?.readyState === 'open') this.dc.send('{"op":"ended"}')
    } catch {}
    this.phase = 'closed'
    this.cancelReceive(Error('CLOSED'))
    this.endSend()
    this.nativeCancel?.abort()
    this.native?.close()
    this.link?.close()
    this.local.clear()
    this.items.clear()
    setTimeout(() => this.pc.close(), 350)
    this.emit('closed', undefined)
  }
}
