import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { randomBytes } from 'node:crypto'
import QRCode from 'qrcode'
const dir = await mkdtemp(join(tmpdir(), 'portal-'))
const local = process.argv[2] === '--lan'
const children = []
function cli(...args) {
  const p = spawn(
    process.execPath,
    [
      process.env.PORTAL_TEST_CLI || 'packages/cli/portal.cjs',
      ...args,
      ...(local ? ['--lan'] : []),
      '--json',
      '--receive-dir',
      dir,
    ],
    { env: { ...process.env, QD_PUBLIC_BASE: local ? 'https://unused.invalid/' : process.argv[2] } },
  )
  children.push(p)
  const stdout = createInterface({ input: p.stdout })[Symbol.asyncIterator]()
  p.stderr.on('data', () => console.error('stderr from cli'))
  return {
    send(m) {
      p.stdin.write(JSON.stringify(m) + '\n')
    },
    async next(name, check = () => true) {
      const timeout = setTimeout(() => p.kill('SIGKILL'), 35000)
      try {
        for (;;) {
          const line = await stdout.next()
          assert.ok(!line.done, 'closed waiting for ' + name)
          const e = JSON.parse(line.value)
          if (e.event === 'error') throw Error(e.message)
          if (e.event === name && check(e)) return e
        }
      } finally {
        clearTimeout(timeout)
      }
    },
  }
}
try {
  const a = cli('start', '--qr', '--svg', join(dir, 'invite.svg'))
  const inv = await a.next('invite')
  if (local) assert.match(inv.url, /^http:\/\/([0-9.]+):\d+\/s\/[^#]+#lan-[a-f0-9]{64}$/)
  else assert.match(inv.id, /^[A-Z2-9]{8}$/)
  const qr = join(dir, 'invite.png')
  await QRCode.toFile(qr, inv.url, { scale: 7 })
  const b = cli('join', '--qr-image', qr)
  const { code } = await a.next('pending')
  assert.equal((await b.next('pending')).code, code)
  a.send({ command: 'allow', code })
  await Promise.all([a.next('ready'), b.next('ready')])
  const buffers = [randomBytes(5242887), randomBytes(3145810)]
  const peers = [a, b]
  await Promise.all(
    peers.map(async (p, i) => {
      const path = join(dir, '中文 ' + i + '.bin')
      await writeFile(path, buffers[i])
      p.send({ command: 'share', path })
    }),
  )
  const files = await Promise.all(
    peers.map(async (p, i) => {
      if (local && i === 0) {
        const saved = await p.next('saved')
        assert.ok((await readFile(saved.path)).equals(buffers[1]))
        return
      }
      const msg = await p.next('files', (e) => e.files.some((f) => f.source === 'peer'))
      return msg.files.find((f) => f.source === 'peer')
    }),
  )
  await Promise.all(
    peers.map(async (p, i) => {
      if (local && i === 0) return
      p.send({ command: 'download', id: files[i].id })
      const saved = await p.next('saved')
      assert.match(saved.path, /\(1\)\.bin$/)
      assert.ok((await readFile(saved.path)).equals(buffers[1 - i]))
    }),
  )
  a.send({ command: 'close' })
  await b.next('ended')
  console.log('PASS CLI QR, approval, simultaneous transfers, collision, close')
} finally {
  children.forEach((p) => p.kill())
  await rm(dir, { recursive: true, force: true })
}
