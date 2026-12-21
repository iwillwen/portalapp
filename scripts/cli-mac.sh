#!/bin/sh
set -eu
cargo build --locked --release --no-default-features --features cli --bin portal-cli
mkdir -p dist
cp target/release/portal-cli dist/portal-cli
codesign --verify --strict dist/portal-cli
zip -jq "dist/portal-cli-$(uname -m)-mac.zip" dist/portal-cli CLI.md
