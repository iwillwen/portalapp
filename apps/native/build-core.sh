#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
export MACOSX_DEPLOYMENT_TARGET=14.0 IPHONEOS_DEPLOYMENT_TARGET=18.4
args=(--locked --lib -p Portal --no-default-features --features mobile)
case "$1" in
android)
 export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$HOME/Library/Android/sdk/ndk/27.1.12297006}"
 cargo ndk -t arm64-v8a --platform 26 rustc "${args[@]}" --crate-type cdylib
 mkdir -p apps/native/android/build/native/arm64-v8a
 cp target/aarch64-linux-android/debug/libportal.so apps/native/android/build/native/arm64-v8a/
 ;;
macosx|iphoneos|iphonesimulator)
 case "$1" in
 macosx) target=aarch64-apple-darwin ;;
 iphoneos) target=aarch64-apple-ios ;;
 iphonesimulator) target=aarch64-apple-ios-sim ;;
 esac
 cargo rustc "${args[@]}" --target "$target" --crate-type staticlib
 mkdir -p "apps/native/apple/build/core/$1"
 cp "target/$target/debug/libportal.a" "apps/native/apple/build/core/$1/"
 ;;
*) exit 2;;
esac
