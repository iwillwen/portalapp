import { IceAddress } from '../components/IceAddress'
import { tr } from '../i18n'
import { Language } from '../components/Language'
import { Folder } from '../transfer/Folder'
import transfer from '../../assets/transfer.svg'
import { Copy, Monitor } from 'lucide-react'

export function Join({ hostname }: { hostname: string }) {
  return (
    <>
      <header>
        <a className="brand" href="../" aria-label="Portal">
          <span className="logo"></span>
        </a>
        <button type="button" id="hostname">
          {hostname === 'Browser' ? tr('端到端直连') : hostname}
        </button>
      </header>
      <main>
        <p className="lan-note">{tr('推荐使用同一 Wi-Fi，跨网直连可能消耗移动流量。')}</p>
        <section className="center" id="idle">
          <img className="transfer" src={transfer} alt="" />
          <h1 id="title">{tr('正在获取设备信息…')}</h1>
          <p id="message" aria-live="polite">
            {tr('正在建立端到端连接…')}
          </p>
          <IceAddress />
          <button id="copyLog" type="button" className="text" data-icon="copy" hidden>
            <Copy aria-hidden="true" />
            {tr('复制连接日志')}
          </button>
          <div className="retryActions">
            <button className="primary" id="go" disabled>
              {tr('连接设备')}
            </button>
            <a className="homeLink" href="../">
              {tr('返回首页')}
            </a>
          </div>
        </section>
        <section className="center" id="pending" hidden>
          <div className="badge" data-icon="monitor">
            <Monitor aria-hidden="true" />
          </div>
          <h1>{tr('请在发起端确认')}</h1>
          <p>{tr('两边配对码一致后，点击「允许连接」。')}</p>
          <div className="digits"></div>
          <small id="timer"></small>
          <button id="cancel">{tr('取消请求')}</button>
        </section>
        <Folder />
      </main>
      <footer>
        {tr('文件仅在端到端传输')}
        <Language />
      </footer>
      <div id="toast" role="status" hidden></div>
    </>
  )
}
