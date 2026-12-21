# Portal 连接时序

官方网页默认使用官方配对入口。第三方 SDK 应用把下图中的配对入口替换为[自建 Rust 服务](../services/signaling/rust/README.zh-CN.md)，邀请页面由应用自身提供。信令只负责配对，不转发文件或剪贴板内容。

## 两个浏览器

```mermaid
sequenceDiagram
    participant A as 发起端网页
    participant P as 公网入口
    participant B as 加入端网页
    A->>A: 收集局域网 ICE，生成随机 ID
    A->>P: 写入 ID 派生索引和加密邀请，有效期 5 分钟
    alt 扫码
        A-->>B: URL 片段携带邀请和 ID
    else 输入 ID
        B->>P: 按索引获取加密邀请
        B->>B: 本地解密
    end
    B->>P: 提交加密应答
    A->>P: 领取应答
    P-->>A: 返回应答并删除记录
    A->>B: 局域网 WebRTC 数据通道
    A->>B: 显示相同的四位配对码
    A->>A: 确认允许
    alt 普通文件
        A->>B: 共享文件名和大小
        B->>A: 请求下载
        A->>B: 分帧传输文件
    else 纯文本
        A->>A: 输入或粘贴并确认发送
        A->>B: 共享条目携带短文本
        B->>B: 用户主动复制
    end
```

## 桌面客户端和手机

```mermaid
sequenceDiagram
    participant D as Portal 桌面端
    participant G as 公网页面
    participant M as 手机
    D->>D: 生成动态邀请，发布 mDNS 发现服务
    D-->>M: 扫码获得带 ICE 的 URL
    M->>G: GET 页面，URL 片段留在手机
    alt 可在原页完成局域网应答
        M->>D: 一次性地址回传应答
        D-->>M: HTTP 204
    else WebKit
        M->>G: 写入加密应答
        D->>G: 按随机索引取回并删除
    end
    M->>D: 局域网 WebRTC 握手
    D->>D: 弹窗核对配对码
    M->>D: WebRTC 上传
    M->>D: WebRTC 请求下载
    D-->>M: 返回限时局域网 URL
    M->>D: HTTP GET，可带 Range
    D-->>M: 单文件附件或流式 ZIP
    D-->>M: 首个数据块开始发送，WebRTC 通知对应请求
    M->>M: 在当前页发起下载，保留共享文件夹
```
