import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { textPanel, textBytes } from './Text'
import { FileText, Type } from 'lucide-react'
import { tr } from '../i18n'
import { bytes } from '../shared/format'

type Progress = { name: string; size: number; bytes: number }
export type SharedFile = {
  id: string
  source: 'phone' | 'computer'
  name: string
  size: number
  text?: string
  done?: boolean
  sending?: import('./session').Outgoing
}
type Snapshot = {
  files: SharedFile[]
  download: (id: string, folder?: boolean) => void
  native: boolean
  upload?: Progress
  position?: string
}
let state: Snapshot = { files: [], download: () => {}, native: false }
const subscribers = new Set<() => void>()
function subscribe(fn: () => void) {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}
const snapshot = () => state
function update(next: Partial<Snapshot>) {
  state = { ...state, ...next }
  // The RTC controller can receive a new frame immediately after a list update.
  // Commit the meter refs before handing control back to it.
  flushSync(() => subscribers.forEach((fn) => fn()))
}
export function renderFolder(files: SharedFile[], download: Snapshot['download'], native = false) {
  update({ files: [...files].reverse(), download, native })
}
export function progress(position?: string, upload?: Progress) {
  update({ position, upload })
}
export function UploadProgress() {
  const { upload, position } = useSyncExternalStore(subscribe, snapshot)
  if (!upload) return null
  const { name, size, bytes: written } = upload
  return (
    <>
      <small>
        {tr('发送中')} {size ? Math.floor((written / size) * 100) : 0}% · {position} · {name} ·{' '}
        {bytes(written)} / {bytes(size)}
      </small>
      <progress aria-label={tr('发送中')} max={size || 1} value={written} />
    </>
  )
}
export function useFolder() {
  return useSyncExternalStore(subscribe, snapshot)
}
export function Files() {
  const { files, native, download } = useFolder()
  return files.map((file) => {
    const text = typeof file.text === 'string' && file.text.length <= 4096 &&
      file.size <= 4096 && textBytes(file.text) === file.size ? file.text : undefined
    const incoming = file.source === 'computer'
    const source = native ? (incoming ? '电脑' : '手机') : incoming ? '对方' : '本机'
    return (
      <div className="file" data-source={file.source} key={file.id}>
        <span className="glyph">
          {text ? <Type aria-hidden /> : <FileText aria-hidden />}
        </span>
        <div>
          <div dir="auto" title={file.name}>
            {text || file.name}
          </div>
          <small>
            {tr(source)} · {bytes(file.size)}
            {file.done && tr(' · 已传输')}
          </small>
        </div>
        {text ? (
          <button className="text" onClick={() => textPanel({ value: text })}>{tr('复制文本')}</button>
        ) : incoming ? (
          <>
            <button className="text" data-file={file.id} onClick={() => download(file.id)}>
              {tr('下载')}
            </button>
            <span className="meter" hidden />
            {typeof window.showDirectoryPicker === 'function' && /Android|XLook|Harmony|OHOS|ArkWeb/i.test(navigator.userAgent) && (
              <button className="text" data-folder={file.id} hidden onClick={() => download(file.id, true)}>
                {tr('存到文件夹')}
              </button>
            )}
          </>
        ) : (
          file.sending && (
            <span
              className="meter"
              ref={(el) => {
                if (el && file.sending) file.sending.meter = el
              }}
            />
          )
        )}
      </div>
    )
  })
}
