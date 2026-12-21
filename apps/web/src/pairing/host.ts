import { applyPeer, clearAddress, fallbackKey, watchIce } from './compat'
import { showInvite, closeModal } from '../components/Modal'
import { tr } from '../i18n'
import { $, connectionLog, toast, element } from '../shared/ui'
import { openPeerFolder, peerFolder, stopTransfers } from '../transfer/session'
import { Pair, Exchange, appliedRemote } from './pair'
import { draw } from './qr'
import { register, normalize } from '@sdk/invite'
type Session = {
  pc?: RTCPeerConnection
  dc?: RTCDataChannel
  connected?: boolean
  timer?: number
  poll?: number
  tick?: number
  retryMail?: Awaited<ReturnType<typeof Exchange.open>>
  mail?: Awaited<ReturnType<typeof Exchange.open>>
}
let session: Session | null
let deferredRetry: { key: string; until: number } | undefined
function show(id: string) {
  for (const section of document.querySelectorAll<HTMLElement>('main > section'))
    section.hidden = section.id !== id
}
export function stop() {
  closeModal()
  const old = session
  session = null
  $('copyInvite').hidden = true
  $('copyInvite').onclick = null
  if (!old) return
  clearTimeout(old.timer)
  clearTimeout(old.poll)
  clearInterval(old.tick)
  old.retryMail?.('cancel').catch(() => {})
  old.mail?.('cancel').catch(() => {})
  if (old.dc && peerFolder?.primary === old.dc) {
    stopTransfers()
    setTimeout(() => old.pc?.close(), 350)
  } else if (old.dc?.readyState === 'open') {
    old.dc.send('{"op":"ended"}')
    old.dc.onmessage = null
    setTimeout(() => old.pc?.close(), 350)
  } else old.pc?.close()
  document.body.className = 'portal'
}
function reset(message: string, failure = false) {
  $('copyLog').hidden = !failure
  stop()
  show('home')
  $('invite').hidden = $('code').hidden = true
  $('time').textContent = message
  $('renew').hidden = false
}
async function invite(event?: Event, retryKey?: string, refreshed = false) {
  if (!refreshed) clearAddress()
  if (retryKey) deferredRetry = { key: retryKey, until: Date.now() + 300000 }
  if (deferredRetry && Date.now() >= deferredRetry.until) deferredRetry = undefined
  const retry = deferredRetry
  if (!navigator.onLine) return reset(tr('当前离线，联网后可创建新连接。'))
  if (refreshed && retryKey) deferredRetry = undefined
  reset(tr('正在生成连接 ID…'))
  $('renew').hidden = true
  connectionLog.begin(event?.type === 'click')
  const s: Session = (session = {})
  try {
    const pc = (s.pc = new RTCPeerConnection({ iceServers: [] }))
    const dc = (s.dc = pc.createDataChannel('portal-v1', { ordered: true, protocol: 'portal-rtc-v1' }))
    connectionLog.monitor(pc, () => session === s)
    connectionLog.channel(dc, () => session === s)
    let initialKey = ''
    function failed(message: string) {
      if (session !== s) return
      if (initialKey && !s.connected && !refreshed) {
        connectionLog.note('ICE compatibility retry')
        return void invite(undefined, initialKey, true)
      }
      // An answered invitation is single-use. Replace it once automatically;
      // a manual refresh can continue the same five-minute reconnect window.
      if (retry && !s.mail && !s.connected && !refreshed && Date.now() < retry.until) {
        connectionLog.note('refresh after failed reconnect')
        return void invite(undefined, undefined, true)
      }
      clearAddress(true)
      reset(message, true)
    }
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' && peerFolder?.primary === dc)
        return peerFolder.primaryFailed()
      if (session === s && pc.connectionState === 'failed')
        failed(tr('请确认双方在同一局域网，并允许访问本地网络。'))
    })
    dc.binaryType = 'arraybuffer'
    await pc.setLocalDescription(await pc.createOffer())
    await Pair.gather(pc)
    if (s !== session) return
    const offer = 'web~' + Pair.pack(pc.localDescription!.sdp, true)
    const { mail, invitation } = await register(offer, new URL(location.href), Exchange.open)
    s.mail = mail
    if (s !== session) return mail('cancel').catch(() => {})
    // Let the last approved tab retrieve the fresh invitation over a separate,
    // short-lived encrypted mailbox. The normal eight-digit ID remains usable.
    if (retry) {
      const { key } = retry
      void (async () => {
        const retryMail = await Exchange.open(key, true)
        if (s !== session) return
        await retryMail('create', new URL(invitation.url).hash.slice(1))
        if (s !== session || !s.mail) await retryMail('cancel')
        else s.retryMail = retryMail
      })().catch((e) => connectionLog.error('renew pairing', e))
    }
    const code = invitation.id
    draw($('invite'), invitation.url)
    $('invite').hidden = $('code').hidden = false
    $('code').textContent = code.match(/..../g)!.join(' ')
    $('copyInvite').hidden = false
    $('copyInvite').onclick = async () => {
      try {
        await navigator.clipboard.writeText(invitation.url)
        toast(tr('地址已复制'))
      } catch {
        if (session === s && s.mail) showInvite(invitation.url)
      }
    }
    $('code').onclick = async () => {
      try {
        await navigator.clipboard.writeText(code)
        toast(tr('已复制连接 ID'))
      } catch {
        window.getSelection()?.selectAllChildren($('code'))
      }
    }
    const end = invitation.expiresAt
    function tick() {
      const left = Math.ceil((end - Date.now()) / 1000)
      if (left <= 0) return reset(tr('连接 ID 已过期'))
      $('time').textContent =
        tr('本机连接 ID  ·  ') +
        Math.floor(left / 60) +
        ':' +
        String(left % 60).padStart(2, '0') +
        tr(' 后失效')
    }
    tick()
    s.tick = window.setInterval(tick, 1000)
    dc.onopen = () => {
      if (session === s) pair(s)
    }
    dc.onclose = () => {
      if (session !== s) return
      if (!s.connected) failed(tr('连接已结束'))
      else reset(tr('连接已结束'))
    }
    async function poll() {
      try {
        const answer = await mail('take')
        if (s !== session) return
        if (!answer) {
          s.poll = window.setTimeout(poll, 1400)
          return
        }
        closeModal()
        s.mail = undefined
        s.retryMail?.('cancel').catch(() => {})
        s.retryMail = undefined
        clearInterval(s.tick)
        $('time').textContent = tr('正在建立端到端连接…')
        $('code').hidden = $('invite').hidden = $('copyInvite').hidden = true
        connectionLog.note('answer received')
        const remote = Pair.unpack(answer, 'answer').description
        if (!retry) initialKey = await fallbackKey(offer + '!' + code, answer)
        if (s !== session) return
        s.timer = window.setTimeout(() => {
          connectionLog.note(
            'connection timeout ice=' + pc.iceConnectionState + ' state=' + pc.connectionState,
          )
          failed(tr('请确认双方在同一局域网，并允许访问本地网络。'))
        }, initialKey ? 12000 : 20000)
        await applyPeer(pc, remote, refreshed)
        if (session !== s) return
        appliedRemote(answer)
        watchIce(pc, remote.sdp, () => session === s && !s.connected)
      } catch (e) {
        if (session !== s) return
        connectionLog.error(s.mail ? 'take' : 'remote answer', e)
        failed(tr('连接 ID 已失效，请重新生成。'))
      }
    }
    poll()
  } catch (e) {
    if (s !== session) return
    connectionLog.error('invite', e)
    reset(
      e instanceof Error &&
        (('status' in e && e.status === 429) ||
          e.message === tr('没有可用的局域网地址，请检查网络权限。'))
        ? e.message
        : tr('无法生成连接 ID，请检查网络与浏览器权限。'),
      true,
    )
  }
}
$('renew').onclick = invite
$('join').onsubmit = async (e) => {
  e.preventDefault()
  $('copyJoinLog').hidden = true
  connectionLog.note('join by ID')
  $('submit').disabled = true
  $('error').textContent = ''
  try {
    const id = normalize($('target').value)
    if ($('code').textContent.replaceAll(' ', '') === id) throw Error()
    const mail = await Exchange.open(id)
    const offer = await mail('get')
    if (Pair.unpack(offer, 'offer').native) throw Error()
    const url = new URL('s/Browser', location.href)
    url.hash = offer + '!' + id
    stop()
    location.assign(url.href)
  } catch (e) {
    connectionLog.error('join', e)
    $('copyJoinLog').hidden = false
    $('error').textContent = tr('请检查对方的 8 位连接 ID，或请对方重新生成。')
    $('submit').disabled = false
  }
}
function pair(s: Session) {
  clearAddress()
  deferredRetry = undefined
  s.connected = true
  if ($('scanner').open) $('scanner').close()
  clearTimeout(s.timer)
  const dc = s.dc!
  const send = (op: string, fields = {}) => dc.send(JSON.stringify({ op, ...fields }))
  const code = String(crypto.getRandomValues(new Uint16Array(1))[0] % 10000).padStart(4, '0')
  document.querySelector('.digits')!.replaceChildren(...[...code].map((n) => element('span', n)))
  show('confirm')
  const expires = Date.now() + 60000
  function pending() {
    const seconds = Math.ceil((expires - Date.now()) / 1000)
    if (seconds <= 0) return reset(tr('配对请求已超时'))
    send('state', { phase: 'pending', code, seconds })
  }
  pending()
  s.tick = window.setInterval(pending, 1000)
  $('reject').onclick = () => reset(tr('连接已结束'))
  dc.onmessage = ({ data }) => {
    if (data !== '{"op":"ping"}') reset(tr('连接已取消'))
  }
  $('accept').onclick = () => {
    if (Date.now() >= expires) return reset(tr('配对请求已超时'))
    clearInterval(s.tick)
    const reconnect = crypto.randomUUID().replaceAll('-', '')
    send('state', { phase: 'ready', reconnect })
    openPeerFolder(dc, s.pc!, () => {
      if (session === s) void invite(undefined, reconnect)
    }, true)
  }
}
window.addEventListener('online', () => {
  if (!session) invite()
})
window.addEventListener('pagehide', stop)
window.addEventListener('pageshow', (e) => {
  if (e.persisted) invite()
})
invite()
