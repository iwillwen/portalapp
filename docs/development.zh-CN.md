# Portal 开发与部署

[English](../README.md) · [简体中文](../README.zh-CN.md)

本指南面向开发者和自部署用户。除非另有说明，所有命令均在仓库根目录执行。

打开 [Portal](https://portalapp.link/)，同一局域网里的设备可通过二维码或 5 分钟连接 ID 互传文件。无需账号。公网提供网页和短期加密配对消息。文件不经过公网服务器。

桌面端可在主页「复制连接地址」下方开启[纯局域网模式](../deploy/direct.md#纯局域网模式)，通过所选的局域网 IPv4 地址提供扫码页面、配对和 HTTP 双向传输，无需互联网或 WebRTC。

## 仓库结构

| 目录 | 负责内容 |
| --- | --- |
| [apps/desktop](../apps/desktop) | Rust、GPUI、桌面接收目录、WebRTC 和 HTTP 服务 |
| [apps/web](../apps/web) | TypeScript、React、Vite、TanStack Router 和 PWA |
| [services/signaling](../services/signaling) | Cloudflare Pages Worker、D1 配对和自建上游代理示例 |
| [services/signaling/rust](../services/signaling/rust/README.zh-CN.md) | 独立 Rust 服务和 Docker 镜像，与桌面端共用配对逻辑 |
| [packages/cli](../packages/cli) | 终端和 Agent 双向会话、Rust 单次发送 |
| [packages/sdk](../packages/sdk) | 无界面 JS SDK、邀请、三路传输和类型声明 |

根目录使用 Cargo workspace 和 npm workspaces。使用 Node.js 22.12+，运行 `npm ci` 和 `npm run build:sdk`。通过 `npm run dev` 启动官网，通过 `npm start` 启动桌面端。配对服务的本地启动步骤见下文。

已启动本地 Pages 服务后，运行 `PORTAL_TEST_URL=http://127.0.0.1:8788/ npm run test:sdk` 测试双向会话。SDK 和 CLI 的接入约定见 [会话说明](../PORTAL-SDK.md)。执行 `npm run pack:sdk` 构建 SDK 安装包。CLI 需先执行 `sh scripts/cli-mac.sh` 和 `PORTAL_BUILD_CLI=1 python3 scripts/windows-cross.py`，再用 `sh scripts/pack-cli.sh` 组合两个原生发送器及 SDK。

## 独立信令与 SDK 联调

SDK 0.2.0 必须指定应用的 `baseURL`。默认解析该根地址下的 `pair`，也可显式配置自建服务的 `signaling`。官方 CLI 默认使用官方服务。以下测试将 SDK 和 CLI 指向同一台本地容器，无需 Cloudflare 账号。

```sh
PORTAL_ORIGINS=http://127.0.0.1:18846 docker compose -f services/signaling/rust/compose.yaml up -d --build
curl -fsS http://127.0.0.1:8080/health
cargo test --locked --manifest-path services/signaling/rust/Cargo.toml
PORTAL_TEST_URL=http://127.0.0.1:8080/ npm run test:sdk
node test/sdk-signaling.mjs
WEBKIT=1 node test/sdk-signaling.mjs
docker compose -f services/signaling/rust/compose.yaml down
```

Rust 服务使用单独的 Cargo workspace，构建镜像无需安装 Node.js 或编译桌面界面。发布镜像前更新服务版本和 Compose 镜像标签，从 main 手动触发 [发布工作流](../.github/workflows/signaling.yml)。镜像不会随网页部署自动更新。

## 两台电脑都使用浏览器

1. 两边用系统浏览器打开同一个 Portal 首页，允许访问本地网络。
2. 在一台电脑的「加入对方的连接」里填入另一台电脑显示的 8 位连接 ID。可以忽略空格和大小写。手机打开 Portal 首页，点击「扫一扫」即可使用后置相机，也可以从相册选择二维码截图。扫码仅在本机识别，支持同一入口的浏览器、桌面端和 CLI 邀请。
3. 双方核对四位配对码，在发起端选择「允许连接」。连接 ID 一次有效，过期后点击「重新生成」。
4. 在共享文件夹中添加文件。双方都可以添加文件。添加时只同步文件信息，点击对方文件旁的「下载」后才传输内容，支持同时双向下载。

两端都使用浏览器时，文件通过 WebRTC DataChannel 双向传输。双方支持并行传输时，添加至少 1 MiB 的文件会通过已配对的连接协商两条独立的 RTCPeerConnection，无需重新扫码。大文件最多同时使用三条连接，每条连接有独立的读取任务和流控窗口。浏览器允许时，每路用一个 Web Worker 读取并分片，接收端按文件偏移写入。未完成的块不阻塞其他连接，发送端按写入确认更新进度。小文件走单连接。旧版本或不支持随机写入的浏览器沿用原有协议。单条连接中断时，未确认分片通过其他可用连接重传。桌面客户端提供的 HTTP 下载不受影响。

支持保存对话框时，优先流式写入用户选择的文件。无保存对话框时，接收端优先使用浏览器私有文件系统（OPFS）。双方支持并行传输且文件至少为 1 MiB 时，三个 Web Worker 尝试按偏移写入同一个临时文件。如果浏览器只允许独占访问，就退回单个可写流。临时存储不可用时，最多接收 32 MiB，三个 Worker 分别组装连续区段并按顺序合并为文件。Worker 不可用时在主线程处理。接收完成后用实际文件检测系统分享。点击「保存」会打开可用的系统分享界面。分享成功或断开连接时清理临时文件。系统分享不可用时，「保存」会通过本地对象 URL 请求浏览器下载，一分钟后释放链接并清理临时文件。若浏览器限制本地下载，可改用 Portal 桌面版发送，通过 HTTP 下载。

传输失败后可点击「复制连接日志」，也可在三秒内连点右上角设备名五次。最近 120 条事件仅保留在页面内存中，包括传输字节数、存储方式、进度、JS 异常和 console.warn、console.error 的分类及代码位置。不会复制原始参数、文件名、链接或堆栈。

OPFS 接收前会检查浏览器估算的剩余额度。可用空间不足时停止请求，无法获取估算值时照常写入并处理写入失败。接收端并行分片的在途数据最多 2 MiB，完成位图最多 1 MiB，位图超过预算则按序流式接收。这些限制不包括浏览器内部缓存和小文件内存回退。分享直接使用 OPFS 文件句柄返回的 File。

支持 Web Locks 的浏览器会为每次 OPFS 接收持有独占锁，直至分享成功或会话结束。重新打开 Portal 时仅清理未被占用的 portal-rx-UUID 目录。旧版本目录和不支持锁的浏览器创建的目录仍由原会话负责清理，以免影响其他标签页。

## 命令行发送

执行 `npm install -g https://portalapp.link/getportalapp-cli-0.6.2.tgz` 安装，然后运行 `portal-cli send --qr -- 报告.pdf`。也可以在 [Portal CLI 官网](https://portalapp.link/cli) 点击「复制给 Agent」，把指令粘贴给本机的 AI Agent。详见 [CLI 参数、授权与示例](../CLI.md)。

## 使用桌面端

- macOS 和 Windows 使用 Rust 与 GPUI Kit。启动后显示本机名称、动态二维码和通过 mDNS 发现的其他 Portal 电脑。双方使用 0.5.2 或更新版本时，「附近的 Portal」只显示设备名。点击名称直接发起连接，无需浏览器或扫码。核对两端的四位配对码后，在收到请求的设备上允许连接。双方都能添加、撤回自己的文件，点击「下载」即可将对方的文件保存到接收文件夹。
- 桌面端自动保存手机上传的文件，默认使用系统下载文件夹。在「设置 → 接收文件夹」中可更改目录或恢复默认，设置保存在用户数据目录的 Portal/receive.json。更改仅对新传输生效。同名文件自动编号，点击「显示文件」可定位保存的副本。
- 手机用系统相机扫码并核对配对码。手机上传走 WebRTC，下载走桌面端的 HTTP 附件。单文件支持 Range 并发读取，批量下载返回流式 ZIP。实际并发数由下载器决定。
- 关闭窗口后，应用在托盘运行。点击托盘图标可重新打开窗口。结束会话会撤销下载地址并清理会话临时文件，原文件和已接收的文件均保留。
- 首次启动使用系统 hostname，配置方式见[部署说明](../deploy/direct.md)。微信中请按页面引导使用默认浏览器打开。

## 开发与测试

网页使用 TypeScript 严格模式、React、TanStack Router 和 Vite。使用 Node.js 22.12+，首次拉取后先执行 `npm ci`。执行 `npm run typecheck` 检查类型，`npm run build:web` 生成 build/web。Cargo 构建会调用本地 Vite，在自己的输出目录嵌入页面、静态资源与 Worker。改图标后使用安装了 librsvg 的 Mac 执行 `node scripts/brand.cjs`。

本地开发先按下文启动 Pages，再执行 `npm run dev`，Vite 默认将配对请求代理到 http://127.0.0.1:8788，可通过 PORTAL_PAIR_ORIGIN 覆盖。首页和 /s/设备名 各自持有独立的连接会话。下载页 /download 和 CLI 页 /cli 可以站内切换。微信引导保留无脚本的静态页面。

### 安装到主屏幕

在 HTTPS 网站首页，通过支持安装的浏览器菜单或「安装 Portal」按钮安装。iPhone 可用 Safari 分享菜单中的「添加到主屏幕」。生产构建按部署路径分别注册 Service Worker，只预缓存构建生成的静态资源。离线启动显示首页和网络提示，恢复联网后重新申请连接 ID。配对、邀请页和文件传输不写入 PWA 缓存，接收文件仍由 OPFS 或用户选择的文件处理。

```sh
cargo test --release --locked
cargo run --release --no-default-features --bin Portal -- public
```

在另一终端运行以下命令。Playwright 需要对应浏览器，或将 QD_BROWSER 设为本机可执行文件路径。测试使用独立的浏览器上下文和合成文件。

```sh
npm ci
node test/browser.cjs http://127.0.0.1:8317/
QD_OPFS=1 node test/browser.cjs http://127.0.0.1:8317/
node test/storage.cjs http://127.0.0.1:8317/
node test/pwa.cjs http://127.0.0.1:8317/
WEBKIT=1 node test/browser.cjs http://127.0.0.1:8317/
cargo test --release --lib discovers_other -- --ignored
QD_RTC_MIB=8 npm run smoke
```

浏览器测试默认模拟保存选择器并校验每个字节。QD_OPFS=1 时使用浏览器临时存储或受限环境下的小文件备用路径，仅模拟系统分享界面。桌面联调用例需要可用的局域网 IPv4 与 unzip。详见[连接时序](../deploy/sequence.md)。

## Cloudflare Pages

Pages 入口与 Rust 公网端共用网页。Worker 处理路由和配对，D1 存储短期配对和限流记录。连接 ID 在 5 分钟后失效，领取或取消会删除对应记录。下次创建记录时清理过期行。有效期不代表数据库备份的保留期。文件仍在设备间传输。

在项目根目录启动本地环境，本地模拟使用独立数据。

```sh
npm ci
npm run build:pages
npx wrangler d1 execute portalapp-pair --local --file services/signaling/schema.sql
npx wrangler pages dev --port 8788
```

另开终端运行 `node test/pages.cjs` 和 `node test/browser.cjs http://127.0.0.1:8788/`。

Cloudflare Pages 按公网 IPv4 地址或 IPv6 /64 网段限流。所有站点路径合计每滚动 5 分钟最多创建 60 条记录（浏览器 create 和原生端 reply 共用），共享出口的设备共用额度。取消和领取不退还额度，轮询和传输不计入。超过限额返回 HTTP 429 和 Retry-After。D1 限流表只记录随机标识、网络地址的 SHA-256 摘要和过期时间，过期行随下次创建请求清理。升级前先执行下方幂等 schema.sql。

首次部署时在目标 Cloudflare 账号创建 D1 和 Pages 项目。已有资源可直接复用，先核对归属。

```sh
npx wrangler login --use-keyring --scopes account:read user:read pages:write d1:write
npx wrangler d1 create portalapp-pair
npx wrangler pages project create portalapp --production-branch main --force
```

将 wrangler.jsonc 中的 database_id 替换为返回的 D1 数据库 ID。以下命令初始化表并直接上传生产版本。GitHub 推送不会触发自动发布。

```sh
npm run build:pages
npx wrangler d1 execute portalapp-pair --remote --file services/signaling/schema.sql
npx wrangler pages deploy build/cloudflare-pages --project-name portalapp --branch main
```

用实际部署的 HTTPS 根地址作为 `node test/pages.cjs` 和 `node test/browser.cjs` 的第一个参数，保留末尾斜杠。确认通过后再切换客户端的 publicBase。

## 桌面版与语言

[独立下载页](https://portalapp.link/download) 提供 Apple Silicon DMG、Windows x64 安装程序和 SHA-256 校验值。点击桌面窗口底部的语言按钮，从下拉菜单中选择语言，托盘菜单也会同步更新。网页在页脚选择语言，连接期间隐藏选择器。语言顺序为 English、简体中文、繁體中文、日本語、한국어、Deutsch、Français、Русский。apps/web/src/i18n/locales.json 以简中原文为键，其余七种译文按上述顺序排列。

安装包在 dist 中生成，不提交到 Git。干净工作区执行 npm run build:pages 时会下载缺失的发布文件，按 services/signaling/release.json 校验后再打包。发布新版本前同步更新文件名、版本号、校验值和公证状态。

- macOS 在 Apple Silicon 上执行 sh scripts/mac.sh 构建，使用安装了 Pillow 与 dmgbuild 的 Python 运行 scripts/dmg.py 完成签名及磁盘映像布局。通过 Xcode 的 Developer ID 流程公证后，将已带票据的应用放回 dist/Portal.app，再运行 PORTAL_SIGNED_APP=1 python3 scripts/dmg.py，避免重新签署应用。签名本身不会提交公证。
- Windows 使用 scripts/windows-cross.py 构建 x64 应用，再运行 makensis scripts/installer.nsi 创建当前用户安装包。安装路径为用户的本地应用目录，卸载保留用户配置。

## License

[MIT + NO CLAUDE (MITNC-1.0)](../LICENSE) · [License source](https://github.com/the-shop/mitnc). Third-party components retain their original licenses.
