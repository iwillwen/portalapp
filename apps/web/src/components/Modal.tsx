// Adapted from shadcn/ui Alert Dialog and Dialog, matching the existing menu primitives.
import * as Alert from '@radix-ui/react-alert-dialog'
import * as Dialog from '@radix-ui/react-dialog'
import { Link2, Unplug } from 'lucide-react'
import { useRef, useSyncExternalStore } from 'react'
import { tr } from '../i18n'

type Modal = { kind: 'disconnect'; accept: () => void } | { kind: 'invite'; url: string }
let current: Modal | null = null
let trigger: HTMLElement | null = null
function restoreFocus(event: Event) {
  event.preventDefault()
  if (current) return
  trigger?.focus({ preventScroll: true })
  trigger = null
}
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function show(next: Modal | null) {
  if (next) trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  current = next
  for (const notify of listeners) notify()
}
export function closeModal() {
  show(null)
}
export function confirmDisconnect(accept: () => void) {
  if (!current) show({ kind: 'disconnect', accept })
}
export function showInvite(url: string) {
  if (!current) show({ kind: 'invite', url })
}

export function ModalHost() {
  const modal = useSyncExternalStore(subscribe, () => current)
  const link = useRef<HTMLTextAreaElement>(null)
  if (!modal) return null
  const onOpenChange = (open: boolean) => {
    if (!open && current === modal) closeModal()
  }
  if (modal.kind === 'disconnect') {
    return (
      <Alert.Root open onOpenChange={onOpenChange}>
        <Alert.Portal>
          <Alert.Overlay className="modal-overlay" />
          <Alert.Content className="portal-modal" onCloseAutoFocus={restoreFocus}>
            <div className="modal-heading">
              <span className="modal-symbol destructive"><Unplug aria-hidden /></span>
              <Alert.Title>{tr('断开连接？')}</Alert.Title>
            </div>
            <Alert.Description>{tr('断开后共享文件夹会清空。需要保留的文件请先下载或另存。')}</Alert.Description>
            <div className="modal-actions">
              <Alert.Cancel id="disconnect-cancel">{tr('取消')}</Alert.Cancel>
              <Alert.Action id="disconnect-confirm" className="primary" onClick={() => {
                if (current !== modal) return
                closeModal()
                modal.accept()
              }}>{tr('断开连接')}</Alert.Action>
            </div>
          </Alert.Content>
        </Alert.Portal>
      </Alert.Root>
    )
  }
  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="portal-modal" onCloseAutoFocus={restoreFocus} onOpenAutoFocus={(event) => {
          event.preventDefault()
          link.current?.focus()
          link.current?.select()
        }}>
          <div className="modal-heading">
            <span className="modal-symbol"><Link2 aria-hidden /></span>
            <Dialog.Title>{tr('复制邀请链接')}</Dialog.Title>
          </div>
          <Dialog.Description>{tr('已选中，请手动复制')}</Dialog.Description>
          <textarea ref={link} readOnly dir="ltr" aria-label={tr('复制邀请链接')}
            value={modal.url} onClick={(event) => event.currentTarget.select()} />
          <div className="modal-actions">
            <Dialog.Close className="primary">{tr('关闭')}</Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
