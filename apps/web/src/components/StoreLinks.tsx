import { ArrowUpRight } from 'lucide-react'
import { tr } from '../i18n'

// Browser artwork from https://github.com/alrra/browser-logos/tree/main/src
import chromeIcon from '../../assets/chrome.svg'
import edgeIcon from '../../assets/edge.svg'

const [chrome, edge] = [
  ['Chrome Web Store', 'https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd', chromeIcon],
  ['Microsoft Edge Add-ons', 'https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh', edgeIcon],
]

function currentStore() {
  const ua = navigator.userAgent
  const hints = (navigator as Navigator & {
    userAgentData?: { mobile: boolean; brands: { brand: string }[] }
  }).userAgentData
  if (hints?.mobile || /Android|iPhone|iPad|iPod|Mobile|Electron|OPR\/|Vivaldi\/|YaBrowser\//i.test(ua)) return
  // Edge also advertises Chrome in its legacy UA.
  if (/Edg\//.test(ua)) return edge
  if (!/Chrome\//.test(ua)) return
  if (hints?.brands.length && !hints.brands.some(({ brand }) => brand === 'Google Chrome')) return
  return chrome
}

export function StoreLinks({ compact = false }: { compact?: boolean }) {
  const store = compact ? currentStore() : undefined
  if (compact && !store) return null
  const stores = store ? [store] : [chrome, edge]
  return (
    <nav className={compact ? 'homeStores' : 'storeLinks'} aria-label={tr('浏览器扩展')}>
      {stores.map(([name, url, icon]) => (
        <a key={url} aria-label={name} data-tooltip="" className={compact ? undefined : 'release'} href={url} target="_blank" rel="noopener noreferrer">
          <img src={icon} alt="" width={compact ? 18 : 24} height={compact ? 18 : 24} />
          <span>{name}</span> <ArrowUpRight aria-hidden="true" />
        </a>
      ))}
    </nav>
  )
}
