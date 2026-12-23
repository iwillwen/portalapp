import { useEffect, useRef } from 'react'
import { bindTooltips } from '../shared/tooltip'

export function Tooltip() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => bindTooltips(ref.current!), [])
  return <span ref={ref} role="tooltip" className="portal-tooltip" hidden />
}
