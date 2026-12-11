// A small macOS window around the local Canopy hub.
// Starts the development hub on the demo database when none is answering,
// shows the app in a WebKit window, and stops only the hub it started.
import AppKit
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let repository = info["CanopyRepository"] as? String ?? ""
let nodeDirectory = info["CanopyNodeDirectory"] as? String ?? "/opt/homebrew/bin"
let databasePath = info["CanopyDatabasePath"] as? String ?? "data/canopy-demo.sqlite"
let freshDemo = (info["CanopyFreshDemo"] as? String) == "1"
let port = info["CanopyPort"] as? String ?? "3000"
let origin = URL(string: "http://127.0.0.1:\(port)/")!
let logDirectory = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Canopy Manifest")
let logFile = logDirectory.appendingPathComponent("hub.log")

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
  var window: NSWindow!
  var webView: WKWebView!
  var hub: Process?

  func applicationDidFinishLaunching(_ notification: Notification) {
    // Usernames and booking fields are exact text. Keep macOS from capitalizing or replacing it in this app.
    for key in ["NSAutomaticCapitalizationEnabled", "NSAutomaticTextReplacementEnabled", "NSAutomaticSpellingCorrectionEnabled",
                "NSAutomaticDashSubstitutionEnabled", "NSAutomaticQuoteSubstitutionEnabled", "NSAutomaticPeriodSubstitutionEnabled",
                "WebAutomaticSpellingCorrectionEnabled", "WebAutomaticTextReplacementEnabled", "WebAutomaticDashSubstitutionEnabled",
                "WebAutomaticQuoteSubstitutionEnabled"] {
      UserDefaults.standard.set(false, forKey: key)
    }
    buildMenu()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    webView = WKWebView(frame: .zero, configuration: configuration)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = false
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Canopy Manifest"
    window.contentView = webView
    window.minSize = NSSize(width: 1024, height: 700)
    window.center()
    window.setFrameAutosaveName("CanopyManifestWindow")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    status("Starting Canopy Manifest…", detail: "Connecting to the hub.")
    Task { await connect() }
  }

  func connect() async {
    if await healthy() { return await MainActor.run { load() } }
    do { try startHub() } catch {
      return await MainActor.run { status("Could not start the hub.", detail: error.localizedDescription) }
    }
    for _ in 0..<120 {
      try? await Task.sleep(nanoseconds: 500_000_000)
      if await healthy() { return await MainActor.run { load() } }
      if let hub, !hub.isRunning { break }
    }
    let log = (try? String(contentsOf: logFile, encoding: .utf8)) ?? ""
    let detail = log.contains("Database is reserved")
      ? "The demo database is locked. If no other hub or maintenance command is running, remove the empty folder \(databasePath).lock in the project and open the app again."
      : "Details are in \(logFile.path)."
    await MainActor.run { status("The hub did not start.", detail: detail) }
  }

  func healthy() async -> Bool {
    var request = URLRequest(url: origin.appendingPathComponent("health"))
    request.timeoutInterval = 1
    guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
    return (response as? HTTPURLResponse)?.statusCode == 200
  }

  func startHub() throws {
    try FileManager.default.createDirectory(at: logDirectory, withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: logFile.path, contents: nil)
    let log = try FileHandle(forWritingTo: logFile)
    let process = Process()
    process.executableURL = URL(fileURLWithPath: nodeDirectory).appendingPathComponent("node")
    process.arguments = ["--import", "tsx", "server/src/dev.ts"] + (freshDemo ? ["--fresh-demo"] : [])
    process.currentDirectoryURL = URL(fileURLWithPath: repository)
    var environment = ProcessInfo.processInfo.environment
    environment["PATH"] = "\(nodeDirectory):/usr/bin:/bin:/usr/sbin:/sbin"
    environment["CANOPY_DB_PATH"] = databasePath
    environment["PORT"] = port
    process.environment = environment
    process.standardOutput = log
    process.standardError = log
    try process.run()
    hub = process
  }

  @MainActor func load() { webView.load(URLRequest(url: origin)) }

  @MainActor func status(_ title: String, detail: String) {
    let escape = { (text: String) in text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
    webView.loadHTMLString("""
      <!doctype html><meta charset="utf-8"><style>
      body{margin:0;height:100vh;display:grid;place-content:center;text-align:center;font:15px -apple-system,system-ui;
      background:#fff8f1;color:#1f1b16}h1{font-size:22px;margin:0 0 8px}p{margin:0;color:#4f4539;max-width:36rem}
      @media (prefers-color-scheme: dark){body{background:#17130e;color:#ece0d4}p{color:#d4c4b5}}</style>
      <h1>\(escape(title))</h1><p>\(escape(detail))</p>
      """, baseURL: nil)
  }

  // Keep the hub's pages in the window and send other links to the default browser.
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if let url = action.request.url, url.scheme?.hasPrefix("http") == true, url.host != origin.host {
      NSWorkspace.shared.open(url)
      return decisionHandler(.cancel)
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { NSWorkspace.shared.open(url) }
    return nil
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    completionHandler(alert.runModal() == .alertFirstButtonReturn)
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.runModal()
    completionHandler()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func applicationWillTerminate(_ notification: Notification) {
    guard let hub, hub.isRunning else { return }
    hub.terminate()
    let deadline = Date().addingTimeInterval(5)
    while hub.isRunning && Date() < deadline { usleep(100_000) }
    if hub.isRunning { kill(hub.processIdentifier, SIGKILL) }
  }

  @objc func reload(_ sender: Any?) { webView.reload() }
  @objc func zoomIn(_ sender: Any?) { webView.pageZoom = min(webView.pageZoom + 0.1, 2) }
  @objc func zoomOut(_ sender: Any?) { webView.pageZoom = max(webView.pageZoom - 0.1, 0.5) }
  @objc func actualSize(_ sender: Any?) { webView.pageZoom = 1 }

  func buildMenu() {
    let main = NSMenu()
    func submenu(_ title: String, _ items: [NSMenuItem]) {
      let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      let menu = NSMenu(title: title)
      items.forEach(menu.addItem)
      item.submenu = menu
      main.addItem(item)
    }
    func item(_ title: String, _ action: Selector?, _ key: String, _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
      entry.keyEquivalentModifierMask = modifiers
      return entry
    }
    submenu("Canopy Manifest", [
      item("Hide Canopy Manifest", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      .separator(),
      item("Quit Canopy Manifest", #selector(NSApplication.terminate(_:)), "q"),
    ])
    submenu("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    submenu("View", [
      item("Reload", #selector(reload(_:)), "r"),
      .separator(),
      item("Actual Size", #selector(actualSize(_:)), "0"),
      item("Zoom In", #selector(zoomIn(_:)), "="),
      item("Zoom Out", #selector(zoomOut(_:)), "-"),
      .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    submenu("Window", [
      item("Minimize", #selector(NSWindow.miniaturize(_:)), "m"),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    NSApp.mainMenu = main
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
