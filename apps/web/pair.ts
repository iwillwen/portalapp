import { tr } from './i18n'
import { connectionLog } from './ui'
import { Exchange as Mail, Pair as Core } from '../../packages/sdk/src/pair'
export const Pair = {
  ...Core,
  pack(sdp: string, candidates: boolean) {
    try {
      return Core.pack(sdp, candidates)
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
