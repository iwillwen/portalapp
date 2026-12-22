# Portal signaling

**English** · [简体中文](README.zh-CN.md) · [SDK](../../../packages/sdk/README.md)

Run just the pairing endpoint for your own Portal SDK app. The Rust service holds encrypted offers and answers in memory for up to five minutes. Files go directly between devices. The container serves no web UI and provides no file relay.

## Run with Docker

```sh
docker run -d --name portal-signaling --restart unless-stopped \
  --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 \
  ghcr.io/iwillwen/portal-signaling:0.2.0
curl -fsS http://127.0.0.1:8080/health
```

Expect `ok`. Alternatively, from this directory run `docker compose up -d --build` to build from source, or `cargo run --release --locked` without Docker.

## Connect your app

Forward `/pair` on the app's HTTPS origin to the container. For example, in a Caddy site block on the same host add this directive.

```caddyfile
reverse_proxy /pair 127.0.0.1:8080
```

Keep serving your application at `/s/*` so invitation links open the joining page. Use the same trusted configuration on both devices.

```ts
import { Portal } from '@getportalapp/sdk'
const portal = new Portal({ baseURL: 'https://app.example.com/' })
```

For a separate signaling domain, proxy the same path at `https://signal.example.com`. Start the container with `-e PORTAL_ORIGINS=https://app.example.com` before the image name. Pass `signaling: 'https://signal.example.com/pair'` alongside `baseURL`. Allow the signaling origin in your page's CSP `connect-src` if applicable.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORTAL_BIND` | `0.0.0.0:8080` in Docker, `127.0.0.1:8080` locally | HTTP listener |
| `PORTAL_ORIGINS` | Empty | Comma-separated exact browser origins, including scheme and optional port. No paths or wildcards. Empty disables cross-origin access. |

## Operating limits

Use one replica. Restarting it clears active invitations. A successful answer pickup consumes the invitation. The service accepts JSON POSTs of up to 4,096 bytes and holds up to 1,024 rooms. It responds with HTTP 429 at capacity. Apply rate limits and any required access controls at the reverse proxy. CORS only controls browser access. Keep invitation links out of logs.

## Optional Tailnet STUN

On Linux with Tailscale on the host, use host networking to preserve the UDP source address. Replace the bridge-mode example with this command. Keep HTTP behind the same reverse proxy.

```sh
docker run -d --name portal-signaling --network host --restart unless-stopped \
  -e PORTAL_BIND=127.0.0.1:8080 -e PORTAL_STUN_BIND="$(tailscale ip -4):3478" \
  ghcr.io/iwillwen/portal-signaling:0.2.0
```

STUN is off unless configured. Use only the host's actual Tailscale IPv4. Allow UDP 3478 from trusted peers in your tailnet policy. Clients can use the full MagicDNS name or the 100.x address. Binding requests discover endpoints, without relaying files. The HTTP signaling API and STUN work independently.
