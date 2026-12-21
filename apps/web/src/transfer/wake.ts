// One screen lock per document, shared by concurrent sends and receives.
const transfers = new Set<object>()
let sentinel: WakeLockSentinel | undefined
let pending = false
let suspended = false

function wanted() {
  return transfers.size > 0 && !suspended && document.visibilityState === 'visible'
}

function release() {
  const old = sentinel
  sentinel = undefined
  void old?.release().catch(() => {})
}

async function sync() {
  if (!wanted()) return release()
  if (sentinel || pending || !navigator.wakeLock) return
  pending = true
  try {
    const lock = await navigator.wakeLock.request('screen')
    if (lock.released) return
    sentinel = lock
    lock.addEventListener('release', () => {
      // Respect OS revocation. Retry on the next foreground or transfer event.
      if (sentinel === lock) sentinel = undefined
    }, { once: true })
    // A transfer can finish or the tab can hide before request() resolves.
    if (!wanted()) release()
  } catch {
    // Power-saving mode or Permissions Policy may deny the request.
  } finally {
    pending = false
  }
}

export function keepAwake(task: object, active: boolean) {
  if (transfers.has(task) === active) return
  if (active) transfers.add(task)
  else transfers.delete(task)
  if (active || !transfers.size) void sync()
}

export function resetWakeLock() {
  transfers.clear()
  release()
}

document.addEventListener('visibilitychange', sync)
window.addEventListener('pagehide', () => {
  suspended = true
  release()
})
window.addEventListener('pageshow', () => {
  suspended = false
  void sync()
})
