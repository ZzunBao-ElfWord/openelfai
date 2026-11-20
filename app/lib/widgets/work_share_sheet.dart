import 'dart:async';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:share_plus/share_plus.dart';
import 'package:openelf_douyin_share/openelf_douyin_share.dart';
import '../models/elf.dart';
import '../services/stage_bind_service.dart';
import '../sharing/work_material.dart';
import '../sharing/poster_saver.dart';
import '../services/platform_api.dart';
import 'bilibili_article_dialog.dart';
import 'bilibili_submission_dialog.dart';

enum WorkShareAction {
  saveAlbum,
  douyin,
  kuaishou,
  wechat,
  bilibili,
  bilibiliSubmission,
  workbuddy,
  system,
  copy
}

class WorkShareHelper {
  static Object? _session;
  static Future<void> share(BuildContext context, ElfPost post) async {
    if (_session != null) return;
    final session = Object();
    _session = session;
    void release() {
      if (identical(_session, session)) _session = null;
    }

    final client = http.Client();
    try {
      final action = await showModalBottomSheet<WorkShareAction>(
          context: context,
          isScrollControlled: true,
          builder: (ctx) => WorkShareSheet(canSubmitVideo: post.kind == 'video'));
      if (action == null || !context.mounted) return;
      if (action == WorkShareAction.copy) {
        await Clipboard.setData(
            ClipboardData(text: WorkMaterialLoader.caption(post)));
        if (context.mounted) _message(context, '作品全文已复制');
        return;
      }
      if (action == WorkShareAction.saveAlbum) {
        final material = await _loadWithProgress(context, client, post);
        if (material == null || !context.mounted) return;
        try {
          final result = material.mime == 'video/mp4'
              ? await PosterSaver.saveVideo(material.bytes!)
              : await PosterSaver.save(await _publicationImage(material));
          if (!context.mounted) return;
          switch (result) {
            case PosterSaveResult.gallery:
              _message(context, '已保存到相册，可在系统相册中查看');
            case PosterSaveResult.file:
              _message(context, '已保存到所选位置');
            case PosterSaveResult.cancelled:
              break;
          }
        } catch (_) {
          if (context.mounted) _message(context, '保存到相册失败，请稍后重试');
        }
        return;
      }
      // 哔哩哔哩：先让用户选择直连投稿还是交给客户端。
      // 视频走稿件接口，图文走专栏接口；直连不可用时继续走原有的素材/系统分享。
      var action2 = action;
      if (action == WorkShareAction.bilibili) {
        final isVideo = post.kind == 'video';
        final submit = await showModalBottomSheet<bool>(
            context: context,
            backgroundColor: Theme.of(context).colorScheme.surface,
            shape: const RoundedRectangleBorder(
                borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
            builder: (ctx) => _BilibiliChoiceSheet(isVideo: isVideo));
        if (submit == null || !context.mounted) return;
        if (submit) {
          if (isVideo) {
            final available = await BilibiliSubmissionDialog.channel
                .invokeMethod<bool>('available');
            if (!context.mounted) return;
            if (available != true) {
              _message(context, '请在 iPhone 真机上授权并投稿');
              return;
            }
            final enabled =
                await PlatformApi.instance.bilibiliSubmissionEnabled();
            if (!context.mounted) return;
            if (!enabled) {
              _message(context, 'B站投稿服务暂未启用');
              return;
            }
            final material = await _loadWithProgress(context, client, post);
            if (!context.mounted || material?.bytes == null) return;
            await showDialog<void>(
              context: context,
              barrierDismissible: false,
              builder: (_) => BilibiliSubmissionDialog(
                video: material!.bytes!,
                description: post.body,
              ),
            );
            return;
          }
          var available = false;
          try {
            available = await BilibiliSubmissionDialog.channel
                    .invokeMethod<bool>('available') ==
                true;
          } catch (_) {}
          if (!context.mounted) return;
          if (available) {
            final enabled =
                await PlatformApi.instance.bilibiliArticleEnabled();
            if (!context.mounted) return;
            if (enabled) {
              final material = await _loadWithProgress(context, client, post);
              if (!context.mounted || material == null) return;
              final image = await _publicationImage(material);
              if (!context.mounted) return;
              await showDialog<void>(
                context: context,
                barrierDismissible: false,
                builder: (_) => BilibiliArticleDialog(
                  image: image,
                  body: post.body,
                  link: 'https://openelfai.com/e/?id='
                      '${Uri.encodeQueryComponent(post.elfId)}',
                ),
              );
              return;
            }
            _message(context, 'B站专栏投稿暂未启用，改用系统分享');
          } else {
            _message(context, '当前设备不支持B站授权投稿，改用系统分享');
          }
        }
        action2 = WorkShareAction.bilibili;
      }
      final douyin = action2 == WorkShareAction.douyin;
      if (douyin) {
        final accepted = await showDialog<bool>(
            context: context,
            builder: (ctx) => AlertDialog(
                    title: const Text('交给抖音发布'),
                    content: const Text(
                        '同意后准备本次作品素材，并在支持的设备上调用抖音官方分享 SDK。请在抖音内确认发布和 AI 生成标识；不会绑定账号或自动发布。文案可在分享面板复制，是否预填由平台决定。'),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(ctx),
                          child: const Text('取消')),
                      TextButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          child: const Text('同意并继续'))
                    ]));
        if (accepted != true || !context.mounted) return;
      }
      final media = MediaQuery.sizeOf(context);
      final origin = Rect.fromCenter(
          center: media.center(Offset.zero), width: 1, height: 1);
      final material = await _loadWithProgress(context, client, post);
      if (material == null || !context.mounted) return;
      if (douyin &&
          !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.android) {
        if (await OpenElfDouyinShare.availability() != 'ready') {
          _message(context, '请安装抖音主版后重试，未发布作品');
          return;
        }
        final video = material.mime == 'video/mp4';
        final bytes =
            video ? material.bytes! : await _publicationImage(material);
        if (!context.mounted) return;
        release();
        final outcome = await OpenElfDouyinShare.shareWork(bytes, video: video);
        if (context.mounted && outcome != 'cancelled')
          _message(
              context,
              outcome == 'handedOff'
                  ? '抖音已处理分享请求，请在抖音内核对发布状态'
                  : '抖音未确认交接，请重试；未标记为已发布');
        return;
      }
      final platform = switch (action2) {
        WorkShareAction.kuaishou => StagePlatform.kuaishou,
        WorkShareAction.wechat => StagePlatform.wechat,
        WorkShareAction.bilibili => StagePlatform.bilibili,
        _ => null,
      };
      if (platform != null &&
          !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.android) {
        // 快手只有图片/视频接收器，纯文字作品先转成分享卡片图再交接。
        var bytes = material.bytes;
        var mime = material.mime;
        if (bytes == null || bytes.isEmpty) {
          try {
            bytes = await _publicationImage(material);
            mime = 'image/png';
          } catch (_) {
            bytes = null;
          }
        }
        if (!context.mounted) return;
        release();
        final status = await StageShareService.shareToApp(
            platform: platform,
            text: material.text,
            mediaBytes: bytes,
            mimeType: mime,
            title: 'AI 创作作品');
        if (!context.mounted) return;
        if (status == StageShareStatus.ok) {
          _message(context, '已交给${platform.label}，请在该应用中确认；不代表已发布');
          return;
        }
        // 区分「没装」和「装了但不接收这类素材」，避免误报成未安装。
        final reason = switch (status) {
          StageShareStatus.notInstalled => '设备上未检测到${platform.label}。',
          StageShareStatus.noReceiver => '${platform.label}不支持直接接收这类作品素材。',
          StageShareStatus.unsupported => '当前平台无法直接交给${platform.label}。',
          _ => '${platform.label}没有完成这次接收。',
        };
        final fallback = await showDialog<bool>(
            context: context,
            builder: (ctx) => AlertDialog(
                    title: const Text('未能交给目标平台'),
                    content: Text('$reason 是否改用系统分享自行选择应用？'),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(ctx),
                          child: const Text('取消')),
                      TextButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          child: const Text('系统分享'))
                    ]));
        if (fallback != true || !context.mounted) return;
      } else if (douyin) {
        // Existing iOS profile-card SDK remains unchanged. Work media uses the
        // system share extension until native work publishing is verified there.
        _message(context, '本设备通过系统面板交接作品，请自行选择目标应用');
      }
      release();
      if (material.bytes == null) {
        await Share.share(material.text, sharePositionOrigin: origin);
      } else {
        await Share.shareXFiles([
          XFile.fromData(material.bytes!,
              name: material.filename, mimeType: material.mime)
        ], text: material.text, sharePositionOrigin: origin);
      }
    } on PlatformApiException catch (error) {
      if (context.mounted) _message(context, error.message);
    } on FormatException catch (error) {
      if (context.mounted) _message(context, error.message);
    } catch (_) {
      if (context.mounted) _message(context, '作品分享未完成，未标记为已发布，请重试');
    } finally {
      client.close();
      release();
    }
  }

  static void _message(BuildContext context, String message) =>
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(message)));

  static Future<WorkMaterial?> _loadWithProgress(
      BuildContext context, http.Client client, ElfPost post) async {
    final navigator = Navigator.of(context, rootNavigator: true);
    var cancelled = false;
    late DialogRoute<void> route;
    route = DialogRoute<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) => PopScope(
            canPop: false,
            child: AlertDialog(
              title: const Text('准备作品素材'),
              content: const Row(children: [
                SizedBox(
                    width: 24, height: 24, child: CircularProgressIndicator()),
                SizedBox(width: 16),
                Expanded(child: Text('正在下载本次作品，网络较慢时请稍候。不会自动发布。'))
              ]),
              actions: [
                TextButton(
                    onPressed: () {
                      cancelled = true;
                      client.close();
                      if (route.isActive) navigator.removeRoute(route);
                    },
                    child: const Text('取消'))
              ],
            )));
    unawaited(navigator.push(route));
    try {
      final material = await WorkMaterialLoader(client).load(post);
      return cancelled ? null : material;
    } catch (_) {
      if (cancelled) return null;
      rethrow;
    } finally {
      if (route.isActive) navigator.removeRoute(route);
    }
  }

  static Future<Uint8List> _publicationImage(WorkMaterial material) async {
    if (material.bytes != null) {
      if (material.bytes!.length > 8 * 1024 * 1024)
        throw const FormatException('图片超过8MB，请压缩后再分享');
      final codec = await ui.instantiateImageCodec(material.bytes!);
      try {
        final frame = await codec.getNextFrame();
        try {
          final png =
              await frame.image.toByteData(format: ui.ImageByteFormat.png);
          if (png == null || png.lengthInBytes > 8 * 1024 * 1024)
            throw const FormatException('图片无法转换为可分享格式');
          return png.buffer.asUint8List(png.offsetInBytes, png.lengthInBytes);
        } finally {
          frame.image.dispose();
        }
      } finally {
        codec.dispose();
      }
    }
    // Text becomes a complete work image, not an AI profile-card excerpt.
    final painter = TextPainter(
        text: TextSpan(
            text: material.text,
            style: const TextStyle(
                color: Colors.black, fontSize: 28, height: 1.5)),
        textDirection: TextDirection.ltr)
      ..layout(maxWidth: 648);
    try {
      final height = (painter.height + 72).ceil().clamp(360, 2100);
      if (painter.height + 72 > 2100)
        throw const FormatException('正文较长，请先复制作品全文后在平台编辑；未截断或发送部分正文');
      final recorder = ui.PictureRecorder();
      final canvas = Canvas(recorder)
        ..drawRect(Rect.fromLTWH(0, 0, 720, height.toDouble()),
            Paint()..color = Colors.white);
      painter.paint(canvas, const Offset(36, 36));
      final picture = recorder.endRecording();
      final image = await picture.toImage(720, height);
      picture.dispose();
      try {
        final png = await image.toByteData(format: ui.ImageByteFormat.png);
        if (png == null) throw const FormatException('作品图片生成失败');
        return png.buffer.asUint8List(png.offsetInBytes, png.lengthInBytes);
      } finally {
        image.dispose();
      }
    } finally {
      painter.dispose();
    }
  }
}

