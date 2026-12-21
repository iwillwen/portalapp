import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const cli = process.env.PORTAL_TEST_CLI || 'packages/cli/portal.cjs'
const ips = execFileSync(process.execPath, [cli, 'list-ips'], { encoding: 'utf8' }).trim().split(/\s+/)
const ip = ips.at(-1)
const file = 'apps/web/src/i18n/locales.json'
const child = spawn(process.execPath, [cli, 'send', '--lan', '--ip', ip, '--json', '--', file], {
  detached: true,
})
try {
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const url = new URL(JSON.parse((await lines.next()).value).url)
  assert.equal(url.hostname, ip)
  const call = (op, key, extra = {}) =>
    fetch(url.origin + '/portal/' + op, {
      method: 'POST',
      headers: { 'X-Portal': key, ...extra },
      redirect: 'error',
    })
  const key = url.hash.slice(5)
  assert.equal((await call('join', key, { Origin: 'https://example.org' })).status, 403)
  const { session, sendOnly } = await (await call('join', key)).json()
  assert.equal(sendOnly, true)
  assert.equal((await call('join', key)).status, 409)
  assert.equal((await call('state', key)).status, 403)
  const state = await (await call('state', session)).json()
  assert.equal(state.phase, 'pending')
  assert.deepEqual(state.files, [])
  child.stdin.write(state.code + '\n')
  assert.equal(JSON.parse((await lines.next()).value).event, 'pending')
  assert.equal(JSON.parse((await lines.next()).value).event, 'ready')
  assert.equal((await call('upload', session, { 'X-Name': 'test', 'X-Size': '0' })).status, 403)
  const [item] = (await (await call('state', session)).json()).files
  const grant = await (
    await fetch(url.origin + '/portal/download', {
      method: 'POST',
      headers: { 'X-Portal': session, 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'download', id: item.id }),
    })
  ).json()
  assert.equal(new URL(grant.url).hostname, ip)
  assert.ok((await readFile(file)).equals(Buffer.from(await (await fetch(grant.url)).arrayBuffer())))
  assert.equal((await call('end', session)).status, 204)
  const old = await fetch(grant.url).catch(() => null)
  assert.ok(!old?.ok)
  console.log(
    'PASS HTTP send, selected IP, origin check, single use, approval, read-only and revocation',
  )
} finally {
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill()
  }
}
