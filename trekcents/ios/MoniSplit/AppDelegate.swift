internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  // Linking API
  public override func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    return super.application(app, open: url, options: options) || RCTLinkingManager.application(app, open: url, options: options)
  }

  // Universal Links
  public override func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    let result = RCTLinkingManager.application(application, continue: userActivity, restorationHandler: restorationHandler)
    return super.application(application, continue: userActivity, restorationHandler: restorationHandler) || result
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  // Extension point for config-plugins

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}

// Local-test scene adoption (iOS 27 SDK requires the UIScene lifecycle). Not part of the repo.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else { return }
    let w = UIWindow(windowScene: windowScene)
    window = w
    app.window = w
    // With scenes, a launch URL arrives here instead of in application(_:open:options:) or
    // launchOptions. expo-linking (Expo Router) records it from the app-delegate call;
    // RCTLinkingManager's getInitialURL reads it from launchOptions. Feed both.
    var launchOptions: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = options.shortcutItem.flatMap(Self.quickActionURL) {
      // Home Screen Quick Action on a cold launch: same path as a monisplit:// launch URL.
      _ = app.application(UIApplication.shared, open: url, options: [:])
      launchOptions[.url] = url
    } else if let url = options.urlContexts.first?.url {
      _ = app.application(UIApplication.shared, open: url, options: [:])
      launchOptions[.url] = url
    } else if let activity = options.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }) {
      _ = app.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
      launchOptions[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ] as [String: Any]
    }
    app.reactNativeFactory?.startReactNative(withModuleName: "main", in: w, launchOptions: launchOptions)
  }

  // Quick Actions only open a screen (src/share/quickActions.ts); unknown types are ignored.
  private static let quickActionTypes: Set<String> = ["scan", "paste", "inbox"]
  private static func quickActionURL(_ item: UIApplicationShortcutItem) -> URL? {
    quickActionTypes.contains(item.type) ? URL(string: "monisplit://\(item.type)") : nil
  }

  // Quick Action chosen while the app is already running (or suspended).
  func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
    guard let app = UIApplication.shared.delegate as? AppDelegate, let url = Self.quickActionURL(shortcutItem) else {
      completionHandler(false)
      return
    }
    completionHandler(app.application(UIApplication.shared, open: url, options: [:]))
  }

  // URLs opened while the app is running come to the scene, not to application(_:open:options:).
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in URLContexts {
      _ = app.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let app = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = app.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}