class WorkShareSheet extends StatelessWidget {
  const WorkShareSheet({super.key, this.canSubmitVideo = false});
  final bool canSubmitVideo;

  /// 与 iOS 分享面板一致的视觉：主行动是平台大图标，次要行动在下排。
  /// 状态副标题（已绑定/未绑定等）不展示，避免出现误导性的接入状态。
  /// 哔哩哔哩只保留一个入口，视频作品的「授权投稿」在点开后再选。
  List<(WorkShareAction, String, String)> get _primaryItems => [
        (WorkShareAction.bilibili, '哔哩哔哩', '选择授权投稿或交给客户端'),
        (WorkShareAction.douyin, '抖音', '编辑／发布作品'),
        (WorkShareAction.kuaishou, '快手', '交接原始素材，需客户端支持'),
        (WorkShareAction.wechat, '微信', '交给微信确认发送'),
        (WorkShareAction.workbuddy, 'WorkBuddy', '通过系统分享自行选择'),
      ];

  List<(WorkShareAction, String, String)> get _secondaryItems => [
        (WorkShareAction.saveAlbum, '保存到相册', '存入系统相册，可自行管理'),
        (WorkShareAction.copy, '复制作品全文', '包含 AI 生成标识和回流链接'),
        (WorkShareAction.system, '系统分享', '选择设备支持的应用'),
      ];

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(children: [
              const SizedBox(width: 48),
              Expanded(
                child: Text('分享至',
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleLarge),
              ),
              IconButton(
                key: const ValueKey('work-share-close'),
                tooltip: '关闭分享',
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.close),
              ),
            ]),
            const SizedBox(height: 14),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (final (action, label, description) in _primaryItems)
                    _platformItem(context, action, label, description),
                ],
              ),
            ),
            const SizedBox(height: 16),
            const Divider(height: 1),
            const SizedBox(height: 14),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                for (final (action, label, description) in _secondaryItems)
                  _utilityItem(context, action, label, description),
              ],
            ),
            const SizedBox(height: 14),
            Text('仅分享当前作品与所选内容摘要，不会自动发布或绑定账号。',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
      ),
    );
  }

  /// 主行动：圆形品牌图标 + 名称，和 iOS 分享面板一致。
  Widget _platformItem(BuildContext context, WorkShareAction action,
      String label, String description) {
    final colors = Theme.of(context).colorScheme;
    return SizedBox(
      width: 80,
      child: Tooltip(
        message: description,
        child: InkWell(
          key: ValueKey('work-share-${action.name}'),
          borderRadius: BorderRadius.circular(12),
          onTap: () => Navigator.pop(context, action),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(children: [
              CircleAvatar(
                radius: 26,
                backgroundColor: colors.surfaceContainerHighest,
                child: Image.asset(
                  'assets/brand/share_${_brandOf(action)}.png',
                  width: 30,
                  height: 30,
                  fit: BoxFit.contain,
                  excludeFromSemantics: true,
                ),
              ),
              const SizedBox(height: 8),
              Text(label, style: const TextStyle(fontSize: 12)),
            ]),
          ),
        ),
      ),
    );
  }

  /// 次要行动：更小的圆形图标，不带状态。
  Widget _utilityItem(
      BuildContext context, WorkShareAction action, String label,
      String description) {
    final colors = Theme.of(context).colorScheme;
    return SizedBox(
      width: 86,
      child: Tooltip(
        message: description,
        child: InkWell(
          key: ValueKey('work-share-${action.name}'),
          borderRadius: BorderRadius.circular(12),
          onTap: () => Navigator.pop(context, action),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Column(children: [
              CircleAvatar(
                radius: 20,
                backgroundColor: colors.surfaceContainerHighest,
                child: Icon(
                  switch (action) {
                    WorkShareAction.saveAlbum => Icons.download_outlined,
                    WorkShareAction.copy => Icons.link,
                    _ => Icons.ios_share,
                  },
                  size: 22,
                  color: colors.primary,
                ),
              ),
              const SizedBox(height: 7),
              Text(label,
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 12)),
            ]),
          ),
        ),
      ),
    );
  }

  static String _brandOf(WorkShareAction action) => switch (action) {
        WorkShareAction.bilibiliSubmission => WorkShareAction.bilibili.name,
        _ => action.name,
      };
}

