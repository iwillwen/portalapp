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
    var failed: Bool?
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
  var downloading: Bool?
  var receiving: Progress?
}

@MainActor final class Session: ObservableObject {
  let bonjour = Bonjour()
  var looking=false
  func setDiscovery(_ enabled:Bool) {
    looking=enabled
    if enabled {bonjour.refresh()} else {bonjour.stop()}
  }
  private var seen = [String:Date]()
  @Published var state = Snapshot() {
    didSet {
      if oldValue.id != state.id || state.phase != "ready" { seen.removeAll() }
      for file in state.files ?? [] where seen[file.id] == nil { seen[file.id] = Date() }
    }
  }
  func time(_ id:String) -> String {
    (seen[id] ?? Date()).formatted(date:.omitted,time:.shortened)
  }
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
      #if os(iOS) && !SHARE
      if (op=="start" || op=="rename"),let name=value.name {SharedName.write(name)}
      #endif
      if looking {bonjour.publish(value)}
      state = value
      return true
    } catch {
      message = error.localizedDescription
      return false
    }
  }
}

private struct PairingDigits: View {
  let code:String
  @Environment(\.colorScheme) var scheme
  func color(_ light:Int,_ dark:Int) -> Color {
    let rgb = scheme == .dark ? dark : light
    return Color(red:Double(rgb >> 16)/255,green:Double((rgb >> 8)&255)/255,blue:Double(rgb&255)/255)
  }
  var body: some View {
    let digits = Array(code.count == 4 ? code : "····")
    HStack(spacing:10) {
      ForEach(0..<4,id: \.self) { i in
        Text(String(digits[i])).font(.system(size:34,weight:.bold).monospacedDigit())
          .foregroundStyle(i<2 ? color(0x00588e,0x80caff) : color(0xa34600,0xffb869))
          .frame(maxWidth:54,minHeight:68)
          .background(i<2 ? color(0xe4f5fc,0x183648) : color(0xfff0e0,0x432b17),in:RoundedRectangle(cornerRadius:14))
      }
    }.frame(maxWidth:.infinity).padding(.vertical,8)
      .accessibilityElement(children:.ignore)
      .accessibilityLabel(tr("连接码 ") + digits.map(String.init).joined(separator:" "))
  }
}

