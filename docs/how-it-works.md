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

Browser peers can also connect across networks when both browsers expose reachable UDP candidates. Portal includes Tailscale IPv4 addresses (100.64.0.0/10), IPv6 unique local addresses and global unicast IPv6. Two phones on mobile data may connect directly and use billable data. A carrier firewall or a browser that hides addresses behind mDNS can prevent this. The desktop listener still uses one IPv4 interface. Select its Tailscale address in Settings when several interfaces are available.

For browser pairing, the official site queries Cloudflare STUN to discover public UDP mappings. Cloudflare sees the source IP and port. Files travel directly between peers. There is no TURN relay.

Invitations and copied connection logs may contain IP addresses. Share them only with people you trust.

## Pair over Tailscale

The [official site](https://portalapp.link/) offers **Sign in to Tailscale** in the footer. This opens Tailscale in a new tab and enrolls a separate browser node for this session. Choose a visible computer running Portal STUN. Saving keeps its address in this browser and ends the temporary session. Tailscale may retain a device entry. You can also skip sign-in and use the settings icon to enter the address manually. Keep the system Tailscale app connected on both phones for WebRTC.

Keep Portal Desktop 0.6.12 or later running on a computer connected to your tailnet. In Settings, look for **Tailscale STUN**. On both phones, open the settings icon next to **Tailscale** in the Portal homepage footer and enter that same address or its full MagicDNS name, such as `mac.example.ts.net`. Save before pairing. Clear the field to disable it.

The desktop app starts a UDP 3478 binding service when a single adapter has both a Tailscale IPv4 and the Tailscale IPv6 prefix. You can also [run this service yourself](../services/signaling/rust/README.md#optional-tailnet-stun). Allow UDP 3478 to the server and traffic between the two peers in your tailnet policy. The web setting is local to each browser. It adds a discovery path alongside public STUN and does not force a route. Look for `s@100.` among the candidates and check `ICE selected` for the actual path. Tailscale itself may use DERP.

## Who runs signaling?

The diagram above shows the official web app. Official clients use Portal’s hosted pairing service by default. Apps integrating SDK 0.2.0 must provide their own app URL and [signaling endpoint](../services/signaling/rust). Both devices must use the same service to resolve an ID.

The standalone Rust container handles `POST /pair` and `GET /health`. Your web app serves the invitation page under `/s/*`. A reverse proxy can expose both on one origin. For separate domains, set the SDK’s `signaling` URL and allow the app origin on **your** container. The container stores encrypted messages in memory for up to five minutes. Restarting it clears pending invitations.

## What happens when I paste text?

The browser reads the clipboard only when you choose **Paste**. Review the text before sending. Short messages travel immediately inside the shared entry over the peer connection. The other browser can read them without requesting a download. The sender keeps a UTF-8 file for compatibility. If the browser denies clipboard access, paste or copy manually.

Each message has a 4 KiB UTF-8 limit. When sending to a desktop client, the browser uploads a text file over the session’s normal transport. The desktop may save it in its configured receiving directory. Ending the session cannot remove saved copies or clear the other device’s clipboard.

## Which path does a file take?

| Session | Connection setup | File transfer |
| --- | --- | --- |
| Two browsers | Public HTTPS site and pairing service | Encrypted WebRTC in both directions |
| Desktop app and browser, default mode | Public HTTPS site and pairing service | Browser to desktop uses encrypted WebRTC. Desktop to browser uses a temporary local HTTP download link. |
| Desktop app or CLI, LAN only | The computer serves the page directly. No internet connection is required. | Local HTTP in both directions |

**HTTP transfers are unencrypted.** Use them on a trusted network. For offline transfers, turn on **LAN only** on the desktop and scan the new QR code. If the computer has multiple network interfaces, use the gear next to the switch to select the address reachable from your phone.

## Channel layers and parallel file transfers

Suppose a phone is receiving a video and the connection carrying the opening seconds slows down. Can the phone keep writing the rest? **Available connections determine how much can arrive in parallel. Storage capabilities determine whether the browser can write out of order.** This section covers browser-to-browser WebRTC transfers. Desktop HTTP downloads follow a separate path.

### Signaling, control and data

| Layer | Transport | Responsibility |
| --- | --- | --- |
| Pairing | Public signaling service | Exchange the initial offer and answer to establish lane 0. |
| Session control | Established WebRTC channels | Negotiate capabilities with `parallel-v1`, then negotiate extra lanes over the existing connection. Exchange file lists, download requests, cancellations and completion messages. |
| File data | One to three live WebRTC channels | Carry binary frames. Write acknowledgments tell the sender when it can assign more work. |

Control and data can share a lane. Files below 1 MiB use one live lane. At 1 MiB or above, if both peers support parallel transfers, the host tries to open lanes 1 and 2. Each lane has its own `RTCPeerConnection`, ICE, DTLS and SCTP association. Delivery is ordered within a lane. Frames on different lanes can arrive in any order. All three connections may share a network interface, and storage speed can limit throughput.

In parallel mode, the sender numbers ordinary control commands. The receiver buffers out-of-order commands, processes them in sequence and acknowledges the highest contiguous sequence number. If a lane closes, the sender can replay pending commands on a surviving lane. The receiver discards duplicate sequence numbers, so a replayed download request runs only once.

### Splitting 1 MiB into nine ranges

![Three lanes share nine ranges. The receiver writes by offset and sends acknowledgments back.](lanes.png)

[Download the draw.io source](lanes.drawio) · The diagram shows one possible assignment. Each lane takes work as capacity becomes available.

1. **Frame the bytes.** Each frame holds up to 16,384 bytes. A 4-byte transfer token and a 4-byte global frame number leave 16,376 bytes for file contents.
2. **Group the frames.** Eight frames make a full range of 131,008 bytes. A 1 MiB file fills eight ranges and leaves 512 bytes for a single frame in R8.
3. **Schedule work.** Each lane reads independently and can have four ranges awaiting acknowledgment. A lane stops taking new work when its send buffer exceeds 512 KiB. Faster lanes can take the next available range while a slower lane holds only a bounded share of the work.
4. **Write by offset.** Frame 17 belongs to R2, slot 1, counting from zero. Once R2 is complete, the receiver can write it at byte offset 262,016 even if R1 is missing. A per-range bit mask filters duplicate frames. A separate bitmap tracks completed writes with one bit per range. Disk workers use the range index modulo the worker count, independently of which lane delivered the bytes.

### What if the lane carrying R1 fails?

Suppose R0 and R2 have been written and only half of R1 has arrived. Each completed write queues an acknowledgment. A lane sends `rangeAck` after four ranges or about 20 ms. If the lane fails or a task goes unacknowledged for about two seconds, the sender queues R1 for retry ahead of new work on an available lane. The receiver skips frames it already has. If only the acknowledgment was lost, it can acknowledge a completed range again without rewriting it.

Losing every lane ends the session. Recovery works within a live session. After pairing again, start a new download.

### What if the destination only supports sequential writes?

| Strategy | When Portal selects it | How it bounds pending work |
| --- | --- | --- |
| Random-access ranges | Both peers support ranges, the file is at least 1 MiB, the completion bitmap fits in 1 MiB and the destination supports positional writes. | Up to 15 buffered ranges under a 2 MiB range payload budget. |
| Striped frames with ordered writes | Parallel mode has a valid transfer token but ranges are disabled. | A 36-frame window. If frame 1 is late, frame 2 waits for it to be written. The receiver sends a cumulative `written` acknowledgment every four consecutive writes and at EOF. |
| Sequential compatibility mode | Parallel negotiation or a valid transfer token is unavailable. | The sender starts with eight credits. Each completed chunk write returns one credit. |

In striped mode, the sender can reassign unacknowledged frames after a lane fails or about 1.8 seconds elapse. Both parallel strategies finish with the same handshake. After all write acknowledgments arrive, the sender sends `webEnd`. The receiver replies with `received` only after successfully closing the destination. This explains how the progress bar can reach 100% before an `rx close failed` error.

[Channels and failover](../packages/sdk/src/transport.ts) · [Frame format](../packages/sdk/src/ranges.ts) · [Range scheduling and reassembly](../apps/web/src/transfer/parallel.ts) · [Mode selection and receipts](../apps/web/src/transfer/session.ts)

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
