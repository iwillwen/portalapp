import Foundation

// Accept test commands on stdin while the main run loop services Bonjour.
@main struct Probe {
  @MainActor static func main() async throws {
    let session = Session()
    while let line = await Task.detached(operation: { readLine() }).value {
      var fields = try JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
      let op = fields.removeValue(forKey: "op") as! String
      if op == "discover" { session.setDiscovery(fields["enabled"] as? Bool == true) }
      guard session.call(op, fields), session.message.isEmpty else {
        throw NSError(domain: session.message, code: 1)
      }
      let reply = try JSONEncoder().encode(session.state)
      print(String(decoding: reply, as: UTF8.self))
      fflush(stdout)
    }
  }
}
