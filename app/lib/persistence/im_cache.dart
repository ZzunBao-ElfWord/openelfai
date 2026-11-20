import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../models/im.dart';

/// IM 本地缓存：把最近会话与消息写成 JSON 文件，登录后先用本地数据渲染，
/// 再用服务端的增量接口补齐。按账号分目录存放，退出登录时整体删除。
///
/// 私钥不在这里——它只存在于系统安全存储（Keychain / Keystore）。
class ImCache {
  ImCache._();

  /// 仅供单测：绕开单例，验证落盘后重新打开的读取结果。
  ImCache.forTest();

  static final instance = ImCache._();

  static const _version = 1;
  static const _fileName = 'im_cache.json';
  static const maxMessagesPerConversation = 200;
  static const _flushDelay = Duration(milliseconds: 500);

  File? _file;
  String? _userId;
  Timer? _timer;
  String? _pending;
  Map<String, dynamic> _data = const {};

  String? get userId => _userId;
  bool get isOpen => _file != null;

  /// 打开指定账号的缓存目录；换账号时先清掉上一个账号的落盘数据。
  /// [directory] 仅供单测注入临时目录，正常运行走应用支持目录。
  Future<void> open(String userId, {Directory? directory}) async {
    if (_userId == userId && _file != null) return;
    if (_userId != null && _userId != userId) {
      await clear();
    }
    _userId = userId;
    _data = const {};
    try {
      final dir = directory ??
          Directory(p.join((await getApplicationSupportDirectory()).path, 'im', userId));
      await dir.create(recursive: true);
      _file = File(p.join(dir.path, _fileName));
      await _read();
    } catch (_) {
      _file = null;
    }
  }

  Future<void> _read() async {
    final file = _file;
    if (file == null) return;
    try {
      if (!await file.exists()) return;
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is Map<String, dynamic> && decoded['version'] == _version) {
        _data = decoded;
      }
    } catch (_) {
      _data = const {};
    }
  }

  List<ImConversation> loadConversations() {
    final raw = _data['conversations'];
    if (raw is! List) return const [];
    final result = <ImConversation>[];
    for (final item in raw) {
      if (item is! Map<String, dynamic>) continue;
      try {
        result.add(ImConversation.fromJson(item));
      } catch (_) {
        // 单条损坏不影响其余会话。
      }
    }
    return result;
  }

  List<ImMessage> loadMessages(String conversationId) {
    final all = _data['messages'];
    if (all is! Map) return const [];
    final raw = all[conversationId];
    if (raw is! List) return const [];
    final result = <ImMessage>[];
    for (final item in raw) {
      if (item is! Map<String, dynamic>) continue;
      try {
        result.add(ImMessage.fromJson(item));
      } catch (_) {
        // 跳过损坏的消息行。
      }
    }
    return result;
  }

  /// 合并写：把当前内存快照编码成 JSON，延时落盘，避免每条消息都写文件。
  /// 只保留仍在会话列表里的消息，已退出/被移除的会话不会无限占空间。
  void scheduleSave({
    required List<ImConversation> conversations,
    required Map<String, List<ImMessage>> messages,
  }) {
    if (_file == null) return;
    final payload = <String, dynamic>{
      'version': _version,
      'savedAt': DateTime.now().millisecondsSinceEpoch,
      'conversations': [for (final item in conversations) item.toJson()],
      'messages': <String, dynamic>{
        for (final conversation in conversations)
          if ((messages[conversation.id] ?? const <ImMessage>[]).isNotEmpty)
            conversation.id: _tail(messages[conversation.id]!),
      },
    };
    try {
      _pending = jsonEncode(payload);
    } catch (_) {
      return;
    }
    _timer?.cancel();
    _timer = Timer(_flushDelay, () => unawaited(flush()));
  }

  List<Map<String, dynamic>> _tail(List<ImMessage> list) {
    final start = list.length <= maxMessagesPerConversation
        ? 0
        : list.length - maxMessagesPerConversation;
    return [for (var i = start; i < list.length; i += 1) list[i].toJson()];
  }

  Future<void> flush() async {
    _timer?.cancel();
    _timer = null;
    final payload = _pending;
    _pending = null;
    final file = _file;
    if (payload == null || file == null) return;
    try {
      final temp = File('${file.path}.tmp');
      await temp.writeAsString(payload, flush: true);
      await temp.rename(file.path);
    } catch (_) {
      // 磁盘不可写时不影响在线聊天。
    }
  }

  /// 退出登录 / 删除账号时调用：停止写盘并删除本地缓存文件。
  Future<void> clear() async {
    _timer?.cancel();
    _timer = null;
    _pending = null;
    final file = _file;
    _file = null;
    _userId = null;
    _data = const {};
    if (file == null) return;
    try {
      if (await file.exists()) await file.delete();
    } catch (_) {}
  }
}
