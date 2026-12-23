import { Menu } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { tr } from '../i18n'

export function FooterMenu({ children }: { children: ReactNode }) {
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
      </nav>
    </div>
  )
}
