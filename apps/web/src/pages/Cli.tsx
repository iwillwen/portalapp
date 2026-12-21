import { tr } from '../i18n'
import { Language, Back } from '../components/Language'
import { Diagram } from '../components/Scenes'
import release from '@release'
import publicBase from '../../config/public-base.txt?raw'
import { Copy } from 'lucide-react'

import { useState, useRef, useEffect } from 'react'
import { Link } from '@tanstack/react-router'
const installCli = 'npm install -g ' + new URL(release.cli, publicBase.trim()).href
const installSdk = 'npm install ' + new URL(release.sdk, publicBase.trim()).href
const instructions =
  document.documentElement.lang === 'zh-CN'
    ? `请帮我在本机安装并了解 Portal CLI，用它把我指定的文件发送到同一局域网的手机。使用说明 https://portalapp.pages.dev/cli

1. 确认你运行在我的本机（Apple Silicon Mac 或 Windows x64），有对应架构的 Node.js 22.12+ 和 npm。如果在云端沙箱，请说明需要在本机执行。
2. 先运行 portal-cli --version。如需双向会话，请安装预览版，执行 ${installCli}。只需单向发送且未安装时，执行 npm install -g @getportalapp/cli。然后运行 portal-cli --help，简要告诉我如何使用。没有指定文件时到这里停止。
3. 如需双向互传，运行 portal-cli start --qr --json --receive-dir ./inbox，或用 portal-cli join 对方ID --json 加入。保持标准输入打开，要求我核对四位码后才允许连接。只下载我指定的文件。双向模式到此停止。
4. 只发送我明确指定的普通文件。默认在可交互的持久终端中执行 portal-cli send --json --qr -- "文件路径"。将路径作为独立参数传入。可用 --svg 指定一个新的临时文件来显示二维码。
5. 读取 stdout 首行 JSON，把 url 原样私下给我，保留 # 之后的内容。二维码在 stderr。邀请默认等待 300 秒。保持进程运行，等我扫码并提供手机上的四位码后写入 stdin。不要将邀请写入公开日志、仓库或第三方二维码服务。
6. 只有我明确同意让首个持有邀请的可达设备免配对码下载时，才用 portal-cli send --json --background --auto-approve -- "文件路径"。邀请生成不代表文件已保存。`
    : `Set up Portal CLI locally to send files I select to a phone on the same LAN. Guide: https://portalapp.pages.dev/cli. Reply in my language.

1. Check that you run on my local Apple Silicon Mac or Windows x64 machine with matching Node.js 22.12+ and npm. If in a cloud sandbox, explain that the command must run locally.
2. Check portal-cli --version. For two-way sessions run ${installCli}. For one-way sends, if missing, run npm install -g @getportalapp/cli. Run portal-cli --help and summarize usage. Stop here unless I specified files.
3. For a two-way session use portal-cli start --qr --json --receive-dir ./inbox or portal-cli join ID --json. Keep stdin open and ask me to compare codes before approval. Download only files I select. Skip the following steps in two-way mode.
4. Send only regular files I explicitly selected. In a persistent interactive terminal run portal-cli send --json --qr -- "path/to/file". Pass each path as a separate argument. Optionally use --svg with a new temporary path for the QR.
5. Privately show me the full url from the first stdout JSON line, including the fragment. QR goes to stderr. Keep stdin open for my four-digit pairing code after I scan. The invitation waits 300 seconds by default. Never expose it in public logs, repositories, or third-party QR generators.
6. Only if I explicitly authorize the first reachable invitation holder to download without a code, use portal-cli send --json --background --auto-approve -- "path/to/file". Creating an invitation does not confirm a saved file.`

export function Cli() {
  const [status, setStatus] = useState('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy(source: HTMLElement) {
    try {
      await navigator.clipboard.writeText(source.textContent)
      setStatus(tr('已复制'))
    } catch {
      const details = source.closest('details')
      if (details) details.open = true
      window.getSelection()?.selectAllChildren(source)
      setStatus(tr('已选中，请手动复制'))
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus(''), 2300)
  }
  return (
    <>
      <header>
        <a className="brand" href="./" aria-label="Portal">
          <span className="logo"></span>
        </a>
        <Back />
      </header>
      <main>
        <div className="agentHero">
          <div>
            <span className="version">PORTAL &nbsp; / &nbsp; CLI</span>
            <h1>{tr('让 AI Agent 发文件')}</h1>
            <p>{tr('把下面的指令粘贴给本机 Agent。生成报告、图片或代码包后，手机扫码就能取走。')}</p>
            <button
              className="primary"
              id="agentCopy"
              onClick={() => copy(document.getElementById('instructions')!)}
              type="button"
            >
              <Copy aria-hidden="true" size={18} />
              <span>{tr('复制给 Agent')}</span>
            </button>
            <details>
              <summary>{tr('查看指令')}</summary>
              <pre id="instructions" tabIndex={0}>
                {instructions}
              </pre>
            </details>
          </div>
          <Diagram index={3} />
        </div>
        <section className="terminalGuide">
          <h2>{tr('在终端中使用')}</h2>
          <small>macOS Apple Silicon · Windows x64 · Node.js 22.12+</small>
          <div className="command">
            <code>npm install -g @getportalapp/cli</code>
            <button
              onClick={(e) => copy(e.currentTarget.previousElementSibling as HTMLElement)}
              aria-label="npm install"
              type="button"
            >
              <Copy aria-hidden="true" size={18} />
            </button>
          </div>
          <div className="command">
            <code>portal-cli send --qr -- "report.pdf"</code>
            <button
              onClick={(e) => copy(e.currentTarget.previousElementSibling as HTMLElement)}
              aria-label="portal-cli send"
              type="button"
            >
              <Copy aria-hidden="true" size={18} />
            </button>
          </div>
          <p>
            {tr(
              '换成要发送的文件路径。手机和电脑连接同一局域网，扫码后在终端输入手机显示的四位配对码。',
            )}
          </p>
        </section>
        <section className="terminalGuide">
          <h2>{tr('双向会话与 SDK 预览版')}</h2>
          <small>{tr('两台设备必须连接到同一局域网。')} · Node.js 22.12+</small>
          {[
            installCli,
            'portal-cli start --qr --receive-dir ./inbox',
            'portal-cli join ABCD2345 --receive-dir ./inbox',
            installSdk,
          ].map((command) => (
            <div key={command} className="command">
              <code>{command}</code>
              <button
                onClick={(e) => copy(e.currentTarget.previousElementSibling as HTMLElement)}
                aria-label={command}
              >
                <Copy aria-hidden="true" size={18} />
              </button>
            </div>
          ))}
          <p>{tr('将 ABCD2345 换成对方的连接 ID。核对四位码后，创建端输入 allow 和四位码。')}</p>
          <p>
            <a href="https://github.com/iwillwen/portalapp/blob/main/CLI.md">Portal CLI ↗</a> ·{' '}
            <a href="https://github.com/iwillwen/portalapp/tree/main/packages/sdk">JavaScript SDK ↗</a>
          </p>
        </section>
      </main>
      <footer>
        <a href="https://www.npmjs.com/package/@getportalapp/cli">@getportalapp/cli ↗</a>
        <Link to="/download">{tr('下载桌面版')}</Link>
        <Language />
      </footer>
      <div id="toast" role="status" hidden={!status}>
        {status}
      </div>
    </>
  )
}
