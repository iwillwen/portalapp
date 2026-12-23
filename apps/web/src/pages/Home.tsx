import { StoreLinks } from '../components/StoreLinks'
import { FooterMenu } from '../components/FooterMenu'
import { IceAddress } from '../components/IceAddress'
import { Install } from '../pwa/Install'
import { tr } from '../i18n'
import { Language } from '../components/Language'
import { Folder } from '../transfer/Folder'
import { Scenes } from '../components/Scenes'
import { Copy, Monitor } from 'lucide-react'

export function Home() {
  return (
    <>
      <header>
        <a className="brand" href="./" aria-label="Portal">
          <span className="logo"></span>
        </a>
        <span id="hostname">{tr('端到端直连')}</span>
        <StoreLinks compact />
        <Language />
      </header>
      <main>
        <section id="home">
          <div className="connect">
            <div className="intro">
              <Scenes />
              <h1>{tr('连接另一台设备')}</h1>
              <p>{tr('让对方扫描本页二维码，或输入连接 ID。')}</p>
              <div className="scan-action">
                <button id="scanOpen" aria-describedby="scanNetwork" className="primary" type="button">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M3 12h18" />
                  </svg>
                  {tr('扫一扫')}
                </button>
                <p id="scanNetwork" className="lan-note">
                  {tr('推荐使用同一 Wi-Fi，跨网直连可能消耗移动流量。')}
                </p>
              </div>
            </div>
            <div className="scan">
              <p className="lan-note">{tr('推荐使用同一 Wi-Fi，跨网直连可能消耗移动流量。')}</p>
              <canvas id="invite" aria-label={tr('本机邀请二维码')} hidden></canvas>
              <small id="time" aria-live="off">
                {tr('正在生成连接 ID…')}
              </small>
              <IceAddress />
              <button id="code" data-tooltip="" type="button" aria-label={tr('复制本机连接 ID')} hidden></button>
              <button id="copyInvite" type="button" className="text" hidden>
                <Copy aria-hidden="true" /> {tr('复制邀请链接')}
              </button>
              <button id="copyLog" type="button" className="text" data-icon="copy" hidden>
                <Copy aria-hidden="true" />
                {tr('复制连接日志')}
              </button>
              <button id="renew" className="text" type="button" hidden>
                {tr('重新生成')}
              </button>
            </div>
          </div>
          <form id="join">
            <label htmlFor="target">{tr('加入对方的连接')}</label>
            <input
              id="target"
              maxLength={18}
              placeholder={tr('输入对方的连接 ID')}
              spellCheck="false"
              autoComplete="off"
              autoCapitalize="characters"
              required
            />
            <button className="primary" id="submit">
              {tr('连接')}
            </button>
          </form>
          <p id="error" role="alert"></p>
          <button id="copyJoinLog" type="button" className="text" data-icon="copy" hidden>
            <Copy aria-hidden="true" />
            {tr('复制连接日志')}
          </button>
        </section>
        <section id="confirm" className="center" hidden>
          <div className="badge" data-icon="monitor">
            <Monitor aria-hidden="true" />
          </div>
          <h1>{tr('允许连接这台设备？')}</h1>
          <p className="lan-note">{tr('推荐使用同一 Wi-Fi，跨网直连可能消耗移动流量。')}</p>
          <p>{tr('请确认另一台设备显示相同的配对码。')}</p>
          <div className="digits"></div>
          <div className="actions">
            <button id="reject">{tr('拒绝')}</button>
            <button className="primary" id="accept">
              {tr('允许连接')}
            </button>
          </div>
        </section>
        <Folder />
      </main>
      <dialog id="scanner" aria-labelledby="scanTitle">
        <div className="row">
          <h2 id="scanTitle">{tr('扫描 Portal 二维码')}</h2>
          <button id="scanClose" className="text" type="button">
            {tr('关闭')}
          </button>
        </div>
        <p className="lan-note">{tr('推荐使用同一 Wi-Fi，跨网直连可能消耗移动流量。')}</p>
        <div id="camera">
          <video id="preview" muted playsInline></video>
        </div>
        <p id="scanHint" role="status">
          {tr('将对方的二维码放入框内')}
        </p>
        <input type="file" id="scanPhoto" accept="image/*" hidden />
        <button type="button" id="choosePhoto" className="primary">
          {tr('从相册选择')}
        </button>
        <small>{tr('仅在本机识别，不上传图片')}</small>
      </dialog>
      <footer>
        <span>{tr('文件仅在端到端传输')}</span>
        <FooterMenu>
          <a href="./cli">Portal CLI &amp; MCP</a>
          <a href="./download" target="_blank" rel="noopener">
            {tr('下载桌面版')}
          </a>
          <Install />
        </FooterMenu>
      </footer>
      <div id="toast" role="status" hidden></div>
    </>
  )
}
