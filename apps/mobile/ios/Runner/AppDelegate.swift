import Flutter
import UIKit
import UserNotifications
import ImageIO
import os.signpost

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private var imageClipboardChannel: FlutterMethodChannel?
  private var performanceChannel: FlutterMethodChannel?
  private let performanceLog = OSLog(subsystem: "com.eco.mobile", category: "performance")
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    MoriLiveActivityBridge.shared.registerBackgroundRefresh()
    MoriLiveActivityBridge.shared.observeRemoteActivities()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(
    _ engineBridge: FlutterImplicitEngineBridge
  ) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)

    let registrar = engineBridge.applicationRegistrar
    let messenger = registrar.messenger()
    MoriLiveActivityBridge.shared.install(messenger)
    let performance = FlutterMethodChannel(
      name: "eco_mobile/performance",
      binaryMessenger: messenger
    )
    performance.setMethodCallHandler { [weak self] call, result in
      self?.handlePerformance(call, result: result)
    }
    performanceChannel = performance
    let clipboard = FlutterMethodChannel(name: "eco_mobile/image_clipboard", binaryMessenger: messenger)
    clipboard.setMethodCallHandler { call, result in
      if call.method == "hasImage" {
        result(UIPasteboard.general.hasImages)
        return
      }
      if call.method == "readImage" {
        let board = UIPasteboard.general
        guard board.hasImages else { result(nil); return }
        guard let args = call.arguments as? [String: Any], let limit = args["maxBytes"] as? Int else {
          result(FlutterError(code: "invalid_limit", message: "Missing size limit.", details: nil))
          return
        }
        // Prefer the original representation, including animated data.
        let types = ["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp"]
        for type in types where board.contains(pasteboardTypes: [type]) {
          if let data = board.data(forPasteboardType: type) {
            EcoImageClipboard.deliver(data, limit: limit, result: result)
            return
          }
        }
        guard let image = board.image else {
          result(FlutterError(code: "read_failed", message: "Cannot read clipboard image.", details: nil))
          return
        }
        DispatchQueue.global(qos: .userInitiated).async {
          let data = image.pngData()
          DispatchQueue.main.async {
            EcoImageClipboard.deliver(data, limit: limit, result: result)
          }
        }
        return
      }
      guard call.method == "copyImage" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let arguments = call.arguments as? [String: Any],
            let bytes = arguments["bytes"] as? FlutterStandardTypedData else {
        result(FlutterError(code: "invalid_image", message: "Original image bytes are required.", details: nil))
        return
      }
      do {
        try EcoImageClipboard.copy(bytes.data)
        result(true)
      } catch EcoImageClipboard.Failure.invalidImage {
        result(FlutterError(code: "invalid_image", message: "Unsupported image data.", details: nil))
      } catch {
        result(FlutterError(code: "copy_failed", message: "Clipboard did not accept the image.", details: nil))
      }
    }
    imageClipboardChannel = clipboard
    registrar.register(
      EcoMobileLiquidGlassActionButtonFactory(messenger: messenger),
      withId: "eco_mobile/liquid_glass_action_button"
    )
    registrar.register(
      EcoMobileIOS26SearchFieldFactory(messenger: messenger),
      withId: "eco_mobile/ios26_search_field"
    )
    registrar.register(
      EcoMobileComposerSendButtonFactory(messenger: messenger),
      withId: "eco_mobile/composer_send_button"
    )
  }

  override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    MoriLiveActivityBridge.shared.didRegister(deviceToken)
    super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: deviceToken)
  }

  override func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    MoriLiveActivityBridge.shared.registrationFailed(error)
    super.application(application, didFailToRegisterForRemoteNotificationsWithError: error)
  }

  override func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if MoriLiveActivityBridge.shared.open(notification: response.notification.request.content.userInfo) {
      completionHandler()
      return
    }
    super.userNotificationCenter(center, didReceive: response, withCompletionHandler: completionHandler)
  }

  private func handlePerformance(
    _ call: FlutterMethodCall,
    result: @escaping FlutterResult
  ) {
    guard let args = call.arguments as? [String: Any] else {
      result(FlutterError(code: "invalid_arguments", message: "Performance arguments are required.", details: nil))
      return
    }
    let name = (args["name"] as? String ?? "unknown").replacingOccurrences(of: " ", with: "_")
    let rawId = (args["id"] as? NSNumber)?.uint64Value ?? 0
    let signpostId = rawId == 0 ? OSSignpostID.exclusive : OSSignpostID(rawId)
    let detail = "\(name) \(args["detail"] as? String ?? "")"
    switch call.method {
    case "begin":
      os_signpost(.begin, log: performanceLog, name: "EcoSpan", signpostID: signpostId, "%{public}s", detail)
    case "end":
      os_signpost(.end, log: performanceLog, name: "EcoSpan", signpostID: signpostId)
    case "instant":
      os_signpost(.event, log: performanceLog, name: "EcoEvent", "%{public}s", detail)
    default:
      result(FlutterMethodNotImplemented)
      return
    }
    result(nil)
  }
}

