package com.openelf.app

import android.Manifest
import android.content.ClipData
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import com.alipay.sdk.app.EnvUtils
import com.alipay.sdk.app.PayTask
import com.bilibili.lib.accountoauth.OAuthManager
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class MainActivity : FlutterActivity() {
    private val paying = AtomicBoolean(false)
    private var posterSaver: PosterSaver? = null
    private var bilibiliAuth: OAuthManager? = null
    private val bilibiliHandler = Handler(Looper.getMainLooper())
    private var bilibiliTimeout: Runnable? = null
    private var cancelBilibiliAuth: (() -> Unit)? = null
    private var locationResult: MethodChannel.Result? = null

    private var pendingKokoCallback: String? = null
    private var kokoCallbackSink: EventChannel.EventSink? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        captureKokoCallback(intent)
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        captureKokoCallback(intent)
        super.onNewIntent(intent)
    }

    private fun captureKokoCallback(incoming: Intent?) {
        if (incoming == null || incoming.action != Intent.ACTION_VIEW) return
        val uri = incoming.data ?: return
        if (uri.scheme != "https" || uri.encodedAuthority != "openelfai.com" ||
            uri.encodedPath != "/auth/koko/callback") return

        // app_links logs VIEW intent data on Android. Deliver this callback privately.
        incoming.data = null
        pendingKokoCallback = uri.toString()
        deliverKokoCallback()
    }

    private fun deliverKokoCallback() {
        val callback = pendingKokoCallback ?: return
        val sink = kokoCallbackSink ?: return
        pendingKokoCallback = null
        sink.success(callback)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != LOCATION_REQUEST) return
        val result = locationResult ?: return
        locationResult = null
        // Android 12+ 允许只授予大致位置，此时 FINE 为拒绝、COARSE 为允许。
        val granted = grantResults.isNotEmpty() && grantResults.any { it == PackageManager.PERMISSION_GRANTED }
        result.success(if (granted) "granted" else "denied")
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        posterSaver?.handleActivityResult(requestCode, resultCode, data)
        bilibiliAuth?.onActivityResult(requestCode, resultCode, data)
        // Bilibili SDK 2.0 uses 101 for app auth and 102 for web auth.
        if (resultCode == RESULT_CANCELED && (requestCode == 101 || requestCode == 102)) {
            cancelBilibiliAuth?.invoke()
        }
    }

    override fun onDestroy() {
        bilibiliTimeout?.let(bilibiliHandler::removeCallbacks)
        bilibiliAuth?.finish()
        super.onDestroy()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/koko_callback")
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
                    kokoCallbackSink = events
                    deliverKokoCallback()
                }

                override fun onCancel(arguments: Any?) {
                    kokoCallbackSink = null
                }
            })
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/release").setMethodCallHandler { call, result ->
            if (call.method == "getVersion") {
                @Suppress("DEPRECATION")
                val version = packageManager.getPackageInfo(packageName, 0).versionName
                result.success(version)
            } else {
                result.notImplemented()
            }
        }
        posterSaver = PosterSaver(this, flutterEngine.dartExecutor.binaryMessenger)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/bilibili").setMethodCallHandler { call, result ->
            when {
                call.method == "available" -> result.success(true)
                call.method == "cancel" -> {
                    cancelBilibiliAuth?.invoke()
                    result.success(null)
                }
                call.method != "authorize" -> result.notImplemented()
                bilibiliAuth != null -> result.error("BILIBILI_AUTH_BUSY", "B站授权正在进行", null)
                else -> {
                    val manager = OAuthManager(this, "d7c750df23e3448a", packageName)
                    bilibiliAuth = manager
                    manager.setOAuthCallback(object : OAuthManager.IOauthCallback {
                        override fun onGetCode(code: String?, msg: String?) {
                            if (bilibiliAuth !== manager) return
                            bilibiliTimeout?.let(bilibiliHandler::removeCallbacks)
                            bilibiliTimeout = null
                            cancelBilibiliAuth = null
                            bilibiliAuth = null
                            manager.finish()
                            result.success(code?.takeIf { it.isNotBlank() })
                        }
                    })
                    cancelBilibiliAuth = {
                        if (bilibiliAuth === manager) {
                            bilibiliTimeout?.let(bilibiliHandler::removeCallbacks)
                            bilibiliTimeout = null
                            cancelBilibiliAuth = null
                            bilibiliAuth = null
                            manager.finish()
                            result.success(null)
                        }
                    }
                    try {
                        manager.startOauth()
                        if (bilibiliAuth === manager) {
                            val timeout = Runnable {
                                if (bilibiliAuth === manager) {
                                    bilibiliTimeout = null
                                    cancelBilibiliAuth = null
                                    bilibiliAuth = null
                                    manager.finish()
                                    result.error("BILIBILI_AUTH_TIMEOUT", "B 站授权超时，请重试", null)
                                }
                            }
                            bilibiliTimeout = timeout
                            bilibiliHandler.postDelayed(timeout, 180_000L)
                        }
                    } catch (_: Exception) {
                        cancelBilibiliAuth = null
                        bilibiliAuth = null
                        manager.finish()
                        result.error("BILIBILI_AUTH_FAILED", "无法打开B站授权", null)
                    }
                }
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/alipay").setMethodCallHandler { call, result ->
            if (call.method != "pay") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            val order = call.argument<String>("orderString")
            val sandbox = call.argument<Boolean>("sandbox") ?: false
            if (order.isNullOrBlank() || order.length > 65536) {
                result.error("INVALID_ORDER", "支付订单无效", null)
                return@setMethodCallHandler
            }
            if (!paying.compareAndSet(false, true)) {
                result.error("PAYMENT_BUSY", "已有支付正在进行", null)
                return@setMethodCallHandler
            }
            Thread {
                try {
                    EnvUtils.setEnv(if (sandbox) EnvUtils.EnvEnum.SANDBOX else EnvUtils.EnvEnum.ONLINE)
                    val response = PayTask(this).payV2(order, true)
                    runOnUiThread { result.success(mapOf("resultStatus" to response["resultStatus"])) }
                } catch (_: Exception) {
                    runOnUiThread { result.error("ALIPAY_UNAVAILABLE", "支付宝暂不可用，请刷新确认订单", null) }
                } finally { paying.set(false) }
            }.start()
        }
        // 交接用户选择的卡片/作品素材，不代表第三方账号授权或发布成功。
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/share").setMethodCallHandler { call, result ->
            if (call.method != "shareToApp") {
                result.notImplemented()
                return@setMethodCallHandler
            }
            result.success(
                shareToPackage(
                    pkg = call.argument<String>("package"),
                    text = call.argument<String>("text"),
                    title = call.argument<String>("title") ?: "分享",
                    imageBytes = call.argument<ByteArray>("image"),
                    workBytes = call.argument<ByteArray>("media"),
                    workMime = call.argument<String>("mime"),
                )
            )
        }
        // 定位权限仅用于内容安全与地域合规说明，不读取、不上传坐标。
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "openelf/permissions").setMethodCallHandler { call, result ->
            when (call.method) {
                "locationStatus" -> result.success(if (hasLocationPermission()) "granted" else "denied")
                "requestLocation" -> {
                    if (hasLocationPermission()) {
                        result.success("granted")
                    } else if (locationResult != null) {
                        result.error("LOCATION_BUSY", "定位权限请求正在进行", null)
                    } else {
                        locationResult = result
                        ActivityCompat.requestPermissions(
                            this,
                            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
                            LOCATION_REQUEST,
                        )
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun hasLocationPermission(): Boolean {
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
        return coarse == PackageManager.PERMISSION_GRANTED || fine == PackageManager.PERMISSION_GRANTED
    }

    /// 返回 ok / not_installed / no_receiver / error，由 Flutter 侧决定是否回退系统分享。
    private fun shareToPackage(pkg: String?, text: String?, title: String, imageBytes: ByteArray?, workBytes: ByteArray?, workMime: String?): String {
        if (pkg.isNullOrBlank() || text.isNullOrBlank()) return "error"
        if (pkg !in setOf("com.ss.android.ugc.aweme", "com.smile.gifmaker", "com.tencent.mm", "tv.danmaku.bili")) return "error"
        val bytes = workBytes ?: imageBytes
        val mime = if (workBytes != null) workMime else "image/png"
        if (bytes != null && (bytes.isEmpty() || bytes.size > 50 * 1024 * 1024 || mime !in setOf("video/mp4", "image/png", "image/jpeg", "image/webp"))) return "error"
        val pm = packageManager
        val installed = try {
            pm.getPackageInfo(pkg, 0)
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
        if (!installed) return "not_installed"

        // 以真实素材 MIME 交接，是否接收由目标客户端决定。
        val imageUri = bytes?.takeIf { it.isNotEmpty() }?.let { content ->
            try {
                val dir = File(cacheDir, "stage_share").apply { mkdirs() }
                // Never remove a file a previously opened publisher may still read.
                val extension = when (mime) { "video/mp4" -> "mp4"; "image/jpeg" -> "jpg"; "image/webp" -> "webp"; else -> "png" }
                val file = File(dir, "openelf_${java.util.UUID.randomUUID()}.$extension")
                file.writeBytes(content)
                FileProvider.getUriForFile(this, "$packageName.openelf.fileprovider", file)
            } catch (_: Exception) {
                null
            }
        }
        if (bytes != null && imageUri == null) return "error"
        if (imageUri != null) {
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                setPackage(pkg)
                putExtra(Intent.EXTRA_STREAM, imageUri)
                putExtra(Intent.EXTRA_TEXT, text)
                putExtra(Intent.EXTRA_SUBJECT, title)
                putExtra(Intent.EXTRA_TITLE, title)
                // 部分厂商 App 只认 ClipData 里的 URI 授权，需与 EXTRA_STREAM 同时给出
                clipData = ClipData.newUri(contentResolver, "OpenElf", imageUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            if (intent.resolveActivity(pm) != null) {
                pinShareTarget(intent, pkg)
                try {
                    startActivity(intent)
                    return "ok"
                } catch (_: Exception) {
                    return "error"
                }
            }
            return "no_receiver" // Do not silently replace a video with text.
        }

        val textIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            setPackage(pkg)
            putExtra(Intent.EXTRA_TEXT, text)
            putExtra(Intent.EXTRA_TITLE, title)
        }
        if (textIntent.resolveActivity(pm) == null) return "no_receiver"
        pinShareTarget(textIntent, pkg)
        return try {
            startActivity(textIntent)
            "ok"
        } catch (_: Exception) {
            "error"
        }
    }

    /// 目标应用注册了多个分享入口时，系统会弹英文的「Share / Just once」选择框，
    /// 与本应用的分享面板风格不一致。这里按包名固定到具体 Activity。
    private fun pinShareTarget(intent: Intent, pkg: String) {
        val preferred = when (pkg) {
            "com.ss.android.ugc.aweme", "com.ss.android.ugc.aweme.mobile" -> "OpenPlatformShareRealActivity"
            "com.smile.gifmaker" -> "ThirdPartyShareFriendsActivity"
            else -> return
        }
        val matches = packageManager.queryIntentActivities(intent, 0)
            .filter { it.activityInfo.packageName == pkg }
        if (matches.size <= 1) return
        val picked = matches.firstOrNull { it.activityInfo.name.endsWith(preferred) } ?: return
        intent.component = ComponentName(pkg, picked.activityInfo.name)
    }

    private companion object {
        const val LOCATION_REQUEST = 7001
    }
}
