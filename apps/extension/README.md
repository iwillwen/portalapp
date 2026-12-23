# Portal for Chromium

Install Portal from the [Chrome Web Store](https://chromewebstore.google.com/detail/jflpafagmhodoilpfkhaoiciadmilfhd) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/afoblbnllkfcbkgglelikkhckkbehlnh).

Click the toolbar icon to display the QR code in a popup. Use the top-right arrow to open or focus the independent window. Compare the codes before approving. The panel can close after connecting. Reopen it to save incoming files or end the session. Quitting the browser, disabling the extension or losing connectivity can end the connection. Right-click drafts are temporary and shared as text files only after confirmation.

## Development

Run npm ci at the repository root and again in apps/extension. Run npm run zip in apps/extension. The Chrome MV3 build is in .output/chrome-mv3. The manifest public key pins the unpacked extension ID used by the official signaling origin check.

For an isolated test, start the Rust signaling service on 127.0.0.1:18961 and run the following from the repository root after installing dependencies.

```sh
npm run build:sdk
PORTAL_EXTENSION_BASE=http://127.0.0.1:18961/ npm --prefix apps/extension run build
node test/extension-worker.cjs
node test/extension.cjs
```

The browser test uses Playwright Chromium (override with QD_BROWSER) and verifies the original filename and downloaded bytes in a temporary profile. Build again without PORTAL_EXTENSION_BASE before distribution.
