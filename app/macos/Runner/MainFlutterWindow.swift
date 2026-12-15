import Cocoa
import FlutterMacOS
import WebKit

class MainFlutterWindow: NSWindow {
  private var captchaSession: MacCaptchaSession?

  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)

    RegisterGeneratedPlugins(registry: flutterViewController)
    let channel = FlutterMethodChannel(
      name: "openelf/macos_captcha", binaryMessenger: flutterViewController.engine.binaryMessenger)
    channel.setMethodCallHandler { [weak self] call, result in
      guard call.method == "verify" else { result(FlutterMethodNotImplemented); return }
      guard let self = self, self.captchaSession == nil, self.attachedSheet == nil else {
        result(FlutterError(code: "CAPTCHA_BUSY", message: "图形验证正在进行", details: nil))
        return
      }
      let session = MacCaptchaSession(parent: self) { [weak self] value in
        self?.captchaSession = nil
        result(value)
      }
      self.captchaSession = session
      session.start()
    }

    super.awakeFromNib()
  }
}

private final class MacCaptchaSession: NSObject, WKNavigationDelegate {
  private static let page = URL(string: "https://web.openelfai.com/auth-assets/macos-captcha.html")!
  private weak var parent: NSWindow?
  private let webView = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
  private let panel = NSPanel(
    contentRect: NSRect(x: 0, y: 0, width: 520, height: 450),
    styleMask: [.titled], backing: .buffered, defer: false)
  private var completion: ((Any?) -> Void)?
  private var timeout: Timer?

  init(parent: NSWindow, completion: @escaping (Any?) -> Void) {
    self.parent = parent
    self.completion = completion
    super.init()
  }

  func start() {
    guard let parent = parent else { finish(nil); return }
    panel.title = "短信安全验证"
    webView.navigationDelegate = self
    let cancel = NSButton(title: "取消", target: self, action: #selector(cancelVerification))
    cancel.keyEquivalent = "\u{1b}"
    let stack = NSStackView(views: [webView, cancel])
    stack.orientation = .vertical
    stack.alignment = .centerX
    stack.edgeInsets = NSEdgeInsets(top: 8, left: 8, bottom: 8, right: 8)
    panel.contentView = stack
    webView.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -16).isActive = true
    webView.heightAnchor.constraint(greaterThanOrEqualToConstant: 380).isActive = true
    parent.beginSheet(panel)
    timeout = Timer.scheduledTimer(withTimeInterval: 150, repeats: false) { [weak self] _ in
      self?.fail("图形验证超时，请重试")
    }
    webView.load(URLRequest(url: Self.page, cachePolicy: .reloadIgnoringLocalCacheData))
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let frame = action.targetFrame else { decisionHandler(.cancel); return }
    if frame.isMainFrame {
      decisionHandler(action.request.url == Self.page ? .allow : .cancel)
    } else {
      decisionHandler(action.request.url?.scheme == "https" ? .allow : .cancel)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard webView.url == Self.page else { fail("图形验证页面地址异常"); return }
    webView.callAsyncJavaScript(
      "return await window.requestOpenElfMacCaptcha();",
      arguments: [:], in: nil, in: .page
    ) { [weak self] response in
      switch response {
      case .success(let value):
        guard let proof = value as? String, !proof.isEmpty else {
          self?.fail("图形验证结果异常，请重试")
          return
        }
        self?.finish(proof)
      case .failure:
        self?.fail("图形验证未完成，请重试")
      }
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
               withError error: Error) {
    fail("无法加载图形验证，请检查网络后重试")
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    fail("无法加载图形验证，请检查网络后重试")
  }

  @objc private func cancelVerification() { finish(nil) }

  private func fail(_ message: String) {
    finish(FlutterError(code: "CAPTCHA_UNAVAILABLE", message: message, details: nil))
  }

  private func finish(_ value: Any?) {
    guard let completion = completion else { return }
    self.completion = nil
    timeout?.invalidate()
    webView.stopLoading()
    parent?.endSheet(panel)
    completion(value)
  }
}