/// Encoded data is published under its original UTI. UIImage/pngData would
/// transcode JPEG/HEIC/GIF and discard original metadata or animation.
enum EcoImageClipboard {
  enum Failure: Error { case invalidImage, writeFailed }

  static func deliver(_ data: Data?, limit: Int, result: FlutterResult) {
    guard let data = data else {
      result(FlutterError(code: "read_failed", message: "Cannot encode image.", details: nil))
      return
    }
    guard data.count <= limit else {
      result(FlutterError(code: "too_large", message: "Image exceeds size limit.", details: nil))
      return
    }
    result(FlutterStandardTypedData(bytes: data))
  }

  static func copy(_ data: Data, to pasteboard: UIPasteboard = .general) throws {
    guard !data.isEmpty,
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          CGImageSourceGetCount(source) > 0,
          let type = CGImageSourceGetType(source) else {
      throw Failure.invalidImage
    }
    let identifier = type as String
    pasteboard.setData(data, forPasteboardType: identifier)
    guard pasteboard.data(forPasteboardType: identifier) == data else {
      throw Failure.writeFailed
    }
  }
}

private final class EcoMobileLiquidGlassActionButtonFactory: NSObject,
  FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
    super.init()
  }

  func create(
    withFrame frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?
  ) -> FlutterPlatformView {
    EcoMobileLiquidGlassActionButton(
      frame: frame,
      viewIdentifier: viewId,
      arguments: args,
      binaryMessenger: messenger
    )
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }
}

private final class EcoMobileLiquidGlassActionButton: NSObject,
  FlutterPlatformView {
  private let container: UIView
  private let button: UIButton
  private let channel: FlutterMethodChannel
  private let label: String
  private let sfSymbol: String
  private var foregroundColor: UIColor
  private var isEnabled: Bool
  private var isDark: Bool

  init(
    frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?,
    binaryMessenger messenger: FlutterBinaryMessenger
  ) {
    container = UIView(frame: frame)
    button = UIButton(type: .system)
    let config = args as? [String: Any] ?? [:]
    label = config["label"] as? String ?? ""
    sfSymbol = config["sfSymbol"] as? String ?? "circle"
    foregroundColor = UIColor(argb: config["foregroundColor"] as? Int ?? 0xFF1D1D1F)
    isEnabled = config["enabled"] as? Bool ?? true
    isDark = config["isDark"] as? Bool ?? false
    channel = FlutterMethodChannel(
      name: "eco_mobile/liquid_glass_action_button_\(config["id"] as? Int ?? Int(viewId))",
      binaryMessenger: messenger
    )
    super.init()
    configureView()
  }

  func view() -> UIView { container }

  private func configureView() {
    container.overrideUserInterfaceStyle = isDark ? .dark : .light
    button.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(button)
    // Center vertically instead of pinning top+bottom: Flutter may size the
    // platform view taller than UIButton's intrinsic height (~44), and filling
    // both axes fights that constraint.
    NSLayoutConstraint.activate([
      button.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      button.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      button.centerYAnchor.constraint(equalTo: container.centerYAnchor),
    ])
    button.addTarget(self, action: #selector(buttonTapped), for: .touchUpInside)
    button.isEnabled = isEnabled
    applyConfiguration()
    channel.setMethodCallHandler { [weak self] call, result in
      self?.handle(call, result: result)
    }
  }

  private func applyConfiguration() {
    if #available(iOS 26.0, *) {
      var configuration = UIButton.Configuration.glass()
      configuration.cornerStyle = .capsule
      configuration.image = UIImage(
        systemName: sfSymbol,
        withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .semibold)
      )
      configuration.title = label
      configuration.imagePlacement = .top
      configuration.imagePadding = 3
      configuration.contentInsets = NSDirectionalEdgeInsets(
        top: 6, leading: 12, bottom: 6, trailing: 12
      )
      var attributedTitle = AttributedString(label)
      attributedTitle.font = .systemFont(ofSize: 11, weight: .semibold)
      configuration.attributedTitle = attributedTitle
      configuration.baseForegroundColor = foregroundColor
      button.configuration = configuration
    } else {
      var configuration = UIButton.Configuration.tinted()
      configuration.cornerStyle = .capsule
      configuration.image = UIImage(systemName: sfSymbol)
      configuration.title = label
      configuration.imagePlacement = .top
      configuration.imagePadding = 3
      configuration.baseForegroundColor = foregroundColor
      button.configuration = configuration
    }
    button.isEnabled = isEnabled
  }

  @objc private func buttonTapped() {
    channel.invokeMethod("pressed", arguments: nil)
    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "setEnabled":
      if let args = call.arguments as? [String: Any],
        let enabled = args["enabled"] as? Bool
      {
        isEnabled = enabled
        button.isEnabled = enabled
      }
      result(nil)
    case "setColor":
      if let args = call.arguments as? [String: Any],
        let color = args["color"] as? Int
      {
        foregroundColor = UIColor(argb: color)
        applyConfiguration()
      }
      result(nil)
    case "setBrightness":
      if let args = call.arguments as? [String: Any],
        let dark = args["isDark"] as? Bool
      {
        isDark = dark
        container.overrideUserInterfaceStyle = dark ? .dark : .light
      }
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}

