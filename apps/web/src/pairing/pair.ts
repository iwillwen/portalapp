import { tailnetServer } from './tailnet'
import { tr } from '../i18n'
import { connectionLog } from '../shared/ui'
import { Exchange as Mail, Pair as Core } from '@sdk/pair'
// Keep native and self-hosted sessions independent of public STUN.
export function webPeer(native = false) {
  const stun = !native && ['portalapp.link', 'www.portalapp.link', 'portalapp.pages.dev'].includes(location.hostname)
  const tail = native ? '' : tailnetServer()
  const iceServers = stun ? [{ urls: 'stun:stun.cloudflare.com:3478' }] : []
  if (tail) iceServers.unshift({ urls: 'stun:' + tail })
  connectionLog.note('ICE stun=' + (stun ? 'cloudflare' : 'off') + ' tailnet=' + !!tail)
  return new RTCPeerConnection({ iceServers })
}

function reportPaths(side: string, token: string) {
  const fields = token.split('~')
  const paths = fields[0] === '1' && fields.length === 8 ? [fields[1] + ':' + fields[2]] : fields.at(-1)!.split(',')
  const mdns = paths.filter((p) => /\.local:/i.test(p)).length
  connectionLog.note(side + ' ICE endpoints=' + paths.length + ' mdns=' + mdns + ' srflx=' + paths.filter(p => p.startsWith('s@')).length + ' addresses=' + paths.join(','))
}

export function appliedRemote(token: string) {
  reportPaths('remote', token)
}

export const Pair = {
  ...Core,
  pack(sdp: string, candidates: boolean) {
    try {
      const packed = Core.pack(sdp, candidates)
      if (candidates) reportPaths('local', packed)
      return packed
    } catch (e) {
      if (e instanceof Error && e.message === 'NO_LAN')
        throw Error(tr('没有可用的局域网地址，请检查网络权限。'))
      throw e
    }
  },
}
export const Exchange = {
  open(code: string, native = false) {
    const url = new URL(location.pathname.endsWith('/') ? 'pair' : '../pair', location.href)
    return Mail.open(code, url, native, (message) => connectionLog.note(message), tr)
  },
}
