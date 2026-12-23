import * as Dialog from '@radix-ui/react-dialog'
import { ClipboardPaste, Copy, Type } from 'lucide-react'
import { useRef, useState, useSyncExternalStore } from 'react'
import { tr } from '../i18n'

type Panel = { initial?: string, send: (text: string) => boolean } | { value: string }
let current: Panel | null = null
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function textPanel(panel: Panel | null) {
  current = panel
  for (const fn of listeners) fn()
}
export const textBytes = (text: string) => new TextEncoder().encode(text).length
export function TextPanel() {
  const panel = useSyncExternalStore(subscribe, () => current)
  return panel && <Editor panel={panel} />
}
function Editor({ panel }: { panel: Panel }) {
  const [value, setValue] = useState('value' in panel ? panel.value : panel.initial ?? '')
  const [hint, setHint] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const editing = 'send' in panel
  const size = textBytes(value)
  const title = tr(editing ? '发送文本' : '复制文本')
  async function paste() {
    const field = input.current!
    const before = field.value
    const start = field.selectionStart
    const end = field.selectionEnd
    try {
      const text = await navigator.clipboard.readText()
      if (current !== panel || field.value !== before) return
      if (!text) throw Error()
      field.setRangeText(text, start, end, 'end')
      setValue(field.value)
      setHint('')
    } catch {
      setHint(tr('请在输入框中手动粘贴'))
    }
    field.focus()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setHint(tr('已复制'))
    } catch {
      input.current?.focus()
      input.current?.select()
      setHint(tr('已选中，请手动复制'))
    }
  }
  return (
    <Dialog.Root open onOpenChange={() => textPanel(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="portal-modal">
          <div className="modal-heading">
            <span className="modal-symbol"><Type aria-hidden /></span>
            <Dialog.Title>{title}</Dialog.Title>
          </div>
          <Dialog.Description aria-live="polite">
            {hint || (editing ? tr('输入或粘贴纯文本') : tr('复制文本'))}
          </Dialog.Description>
          <textarea ref={input} aria-label={title} dir="auto" spellCheck={false} value={value}
            readOnly={!editing} onChange={e => { setValue(e.target.value); setHint('') }} />
          {editing && <small className={size > 4096 ? 'danger' : ''}>{size} / 4096 B</small>}
          <div className="modal-actions">
            <Dialog.Close className="text">{tr(editing ? '取消' : '关闭')}</Dialog.Close>
            {editing ? <>
              <button className="text" onClick={paste}><ClipboardPaste />{tr('粘贴')}</button>
              <button className="primary" disabled={!value.trim() || size > 4096}
                onClick={() => {
                  if (current === panel && panel.send(value)) textPanel(null)
                  else setHint(tr('请稍后重试'))
                }}>{tr('发送文本')}</button>
            </> : <button className="primary" onClick={copy}><Copy />{title}</button>}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
