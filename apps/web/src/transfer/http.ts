import { tr } from '../i18n'
import { connectionLog } from '../shared/ui'
import { list, archiveKey, clearDownload, downloadJob } from './session'
// Accept only the private host from the scanned invitation.
export type HttpJob = {
  web?: false
  id: string
  request?: string
  archive: string
  timer: ReturnType<typeof setTimeout>
  navigating?: boolean
}
let lanHosts: string[] | undefined, directTimer: ReturnType<typeof setTimeout>, directArchive: string
export let directId: string | undefined
function lanUrl(value: string) {
  const url = new URL(value)
  if (
    url.protocol !== 'http:' ||
    !lanHosts?.includes(url.hostname) ||
    !url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/f\/[a-f0-9]{64}$/.test(url.pathname)
  )
    throw Error(tr('无效的设备地址'))
  return url.href
}
export function clearDirect() {
  clearTimeout(directTimer)
  directId = undefined
}
export function updateDirect() {
  if (
    directId &&
    (directId === 'all' ? directArchive !== archiveKey() : !list.some((f) => f.id === directId))
  )
    clearDirect()
}
export let downloadEvents = false
export function downloadStarted(event: { request: string }) {
  const job = downloadJob
  if (!job || job.web || !job.navigating || event.request !== job.request) return
  connectionLog.note('HTTP download started')
  clearDownload()
}

export function lanDownload(event: { request?: string; url: string; id: string }) {
  const job = downloadJob
  if (!job || job.web || job.id !== event.id || (event.request && event.request !== job.request)) return
  try {
    const url = lanUrl(event.url)
    if (
      job.id === 'all'
        ? job.archive !== archiveKey()
        : !list.some((f) => f.id === job.id && f.source === 'computer')
    )
      throw Error()
    directId = job.id
    directArchive = job.archive
    directTimer = setTimeout(clearDirect, 180000)
    connectionLog.note('native download requested')
    const link = document.createElement('a')
    link.href = url
    if (new URL(url).origin === location.origin) link.download = ''
    link.rel = 'noreferrer'
    // Track the attachment in this page without opening a placeholder tab.
    if (job.request && event.request === job.request) {
      job.navigating = true
      clearTimeout(job.timer)
      job.timer = setTimeout(() => {
        if (downloadJob === job) clearDownload(tr('下载超时'))
      }, 30000)
    } else clearDownload()
    link.click()
  } catch {
    clearDownload(tr('无效的下载地址，请重新连接。'))
  }
}

export function nativeSession(hosts?: string[], events = false) {
  lanHosts = hosts
  downloadEvents = events
}