// MARK: - Composer send button

private final class EcoMobileComposerSendButtonFactory: NSObject, FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
    super.init()
  }

  func create(
    withFrame frame: CGRect, viewIdentifier viewId: Int64, arguments args: Any?
  ) -> FlutterPlatformView {
    EcoMobileComposerSendButton(
      frame: frame, viewIdentifier: viewId, arguments: args, messenger: messenger
    )
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }
}

private final class EcoMobileComposerSendButton: NSObject, FlutterPlatformView {
  private let button = UIButton(type: .system)
  private let spinner = UIActivityIndicatorView(style: .medium)
  private let channel: FlutterMethodChannel

  init(
    frame: CGRect, viewIdentifier viewId: Int64, arguments args: Any?,
    messenger: FlutterBinaryMessenger
  ) {
    channel = FlutterMethodChannel(
      name: "eco_mobile/composer_send_button_\(viewId)", binaryMessenger: messenger
    )
    super.init()
    button.frame = frame
    button.accessibilityIdentifier = "composer.send"
    button.clipsToBounds = true
    button.layer.cornerRadius = 18
    button.setPreferredSymbolConfiguration(
      UIImage.SymbolConfiguration(pointSize: 20, weight: .regular), forImageIn: .normal
    )
    button.addTarget(self, action: #selector(send), for: .touchUpInside)
    // The primary action remains a normal send. UIKit opens the menu on hold.
    button.showsMenuAsPrimaryAction = false
    spinner.translatesAutoresizingMaskIntoConstraints = false
    spinner.isUserInteractionEnabled = false
    button.addSubview(spinner)
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: button.centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: button.centerYAnchor),
    ])
    update(args as? [String: Any] ?? [:])
    channel.setMethodCallHandler { [weak self] call, result in
      guard call.method == "update" else {
        result(FlutterMethodNotImplemented)
        return
      }
      if let configuration = call.arguments as? [String: Any] {
        self?.update(configuration)
      }
      result(nil)
    }
  }

  func view() -> UIView { button }

  private func update(_ configuration: [String: Any]) {
    let enabled = configuration["enabled"] as? Bool ?? false
    let busy = configuration["busy"] as? Bool ?? false
    button.isEnabled = enabled && !busy
    button.overrideUserInterfaceStyle = configuration["isDark"] as? Bool == true ? .dark : .light
    button.backgroundColor = UIColor(argb: configuration["backgroundColor"] as? Int ?? 0)
    button.tintColor = UIColor(argb: configuration["foregroundColor"] as? Int ?? 0)
    button.accessibilityLabel = configuration["label"] as? String
    button.setImage(busy ? nil : UIImage(systemName: "arrow.up"), for: .normal)
    spinner.color = button.tintColor
    if busy { spinner.startAnimating() } else { spinner.stopAnimating() }
    // Clear the menu while disabled, including when a send begins with it open.
    var actions: [UIAction] = []
    if configuration["allowDelivery"] as? Bool == true {
      actions.append(action("queue", title: configuration["queueLabel"] as? String ?? "", symbol: "text.line.last.and.arrowtriangle.forward"))
      actions.append(action("steer", title: configuration["steerLabel"] as? String ?? "", symbol: "arrow.turn.up.right"))
    }
    if configuration["allowSchedule"] as? Bool == true {
      actions.append(action("schedule", title: configuration["scheduleLabel"] as? String ?? "", symbol: "clock"))
    }
    button.menu = button.isEnabled && !actions.isEmpty ? UIMenu(children: actions) : nil
  }

  private func action(_ mode: String, title: String, symbol: String) -> UIAction {
    UIAction(title: title, image: UIImage(systemName: symbol)) { [weak self] _ in
      guard let self, self.button.isEnabled else { return }
      self.channel.invokeMethod("selected", arguments: mode)
    }
  }

  @objc private func send() {
    guard button.isEnabled else { return }
    channel.invokeMethod("pressed", arguments: nil)
  }
}

