# Portal Web

在仓库根目录执行 `npm ci` 和 `npm run dev`。开发服务器默认把配对请求转发到 `http://127.0.0.1:8788`，也可用 `PORTAL_PAIR_ORIGIN` 指定本地信令服务。

## 只启动本地信令

在仓库根目录运行 `docker compose -f services/signaling/rust/compose.yaml up -d --build`，再在另一终端执行 `PORTAL_PAIR_ORIGIN=http://127.0.0.1:8080 npm run dev`。网页仍由 Vite 提供，`/pair` 经开发服务器转发到本地 Rust 容器。第三方集成请按 [SDK 自托管说明](../../services/signaling/rust/README.zh-CN.md) 配置自己的服务。

## 从哪里改

| 需求 | 入口 |
| --- | --- |
| 路由和页面布局 | `src/main.tsx` 注册路由，`src/pages/` 下的 Home、Join、Download、Cli 对应四个页面 |
| 生成邀请、扫码和加入 | `src/pairing/` 下的 host、scan、join，邀请片段由 invitation 在路由初始化前读取并清除 |
| 文件列表和进度 | `src/transfer/Folder.tsx`、`Files.tsx`，两端共用 |
| 纯文本与剪贴板 | `src/transfer/Text.tsx` 处理编辑、复制和权限回退。只在点击时读取剪贴板，按 UTF-8 限制为 4 KiB。 |
| 收发和保存 | `src/transfer/session.ts` 管理会话，parallel 负责多路 RTC，http 负责桌面下载，save 和 workers 负责读写 |
| 通用界面和工具 | `src/components/` 存放跨页面组件，`src/shared/` 存放日志、格式化和 URL 工具 |
| 样式和语言 | `src/styles/index.css` 按层叠顺序导入样式，`src/i18n/locales.json` 与桌面端共用 |
| 离线和安装 | `src/pwa/` 存放安装组件和 Service Worker，`assets/` 存放 manifest、图标和插图 |
| 部署和微信引导 | `config/public-base.txt` 指定默认公网地址，`templates/wechat.html` 由 Pages 和桌面服务填充 |

## 构建约定

- `@sdk/*` 指向仓库内的 SDK 源码，`@release` 指向发布清单。别名定义在根目录的 tsconfig.json，Vite 同步读取。
- `npm run build:web` 运行类型检查并生成 `build/web/`。`npm run build:pages` 还会校验发布包并生成完整站点。
- 桌面端通过 Cargo 单独构建内嵌网页。保持构建产物的扁平路径，确保子路径部署、离线缓存和内嵌服务使用相同的资源名称。
