# Portal Privacy Policy — Review Draft
Version 1.0 · Drafted December 31, 2026 · Not in effect
## Where do my files go?
When you send a file it travels from your device to the device you verified. The current pairing server does not store it for you. If the devices cannot connect directly, the transfer may fail.
## Who can see it?
Your chosen recipient can see names and sizes and save the contents. Nearby people may see your device name. When you open an invitation, the website may receive that name and your network address. Keep invitations private and compare the digits before accepting.
## How do I delete it?
Disconnect to clear the session list. In Settings, open Transfers to remove unused outgoing copies. Delete saved files in your file manager or browser downloads folder. Only your recipient can delete copies they saved.
I develop Portal. Below I explain what stays on your device and what goes over the network when you use it.

## Names and discovery
The app stores the default name, custom name and language locally. Bonjour or mDNS advertises or finds names, temporary instances and ports on the local network. Nearby people may see your name. Avoid personal or contact details. Stopping browsing does not necessarily stop local service announcements.

## Pairing and networking
Invitation paths include device names. Your browser, website and network providers may process that path, IP address, time and request metadata. The URL fragment is normally excluded from the HTTP page request but is accessible to page scripts and may remain in history, screenshots or the clipboard. Peers receive connection information.
Native and web clients can connect directly using WebRTC. Some web modes use Cloudflare STUN to discover network mappings. Certain local modes use LAN HTTP and depend on network security. Prefer trusted networks. Retry by scanning or cancel the connection if pairing fails.

## Signaling, logs and retention
The pairing service can forward encrypted signaling. It does not relay file contents in this implementation. The current Cloudflare Worker and D1 implementation processes temporary mailbox IDs, verification values, encrypted payloads and hashed network identifiers for rate limiting. Records expire logically after 300 seconds. Retrieval or cancellation may remove them earlier. Later writes clean up expired records. This does not guarantee physical deletion of all copies within five minutes. Never include live invitations or private files in support messages.

## Files, history and deletion
Portal processes text, links and files you select or import through sharing. Peers may see file names, sizes and transfer status and save received content. Local copies may be staged for sending. Disconnecting clears the session list. Clear unused staging copies in settings and delete saved files in your file manager. Clear site data in the browser to remove preferences such as language. Deleting local copies does not delete copies saved by a peer. On Apple devices shared Keychain preferences may survive app removal. Reset your name before uninstalling. Desktop can store the download folder and LAN preference locally. Checking for updates requests desktop-version.txt from the Portal site, which can see the network address and request time. Cache cleaning in Settings applies to native clients that provide it.

## Permissions and alternatives
Camera access scans QR codes. You can instead select a QR image or let the other device scan. Network, local network and multicast access enable discovery and transfers. Denial may prevent discovery or connections. File pickers and sharing grant access to selected files. Denial can block imports.

## When you open or share through the system
Your operating system or chosen provider handles notifications, browser history, file pickers, photos and cloud drives. The system may keep recent items and a cloud drive may sync a file. Clearing Portal’s cache does not remove those records. Manage them in the relevant service.

## Recipients and international processing
Selected peers, browsers, share targets and file providers process data based on your actions. Cloudflare may provide hosting, signaling and STUN. System frameworks, ZXing, Mochi and Rust WebRTC are components. Local libraries are not necessarily data recipients. Depending on where you and your peer are, network data may cross borders.

## Rights and minors
You can edit or reset the name, revoke permissions, disconnect and delete local data as described above. Minors should review this policy with a guardian and avoid sharing sensitive data.
