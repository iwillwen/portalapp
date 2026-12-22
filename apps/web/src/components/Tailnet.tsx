import * as Dialog from '@radix-ui/react-dialog'
import { LogIn, Network, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { tr } from '../i18n'
import { endpoint, saveTailnet, tailnetServer } from '../pairing/tailnet'

export function Tailnet() {
  const [value, setValue] = useState(tailnetServer)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<'idle' | 'waiting' | 'connected'>('idle')
  const [peers, setPeers] = useState<{name: string; address: string}[]>([])
  const cancel = useRef<() => void>(() => {})
  useEffect(() => () => cancel.current(), [])
  const enabled = import.meta.env.MODE !== 'embedded' && !import.meta.env.DEV &&
    ['portalapp.link', 'www.portalapp.link', 'portalapp.pages.dev', '127.0.0.1', 'localhost'].includes(location.hostname)
  function settings() {
    setValue(tailnetServer())
    setError('')
    setOpen(true)
  }
  function login() {
    const tab = window.open('about:blank', '_blank')
    if (!tab) {
      setError(tr('请允许弹出新标签页后重试'))
      setOpen(true)
      return
    }
    tab.opener = null
    tab.document.title = 'Tailscale'
    tab.document.body.textContent = tr('正在连接 Tailscale…')
    tab.document.body.style.cssText = 'display:grid;place-items:center;height:90vh;font:18px system-ui;color:#135278'
    setState('waiting')
    setError('')
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.referrerPolicy = 'no-referrer'
    frame.src = './tsconnect.html'
    let redirected = false
    const timer = setTimeout(fail, 60000)
    function stop() {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      if (!redirected && !tab!.closed) tab!.close()
      frame.contentWindow?.postMessage('logout', location.origin)
      setTimeout(() => frame.remove(), 500)
      cancel.current = () => {}
    }
    function fail() {
      stop()
      setState('idle')
      setPeers([])
      setError(tr('Tailscale 登录失败，请重试'))
      setOpen(true)
    }
    function receive(e: MessageEvent) {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data) return
      const { type, url, peers } = e.data
      if (type === 'auth' && !redirected) {
        if (typeof url !== 'string' || !url.startsWith('https://login.tailscale.com/') || tab!.closed) return fail()
        clearTimeout(timer)
        redirected = true
        tab!.location.replace(url)
      } else if (type === 'failed') fail()
      else if (type === 'running') {
        clearTimeout(timer)
        if (!tab!.closed) tab!.close()
        setState('connected')
        settings()
      } else if (type === 'peers' && Array.isArray(peers)) {
        setPeers(peers.filter(p => typeof p?.name === 'string' && typeof p.address === 'string' && endpoint(p.address)))
      } else if (type === 'approval') {
        setError(tr('请在 Tailscale 中批准设备'))
        setOpen(true)
      }
    }
    cancel.current = stop
    window.addEventListener('message', receive)
    document.body.append(frame)
  }
  function reset() {
    cancel.current()
    setState('idle')
    setPeers([])
    setError('')
  }
  return (
    <Dialog.Root open={open} onOpenChange={next => next ? settings() : setOpen(false)}>
      <span className="tailnet">
        {enabled && state !== 'connected' && (
          <button className="text" onClick={state === 'waiting' ? reset : login}>
            <LogIn size={14} aria-hidden />
            {state === 'waiting' ? tr('取消') + ' · Tailscale' : tr('登录 Tailscale')}
          </button>
        )}
        <Dialog.Trigger className="text" aria-label="Tailscale STUN" title="Tailscale STUN">
          {(!enabled || state === 'connected') && 'Tailscale'}
          {tailnetServer() && ' ✓'}<Settings2 size={15} aria-hidden />
        </Dialog.Trigger>
      </span>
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
              if (state === 'connected') {
                reset()
                setTimeout(() => location.reload(), 600)
              } else location.reload()
            } catch { setError(tr('文件写入失败')) }
          }}>
            {state === 'connected' && <select aria-label="Tailscale" value=""
              onChange={e => { if(e.target.value) setValue(e.target.value) }}>
              <option value="">{tr('选择运行 Portal 的设备')}</option>
              {peers.map(peer => <option key={peer.address} value={peer.address}>
                {peer.name} · {peer.address}
              </option>)}
            </select>}
            <input aria-label="Tailscale STUN" dir="ltr" autoCapitalize="none" spellCheck={false}
              placeholder="mac.example.ts.net:3478" value={value} maxLength={259}
              onChange={e => { setValue(e.target.value); setError('') }} />
            {error && <small role="alert">{error}</small>}
            <div className="modal-actions">
              {state === 'connected' && <button type="button" className="text" onClick={reset}>{tr('退出登录')}</button>}
              <Dialog.Close type="button" className="text">{tr('取消')}</Dialog.Close>
              <button className="primary" type="submit">{tr('保存')}</button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
