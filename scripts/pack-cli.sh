#!/bin/sh
# Stage builds from the two release targets. Run from the repository root.
set -eu
npm run build:sdk
mkdir -p packages/cli/native dist
cp LICENSE packages/cli/LICENSE
cp target/release/portal-cli packages/cli/native/
cp target/x86_64-pc-windows-msvc/release/portal-cli.exe packages/cli/native/
if [ -n "${PORTAL_CLI_SIGNER:-}" ]; then
  codesign --force --timestamp --options runtime --sign "$PORTAL_CLI_SIGNER" packages/cli/native/portal-cli
  codesign --verify --strict packages/cli/native/portal-cli
fi
test -s packages/cli/session-sdk.mjs
npm pack ./packages/cli --pack-destination dist
