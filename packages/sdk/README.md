# @getportalapp/sdk

Headless TypeScript sessions for Portal. Two devices on the same LAN can share files in both directions. Requires a secure browser context with WebRTC, Web Crypto and local network access. Keep both apps active during transfers.

## Integration

Install the SDK tarball or build the workspace with `npm run build:sdk`. Supply your own HTTPS app root as `baseURL`. The SDK uses your deployment’s `/pair` endpoint. [Deploy the Rust signaling service](https://github.com/iwillwen/portalapp/tree/main/services/signaling/rust).

```ts
import { Portal, type Session } from '@getportalapp/sdk'

const portal = new Portal({ baseURL: 'https://app.example.com/' })

// Device A
const a = await portal.create()
const { id, url, expiresAt, toQR } = a.invitation
const svg = toQR('svg')
a.on('pending', ({ code }) => {
  // Compare with the other device before granting access.
  if (confirm('Same code on the other device? ' + code)) a.allow(code)
  else a.reject()
})

// Device B, in a separate app
const b = await portal.join(input) // ID, link, or text decoded from a QR image
b.on('pending', ({ code }) => displayCode(code))
if (b.code) displayCode(b.code)

// Both devices
async function connect(session: Session) {
  session.on('error', showError)
  session.on('closed', reset)
  session.on('progress', updateProgress)
  session.on('files', renderFiles)
  await session.ready()
  renderFiles(session.files())
  fileInput.onchange = () => session.share(Array.from(fileInput.files ?? []))
}
```

The UI functions above are supplied by your app. An invitation is single-use and expires after five minutes. Keep the entire link including the fragment private. Use `portal.parseInvite(url).id` to read a Web invitation ID. Legacy native invitations have no short ID. Only the host confirms the four-digit code. Check `session.state` and `session.code` when attaching late.

## Receiving

```ts
// Run from a user-initiated download action in a supporting browser.
async function receive(session: Session, id: string, signal: AbortSignal) {
  if (session.protocol === 'portal-http-v1') {
    const url = await session.downloadUrl(id)
    location.assign(url)
    return
  }
  const handle = await window.showSaveFilePicker()
  await session.download(id, { writable: await handle.createWritable(), signal })
}
```

The SDK accepts a WritableStream of Uint8Array or a writer with async write, close and abort methods. Supply an OPFS sink or a native file bridge where the browser picker is unavailable. The SDK owns the stream until completion. Restrict output to a user-approved directory and treat names as untrusted. Protect against overwriting and storage exhaustion.

- `share(files)` announces local File objects. `revoke(id)` removes an idle share. For native invitations, share uploads immediately and read-only senders reject uploads.
- `files()` returns a snapshot with id, name, size and source (local or peer). `download` resolves after the sink closes. `downloadUrl` returns a short-lived HTTP attachment link for a native peer. Starting navigation does not confirm a successful disk save.
- One transfer per direction runs concurrently. Larger files can use three independent peer connections with bounded reordering and acknowledgements. `session.paths` shows the current path count. The browser app's native save and OPFS adapters remain in the app.
- `on` returns an unsubscribe function. Progress includes fileId, direction, bytes, size and transferId. Other events include pending, ready, files, sent, saved, error and closed. Call `close()` on teardown.
- Node users can use the Portal CLI JSON interface or supply `createPeer` with a compatible WebRTC implementation. A WebView needs network, file and optional camera permissions from its host. No TURN relay or background transfer service is included.


## Cross-origin and self-hosted apps

For a separate host, set `signaling` to your service’s full URL, e.g. `https://signal.example.com/pair`, and set `PORTAL_ORIGINS=https://app.example.com` on that server. Keep `baseURL` pointed at the web app that opens invitations under `/s/`. Never take the signaling endpoint from an invitation. Portal’s hosted endpoint is reserved for official clients.
