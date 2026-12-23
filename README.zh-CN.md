<p align="center">
  <a href="https://portalapp.link/"><img src="docs/portal.svg" alt="Portal — 一张照片从手机穿过传送门到达电脑" width="100%"></a>
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong> &nbsp; <a href="https://ko-fi.com/iwillwen"><img src="docs/milk-tea.zh-CN.svg" height="30" align="absmiddle" alt="请我喝杯奶茶 · Ko-fi"></a></p>

<h1 align="center">Portal · 手机和电脑在局域网内互传文件</h1>

<p align="center">
  一台设备打开 Portal，另一台用任意扫码工具扫一扫，就能双向传文件。<br>
  <strong>免安装、免注册，文件在设备间直接传输。</strong>
</p>

<p align="center">
  <a href="https://portalapp.link/"><strong>立即使用</strong></a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/download">下载桌面版</a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/cli#mcp">MCP 配置</a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/cli">CLI 与 AI Agent</a> &nbsp; · &nbsp;
  <a href="docs/how-it-works.zh-CN.md">工作原理</a>
</p>

<p align="center">
  浏览器扩展 &nbsp; · &nbsp;
  <a href="https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd"><img src="apps/web/assets/chrome.svg" width="18" height="18" align="absmiddle" alt=""> Chrome Web Store</a> &nbsp; · &nbsp;
  <a href="https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh"><img src="apps/web/assets/edge.svg" width="18" height="18" align="absmiddle" alt=""> Microsoft Edge Add-ons</a>
</p>

https://github.com/user-attachments/assets/48e9806b-b26e-4c0e-9b9a-f4eacba5a521

<details>
<summary>展开静音预览</summary>

<p align="center">
  <img src="docs/portal-intro.webp" width="720" alt="手机与电脑双向传输文件，AI Agent 发来报告并请你拍照回传。">
</p>

</details>

## 第一次传文件

想把手机里的照片传到电脑，再把电脑里的 PDF 发回手机？一次连接就够了。

