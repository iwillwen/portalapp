#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
export MACOSX_DEPLOYMENT_TARGET=14.0 IPHONEOS_DEPLOYMENT_TARGET=18.0
args=(--locked --lib -p Portal --no-default-features --features mobile)
case "$1" in
android)
 export ANDROID_NDK_HOME="${ANDROID_NDK_HOME:-$HOME/Library/Android/sdk/ndk/27.1.12297006}"
 # Keep an unstripped ELF for symbolication. Only the packaged copy is stripped.
 target=aarch64-linux-android
 case "$(uname -s)" in
   Darwin) host=darwin-x86_64 ;;
   Linux) host=linux-x86_64 ;;
   *) echo "Unsupported NDK host" >&2; exit 1 ;;
 esac
 tools="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host/bin"
 export CC_aarch64_linux_android="$tools/aarch64-linux-android26-clang"
 export AR_aarch64_linux_android="$tools/llvm-ar"
 export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC_aarch64_linux_android"
 profile=release
 if [[ "${PORTAL_ANDROID_DEBUG:-0}" == 1 ]]; then
   profile=debug
   args+=(--profile dev)
 else
   export CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 CARGO_PROFILE_RELEASE_STRIP=false
   args+=(--release)
 fi
 cargo rustc --target "$target" "${args[@]}" --crate-type cdylib -- -C link-arg=-Wl,-z,max-page-size=16384
 out=apps/native/android/build/native/arm64-v8a
 mkdir -p "$out"
 "$tools/llvm-strip" -o "$out/libportal.so" "${CARGO_TARGET_DIR:-target}/$target/$profile/libportal.so"
 ;;
harmony)
 sdk="${DEVECO_SDK_HOME:-/Applications/DevEco-Studio.app/Contents/sdk}/default/openharmony/native/llvm/bin"
 export CC_aarch64_unknown_linux_ohos="$sdk/aarch64-unknown-linux-ohos-clang" AR_aarch64_unknown_linux_ohos="$sdk/llvm-ar"
 cargo rustc "${args[@]}" --target aarch64-unknown-linux-ohos --crate-type staticlib
 mkdir -p apps/native/harmony/entry/libs/arm64-v8a
 cp target/aarch64-unknown-linux-ohos/debug/libportal.a apps/native/harmony/entry/libs/arm64-v8a/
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
