import { tr } from '../i18n'
interface Controls {
  invite: HTMLCanvasElement
  preview: HTMLVideoElement
  scanner: HTMLDialogElement
  target: HTMLInputElement
  files: HTMLInputElement
  photo: HTMLInputElement
  scanPhoto: HTMLInputElement
  logText: HTMLTextAreaElement
  join: HTMLFormElement
}
export function $<K extends string>(id: K) {
  return document.getElementById(id) as K extends keyof Controls ? Controls[K] : HTMLButtonElement
}
let toastTimer: ReturnType<typeof setTimeout>
export function toast(message: string) {
  clearTimeout(toastTimer)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => {
    $('toast').hidden = true
  }, 3200)
}
export function phase(state: { phase: string; code?: string; seconds?: number }) {
  for (const section of document.querySelectorAll<HTMLElement>('main > section'))
    section.hidden = section.id !== state.phase
  const digits = document.querySelector('.digits')!
  if (state.phase === 'pending') {
    if (digits.textContent !== state.code)
      digits.replaceChildren(...[...state.code!].map((n) => element('span', n)))
    $('timer').textContent = tr('{} 秒后失效').replace('{}', String(state.seconds))
  } else digits.replaceChildren()
  if (state.phase !== 'ready') {
    $('progress').replaceChildren()
  }
}
export function element(tag: string, text: string) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
// Only explicit Wi-Fi reports count. effectiveType describes speed, not transport.
function networkType() {
  if (navigator.onLine === false) return 'offline'
  const type = navigator.connection?.type
  if (type === 'wifi' || type === 'cellular') return type
  if (type === 'none') return 'offline'
  return 'unknown'
}

