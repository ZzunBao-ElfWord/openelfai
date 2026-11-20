import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/platform_api.dart';

/// B站专栏（图文）直连投稿：作者确认后上传作品图片并提交文章，不自动发布。
class BilibiliArticleDialog extends StatefulWidget {
  const BilibiliArticleDialog({
    super.key,
    required this.image,
    required this.body,
    required this.link,
  });

  /// 作品卡片 PNG，作为专栏配图。
  final Uint8List image;

  /// 作品正文，用于预填标题、简介和正文。
  final String body;

  /// 回流链接，随简介和正文一起提交。
  final String link;

  static const channel = MethodChannel('openelf/bilibili');
  static const _minLength = 200;

  @override
  State<BilibiliArticleDialog> createState() => _BilibiliArticleDialogState();
}

class _BilibiliArticleDialogState extends State<BilibiliArticleDialog> {
  static String _compose(String body, String link) {
    final text = body.trim();
    return '${text.isEmpty ? '' : '$text\n\n'}'
        '本内容由 AI 生成，来自 OpenElf\n$link';
  }

  static String _titleHint(String body) {
    final text = body.replaceAll(RegExp(r'\s+'), ' ').trim();
    return String.fromCharCodes(text.runes.take(20));
  }

  late final _title = TextEditingController(text: _titleHint(widget.body));
  late final _summary =
      TextEditingController(text: _compose(widget.body, widget.link));
  late final _content =
      TextEditingController(text: _compose(widget.body, widget.link));
  final _tags = TextEditingController();
  final _api = PlatformApi.instance;
  final _categories = <int, String>{};
  String? _session;
  String? _articleId;
  String? _articleUrl;
  String? _message;
  int? _category;
  bool _busy = false;
  bool _authorizing = false;
  bool _checkBilibili = false;

  bool get _imageTooLarge => widget.image.length > 5 * 1024 * 1024;

  bool get _canSubmit =>
      !_imageTooLarge &&
      _title.text.trim().isNotEmpty &&
      _title.text.trim().runes.length <= 40 &&
      _category != null &&
      _summary.text.trim().runes.length >= BilibiliArticleDialog._minLength &&
      _content.text.trim().runes.length >= BilibiliArticleDialog._minLength &&
      _content.text.trim().runes.length <= 40000;

