import { connectionLog } from '../shared/ui'
import { tr } from '../i18n'

// Both browsers know the encrypted invitation and reply. Scope a single
// fallback rendezvous to this exact exchange, without changing the wire format.
export async function fallbackKey(invite: string, answer: string) {
  if (!invite.includes('.local:') && !answer.includes('.local:')) return ''
  const data = new TextEncoder().encode('Portal ICE retry v1\n' + invite + '\n' + answer)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

function privateIPv4(ip: string) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) &&
    ip.split('.').length === 4 &&
    ip.split('.').every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255 && String(Number(p)) === p)
}

// This reports only the site's permission, not the Android app permission.
// Querying does not prompt or contact any LAN device.
async function checkPermission(pending: () => boolean) {
  const hint = document.getElementById('icePermission')!
  const android = /Android/i.test(navigator.userAgent)
  const system = tr('请在安卓设置中打开当前浏览器的应用权限，允许“附近的设备”或“本地网络”，再重新连接。')
  if (android) {
    hint.textContent = system
    hint.hidden = false
  }
  if (!navigator.permissions?.query) return
  for (const name of ['local-network', 'local-network-access']) {
    try {
      const { state } = await navigator.permissions.query({ name: name as PermissionName })
      if (!pending()) return
      connectionLog.note('site local-network=' + state)
      if (state === 'denied') {
        hint.textContent = (android ? system + ' ' : '') +
          tr('浏览器已禁止本站访问本地网络。请在网站设置中允许后重试。')
        hint.hidden = false
      }
      return
    } catch {
      // Some engines don't recognize the newer permission name.
    }
  }
  if (pending()) connectionLog.note('site local-network=unknown')
}

// On the second attempt give the browser candidates separately after SDP
// negotiation. This also retries mDNS resolution with fresh ICE sockets.
export async function applyPeer(
  pc: RTCPeerConnection, description: RTCSessionDescriptionInit, separate: boolean,
) {
  const sdp = description.sdp!
  const candidates = sdp.split('\r\n').filter(l => l.startsWith('a=candidate:'))
  if (!separate || !candidates.length) return pc.setRemoteDescription(description)
  await pc.setRemoteDescription({ ...description, sdp: sdp.replace(/^a=candidate:.*\r\n/gm, '') })
  const results = await Promise.allSettled(candidates.map(line =>
    pc.addIceCandidate({ candidate: line.slice(2), sdpMid: '0' })))
  connectionLog.note('ICE separate candidates accepted=' + results.filter(r => r.status === 'fulfilled').length)
}

let submitted = ''
export function watchIce(pc: RTCPeerConnection, sdp: string, live: () => boolean) {
  const lines = sdp.split('\r\n').filter(l => l.startsWith('a=candidate:'))
  const ports = [...new Set(lines.map(l => l.split(' ')).filter(f => /\.local$/i.test(f[4])).map(f => f[5]))]
  const form = document.querySelector<HTMLFormElement>('#iceAddress')!
  const mdnsOnly = ports.length > 0 && lines.every(l => /\.local /i.test(l))
  const input = form.querySelector('input')!
  const pending = () => live() && ['new', 'connecting'].includes(pc.connectionState)
  const local = (pc.localDescription?.sdp ?? '').split('\r\n')
    .filter(l => l.startsWith('a=candidate:'))
    .map(l => l.split(' ')[4]).filter(privateIPv4)
  let added = ''
  const add = () => {
    const ip = submitted
    if (!pending() || !privateIPv4(ip) || added === ip) return
    added = ip
    // Only the user supplies the address. Use the invitation’s
    // existing ports, never a range of addresses or arbitrary URLs.
    for (const [i, port] of ports.entries()) {
      void pc.addIceCandidate({
        candidate: 'candidate:' + (100 + i) + ' 1 udp 2122260223 ' + ip + ' ' + port + ' typ host',
        sdpMid: '0',
      }).catch(() => connectionLog.note('ICE manual candidate rejected'))
    }
    connectionLog.note('ICE manual peer address')
  }
  if (mdnsOnly) {
    input.oninput = () => {
      input.setCustomValidity('')
      input.removeAttribute('aria-invalid')
    }
    form.onsubmit = event => {
      event.preventDefault()
      if (!privateIPv4(input.value.trim())) {
        input.setCustomValidity(tr('请输入对方的局域网 IPv4 地址。'))
        input.reportValidity()
        input.setAttribute('aria-invalid', 'true')
        input.focus()
        return
      }
      submitted = input.value.trim()
      input.removeAttribute('aria-invalid')
      add()
    }
    if (submitted) add()
  } else form.hidden = true
  window.setTimeout(async () => {
    if (!pending()) return
    void checkPermission(pending)
    const peers = submitted ? [submitted] : lines.map(l => l.split(' ')[4]).filter(privateIPv4)
    if (local.length && peers.length) {
      // A /24 match is a diagnostic hint only. Routable subnets can differ.
      const match = peers.some(ip => local.some(addr => addr.startsWith(ip.slice(0, ip.lastIndexOf('.') + 1))))
      connectionLog.note('ICE same IPv4 /24=' + match)
    }
    let pairs = 0, remote = 0, sent = 0, received = 0, responses = 0
    try {
      const stats = await pc.getStats()
      if (!pending()) return
      stats.forEach(s => {
        if (s.type === 'remote-candidate') remote++
        if (s.type !== 'candidate-pair') return
        pairs++
        sent += s.requestsSent || 0
        received += s.requestsReceived || 0
        responses += s.responsesReceived || 0
      })
      connectionLog.note('ICE remote=' + remote + ' pairs=' + pairs + ' sent=' + sent +
        ' received=' + received + ' responses=' + responses)
    } catch {
      connectionLog.note('ICE stats unavailable')
    }
    if (pending() && mdnsOnly && !responses && !/Android/i.test(navigator.userAgent))
      form.hidden = false
  }, 3000)
}

export function clearAddress(keepHint = false) {
  const hint = document.getElementById('icePermission')
  if (hint && !keepHint) hint.hidden = true
  submitted = ''
  const form = document.querySelector<HTMLFormElement>('#iceAddress')
  if (!form) return
  form.hidden = true
  form.reset()
  form.onsubmit = null
  const input = form.querySelector('input')!
  input.setCustomValidity('')
  input.oninput = null
  input.removeAttribute('aria-invalid')
}