// MARK: - iOS search field

private final class EcoMobileIOS26SearchFieldFactory: NSObject,
  FlutterPlatformViewFactory
{
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
    super.init()
  }

  func create(
    withFrame frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?
  ) -> FlutterPlatformView {
    EcoMobileIOS26SearchField(
      frame: frame,
      viewIdentifier: viewId,
      arguments: args,
      binaryMessenger: messenger
    )
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }
}

/// System `UISearchBar` — unstyled so iOS 26 applies its own chrome.
///
/// Do not set `backgroundImage`, re-parent `searchTextField`, or force DIY
/// glass; those produce a custom look instead of the system search field.
private final class EcoMobileIOS26SearchField: NSObject, FlutterPlatformView,
  UISearchBarDelegate
{
  private let container: UIView
  private let searchBar: UISearchBar
  private let channel: FlutterMethodChannel
  private var isDark: Bool

  init(
    frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?,
    binaryMessenger messenger: FlutterBinaryMessenger
  ) {
    container = UIView(frame: frame)
    searchBar = UISearchBar()
    let config = args as? [String: Any] ?? [:]
    isDark = config["isDark"] as? Bool ?? false
    channel = FlutterMethodChannel(
      name: "eco_mobile/ios26_search_field_\(config["id"] as? Int ?? Int(viewId))",
      binaryMessenger: messenger
    )
    super.init()
    configureView(config: config)
  }

  func view() -> UIView { container }

  private func configureView(config: [String: Any]) {
    container.backgroundColor = .clear
    container.clipsToBounds = false
    container.overrideUserInterfaceStyle = isDark ? .dark : .light

    searchBar.translatesAutoresizingMaskIntoConstraints = false
    // System style only — leave materials / corner / fill to UIKit.
    searchBar.searchBarStyle = .minimal
    searchBar.placeholder = config["placeholder"] as? String ?? ""
    searchBar.autocapitalizationType = .none
    searchBar.autocorrectionType = .no
    searchBar.spellCheckingType = .no
    searchBar.returnKeyType = .search
    searchBar.enablesReturnKeyAutomatically = false
    searchBar.showsCancelButton = false
    searchBar.delegate = self

    container.addSubview(searchBar)
    NSLayoutConstraint.activate([
      searchBar.leadingAnchor.constraint(equalTo: container.leadingAnchor),
      searchBar.trailingAnchor.constraint(equalTo: container.trailingAnchor),
      searchBar.centerYAnchor.constraint(equalTo: container.centerYAnchor),
      searchBar.heightAnchor.constraint(equalTo: container.heightAnchor),
    ])

    channel.setMethodCallHandler { [weak self] call, result in
      self?.handle(call, result: result)
    }

    if config["autofocus"] as? Bool == true {
      DispatchQueue.main.async { [weak self] in
        self?.searchBar.becomeFirstResponder()
      }
    }
  }

  func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
    channel.invokeMethod("onChanged", arguments: searchText)
  }

  func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
    channel.invokeMethod("onSubmitted", arguments: searchBar.text ?? "")
    searchBar.resignFirstResponder()
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "setPlaceholder":
      if let args = call.arguments as? [String: Any],
        let placeholder = args["placeholder"] as? String
      {
        searchBar.placeholder = placeholder
      }
      result(nil)
    case "setText":
      if let args = call.arguments as? [String: Any],
        let text = args["text"] as? String
      {
        searchBar.text = text
        channel.invokeMethod("onChanged", arguments: text)
      }
      result(nil)
    case "setBrightness":
      if let args = call.arguments as? [String: Any],
        let dark = args["isDark"] as? Bool
      {
        isDark = dark
        container.overrideUserInterfaceStyle = dark ? .dark : .light
      }
      result(nil)
    case "focus":
      searchBar.becomeFirstResponder()
      result(nil)
    case "unfocus":
      searchBar.resignFirstResponder()
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}

private extension UIColor {
  convenience init(argb: Int) {
    self.init(
      red: CGFloat((argb >> 16) & 0xFF) / 255,
      green: CGFloat((argb >> 8) & 0xFF) / 255,
      blue: CGFloat(argb & 0xFF) / 255,
      alpha: CGFloat((argb >> 24) & 0xFF) / 255
    )
  }
}
