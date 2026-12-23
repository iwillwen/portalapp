import { ArrowUpRight } from 'lucide-react'
import { tr } from '../i18n'

// Browser artwork from https://github.com/alrra/browser-logos/tree/main/src
import chromeIcon from '../../assets/chrome.svg'
import edgeIcon from '../../assets/edge.svg'

const stores = [
  ['Chrome Web Store', 'https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd', chromeIcon],
  ['Microsoft Edge Add-ons', 'https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh', edgeIcon],
]

export function StoreLinks({ compact = false }: { compact?: boolean }) {
  return (
    <nav className={compact ? 'homeStores' : 'storeLinks'} aria-label={tr('浏览器扩展')}>
      {stores.map(([name, url, icon]) => (
        <a key={url} className={compact ? undefined : 'release'} href={url} target="_blank" rel="noopener noreferrer">
          <img src={icon} alt="" width={compact ? 18 : 24} height={compact ? 18 : 24} />
          {name} <ArrowUpRight aria-hidden="true" />
        </a>
      ))}
    </nav>
  )
}
