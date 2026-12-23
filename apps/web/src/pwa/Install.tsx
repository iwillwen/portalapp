import { useState, useEffect } from 'react'
import { baseURL as base } from '../shared/base'
import { tr } from '../i18n'

interface InstallEvent extends Event {
  prompt(): Promise<void>
}
let available: InstallEvent | null = null
if (import.meta.env.PROD && 'serviceWorker' in navigator && isSecureContext) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    available = event as InstallEvent
  })
  navigator.serviceWorker
    .register(new URL('sw.js', base), { scope: base.href })
    .catch((error) => console.warn('Offline support unavailable', error))
}
export function Install() {
  const [prompt, setPrompt] = useState(available)
  useEffect(() => {
    const update = () => setPrompt(available)
    const clear = () => {
      available = null
      update()
    }
    update()
    window.addEventListener('beforeinstallprompt', update)
    window.addEventListener('appinstalled', clear)
    return () => {
      window.removeEventListener('beforeinstallprompt', update)
      window.removeEventListener('appinstalled', clear)
    }
  }, [])
  if (!prompt) return null
  return (
    <button
      type="button"
      className="text"
      onClick={() => {
        available = null
        setPrompt(null)
        void prompt.prompt()
      }}
    >
      {tr('安装 Portal PWA')}
    </button>
  )
}
