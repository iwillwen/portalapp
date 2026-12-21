const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const { buildSync } = require('esbuild')
const { outputFiles } = buildSync({
  entryPoints: ['apps/web/src/transfer/wake.ts'],
  write: false, format: 'iife', globalName: 'wake',
})
const document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const window = new EventTarget()
const navigator = {}
const { keepAwake, resetWakeLock } = runInNewContext(outputFiles[0].text + ';wake', {
  document, window, navigator,
})
const tick = () => new Promise(resolve => setImmediate(resolve))
function visibility(state) {
  document.visibilityState = state
  document.dispatchEvent(new Event('visibilitychange'))
}

;(async () => {
  const a = {}, b = {}
  keepAwake(a, true) // unsupported
  resetWakeLock()
  navigator.wakeLock = { async request() { throw Error('denied') } }
  keepAwake(a, true)
  await tick()
  resetWakeLock()

  let requests = 0, releases = 0, resolve
  navigator.wakeLock.request = type => {
    requests++
    assert.equal(type, 'screen')
    return new Promise(done => {
      const lock = new EventTarget()
      lock.release = async () => {
        releases++
        lock.dispatchEvent(new Event('release'))
      }
      resolve = () => done(lock)
    })
  }
  keepAwake(a, true)
  keepAwake(b, true)
  assert.equal(requests, 1)
  resolve()
  await tick()
  keepAwake(a, false)
  assert.equal(releases, 0)
  visibility('hidden')
  assert.equal(releases, 1)
  visibility('visible')
  assert.equal(requests, 2)
  resetWakeLock() // disconnect while acquisition is pending
  resolve()
  await tick()
  assert.equal(releases, 2)
  visibility('visible')
  assert.equal(requests, 2)
  console.log('PASS wake lock fallback, concurrent transfers, visibility and disconnect')
})().catch(error => { console.error(error); process.exitCode = 1 })
