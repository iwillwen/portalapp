#!/bin/sh
set -eu
cargo build --locked --release --bin Portal
app="dist/Portal.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp target/release/Portal "$app/Contents/MacOS/Portal.new"
mv "$app/Contents/MacOS/Portal.new" "$app/Contents/MacOS/Portal"
if test -f apps/desktop/assets/Portal.icns; then cp apps/desktop/assets/Portal.icns "$app/Contents/Resources/Portal.icns"; fi
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.portal</string>
<key>CFBundleExecutable</key><string>Portal</string>
<key>CFBundleName</key><string>Portal</string>
<key>CFBundleIconFile</key><string>Portal.icns</string>
<key>CFBundleVersion</key><string>24</string>
<key>CFBundleShortVersionString</key><string>0.6.10</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>发现附近的 Portal 电脑并与手机互传文件。</string>
<key>NSBonjourServices</key><array><string>_portal._tcp</string></array>
</dict></plist>
PLIST
codesign --force -s - "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" dist/Portal-0.6.10-mac-arm64.zip
