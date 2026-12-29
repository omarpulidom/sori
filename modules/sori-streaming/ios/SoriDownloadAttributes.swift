import ActivityKit

struct SoriDownloadAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let title: String
    let subtitle: String
    let progress: Double
    let ready: Int
    let total: Int
    let waiting: Bool
    let finished: Bool
  }
}

import AppIntents
import Foundation

@available(iOS 17.0, *)
struct StopRestoredDownloadIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Stop download"
  static var isDiscoverable: Bool { false }

  func perform() async throws -> some IntentResult {
    NotificationCenter.default.post(name: .stopRestoredDownload, object: nil)
    return .result()
  }
}

extension Notification.Name {
  static let stopRestoredDownload = Notification.Name("SoriStopRestoredDownload")
}
