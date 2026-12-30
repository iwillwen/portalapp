# Portal 系统分享与原生收发

基线为 iwillwen/portalapp 的 main，提交 d59f3e040c326f0cfb3cf52d983412dd8a340fbf。没有修改线上版本、签名身份或发布配置。

## 使用流程

1. 两端连接同一 Wi-Fi，打开 Portal，允许本地网络访问。桌面端使用默认直连模式。原有“纯局域网”浏览器模式不启用原生设备发现。
2. 从照片、文件、浏览器或文本选择菜单分享给 Portal，或在原生应用中添加文件。文本和网址以 UTF-8 文本文件传送。核对队列中的文件名并移除不需要的项目。
3. 选择附近的设备，双方核对四位验证码，接收连接的一方允许配对。发送方仍须明确确认共享，接收方点选文件下载。发送方在接收完成前需保持前台，尤其不要提前关闭 Apple 分享扩展。
4. Android 收件保存在应用的 Received 目录，可从已保存项目再分享。Apple 主应用保存在 Documents/Portal/Received。扩展与主应用容器独立，在扩展中接收的文件应在关闭前导出。

Android 使用 Kotlin、Jetpack Compose、ContentResolver 和 JNA。Apple 使用 SwiftUI、NSItemProvider 和 Bonjour。Apple 扩展直接展示原生会话，无需唤起宿主或共享 App Group。macOS 扩展嵌入独立 SwiftUI 宿主，原有 GPUI 桌面应用仍可单独使用。移动端构建跳过 Web 资源，原生 UI 通过 Portal.h 对应的 JSON 接口调用现有 Rust Station。Android 和桌面沿用 mDNS，Apple 通过系统 Bonjour 发布和解析同一个 _portal._tcp 服务。RTC、授权、传输、接收目录及重名处理复用桌面协议。

## 构建

从仓库根目录执行。使用 rust-toolchain.toml 指定的 Rust。移动端构建仅针对 arm64。构建脚本输出调试库，清理目标目录后需先重新运行。

```sh
rustup target add aarch64-apple-ios-sim aarch64-apple-ios aarch64-linux-android
cargo install cargo-ndk --locked
apps/native/build-core.sh android
(cd apps/native/android && gradle assembleDebug)
for platform in iphonesimulator iphoneos macosx; do
  apps/native/build-core.sh "$platform"
done
cd apps/native/apple
xcodebuild -target PortalPhone -configuration Debug -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO ARCHS=arm64 build
xcodebuild -target PortalPhone -configuration Debug -sdk iphoneos CODE_SIGNING_ALLOWED=NO ARCHS=arm64 build
xcodebuild -target PortalMac -configuration Debug -sdk macosx CODE_SIGNING_ALLOWED=NO ARCHS=arm64 build
```

本机使用 Xcode 27.1、JDK 17、Gradle 9.3.1、SDK 36、NDK 27.1.12297006 和 cargo-ndk 4.1.2。其他 NDK 路径可设置 ANDROID_NDK_HOME。Xcode 工程已经提交，只有需要重新生成工程时才需 Ruby xcodeproj 和 generate.rb。Android 最低 API 26，Apple 部署目标为 iOS/iPadOS 18.4 和 macOS 14。真机需要为宿主和扩展分别配置有效的标识符、团队、证书及描述文件。分发 macOS 版本还需签名和公证。Android 正式包需要发布密钥。

| 本次构建产物，相对仓库根目录 | 验证范围 |
| --- | --- |
| apps/native/android/build/outputs/apk/debug/Portal-debug.apk | 调试签名验证通过，含 libportal.so 和 libjnidispatch.so。无 adb 设备或 Android 模拟器 |
| apps/native/apple/build/Debug-iphonesimulator/PortalPhone.app | 模拟器启动，原生设备列表显示 Mac 测试进程 |
| apps/native/apple/build/Debug-iphoneos/PortalPhone.app | 未签名，含扩展，不能直接安装 |
| apps/native/apple/build/Debug/PortalMac.app | 未签名的 SwiftUI 宿主与扩展，未验证系统分享菜单注册 |
| target/debug/Portal | 原有 Rust 桌面程序，已在本机编译 |

## 桌面入口

先在仓库根目录执行 npm ci。Windows 需要 Windows SDK、.NET 8 和 Rust MSVC。进入开发人员 PowerShell，执行 apps/native/windows/package.ps1 生成未签名 MSIX。清单采用开发用身份，需要与正式签名证书的发布者匹配。分享目标按 [Microsoft 的桌面应用分享激活说明](https://learn.microsoft.com/en-us/windows/apps/develop/windows-integration/integrate-sharesheet-receive) 读取系统分享数据，经应用缓存交给 Portal.exe。超长路径批次受 Windows 命令行长度限制。

Linux 需要 GPUI 的 X11 构建依赖和桌面会话。执行 cargo build --locked -p Portal --bin Portal，确保 Portal 可在 PATH 中找到。将 linux/portal-send.desktop 安装到 ~/.local/share/applications 作为“打开方式”，或将 linux/portal-thunar.desktop 安装到 ~/.local/share/Thunar/sendto 作为 Thunar 发送入口。图标可用 apps/web/assets/portal-192.png 安装为 portal。Linux 入口接收本地文件，未增加选中文本的全局快捷键。

两个桌面入口均调用 Portal --share 后接绝对路径。程序通过用户缓存内的原子文件交接单次请求，已有窗口会被唤起。清单五分钟过期，最多 500 项。用户可整批取消或连接后添加文件。Windows 和 Linux 仅完成源码及入口配置，没有在对应系统上编译、安装或验证。

## 回归测试

```sh
cargo test --locked -p Portal --bin Portal
cargo test --locked -p Portal --no-default-features --features mobile --lib -- --include-ignored --test-threads=1
cd apps/native/apple
xcrun swiftc -D SHARE Portal.swift QueueSmoke.swift -import-objc-header Portal.h -L build/core/macosx -lportal -framework Security -framework SystemConfiguration -o build/queue-smoke
build/queue-smoke
bash tests/probe.sh
python3 tests/transfer.py "$BOOTED_SIMULATOR_UDID"
```

本机桌面 7 项、原生核心 9 项均通过，后者需要私网 IPv4 和组播。QueueSmoke 覆盖 PNG、中文文本、网址、同名文件、取消确认和清理。transfer.py 只使用测试生成的随机文件，启动模拟器 Swift Session 和 macOS C 接口进程，通过 Bonjour 发现、比对验证码、批准连接、双向各传 8,388,609 字节、逐字节验证并断开。另有 node test/cli-session.mjs --lan 双向传输通过。

尚未验证系统相册到扩展的完整 UI 流程、实体设备跨网卡通信、iPad 分屏、低磁盘空间、超大文件及后台回收。输入文件分块复制或由系统提供磁盘表示，需保留足够本地空间。系统杀死进程后不承诺恢复正在传输的会话。仅在前台使用，未实现后台传输服务。
