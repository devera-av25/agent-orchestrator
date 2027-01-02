import CoreGraphics
import Foundation

let pid = Int(CommandLine.arguments[1])!
for _ in 0..<45 {
    let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] ?? []
    for window in windows {
        guard window[kCGWindowOwnerPID as String] as? Int == pid,
              window[kCGWindowLayer as String] as? Int == 0,
              let bounds = window[kCGWindowBounds as String] as? [String: Any],
              let width = bounds["Width"] as? NSNumber, width.intValue >= 400,
              let height = bounds["Height"] as? NSNumber, height.intValue >= 300 else { continue }
        exit(0)
    }
    sleep(1)
}
print("No visible desktop window for the packaged process")
exit(1)
