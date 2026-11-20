import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../services/platform_api.dart';

class BilibiliSubmissionDialog extends StatefulWidget {
  const BilibiliSubmissionDialog({
    super.key,
    required this.video,
    required this.description,
  });

  final Uint8List video;
  final String description;

  static const channel = MethodChannel('openelf/bilibili');

  @override
  State<BilibiliSubmissionDialog> createState() =>
      _BilibiliSubmissionDialogState();
}

class _BilibiliSubmissionDialogState extends State<BilibiliSubmissionDialog> {
  final _title = TextEditingController();
  final _tags = TextEditingController();
  late final _description = TextEditingController(
    text:
        '内容由 AI 生成\n${String.fromCharCodes(widget.description.runes.take(238))}',
  );
  final _api = PlatformApi.instance;
  final _categories = <int, String>{};
  String? _session;
  String? _resourceId;
  String _status = '等待 B 站审核';
  String? _message;
  int? _category;
  Uint8List? _cover;
  bool _png = false;
  bool _busy = false;
  bool _authorizing = false;
  bool _checkBilibili = false;

  @override
  void dispose() {
    _title.dispose();
    _tags.dispose();
    _description.dispose();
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
        _message = error.message;
        if (error.code == 'BILIBILI_SESSION_EXPIRED') {
          _session = null;
        }
        if (error.code == 'BILIBILI_UNKNOWN' ||
            error.code == 'BILIBILI_SUBMISSION_PENDING' ||
            error.code == 'BILIBILI_RESULT_UNKNOWN') {
          _checkBilibili = true;
        }
      });
    } on PlatformException catch (error) {
      if (mounted) setState(() => _message = error.message ?? '操作失败，请重试');
    } catch (_) {
      if (mounted) setState(() => _message = '操作失败，请重试');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _authorize() => _run(() async {
        setState(() => _authorizing = true);
        try {
          final code = await BilibiliSubmissionDialog.channel
              .invokeMethod<String>('authorize');
          if (!mounted) return;
          if (code == null || code.isEmpty) {
            setState(() => _message = '未完成 B 站授权，可关闭或重试。');
            return;
          }
          final result = await _api.authorizeBilibili(code);
          final categories = result['categories'];
          if (!mounted) return;
          if (categories is! List || result['sessionId'] is! String) {
            throw const PlatformApiException(
                'BILIBILI_CATEGORIES', 'B站分区暂不可用');
          }
          final options = <int, String>{};
          for (final parent in categories.whereType<Map>()) {
            final children = parent['children'];
            if (children is! List) continue;
            for (final child in children.whereType<Map>()) {
              final id = child['id'];
              final name = child['name'];
              if (id is int && id > 0 && name is String) {
                options[id] = "${parent['name']} · $name";
              }
            }
          }
          if (options.isEmpty) {
            throw const PlatformApiException(
                'BILIBILI_CATEGORIES', 'B站分区暂不可用');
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

  /// 关闭对话框或返回时释放原生侧仍在等待的授权请求。
  Future<void> _cancelNativePending() async {
    try {
      await BilibiliSubmissionDialog.channel.invokeMethod<void>('cancel');
    } catch (_) {}
  }

  Future<void> _pickCover() => _run(() async {
        final image =
            await ImagePicker().pickImage(source: ImageSource.gallery);
        if (image == null || !mounted) return;
        if (await image.length() > 5000000) {
          throw const PlatformApiException('BILIBILI_COVER', '封面不得超过 5 MB');
        }
        final bytes = await image.readAsBytes();
        final png = bytes.length >= 8 &&
            bytes[0] == 137 &&
            bytes[1] == 80 &&
            bytes[2] == 78 &&
            bytes[3] == 71;
        final jpeg = bytes.length >= 3 &&
            bytes[0] == 255 &&
            bytes[1] == 216 &&
            bytes[2] == 255;
        if (!png && !jpeg) {
          throw const PlatformApiException(
              'BILIBILI_COVER', '请选择 PNG 或 JPEG 封面');
        }
        if (mounted) {
          setState(() {
            _cover = bytes;
            _png = png;
          });
        }
      });

  Future<void> _submit() => _run(() async {
        final title = _title.text.trim();
        final tags = _tags.text.replaceAll('，', ',').trim();
        final category = _category;
        final cover = _cover;
        if (title.isEmpty ||
            tags.isEmpty ||
            category == null ||
            cover == null) {
          throw const PlatformApiException(
              'BILIBILI_FORM', '请填写标题和标签，并选择分区及封面');
        }
        final result = await _api.submitBilibili(
          sessionId: _session!,
          title: title,
          description: _description.text.trim(),
          category: category,
          tags: tags,
          video: widget.video,
          cover: cover,
          pngCover: _png,
        );
        if (mounted) setState(() => _resourceId = result);
      });

  @override
  Widget build(BuildContext context) {
    final submitted = _resourceId != null;
    return PopScope(
      canPop: !_busy || _authorizing,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop && _authorizing) _cancelNativePending();
      },
      child: AlertDialog(
        title: const Text('投稿到哔哩哔哩'),
        content: SingleChildScrollView(
            child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (submitted)
              Text('已提交。$_status。稿件编号 $_resourceId')
            else if (_session == null)
              const Text('授权 B 站账号后，填写稿件信息并确认投稿。')
            else if (!_checkBilibili) ...[
              TextField(
                  controller: _title,
                  maxLength: 80,
                  decoration: const InputDecoration(labelText: '标题')),
              TextField(
                  controller: _description,
                  maxLength: 250,
                  maxLines: 2,
                  decoration: const InputDecoration(labelText: '简介')),
              TextField(
                  controller: _tags,
                  maxLength: 200,
                  decoration: const InputDecoration(labelText: '标签，用逗号分隔')),
              DropdownButtonFormField<int>(
                initialValue: _category,
                isExpanded: true,
                decoration: const InputDecoration(labelText: '分区'),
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
              TextButton(
                  onPressed: _busy ? null : _pickCover,
                  child: Text(_cover == null ? '选择封面' : '更换已选封面')),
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
              onPressed: _busy
                  ? null
                  : () => _run(() async {
                        final status =
                            await _api.bilibiliSubmissionStatus(_session!);
                        if (mounted) setState(() => _status = status);
                      }),
              child: const Text('查询审核状态'),
            ),
          if (submitted && RegExp(r'^BV[a-zA-Z0-9]+$').hasMatch(_resourceId!))
            TextButton(
                onPressed: () async {
                  final url =
                      Uri.https('www.bilibili.com', '/video/$_resourceId');
                  await Clipboard.setData(ClipboardData(text: url.toString()));
                  if (mounted) setState(() => _message = '稿件链接已复制');
                },
                child: const Text('复制稿件链接'))
          else if (!submitted && !_checkBilibili)
            FilledButton(
                onPressed:
                    _busy ? null : (_session == null ? _authorize : _submit),
                child: Text(_session == null ? '授权 B 站账号' : '确认投稿')),
        ],
      ),
    );
  }
}
