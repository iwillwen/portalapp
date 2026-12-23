<p align="center">
  <a href="https://portalapp.link/"><img src="docs/portal.svg" alt="Portal — a photo travels from a phone to a computer" width="100%"></a>
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a> &nbsp; <a href="https://ko-fi.com/iwillwen"><img src="docs/milk-tea.svg" height="30" align="absmiddle" alt="Buy me a milk tea · Ko-fi"></a></p>

<h1 align="center">Portal · Share files over Wi-Fi</h1>

<p align="center">
  Open Portal on one device. Scan the code with any QR scanner on the other to send files both ways.<br>
  <strong>No installation. No account. Files move directly between devices.</strong>
</p>

<p align="center">
  <a href="https://portalapp.link/"><strong>Open Portal</strong></a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/download">Download for desktop</a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/cli#mcp">MCP setup</a> &nbsp; · &nbsp;
  <a href="https://portalapp.link/cli">CLI &amp; AI agents</a> &nbsp; · &nbsp;
  <a href="docs/how-it-works.md">How it works</a>
</p>

<p align="center">
  Browser extensions &nbsp; · &nbsp;
  <a href="https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd"><img src="apps/web/assets/chrome.svg" width="18" height="18" align="absmiddle" alt=""> Chrome Web Store</a> &nbsp; · &nbsp;
  <a href="https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh"><img src="apps/web/assets/edge.svg" width="18" height="18" align="absmiddle" alt=""> Microsoft Edge Add-ons</a>
</p>

https://github.com/user-attachments/assets/48e9806b-b26e-4c0e-9b9a-f4eacba5a521

<details>
<summary>Preview without sound</summary>

<p align="center">
  <img src="docs/portal-intro.webp" width="720" alt="A phone and laptop exchange files, then an AI agent sends a report and requests a photo.">
</p>

</details>

## Your first transfer

Say you have photos on your phone and a PDF on your laptop. You can move both in one session.

