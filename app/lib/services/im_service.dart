import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../auth/remote_auth_repository.dart';
import '../config/api_config.dart';

/// IM 的网络层：写操作走 HTTP（事务与幂等），新消息走 WebSocket。
/// 断线后由 ImState 用 afterSeq 补齐，这里只负责连接与重连。
class ImService {
  ImService._();
  static final instance = ImService._();

  final _events = StreamController<Map<String, dynamic>>.broadcast();
  Stream<Map<String, dynamic>> get events => _events.stream;

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  Timer? _pingTimer;
  Timer? _reconnectTimer;
  bool _running = false;
  bool _ready = false;
  int _attempt = 0;

  bool get connected => _ready;

  Future<Map<String, dynamic>> _get(String path) =>
      RemoteAuthRepository.instance.authenticatedRequest(path);

  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body) =>
      RemoteAuthRepository.instance.authenticatedRequest(path, body: body);

  // —— 会话与消息 ——

  Future<List<dynamic>> conversations() async {
    final res = await _get('/api/v1/im/conversations');
    return (res['conversations'] as List?) ?? const [];
  }

  Future<Map<String, dynamic>> openDirect(String peerType, String peerId) =>
      _post('/api/v1/im/conversations', {'peerType': peerType, 'peerId': peerId});

  Future<Map<String, dynamic>> createGroup(String title, List<ImPeerRef> members) =>
      _post('/api/v1/im/conversations', {
        'kind': 'group',
        'title': title,
        'members': [for (final m in members) {'type': m.type, 'id': m.id}],
      });

  Future<Map<String, dynamic>> conversation(String id) =>
      _get('/api/v1/im/conversations/$id');

  Future<Map<String, dynamic>> messages(String id,
      {int afterSeq = 0, int? beforeSeq, int limit = 50}) {
    final query = StringBuffer('limit=$limit');
    if (afterSeq > 0) query.write('&afterSeq=$afterSeq');
    if (beforeSeq != null) query.write('&beforeSeq=$beforeSeq');
    return _get('/api/v1/im/conversations/$id/messages?$query');
  }

  Future<Map<String, dynamic>> sendMessage(String id, String text, String clientMsgId,
          {bool encrypted = false}) =>
      _post('/api/v1/im/conversations/$id/messages', {
        'kind': encrypted ? 'e2ee' : 'text',
        'body': text,
        'clientMsgId': clientMsgId,
      });

  // —— 端到端加密的设备公钥 ——

  Future<Map<String, dynamic>> registerDeviceKey(String deviceId, String publicKey) =>
      _post('/api/v1/im/keys', {
        'deviceId': deviceId,
        'publicKey': publicKey,
        'algorithm': 'x25519',
      });

  Future<Map<String, dynamic>> deviceKeys(List<String> userIds) => _get(
      '/api/v1/im/keys?users=${Uri.encodeQueryComponent(userIds.join(','))}');

  /// AI 参与方的运行时公钥，用于向 AI 会话/含 AI 的群聊发送密文。
  Future<Map<String, dynamic>> agentKeys(List<String> elfIds) => _get(
      '/api/v1/im/agent-keys?ids=${Uri.encodeQueryComponent(elfIds.join(','))}');

  Future<Map<String, dynamic>> markRead(String id, int seq) =>
      _post('/api/v1/im/conversations/$id/read', {'seq': seq});

  Future<Map<String, dynamic>> recall(String id, String messageId) =>
      _post('/api/v1/im/conversations/$id/recall', {'messageId': messageId});

  Future<Map<String, dynamic>> addMembers(String id, List<ImPeerRef> members) =>
      _post('/api/v1/im/conversations/$id/members', {
        'members': [for (final m in members) {'type': m.type, 'id': m.id}],
      });

  Future<Map<String, dynamic>> removeMember(String id, String type, String memberId) =>
      _post('/api/v1/im/conversations/$id/members/remove', {'type': type, 'id': memberId});

  Future<Map<String, dynamic>> updateSettings(String id,
          {String? title, Map<String, dynamic>? member}) =>
      _post('/api/v1/im/conversations/$id/settings', {
        if (title != null) 'title': title,
        if (member != null) 'member': member,
      });

  // —— 通讯录 ——

  Future<Map<String, dynamic>> contacts() => _get('/api/v1/im/contacts');

  Future<Map<String, dynamic>> requestContact(String peerId) =>
      _post('/api/v1/im/contacts/request', {'peerType': 'user', 'peerId': peerId});

  Future<Map<String, dynamic>> respondContact(String peerId, bool accept) =>
      _post('/api/v1/im/contacts/respond',
          {'peerType': 'user', 'peerId': peerId, 'accept': accept});

  Future<Map<String, dynamic>> removeContact(String peerId) =>
      _post('/api/v1/im/contacts/remove', {'peerType': 'user', 'peerId': peerId});

  Future<int> unreadTotal() async {
    final res = await _get('/api/v1/im/unread');
    return (res['total'] as num?)?.toInt() ?? 0;
  }

  // —— WebSocket ——

  void start() {
    // 访客态可能已经调用过（当时没有 token），登录后需要再试一次。
    if (_running && (_ready || _channel != null)) return;
    _running = true;
    unawaited(_connect());
  }

  void stop() {
    _running = false;
    _ready = false;
    _reconnectTimer?.cancel();
    _pingTimer?.cancel();
    unawaited(_sub?.cancel());
    _sub = null;
    try {
      _channel?.sink.close();
    } catch (_) {}
    _channel = null;
  }

  Future<void> _connect() async {
    if (!_running) return;
    final base = ApiConfig.baseUrl;
    if (base.isEmpty) return;
    final token = await RemoteAuthRepository.instance.accessToken;
    if (token == null || token.isEmpty) return;

    final wsBase = base.replaceFirst(RegExp(r'^http'), 'ws');
    try {
      _channel = WebSocketChannel.connect(Uri.parse('$wsBase/api/v1/im/ws'));
      _sub = _channel!.stream.listen(
        _onFrame,
        onDone: _scheduleReconnect,
        onError: (_) => _scheduleReconnect(),
        cancelOnError: true,
      );
      _channel!.sink.add(jsonEncode({'type': 'auth', 'token': token}));
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _onFrame(dynamic raw) {
    if (raw is! String) return;
    Map<String, dynamic> frame;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) return;
      frame = decoded;
    } catch (_) {
      return;
    }
    if (frame['type'] == 'ready') {
      _ready = true;
      _attempt = 0;
      _startPing();
      _events.add(frame);
      return;
    }
    if (frame['type'] == 'pong') return;
    _events.add(frame);
  }

  void _startPing() {
    _pingTimer?.cancel();
    _pingTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      try {
        _channel?.sink.add(jsonEncode({'type': 'ping'}));
      } catch (_) {
        _scheduleReconnect();
      }
    });
  }

  void _scheduleReconnect() {
    if (!_running) return;
    _ready = false;
    _pingTimer?.cancel();
    _reconnectTimer?.cancel();
    _attempt = (_attempt + 1).clamp(1, 6);
    final delay = Duration(seconds: 1 << (_attempt - 1));
    _reconnectTimer = Timer(delay, () {
      if (_running) unawaited(_connect());
    });
  }

  /// 主动告知正在输入；失败静默，不影响发送。
  void typing(String conversationId) {
    try {
      _channel?.sink.add(jsonEncode({'type': 'typing', 'conversationId': conversationId}));
    } catch (_) {}
  }

  @visibleForTesting
  void emitForTest(Map<String, dynamic> frame) => _events.add(frame);
}

/// 只带类型的轻量引用，避免在 service 层依赖完整模型。
class ImPeerRef {
  final String type;
  final String id;
  const ImPeerRef(this.type, this.id);
}
