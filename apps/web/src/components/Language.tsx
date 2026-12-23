import { useState } from 'react'
import { Languages, ArrowLeft } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from './menu'

import { tr, code, codes, names } from '../i18n'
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
  const label = tr('语言')
  function change(next: string) {
    if (next === code) return
    try {
      localStorage.setItem('portal.language', next)
    } catch {
      return
    }
    location.reload()
  }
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
            if ((event.target as Element).closest?.('.language-host')) event.preventDefault()
          }}
          collisionPadding={10}
        >
          <DropdownMenuRadioGroup value={code} onValueChange={change}>
            {codes.map((value, i) => (
              <DropdownMenuRadioItem key={value} value={value} lang={value}>
                {names[i]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
