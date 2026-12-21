# Portal CLI 与 JavaScript SDK 双向会话提案

实现状态见 [SDK 接入文档](packages/sdk/README.md) 和 [CLI 命令](CLI.md)。本地可构建 SDK 0.2.0 与 CLI 0.6.2。下文为设计与后续演进计划，实际接口以包文档为准。

当前双向会话由 CLI 和 SDK 共用 TypeScript 实现，官网复用邀请、信令、分片和多路连接模块。Rust 继续提供桌面端和单向发送。手机以网页或 WebView 接入。当前仅支持逐文件下载，未开启无人值守自动接收，cancel 取消当前接收。新会话走 WebRTC，旧原生邀请走 HTTP 下载。网页跨域接入请参阅[跨域与自托管](#跨域与自托管)。

## 从 SDK 0.1.x 迁移

升级后必须显式传入 `baseURL`，无参数初始化会抛出 `BASE_URL_REQUIRED`。直接指定官方信令端点会抛出 `SELF_HOSTED_SIGNALING_REQUIRED`。[部署自己的服务](services/signaling/rust/README.zh-CN.md)后，确保应用、测试端和 CLI 都指向同一套配对数据。官方 CLI 使用 `QD_PUBLIC_BASE` 切换部署。旧 ID 不会迁移，请重新创建邀请。

浏览器共享的短文本也有 UTF-8 文件副本。SDK 和 CLI 通过现有文件接口接收，不需要读取系统剪贴板。

## 用户体验

一端创建一次邀请，得到完整链接、二维码和 8 位 ID。另一端任选其一加入。确认后，双方拥有相同的共享文件夹和收发能力。第一版限同一局域网、两台设备、双方在线，不引入账号、文件中转或公网穿透。

- PC 上的 Agent 创建会话，用户用手机扫码取走报告，也可以拍照发回给 Agent。
- 手机 App 通过 SDK 创建会话，电脑将 CLI 指向同一套服务后输入 ID，直接取走手机选中的照片。
- 两台无摄像头的电脑可以交换 ID，两个 App 可以通过系统分享菜单交换链接。

| 入口 | 创建 | 加入 | 数据来源和保存位置 |
| --- | --- | --- | --- |
| 桌面 CLI | 终端二维码、SVG、链接、ID、JSON | 链接、ID、二维码图片 | 显式指定的文件与接收目录 |
| JS SDK | 返回邀请对象，按需渲染二维码 | 链接、ID、解码后的二维码 | 宿主提供 File、文件选择器或流式读写接口 |
| Portal 网页 | 展示二维码、ID，支持复制链接 | 点击链接、扫码、选图、输入 ID | 复用现有共享文件夹和浏览器保存流程 |

首批 CLI 适配 macOS arm64 和 Windows x64。手机优先使用网页或支持 WebRTC 的 WebView。纯原生手机应用需要 WebView 桥接或后续原生 SDK。Node.js 首先通过本机 CLI 的 JSON 接口接入，避免要求 Node 自带浏览器 WebRTC。扫码由设备本地完成。

## 邀请与连接

1. 创建方收集局域网候选地址，生成一次性邀请。短 ID 沿用网页端的 8 位字符集和 5 分钟有效期。先成功注册 ID，再从同一份邀请生成链接和二维码。注册冲突时换 ID，遇到限流时遵循 Retry-After。
2. 链接沿用 HTTPS 的 /s/ 路由，邀请放在 URL fragment 中。二维码编码完整链接。SDK 提供 parseInvite(link) 读取其中的 ID。ID 在创建时随机生成，不能通过截短任意 URL 获得。旧版原生邀请没有短 ID，解析结果应显式标记该能力缺失。
3. 扫码和粘贴链接走同一解析器，校验入口、版本和字段。输入 ID 时忽略空格和大小写，通过现有 /pair 获取加密邀请。两条路径必须使用同一个会话和同一份应答，避免分别成功。
4. 创建方收到首个有效应答后停止展示邀请。双方显示相同的四位配对码，创建方核对并允许后才交换文件信息。拒绝、超时或断开后关闭连接，重新生成邀请。已连接的会话不受邀请过期影响。
5. 公网仅处理短期信令。继续使用局域网 ICE 和直连路径，不提供 TURN 文件中继。ID 需要联网，二维码也可能依赖公网应答。遇到 AP 隔离、权限被拒或网络不通，提供可复制的脱敏诊断。

```mermaid
sequenceDiagram
    participant A as 创建端 CLI / SDK
    participant P as Portal 配对服务
    participant B as 加入端 CLI / SDK / 网页
    A->>P: 注册限时加密邀请
    A-->>B: 分享链接、二维码或 ID
    opt 仅输入 ID
        B->>P: 查询邀请
        P-->>B: 返回加密描述
    end
    B->>P: 提交一次性应答
    A->>P: 取回应答并消费邀请
    A->>B: 局域网 WebRTC 建联，核对四位码
    B->>A: 确认后同步文件清单
    B->>A: 请求文件
    A->>B: 发送文件内容
    A->>B: 请求文件
    B->>A: 发送文件内容
```

## CLI 草案

```sh
# A 创建双向会话，先放入报告
portal-cli start --qr --receive-dir ./inbox -- ./report.pdf

# B 可以输入 ID，或从标准输入读取完整链接
portal-cli join ABCD-2345 --receive-dir ./received
portal-cli join --link-stdin
portal-cli join --qr-image ./invite.png

# Agent 使用长运行进程，stdout 输出 JSON Lines，stdin 接收命令
portal-cli start --json --receive-dir ./inbox
portal-cli join ABCD2345 --json --receive-dir ./received
```

交互命令包括 `allow`、`reject`、`share <path>`、`list`、`download <fileId>`、`revoke <fileId>`、`cancel <transferId>` 和 `close`。可在建联后随时加入新文件。终端二维码和人类提示写入 stderr。示例 JSON Lines 如下，省略的邀请不可用于实际连接。

```jsonl
{"event":"invite","session":"s1","url":"https://portalapp.link/s/Browser#…","id":"ABCD2345","expiresIn":300}
{"event":"pending","session":"s1","code":"0482"}
{"command":"allow","session":"s1","code":"0482"}
{"event":"ready","session":"s1"}
{"command":"share","path":"./report.pdf"}
{"event":"file","id":"f2","name":"photo.jpg","size":2400000,"source":"peer"}
{"command":"download","id":"f2"}
{"event":"progress","transferId":"t1","fileId":"f2","direction":"receive","bytes":1200000,"size":2400000}
{"event":"saved","transferId":"t1","fileId":"f2","path":"./inbox/photo.jpg"}
```

保留 `portal-cli send` 和现有 `--background --auto-approve` 的单向只读语义。双向模式默认要求确认和逐文件下载。无人值守的自动接收单独显式开启，必须指定目录、文件数和总字节上限。Agent 通过本地进程管道操作，远端不得指示 CLI 读取本机任意路径或执行命令。

## @getportalapp/sdk 草案

SDK 需要自托管信令服务，必须配置应用的 `baseURL`。核心是无 UI 的 TypeScript 包。创建方与加入方均返回 Session，创建方额外获得 Invitation。所有事件可取消订阅。pending 和 ready 是可读取的状态，防止在异步注册监听器前错过事件。

```ts
import { Portal } from '@getportalapp/sdk'

const portal = new Portal({ baseURL: 'https://app.example.com/' })

// A
const a = await portal.create()
const { url, id, expiresAt } = a.invitation
const svg = await a.invitation.toQR('svg')
a.on('pending', async ({ code }) => {
  if (await confirmWithUser(code)) await a.allow(code)
  else await a.reject()
})

// B，input 是短 ID、完整链接或本地扫码返回的字符串
const b = await portal.join(input)
b.on('pending', ({ code }) => showCode(code))

// 两端共用的业务逻辑，界面、确认操作和文件选择由宿主提供
session.on('progress', updateProgress)
session.on('error', showError)
await session.ready()
await session.share([selectedFile])
const files = session.files()
session.on('files', renderFiles)
// 用户在列表点击下载时，使用宿主提供的可写流
await session.download(fileId, { writable, signal })
await session.close()
```

SDK 提供状态快照和错误码，区分邀请失效、拒绝、限流、局域网不可达、空间不足、取消和磁盘写入失败。文件清单、进度与完成事件包含稳定的 fileId 和 transferId。区分传输完成与本地保存完成，浏览器仅触发系统下载时反馈 downloadStarted。

## 后续演进目标

1. **先打通一条完整链路**。从 apps/web/src/pairing/pair.ts、host.ts、join.ts 抽离独立会话，移除对页面全局变量、DOM 和 React 的依赖。网页直接消费 SDK。沿用 Web 邀请格式，让新 CLI 和 SDK 创建的邀请都能被网页读取。Rust 端补齐 Web 邀请生成、ID 查询和加入流程。建立跨语言测试样本，覆盖双向建联、一次性消费、过期和旧版邀请。
2. **对等传输**。将 apps/web/src/transfer/session.ts 和 parallel.ts 中的共享清单、分片、流控、确认、取消和进度抽离。Rust CLI 实现同一套 Web 对等协议。新会话先支持单路 RTC 双向同时收发，双方均支持时启用现有三路并行与失败回退。原生桌面旧协议保留局域网 HTTP Range 下载和 RTC 上传。仅在双方声明且接收环境允许时选择 HTTP。浏览器不承担 HTTP 服务端角色。
3. **接收端落盘**。CLI 写入接收目录内的临时文件，校验长度后无覆盖提交，取消或断开清理未完成文件。浏览器优先流式写入，其次 OPFS，内存回退有上限。移动 WebView 由宿主提供文件权限和分块写入桥接，避免整文件 Base64。对端分享只同步清单，下载由接收方决定。
4. **第三方接入**。官方信令仅供官方客户端使用。第三方应用自行部署 Rust 服务。信令地址由宿主配置，禁止从陌生邀请切换上游。完整链接、短 ID、配对码和文件路径默认从诊断日志中移除。
5. **发布与兼容**。先发 SDK 和 CLI 预览版，网页联调后再发布稳定版。原有 send 命令和原生链接继续兼容。旧端只支持单向时明确告知能力限制。暂不承诺手机锁屏后持续接收、跨公网直连或多设备房间。

## 验收

- CLI ↔ CLI、CLI ↔ SDK、SDK ↔ SDK、网页 ↔ CLI/SDK，每一对都交换创建方和加入方，分别测试扫码、链接和 ID。旧桌面端单独验证原生链接。
- 会话建立后双方同时发送不同内容，测试空文件、中文重名文件、超过 1 GiB 的文件，中途取消和断线。对照两端文件摘要、峰值内存、吞吐和进度事件。
- 两端抢同一邀请、错误配对码、过期、限流、无权限、接收目录不可写和磁盘空间不足均有明确结果。拒绝前不共享清单，断开后旧链接不可复用。
- 核对公网只有信令与静态资源请求。检查自动化输出、前端日志和代理日志中没有意外保留邀请凭据。

## 跨域与自托管

请先部署 [Rust 信令服务](services/signaling/rust/README.zh-CN.md)。应用与服务同源时，将 `/pair` 转发到容器即可。若使用独立域名，请将构造选项 `signaling` 设为自建服务的完整地址，例如 `https://signal.example.com/pair`，并在容器上设置 `PORTAL_ORIGINS=https://app.example.com`。`baseURL` 始终指向负责处理 `/s/` 邀请链接的应用。不要从邀请中读取信令地址。
