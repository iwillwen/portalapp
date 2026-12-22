import { privateIPv4 } from '@sdk/pair'

const key = 'portal.tailnet.stun'
export function endpoint(raw: string) {
  const [host, port = '3478', ...extra] = raw.trim().toLowerCase().split(':')
  const magic = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(host)
  const ip = host.startsWith('100.') && privateIPv4(host) && host !== '100.100.100.100'
  if (extra.length || host.length > 253 || !(magic || ip) || !/^[1-9]\d{0,4}$/.test(port) || +port > 65535)
    return ''
  return host + ':' + port
}

export function tailnetServer() {
  try {
    return endpoint(localStorage.getItem(key) || '')
  } catch {
    return ''
  }
}
export function saveTailnet(value: string) {
  if (value) localStorage.setItem(key, value)
  else localStorage.removeItem(key)
}
