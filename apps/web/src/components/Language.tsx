import { useEffect, useId, useState } from 'react'
import kofiIcon from '../../assets/kofi.png'
import { Languages, ArrowLeft } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from './menu'

import { tr, code, codes, names, changeLanguage } from '../i18n'
export function Back() {
  return (
    <span id="back">
      <Button asChild>
        <a className="back" href="./">
          <ArrowLeft aria-hidden="true" size={16} />
          {tr('返回网页版')}
        </a>
      </Button>
    </span>
  )
}
export function Language() {
  const [open, setOpen] = useState(false)
  const tooltipId = useId()
  const [showTip, setShowTip] = useState(false)
  useEffect(() => {
    if (!showTip) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowTip(false)
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [showTip])
  const label = tr('语言')
  const name = names[codes.indexOf(code)]
  return (
    <span className="language-host">
      <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
        {/* Use click for touch and assistive activation. Suppress Radix's earlier pointer toggle. */}
        <DropdownMenuTrigger
          asChild
          onPointerDown={event => event.preventDefault()}
          onClick={() => setOpen(value => !value)}
        >
          <Button type="button" className="language icon" title={label} aria-label={label + ' · ' + name}>
            <Languages aria-hidden="true" size={20} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="language-menu"
          aria-label={label}
          side="bottom"
          align="end"
          onInteractOutside={event => {
            if ((event.target as Element).closest?.('button.language')) event.preventDefault()
          }}
          collisionPadding={10}
        >
          <DropdownMenuRadioGroup value={code} onValueChange={changeLanguage}>
            {codes.map((value, i) => (
              <DropdownMenuRadioItem key={value} value={value} lang={value}>
                {names[i]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <a className="support-link icon" href="https://ko-fi.com/iwillwen" target="_blank" rel="noopener noreferrer"
        aria-labelledby={tooltipId}
        onPointerEnter={e => { if (e.pointerType !== 'touch') setShowTip(true) }}
        onPointerLeave={() => setShowTip(false)}
        onFocus={e => setShowTip(e.currentTarget.matches(':focus-visible'))}
        onBlur={() => setShowTip(false)}
        onClick={() => setShowTip(false)}>
        <img src={kofiIcon} alt="" width="24" height="24" />
        <span role="tooltip" id={tooltipId} hidden={!showTip || open}>{tr('请我喝杯奶茶')}</span>
      </a>
    </span>
  )
}
