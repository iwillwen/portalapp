#!/bin/bash
set -eu
xcrun -sdk macosx clang -target arm64-apple-macos14.0 -I. tests/probe.c -Lbuild/core/macosx -lportal \
  -framework Security -framework SystemConfiguration -framework CoreFoundation -liconv -lresolv -o build/probe-macosx
xcrun swiftc -D SHARE -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios18.4-simulator \
  -import-objc-header Portal.h Portal.swift tests/Probe.swift -Lbuild/core/iphonesimulator -lportal \
  -framework Security -framework SystemConfiguration -o build/probe-iphonesimulator
