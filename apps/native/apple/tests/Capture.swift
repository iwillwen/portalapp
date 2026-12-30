import SwiftUI
import AppKit

// Offscreen review of the macOS extension with fixtures, never included in the app.
@main struct Capture {
  @MainActor static func main() throws {
    _ = NSApplication.shared
    let host = NSHostingView(rootView: PortalView().frame(width:480,height:680).background(Color(nsColor:.windowBackgroundColor)))
    let window = NSWindow(contentRect:NSRect(x:0,y:0,width:480,height:680),styleMask:.borderless,backing:.buffered,defer:false)
    window.contentView = host
    window.appearance = NSAppearance(named:.aqua)
    RunLoop.current.run(until:Date().addingTimeInterval(1))
    host.layoutSubtreeIfNeeded()
    guard let bitmap=host.bitmapImageRepForCachingDisplay(in:host.bounds) else {throw CocoaError(.fileWriteUnknown)}
    host.cacheDisplay(in:host.bounds,to:bitmap)
    try bitmap.representation(using:.png,properties:[:])?.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
  }
}
