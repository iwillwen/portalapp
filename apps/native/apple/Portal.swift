import SwiftUI
import Vision
import CoreImage.CIFilterBuiltins
#if os(iOS) && !SHARE
import VisionKit
import AVFoundation
#endif
import UniformTypeIdentifiers

#if os(macOS)
  typealias Controller = NSViewController
  typealias Host = NSHostingController<PortalView>

#else
  typealias Controller = UIViewController
  typealias Host = UIHostingController<PortalView>

#endif

@MainActor final class Queue: NSObject, ObservableObject {
  @Published var files = [URL]()
  @Published var busy = false
  @Published var failures = [NSItemProvider]()
  func retry() async {let failed=failures; failures=[]; await load(failed)}
  @Published var confirm = false
  @Published var pendingRetry = [URL]()
  private var shared = [String: URL]()
  func accepted(_ ids: [String], files batch: [URL]) {
    for (key,url) in zip(ids,batch) { shared[key]=url }
    files.removeAll { batch.contains($0) }
  }
  func observe(_ snapshot: Snapshot) {
    for file in snapshot.files ?? [] where file.done == true { shared[file.id]=nil }
    if snapshot.phase != "ready" && !shared.isEmpty {
      pendingRetry += shared.values.filter { FileManager.default.fileExists(atPath:$0.path) }
      shared.removeAll()
    }
  }
  func cancelTransfer() { shared.removeAll() }
  func restore() {
    files += pendingRetry.filter { FileManager.default.fileExists(atPath:$0.path) && !files.contains($0) }
    pendingRetry=[]
  }
  var closed = false
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  func close() {
    closed = true
    cancelTransfer()
    files=[]
    pendingRetry=[]
    failures=[]
    finish(false)
    try? FileManager.default.removeItem(at: root)
  }
  func finish(_ send: Bool) {
    if send { files.removeAll() }
  }
  func load(_ providers: [NSItemProvider]) async {
    busy = true
    defer { busy = false }
    for provider in providers {
      guard !closed, !Task.isCancelled else { break }
      do {
        let dir = root.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        guard let id = provider.registeredTypeIdentifiers.first else {
          throw CocoaError(.fileReadUnknown)
        }
        let type = UTType(id)
        let url: URL = try await withCheckedThrowingContinuation { continuation in
          if type?.conforms(to: .text) == true || type?.conforms(to: .url) == true {
            let receive: @Sendable (NSItemProviderReading?, Error?) -> Void = { item, error in
              continuation.resume(
                with: Result {
                  if let error { throw error }
                  if let file = item as? URL, file.isFileURL {
                    let access = file.startAccessingSecurityScopedResource()
                    defer { if access { file.stopAccessingSecurityScopedResource() } }
                    let target = dir.appendingPathComponent(file.lastPathComponent)
                    try FileManager.default.copyItem(at: file, to: target)
                    return target
                  }
                  guard let text = (item as? URL)?.absoluteString ?? (item as? String) else {
                    throw CocoaError(.fileReadUnknown)
                  }
                  let target = dir.appendingPathComponent("Message.txt")
                  try text.write(to: target, atomically: true, encoding: .utf8)
                  return target
                })
            }
            if type?.conforms(to: .url) == true {
              provider.loadObject(ofClass: NSURL.self, completionHandler: receive)
            } else {
              provider.loadObject(ofClass: NSString.self, completionHandler: receive)
            }
          } else {
            provider.loadFileRepresentation(forTypeIdentifier: id) { url, error in
              continuation.resume(
                with: Result {
                  guard let url else { throw error ?? CocoaError(.fileReadUnknown) }
                  let target = dir.appendingPathComponent(url.lastPathComponent)
                  try FileManager.default.copyItem(at: url, to: target)
                  return target
                })
            }
          }
        }
        guard !closed && !Task.isCancelled else { return }
        files.append(url)
      } catch { failures.append(provider) }
    }
  }
}
#if SHARE
  final class ShareController: Controller {
    override func viewDidLoad() {
      super.viewDidLoad()
      preferredContentSize = CGSize(width: 480, height: 680)
      let host = Host(rootView: PortalView(context: extensionContext))
      addChild(host)
      host.view.frame = view.bounds
      #if os(macOS)
        host.view.autoresizingMask = [.width, .height]
      #else
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      #endif
      view.addSubview(host.view)
      #if !os(macOS)
        host.didMove(toParent: self)
      #endif
    }
    #if os(macOS)
      override func loadView() { view = NSView(frame: NSRect(x: 0, y: 0, width: 480, height: 680)) }
    #endif
  }
