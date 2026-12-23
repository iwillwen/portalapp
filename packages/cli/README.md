# @getportalapp/cli

Share files on the same LAN with [Portal](https://portalapp.link/) from a terminal or local agent. Supports Apple Silicon macOS and x64 Windows. Use Node 22.12+ for sessions. The legacy read-only send command retains Node 18 support.

```sh
npm install -g @getportalapp/cli
portal-cli start --qr --receive-dir ./inbox -- report.pdf
portal-cli join ABCD2345 --receive-dir ./inbox
portal-cli join --qr-image invite.png
portal-cli join --link-stdin
```

Use one command on each device. Paste the full invitation as the first line with --link-stdin. For automation use --json and keep stdin open. To create a QR file, add --svg invite.svg to start. The image reader accepts PNG or JPEG. Share invitation links only with the intended person.

The host must compare the four-digit code and enter `allow 0123` or `reject`. After confirmation either side can use `share <path>`, `list`, `download <file-id>`, `cancel`, `revoke <file-id>`, and `close`. Files are downloaded only on request. The receive directory defaults to the current directory. Duplicate names are numbered. Use a local volume with hard-link support.

JSON Lines examples, one per input line:

```json
{"command":"allow","code":"0123"}
{"command":"share","path":"report.pdf"}
{"command":"list"}
{"command":"download","id":"file-id-from-files-event"}
{"command":"cancel"}
{"command":"close"}
```

Output events include invite, pending, ready, files, progress, saved, sent, error and ended. The invite includes id, url and expiresAt. Never log it publicly. If running on a remote agent, the local network must still be reachable. The CLI uses the Portal SDK for sessions and a bundled Rust binary for the original one-shot workflow.

```sh
portal-cli send --qr -- report.pdf
```

For read-only send, enter just the four digits shown on the phone. The --background and --auto-approve options remain specific to send. See [the CLI guide](https://portalapp.link/cli).

## Pair with a self-hosted SDK app

The official CLI uses Portal’s hosted signaling service by default. To join an SDK app, set `QD_PUBLIC_BASE` to that app’s HTTPS root before starting the CLI. Route its `/pair` to the same [Rust service](../../services/signaling/rust) as the app. The app serves the invitation page under `/s/*`. Browser text snippets are available to CLI users as UTF-8 files.

```sh
QD_PUBLIC_BASE=https://app.example.com/ portal-cli join ABCD2345 --receive-dir ./inbox
```

## Offline HTTP

Run `portal-cli list-ips` to see available private IPv4 addresses. Run
`portal-cli start --lan --qr --receive-dir ./inbox` for an interactive host or
`portal-cli send --lan --qr -- report.pdf` for read-only sharing. Add `--ip 192.168.1.20`
to select an interface. Scan with a phone camera or use `portal-cli join --lan --link-stdin`
with the full invitation on the first line. No public ID, mDNS or WebRTC is used.

Use HTTP only on trusted LANs. Compare the code before accepting. In this mode
the host automatically saves uploads from the joining peer. The peer chooses
which host files to download. Only the host can revoke a shared file.
