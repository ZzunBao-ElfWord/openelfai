import Flutter
import UIKit
import StoreKit
import Photos
#if !targetEnvironment(simulator)
import BiliOAuth
#endif

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  static var bilibiliAuthorization: FlutterResult?
  private static var bilibiliAuthorizationGeneration = UUID()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "OpenElfRelease") {
      let channel = FlutterMethodChannel(name: "openelf/release", binaryMessenger: registrar.messenger())
      channel.setMethodCallHandler { call, result in
        guard call.method == "getVersion" else {
          result(FlutterMethodNotImplemented)
          return
        }
        result(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String)
      }
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "OpenElfBilibili") {
      let channel = FlutterMethodChannel(name: "openelf/bilibili", binaryMessenger: registrar.messenger())
      channel.setMethodCallHandler { call, result in
        #if targetEnvironment(simulator)
        if call.method == "available" { result(false); return }
        if call.method == "cancel" { result(nil); return }
        result(FlutterError(code: "BILIBILI_DEVICE_REQUIRED", message: "请在 iPhone 真机上授权 B 站", details: nil))
        #else
        if call.method == "available" { result(true); return }
        if call.method == "cancel" {
          if let pending = AppDelegate.bilibiliAuthorization {
            AppDelegate.bilibiliAuthorization = nil
            pending(nil)
          }
          result(nil)
          return
        }
        guard call.method == "authorize" else { result(FlutterMethodNotImplemented); return }
        guard AppDelegate.bilibiliAuthorization == nil else {
          result(FlutterError(code: "BILIBILI_AUTH_BUSY", message: "B站授权正在进行", details: nil))
          return
        }
        guard BiliOAuth.registerClient("d7c750df23e3448a", universalLink: nil) else {
          result(FlutterError(code: "BILIBILI_AUTH_FAILED", message: "无法初始化B站授权", details: nil))
          return
        }
        let generation = UUID()
        AppDelegate.bilibiliAuthorizationGeneration = generation
        AppDelegate.bilibiliAuthorization = result
        BiliOAuth.authorize()
        DispatchQueue.main.asyncAfter(deadline: .now() + 180) {
          guard let pending = AppDelegate.bilibiliAuthorization,
                AppDelegate.bilibiliAuthorizationGeneration == generation else { return }
          AppDelegate.bilibiliAuthorization = nil
          pending(nil)
        }
        #endif
      }
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "OpenElfPoster") {
      let channel = FlutterMethodChannel(name: "openelf/poster", binaryMessenger: registrar.messenger())
      var saving = false
      channel.setMethodCallHandler { call, result in
        // 视频与图片共用「保存到相册」，都只申请 addOnly 权限。
        if call.method == "saveVideo" {
          guard let args = call.arguments as? [String: Any],
                let bytes = args["mp4"] as? FlutterStandardTypedData,
                bytes.data.count >= 12, bytes.data.count <= 50 * 1024 * 1024,
                bytes.data.subdata(in: 4..<8) == Data("ftyp".utf8) else {
            result(FlutterError(code: "INVALID_VIDEO", message: "分享视频无效", details: nil))
            return
          }
          guard !saving else {
            result(FlutterError(code: "SAVE_BUSY", message: "文件正在保存", details: nil)); return
          }
          saving = true
          PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
              DispatchQueue.main.async {
                saving = false
                result(FlutterError(code: "PHOTO_PERMISSION_DENIED", message: "未获得添加照片权限", details: nil))
              }
              return
            }
            PHPhotoLibrary.shared().performChanges({
              let options = PHAssetResourceCreationOptions()
              options.originalFilename = "OpenElf_\(UUID().uuidString).mp4"
              PHAssetCreationRequest.forAsset().addResource(with: .video, data: bytes.data, options: options)
            }) { success, _ in
              DispatchQueue.main.async {
                saving = false
                if success { result("gallery") }
                else { result(FlutterError(code: "SAVE_FAILED", message: "视频保存失败", details: nil)) }
              }
            }
          }
          return
        }
        guard call.method == "save" else { result(FlutterMethodNotImplemented); return }
        guard let args = call.arguments as? [String: Any],
              let bytes = args["png"] as? FlutterStandardTypedData,
              bytes.data.count >= 8, bytes.data.count <= 10 * 1024 * 1024,
              bytes.data.prefix(8) == Data([137, 80, 78, 71, 13, 10, 26, 10]),
              UIImage(data: bytes.data) != nil else {
          result(FlutterError(code: "INVALID_IMAGE", message: "分享图片无效", details: nil))
          return
        }
        guard !saving else {
          result(FlutterError(code: "SAVE_BUSY", message: "图片正在保存", details: nil)); return
        }
        saving = true
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
          guard status == .authorized || status == .limited else {
            DispatchQueue.main.async {
              saving = false
              result(FlutterError(code: "PHOTO_PERMISSION_DENIED", message: "未获得添加照片权限", details: nil))
            }
            return
          }
          PHPhotoLibrary.shared().performChanges({
            let options = PHAssetResourceCreationOptions()
            options.originalFilename = "OpenElf_\(UUID().uuidString).png"
            PHAssetCreationRequest.forAsset().addResource(with: .photo, data: bytes.data, options: options)
          }) { success, _ in
            DispatchQueue.main.async {
              saving = false
              if success { result("gallery") }
              else { result(FlutterError(code: "SAVE_FAILED", message: "海报保存失败", details: nil)) }
            }
          }
        }
      }
    }
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "OpenElfPayments") {
      let channel = FlutterMethodChannel(name: "openelf/payments", binaryMessenger: registrar.messenger())
      channel.setMethodCallHandler { call, result in
        guard call.method == "getEnvironment", Bundle.main.bundleIdentifier == "com.ai.openelf" else {
          result(FlutterMethodNotImplemented)
          return
        }
        Task { @MainActor in
          if #available(iOS 16.0, *) {
            do {
              if case .verified(let transaction) = try await AppTransaction.shared {
                switch transaction.environment {
                case .production: result("Production")
                case .sandbox: result("Sandbox")
                case .xcode: result("Xcode")
                default: result(FlutterError(code: "UNKNOWN_STORE", message: "Unknown App Store environment", details: nil))
                }
                return
              }
            } catch { /* Development builds may not have an app transaction yet. */ }
          }
          let receipt = Bundle.main.appStoreReceiptURL
          if receipt?.lastPathComponent == "sandboxReceipt" {
            result("Sandbox")
          } else if let receipt = receipt, FileManager.default.fileExists(atPath: receipt.path) {
            result("Production")
          } else {
            #if DEBUG
            result("Sandbox")
            #else
            result(FlutterError(code: "UNKNOWN_STORE", message: "App Store environment is unavailable", details: nil))
            #endif
          }
        }
      }
    }
  }
}
