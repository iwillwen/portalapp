import { Menu } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import en from '../i18n/privacy-en.txt?raw'
import tw from '../i18n/privacy-zh-TW.txt?raw'
import cn from '../i18n/privacy-zh-CN.txt?raw'
import { currentLanguage, tr } from '../i18n'

export function FooterMenu({ children }: { children: ReactNode }) {
  const policy = useRef<HTMLDialogElement>(null)
  const lang = currentLanguage()
  const [label, text] = lang === 'zh-CN' ? ['隐私政策', cn] : lang === 'zh-TW' ? ['隱私政策', tw] : ['Privacy policy', en]
  const id = useId()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <div className="footer-actions">
      <a className="icon" href="https://github.com/iwillwen/portalapp" target="_blank" rel="noopener noreferrer"
        aria-label="GitHub" data-tooltip="">
        <svg aria-hidden="true" fill="currentColor" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"/></svg>
      </a>
      <div className="footer-menu" ref={root}>
        <button type="button" ref={trigger} className="icon" aria-label={tr('菜单')}
          data-tooltip={tr('更多')} aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Menu aria-hidden />
        </button>
        <nav id={id} hidden={!open} aria-label={tr('菜单')} onClick={event => {
          if (event.currentTarget.contains(event.target as Node) &&
            (event.target as Element).closest('a,button')) setOpen(false)
        }}>
          {children}
          <button type="button" onClick={() => policy.current?.showModal()}>{label}</button>
        </nav>
        <dialog ref={policy} aria-label={label} style={{width:'min(92vw, 42rem)',maxHeight:'82dvh',margin:'auto',border:0,borderRadius:18,padding:'1.5rem',textAlign:'left'}}>
          <form method="dialog" style={{position:'sticky',top:0,float:'right'}}><button aria-label={tr('关闭')}>×</button></form>
          <article style={{whiteSpace:'pre-wrap',lineHeight:1.7}}>{text}</article>
        </dialog>
      </div>
    </div>
  )
}
