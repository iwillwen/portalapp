import { Portal } from './session-sdk.mjs'
import { joinLocal } from './http.mjs'
import { openAsBlob } from 'node:fs'
import { mkdir, open, link, unlink, lstat, readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { basename, resolve, parse, join } from 'node:path'
import { parseArgs } from 'node:util'
import QRCode from 'qrcode'

const options = {
  lan: { type: 'boolean' },
  json: { type: 'boolean' },
  qr: { type: 'boolean' },
  svg: { type: 'string' },
  'link-stdin': { type: 'boolean' },
  'qr-image': { type: 'string' },
  'receive-dir': { type: 'string' },
}
const problem = (code) => {
  throw Error(code)
}
async function image(path) {
  if ((await lstat(path)).size > 16 * 1024 * 1024) problem('IMAGE_TOO_LARGE')
  const data = await readFile(path)
  const { default: decode } = await import('jsqr')
  let bitmap
  if (data[0] === 137) {
    if (data.readUInt32BE(16) * data.readUInt32BE(20) > 16e6) problem('IMAGE_TOO_LARGE')
    const { PNG } = await import('pngjs')
    bitmap = PNG.sync.read(data)
  } else {
    const jpeg = await import('jpeg-js')
    bitmap = jpeg.decode(data, { maxResolutionInMP: 16, maxMemoryUsageInMB: 160 })
  }
  return (
    decode(new Uint8ClampedArray(bitmap.data), bitmap.width, bitmap.height)?.data ??
    problem('INVALID_QR')
  )
}

async function source(path) {
  if (!(await lstat(path)).isFile()) problem('NOT_A_FILE')
  const blob = await openAsBlob(resolve(path))
  return { name: basename(path), size: blob.size, slice: blob.slice.bind(blob) }
}

// Untrusted names never choose a path. Publish only after close, without overwriting.
async function destination(dir, file) {
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, '.portal-' + randomUUID() + '.part')
  const handle = await open(tmp, 'wx', 0o600)
  let name =
    file.name
      .replace(/[\x00-\x1f\x7f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g, '_')
      .replace(/^[. ]+|[. ]+$/g, '') || 'file'
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name
  while (Buffer.byteLength(name) > 220) name = name.slice(0, -1)
  const parts = parse(name)
  let path
  const abort = async () => {
    await handle.close()
    await unlink(tmp).catch(() => {})
  }
  return {
    get path() {
      return path
    },
    abort,
    async write(chunk) {
      await handle.writeFile(chunk)
    },
    async close() {
      await handle.close()
      for (let i = 0; i < 10000; i++) {
        const target = join(dir, i ? parts.name + ' (' + i + ')' + parts.ext : name)
        try {
          await link(tmp, target)
        } catch (e) {
          if (e.code === 'EEXIST') continue
          throw e
        }
        path = target
        await unlink(tmp)
        return
      }
      problem('NAME_CONFLICT')
    },
  }
}

export async function run() {
  const [mode, ...args] = process.argv.slice(2)
  const { values: v, positionals } = parseArgs({ args, options, allowPositionals: true })
  const dir = resolve(v['receive-dir'] ?? '.')
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const lines = input[Symbol.asyncIterator]()
  const host = mode === 'start'
  if (
    !host &&
    Number(!!v['link-stdin']) + Number(!!v['qr-image']) + Number(positionals.length > 0) !== 1
  )
    problem('ONE_INVITE_REQUIRED')
  if (host && (v['link-stdin'] || v['qr-image'])) problem('UNEXPECTED_INVITE')
  const target = host
    ? null
    : v['link-stdin']
      ? (await lines.next()).value
      : v['qr-image']
        ? await image(v['qr-image'])
        : positionals.shift()
  const sources = await Promise.all(positionals.map(source))
  let s
  if (!host && (v.lan || (target?.startsWith('http://') && target.includes('#lan-')))) {
    s = await joinLocal(target)
  } else {
    const { default: wrtc } = await import('@roamhq/wrtc')
    const p = new Portal({
      baseURL: process.env.QD_PUBLIC_BASE || 'https://portalapp.link/',
      createPeer: () => new wrtc.RTCPeerConnection({ iceServers: [] }),
    })
    s = host ? await p.create() : await p.join(target)
  }
  const print = (event, data = {}) => {
    if (v.json) return console.log(JSON.stringify({ event, ...data }))
    if (event === 'invite') console.log(data.url + '\nID  ' + data.id)
    else if (event === 'pending')
      console.log(
        'Pairing code: ' +
          data.code +
          (host ? '  •  allow ' + data.code + ' / reject' : '  •  waiting for approval'),
      )
    else if (event === 'files')
      for (const f of data.files) console.log(f.id, f.source, JSON.stringify(f.name), f.size)
    else if (event === 'progress') console.error(data.direction, data.bytes + '/' + data.size)
    else console.log(event, data.path ?? data.message ?? data.fileId ?? '')
  }
  let active,
    closing = false
  const pending = new Set()
  const report = (e) =>
    print('error', {
      message: /^[A-Z0-9_]+$/.test(e?.message) ? e.message : e?.code || 'COMMAND_FAILED',
    })
  const quit = async () => {
    if (closing) return
    closing = true
    s.close()
    input.close()
    await Promise.allSettled([...pending])
    print('ended')
    setTimeout(() => process.exit(process.exitCode || 0), 450)
  }
  process.on('SIGINT', quit)
  process.on('SIGTERM', quit)
  s.on('closed', quit)
  s.on('error', report)
  s.on('pending', (data) => print('pending', data))
  s.on('files', (files) => print('files', { files }))
  s.on('sent', (data) => print('sent', data))
  const last = new Map()
  s.on('progress', (data) => {
    const now = Date.now()
    if (data.bytes === data.size || now - (last.get(data.direction) ?? 0) > 200) {
      last.set(data.direction, now)
      print('progress', data)
    }
  })
  if (host) {
    const { id, url, expiresAt } = s.invitation
    if (v.svg) await writeFile(v.svg, s.invitation.toQR(), { flag: 'wx', mode: 0o600 })
    if (v.qr) console.error(await QRCode.toString(url, { type: 'terminal', small: true }))
    print('invite', { id, url, expiresAt })
  } else if (s.code) print('pending', { code: s.code })
  s.ready()
    .then(() => {
      print('ready')
      if (sources.length) s.share(sources)
      if (!v.json) console.error('share <path> • list • download <id> • cancel • revoke <id> • close')
    })
    .catch((e) => {
      if (!closing) report(e)
    })
  const receive = async (id) => {
    if (active) problem('BUSY')
    const file = s.files().find((f) => f.source === 'peer' && f.id === id)
    if (!file) problem('UNAVAILABLE')
    const abort = (active = new AbortController())
    let sink
    try {
      sink = await destination(dir, file)
      await s.download(id, { writable: sink, signal: abort.signal })
      print('saved', { fileId: id, path: sink.path })
    } catch (e) {
      await sink?.abort()
      throw e
    } finally {
      active = null
    }
  }
  for (;;) {
    const { done, value } = await lines.next()
    if (done || closing) break
    try {
      const [cmd, ...rest] = value.trim().split(' ')
      const arg = rest.join(' ')
      const m = v.json ? JSON.parse(value) : { command: cmd, id: arg, path: arg, code: arg }
      switch (m.command) {
        case 'allow':
          s.allow(m.code)
          break
        case 'reject':
          s.reject()
          break
        case 'share':
          s.share([await source(m.path)])
          break
        case 'list':
          print('files', { files: s.files() })
          break
        case 'download': {
          const task = receive(m.id)
            .catch(report)
            .finally(() => pending.delete(task))
          pending.add(task)
          break
        }
        case 'revoke':
          s.revoke(m.id)
          break
        case 'cancel':
          active?.abort()
          break
        case 'close':
          return quit()
        default:
          problem('UNKNOWN_COMMAND')
      }
    } catch (e) {
      report(e)
    }
  }
  await quit()
}
