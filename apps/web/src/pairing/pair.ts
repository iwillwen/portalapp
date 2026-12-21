import { tr } from '../i18n'
import { connectionLog } from '../shared/ui'
import { Exchange as Mail, Pair as Core } from '@sdk/pair'
function reportPaths(side: string, token: string) {
  const paths = token.split('~').at(-1)!.split(',')
  const mdns = paths.filter((p) => /\.local:/i.test(p)).length
  connectionLog.note(side + ' ICE endpoints=' + paths.length + ' mdns=' + mdns)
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
