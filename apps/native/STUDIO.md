# 移动端调试与验证

## Studio 冻结交接 · 2026-12-31

基线 4b7d22e，以下状态优先于后文旧记录。下午由 Pro 接续，等待主人指令，不自动部署。先 fetch 到独立分支并核对 SHA，保留 Pro 本地修改。签名材料、机器配置和调试产物不入库。

- 优先复查鸿蒙改名闪退。主人在已装 0.1.0 (1) 点编辑立即退出，HDC 随后 USB Offline，未取得栈，根因未确认。当前 Index.ets 已把挂载前同步请求焦点及定时重试改为首次布局后请求并捕获异常，候选仅通过 assembleHap，未装机。重连后先查 Portal 的故障栈，复现旧包，再保数据安装并测点击、中文输入校验、取消、保存、返回、重启及恢复原名。
- 三端已移除 NFC，保留扫码、发现、系统分享、空队列配对和人工核码。vivo 已装 0.1 (1) arm64 开发签名 Release 8,603,194 字节，校验相同并启动。iPhone Air 0.1 (1) 已安装，锁屏阻止启动，需复验。鸿蒙旧包安装启动通过，随后报告上述闪退。
- Rust mobile 含忽略项 9 项通过。Android 14 模拟器从图片读码，主机允许、拒绝通过，双进程双向各 16 MiB SHA-256 通过。非相机实扫。异常退出后对端可能停在旧状态。Rust 原生库 21.23 → 6.37 MiB，16 KB 对齐，另启用 R8。Web build、桌面 cargo check、Apple 主应用及分享扩展构建通过。
- 已批 B 图标、原地编辑与现版设置保留。主人要求精修设置，现版已审视，原生列表和品牌版两套对照稿都未完成，未获批，未落地。语言行需显示当前值、展开单选勾，保留 Mochi 和各平台原生输入。
- 三语隐私文案为审阅稿，见 privacy-review/发布前清单.md。运营者、联系方式、日志备份期限、跨境及商店声明待确认。系统提示、动态错误与其余语言尚需完整验收。

## 先前调试记录

本次修改基于 native-share-c3c5 的 4b7d22e。构建前保留本机的开发者账号和项目签名配置。各端不需要 WebView。

## 资源

应用内页头对应 apps/web/src/styles/base.css 的 mark.svg，二维码中心为 rings.svg。启动图标使用 icon.svg，Android 自适应前景使用 portal-maskable.png。运行 apps/native/sync-brand.sh 从现有 Web 源文件同步。需要 rsvg-convert。深色模式仅将字标换为白色。

## 调试构建

先在仓库根目录按平台运行 apps/native/build-core.sh。可设置 CARGO_PROFILE_DEV_DEBUG=0 减少磁盘占用。

- Android 使用 android 目标、NDK 27.1、SDK 36、Gradle 8.13、Kotlin 2.3.0、AGP 8.13.2、Mochi Compose 0.8.8。进入 apps/native/android 后执行 gradle assembleDebug。脚本直接调用 NDK aarch64-linux-android26-clang，默认启用 Rust release、fat LTO、单编译单元和 16 KB 对齐，保留 target 下的符号文件。设置 PORTAL_ANDROID_DEBUG=1 可构建开发库。Gradle assembleRelease 另启用 R8 和资源缩减，签名需另行配置。
- iOS 使用 iphoneos 或 iphonesimulator 目标。打开 apps/native/apple/Portal.xcodeproj，选择 PortalPhone。扩展与主应用共用 Brand.xcassets。真机使用开发签名，勿提交本机身份或描述文件。
- HarmonyOS 使用 harmony 目标和 aarch64-unknown-linux-ohos。进入 apps/native/harmony，使用 DevEco Studio 26.0.1 自带的 SDK、JBR、Node、OHPM、Hvigor。在项目结构中为 link.portalapp.share 设置项目级 default 调试签名，执行 ohpm install 与 hvigorw --no-daemon assembleHap。签名保留在 .sign/，不要上传。
- Apple 双端探针还需要 macosx 目标。在 apps/native/apple 运行 bash tests/probe.sh 和 python3 tests/transfer.py <已启动的独立模拟器 UDID>。测试只使用临时目录和合成文件。

## 验证结论

发送前显示收件人和文件清单。已配对且已选内容时点击一次发送。扫码不发送文件。未授权的连接需对码并允许。接收方可以单项选择，也可一次接收当前列表中的所有未保存文件。接收开始后新增的文件需要另行选择。

- vivo V2548A 真机通过系统菜单导入 3 份合成文件，在 Mac 逐份核对。独立测试包完成 Mac 双向传输。MochiSegmentedControl、MochiButton、MochiSurface 已用于切换、主操作与内容摘要。三份 arm64 原生库和 APK 通过 16 KB 对齐检查。
- iPhone Air 真机安装正常调试版。独立测试构建使用相同原生核心、临时配对测试逻辑和合成文件完成双向内容校验。相册分享扩展在隔离 iOS 模拟器上验证。真机四屏中首页为实际邀请，另外三屏采用测试数据。
- 鸿蒙 ALN-AL10 真机完成 Mac 配对和一次接收 3 项。独立测试构建导入 3 份合成文件后一次发送，Mac 逐份核对。系统分享面板可见 Portal 图标并能打开应用。验证后已重新安装无测试入口的调试包。
- 真机扫码验证由 Mac 读取设备画面中的真实二维码完成。未验证各手机摄像头互扫、线上 Web 主持的 web~ 邀请或全部机型的后台恢复。部分测试进程异常退出后，对端仍会显示已连接，需要手动断开。

