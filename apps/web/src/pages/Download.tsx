import { FooterMenu } from '../components/FooterMenu'
import { Link } from '@tanstack/react-router'
import { tr } from '../i18n'
import { Language, Back } from '../components/Language'
import release from '@release'
declare const __SIZES__: Record<string, string>
import { ArrowDown } from 'lucide-react'
import publicBase from '../../config/public-base.txt?raw'

// Rust serves the UI but does not embed the two desktop installers.
const binaries = import.meta.env.MODE === 'embedded' || import.meta.env.DEV ? publicBase.trim() : './'

export function Download() {
  return (
    <>
      <header>
        <a className="brand" href="./" aria-label="Portal">
          <span className="logo"></span>
        </a>
        <Back />
        <Language />
      </header>
      <main>
        <div className="cover">
          <span className="version">PORTAL &nbsp; / &nbsp; DESKTOP</span>
          <h1>{tr('下载 Portal')}</h1>
          <p>{tr('用手机扫码，在同一局域网内与电脑互传文件。')}</p>
        </div>
        <div className="platforms">
          <article>
            <svg
              viewBox="0 0 32 32"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="2" y="4" width="28" height="20" rx="3" />
              <path d="M16 24v4m-7 1h14" />
            </svg>
            <h2>macOS</h2>
            <small>
              v{release.mac.split('-')[1]} &nbsp; · &nbsp; Apple Silicon &nbsp; · &nbsp; DMG &nbsp; ·
              &nbsp; {__SIZES__[release.mac]}
            </small>
            <p>{tr('打开磁盘映像，将 Portal 拖入「应用程序」。')}</p>
            <a className="release" href={binaries + release.mac} download>
              <span>{tr('下载')}</span> macOS <ArrowDown size={18} aria-hidden="true" />
            </a>
          </article>
          <article>
            <svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">
              <path d="M2 3h13v12H2zM17 3h13v12H17zM2 17h13v12H2zM17 17h13v12H17z" />
            </svg>
            <h2>Windows</h2>
            <small>
              v{release.win.split('-')[1]} &nbsp; · &nbsp; x64 &nbsp; · &nbsp; EXE &nbsp; · &nbsp;{' '}
              {__SIZES__[release.win]}
            </small>
            <p>{tr('运行安装程序，从开始菜单打开 Portal。')}</p>
            <a className="release" href={binaries + release.win} download>
              <span>{tr('下载')}</span> Windows <ArrowDown size={18} aria-hidden="true" />
            </a>
          </article>
          <article style={{gridColumn:'1 / -1'}}>
            <h2>Chrome &amp; Edge</h2>
            <small>Portal · v0.1.2 · ZIP</small>
            <p>{document.documentElement.lang.startsWith('zh') ? '解压后，打开浏览器扩展管理页，开启开发者模式，选择「加载已解压的扩展程序」。点击工具栏图标打开弹窗，右上角箭头可展开为独立窗口。关窗后仍可传输，请保持浏览器运行。' : 'Unzip the download. In your browser’s Extensions page, enable Developer mode and choose Load unpacked. Click the toolbar icon for the popup or its top-right arrow for a separate window. Transfers continue after you close the panel while the browser stays open.'}</p>
            <a className="release" href={binaries + 'Portal-extension-0.1.2.zip'} download>{tr('下载')} · Chrome / Edge <ArrowDown size={18}/></a>
          </article>
        </div>
      </main>
      <footer>
        <FooterMenu>
          <Link to="/cli">Portal CLI &amp; MCP</Link>
          <a href={binaries + 'SHA256SUMS.txt'}>
            <span>{tr('校验文件')}</span> · SHA-256
          </a>
        </FooterMenu>
      </footer>
    </>
  )
}
