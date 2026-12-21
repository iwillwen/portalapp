import { applyPeer, clearAddress, fallbackKey, watchIce } from './compat'
import { confirmDisconnect } from '../components/Modal'
import { tr } from '../i18n'
import { $, connectionLog, phase } from '../shared/ui'
import { openPeerFolder, peerFolder, stopTransfers, receiveControl } from '../transfer/session'
import { Pair, Exchange, appliedRemote } from './pair'
// Retire only the previous release's registration. Other apps on the host
// may use their own scopes. No registration or download depends on this.
async function retireLegacyDownload() {
  try {
    const scope = new URL('../', location.href)
    const old = await navigator.serviceWorker?.getRegistration(scope.href)
    if (old?.scope === scope.href && old.active?.scriptURL === new URL('download-sw.js', scope).href)
      await old.unregister()
  } catch {}
}
retireLegacyDownload()
const el = $

import { invitation } from './invitation'
const go = el('go')

function guide() {
  let retryOnReturn = true
  let offerText = invitation
  let retryKey = ''
  let answeredId = ''
  let resolving = false
  let expires = 0
  let link: Link | undefined
  type Link = {
    pc: RTCPeerConnection
    hosts: string[] | null
    timeout?: number
    ping?: number
    phase?: string
    dc?: RTCDataChannel
  }
  function idle(message: string, retry = false, failure = true) {
    el('copyLog').hidden = !failure
    const old = link
    link = undefined
    if (old) {
      clearTimeout(old.timeout)
      clearInterval(old.ping)
      if (old.dc?.readyState === 'open') {
        old.dc.onmessage = null
        setTimeout(() => old.pc.close(), 350)
      } else old.pc.close()
    }
    stopTransfers()
    phase({ phase: 'idle' })
    retryOnReturn = retry
    if (old?.phase === 'ready' && (retryKey || offerText)) {
      expires = Date.now() + 300000
      message = tr('已结束连接，可重新发起配对。')
    }
    go.hidden = !offerText && !retryKey
    go.disabled = false
    go.textContent = tr('重新连接')
    el('title').textContent = tr('连接 ') + el('hostname').textContent
    el('message').textContent = message
  }

  async function connect(manual = false, fallback = false) {
    if (link || resolving || document.hidden) return
    if (manual) clearAddress()
    if (expires && Date.now() >= expires) {
      retryKey = offerText = ''
      return idle(tr('请扫描对方最新的 Portal 二维码。'))
    }
    if (retryKey) {
      resolving = true
      go.disabled = true
      go.textContent = tr('正在连接…')
      try {
        const mail = await Exchange.open(retryKey, true)
        for (let i = 0; ; i++) {
          try {
            const next = await mail('get')
            const [token, id, ...extra] = next.split('!')
            if (extra.length || !/^[A-Z2-9]{8}$/.test(id) || Pair.unpack(token, 'offer').native) throw Error()
            if (id === answeredId) {
              if (i >= 9) throw Error()
              await new Promise((resolve) => setTimeout(resolve, 500))
              continue
            }
            offerText = next
            break
          } catch (e) {
            if (!(e instanceof Error && 'status' in e && e.status === 404) || i >= (fallback ? 24 : 9)) throw e
            await new Promise((resolve) => setTimeout(resolve, 500))
          }
        }
      } catch {
        return idle(tr('无法连接，请重试'))
      } finally {
        resolving = false
      }
    }
    el('copyLog').hidden = true
    connectionLog.begin(manual)
    if (!window.isSecureContext || !window.RTCPeerConnection) {
      return idle(tr('当前浏览器无法使用端到端传输，请用支持 WebRTC的系统浏览器打开。'))
    }
    let pc: RTCPeerConnection, offer: ReturnType<typeof Pair.unpack>
    try {
      offer = Pair.unpack(offerText.split('!')[0], 'offer')
    } catch {
      offerText = ''
      connectionLog.note('invalid invitation')
      return idle(tr('请扫描对方最新的 Portal 二维码。'), true)
    }
    try {
      pc = new RTCPeerConnection({ iceServers: [] })
    } catch (e) {
      connectionLog.error('peer creation', e)
      return idle(tr('无法建立连接，请检查本地网络访问权限后重试。'))
    }
    const current: Link = (link = { pc, hosts: offer.native ? [offer.host] : null })
    connectionLog.monitor(pc, () => link === current)
    go.disabled = true
    go.textContent = tr('正在连接…')
    el('title').textContent = tr('正在连接 ') + el('hostname').textContent
    el('message').textContent = tr('正在建立端到端连接…')
    let initialKey = ''
    const fail = (message: string, retry = true) => {
      if (link !== current) return
      connectionLog.note(
        'connection ended ice=' + pc.iceConnectionState + ' state=' + pc.connectionState,
      )
      if (!current.phase && initialKey && !fallback && !retryKey) {
        retryKey = initialKey
        expires = Date.now() + 300000
        connectionLog.note('ICE compatibility retry')
        idle(tr('正在连接…'), true, false)
        void connect(false, true)
        return
      }
      clearAddress(true)
      idle(message, retry, !current.phase || pc.connectionState === 'failed')
    }
    current.timeout = window.setTimeout(
      () => {
        connectionLog.note('connection timeout')
        fail(tr('连接超时，请检查网络并重新扫码。'))
      },
      offer.native ? 20000 : 180000,
    )
    pc.onconnectionstatechange = () => {
      if (
        current.dc &&
        current.dc === peerFolder?.primary &&
        ['failed', 'closed'].includes(pc.connectionState)
      )
        return peerFolder.primaryFailed()
      if (['failed', 'closed'].includes(pc.connectionState)) fail(tr('连接已结束，请重新扫码。'), false)
    }
    pc.ondatachannel = ({ channel: dc }) => {
      if (
        link !== current ||
        current.dc ||
        dc.label !== 'portal-v1' ||
        dc.protocol !== (offer.native ? 'portal-http-v1' : 'portal-rtc-v1')
      )
        return dc.close()
      current.dc = dc
      dc.binaryType = 'arraybuffer'
      connectionLog.channel(dc, () => link === current)
      if (dc.readyState === 'open') connectionLog.note('channel open')
      dc.onclose = () => fail(tr('连接已结束，请重新扫码。'), false)
      dc.onmessage = ({ data }) => {
        if (link !== current) return
        try {
          if (typeof data !== 'string') throw Error()
          const event = JSON.parse(data)
          if (event.op === 'ended') return fail(tr('连接已结束，请重新扫码。'), false)
          if (event.op === 'state') {
            if (!['pending', 'ready'].includes(event.phase)) throw Error()
            event.http = offer.native
            if (current.phase !== event.phase) connectionLog.note('pairing ' + event.phase)
            if (!current.phase) {
              clearAddress()
              offerText = retryKey = answeredId = ''
            }
            if (event.phase === 'ready' && current.phase !== 'ready') {
              if (offer.native && typeof event.reconnect === 'string' && event.reconnect.startsWith('1~')) {
                offerText = event.reconnect
              } else if (!offer.native && /^[a-f0-9]{32}$/.test(event.reconnect)) {
                retryKey = event.reconnect
              }
            }
            current.phase = event.phase
            clearTimeout(current.timeout)
            if (!offer.native && event.phase === 'ready') {
              clearInterval(current.ping)
              return openPeerFolder(dc, pc, () => fail(tr('连接已结束，请重新配对。'), false))
            }
            if (!current.ping)
              current.ping = window.setInterval(() => {
                if (dc.readyState === 'open') dc.send('{"op":"ping"}')
              }, 15000)
          }
          receiveControl(dc, event, current.hosts)
        } catch (e) {
          connectionLog.error('control', e)
          fail(tr('传输出现错误，请重新扫码。'), false)
        }
      }
    }
    try {
      await applyPeer(pc, offer.description, fallback && !offer.native)
      if (!offer.native && link === current) appliedRemote(offerText.split('!')[0])
      await pc.setLocalDescription(await pc.createAnswer())
      if (!offer.native) await Pair.gather(pc)
      if (link !== current) return
      const reply = Pair.pack(pc.localDescription!.sdp, !offer.native)
      connectionLog.note('LAN answer')
      if (
        offer.native &&
        /AppleWebKit/.test(navigator.userAgent) &&
        !/Chrome\//.test(navigator.userAgent)
      ) {
        const send = await Exchange.open(offerText.split('~')[7], true)
        await send('reply', reply)
      } else if (offer.native) {
        if (document.readyState !== 'complete')
          await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }))
        await new Promise((resolve) => setTimeout(resolve, 300))
        if (link === current) {
          const a = document.createElement('a')
          a.href = offer.endpoint + encodeURIComponent(reply)
          a.rel = 'noreferrer'
          document.body.append(a)
          a.click()
          a.remove()
        }
      } else {
        const id = offerText.split('!')[1]
        const send = await Exchange.open(id)
        if (link !== current) return
        const answer = 'reply~' + reply
        const key = retryKey ? '' : await fallbackKey(offerText, answer)
        if (link !== current) return
        await send('answer', answer)
        if (link !== current || current.phase) return
        initialKey = key
        answeredId = id
        watchIce(pc, offer.description.sdp, () => link === current && !current.phase)
        if (initialKey || fallback) {
          clearTimeout(current.timeout)
          current.timeout = window.setTimeout(() => fail(tr('连接超时，请检查网络并重新扫码。'), false),
            initialKey ? 15000 : 23000)
        }
      }
    } catch (e) {
      if (link === current) connectionLog.error('answer', e)
      fail(
        e instanceof Error && 'status' in e && e.status === 429
          ? e.message
          : tr('无法建立连接，请检查本地网络访问权限后重试。'),
      )
    }
  }

  function disconnect() {
    clearAddress()
    if (link) connectionLog.note('local disconnect')
    if (link?.dc?.readyState === 'open') link.dc.send('{"op":"end"}')
    idle(tr('已结束连接，可重新发起配对。'), false, false)
  }
  el('cancel').onclick = disconnect
  el('end').onclick = () => {
    confirmDisconnect(disconnect)
  }
  go.onclick = () => connect(true)
  const refresh = () => {
    if (retryOnReturn && !link) connect()
  }
  navigator.connection?.addEventListener?.('change', refresh)
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('online', refresh)
  window.addEventListener('pagehide', disconnect)
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) connect()
  })

  connect()
}
if (
  import.meta.env.MODE === 'embedded' &&
  location.protocol === 'http:' &&
  invitation.startsWith('lan-')
) {
  void import('./local')
    .then(({ connectLocal }) => connectLocal())
    .catch(() => {
      el('message').textContent = tr('请扫描对方最新的 Portal 二维码。')
    })
} else guide()
