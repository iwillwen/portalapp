import SwiftUI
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
  @Published var failed = false
  @Published var confirm = false
  var closed = false
  let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  func close() {
    closed = true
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
        files.append(url)
      } catch { failed = true }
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
    var saved: String?
    var size: Int?
  }
  var name: String?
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
    let bytes: Double
    let size: Double
  }
  var sending: Progress?
  var receiving: Progress?
}

@MainActor final class Session: ObservableObject {
  let bonjour = Bonjour()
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
      bonjour.publish(value)
      state = value
      return true
    } catch {
      message = error.localizedDescription
      return false
    }
  }
}

struct PortalView: View {
  @StateObject var queue = Queue()
  @StateObject var session = Session()
  @State var picking = false
  @State var confirmation: String?
  var context: NSExtensionContext?
  var body: some View {
    let s = session.state
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text("Portal").font(.largeTitle.bold())
        Spacer()
        #if SHARE
          Button("关闭") {
            session.call("end")
            queue.close()
            context?.completeRequest(returningItems: nil)
          }
        #else
          Button("添加文件") { picking = true }
        #endif
      }
      Text([s.name, s.status].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(
        .secondary)
      if queue.busy { ProgressView("正在读取") }
      if queue.failed { Text("部分内容无法读取，请重新分享。").foregroundStyle(.red) }
      if !session.message.isEmpty { Button(session.message) { session.message = "" } }
      List {
        if !queue.files.isEmpty {
          Section("待发送 · \(queue.files.count)") {
            ForEach(queue.files, id: \.self) { url in
              HStack {
                Text(url.lastPathComponent)
                Spacer()
                Button("移除") { queue.files.removeAll { $0 == url } }.buttonStyle(.borderless)
              }
            }
          }
        }
        if s.phase == "idle" {
          Section("附近的设备") {
            if let error = s.dialError { Text(error).foregroundStyle(.red) }
            if s.peers?.isEmpty == true { Text("请在同一 Wi-Fi 打开 Portal 并允许本地网络访问") }
            ForEach(s.peers ?? []) { peer in
              Button(peer.name) { session.call("connect", ["peer": peer.id]) }
            }
          }
        } else {
          Section(s.peer ?? "连接设备") {
            if s.phase == "pending" {
              Text("核对验证码  " + (s.code ?? "")).font(.title2.monospacedDigit())
              if s.outgoing == true {
                Text("等待对方允许")
              } else if s.code?.count == 4 {
                Button("允许连接") { session.call("approve") }
              }
            } else if s.phase == "ready" {
              if let p = s.receiving ?? s.sending {
                ProgressView(value: p.bytes, total: max(1, p.size))
              }
              ForEach(s.files ?? []) { file in
                if let path = file.saved {
                  ShareLink(item: URL(fileURLWithPath: path)) { Text("已保存 · " + file.name) }
                } else if file.source == "remote" {
                  Button("接收 · " + file.name) { session.call("download", ["file": file.id]) }
                } else {
                  Text(file.name)
                }
              }
            } else {
              Text("正在连接…")
            }
            if s.id != nil { Button("断开", role: .destructive) { session.call("end") } }
          }
        }
      }
      if s.phase == "ready", !queue.files.isEmpty {
        Button("发送给 " + (s.peer ?? "已连接设备")) {
          confirmation = s.id
          queue.confirm = true
        }.buttonStyle(.borderedProminent).disabled(queue.busy)
      }
    }
    .padding()
    .fileImporter(
      isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true
    ) { result in
      do {
        let urls = try result.get()
        Task { await queue.load(urls.map { NSItemProvider(object: $0 as NSURL) }) }
      } catch { session.message = error.localizedDescription }
    }
    .alert("确认共享 \(queue.files.count) 项？", isPresented: $queue.confirm) {
      Button("取消", role: .cancel) { queue.finish(false) }
      Button("确认发送") {
        guard let id = confirmation, id == session.state.id else { return }
        if session.call("share", ["id": id, "paths": queue.files.map(\.path)]) {
          queue.finish(true)
        }
      }
    }
    .task {
      let root = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Portal")
      guard session.call("start", ["root": root.path]) else { return }
      let inputs = context?.inputItems as? [NSExtensionItem] ?? []
      await queue.load(inputs.flatMap { $0.attachments ?? [] })
      while !Task.isCancelled {
        session.call("view")
        try? await Task.sleep(for: .milliseconds(500))
      }
    }
    .onDisappear {
      session.call("end")
      queue.close()
    }
  }
}

// Use Bonjour on Apple platforms so discovery does not require raw multicast access.
final class Bonjour: NSObject, NetServiceBrowserDelegate, NetServiceDelegate {
  private let browser = NetServiceBrowser()
  private var published: NetService?
  private var instance: String?
  private var resolving: [String: NetService] = [:]
  private var peers: [String: [String: String]] = [:]
  var discovered: [[String: String]] { peers.values.filter { $0["id"] != instance } }
  override init() {
    super.init()
    browser.delegate = self
    browser.searchForServices(ofType: "_portal._tcp.", inDomain: "local.")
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