// Keep a bounded, in-memory timeline. Never pass free-form errors, URLs,
// clipboard contents, SDP, or peer messages to this log.
export const connectionLog = (() => {
  const start = performance.now()
  const started = new Date().toISOString()
  const events: string[] = []
  let attempt = 0
  function note(event: string) {
    events.push('+' + ((performance.now() - start) / 1000).toFixed(2) + 's #' + attempt + ' ' + event)
    if (events.length > 120) events.shift()
  }
  const known = [
    'TypeError',
    'SyntaxError',
    'ReferenceError',
    'RangeError',
    'NotAllowedError',
    'InvalidStateError',
    'AbortError',
    'NotSupportedError',
    'OperationError',
    'SecurityError',
    'NetworkError',
    'TimeoutError',
    'RTCError',
    'DataCloneError',
    'NotReadableError',
    'NotFoundError',
    'InvalidModificationError',
    'NoModificationAllowedError',
    'QuotaExceededError',
  ]
  function error(stage: string, e: unknown) {
    diagnostic(stage + ' failed', e)
  }
  // Only include known code locations and diagnostic categories. Console
  // arguments, stack strings and rejection reasons may contain invitations.
  function locationOf(stack: unknown) {
    const frame =
      typeof stack === 'string' &&
      stack.match(
        /\/(app|phone|parallel|save|lan|desk|entry|ui|pair|scan|i18n|language|decoder|qr|reader|writer)(?:-[a-zA-Z0-9_-]+)?\.js:(\d{1,7})(?::(\d{1,7}))?/,
      )
    return frame ? ' ' + frame[1] + '.js:' + frame[2] + (frame[3] ? ':' + frame[3] : '') : ''
  }
  function diagnostic(stage: string, reason: unknown, source = '', message: unknown = '') {
    const e = reason as Error | undefined
    if (!$('ready')?.hidden && $('copyTransferLog')) $('copyTransferLog').hidden = false
    try {
      const name = e && known.includes(e.name) ? e.name : stage === 'console.warn' ? 'Warning' : 'Error'
      const text = e?.message || (typeof message === 'string' ? message : '')
      const category =
        typeof text === 'string' &&
        [
          [/quota|disk full/i, 'quota'],
          [/out of memory|allocation failed/i, 'memory'],
          [/not a function/i, 'not callable'],
          [/not defined/i, 'undefined'],
          [/cannot read propert/i, 'property access'],
          [/permission|not allowed/i, 'permission'],
          [/failed to fetch/i, 'fetch'],
          [/Language menu unavailable/, 'language menu'],
        ].find(([pattern]) => pattern instanceof RegExp && pattern.test(text))?.[1]
      note(
        stage +
          ' ' +
          name +
          (category ? ' ' + category : '') +
          (locationOf(e?.stack) || locationOf(source)),
      )
    } catch {
      note(stage)
    }
  }
  window.addEventListener(
    'error',
    (event) => {
      if (event.target instanceof HTMLScriptElement) {
        note('script load failed' + locationOf(event.target.src + ':0'))
      } else if (event.target === window) {
        diagnostic(
          'JS error',
          event.error,
          event.filename + ':' + event.lineno + ':' + event.colno,
          event.message,
        )
      }
    },
    true,
  )
  window.addEventListener('unhandledrejection', (event) => diagnostic('JS rejection', event.reason))
  for (const level of ['error', 'warn'] as const) {
    const original = console[level]
    console[level] = function (...args: unknown[]) {
      try {
        const err = args.find((v) => v instanceof Error || v instanceof DOMException)
        diagnostic('console.' + level, err, new Error().stack?.split('\n').slice(2).join('\n'), args[0])
      } catch {
        note('console.' + level)
      }
      return original.apply(console, args)
    }
  }
  function begin(manual: boolean) {
    attempt++
    note((manual ? 'manual' : 'auto') + ' network=' + networkType())
  }
  function monitor(pc: RTCPeerConnection, live: () => boolean) {
    const record = (message: string) => {
      if (live()) note(message)
    }
    for (const [event, key] of [
      ['iceconnectionstatechange', 'iceConnectionState'],
      ['icegatheringstatechange', 'iceGatheringState'],
      ['connectionstatechange', 'connectionState'],
    ] as const) {
      pc.addEventListener(event, () => record(key + '=' + pc[key]))
    }
    pc.addEventListener('icecandidateerror', (e) =>
      record('ice error ' + Number((e as RTCPeerConnectionIceErrorEvent).errorCode)),
    )
    // Only print literal addresses or the mDNS label exposed by WebRTC.
    const address = (host?: string) => host && (/^[a-f0-9:.]{2,45}$/i.test(host) ||
      /^[a-z0-9-]{1,63}\.local$/i.test(host)) ? host : 'hidden'
    const gathered = new Set<string>()
    pc.addEventListener('connectionstatechange', async () => {
      if (pc.connectionState !== 'connected' || !live()) return
      try {
        const stats = await pc.getStats()
        stats.forEach(report => {
          if (report.type !== 'transport' || !report.selectedCandidatePairId) return
          const pair = stats.get(report.selectedCandidatePairId)
          if (!pair) return
          const endpoint = (id: string) => {
            const c = stats.get(id)
            return address(c?.address ?? c?.ip)
          }
          record('ICE selected local=' + endpoint(pair.localCandidateId) + ' remote=' + endpoint(pair.remoteCandidateId))
        })
      } catch {
        record('ICE selected unavailable')
      }
    })
    let candidates = 0
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) {
        candidates++
        gathered.add(address(e.candidate.address || e.candidate.candidate.split(/\s+/)[4]))
      } else record('local candidates=' + candidates + ' gathered=' + [...gathered].join(','))
    })
  }
  function channel(dc: RTCDataChannel, live: () => boolean) {
    const record = (message: string) => {
      if (live()) note(message)
    }
    dc.addEventListener('open', () => record('channel open'))
    dc.addEventListener('error', () => record('channel error'))
  }
  const ua = navigator.userAgent
  const browser = /(?:HuaweiBrowser|XLook|EdgA?|CriOS|Chrome|Firefox|FxiOS|Version)\/\d+/gi
  const platform = /HarmonyOS|OpenHarmony|Android|iPhone|iPad|Macintosh|Windows/i
  const info = [
    'Portal · ' + ($('go') ? 'join' : 'host') + ' · ' + started,
    (ua.match(platform)?.[0] || 'unknown') + ' ' + (ua.match(browser) || ['unknown']).join(' '),
    'secure=' + window.isSecureContext + ' webrtc=' + !!window.RTCPeerConnection,
    'picker=' +
      !!window.showSaveFilePicker +
      ' opfs=' +
      !!navigator.storage?.getDirectory +
      ' share=' +
      !!navigator.share +
      ' canShare=' +
      !!navigator.canShare,
  ].join('\n')
  const panel = $('logPanel')
  const text = $('logText')
  let trigger: HTMLElement | undefined
  $('closeLog').onclick = () => {
    panel.hidden = true
    text.value = ''
    trigger?.focus()
  }
  let taps = 0,
    first = 0
  $('hostname').addEventListener('click', () => {
    const now = performance.now()
    if (!taps || now - first > 3000) {
      taps = 0
      first = now
    }
    if (++taps < 5) return
    taps = 0
    copy($('hostname'))
  })
  for (const button of [$('copyLog'), $('copyJoinLog'), $('copyTransferLog')]) {
    if (button) button.onclick = () => copy(button)
  }
  async function copy(button: HTMLElement) {
    trigger = button
    const log = [info, ...events, 'current network=' + networkType()].join('\n')
    try {
      await navigator.clipboard.writeText(log)
      toast(tr('连接日志已复制'))
    } catch {
      text.value = log
      panel.hidden = false
      text.focus()
      text.select()
    }
  }
  window.addEventListener('offline', () => note('offline'))
  window.addEventListener('online', () => note('online network=' + networkType()))
  navigator.connection?.addEventListener?.('change', () => note('network change=' + networkType()))
  document.addEventListener('visibilitychange', () =>
    note(document.hidden ? 'hidden' : 'visible network=' + networkType()),
  )
  return { note, error, begin, monitor, channel }
})()
