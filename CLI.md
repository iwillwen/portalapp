# Portal CLI

[双向会话与 JavaScript SDK](PORTAL-SDK.md)

[官网指引和「复制给 Agent」](https://portalapp.link/cli) · [npm](https://www.npmjs.com/package/@getportalapp/cli)

Apple Silicon Mac 和 Windows x64 可使用对应架构的 Node.js 18+ 安装。

```sh
npm install -g https://portalapp.link/getportalapp-cli-0.6.2.tgz
portal-cli --version
portal-cli send --qr -- "报告.pdf"
```

以下示例使用本地构建时的路径。通过 npm 安装后将 `./portal-cli` 换为 `portal-cli`。

将命令行工具运行在与手机互通的局域网电脑上。无需启动桌面程序。macOS 使用 `./portal-cli`，Windows PowerShell 使用 `.\portal-cli.exe`。默认模式下手机需能打开公网 HTTPS 页面，同时可以访问这台电脑的局域网 IPv4。请允许本地网络访问，并使用可信网络。

## 与 SDK 应用互传

官方 CLI 默认使用官方信令。与第三方 SDK 应用配对时，双方要使用同一套[自建信令](services/signaling/rust/README.zh-CN.md)。将应用的 `/pair` 代理到容器，在运行 CLI 的终端设置应用根地址，再创建或加入会话。

```sh
export QD_PUBLIC_BASE=https://app.example.com/
portal-cli start --qr --receive-dir ./inbox
```

PowerShell 中使用 `$env:QD_PUBLIC_BASE = "https://app.example.com/"`。将示例域名替换为你的部署地址。浏览器发送的短文本在 CLI 中可按 UTF-8 文本文件接收，CLI 不会自动写入系统剪贴板。

## 纯局域网 HTTP 模式（本地构建版）

```sh
portal-cli list-ips
portal-cli start --lan --qr --receive-dir ./inbox
portal-cli start --lan --ip 192.168.1.20 --qr --receive-dir ./inbox -- report.pdf
portal-cli send --lan --qr -- report.pdf
portal-cli join --lan --link-stdin --receive-dir ./received
```

先用 list-ips 查看可选地址。start 和 send 可用 --ip 指定其中一个，不指定时自动选择。手机用系统相机扫码。另一台电脑可把完整链接作为 join 的首行输入，或用 --qr-image 读取二维码。纯局域网模式不使用公网 ID 或 WebRTC，HTTP 页面和文件仅适合可信网络。

start 端核对后输入 `allow 1234`，将数字换为实际配对码。主机用 `share 文件路径` 分享，加入端用 `download 文件ID` 下载。加入端用 `share 文件路径` 直接上传，主机自动保存到接收目录（默认当前目录）。主机可用 `revoke 文件ID` 撤回分享。双方都可用 `list` 和 `close`。send 只允许对方下载，按提示输入四位码确认。

## 双向会话（CLI 0.6.2，Node.js 22.12+）

使用本地构建的 npm 包，或先在工作区执行 `npm ci && npm run build:sdk` 并将下文的 portal-cli 替换为 `node packages/cli/portal.cjs`。原生程序支持 send 和 start --lan。join 需使用 Node.js 入口。

```sh
portal-cli start --qr --receive-dir ./inbox -- report.pdf
portal-cli join ABCD2345 --receive-dir ./received
```

创建端显示链接、二维码与 ID，加入端也可以用 `join --link-stdin` 粘贴链接，或 `join --qr-image invite.png` 读取 PNG、JPEG。核对四位数字后创建端输入 `allow 0123`，拒绝时输入 `reject`。两端均可输入 `share 路径`、`list`、`download 文件ID`、`cancel`、`revoke 文件ID`、`close`。只会下载明确选择的文件。默认保存到当前工作目录，同名文件自动编号。接收目录需支持硬链接。

`start` 和 `join` 加上 `--json` 即可由 Agent 通过标准输入输出交换 JSON Lines。保持标准输入打开，关闭输入会结束会话。详见 [CLI 包使用说明](packages/cli/README.md)。

## 手动扫码

```sh
./portal-cli send --qr -- "报告.pdf" "照片.jpg"
```

手机用系统相机扫码，电脑终端输入手机上的四位配对码。确认后，手机可以单独下载或打包下载。终端请保持打开。按 Ctrl+C 停止。支持 1 至 500 个普通文件，目录请先压缩。路径以连字符开头时，放在 `--` 后面。

## AI Agent 一次调用

```sh
./portal-cli send --background --auto-approve --json --svg ./invite.svg -- "报告.pdf"
```

命令生成邀请后立即返回。stdout 只有一行 JSON，包含 event、url、pid、expiresIn、files、svg。将 url 原样交给接收人，保留 # 后的参数。可以直接展示生成的 SVG，也能将 url 交给其他二维码渲染器。无需图片时省略 `--svg`。只需要 URL 时省略 `--json`。终端二维码用 `--qr`，与交互提示一样写入 stderr。

- 后台模式必须显式使用 `--auto-approve`。持有完整邀请的第一台可达设备会自动获准下载指定文件。请只在私密渠道中展示，避免把邀请或图片写入公开日志和版本库。SVG 不会覆盖已有文件，用完可删除。
- 邀请默认等待 300 秒。可用 `--timeout 90` 缩短等待时间，允许 1 到 300 秒。此期限只控制配对前的等待。已连接时，全部文件发送完后保留约 10 秒，断开或空闲超时后也会结束。若要提前结束后台服务，请核实返回的 PID 后终止对应的 portal-cli 进程。
- 后台命令成功表示已生成邀请。需要追踪发送结果时省略 `--background`，让 Agent 保持进程运行并逐行读取 stdout。事件依次为 invite、pending（手动模式）、ready、served、ended。served 表示服务端已输出全部数据，无法确认接收人最终保存到了相册或磁盘。
- 如果 Agent 运行器会清理所有子进程，请在持续运行的终端会话以前台模式执行。云端沙箱不能直接访问手机所在的局域网时，应在本地电脑上启动 CLI。
- 文件传输只允许下载。WebRTC 负责配对与传递临时下载地址，文件由本机通过局域网 HTTP 提供，公网服务不存储文件。保持原文件不变，避免传输中移动或改名。

## 配置与构建

默认沿用桌面版的 hostname、publicBase。可用环境变量 PORTAL_HOSTNAME 和 QD_PUBLIC_BASE 覆盖。执行 `portal-cli --help` 查看参数。

在源码根目录运行 macOS 的 `sh scripts/cli-mac.sh` 或 Windows 的 `scripts/cli-windows.ps1`。打包产物位于 dist。无 GUI 构建命令如下。

```sh
cargo build --locked --release --no-default-features --features cli --bin portal-cli
```
