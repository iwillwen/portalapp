import { ArrowUpRight } from 'lucide-react'
import { tr } from '../i18n'

const stores = [
  ['Chrome Web Store', 'https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd'],
  ['Microsoft Edge Add-ons', 'https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh'],
]

export function StoreLinks({ compact = false }: { compact?: boolean }) {
  return (
    <nav className={compact ? 'homeStores' : 'storeLinks'} aria-label={tr('浏览器扩展')}>
      {stores.map(([name, url]) => (
        <a key={url} className={compact ? undefined : 'release'} href={url} target="_blank" rel="noopener noreferrer">
          {name} <ArrowUpRight aria-hidden="true" />
        </a>
      ))}
    </nav>
  )
}
