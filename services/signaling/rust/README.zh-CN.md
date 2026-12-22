# Portal 信令服务

[English](README.md) · **简体中文** · [SDK 接入](../../../PORTAL-SDK.md)

这个 Rust 服务可以独立部署，供你的 SDK 应用配对。它在内存中暂存加密的连接提议与应答，有效期为五分钟。文件在设备之间直传。容器只提供信令和健康检查，不包含网页或文件中转服务。

## 用 Docker 启动

```sh
docker run -d --name portal-signaling --restart unless-stopped \
  --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 \
  ghcr.io/iwillwen/portal-signaling:0.2.0
curl -fsS http://127.0.0.1:8080/health
```

返回 `ok` 即表示服务已就绪。也可以在本目录运行 `docker compose up -d --build` 从源码构建，或直接用 `cargo run --release --locked` 启动。

## 接入应用

在应用的 HTTPS 域名下，把 `/pair` 转发到容器。如果同一台主机使用 Caddy，在站点配置中添加以下指令。

```caddyfile
reverse_proxy /pair 127.0.0.1:8080
```

应用需要自行处理 `/s/*` 邀请链接，打开加入页面。两台设备应使用相同的可信配置。

```ts
import { Portal } from '@getportalapp/sdk'
const portal = new Portal({ baseURL: 'https://app.example.com/' })
```

如需单独的信令域名，可在 `https://signal.example.com` 上代理同一路径。启动容器时在镜像名前加上 `-e PORTAL_ORIGINS=https://app.example.com`，并在 SDK 的 `baseURL` 旁添加 `signaling: 'https://signal.example.com/pair'`。如果应用设有 CSP，请在 `connect-src` 中允许访问该信令域名。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `PORTAL_BIND` | 容器内为 `0.0.0.0:8080`，本地为 `127.0.0.1:8080` | HTTP 监听地址 |
| `PORTAL_ORIGINS` | 空 | 允许跨域的网页来源，多个来源用逗号分隔。包含协议和可选端口，不能带路径或通配符。留空时关闭跨域。 |

## 运行限制

使用单实例部署。服务重启会清空尚未完成的邀请，成功领取应答后邀请即失效。JSON POST 请求体上限为 4,096 字节，最多同时保存 1,024 个房间，满额时返回 HTTP 429。请在反向代理上配置限流和必要的访问控制。CORS 只约束浏览器访问。请勿把邀请链接写入日志。

## 可选的 Tailnet STUN

Linux 宿主机需已连接 Tailscale。以下命令替代桥接模式示例，使用宿主机网络保留 UDP 来源地址。HTTP 沿用本机反向代理。

```sh
docker run -d --name portal-signaling --network host --restart unless-stopped \
  -e PORTAL_BIND=127.0.0.1:8080 -e PORTAL_STUN_BIND="$(tailscale ip -4):3478" \
  ghcr.io/iwillwen/portal-signaling:0.2.0
```

默认关闭 STUN。仅绑定宿主机实际的 Tailscale IPv4，在 Tailnet 访问策略中允许可信设备访问 UDP 3478。客户端可填完整 MagicDNS 名称或 100.x 地址。STUN 仅用于发现地址，不中转文件，与 HTTP 信令独立工作。
