import { useEffect, useRef } from 'react'

// One overlay outside scrolling panels. Use the control's accessible name unless
// it needs a shorter action label (for example, a long terminal command).
export function Tooltip() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const tip = ref.current!
    const controller = new AbortController()
    const { signal } = controller
    let active: HTMLElement | null = null
    const hide = () => {
      active = null
      tip.hidden = true
    }
    function show(event: PointerEvent | FocusEvent) {
      const target = event.target
      if (!(target instanceof Element)) return
      const button = target.closest<HTMLElement>('[data-tooltip]')
      if (!button || button.matches(':disabled,[aria-expanded=true]')) return
      if ('pointerType' in event) {
        if (event.pointerType === 'touch') return
      } else if (!button.matches(':focus-visible')) return
      const text = button.dataset.tooltip || button.getAttribute('aria-label')
      if (!text) return
      active = button
      tip.textContent = text
      tip.hidden = false
      position()
    }
    function position() {
      if (!active) return
      const rect = active.getBoundingClientRect()
      if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return hide()
      const { offsetWidth: w, offsetHeight: h } = tip
      const left = rect.left + (rect.width - w) / 2
      tip.style.left = Math.max(8, Math.min(left, document.documentElement.clientWidth - w - 8)) + 'px'
      tip.style.top = (rect.bottom + h + 12 <= innerHeight ? rect.bottom + 6 : rect.top - h - 6) + 'px'
    }
    document.addEventListener('pointerover', show, { signal })
    document.addEventListener('focusin', show, { signal })
    for (const event of ['pointerout', 'pointerdown', 'focusout', 'click']) {
      document.addEventListener(event, hide, { signal, capture: true })
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hide() }, { signal })
    document.addEventListener('scroll', position, { signal, capture: true })
    window.addEventListener('resize', hide, { signal })
    window.addEventListener('blur', hide, { signal })
    return () => controller.abort()
  }, [])
  return <span ref={ref} role="tooltip" className="portal-tooltip" hidden />
}
