[← Portal](../README.md) · **English** · [简体中文](how-it-works.zh-CN.md)

# How Portal works

Why open a website to move a file across the room? [Portal](https://portalapp.link/) gives two browsers a way to find each other. Once they connect, the file travels directly between your devices.

![Two browsers exchange encrypted messages through the pairing service, then transfer files directly over WebRTC.](architecture.png)

[Edit this diagram in draw.io](architecture.drawio)

## From a QR code to a shared folder

1. **Find the other device.** Browser A creates an offer describing how to reach it. Browser B scans the QR code or uses the **8-character ID** to join and sends back an answer. The invitation expires after five minutes. Keep the link and ID private.
2. **Check the connection.** The browsers try local network addresses using WebRTC. When a direct channel opens, compare the **four digits** on both screens. Approve the connection on A only if they match. If they differ, close the session and create a new invitation.
3. **Choose what to receive.** Add a video on A and a PDF on B. Each browser sees the other file's name and size. If you download just the PDF on A, the video stays on A. Either side can request more files in the same session.

The public pairing service handles encrypted connection messages and an identifier used to look them up. It can see request metadata such as IP addresses and uses hashed network information for rate limiting. The shared file list and contents travel over the direct channel. Portal has no cloud relay to fall back on if the devices cannot reach each other.

## Which path does a file take?

| Session | Connection setup | File transfer |
| --- | --- | --- |
| Two browsers | Public HTTPS site and pairing service | Encrypted WebRTC in both directions |
| Desktop app and browser, default mode | Public HTTPS site and pairing service | Browser to desktop uses encrypted WebRTC. Desktop to browser uses a temporary local HTTP download link. |
| Desktop app or CLI, LAN only | The computer serves the page directly. No internet connection is required. | Local HTTP in both directions |

**HTTP transfers are unencrypted.** Use them on a trusted network. For offline transfers, turn on **LAN only** on the desktop and scan the new QR code. If the computer has multiple network interfaces, use the gear next to the switch to select the address reachable from your phone.

## When is a file saved?

A browser that supports choosing a destination can write directly to disk. Otherwise, Portal can stage incoming files in the browser's private storage (OPFS), with a limited in-memory fallback. Large transfers need enough free space on the receiving device.

**100% means the bytes arrived.** If you see **Save**, use it for each file you want to keep before closing the session. Keep both pages in the foreground during long transfers. Portal requests a screen wake lock where available, but the browser can release it.

## The QR code worked. Why won't it connect?

Scanning gets the invitation. The next step requires a working path between the devices.

- **Check permissions.** On Android, open **Settings → Apps → Chrome → Permissions** and allow **Nearby devices** or **Local network** if available. Check the site's permissions too. Each browser can have different permissions on the same phone.
- **Check the network.** Guest Wi-Fi can isolate clients. Try a shared private network and check whether a VPN blocks LAN traffic.
- **Start fresh.** After changing permissions or networks, reconnect and scan the latest QR code. An old invitation may have expired.

## Explore the implementation

[Pairing protocol](../packages/sdk/src/pair.ts) · [Signaling service](../services/signaling/worker.mjs) · [Browser storage](../apps/web/src/transfer/save.ts) · [Desktop LAN server](../apps/desktop/src/station/lan.rs)