#else
  @main struct PortalApp: App {
    var body: some Scene { WindowGroup { PortalView() } }
  }
#endif

struct Snapshot: Codable {
  struct Entry: Codable, Identifiable {
    var id: String
    var name: String
    var source: String?
    var done: Bool?
    var saved: String?
    var size: Int?
  }
  var name: String?
  var invite: String?
  var instance: String?
  var port: Int32?
  var phase: String?
  var id: String?
  var peer: String?
  var status: String?
  var code: String?
  var outgoing: Bool?
  var files: [Entry]?
  var peers: [Entry]?
  var error: String?
  var notice: String?
  var dialError: String?
  struct Progress: Codable {
    var name: String?
    let bytes: Double
    let size: Double
  }
  var sending: Progress?
  var receiving: Progress?
}

@MainActor final class Session: ObservableObject {
  let bonjour = Bonjour()
  var looking=false
  func setDiscovery(_ enabled:Bool) {
    looking=enabled
    if enabled {bonjour.refresh()} else {bonjour.stop()}
  }
  @Published var state = Snapshot()
  @Published var message = ""
  @discardableResult func call(_ op: String, _ fields: [String: Any] = [:]) -> Bool {
    var request = fields
    request["op"] = op
    request["bonjour"] = true
    request["discovered"] = bonjour.discovered
    if request["id"] == nil { request["id"] = state.id }
    do {
      let json = try JSONSerialization.data(withJSONObject: request)
      guard let ptr = portal_call(String(decoding: json, as: UTF8.self)) else { return false }
      defer { portal_free(ptr) }
      let value = try JSONDecoder().decode(
        Snapshot.self, from: Data(bytes: ptr, count: strlen(ptr)))
      if let error = value.error {
        message = error
        return false
      }
      if let notice = value.notice { message = notice }
      if looking {bonjour.publish(value)}
      state = value
      return true
    } catch {
      message = error.localizedDescription
      return false
    }
  }
}

struct PortalMark: View {
  var body: some View {
    ZStack {
      ForEach(0..<2, id: \.self) { i in
        Ellipse().stroke(i == 0 ? Color(red:0,green:0.56,blue:1) : Color.orange,lineWidth:3)
          .frame(width:18,height:36).rotationEffect(.degrees(45)).offset(x:i == 0 ? -4:4,y:i == 0 ? -4:4)
      }
    }.frame(width:40,height:40).accessibilityHidden(true)
  }
}

