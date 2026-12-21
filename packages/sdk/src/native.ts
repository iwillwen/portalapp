import type { Source, SharedFile } from './index'
type Job = { file: Source; id: string; offset: number; credit: number; busy: boolean; finished: boolean }
type Ticket = {
  id: string
  request: string
  resolve: (url: string) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}
// Compatibility with the HTTP-capable desktop and the original read-only CLI.
export class NativePeer {
  private ping: ReturnType<typeof setInterval>
  private queue: Job[] = []
  private ticket?: Ticket
  private count = 0
  private incoming: SharedFile[] = []
  private closed = false
  readonly sendOnly: boolean
  constructor(
    private dc: RTCDataChannel,
    private host: string,
    sendOnly: boolean,
    private events: {
      files: (files: SharedFile[]) => void
      sent: (fileId: string) => void
      error: (e: Error) => void
      progress: (id: string, bytes: number, size: number) => void
    },
  ) {
    this.sendOnly = sendOnly
    this.ping = setInterval(() => {
      if (dc.readyState === 'open') this.send('ping')
    }, 15000)
    dc.bufferedAmountLowThreshold = 262144
    dc.onbufferedamountlow = () => this.pump()
  }
  private send(op: string, fields = {}) {
    this.dc.send(JSON.stringify({ op, ...fields }))
  }
  upload(files: Source[]) {
    if (this.sendOnly) throw Error('READ_ONLY')
    if (this.queue.length + files.length > 500) throw Error('TOO_MANY_FILES')
    const ids = files.map((file) => {
      const id = crypto.randomUUID()
      this.queue.push({ file, id, offset: 0, credit: 0, busy: false, finished: false })
      return id
    })
    if (files.length === this.queue.length) this.start()
    return ids
  }
  private start() {
    const job = this.queue[0]
    if (job) this.send('upload', { name: job.file.name, size: job.file.size })
  }
  private async pump() {
    const job = this.queue[0]
    if (!job || job.finished || job.busy || !job.credit) return
    job.busy = true
    try {
      while (job.offset < job.file.size && job.credit && this.dc.bufferedAmount < 524288) {
        const chunk = await job.file.slice(job.offset, job.offset + 16384).arrayBuffer()
        if (this.queue[0] !== job) return
        if (!chunk.byteLength) throw Error('READ_FAILED')
        this.dc.send(chunk)
        job.offset += chunk.byteLength
        job.credit--
      }
      if (job.offset === job.file.size) {
        job.finished = true
        this.send('finish')
      }
    } catch {
      if (this.closed) return
      this.queue = []
      this.events.error(Error('SEND_FAILED'))
      if (this.dc.readyState === 'open') this.send('abortUpload')
    } finally {
      job.busy = false
    }
  }
  url(id: string) {
    if (this.ticket || this.closed) throw Error('UNAVAILABLE')
    const request = crypto.randomUUID()
    return new Promise<string>((resolve, reject) => {
      this.ticket = { id, request, resolve, reject, timer: setTimeout(() => this.cancel(), 15000) }
      try {
        this.send('download', { id, request })
      } catch {
        this.cancel()
      }
    })
  }
  private cancel() {
    if (!this.ticket) return
    clearTimeout(this.ticket.timer)
    this.ticket.reject(Error('UNAVAILABLE'))
    this.ticket = undefined
  }
  message(raw: string) {
    const m = JSON.parse(raw)
    const job = this.queue[0]
    switch (m.op) {
      case 'state':
        if (
          job &&
          Number.isSafeInteger(m.receiving?.bytes) &&
          m.receiving.bytes >= 0 &&
          m.receiving.bytes <= job.offset
        )
          this.events.progress(job.id, m.receiving.bytes, job.file.size)
        break
      case 'list':
        if (!Number.isInteger(m.count) || m.count < 0 || m.count > 1000) throw Error('INVALID_LIST')
        this.count = m.count
        this.incoming = []
        if (!m.count) this.events.files([])
        break
      case 'items':
        for (const f of m.items) {
          if (
            this.incoming.length >= this.count ||
            typeof f.name !== 'string' ||
            f.name.length > 255 ||
            !/^[a-f0-9]{64}$/.test(f.id) ||
            !Number.isSafeInteger(f.size) ||
            f.size < 0
          )
            throw Error('INVALID_FILE')
          this.incoming.push({
            id: f.id,
            name: f.name,
            size: f.size,
            source: f.source === 'computer' ? 'peer' : 'local',
          })
        }
        if (this.incoming.length === this.count) this.events.files(this.incoming)
        break
      case 'uploadCredit':
        if (job && Number.isInteger(m.n) && m.n > 0 && job.credit + m.n <= 64) {
          job.credit += m.n
          void this.pump()
        }
        break
      case 'uploaded':
        if (!job?.finished) throw Error('INVALID_STATE')
        this.queue.shift()
        this.events.progress(job.id, job.file.size, job.file.size)
        this.events.sent(job.id)
        this.start()
        break
      case 'uploadError':
        this.queue = []
        this.events.error(Error('UPLOAD_FAILED'))
        break
      case 'downloadError':
        this.cancel()
        break
      case 'downloadUrl': {
        const t = this.ticket
        if (!t || m.id !== t.id || m.request !== t.request) return
        const u = new URL(m.url)
        if (
          u.protocol !== 'http:' ||
          u.hostname !== this.host ||
          !u.port ||
          u.username ||
          u.password ||
          u.search ||
          u.hash ||
          !/^\/f\/[a-f0-9]{64}$/.test(u.pathname)
        )
          throw Error('INVALID_DOWNLOAD')
        clearTimeout(t.timer)
        this.ticket = undefined
        t.resolve(u.href)
      }
    }
  }
  close() {
    this.closed = true
    this.queue = []
    this.cancel()
    clearInterval(this.ping)
    this.dc.onbufferedamountlow = null
  }
}