/// 哔哩哔哩的处理方式选择：底部面板，两个带说明的选项，避免三个按钮挤一行。
/// 视频作品提交视频稿件，非视频作品提交 B 站专栏（图文）。
class _BilibiliChoiceSheet extends StatelessWidget {
  const _BilibiliChoiceSheet({required this.isVideo});

  final bool isVideo;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: colors.outlineVariant,
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            const SizedBox(height: 16),
            const Text('哔哩哔哩',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text('选择这次的处理方式',
                style: TextStyle(fontSize: 12, color: colors.onSurfaceVariant)),
            const SizedBox(height: 16),
            _option(
              context,
              icon: Icons.cloud_upload_outlined,
              title: '授权投稿',
              subtitle: isVideo
                  ? '授权 B 站账号，直接提交视频稿件'
                  : '授权 B 站账号，以 B 站专栏（图文）提交',
              value: true,
            ),
            const SizedBox(height: 10),
            _option(
              context,
              icon: Icons.open_in_new,
              title: '交给客户端',
              subtitle: '打开 B 站客户端，由你自行处理',
              value: false,
            ),
            const SizedBox(height: 6),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('取消'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _option(
    BuildContext context, {
    required IconData icon,
    required String title,
    required String subtitle,
    required bool value,
  }) {
    final colors = Theme.of(context).colorScheme;
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () => Navigator.pop(context, value),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: colors.outlineVariant),
        ),
        child: Row(children: [
          CircleAvatar(
            radius: 18,
            backgroundColor: colors.surfaceContainerHighest,
            child: Icon(icon, size: 19, color: colors.primary),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: const TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(subtitle,
                    style: TextStyle(
                        fontSize: 11.5, color: colors.onSurfaceVariant)),
              ],
            ),
          ),
          Icon(Icons.chevron_right, size: 18, color: colors.onSurfaceVariant),
        ]),
      ),
    );
  }
}
