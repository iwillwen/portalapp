import * as Dialog from '@radix-ui/react-dialog'
import { Network } from 'lucide-react'
import { useState } from 'react'
import { tr } from '../i18n'
import { endpoint, saveTailnet, tailnetServer } from '../pairing/tailnet'

export function Tailnet() {
  const [value, setValue] = useState(tailnetServer)
  const [error, setError] = useState('')
  return (
    <Dialog.Root onOpenChange={open => {
      if (open) { setValue(tailnetServer()); setError('') }
    }}>
      <Dialog.Trigger className="text tailnet">{tailnetServer() ? 'Tailscale ✓' : 'Tailscale'}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="portal-modal">
          <div className="modal-heading">
            <span className="modal-symbol"><Network aria-hidden /></span>
            <Dialog.Title>Tailscale STUN</Dialog.Title>
          </div>
          <Dialog.Description>
            {tr('两端填写同一台 Portal 电脑的 Tailscale IPv4 或完整 MagicDNS 名称。留空关闭，保存后刷新。')}
          </Dialog.Description>
          <form onSubmit={event => {
            event.preventDefault()
            const server = endpoint(value)
            if (value.trim() && !server) return setError('100.64.1.2:3478 / mac.example.ts.net')
            try {
              saveTailnet(server)
              location.reload()
            } catch { setError(tr('文件写入失败')) }
          }}>
            <input aria-label="Tailscale STUN" dir="ltr" autoCapitalize="none" spellCheck={false}
              placeholder="mac.example.ts.net:3478" value={value} maxLength={259}
              onChange={e => { setValue(e.target.value); setError('') }} />
            {error && <small role="alert">{error}</small>}
            <div className="modal-actions">
              <Dialog.Close type="button" className="text">{tr('取消')}</Dialog.Close>
              <button className="primary" type="submit">{tr('保存')}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