struct PortalView: View {
  @StateObject var queue = Queue()
  @StateObject var session = Session()
  @State var discover = false
  @State var camera = false
  @State var importingQR = false
  @State var abandoned = false
  @State var external = false
  @State var picking = false
  @State var expanded = false
  @State var confirmation: String?
  @State var batch = [URL]()
  var pendingRetry:[URL] {queue.pendingRetry}
  @State var lastPeer: Snapshot.Entry?
  @Environment(\.dynamicTypeSize) var type
  @Environment(\.colorScheme) var scheme
  var context: NSExtensionContext?
  var s: Snapshot { session.state }
  var accent: Color { scheme == .dark ? Color(red:0.37,green:0.77,blue:1) : Color(red:0,green:0.38,blue:0.69) }
  var detail: Color { Color.primary.opacity(scheme == .dark ? 0.76 : 0.68) }
  var idle: Bool { s.phase == nil || s.phase == "idle" }
  func device(_ name:String)->String {
    let n=name.lowercased()
    if n.contains("ipad") || n.contains("tablet") {return "ipad"}
    if n.contains("phone") || n.contains("pixel") {return "iphone"}
    if n.contains("book") {return "laptopcomputer"}
    if n.contains("mac") || n.contains("pc") {return "desktopcomputer"}
    return "display.2"
  }
  var local: String { s.name ?? "正在启动" }
  var incoming: Bool { s.phase == "pending" && s.outgoing != true }
  var title: String {
    switch s.phase {
    case "dialing": return abandoned ? "正在取消" : "正在连接"
    case "pending": return incoming ? "收到连接请求" : "核对连接码"
    case "ready":
      if s.receiving != nil { return "正在接收" }
      if s.sending != nil { return "正在发送" }
      if !(s.files ?? []).isEmpty { return "传输文件" }
      return "已连接"
    default: return queue.files.isEmpty ? "发送与接收" : "待发送"
    }
  }
  var header: some View {
    HStack(spacing:8) {
      PortalMark()
      Text("Portal").font(.title2.bold())
      Spacer()
      #if SHARE
      Button("关闭") { session.call("end"); queue.close(); context?.completeRequest(returningItems:nil) }.frame(minHeight:44)
      #else
      Text(local).font(.subheadline).foregroundStyle(detail).multilineTextAlignment(.trailing)
      #endif
    }.padding(.vertical,8)
  }
  func action(_ label:String,_ symbol:String, _ run:@escaping ()->Void) -> some View {
    Button(action:run) {
      Label(label,systemImage:symbol).font(.headline).frame(maxWidth:.infinity,minHeight:44)
    }.buttonStyle(.borderedProminent).controlSize(.regular).tint(Color(red:0,green:0.38,blue:0.69))
  }
  func fileIcon(_ name:String)->String {
    let ext=(name as NSString).pathExtension
    if let kind=UTType(filenameExtension:ext) {
      if kind.conforms(to:.image) {return "photo"}
      if kind.conforms(to:.movie) {return "film"}
      if kind.conforms(to:.audio) {return "waveform"}
    }
    return "doc.text"
  }
  func icon(_ symbol:String) -> some View {
    Image(systemName:symbol).font(.title3).foregroundStyle(accent)
      .frame(width:46,height:46).background(accent.opacity(0.10),in:Circle()).accessibilityHidden(true)
  }
  @ViewBuilder var content: some View {
    if queue.busy { ProgressView("正在读取分享内容") }
    if !queue.failures.isEmpty {
      Text("有 \(queue.failures.count) 项无法读取，其他内容已保留。请检查文件权限和可用空间。").foregroundStyle(.red)
      Button("重试未读取的项目") { Task { await queue.retry() } }.disabled(queue.busy).frame(minHeight:44)
    }
    if !queue.files.isEmpty {
      DisclosureGroup(isExpanded:$expanded) {
        ForEach(queue.files,id:\.self) { url in
          HStack {
            Text(url.lastPathComponent).frame(maxWidth:.infinity,alignment:.leading)
            Button { queue.files.removeAll{$0 == url} } label: {
              Image(systemName:"minus.circle").frame(width:44,height:44)
            }.accessibilityLabel("移除 " + url.lastPathComponent)
          }
        }
      } label: {
        HStack(spacing:14) {
          icon(fileIcon(queue.files[0].lastPathComponent))
          VStack(alignment:.leading,spacing:5) {
            Text(queue.files.count == 1 ? queue.files[0].lastPathComponent : "\(queue.files.count) 个文件").foregroundStyle(Color.primary).font(.headline).lineLimit(2).truncationMode(.middle)
            Text(queue.files.count == 1 ? "查看待发送内容" : queue.files.prefix(2).map(\.lastPathComponent).joined(separator:"、")).font(.subheadline).foregroundStyle(detail).lineLimit(2).truncationMode(.middle)
          }
        }
      }.padding(16).background(accent.opacity(0.07),in:RoundedRectangle(cornerRadius:16))
    }
    #if !SHARE
    if queue.files.isEmpty && !queue.busy && idle && pendingRetry.isEmpty && !external {
      Button { picking=true } label: { Label("选择文件",systemImage:"plus.circle.fill").font(.headline).frame(minHeight:44) }
    } else if !external && !incoming && !queue.files.isEmpty {

      Button { picking=true } label:{Label("继续添加",systemImage:"plus")}.frame(minHeight:44)
    }
    else if s.phase=="ready" && queue.files.isEmpty && s.receiving==nil && s.sending==nil {
      Button("添加文件") { picking=true }.frame(minHeight:44)
    }
    #endif
    if !pendingRetry.isEmpty {
      Text("连接中断，\(pendingRetry.count) 项未确认传完。").foregroundStyle(detail)
      Button("放回待发送列表") { queue.restore() }.frame(minHeight:44)
      Button("忽略") { queue.pendingRetry=[] }.frame(minHeight:44)
    }
  }
  @ViewBuilder var devices: some View {
    if let error=s.dialError {
      Text(error).foregroundStyle(.red)
      if let peer=lastPeer,s.peers?.contains(where:{$0.id==peer.id})==true {
        Button("重新连接 "+peer.name) { session.call("connect",["peer":peer.id]) }.frame(minHeight:44)
      }
    }
    if session.bonjour.denied { Text("请在系统设置中允许 Portal 访问本地网络。").foregroundStyle(.red) }
    Group {
      HStack {
        Text("附近的设备").font(.title3.bold())
        Spacer()
        Button { session.bonjour.refresh() } label: {Image(systemName:"arrow.clockwise").frame(width:44,height:44)}.accessibilityLabel("重新查找设备")
      }
      if s.peers?.isEmpty != false {
        HStack {ProgressView().controlSize(.small); Text("正在查找设备…")}
        Text("请在另一台设备上打开 Portal，并连接同一 Wi-Fi。").foregroundStyle(detail)
      }
      ForEach(s.peers ?? []) { peer in
        Button {
          lastPeer=peer
          session.call("connect",["peer":peer.id])
        } label:{
          HStack(spacing:14) {
            icon(device(peer.name))
            Text(peer.name).font(.headline).foregroundStyle(.primary).multilineTextAlignment(.leading)
            Spacer()
            Image(systemName:"chevron.right").font(.subheadline.weight(.semibold)).foregroundStyle(detail)
          }.padding(.vertical,8).contentShape(Rectangle())
        }.buttonStyle(.plain)
        Divider()
      }
    }
  }
  func end(_ explicit:Bool=true) {
    if explicit { queue.cancelTransfer(); lastPeer=nil }
    session.call("end")
  }
  @ViewBuilder var connection: some View {
    HStack(spacing:14) {
      icon(device(s.peer ?? ""))
      Text(s.peer ?? lastPeer?.name ?? "附近设备").font(.title3.bold())
    }
    if s.phase == "pending" {
      Text("确认两台设备显示相同的四位数字。").foregroundStyle(detail)
      Text(s.code?.count == 4 ? s.code! : "····").font(.largeTitle.bold().monospacedDigit()).tracking(8)
        .frame(maxWidth:.infinity).padding(.vertical,22).background(accent.opacity(0.08),in:RoundedRectangle(cornerRadius:16))
        .accessibilityLabel((s.code ?? "").map(String.init).joined(separator:" "))
      if incoming {
        action("允许连接","checkmark") { session.call("approve") }.disabled(s.code?.count != 4)
      } else { Text("等待对方允许连接").foregroundStyle(detail) }
    } else if s.phase == "ready" {
      if let p=s.receiving ?? s.sending {
        ProgressView(value:min(p.bytes,max(1,p.size)),total:max(1,p.size)) {
          Text(p.name ?? "传输中")
        } currentValueLabel: {Text((p.bytes/max(1,p.size)).formatted(.percent)).monospacedDigit()}
      }
      ForEach(s.files ?? []) { file in
        Divider()
        if let path=file.saved {
          ShareLink(item:URL(fileURLWithPath:path)) {Label("已保存 · "+file.name,systemImage:"checkmark.circle").frame(minHeight:44)}
        } else if file.source == "remote" {
          Button {session.call("download",["file":file.id])} label:{
            Label("接收 · "+file.name,systemImage:"arrow.down.circle").frame(minHeight:44)
          }.disabled(s.receiving != nil)
        } else {
          Label((file.done == true ? "已传完 · " : "已共享 · ")+file.name,systemImage:file.done == true ? "checkmark.circle" : "arrow.up.circle")
        }
      }
      if !queue.files.isEmpty {
        action("发送 \(queue.files.count) 项","arrow.up") {
          confirmation=s.id; batch=queue.files; queue.confirm=true
        }.disabled(queue.busy || s.sending != nil)
      } else if s.files?.isEmpty != false {Text("等待对方共享文件").foregroundStyle(detail)}
    } else { ProgressView("等待设备响应") }
    if s.phase=="dialing" && !abandoned {
      Button("取消连接",role:.destructive){abandoned=true}.frame(minHeight:44)
    }
    if s.id != nil {
      Button(incoming ? "拒绝" : (s.sending != nil || s.receiving != nil ? "取消传输并断开" : "断开连接"),role:.destructive) {end()}.frame(minHeight:44)
    }
  }
  @ViewBuilder var invitation: some View {
    VStack(spacing:12) {
      if let invite=s.invite {
        QRImage(value:invite).id(invite).frame(maxWidth:252)
        Text("等待对方扫码").font(.title3.bold())
        Text("在另一台设备上用 Portal 扫描此码").font(.subheadline).foregroundStyle(detail).multilineTextAlignment(.center)
      } else {
        ProgressView().padding(.vertical,32)
        Text("正在准备二维码").font(.headline)
        Text("请检查 Wi-Fi 连接，并允许访问本地网络。").foregroundStyle(detail)
      }
      #if os(iOS) && !SHARE
      Button {
        guard DataScannerViewController.isSupported else { importingQR=true;return }
        Task {
          if await AVCaptureDevice.requestAccess(for:.video),DataScannerViewController.isAvailable {camera=true}
          else {session.message="相机不可用。可让对方扫码，或从图片识别二维码。"}
        }
      } label: {Label("扫一扫",systemImage:"qrcode.viewfinder").font(.headline).frame(minHeight:44)}
      .buttonStyle(.bordered)
      #endif
      #if !SHARE
      Button("从图片识别二维码") {importingQR=true}.frame(minHeight:44)
      #endif
    }.frame(maxWidth:.infinity).padding(.top,6)
  }
  var selector: some View {
    VStack(alignment:.leading,spacing:12) {
      Picker("连接方式",selection:$discover) {
        Text("扫码").tag(false)
        Text("发现").tag(true)
      }.pickerStyle(.segmented)
      .onChange(of:discover) { _,active in
        session.message=""
        session.setDiscovery(active)
      }
      if discover {devices} else {invitation}
    }
  }