1. **Connect.** Put both devices on the same local network. Open [Portal](https://portalapp.link/) on one device. On the other, use the camera or any QR scanner to scan the code and open the link. No camera? Open Portal on both devices and enter the **8-character ID** under **Join with an ID**. The invitation expires in five minutes.
2. **Verify.** Compare the **four digits** on both screens. If they match, select **Allow** on the device that created the invitation.
3. **Share.** Add the photos on your phone and drag the PDF into the browser on your laptop. Each device can **Download** the files it wants. If **Save** appears, use it before closing the session.

The shared folder is temporary. Adding a file in a browser shares its name and size first. The other device requests the contents when you choose **Download**.

**Send text.** Select the **T** button next to **Add files**. Type or paste up to 4 KiB of UTF-8 text, review it, and choose **Send text**. The other browser can open the message and copy it. Older clients can receive it as a `.txt` file.

<details>
<summary>What if Chrome on Android gets stuck connecting?</summary>

Open **Settings → Apps → Chrome → Permissions**. Allow **Nearby devices** or **Local network** if listed. Reopen Portal and allow local network access in the browser if prompted.

</details>

## Which tool fits your devices?

| Tool | How you connect | When to use it |
| --- | --- | --- |
| **[Portal](https://portalapp.link/)** | Scan a QR code or enter an ID, then verify four digits. | You want to exchange files and text both ways in two browsers on the same LAN, or include a terminal or local AI agent. |
| [AirDrop](https://support.apple.com/guide/security/airdrop-security-sec2261183f4/web) | Nearby Apple devices discover each other over Bluetooth and connect over peer-to-peer Wi-Fi. | Both devices support AirDrop. They don't need to join the same Wi-Fi network. |
| [LocalSend](https://localsend.org/) | Open the app and pick a nearby device. A recipient can also [download through a browser](https://github.com/localsend/protocol#51-browser-url). | You regularly share across platforms and want automatic discovery on an offline LAN. |
| [PairDrop](https://github.com/schlagmichdoch/PairDrop) | Open a browser and select a nearby device, pair devices, or join a temporary room. | You want to send files or text in a browser, including between different networks. |

## Where do the files go?

Portal's public site serves the web app and exchanges short-lived, encrypted pairing messages. **It doesn't relay file contents.** Both devices need a direct network path. Browser peers can also use reachable public IPv6 addresses. Mobile data charges may apply. Guest Wi-Fi can block this even when the network names match.

- **Browser to browser** — Files move over encrypted WebRTC data channels. Keep both tabs open until the transfer finishes.
- **Desktop and phone** — The [desktop app](https://portalapp.link/download) can save incoming files to a folder you choose. Downloads from the desktop use temporary local HTTP links.
- **Without internet** — Turn on **LAN only** in the desktop app and scan the new QR code. The computer serves the page and handles transfers over HTTP. Use a trusted network for HTTP transfers because they are unencrypted.

**Portal never uploads connection logs.** The web app keeps recent diagnostics in memory. Copying a log puts it on your clipboard or displays it for manual copying. Review it before sharing. It can include browser details, timing and transfer sizes.

[See the pairing diagram, transfer paths, and troubleshooting guide →](docs/how-it-works.md)

## For developers

### MCP server for AI assistants

With Node.js 22.12+ installed, add this entry to your MCP client’s configuration. The first run downloads the server from npm.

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

Put a file in `~/Portal/outbox` and ask your assistant to create a Portal QR code. Scan it, confirm the four digits, then ask the assistant to share the file. Downloads go to `~/Portal/inbox`. [Tools and configuration](packages/mcp/README.md) · [npm](https://www.npmjs.com/package/@getportalapp/mcp)

### CLI for terminals and AI agents

Start a two-way session on **macOS Apple Silicon** or **Windows x64** with **Node.js 22.12+**.

```sh
npm install -g @getportalapp/cli
portal-cli start --qr --receive-dir ./inbox
```

Scan the QR code with a phone, or run `portal-cli join ABCD2345` on a second computer using the actual invitation ID. Compare the four digits on both devices before entering `allow 1234` on the host with the matching code.

| In the session | What it does |
| --- | --- |
| `share report.pdf` | Make a file available to the other device. |
| `list` | Show shared files and their IDs. |
| `download <file-id>` | Save a selected file to the receiving directory. |
| `close` | End the session. |

For a local agent, add `--json` to `start` or `join` and keep stdin open. Send one command per line, such as `{"command":"list"}`, and read events from stdout.

[CLI reference](packages/cli/README.md) · [Agent instructions](https://portalapp.link/cli)

### TypeScript SDK for web apps

Use the SDK to build your own pairing screen and file list. The SDK requires your own [signaling service](services/signaling/rust). Set `baseURL` to the HTTPS root of your app and route `/pair` to the service.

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

Pass the invitation ID or link, a file chosen by the user, and a function that displays the pairing code. Keep the session open while the peer downloads. Call `session.close()` when finished.

[SDK guide and download examples](packages/sdk/README.md)

For browser apps on a different origin, see the [cross-origin setup](packages/sdk/README.md#cross-origin-and-self-hosted-apps).

## Self-hosted Portal

**SDK signaling only** · [Deploy the standalone Rust container](services/signaling/rust) for your own app.

### Full web app

The [web client](apps/web) uses React and TypeScript. The [desktop app](apps/desktop) uses Rust and GPUI. The [pairing service](services/signaling) runs on Cloudflare Pages with D1.

To run the web app and pairing service locally, install Node.js 22.12+ and run these commands from the repository root. The build fetches missing release packages and verifies their checksums.

```sh
npm ci
npm run build:pages
npx wrangler d1 execute portalapp-pair --local --file services/signaling/schema.sql
npx wrangler pages dev --port 8788
```

Open [localhost:8788](http://localhost:8788/) in two browsers. For desktop builds, testing, and self-hosting, see the [development guide in Chinese](docs/development.zh-CN.md).

## Contributing

Found a transfer that stalls? [Open an issue](https://github.com/iwillwen/portalapp/issues/new) with the devices, OS and browser versions, steps to reproduce, and what happened on each side. Leave out invitation links, QR codes and pairing codes. [Report security issues privately](SECURITY.md).

Code, translations and documentation are welcome. Fork the repository, follow the [local setup instructions](#self-hosted-portal), and open a pull request against `main`. Describe what changed and how you tested it. For web changes, run `npm run build:web` and try a transfer in both directions with two browsers.

## License

This is a custom license with restrictions on who may use the work. Read [Section 2](LICENSE) before using or redistributing Portal.

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [License source](https://github.com/the-shop/mitnc). Third-party components retain their own licenses.
