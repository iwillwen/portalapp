import Foundation
import UniformTypeIdentifiers

@main struct QueueSmoke {
  @MainActor static func main() async throws {
    let queue = Queue()
    defer { queue.close() }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString + ".bin")
    defer { try? FileManager.default.removeItem(at: file) }
    let bytes = Data(repeating: 42, count: 8_000_001)
    try bytes.write(to: file)
    let text = "你好 Portal"
    let link = URL(string: "https://example.org/path")!
    let png = try Data(contentsOf: URL(fileURLWithPath: "../../web/assets/portal-192.png"))
    let image = NSItemProvider(item: png as NSData, typeIdentifier: UTType.png.identifier)
    await queue.load([
      image,
      NSItemProvider(object: text as NSString),
      NSItemProvider(object: link as NSURL),
      NSItemProvider(object: file as NSURL),
      NSItemProvider(object: file as NSURL),
    ])
    guard queue.files.count == 5, !queue.failed else { throw CocoaError(.fileReadUnknown) }
    let contents = try queue.files.map { try Data(contentsOf: $0) }
    precondition(contents == [png, Data(text.utf8), Data(link.absoluteString.utf8), bytes, bytes])
    precondition(Set(queue.files).count == 5)
    queue.finish(false)
    precondition(queue.files.count == 5)
    queue.finish(true)
    precondition(queue.files.isEmpty)
    queue.close()
    precondition(!FileManager.default.fileExists(atPath: queue.root.path))
    print("PASS PNG, text, link, duplicate files, cancel, confirm once, cleanup")
  }
}