1. **连接设备。** 让两台设备加入同一局域网。在一台设备上打开 [Portal](https://portalapp.link/)，另一台用相机或任意扫码工具扫描页面上的二维码，打开链接。不方便扫码时，两边都打开 Portal，在「加入对方的连接」里输入另一台设备显示的 **8 位连接 ID**。邀请 5 分钟内有效。
2. **核对配对码。** 确认两边屏幕上的 **4 位数字**一致，再在发起端点击「允许连接」。
3. **双向收发。** 手机上添加照片，电脑上把 PDF 拖进网页。双方都能点击「下载」接收自己需要的文件。如果接收后出现「保存」按钮，请在结束连接前点它保存文件。

共享文件夹只在本次会话中有效。浏览器添加文件时，先把文件名和大小告诉对方。对方点击「下载」后，文件内容才开始传输。

**发送文本。** 点击「添加文件」旁的 **T**，输入或粘贴最多 4 KiB 的 UTF-8 文本，核对后点击「发送文本」。对方可以在浏览器中查看并复制。旧版客户端可按 `.txt` 文件接收。

<details>
<summary>安卓 Chrome 一直连不上怎么办？</summary>

打开系统「设置 → 应用 → Chrome → 权限」。如果有「附近的设备」或「本地网络」，请允许访问。重新打开 Portal，若浏览器另行询问网站权限，也请允许访问本地网络。

</details>

## Portal、AirDrop、LocalSend 和 PairDrop 怎么选？

| 工具 | 连接方式 | 适合的场景 |
| --- | --- | --- |
| **[Portal](https://portalapp.link/)** | 扫码或输入连接 ID，再核对 4 位配对码。 | 同一局域网内，两台设备只用浏览器就能互传文件和文本，也可以让终端或本机 AI Agent 参与收发。 |
| [AirDrop（隔空投送）](https://support.apple.com/guide/security/airdrop-security-sec2261183f4/web) | 附近的 Apple 设备通过蓝牙发现彼此，再用点对点 Wi-Fi 直连。 | 两台设备都支持隔空投送，无需接入同一个 Wi-Fi。 |
| [LocalSend](https://localsend.org/) | 打开应用，选择附近的设备。接收方也可以[通过浏览器下载](https://github.com/localsend/protocol#51-browser-url)。 | 经常跨平台互传，希望断网时也能在局域网里自动发现设备。 |
| [PairDrop](https://github.com/schlagmichdoch/PairDrop) | 用浏览器选择附近的设备、配对设备或加入临时房间。 | 希望用浏览器传文件或文字，也有跨网络分享的需求。 |

## 文件经过哪里？

Portal 官网提供网页，并交换短期有效的加密配对消息。**文件内容不经官网服务器中转。** 两台设备需要能直接通信。浏览器之间也可通过 可达的公网 IPv6 地址连接，使用移动网络可能产生流量费用。访客 Wi-Fi 可能会隔离设备，即使网络名称相同也无法互传。

- **浏览器之间互传** — 文件走加密的 WebRTC 数据通道。传输完成前，请保持两边的网页打开。
- **电脑和手机互传** — [桌面版](https://portalapp.link/download)可以将收到的文件自动存到指定文件夹。手机从桌面版下载时，使用临时的局域网 HTTP 链接。
- **没有互联网** — 在桌面版开启「纯局域网模式」，再扫描新的二维码。电脑会通过 HTTP 提供网页并收发文件。HTTP 传输未加密，请只在可信网络中使用。

**Portal 不会上传连接日志。** 网页只在内存中保留最近的诊断记录。点击「复制连接日志」后，网页会将日志写入剪贴板，或显示文本供你手动复制。日志可能包含浏览器信息、时间和传输大小，分享前请先检查。

[查看配对流程图、传输方式和常见问题 →](docs/how-it-works.zh-CN.md)

## 开发者指南

### MCP 服务端 · 让 AI 助手收发文件

安装 Node.js 22.12 或更高版本后，把以下配置加入 MCP 客户端。首次启动时，npx 会从 npm 下载服务端。

```json
{
  "mcpServers": {
    "portal": {
      "command": "npx",
      "args": ["-y", "@getportalapp/mcp"]
    }
  }
}
```

把文件放到 `~/Portal/outbox`，让助手创建 Portal 二维码。用手机扫码，向助手提供四位配对码，确认连接后再让助手分享文件。接收的文件保存在 `~/Portal/inbox`。[工具与配置说明](packages/mcp/README.md) · [npm](https://www.npmjs.com/package/@getportalapp/mcp)

### CLI · 在终端或 AI Agent 中收发文件

在 **Apple Silicon Mac** 或 **Windows x64** 电脑上安装 **Node.js 22.12+**，然后运行以下命令，开启双向会话。

```sh
npm install -g @getportalapp/cli
portal-cli start --qr --receive-dir ./inbox
```

用手机扫码，或在另一台电脑上运行 `portal-cli join ABCD2345`，将示例 ID 换成实际连接 ID。核对两端的四位配对码后，在创建会话的终端输入 `allow 1234`，将数字换成实际配对码。

| 会话内命令 | 用途 |
| --- | --- |
| `share report.pdf` | 共享文件，供对方下载。 |
| `list` | 查看共享文件及其 ID。 |
| `download <文件 ID>` | 将选中的文件保存到接收目录。 |
| `close` | 结束会话。 |

本地 Agent 可以给 `start` 或 `join` 加上 `--json`，保持标准输入打开。每行写入一条命令，例如 `{"command":"list"}`，再从标准输出读取事件。

[CLI 使用说明](CLI.md) · [复制给本机 Agent 的指令](https://portalapp.link/cli)

### TypeScript SDK · 在网页中集成互传

用 SDK 可以自定义配对界面和文件列表。SDK 需要[自托管信令服务](services/signaling/rust/README.zh-CN.md)。将 `baseURL` 设为你的应用 HTTPS 根地址，并把 `/pair` 转发到信令服务。

```sh
npm install @getportalapp/sdk
```

```ts
import { Portal } from '@getportalapp/sdk'

async function joinAndShare(invite: string, file: File, showCode: (code: string) => void) {
  const portal = new Portal({ baseURL: 'https://app.example.com/' })
  const session = await portal.join(invite)
  session.on('pending', ({ code }) => showCode(code))
  if (session.code) showCode(session.code)
  await session.ready()
  session.share([file])
  return session
}
```

传入连接 ID 或邀请链接、用户选中的文件，以及显示配对码的函数。对方下载期间请保持会话打开，结束后调用 `session.close()`。

[SDK 接入与下载示例](PORTAL-SDK.md)

如果应用和自建信令服务不同源，请参阅[跨域接入说明](PORTAL-SDK.md#跨域与自托管)。

## 自托管（Self-hosted）

**只部署 SDK 信令服务** · [使用 Docker 启动独立 Rust 服务](services/signaling/rust/README.zh-CN.md)，接入自己的应用。

### 部署完整网页端

[网页端](apps/web)使用 React 和 TypeScript，[桌面端](apps/desktop)使用 Rust 和 GPUI。[配对服务](services/signaling)运行在 Cloudflare Pages 上，使用 D1 存储短期消息。

安装 Node.js 22.12+，在仓库根目录运行以下命令，即可在本机启动网页和配对服务。构建时会下载缺失的发布包并校验文件。

```sh
npm ci
npm run build:pages
npx wrangler d1 execute portalapp-pair --local --file services/signaling/schema.sql
npx wrangler pages dev --port 8788
```

在两个浏览器中打开 [localhost:8788](http://localhost:8788/) 即可测试。桌面端构建、测试和自部署步骤见[开发与部署指南](docs/development.zh-CN.md)。

## 参与贡献

传输卡住了？欢迎[提交 Issue](https://github.com/iwillwen/portalapp/issues/new)，注明两端设备、系统和浏览器版本、复现步骤，以及两端分别出现的现象。请勿附上邀请链接、二维码或配对码。安全问题请[私密报告](SECURITY.md)。

欢迎改进代码、翻译和文档。Fork 仓库后，按[开发指南](docs/development.zh-CN.md)在本地运行 Portal，向 `main` 提交 Pull Request，说明改动和测试方法。修改网页后，请运行 `npm run build:web`，再用两个浏览器互相传一次文件。

## 许可证

本项目使用自定义许可证，对使用者有限制。使用或再分发 Portal 前，请阅读[许可证第 2 条](LICENSE)。

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [许可证原文](https://github.com/the-shop/mitnc)。第三方组件保留各自的许可证。
