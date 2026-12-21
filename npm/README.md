# @getportalapp/cli

Send files from a local terminal or AI agent to a phone on the same LAN. The receiver opens a browser. No desktop app, account, or cloud file storage is required.

Supports Apple Silicon Macs and Windows x64 with native Node.js 18+. The Rust executables are included. No install scripts or runtime dependencies.

```sh
npm install -g @getportalapp/cli
portal-cli --version
portal-cli send --qr -- "report.pdf" "photo.jpg"
```

Scan with the phone and enter its four-digit code at the terminal. Keep the terminal open. Use Ctrl+C to stop. You can also use `npx --package=@getportalapp/cli portal-cli --help`.

## Local AI agents

Run on the user's machine, on a trusted LAN. Send only regular files explicitly selected by the user. Use an interactive process by default.

```sh
portal-cli send --json --qr -- "report.pdf"
```

Read the first JSON line from stdout and privately display its complete `url`, including the fragment. The QR goes to stderr. Keep stdin open for the pairing code. Use `--svg PATH` to create a new QR file. The invitation expires after 300 seconds by default. Use `--timeout 90` for a shorter wait.

Only if the user explicitly approves automatic access for the first reachable holder of the invitation, use `portal-cli send --json --background --auto-approve -- "report.pdf"`. This skips the pairing code. Never publish the URL or QR. Generating an invitation does not confirm a download.

WebRTC pairs devices. The computer serves files over local HTTP. Keep files unchanged until the transfer finishes. No incoming uploads. [Portal CLI guide](https://portalapp.pages.dev/cli)

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE) · [License source](https://github.com/the-shop/mitnc). Third-party components retain their original licenses.
