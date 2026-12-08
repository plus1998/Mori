import ActivityKit
import BackgroundTasks
import Flutter
import UIKit
import UserNotifications

@MainActor
final class MoriLiveActivityBridge {
  static let shared = MoriLiveActivityBridge()

  private let endpointKey = "MoriLiveActivityTokenEndpoint"
  private var channel: FlutterMethodChannel?
  private var pendingLink: [String: String]?
  private var deviceToken: String?
  private var registrationFailure: String?
  private var activityObserver: Task<Void, Never>?
  private var startTokenObserver: Task<Void, Never>?
  private var tokenObservers: [String: Task<Void, Never>] = [:]

  private var foregroundReady = false
  private var readAssertions: [Int: UIBackgroundTaskIdentifier] = [:]
  private var nextRead = 0
  private var scheduledRefresh = false
  private var refreshTask: BGAppRefreshTask?
  private var refreshEngine: FlutterEngine?
  private var refreshChannel: FlutterMethodChannel?
  private var refreshDeadline: Task<Void, Never>?

  private var refreshIdentifier: String? {
    Bundle.main.bundleIdentifier.map { $0 + ".live-activity-refresh" }
  }

  func registerBackgroundRefresh() {
    guard let identifier = refreshIdentifier, pushEnvironment == nil else { return }
    BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
      MainActor.assumeIsolated {
        guard let task = task as? BGAppRefreshTask else {
          task.setTaskCompleted(success: false)
          return
        }
        self.handleRefresh(task)
      }
    }
  }

  private func scheduleRefresh() {
    guard !scheduledRefresh, let identifier = refreshIdentifier else { return }
    let request = BGAppRefreshTaskRequest(identifier: identifier)
    request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
    do {
      try BGTaskScheduler.shared.submit(request)
      scheduledRefresh = true
    } catch {
      NSLog("Mori Live Activity could not schedule background refresh: %@", error.localizedDescription)
    }
  }

  private func cancelScheduledRefresh() {
    guard let identifier = refreshIdentifier else { return }
    BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
    scheduledRefresh = false
  }

  private func handleRefresh(_ task: BGAppRefreshTask) {
    scheduledRefresh = false
    guard #available(iOS 16.2, *), pushEnvironment == nil,
          let activity = Activity<MoriActivityAttributes>.activities.first(where: {
            $0.attributes.remoteId == nil && ($0.activityState == .active || $0.activityState == .stale)
          }) else {
      task.setTaskCompleted(success: true)
      return
    }
    guard refreshTask == nil else {
      task.setTaskCompleted(success: false)
      return
    }
    refreshTask = task
    scheduleRefresh()
    task.expirationHandler = { [weak self, weak task] in
      Task { @MainActor in
        if let task { self?.finishRefresh(task, success: false) }
      }
    }
    refreshDeadline = Task { [weak self, weak task] in
      try? await Task.sleep(nanoseconds: 20_000_000_000)
      if !Task.isCancelled, let task { self?.finishRefresh(task, success: false) }
    }

    let arguments: [String: Any] = [
      "threadId": activity.attributes.threadId, "desktopId": activity.attributes.desktopId,
    ]
    if foregroundReady, let channel {
      requestRefresh(task, channel: channel, arguments: arguments)
      return
    }

    let engine = FlutterEngine(name: "mori-live-activity-refresh")
    guard engine.run(withEntrypoint: "moriLiveActivityBackground") else {
      finishRefresh(task, success: false)
      return
    }
    refreshEngine = engine
    GeneratedPluginRegistrant.register(with: engine)
    let worker = FlutterMethodChannel(name: "eco_mobile/live_activity_background", binaryMessenger: engine.binaryMessenger)
    refreshChannel = worker
    worker.setMethodCallHandler { [weak self, weak task, weak worker] call, result in
      result(nil)
      Task { @MainActor in
        if call.method == "ready", let task, let worker {
          self?.requestRefresh(task, channel: worker, arguments: arguments)
        }
      }
    }
  }

  @available(iOS 16.2, *)
  private func requestRefresh(_ task: BGAppRefreshTask, channel: FlutterMethodChannel, arguments: [String: Any]) {
    guard refreshTask === task else { return }
    channel.invokeMethod("refreshLocal", arguments: arguments) { [weak self, weak task] reply in
      Task { @MainActor in
        guard let self, let task, self.refreshTask === task else { return }
        guard let snapshot = reply as? [String: Any] else {
          self.finishRefresh(task, success: false)
          return
        }
        do {
          _ = try await self.syncLocal(arguments.merging(snapshot) { current, _ in current })
          self.finishRefresh(task, success: true)
        } catch {
          self.finishRefresh(task, success: false)
        }
      }
    }
  }

  private func finishRefresh(_ task: BGAppRefreshTask, success: Bool) {
    guard refreshTask === task else { return }
    refreshTask = nil
    refreshDeadline?.cancel()
    refreshDeadline = nil
    refreshChannel?.setMethodCallHandler(nil)
    refreshChannel = nil
    refreshEngine?.destroyContext()
    refreshEngine = nil
    task.setTaskCompleted(success: success)
  }

  private func endLocalRead(_ ticket: Int) {
    if let identifier = readAssertions.removeValue(forKey: ticket) {
      UIApplication.shared.endBackgroundTask(identifier)
    }
  }

  private var pushEnvironment: String? {
    guard let environment = Bundle.main.object(forInfoDictionaryKey: "MoriAPSEnvironment") as? String,
          environment == "development" || environment == "production" else { return nil }
    return environment
  }

  func observeRemoteActivities() {
    guard #available(iOS 17.2, *), pushEnvironment != nil, activityObserver == nil else { return }
    for activity in Activity<MoriActivityAttributes>.activities { observe(activity) }
    activityObserver = Task {
      for await activity in Activity<MoriActivityAttributes>.activityUpdates {
        observe(activity)
      }
    }
    startTokenObserver = Task {
      for await _ in Activity<MoriActivityAttributes>.pushToStartTokenUpdates {
        channel?.invokeMethod("registrationChanged", arguments: nil)
      }
    }
  }

  func install(_ messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "eco_mobile/live_activity", binaryMessenger: messenger)
    channel.setMethodCallHandler { [weak self] call, result in
      Task { @MainActor in await self?.handle(call, result: result) }
    }
    self.channel = channel
  }

  func open(_ url: URL) -> Bool {
    guard url.scheme == Bundle.main.bundleIdentifier, url.host == "live-activity" else { return false }
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
    guard let threadId = items?.first(where: { $0.name == "threadId" })?.value,
          let desktopId = items?.first(where: { $0.name == "desktopId" })?.value,
          !threadId.isEmpty, !desktopId.isEmpty else { return true }
    open(threadId: threadId, desktopId: desktopId)
    return true
  }

  func open(notification: [AnyHashable: Any]) -> Bool {
    guard let threadId = notification["moriThreadId"] as? String,
          let desktopId = notification["moriDesktopId"] as? String else { return false }
    open(threadId: threadId, desktopId: desktopId)
    return true
  }

  private func open(threadId: String, desktopId: String) {
    pendingLink = ["threadId": threadId, "desktopId": desktopId]
    channel?.invokeMethod("linkAvailable", arguments: nil)
  }

  func didRegister(_ token: Data) {
    deviceToken = token.hexString
    registrationFailure = nil
    channel?.invokeMethod("registrationChanged", arguments: nil)
  }

  func registrationFailed(_ error: Error) {
    registrationFailure = error.localizedDescription
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) async {
    if call.method == "takeLink" {
      let link = pendingLink
      pendingLink = nil
      result(link)
      return
    }
    if call.method == "foregroundReady" || call.method == "foregroundGone" {
      foregroundReady = call.method == "foregroundReady"
      result(nil)
      return
    }
    guard #available(iOS 16.2, *) else {
      if call.method == "available" || call.method == "localAvailable" { result(false) }
      else { result(FlutterMethodNotImplemented) }
      return
    }
    let args = call.arguments as? [String: Any] ?? [:]
    switch call.method {
    case "available":
      if #available(iOS 17.2, *) {
        result(pushEnvironment != nil && ActivityAuthorizationInfo().areActivitiesEnabled)
      } else {
        result(false)
      }
    case "localAvailable":
      result(pushEnvironment == nil && ActivityAuthorizationInfo().areActivitiesEnabled)
    case "beginLocalRead":
      nextRead += 1
      let ticket = nextRead
      let identifier = UIApplication.shared.beginBackgroundTask(withName: "Finish Mori Live Activity update") { [weak self] in
        Task { @MainActor in self?.endLocalRead(ticket) }
      }
      if identifier != .invalid { readAssertions[ticket] = identifier }
      result(identifier == .invalid ? nil : ticket)
    case "endLocalRead":
      if let ticket = call.arguments as? Int { endLocalRead(ticket) }
      result(nil)
    case "syncLocal":
      if UIApplication.shared.applicationState != .active {
        guard let ticket = args["assertion"] as? Int, readAssertions[ticket] != nil else {
          result(nil)
          return
        }
      }
      do { result(try await syncLocal(args)) }
      catch {
        result(FlutterError(code: "local_activity_failed", message: error.localizedDescription, details: nil))
      }
    case "current":
      let activity = Activity<MoriActivityAttributes>.activities.first {
        $0.activityState == .active || $0.activityState == .stale
      }
      result(activity.map { [
        "id": $0.attributes.remoteId ?? $0.id,
        "threadId": $0.attributes.threadId,
        "desktopId": $0.attributes.desktopId,
        "kind": $0.attributes.remoteId == nil ? "local" : "remote",
      ] })
    case "stop":
      if let id = args["id"] as? String {
        for activity in Activity<MoriActivityAttributes>.activities where (activity.attributes.remoteId ?? activity.id) == id {
          if activity.attributes.remoteId == nil { cancelScheduledRefresh() }
          await activity.end(nil, dismissalPolicy: .immediate)
        }
      }
      result(nil)
    case "registration":
      guard #available(iOS 17.2, *) else { result(FlutterMethodNotImplemented); return }
      do { result(try await registration(args)) }
      catch {
        result(FlutterError(code: "live_activity_registration_failed", message: error.localizedDescription, details: nil))
      }
    case "clearRegistration":
      cancelScheduledRefresh()
      if let task = refreshTask { finishRefresh(task, success: false) }
      UserDefaults.standard.removeObject(forKey: endpointKey)
      for activity in Activity<MoriActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  @available(iOS 16.2, *)
  private func syncLocal(_ arguments: [String: Any]) async throws -> String? {
    guard pushEnvironment == nil, ActivityAuthorizationInfo().areActivitiesEnabled,
          let threadId = arguments["threadId"] as? String,
          let desktopId = arguments["desktopId"] as? String,
          let rawPhase = arguments["phase"] as? String,
          let phase = MoriActivityAttributes.ContentState.Phase(rawValue: rawPhase) else { return nil }

    let now = Date()
    let terminal = phase == .completed || phase == .interrupted
    let title = (arguments["title"] as? String).map { String($0.prefix(120)) }
    let content = ActivityContent(
      state: MoriActivityAttributes.ContentState(
        phase: phase,
        updatedAt: Int(now.timeIntervalSince1970),
        title: title,
        preview: phase == .completed ? (arguments["preview"] as? String).map { String($0.prefix(161)) } : nil
      ),
      staleDate: terminal ? nil : now.addingTimeInterval(45)
    )
    if let activity = Activity<MoriActivityAttributes>.activities.first(where: {
      $0.attributes.remoteId == nil && ($0.activityState == .active || $0.activityState == .stale)
    }) {
      guard activity.attributes.threadId == threadId, activity.attributes.desktopId == desktopId else { return nil }
      if terminal {
        cancelScheduledRefresh()
        await activity.end(content, dismissalPolicy: .after(now.addingTimeInterval(90)))
        return nil
      }
      await activity.update(content)
      scheduleRefresh()
      return activity.id
    }
    guard !terminal, arguments["start"] as? Bool == true,
          UIApplication.shared.applicationState == .active else { return nil }
    let harness = (arguments["harness"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let activity = try Activity.request(
      attributes: MoriActivityAttributes(
        threadId: threadId, desktopId: desktopId, language: arguments["language"] as? String ?? "en",
        startedAt: arguments["startedAt"] as? Int, title: nil, remoteId: nil, uploadKey: nil,
        harness: harness
      ),
      content: content,
      pushType: nil
    )
    scheduleRefresh()
    return activity.id
  }

  @available(iOS 17.2, *)
  private func registration(_ args: [String: Any]) async throws -> [String: String] {
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
          let environment = pushEnvironment,
          let bundleId = Bundle.main.bundleIdentifier else { throw Failure.unavailable }
    if let endpoint = args["endpoint"] as? String,
       let url = URL(string: endpoint), url.scheme == "https", url.host != nil {
      UserDefaults.standard.set(endpoint, forKey: endpointKey)
    } else if args["endpoint"] != nil {
      throw Failure.invalidEndpoint
    }

    let notify = args["notify"] as? Bool == true
    if args["requestPermission"] as? Bool == true && notify {
      guard try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) else {
        throw Failure.notificationsDisabled
      }
    }
    if notify && deviceToken == nil {
      registrationFailure = nil
      UIApplication.shared.registerForRemoteNotifications()
    }
    for _ in 0..<50 {
      if let token = Activity<MoriActivityAttributes>.pushToStartToken,
         !notify || deviceToken != nil {
        var data = ["startToken": token.hexString, "bundleId": bundleId, "environment": environment]
        if notify { data["deviceToken"] = deviceToken }
        return data
      }
      if let failure = registrationFailure { throw Failure.notificationRegistration(failure) }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    throw Failure.unavailable
  }

  @available(iOS 17.2, *)
  private func observe(_ activity: Activity<MoriActivityAttributes>) {
    guard tokenObservers[activity.id] == nil,
          let id = activity.attributes.remoteId,
          let key = activity.attributes.uploadKey else { return }
    tokenObservers[activity.id] = Task {
      defer { tokenObservers.removeValue(forKey: activity.id) }
      if let token = activity.pushToken {
        await upload(token, id: id, key: key)
      }
      for await token in activity.pushTokenUpdates {
        await upload(token, id: id, key: key)
      }
    }
  }

  private func upload(_ token: Data, id: String, key: String) async {
    guard let endpoint = UserDefaults.standard.string(forKey: endpointKey),
          let url = URL(string: endpoint) else { return }
    var request = URLRequest(url: url, timeoutInterval: 6)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try? JSONEncoder().encode(["id": id, "key": key, "token": token.hexString])
    for _ in 0..<3 {
      do {
        let (_, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode < 500 { return }
      } catch {}
      try? await Task.sleep(nanoseconds: 1_000_000_000)
    }
    NSLog("Mori Live Activity update token upload failed.")
  }

  private enum Failure: LocalizedError {
    case unavailable, invalidEndpoint, notificationsDisabled, notificationRegistration(String)

    var errorDescription: String? {
      switch self {
      case .unavailable: return "iOS did not provide a Live Activity start token."
      case .invalidEndpoint: return "Automatic Live Activities require an HTTPS Center."
      case .notificationsDisabled: return "Mori notifications are disabled in Settings."
      case .notificationRegistration(let message): return message
      }
    }
  }
}

private extension Data {
  var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
