import { invitation } from './pairing/invitation'
import './styles/index.css'
import { Tooltip } from './components/Tooltip'
import { ModalHost } from './components/Modal'
import { createRoot } from 'react-dom/client'
import { createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { Home } from './pages/Home'
import { Join } from './pages/Join'
import { Download } from './pages/Download'
import { Cli } from './pages/Cli'
import { tr, subscribeLanguage, currentLanguage, refreshLabels } from './i18n'
import { baseURL } from './shared/base'

// A pairing session owns its document and all of its RTC connections.
// Enter/leave it by full navigation so pagehide can cancel pending mail.
function usePage(name: string, title: string) {
  useLayoutEffect(() => {
    document.body.className = name
  }, [name])
  const language = useSyncExternalStore(subscribeLanguage, currentLanguage)
  useLayoutEffect(() => {
    document.title = tr(title)
    refreshLabels()
  }, [language, title])
}
// WebKit cancels pending imports on navigation. Keep a visible retry
// action for network failures while the page is still mounted.
function useConnection(load: () => Promise<unknown>) {
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    let active = true
    load().catch(() => {
      if (active && !document.hidden) setFailed(true)
    })
    return () => {
      active = false
    }
  }, [load])
  return failed
}
const loadHost = () => import('./pairing/scan')
const loadJoin = () => import('./pairing/join')
function Retry() {
  return (
    <main>
      <button className="primary" onClick={() => {
        // The initial route strips the fragment before the lazy module loads.
        if (invitation) history.replaceState(history.state, '', location.pathname + '#' + invitation)
        location.reload()
      }}>
        {tr('重新连接')}
      </button>
    </main>
  )
}
function HostPage() {
  usePage('portal', 'Portal · 文件互传')
  return useConnection(loadHost) ? <Retry /> : <Home />
}
function JoinPage() {
  usePage('mobile', 'Portal · 设备连接')
  const { hostname } = join.useParams()
  return useConnection(loadJoin) ? <Retry /> : <Join hostname={hostname} />
}
function DownloadPage() {
  usePage('portal downloads', '下载 Portal')
  return <Download />
}
function CliPage() {
  usePage('portal cli', 'Portal CLI · AI Agent')
  return <Cli />
}
const root = createRootRoute()
const getParentRoute = () => root
const home = createRoute({ getParentRoute, path: '/', component: HostPage })
const join = createRoute({ getParentRoute, path: '/s/$hostname', component: JoinPage })
const download = createRoute({ getParentRoute, path: '/download', component: DownloadPage })
const cli = createRoute({ getParentRoute, path: '/cli', component: CliPage })
const router = createRouter({
  routeTree: root.addChildren([home, join, download, cli]),
  basepath: baseURL.pathname,
})
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
createRoot(document.getElementById('root')!).render(<>
  <RouterProvider router={router} />
  <ModalHost />
  <Tooltip />
</>)