  @ViewBuilder var sessionPanel: some View {
    if let phase=s.phase,phase != "idle" {connection} else {selector}
  }
  var body: some View {
    GeometryReader { proxy in
      ScrollView {
        VStack(alignment:.leading,spacing:16) {
          header
          Text(title).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
          if !session.message.isEmpty {
            Text(session.message).foregroundStyle(.red)
            Button("知道了"){session.message=""}.frame(minHeight:44)
          }
          if proxy.size.width >= 720 && !type.isAccessibilitySize && (idle || !queue.files.isEmpty) {
            HStack(alignment:.top,spacing:30) {
              VStack(alignment:.leading,spacing:14){content}.frame(maxWidth:.infinity,alignment:.leading)
              Divider()
              VStack(alignment:.leading,spacing:14){sessionPanel}.frame(maxWidth:.infinity,alignment:.leading)
            }
          } else if incoming || queue.files.isEmpty {
            sessionPanel
            content
          } else {
            content
            sessionPanel
          }
        }.padding(.horizontal,22).padding(.bottom,24).frame(maxWidth:930).frame(maxWidth:.infinity)
      }
    }
    .tint(accent)
    #if os(iOS) && !SHARE
    .sheet(isPresented:$camera) {
      NavigationStack {
        CameraReader { url in camera=false;session.call("scan",["url":url]) }
        .navigationTitle("扫描 Portal 二维码").navigationBarTitleDisplayMode(.inline)
        .toolbar {Button("取消"){camera=false}}
      }
    }
    #endif
    .fileImporter(isPresented:$importingQR,allowedContentTypes:[.image]) { result in
      guard case .success(let url)=result else{return}
      Task {
        let link=await Task.detached { () -> String? in
          let access=url.startAccessingSecurityScopedResource()
          defer {if access {url.stopAccessingSecurityScopedResource()}}
          let request=VNDetectBarcodesRequest()
          request.symbologies=[.qr]
          try? VNImageRequestHandler(url:url).perform([request])
          return request.results?.first?.payloadStringValue
        }.value
        if let link {session.call("scan",["url":link])}
        else {session.message="未找到二维码，请选择清晰的 Portal 码。"}
      }
    }
    .fileImporter(isPresented:$picking,allowedContentTypes:[.item],allowsMultipleSelection:true) { result in
      if case .success(let urls)=result { Task {await queue.load(urls.map{NSItemProvider(object:$0 as NSURL)})} }
    }
    .alert("发送给 "+(s.peer ?? "已连接设备")+"？",isPresented:$queue.confirm) {
      Button("取消",role:.cancel){batch=[]}
      Button("确认发送"){
        guard let id=confirmation,id==s.id,batch==queue.files else {return}
        let old=Set((s.files ?? []).map(\.id))
        if session.call("share",["id":id,"paths":batch.map(\.path)]) {
          let ids=(session.state.files ?? []).filter{!old.contains($0.id) && $0.source != "remote"}.map(\.id)
          queue.accepted(ids,files:batch)
        }
      }
    } message: {Text("对方将可以下载这 \(batch.count) 项内容。")}
    .task {
      #if PORTAL_PREVIEW
      if let demo=ProcessInfo.processInfo.environment["PORTAL_SCENE"], demo != "cold" {
        preview(demo)
        return
      }
      #endif
      let root=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("Portal")
      guard session.call("start",["root":root.path]) else{return}
      let inputs=context?.inputItems as? [NSExtensionItem] ?? []
      external = context != nil
      if !inputs.isEmpty { await queue.load(inputs.flatMap{$0.attachments ?? []}) }
      #if PORTAL_PREVIEW
      if ProcessInfo.processInfo.environment["PORTAL_SCENE"]=="cold" {
        external=true
        let file=FileManager.default.temporaryDirectory.appendingPathComponent("行程清单.txt")
        try? "相机、充电器".write(to:file,atomically:true,encoding:.utf8)
        await queue.load([NSItemProvider(object:file as NSURL), NSItemProvider(object:URL(string:"https://example.org")! as NSURL)])
      }
      #endif
      while !Task.isCancelled {
        session.call("view")
        if abandoned && s.outgoing==true && s.id != nil {end();abandoned=false}
        if s.phase=="idle" {abandoned=false}
        queue.observe(s)
        try? await Task.sleep(for:.milliseconds(500))
      }
    }
    .onDisappear { if !picking && !camera && !importingQR { session.setDiscovery(false); end(); queue.close() } }
  }
}

