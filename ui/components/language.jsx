import {createRoot} from 'react-dom/client'
import {Languages, ChevronDown, ArrowLeft} from 'lucide-react'
import {Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuRadioGroup, DropdownMenuRadioItem} from './menu'

export function mount(host,{codes,names,code,label}){
  const back=document.getElementById('back')
  if(back){
    const link=back.querySelector('a')
    createRoot(back).render(
      <Button asChild>
        <a className="back" href={link.getAttribute('href')}>
          <ArrowLeft aria-hidden="true" size={16}/>{link.textContent}
        </a>
      </Button>
    )
  }
  function change(next){
    if(next===code)return
    try {localStorage.setItem('portal.language',next)}catch{return}
    location.reload()
  }
  const name=names[codes.indexOf(code)]
  createRoot(host).render(
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" className="language" aria-label={label+' · '+name}>
          <Languages aria-hidden="true" size={16}/>{name}<ChevronDown aria-hidden="true" size={14}/>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="language-menu" aria-label={label} side="top" align="end" collisionPadding={10}>
        <DropdownMenuRadioGroup value={code} onValueChange={change}>
          {codes.map((value,i)=>
            <DropdownMenuRadioItem key={value} value={value} lang={value}>{names[i]}</DropdownMenuRadioItem>
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