## 补测与边界

- 从启动到展示本机码为 0 次点击，切换到发现为 1 次。已连接且已选内容的发送由“发送、确认”2 次降为 1 次。陌生设备仍需一次授权，批量接收当前列表为 1 次，成功无弹窗。系统分享菜单、系统权限和文件选择器不计入上述点击数。
- vivo 优先选择无线局域网接口，避免虚拟网卡地址。APK 的 3 个 arm64 库 LOAD 对齐为 0x4000，zipalign -c -P 16 通过。鸿蒙使用项目内匹配 link.portalapp.share 的调试签名，未更改全局配置。鸿蒙外部分享面板曾合并两条文本，多项发送测试通过应用内合成输入进行。
- 本地 Chrome、Wrangler Pages 与本地 D1 测试，未部署。Web 类型检查和构建通过。本地测试站不包含桌面安装包。browser.cjs 验证浏览器间双向文件和文本，multi-receive.cjs 验证 3 项队列、取消再分享和内容。scan.cjs 原断言仍匹配旧文案“同一局域网”，更新为现用“同一 Wi-Fi”后模拟相机、无效码、本机码与配对均通过。scan-desktop.cjs 模拟原生格式码命中 20/21，165 px 模糊 1.5 的一组未命中。
- 对照文件在交付压缩包根目录。Portal-design.png 为批准稿，Before.png 为鸿蒙改前、原稿与改后，Android.png、iPhone.png 和 HarmonyOS.png 为各端四态，Brand.png 与 Share.png 为标识和分享入口。

## 蓝橙双环核对

旧版 Android Main.kt 第 249 行用 Canvas 手绘，SwiftUI Portal.swift 第 215 行用 Ellipse 描边，几何、颜色与 Web 原图不同。4b7d22e 没有鸿蒙实现，也没有统一的手机图标资产。现已检查新版 APK 的五档兼容图和自适应 XML、iOS AppIcon 和 Assets.car、HAP 的 ring.png、mark.png 和 rings.png。鸿蒙启动窗口和应用共用 ring，Android 系统启动图使用应用图标，iOS 使用系统生成的启动屏，未另加品牌图。三端页头见 Brand.png，系统分享见 Share.png。没有逐端的桌面及启动过渡实拍。

## Web 码互通补测

旧扫描器只解析 1~，无法直接加入使用 portal-rtc-v1 的浏览器房间。新版移动端扫描同源 /s/Browser 的 web~ 码时，复用 Exchange 的密钥派生和加密格式，核对房间中的邀请，再通过加密应答返回本机一次性邀请。新版 Web 仅构造本站加入页，在 portal-http-v1 上配对。无需 WebView。扫码不发送文件，由手机核对验证码后授权一次。要求同时更新 Web 和手机，未发布。仅验证同一局域网。

本地 Chrome 和 Wrangler Pages/D1 配合 iOS 26.3 模拟器运行 arm64 手机核心 C 接口探针。两个方向均从空队列开始。手机侧从 Web 实际画布解码并提交扫码命令，反向由浏览器相册入口识别手机真实邀请生成的 PNG。两次均核对验证码、授权、传输，Web 到手机 1,048,832 字节，手机到 Web 1,048,577 字节，逐字节一致。外站、无效 ID、篡改邀请、立即取消再试均通过。浏览器配对与已连接截图为 after/web-pending.png 和 after/web-ready.png。不是摄像头实拍，也不覆盖手机 UI 自动化。浏览器之间的 scan.cjs 和 browser.cjs 再次通过。

三端已重新构建，Android APK 再过 16 KB zipalign，iOS 为无签名构建，鸿蒙项目签名调试包已重新安装。鸿蒙启动时锁屏报 10106102，iPhone 需要解锁，vivo 无 adb 连接。新版 Web 互通未在物理手机验证，之前的三端真机结果仅适用于原生互通。未变更全局签名或发布。

### 复现

在仓库根目录使用本地 Pages 与 D1，监听 127.0.0.1:18788。设置 SIM 为独立模拟器 UDID，并用 QD_BROWSER 指定 Chrome 可执行文件。localPairTest 仅在 iOS 模拟器 debug 构建生效。

```sh
bash apps/native/build-core.sh iphonesimulator
xcrun -sdk iphonesimulator clang -target arm64-apple-ios18.0-simulator -Iapps/native/apple apps/native/apple/tests/probe.c apps/native/apple/build/core/iphonesimulator/libportal.a -framework Security -framework SystemConfiguration -framework CoreFoundation -liconv -lresolv -o apps/native/apple/build/webprobe
node test/mobile-web.cjs "$SIM" apps/native/apple/build/webprobe
QD_PHONE_HOST=1 node test/mobile-web.cjs "$SIM" apps/native/apple/build/webprobe
```
