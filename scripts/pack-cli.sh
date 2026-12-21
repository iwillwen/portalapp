#!/bin/sh
# Stage builds from the two release targets. Run from the repository root.
set -eu
mkdir -p npm/native dist
cp LICENSE npm/LICENSE
cp target/release/portal-cli npm/native/
cp target/x86_64-pc-windows-msvc/release/portal-cli.exe npm/native/
if [ -n "${PORTAL_CLI_SIGNER:-}" ]; then
  codesign --force --timestamp --options runtime --sign "$PORTAL_CLI_SIGNER" npm/native/portal-cli
  codesign --verify --strict npm/native/portal-cli
fi
node -e "if(require('./npm/package.json').version!==require('./package.json').version)throw Error('Version mismatch')"
npm pack ./npm --pack-destination dist