#if os(iOS)
import Security
// The host and its share extension use the same first keychain group.
private enum SharedName {
  static var query:[String:Any] {
    [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"link.portalapp.display",
     kSecAttrAccount as String:"device-name"]
  }
  static func write(_ name:String,account:String="device-name") {
    let data = Data(name.utf8)
    var key = query
    key[kSecAttrAccount as String] = account
    if SecItemUpdate(key as CFDictionary,[kSecValueData as String:data] as CFDictionary) == errSecItemNotFound {
      key[kSecValueData as String] = data
      key[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
      SecItemAdd(key as CFDictionary,nil)
    }
  }
  static func read(account:String="device-name") -> String? {
    var key = query
    key[kSecAttrAccount as String] = account
    key[kSecReturnData as String] = true
    var result:CFTypeRef?
    guard SecItemCopyMatching(key as CFDictionary,&result) == errSecSuccess,let data=result as? Data else {return nil}
    return String(data:data,encoding:.utf8)
  }
}
#endif

private final class PortalLanguage: ObservableObject {
  static let shared = PortalLanguage()
  static let choices = ["system","zh-CN","zh-TW","en"]
  static let names = ["跟随系统","简体中文","繁體中文","English"]
  let catalog: [String:[String]]
  @Published var selection: String {
    didSet {
      #if os(iOS)
      SharedName.write(selection,account:"language")
      #else
      try? selection.write(to:Self.file,atomically:true,encoding:.utf8)
      #endif
    }
  }
  static var file: URL {FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("portal-language")}
  init() {
    #if os(iOS)
    selection = SharedName.read(account:"language") ?? "system"
    #else
    selection = (try? String(contentsOf:Self.file,encoding:.utf8)) ?? "system"
    #endif
    catalog = Bundle.main.url(forResource:"portal-strings",withExtension:"json").flatMap {
      try? JSONDecoder().decode([String:[String]].self,from:Data(contentsOf:$0))
    } ?? [:]
  }
  func text(_ key:String)->String {
    let l = selection=="system" ? (Locale.preferredLanguages.first ?? "en") : selection
    let index = !l.hasPrefix("zh") ? 0 : (["Hant","TW","HK","MO"].contains(where:{l.contains($0)}) ? 1 : 2)
    guard let items=catalog[key],items.indices.contains(index) else {return key}
    return items[index]
  }
}
private func tr(_ key:String)->String {PortalLanguage.shared.text(key)}

private struct PreferencesPanel: View {
  @ObservedObject private var language = PortalLanguage.shared
  @ObservedObject var session:Session
  @ObservedObject var queue:Queue
  @Environment(\.dismiss) private var dismiss
  @State private var suffix=""
  @State private var edit=false
  @FocusState private var focus:Bool
  @State private var cleared=false
  @State private var confirmClear=false
  @Environment(\.accessibilityReduceMotion) private var reduced
  private var valid:Bool {
    suffix.range(of:"^[a-zA-Z0-9]([a-zA-Z0-9-]{0,30}[a-zA-Z0-9])?$",options:.regularExpression) != nil
  }
  private var version:String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }
  private func save(_ value:String) {
    if session.call("rename",["suffix":value]) { edit=false }
  }
  var body:some View {
    NavigationStack {
      ScrollView {
        VStack(spacing:0) {
          Image("rings").resizable().scaledToFit().frame(width:76,height:76).padding(.top,28)
          if edit {
            HStack(spacing:0) {
              Text("Portal-").foregroundStyle(.secondary)
              TextField(tr("本机名称"),text:$suffix).autocorrectionDisabled().focused($focus)
                .submitLabel(.done).onSubmit { if valid {save(suffix)} }
              Button { suffix="" } label:{Image(systemName:"xmark.circle.fill")}.accessibilityLabel(tr("清空"))
            }.padding(14).background(.quaternary,in:RoundedRectangle(cornerRadius:14)).padding(.top,16)
              .onAppear {focus=true}
            if !valid {Text(tr("限 1–32 位英文字母、数字或中间连字符")).font(.footnote).foregroundStyle(.red)}
            HStack {
              Button(tr("恢复默认")){save("")}
              Spacer()
              Button(tr("取消")){edit=false}
              Button(tr("保存")){save(suffix)}.disabled(!valid).bold().padding(.leading,12)
            }.frame(minHeight:48).padding(.bottom,16)
          } else {
            Button { suffix=String((session.state.name ?? "").dropFirst(7));edit=true } label: {
              VStack(spacing:0) {
                Text(session.state.name ?? "Portal").font(.title2.bold()).foregroundStyle(.primary)
                  .multilineTextAlignment(.center).padding(.top,16)
                Label(tr("编辑设备名称"),systemImage:"pencil").frame(minHeight:44).foregroundStyle(Color.accentColor)
              }.frame(maxWidth:.infinity).contentShape(Rectangle())
            }.buttonStyle(.plain).padding(.bottom,24)
          }
          Divider().padding(.bottom,10)
          NavigationLink {
            List(PortalLanguage.choices.indices,id:\.self) { index in
              Button {
                language.selection=PortalLanguage.choices[index]
              } label: {
                HStack {
                  Text(tr(PortalLanguage.names[index]))
                  Spacer()
                  if language.selection == PortalLanguage.choices[index] {Image(systemName:"checkmark")}
                }.contentShape(Rectangle())
              }.buttonStyle(.plain)
            }.navigationTitle(tr("语言"))
          } label: { row(tr("语言"),"globe") }
          NavigationLink {
            ScrollView {
              Text(verbatim:tr("POLICY")).frame(maxWidth:.infinity,alignment:.leading).padding()
            }.navigationTitle(tr("隐私与权限"))
          } label: { row(tr("隐私与权限"),"checkmark.shield") }
          NavigationLink {
            VStack(alignment:.leading,spacing:18) {
              Text(tr("断开后自动清空本次传输列表。清理只会移除闲置的发送缓存，保留待发送和已接收的文件。"))
              Button(cleared ? tr("已清理") : tr("清理发送缓存")) {confirmClear=true}
                .disabled(queue.busy || cleared)
                .confirmationDialog(tr("清理发送缓存？"),isPresented:$confirmClear,titleVisibility:.visible) {
                  Button(tr("清理"),role:.destructive) {
                let fm = FileManager.default
                let keep = Set((queue.files+queue.pendingRetry).map{$0.deletingLastPathComponent().standardizedFileURL.path})
                do {
                  if fm.fileExists(atPath:queue.root.path) {
                    for url in try fm.contentsOfDirectory(at:queue.root,includingPropertiesForKeys:nil)
                      where !keep.contains(url.standardizedFileURL.path) {try fm.removeItem(at:url)}
                  }
                  cleared=true
                } catch {session.message=error.localizedDescription}
                  }
                  Button(tr("取消"),role:.cancel){}
                } message: {Text(tr("待发送和已接收的文件都会保留。"))}
            }.padding().navigationTitle(tr("传输记录"))
          } label: { row(tr("传输记录"),"clock.arrow.circlepath") }
          Divider().padding(.vertical,10)
          NavigationLink {
            VStack(spacing:16) {
              Image("rings").resizable().scaledToFit().frame(width:76,height:76)
              Text("Portal "+version).font(.title2.bold())
              Text(tr("在设备间直接传输文件。"))
            }.navigationTitle(tr("关于 Portal"))
          } label: { row(tr("关于 Portal"),"info.circle",version) }
        }.padding(.horizontal,22).animation(reduced ? nil : .easeInOut(duration:0.16),value:edit)
      }
      .navigationTitle(tr("设置"))
      #if os(iOS)
      .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar { ToolbarItem(placement:.cancellationAction) {Button {if edit {edit=false} else {dismiss()}} label:{Image(systemName:"chevron.left")}.accessibilityLabel(tr("返回"))} }
    }
    #if os(macOS)
    .frame(minWidth:400,minHeight:550)
    #endif
    .onChange(of:session.state.phase) { _,phase in if phase != "idle" {dismiss()} }
  }
  func row(_ title:String,_ icon:String,_ value:String="")->some View {
    HStack(spacing:14) {
      Image(systemName:icon).frame(width:24)
      Text(title)
      Spacer()
      Text(value).foregroundStyle(.secondary)
      Image(systemName:"chevron.right").foregroundStyle(.tertiary)
    }.foregroundStyle(.primary).frame(minHeight:62).contentShape(Rectangle())
  }
}

