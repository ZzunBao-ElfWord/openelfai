import Flutter
import UIKit
#if canImport(openelf_douyin_share)
import openelf_douyin_share
#endif
#if canImport(openelf_wechat_share)
import openelf_wechat_share
#endif
#if canImport(openelf_kwai_share)
import openelf_kwai_share
#endif
#if !targetEnvironment(simulator)
#if !canImport(openelf_douyin_share) || !canImport(openelf_wechat_share) || !canImport(openelf_kwai_share)
#error("Restore the real sharing plugins before building for an iPhone.")
#endif
import BiliOAuth
#endif

class SceneDelegate: FlutterSceneDelegate {
  override func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      #if !targetEnvironment(simulator)
      if context.url.scheme == "bilid7c750df23e3448a",
         BiliOAuth.handleOpen(context.url, delegate: self) { return }
      #endif
      #if canImport(openelf_kwai_share)
      if OpenElfKwaiSharePlugin.handleOpenURL(context.url) { return }
      #endif
      #if canImport(openelf_wechat_share)
      if OpenElfWechatSharePlugin.handleOpenURL(context.url) { return }
      #endif
      #if canImport(openelf_douyin_share)
      if OpenElfDouyinSharePlugin.handleOpenURL(context.url) { return }
      #endif
    }
    super.scene(scene, openURLContexts: URLContexts)
  }
  override func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    #if canImport(openelf_kwai_share)
    if OpenElfKwaiSharePlugin.handleUniversalLink(userActivity) { return }
    #endif
    #if canImport(openelf_wechat_share)
    if OpenElfWechatSharePlugin.handleUniversalLink(userActivity) { return }
    #endif
    super.scene(scene, continue: userActivity)
  }
}

#if !targetEnvironment(simulator)
extension SceneDelegate: BiliOAuthDelegate {
  func didAuthorize(_ result: BiliOAuthAuthorizeResult) {
    let pending = AppDelegate.bilibiliAuthorization
    AppDelegate.bilibiliAuthorization = nil
    pending?(result.code)
  }
}
#endif