// Use Bonjour on Apple platforms so discovery does not require raw multicast access.
final class Bonjour: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  var denied=false
  func netServiceBrowser(_ browser: NetServiceBrowser, didNotSearch errorDict: [String : NSNumber]) {
    denied=[-72008,-65570].contains(errorDict[NetService.errorCode]?.intValue ?? 0)
  }
  func refresh() {
    denied=false
    browser.stop()
    resolving.values.forEach{$0.stop()}
    resolving.removeAll()
    peers.removeAll()
    browser.searchForServices(ofType:"_portal._tcp.",inDomain:"local.")
  }
  private let browser = NetServiceBrowser()
  private var published: NetService?
  private var instance: String?
  private var resolving: [String: NetService] = [:]
  private var peers: [String: [String: String]] = [:]
  var discovered: [[String: String]] { peers.values.filter { $0["id"] != instance } }
  override init() {
    super.init()
    browser.delegate = self
  }
  func stop() {
    browser.stop()
    published?.stop()
    published=nil
    instance=nil
    resolving.values.forEach{$0.stop()}
    resolving.removeAll()
    peers.removeAll()
  }
  func publish(_ state: Snapshot) {
    guard instance != state.instance else { return }
    published?.stop()
    published = nil
    instance = state.instance
    guard let id = instance, let port = state.port, let name = state.name else { return }
    let service = NetService(
      domain: "local.", type: "_portal._tcp.", name: name + "-" + id, port: port)
    let txt = ["name": name, "id": id, "v": "2"].mapValues { Data($0.utf8) }
    service.setTXTRecord(NetService.data(fromTXTRecord: txt))
    service.publish()
    published = service
  }
  func netServiceBrowser(
    _ browser: NetServiceBrowser, didFind service: NetService, moreComing: Bool
  ) {
    resolving[service.name] = service
    service.delegate = self
    service.resolve(withTimeout: 8)
  }
  func netServiceBrowser(
    _ browser: NetServiceBrowser, didRemove service: NetService, moreComing: Bool
  ) {
    resolving.removeValue(forKey: service.name)?.stop()
    peers.removeValue(forKey: service.name)
  }
  func netServiceDidResolveAddress(_ service: NetService) {
    guard resolving[service.name] === service, let record = service.txtRecordData() else { return }
    let txt = NetService.dictionary(fromTXTRecord: record).mapValues {
      String(decoding: $0, as: UTF8.self)
    }
    guard txt["v"] == "2", let name = txt["name"], let id = txt["id"] else { return }
    for address in service.addresses ?? [] where address.count >= MemoryLayout<sockaddr_in>.size {
      var addr = address.withUnsafeBytes { $0.loadUnaligned(as: sockaddr_in.self) }
      guard addr.sin_family == AF_INET else { continue }
      var host = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
      guard inet_ntop(AF_INET, &addr.sin_addr, &host, socklen_t(host.count)) != nil else {
        continue
      }
      peers[service.name] = [
        "name": name, "id": id, "address": String(cString: host) + ":" + String(service.port),
      ]
      return
    }
  }
  deinit {
    published?.stop()
    browser.stop()
  }
}

