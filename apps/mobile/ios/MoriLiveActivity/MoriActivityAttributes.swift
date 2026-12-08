import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct MoriActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let phase: Phase
    let updatedAt: Int
    var title: String? = nil
    var preview: String? = nil

    enum Phase: String, Codable {
      case running, waiting, completed, interrupted
    }
  }

  let threadId: String
  let desktopId: String
  let language: String
  let startedAt: Int?
  let title: String?
  let remoteId: String?
  let uploadKey: String?
  let harness: String?

  var url: URL? {
    let bundle = Bundle.main.bundleIdentifier?
      .replacingOccurrences(of: ".MoriLiveActivity", with: "")
    var url = URLComponents()
    url.scheme = bundle
    url.host = "live-activity"
    url.queryItems = [
      URLQueryItem(name: "desktopId", value: desktopId),
      URLQueryItem(name: "threadId", value: threadId),
    ]
    return url.url
  }
}
