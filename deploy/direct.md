# Portal 部署

## 选择部署范围

- **自有应用接入 SDK**。按[独立 Rust 服务指南](../services/signaling/rust/README.zh-CN.md)启动 `ghcr.io/iwillwen/portal-signaling:0.2.0`，将应用的 `/pair` 转发至容器。健康检查为 `GET /health`。单独部署容器不会生成网页。
- **完整 Portal 网页和信令**。使用下文的 `public` 服务和本目录的 Compose 配置，或参考 [Cloudflare Pages 部署步骤](../docs/development.zh-CN.md#cloudflare-pages)。
- **没有互联网的可信局域网**。使用桌面版纯局域网模式，无需部署信令。

## 桌面端

在 Mac 执行 `sh scripts/mac.sh`。在 Windows 上用 PowerShell 执行 `scripts/windows.ps1`。成品位于 dist。需要开机运行时，分别使用 app.portal.plist 或 register-portal.ps1，确保路径和实际安装位置一致。

首次启动只写入 hostname，公网地址随应用更新。旧配置若仍指向旧站点，删除 publicBase 字段即可恢复默认。自部署时可按下例指定地址。修改后请从托盘退出并重启。命令行选项 `--init-config` 仅初始化配置，`--background` 仅启动托盘。

| 平台 | 配置文件 |
|---|---|
| macOS | `~/Library/Application Support/Portal/config.json` |
| Windows | `%LOCALAPPDATA%\Portal\config.json` |

```json
{
  "hostname": "Studio-Mac",
  "publicBase": "https://go.example.com/"
}
```

hostname 使用 1 至 63 位英文字母、数字或中间的连字符。仅用于 Portal，修改后不会改系统主机名。省略 publicBase 时使用 apps/web/config/public-base.txt。PORTAL_HOSTNAME 可在受管环境中跳过配置文件，QD_PUBLIC_BASE 可单独覆盖公网地址。

允许 Portal 在专用网络上访问局域网。mDNS 使用 UDP 5353 发布和发现 `_portal._tcp.local.`，不依赖内网 DNS。连接使用局域网 UDP 与动态 TCP 端口。设备间需要可以直接通信，访客隔离、跨 VLAN、防火墙或 VPN 可能阻断连接。默认模式下，桌面二维码带有真实的私有 IPv4 候选地址，无需手机解析 .local。纯网页配对受浏览器 ICE 候选和本地网络权限影响。

### 纯局域网模式

桌面端空闲时，在主页「复制连接地址」下方开启「纯局域网模式」。开关默认关闭，选择保存在配置目录的 `lan-only.json`。切换后请重新扫码。二维码和复制的链接都指向 `http://192.168.1.20:端口/s/Studio-Mac#lan-邀请` 这样的地址。仅有一个私有 IPv4 时自动使用它，有多个时可在「设置 → 局域网 IP 地址」下拉选择与手机互通的 IP。切换会重新绑定服务并生成新邀请。重启后默认使用系统首选局域网地址。

手机用系统相机扫码，电脑提供页面。核对四位码后允许连接。配对、上传、下载和进度同步都使用 HTTP，不需要公网、mDNS、WebRTC、STUN 或 TURN。此模式的页面和文件均未加密，仅在可信局域网中使用。邀请限用一次，五分钟后失效。两台设备需允许动态 TCP 端口互通。

### 断开与重新连接

保留原来的配对页面，连接结束后可在加入端点击「重新连接」。浏览器互连时，发起端需保持页面打开。重新建立会话时要重新核对配对码并允许连接，共享文件列表从空列表开始。重连邀请限用一次，约五分钟有效。更换网络、切换模式、重启应用、刷新页面或邀请失效后，请重新扫码或使用新连接 ID。

纯局域网模式会先重试短暂失败的状态请求。原会话仍有效时，点击「重新连接」可继续使用之前的文件列表。会话已结束时，只有先前通过配对的浏览器才能从原 IP 使用重连凭据申请新会话。

## 公网入口

```sh
rustup target add x86_64-unknown-linux-musl
CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --locked --no-default-features --bin Portal --target x86_64-unknown-linux-musl
cp target/x86_64-unknown-linux-musl/release/Portal deploy/Portal
docker compose -f deploy/compose.yaml up -d --build
```

上述命令适用于 x86-64 服务器，其他服务器架构请调整 musl 构建目标。Docker 示例绑定 127.0.0.1:18317。直接运行 public 子命令默认绑定 127.0.0.1:8317。Caddy 独立站点及子路径的示例分别见 Caddyfile.public 和 quick-drop.caddy，按实际端口调整。公网仅需暴露 HTTPS 入口及证书签发所需端口。

- 首页使用带尾斜杠的根地址。浏览器邀请和桌面邀请共享 `s/{hostname}` 页面，邀请参数在 URL 片段中。请保护完整链接及连接 ID。
- `POST /pair` 只接受规定结构的短期消息，单次请求限 4 KiB。ID 和信令由浏览器派生索引、加密后提交。每个入口最多同时保留 1024 个等待项。到 300 秒即拒绝访问，后台每 5 秒清理过期项。发起端取回应答或主动取消时移除记录。进程重启会丢失待连接的邀请。当前部署使用单进程，多个实例需要保证配对请求落到同一实例。
- 桌面不向公网发布主机清单或主动推送 ICE。等待扫码时每 2 秒检查一次随机应答信箱，兼容 WebKit。桌面二维码每 5 分钟刷新，设备改网后重新生成。旧版固定链接没有动态邀请参数，需重新扫码。
- 浏览器之间没有 STUN/TURN 中继。桌面下载使用局域网 HTTP，限定已配对的对端 IP 和短期下载令牌。应在可信网络使用。不要在代理日志中捕获请求体。