  @override
  void dispose() {
    _title.dispose();
    _summary.dispose();
    _content.dispose();
    _tags.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() task) async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await task();
    } on PlatformApiException catch (error) {
      if (!mounted) return;
      setState(() {
        if (error.code == 'BILIBILI_SESSION_EXPIRED') {
          _session = null;
          _message = 'B站授权已过期，请重新授权后提交。';
        } else if (error.code == 'NETWORK_ERROR') {
          _message = '网络连接失败，请检查网络后重试，未确认已提交。';
        } else {
          _message = error.message;
        }
        if (error.code == 'BILIBILI_UNKNOWN' ||
            error.code == 'BILIBILI_SUBMISSION_PENDING' ||
            error.code == 'BILIBILI_RESULT_UNKNOWN') {
          _checkBilibili = true;
        }
      });
    } on PlatformException catch (error) {
      if (mounted) {
        setState(() => _message = error.message ?? '操作失败，请重试');
      }
    } catch (_) {
      if (mounted) setState(() => _message = '操作失败，请重试');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _authorize() => _run(() async {
        setState(() => _authorizing = true);
        try {
          final code =
              await BilibiliArticleDialog.channel.invokeMethod<String>('authorize');
          if (!mounted) return;
          if (code == null || code.isEmpty) {
            setState(() => _message = '未完成 B 站授权，可关闭或重试。');
            return;
          }
          final result = await _api.bilibiliArticleAuthorize(code);
          final categories = result['categories'];
          if (!mounted) return;
          if (categories is! List || result['sessionId'] is! String) {
            throw const PlatformApiException(
                'BILIBILI_CATEGORIES', 'B站专栏分类暂不可用，请确认账号已开通专栏权限');
          }
          final options = <int, String>{};
          for (final item in categories.whereType<Map>()) {
            final rawId = item['id'];
            final id = rawId is int ? rawId : int.tryParse('$rawId');
            final name = item['name'];
            if (id != null && id > 0 && name is String && name.trim().isNotEmpty) {
              options[id] = name.trim();
            }
          }
          if (options.isEmpty) {
            throw const PlatformApiException(
                'BILIBILI_CATEGORIES', 'B站专栏分类暂不可用，请确认账号已开通专栏权限');
          }
          setState(() {
            _session = result['sessionId'] as String;
            _categories
              ..clear()
              ..addAll(options);
            _category = null;
          });
        } finally {
          if (mounted) setState(() => _authorizing = false);
        }
      });

  /// 取消正在等待的 B 站授权，避免原生回调未到达时对话框被进度条锁死。
  Future<void> _cancelAuthorize() async {
    await _cancelNativePending();
    if (!mounted) return;
    setState(() {
      _authorizing = false;
      _busy = false;
      _message = '已取消 B 站授权，可重试';
    });
  }

  Future<void> _cancelNativePending() async {
    try {
      await BilibiliArticleDialog.channel.invokeMethod<void>('cancel');
    } catch (_) {}
  }

  Future<void> _submit() => _run(() async {
        if (!_canSubmit) {
          throw const PlatformApiException(
              'BILIBILI_FORM', '请补足标题、分类，简介和正文各至少 200 字');
        }
        final articleId = await _api.bilibiliArticleSubmit(
          sessionId: _session!,
          title: _title.text.trim(),
          category: _category!,
          summary: _summary.text.trim(),
          content: _content.text.trim(),
          tags: _tags.text.replaceAll('，', ',').trim(),
          image: widget.image,
          png: true,
        );
        if (mounted) {
          setState(() {
            _articleId = articleId;
            _articleUrl = 'https://www.bilibili.com/read/cv$articleId';
          });
        }
      });

  String _counter(String text) {
    final length = text.trim().runes.length;
    if (length < BilibiliArticleDialog._minLength) {
      return '$length 字，还差 ${BilibiliArticleDialog._minLength - length} 字';
    }
    return '$length 字';
  }

  @override
  Widget build(BuildContext context) {
    final submitted = _articleId != null;
    return PopScope(
      canPop: !_busy || _authorizing,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop && _authorizing) _cancelNativePending();
      },
      child: AlertDialog(
        title: const Text('B站专栏（图文）投稿'),
        content: SingleChildScrollView(
            child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (submitted) ...[
              Text('已提交到 B 站专栏。文章编号 $_articleId'),
              const SizedBox(height: 8),
              SelectableText(_articleUrl!),
              const SizedBox(height: 8),
              const Text('B 站专栏需审核，审核状态请到 B 站创作中心查看。'),
            ] else if (_session == null) ...[
              const Text('授权 B 站账号后，填写专栏信息并确认提交。不会自动发布。'),
              if (_imageTooLarge)
                const Text('作品图片超过 5 MB，无法直接投稿，请改用系统分享。'),
            ] else if (!_checkBilibili) ...[
              TextField(
                  controller: _title,
                  maxLength: 40,
                  decoration: const InputDecoration(labelText: '标题')),
              if (_imageTooLarge)
                const Text('作品图片超过 5 MB，无法直接投稿，请改用系统分享。')
              else
                const Text('将使用当前作品卡片作为专栏配图。'),
              DropdownButtonFormField<int>(
                initialValue: _category,
                isExpanded: true,
                decoration: const InputDecoration(labelText: '专栏分类'),
                items: [
                  for (final entry in _categories.entries)
                    DropdownMenuItem(
                        value: entry.key,
                        child:
                            Text(entry.value, overflow: TextOverflow.ellipsis))
                ],
                onChanged:
                    _busy ? null : (id) => setState(() => _category = id),
              ),
              const SizedBox(height: 8),
              TextField(
                  controller: _summary,
                  maxLines: 3,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: '简介')),
              Text(_counter(_summary.text),
                  style: Theme.of(context).textTheme.bodySmall),
              TextField(
                  controller: _content,
                  maxLines: 6,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: '正文')),
              Text(_counter(_content.text),
                  style: Theme.of(context).textTheme.bodySmall),
              TextField(
                  controller: _tags,
                  maxLength: 200,
                  decoration:
                      const InputDecoration(labelText: '标签，用逗号分隔，可留空')),
            ],
            if (_busy) const LinearProgressIndicator(),
            if (_message != null) Text(_message!),
          ],
        )),
        actions: [
          if (_authorizing)
            TextButton(
                onPressed: _cancelAuthorize, child: const Text('取消授权')),
          TextButton(
              onPressed: (_busy && !_authorizing)
                  ? null
                  : () {
                      if (_authorizing) _cancelNativePending();
                      Navigator.pop(context);
                    },
              child: Text(submitted ? '完成' : '关闭')),
          if (submitted)
            TextButton(
                onPressed: () async {
                  await Clipboard.setData(
                      ClipboardData(text: _articleUrl!));
                  if (mounted) {
                    setState(() => _message = '文章链接已复制，可在浏览器打开');
                  }
                },
                child: const Text('复制文章链接'))
          else if (!_checkBilibili)
            FilledButton(
                onPressed: (_busy ||
                        _imageTooLarge ||
                        (_session != null && !_canSubmit))
                    ? null
                    : (_session == null ? _authorize : _submit),
                child: Text(_session == null ? '授权 B 站账号' : '确认投稿')),
        ],
      ),
    );
  }
}
