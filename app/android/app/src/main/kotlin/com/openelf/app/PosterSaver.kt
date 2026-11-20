package com.openelf.app

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

/** Own media writes only; no READ_MEDIA_* or storage permissions. */
class PosterSaver(private val activity: Activity, messenger: BinaryMessenger) {
    private data class Target(
        val argument: String,
        val mime: String,
        val extension: String,
        val relativeDir: String,
        val maxBytes: Int,
        val valid: (ByteArray) -> Boolean,
    )

    private var pending: MethodChannel.Result? = null
    private var pendingBytes: ByteArray? = null
    private var pendingTarget: Target? = null
    private val requestCode = 5817

    init {
        MethodChannel(messenger, "openelf/poster").setMethodCallHandler { call, result ->
            val target = when (call.method) {
                "save" -> imageTarget
                "saveVideo" -> videoTarget
                else -> null
            }
            if (target == null) { result.notImplemented(); return@setMethodCallHandler }
            val bytes = call.argument<ByteArray>(target.argument)
            if (bytes == null || bytes.size !in 8..target.maxBytes || !target.valid(bytes)) {
                result.error("INVALID_MEDIA", "分享文件无效", null)
                return@setMethodCallHandler
            }
            if (pending != null) {
                result.error("SAVE_BUSY", "文件正在保存", null)
                return@setMethodCallHandler
            }
            pending = result
            val filename = "OpenElf_${System.currentTimeMillis()}.${target.extension}"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Thread { insertIntoMediaStore(target, bytes, filename) }.start()
            } else {
                pendingBytes = bytes
                pendingTarget = target
                try {
                    activity.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = target.mime
                        putExtra(Intent.EXTRA_TITLE, filename)
                    }, requestCode)
                } catch (_: Exception) { fail() }
            }
        }
    }

    /** Android 10+ writes straight to the shared media collection, then publishes. */
    private fun insertIntoMediaStore(target: Target, bytes: ByteArray, filename: String) {
        val resolver = activity.contentResolver
        val collection = if (target.mime.startsWith("video/"))
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        else
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        var uri: android.net.Uri? = null
        try {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, filename)
                put(MediaStore.MediaColumns.MIME_TYPE, target.mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, target.relativeDir)
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            uri = resolver.insert(collection, values) ?: throw IllegalStateException()
            (resolver.openOutputStream(uri) ?: throw IllegalStateException()).use { it.write(bytes) }
            val published = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            check(resolver.update(uri, published, null, null) == 1)
            activity.runOnUiThread { finish("gallery") }
        } catch (_: Exception) {
            uri?.let { try { resolver.delete(it, null, null) } catch (_: Exception) {} }
            activity.runOnUiThread { fail() }
        }
    }

    fun handleActivityResult(code: Int, resultCode: Int, data: Intent?) {
        if (code != requestCode || pending == null) return
        val bytes = pendingBytes
        val target = pendingTarget
        pendingBytes = null
        pendingTarget = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) { finish("cancelled"); return }
        if (bytes == null || target == null) { fail(); return }
        Thread {
            try {
                (activity.contentResolver.openOutputStream(uri) ?: throw IllegalStateException()).use { it.write(bytes) }
                activity.runOnUiThread { finish("file") }
            } catch (_: Exception) { activity.runOnUiThread { fail() } }
        }.start()
    }

    private fun finish(value: String) {
        val result = pending
        pending = null
        pendingBytes = null
        pendingTarget = null
        result?.success(value)
    }

    private fun fail() {
        val result = pending
        pending = null
        pendingBytes = null
        pendingTarget = null
        result?.error("SAVE_FAILED", "文件保存失败", null)
    }

    private companion object {
        val imageTarget = Target(
            argument = "png",
            mime = "image/png",
            extension = "png",
            relativeDir = Environment.DIRECTORY_PICTURES + "/OpenElf",
            maxBytes = 10 * 1024 * 1024,
            valid = { bytes ->
                bytes.size >= 8 &&
                    bytes.copyOfRange(0, 8).contentEquals(
                        byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10),
                    )
            },
        )

        val videoTarget = Target(
            argument = "mp4",
            mime = "video/mp4",
            extension = "mp4",
            relativeDir = Environment.DIRECTORY_MOVIES + "/OpenElf",
            maxBytes = 50 * 1024 * 1024,
            valid = { bytes ->
                bytes.size >= 12 && String(bytes, 4, 4, Charsets.US_ASCII) == "ftyp"
            },
        )
    }
}
