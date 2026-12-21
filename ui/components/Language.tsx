import { Languages, ChevronDown, ArrowLeft } from 'lucide-react'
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
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" className="language" aria-label={label + ' · ' + name}>
            <Languages aria-hidden="true" size={16} />
            {name}
            <ChevronDown aria-hidden="true" size={14} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="language-menu"
          aria-label={label}
          side="top"
          align="end"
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
