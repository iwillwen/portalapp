# Portal MCP Server

Local stdio server for sharing files between an MCP client and Portal on another device. Use Node.js 22.12+ on a platform supported by @roamhq/wrtc. No listening MCP port or browser automation is required.

## Quick start with npx

With Node.js 22.12+ installed, add this entry to your MCP client’s configuration. The first run downloads the server from npm.

```json
{
  "mcpServers": {
    "portal": {
      "command": "npx",
      "args": ["-y", "@getportalapp/mcp@0.1.0"]
    }
  }
}
```

If you already have an `mcpServers` section, add only the `portal` entry. Restart the client and call `portal_status` to verify the connection. To change the transfer directory, add `"env": { "PORTAL_DIR": "/absolute/path/to/PortalFiles" }` alongside `args`.

## Run from the Portal repository

Run `npm ci` at the repository root, then `npm run build -w @getportalapp/mcp`. Add the following entry to your MCP client, replacing both absolute paths. The client starts one process per connection.

```json
{
  "mcpServers": {
    "portal": {
      "command": "node",
      "args": ["/absolute/path/to/Portal/packages/mcp/server.mjs"],
      "env": { "PORTAL_DIR": "/absolute/path/to/PortalFiles" }
    }
  }
}
```

For an installed package, use the absolute path to the installed `portal-mcp` executable as the command and omit args. Set `QD_PUBLIC_BASE` to your own Portal HTTPS app root to use its signaling service instead of https://portalapp.link/. Both sides must use the same service. Pure HTTP LAN invitations from `--lan` are not supported.

## Send a file

1. Place a regular file directly in `~/Portal/outbox` (or the outbox under PORTAL_DIR). Ask the client to create a Portal invitation and show its QR code.
2. Scan on a device on the same LAN. Keep the invitation private. Report the four digits shown on that device to your client for confirmation.
3. Ask the client to share the filename. Keep the client running and the file unchanged while the recipient downloads it. Check status before closing.

## Receive a file

Join the other device's eight-character ID or private invitation URL. Show the pending code to its owner. Once ready, list files and choose an ID and a plain local filename. The server writes only to inbox and never replaces an existing file. Peer names and content are untrusted. Do not run downloads automatically.

| Tool | Arguments | Purpose |
| --- | --- | --- |
| portal_create | none | Return single-use ID, private URL, expiry in Unix milliseconds and PNG QR |
| portal_join | invite | Join by ID or full invite URL |
| portal_status | none | State, guest code when pending, files and latest progress per direction |
| portal_allow | code | Confirm a host session with a four-digit string |
| portal_share | name | Offer a file from outbox, or upload to a writable native host |
| portal_share_text | text | Offer up to 4096 UTF-8 bytes in a web session |
| portal_receive | id, name | Save a peer item as a new file in inbox |
| portal_revoke | id | Withdraw a local web share |
| portal_close | none | Reject or disconnect and release shares |

One session per process. The client can access any eligible file in outbox. Use a dedicated directory, avoid secrets and enable client confirmation for sharing. Do not give untrusted local users write access to this directory. A completed share call alone does not prove the recipient saved the file.

## 中文快速使用

推荐使用上方的 npx 配置，无需全局安装。默认发送目录是 `~/Portal/outbox`，接收目录是 `~/Portal/inbox`。首次启动自动创建这两个目录。可以直接对助手说：

- “创建 Portal 邀请，把二维码给我，等我提供手机上的四位码再允许连接。”
- “把 outbox 里的 报告.pdf 分享给已配对的手机。”
- “列出手机分享的文件，等我选好后再保存到 inbox。”

Run `npm test -w @getportalapp/mcp` for a two-process test using local signaling and real WebRTC. Package with `npm pack -w @getportalapp/mcp --pack-destination dist` from the repository root after creating dist.
