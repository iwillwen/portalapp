import Foundation
import Vision

let request = VNDetectBarcodesRequest()
request.symbologies = [.qr]
try VNImageRequestHandler(url: URL(fileURLWithPath:CommandLine.arguments[1])).perform([request])
guard let link = request.results?.first?.payloadStringValue,link.hasPrefix("https://portalapp.link/s/") else {exit(1)}
// Used only as a pipe into the local scan command. Never log a live invitation.
FileHandle.standardOutput.write(Data(link.utf8))