#if PORTAL_PREVIEW
extension PortalView {
  func preview(_ scene:String) {
    external = scene=="share" || scene=="partial"
    discover=external
    var sample=Snapshot()
    sample.name="Portal-78D2"
    sample.peers=[.init(id:"1",name:"书房的 Mac Studio"),.init(id:"2",name:"思远的 iPad Air"),.init(id:"3",name:"Pixel 9 Pro")]
    sample.phase="idle"
    sample.id="demo"
    let names=["周末徒步 · 日落.heic","沿途风景与营地路线修订稿.pdf","IMG_0842.mov"]
    if scene=="share" || scene=="partial" {
      queue.files=names.map{URL(fileURLWithPath:"/tmp/"+$0)}
    }
    if scene=="partial" {queue.files.append(URL(fileURLWithPath:"/tmp/长文件名测试_山间营地行程路线_交通与天气注意事项_给同行者的最终确认版_2026.pdf"));queue.failures=[NSItemProvider()];expanded=true}
    if scene=="pair" {sample.phase="pending";sample.code="4831";sample.peer="书房的 Mac Studio";sample.outgoing=false}
    if scene=="progress" {
      sample.phase="ready";sample.peer="书房的 Mac Studio"
      sample.receiving = .init(name:"IMG_0842.mov",bytes:637,size:1000)
      sample.files=[.init(id:"1",name:names[0],source:"remote",saved:"/tmp/a"),.init(id:"2",name:names[1],source:"remote",saved:"/tmp/b")]
    }
    session.state=sample
  }
}
#endif
struct QRImage: View {
  let value:String
  @State private var bitmap:CGImage?
  var body: some View {
    ZStack {
      Color.white
      if let bitmap {
        Image(decorative:bitmap,scale:1).interpolation(.none).resizable().scaledToFit().padding(20)
      }
    }.aspectRatio(1,contentMode:.fit)
      .clipShape(RoundedRectangle(cornerRadius:18))
      .overlay(RoundedRectangle(cornerRadius:18).stroke(Color.primary.opacity(0.12)))
      .accessibilityElement().accessibilityLabel("本机配对二维码，请另一台设备扫描")
      .task(id:value) {
        let generator=CIFilter.qrCodeGenerator()
        generator.message=Data(value.utf8)
        generator.correctionLevel="M"
        if let output=generator.outputImage {
          bitmap=CIContext().createCGImage(output,from:output.extent)
        }
      }
  }
}
#if os(iOS) && !SHARE
struct CameraReader:UIViewControllerRepresentable {
  var scanned:(String)->Void
  class Handler:NSObject,DataScannerViewControllerDelegate {
    var scanned:(String)->Void
    init(_ block:@escaping(String)->Void){scanned=block}
    func dataScanner(_ dataScanner:DataScannerViewController,didAdd addedItems:[RecognizedItem],allItems:[RecognizedItem]){
      for case .barcode(let code) in addedItems {
        if let value=code.payloadStringValue {
          dataScanner.stopScanning()
          scanned(value)
          return
        }
      }
    }
  }
  func makeCoordinator()->Handler {Handler(scanned)}
  func makeUIViewController(context:Context)->DataScannerViewController {
    let reader=DataScannerViewController(recognizedDataTypes:[.barcode(symbologies:[.qr])],recognizesMultipleItems:false)
    reader.delegate=context.coordinator
    try? reader.startScanning()
    return reader
  }
  func updateUIViewController(_ reader:DataScannerViewController,context:Context){}
}
#endif