struct PortalView: View {
  @ObservedObject private var language = PortalLanguage.shared
  @State private var preferences=false
  @Environment(\.accessibilityReduceMotion) private var reduced
  @StateObject var queue = Queue()
  @StateObject var session = Session()
  @State var discover = false
  @State var camera = false
  @State var importingQR = false
  @State var abandoned = false
  @State var external = false
  @State var picking = false
  @State var expanded = false
  var pendingRetry:[URL] {queue.pendingRetry}
  @State var lastPeer: Snapshot.Entry?
  @Environment(\.dynamicTypeSize) var type
  @Environment(\.colorScheme) var scheme
  var context: NSExtensionContext?
  var s: Snapshot { session.state }
  var accent: Color { scheme == .dark ? Color(red:0.37,green:0.77,blue:1) : Color(red:0.03,green:0.39,blue:0.91) }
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
  var local: String { s.name ?? tr("正在启动") }
  var incoming: Bool { s.phase == "pending" && s.outgoing != true }
  var title: String {
    switch s.phase {
    case "dialing": return abandoned ? tr("正在取消") : tr("正在连接")
    case "pending": return incoming ? tr("收到连接请求") : tr("核对连接码")
    case "ready":
      if s.receiving != nil { return tr("正在接收") }
      if s.sending != nil { return tr("正在发送") }
      if !(s.files ?? []).isEmpty { return tr("传输文件") }
      return tr("已连接")
    default: return queue.files.isEmpty ? tr("发送与接收") : tr("待发送")
    }
  }
  var header: some View {
    HStack(spacing:8) {
      Image("mark").resizable().scaledToFit().frame(width:136,height:32).accessibilityLabel("Portal")
      Spacer()
      #if SHARE
      Button(tr("关闭")) { session.call("end"); queue.close(); context?.completeRequest(returningItems:nil) }.frame(minHeight:44)
      #else
      if idle {
        Button { preferences=true } label:{Image(systemName:"gearshape").font(.title2).foregroundStyle(.primary).frame(width:46,height:46)}
          .accessibilityLabel(tr("设置")).buttonStyle(.plain)
      }
      if s.phase == "ready" { Button(tr("断开")) { end() }.foregroundStyle(detail).frame(minHeight:44) }
      #endif
    }.padding(.vertical,8)
  }
  func action(_ label:String,_ symbol:String, _ run:@escaping ()->Void) -> some View {
    Button(action:run) {
      Label(label,systemImage:symbol).font(.headline).frame(maxWidth:.infinity,minHeight:44)
    }.buttonStyle(.borderedProminent).controlSize(.regular).tint(Color(red:0.03,green:0.39,blue:0.91))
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
    if queue.busy { ProgressView(tr("正在读取分享内容")) }
    if !queue.failures.isEmpty {
      Text(tr("无法读取部分项目，请检查权限和空间。")).foregroundStyle(.red)
      Button(tr("重试未读取的项目")) { Task { await queue.retry() } }.disabled(queue.busy).frame(minHeight:44)
    }
    if !queue.files.isEmpty && s.phase != "ready" {
      DisclosureGroup(isExpanded:$expanded) {
        ForEach(queue.files,id:\.self) { url in
          HStack {
            Text(url.lastPathComponent).frame(maxWidth:.infinity,alignment:.leading)
            Button { queue.files.removeAll{$0 == url} } label: {
              Image(systemName:"minus.circle").frame(width:44,height:44)
            }.accessibilityLabel(tr("移除 ") + url.lastPathComponent)
          }
        }
      } label: {
        HStack(spacing:14) {
          icon(fileIcon(queue.files[0].lastPathComponent))
          VStack(alignment:.leading,spacing:5) {
            Text(queue.files.count == 1 ? queue.files[0].lastPathComponent : "\(queue.files.count) "+tr("个文件")).foregroundStyle(Color.primary).font(.headline).lineLimit(2).truncationMode(.middle)
            Text(queue.files.count == 1 ? tr("查看待发送内容") : queue.files.prefix(2).map(\.lastPathComponent).joined(separator:"、")).font(.subheadline).foregroundStyle(detail).lineLimit(2).truncationMode(.middle)
          }
        }
      }.padding(.vertical,4)
    }
    #if !SHARE
    if queue.files.isEmpty && !queue.busy && idle && pendingRetry.isEmpty && !external {
      Button { picking=true } label: { Label(tr("添加文件"),systemImage:"plus.circle").font(.headline).frame(maxWidth:.infinity,minHeight:44) }
    } else if !external && idle && !queue.files.isEmpty {

      Button { picking=true } label:{Label(tr("继续添加"),systemImage:"plus")}.frame(minHeight:44)
    }
    #endif
    if !pendingRetry.isEmpty {
      Text(tr("连接中断")+" · \(pendingRetry.count) "+tr("项未确认传完。")).foregroundStyle(detail)
      Button(tr("放回待发送列表")) { queue.restore() }.frame(minHeight:44)
      Button(tr("忽略")) { queue.pendingRetry=[] }.frame(minHeight:44)
    }
  }
  @ViewBuilder var devices: some View {
    if let error=s.dialError {
      Text(tr(error)).foregroundStyle(.red)
      if let peer=lastPeer,s.peers?.contains(where:{$0.id==peer.id})==true {
        Button(tr("重新连接 ")+peer.name) { session.call("connect",["peer":peer.id]) }.frame(minHeight:44)
      }
    }
    if session.bonjour.denied { Text(tr("请在系统设置中允许 Portal 访问本地网络。")).foregroundStyle(.red) }
    Group {
      HStack {
        Text(tr("附近的设备")).font(.title3.bold())
        Spacer()
        Button { session.bonjour.refresh() } label: {Image(systemName:"arrow.clockwise").frame(width:44,height:44)}.accessibilityLabel(tr("重新查找设备"))
      }
      if s.peers?.isEmpty != false {
        HStack {ProgressView().controlSize(.small); Text(tr("正在查找设备…"))}
        Text(tr("请在另一台设备上打开 Portal，并连接同一 Wi-Fi。")).foregroundStyle(detail)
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
  var offered: [Snapshot.Entry] {
    (s.files ?? []).filter { $0.source == "remote" && $0.saved == nil }
  }
  func fileRow(_ name:String, _ size:Int?, _ info:String? = nil) -> some View {
    let symbol=fileIcon(name)
    let tint:Color = symbol == "photo" ? .teal : symbol == "film" ? .indigo : .orange
    return HStack(spacing:14) {
      Image(systemName:symbol).font(.title2).foregroundStyle(tint)
        .frame(width:48,height:52).background(tint.opacity(0.12),in:RoundedRectangle(cornerRadius:13))
      VStack(alignment:.leading,spacing:5) {
        Text(name).lineLimit(2).truncationMode(.middle).font(.body.weight(.medium))
        if size != nil || info != nil {
          Text([info,size.map { ByteCountFormatter.string(fromByteCount:Int64($0),countStyle:.file) }].compactMap{$0}.joined(separator:" · "))
            .font(.footnote).foregroundStyle(detail)
        }
      }
      Spacer()
    }
  }
  @ViewBuilder var connection: some View {
    if s.phase == "ready" && (!queue.files.isEmpty || !offered.isEmpty) {
      Text(queue.files.isEmpty ? tr("收到文件") : tr("待发送")).font(.largeTitle.bold())
    }
    HStack(spacing:14) {
      Image(systemName:device(s.peer ?? "")).font(.title).foregroundStyle(accent)
      VStack(alignment:.leading,spacing:6) {
        Text(s.peer ?? lastPeer?.name ?? tr("附近设备")).font(.headline)
        if s.phase == "ready" {
          HStack { Circle().fill(.green).frame(width:8,height:8); Text(tr("已连接")).font(.subheadline).foregroundStyle(detail) }
        }
      }
      Spacer()
    }.padding(18).background(accent.opacity(0.08),in:RoundedRectangle(cornerRadius:20))
    if s.phase == "pending" {
      Text(tr("确认两台设备显示相同的四位数字。")).foregroundStyle(detail)
      PairingDigits(code:s.code ?? "")
      if incoming {
        action(tr("允许连接"),"checkmark") { session.call("approve") }.disabled(s.code?.count != 4)
      } else { Text(tr("等待对方允许连接")).foregroundStyle(detail) }
    } else if s.phase == "ready" {
      if let p=s.receiving ?? s.sending {
        ProgressView(value:min(p.bytes,max(1,p.size)),total:max(1,p.size)) {
          Text(p.name ?? tr("传输中"))
        } currentValueLabel: {Text((p.bytes/max(1,p.size)).formatted(.percent)).monospacedDigit()}
      }
      if !offered.isEmpty {
        HStack {
          Text("\(offered.count) "+tr("个文件")).font(.headline)
          Spacer()
          Text(ByteCountFormatter.string(fromByteCount:offered.reduce(0){$0 + Int64($1.size ?? 0)},countStyle:.file)).foregroundStyle(detail)
        }.padding(.top,12)
      }
      #if !SHARE
      if s.files?.isEmpty == false || !queue.files.isEmpty {
        if queue.files.isEmpty && offered.isEmpty {
          action(tr("添加文件"),"plus.circle.fill") { picking=true }
        } else {
          Button {picking=true} label:{ Label(tr("添加文件"),systemImage:"plus.circle").frame(minHeight:44) }
        }
      }
      #endif
      if s.files?.isEmpty == false { Text(tr("本次传输")).font(.headline).padding(.top,8) }
      ForEach(s.files ?? []) { file in
        let remote = file.source == "remote" || file.saved != nil
        let status = remote ? (file.saved != nil ? tr("接收 · 已保存") : file.failed == true ? tr("接收失败") : tr("接收 · 待接收")) : (file.done == true ? tr("发送 · 已传完") : tr("发送 · 已共享"))
        HStack {
          fileRow(file.name,file.size,status+" · "+session.time(file.id))
          if let path=file.saved {
            ShareLink(item:URL(fileURLWithPath:path)) {
              Image(systemName:"square.and.arrow.up").frame(width:44,height:44)
            }.accessibilityLabel(tr("分享 ")+file.name)
          } else if remote {
            Button {session.call("download",["file":file.id])} label:{
              Image(systemName:file.failed == true ? "arrow.clockwise.circle" : "arrow.down.circle").font(.title2).frame(width:44,height:44)
            }.accessibilityLabel((file.failed == true ? tr("重试接收 ") : tr("接收 "))+file.name).disabled(s.downloading == true)
          }
        }
      }
      if !offered.isEmpty {
        let requested = offered.map(\.id)
        let target = s.id
        action(tr("全部接收"),"arrow.down.circle") {
          guard let id=target,id==session.state.id else {return}
          session.call("downloadAll",["id":id,"files":requested])
        }.disabled(s.downloading == true).padding(.top,20)
      }
      if !queue.files.isEmpty {
        Text("\(queue.files.count) "+tr("个文件")).font(.headline).padding(.top,12)
        ForEach(queue.files,id:\.self) { url in
          HStack {
            fileRow(url.lastPathComponent,try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize)
            Button { queue.files.removeAll{$0 == url} } label: {
              Image(systemName:"minus.circle").font(.title2).frame(width:44,height:44)
            }.foregroundStyle(detail).accessibilityLabel(tr("移除 ")+url.lastPathComponent)
          }
        }
        let batch = queue.files
        let target = s.id
        action(tr("发送")+" \(batch.count) "+tr("项给")+" " + (s.peer ?? tr("已连接设备")),"arrow.up") {
          guard let id=target,id==session.state.id,batch==queue.files else {return}
          let old=Set((s.files ?? []).map(\.id))
          if session.call("share",["id":id,"paths":batch.map(\.path)]) {
            let ids=(session.state.files ?? []).filter{!old.contains($0.id) && $0.source != "remote"}.map(\.id)
            queue.accepted(ids,files:batch)
          }
        }.disabled(queue.busy || s.sending != nil)
      } else if s.files?.isEmpty != false {
        VStack(spacing:14) {
          Image(systemName:"arrow.up.arrow.down").font(.system(size:42,weight:.medium)).foregroundStyle(accent)
            .frame(width:112,height:112).background(accent.opacity(0.08),in:Circle())
            .padding(20).background(accent.opacity(0.04),in:Circle()).padding(.bottom,20)
          Text(tr("可以互传文件了")).font(.title2.bold())
          Text(tr("对方发来的文件会显示在这里")).foregroundStyle(detail)
        }.frame(maxWidth:.infinity).padding(.vertical,62)
        #if !SHARE
        action(tr("添加文件"),"plus.circle.fill") {picking=true}
        #endif
      }
    } else { ProgressView(tr("等待设备响应")) }
    if s.phase=="dialing" && !abandoned {
      Button(tr("取消连接"),role:.destructive){abandoned=true}.frame(minHeight:44)
    }
    if s.id != nil && (s.phase != "ready" || context != nil) {
      Button(incoming ? tr("拒绝") : (s.sending != nil || s.receiving != nil ? tr("取消传输并断开") : tr("断开连接")),role:.destructive) {end()}.frame(minHeight:44)
    }
  }
  @ViewBuilder var invitation: some View {
    VStack(spacing:12) {
      if let invite=s.invite {
        Text(local).font(.title.bold()).padding(.top,12)
        Text(tr("等待对方扫码")).font(.body).foregroundStyle(detail)
        QRImage(value:invite).id(invite).frame(maxWidth:288)
      } else {
        ProgressView().padding(.vertical,32)
        Text(tr("正在准备二维码")).font(.headline)
        Text(tr("请检查 Wi-Fi 连接，并允许访问本地网络。")).foregroundStyle(detail)
      }
      #if !SHARE
      Button {importingQR=true} label: {Label(tr("从图片识别"),systemImage:"photo").frame(minHeight:44)}
      #endif
      #if os(iOS) && !SHARE
      Button {
        guard DataScannerViewController.isSupported else { importingQR=true;return }
        Task {
          if await AVCaptureDevice.requestAccess(for:.video),DataScannerViewController.isAvailable {camera=true}
          else {session.message=tr("相机不可用。可让对方扫码，或从图片识别二维码。")}
        }
      } label: {Label(tr("扫一扫"),systemImage:"qrcode.viewfinder").font(.headline).frame(maxWidth:.infinity,minHeight:40)}
      .buttonStyle(.borderedProminent)
      #endif

    }.frame(maxWidth:.infinity).padding(.top,6)
  }
  var selector: some View {
    VStack(alignment:.leading,spacing:12) {
      Picker(tr("连接方式"),selection:$discover) {
        Label(tr("扫码"),systemImage:"qrcode.viewfinder").tag(false)
        Label(tr("发现"),systemImage:"antenna.radiowaves.left.and.right").tag(true)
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
          if !idle && s.phase != "ready" {Text(title).font(.title.bold()).accessibilityAddTraits(.isHeader)}
          if !session.message.isEmpty {
            Text(tr(session.message)).foregroundStyle(.red)
            Button(tr("知道了")){session.message=""}.frame(minHeight:44)
          }
          if proxy.size.width >= 720 && !type.isAccessibilitySize && (idle || !queue.files.isEmpty) {
            HStack(alignment:.top,spacing:30) {
              VStack(alignment:.leading,spacing:14){content}.frame(maxWidth:.infinity,alignment:.leading)
              Divider()
              VStack(alignment:.leading,spacing:14){sessionPanel}.frame(maxWidth:.infinity,alignment:.leading)
            }
          } else if incoming || queue.files.isEmpty || s.phase == "ready" {
            sessionPanel
            content
          } else {
            content
            sessionPanel
          }
        }.padding(.horizontal,22).padding(.bottom,24).frame(maxWidth:930).frame(maxWidth:.infinity)
      }
    }
    .animation(reduced ? nil : .easeInOut(duration:0.17),value:discover)
    .animation(reduced ? nil : .easeInOut(duration:0.2),value:s.phase)
    .tint(accent)
    .sheet(isPresented:$preferences){PreferencesPanel(session:session,queue:queue)}
    #if os(iOS) && !SHARE
    .sheet(isPresented:$camera) {
      NavigationStack {
        CameraReader { url in camera=false;session.call("scan",["url":url]) }
        .navigationTitle(tr("扫描 Portal 二维码")).navigationBarTitleDisplayMode(.inline)
        .toolbar {Button(tr("取消")){camera=false}}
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
        else {session.message=tr("未找到二维码，请选择清晰的 Portal 码。")}
      }
    }
    .fileImporter(isPresented:$picking,allowedContentTypes:[.item],allowsMultipleSelection:true) { result in
      if case .success(let urls)=result { Task {await queue.load(urls.map{NSItemProvider(object:$0 as NSURL)})} }
    }
    .task {
      #if PORTAL_PREVIEW
      if let demo=ProcessInfo.processInfo.environment["PORTAL_SCENE"], demo != "cold" {
        preview(demo)
        return
      }
      #endif
      let root=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("Portal")
      guard session.call("start",["root":root.path]) else{return}
      #if os(iOS) && SHARE
      if let name=SharedName.read(),name.hasPrefix("Portal-"),name != session.state.name {
        session.call("rename",["suffix":String(name.dropFirst(7))])
      }
      #endif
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
    if scene=="linked" {sample.phase="ready";sample.peer="书房的 Mac Studio"}
    if scene=="ready" || scene=="receive" {
      sample.phase="ready";sample.peer="书房的 Mac Studio"
      if scene=="ready" {queue.files=names.map{URL(fileURLWithPath:"/tmp/"+$0)}}
      else {sample.files=names.enumerated().map{.init(id:$0.element,name:$0.element,source:"remote",size:[4200000,1600000,18800000][$0.offset])}}
    }
    if scene=="progress" {
      sample.phase="ready";sample.peer="书房的 Mac Studio"
      sample.receiving = .init(name:"IMG_0842.mov",bytes:637,size:1000)
      sample.files=[.init(id:"1",name:names[0],source:"remote",saved:"/tmp/a",size:4200000),.init(id:"2",name:names[1],source:"remote",saved:"/tmp/b",size:1600000)]
    }
    session.state=sample
    if scene=="settings" {preferences=true}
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
      .overlay { Image("rings").resizable().scaledToFit().frame(width:29,height:29).padding(3).background(.white,in:RoundedRectangle(cornerRadius:8)) }
      .accessibilityElement().accessibilityLabel(tr("本机配对二维码，请另一台设备扫描"))
      .task(id:value) {
        let generator=CIFilter.qrCodeGenerator()
        generator.message=Data(value.utf8)
        generator.correctionLevel="H"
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
