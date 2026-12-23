import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// Only signaling is stubbed. The two stdio servers exchange real WebRTC data.
const rooms = new Map()
const relay = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const { op, id, envelope } = JSON.parse(body)
  let response = null
  if (op === 'create') rooms.set(id, { offer: envelope })
  if (op === 'get') response = rooms.get(id).offer
  if (op === 'answer') rooms.get(id).answer = envelope
  if (op === 'take') response = rooms.get(id)?.answer ?? null
  if (op === 'cancel') rooms.delete(id)
  res.end(JSON.stringify(response))
})
await new Promise(resolve => relay.listen(0, '127.0.0.1', resolve))
const dir = await mkdtemp(join(tmpdir(), 'portal-mcp-'))
const clients = []
async function connect(label) {
  const c = new Client({ name: label, version: '1' })
  clients.push(c)
  await c.connect(new StdioClientTransport({
    command: process.execPath, args: [process.env.MCP_ENTRY || 'server.mjs'],
    env: { PORTAL_DIR: join(dir, label), QD_PUBLIC_BASE: 'http://127.0.0.1:' + relay.address().port + '/' },
  }))
  assert.equal((await c.listTools()).tools.length, 9)
  return async (name, args = {}, error = false) => {
    const r = await c.callTool({ name: 'portal_' + name, arguments: args })
    assert.equal(!!r.isError, error, name + (r.isError ? r.content[0].text : ''))
    if (error) return
    if (name === 'create') assert.equal(r.content[1].mimeType, 'image/png')
    return JSON.parse(r.content[0].text)
  }
}
async function until(call, check) {
  for (let i = 0; i < 150; i++) {
    const state = await call('status')
    if (check(state)) return state
    await sleep(100)
  }
  throw Error('Session timeout ' + check)
}
try {
  const a = await connect('a'), b = await connect('b')
  const { id } = await a('create')
  await a('create', {}, true)
  await b('join', { invite: id })
  const { code } = await until(b, s => s.code)
  assert.equal((await until(a, s => s.state === 'pending')).code, undefined)
  await a('allow', { code: code === '1234' ? '4321' : '1234' }, true)
  await a('allow', { code })
  await until(b, s => s.state === 'ready')
  console.log('PASS tools, QR, pairing and invalid code')
  const bytes = randomBytes(1200123)
  const out = join(dir, 'a', 'outbox')
  await mkdir(out, { recursive: true })
  await writeFile(join(out, '测试.bin'), bytes)
  await a('share', { name: '../secret' }, true)
  if (process.platform !== 'win32') {
    await symlink(join(out, '测试.bin'), join(out, 'link'))
    await a('share', { name: 'link' }, true)
  }
  const { ids: [file] } = await a('share', { name: '测试.bin' })
  await until(b, s => s.files.some(f => f.id === file))
  const target = { id: file, name: 'copy.bin' }
  const saved = await b('receive', target)
  assert.deepEqual(await readFile(saved.path), bytes)
  await writeFile(saved.path, 'keep')
  await b('receive', target, true)
  assert.equal(await readFile(saved.path, 'utf8'), 'keep')
  assert.deepEqual(await readdir(join(dir, 'b', 'inbox')), ['copy.bin'])
  await a('revoke', { id: file })
  await until(b, s => !s.files.length)
  const { ids: [note] } = await b('share_text', { text: '你好 Portal' })
  await until(a, s => s.files.some(f => f.id === note))
  const result = await a('receive', { id: note, name: 'hello.txt' })
  assert.equal(await readFile(result.path, 'utf8'), '你好 Portal')
  await a('close')
  await until(b, s => s.state === 'closed')
  console.log('PASS bidirectional transfer, byte equality, path isolation, no overwrite, revoke and close')
} finally {
  await Promise.all(clients.map(c => c.close()))
  relay.close()
  await rm(dir, { recursive: true })
}
