# Portal 原生界面交接 · Operate

Studio 三端当前构建与真机验证见 [STUDIO.md](STUDIO.md)。下方 Pro 封存记录描述交接时的状态。
范围为 Android Compose、iPhone/iPad 和 Mac SwiftUI、Apple 分享扩展。沿用蓝橙交叠双环，原生系统字体与语义色。正文跟随系统阅读尺寸，窄屏单列，宽度 720 以上把待发送内容和连接区分栏。颜色不能单独表示状态。

## 以最后确认的主线为准
冷启动和外部分享默认「扫码」，空队列立即创建邀请。二维码保留白色静区，文案为“等待对方扫码”。相机仅由“扫一扫”主动调用，扩展不启动相机。发现页单独搜索，切换保留内容、会话和确认状态。选过的内容折叠摘要，展开检查和移除。无文件可先配对，再在任一端添加。收到请求时来源和验证码优先，允许连接不提交内容。发送确认绑定会话与文件快照。对方完成下载才显示已传完。意外中断由用户选择放回未完成项，取消后不自动恢复。

## Pro 封存时验证边界
- 手机和平板模拟器以及 Android API 35 模拟器已运行二维码页面，Vision 可从 iOS 与 Android 截图解出 Portal 邀请。Android 系统 SEND 冷启动、扫码和发现切换返回后保留一项。Apple 冷启动分享通过仅测试编译标志 PORTAL_PREVIEW 的 cold 场景注入真实 NSItemProvider，未走系统相册完整菜单。合成场景 home 不会创建邀请，验证真实空态务必不用 PORTAL_SCENE。
- 调整二维码前 Swift 队列回归通过 PNG、文本、网址、同名文件、部分失败、重试、中断和取消。基线 c7ffb75 原生双向各 8388609 字节测试通过。调整后四种 Rust 库、Android APK、iOS 模拟器预览编译通过。尚未验证最新真机扫码配对、Web 跨端、相机权限、分享菜单、签名或后台恢复。不能沿用基线测试当作新版结果。
- Web 首页 host.ts 无文件直接 invite，浏览器邀请为 web~ 加 offer 与 !ID，使用 portal-rtc-v1。原生邀请为 /s/设备名 加 1~ 开头的片段，浏览器 join.ts 通过同源 /pair 中转应答，使用 portal-http-v1。移动端扫描 Web 首页码时校验同源房间与邀请，回送加密的本机一次性邀请，由新版 Web 切换到原生加入页。仍需对码授权。
- 当前主动发现已改为按需启用。Studio 须同步 apps/native/apple/tests/Probe.swift 和 transfer.py，使测试先显式启用发现或改为扫描实际邀请。SwiftUI 上次模拟器用 18.3，构建目标临时降至 18.0，需复查部署兼容性。测试探针不可记录活跃二维码或凭证。
- 桌面 GPUI 仍需加入两 Tab 并调用 Station.discover(true/false)，否则默认不浏览。检查移动端断开、切换及选择器取消，完善 Android 暗色与平板实测。HarmonyOS NEXT 只完成环境盘点，Pro 有 DevEco Studio、SDK、Hvigor、OHPM、HDC 和 Rust OHOS target，HDC 无在线设备，尚未开始 ArkTS 工程。未改签名或发布。移动开发已按要求转 Studio。
