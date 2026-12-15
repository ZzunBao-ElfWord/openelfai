import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../models/im.dart';
import '../persistence/im_cache.dart';
import '../services/im_crypto.dart';
import '../services/im_service.dart';

/// IM 的界面状态：会话列表、按会话分桶的消息、未读数与实时事件。
/// 独立于 AppState，避免把已经很大的 AppState 继续撑大。
class ImState extends ChangeNotifier {
  ImState._();
  static final instance = ImState._();

  final ImService _api = ImService.instance;
  final ImCache _cache = ImCache.instance;
  StreamSubscription<Map<String, dynamic>>? _sub;

  final List<ImConversation> conversations = [];
  final Map<String, List<ImMessage>> _messages = {};
  final Map<String, List<ImPeer>> _members = {};
  ImContacts contacts = ImContacts.empty;

  int unread = 0;
  bool loading = false;
  bool connected = false;
  String? error;
  String? activeConversationId;
  String? myUserId;

  /// 本地缓存已打开的账号；换号或退出登录时清空。
  String? _cacheUserId;
  bool _keysRegistered = false;

  /// 本次连接里已经预热过的群聊 / AI 会话，避免每次刷新都重复拉取。
  final Set<String> _warmed = {};
  bool _warming = false;

  void setCurrentUser(String? userId) {
    myUserId = userId;
  }

  List<ImMessage> messagesOf(String conversationId) =>
      _messages[conversationId] ?? const [];

  List<ImPeer> membersOf(String conversationId) =>
      _members[conversationId] ?? const [];

  ImConversation? conversationById(String id) {
    for (final conversation in conversations) {
      if (conversation.id == id) return conversation;
    }
    return null;
  }

  int get unreadTotal => unread;

  Future<void> start() async {
    // 访客态首次调用拿不到 token，登录后会再次调用，所以这里只防重复订阅。
    _sub ??= _api.events.listen(_onEvent);
    _api.start();
    final userId = myUserId;
    if (userId != null) {
      // 先用本地缓存渲染，再让 refresh 用服务端快照覆盖，避免白屏。
      await _restoreCache(userId);
      unawaited(_registerDeviceKey());
    }
    if (loading) return;
    await refresh();
  }

  void stop() {
    _api.stop();
    unawaited(_sub?.cancel());
    _sub = null;
    connected = false;
    _keysRegistered = false;
    _cacheUserId = null;
    _warmed.clear();
    _warming = false;
    conversations.clear();
    _messages.clear();
    _members.clear();
    contacts = ImContacts.empty;
    unread = 0;
    notifyListeners();
    // 本地缓存含聊天明文，退出登录即删除。
    unawaited(_cache.clear());
  }

  Future<void> _restoreCache(String userId) async {
    if (_cacheUserId == userId) return;
    await _cache.open(userId);
    _cacheUserId = userId;
    final cached = _cache.loadConversations();
    if (cached.isEmpty) return;
    conversations
      ..clear()
      ..addAll(cached);
    unread = conversations.fold<int>(0, (sum, item) => sum + item.unreadCount);
    for (final conversation in cached) {
      final list = _cache.loadMessages(conversation.id);
      if (list.isNotEmpty) _messages[conversation.id] = list;
    }
    notifyListeners();
  }

  /// 上报本机 X25519 公钥；失败不阻塞聊天，下次 start 再试。
  Future<void> _registerDeviceKey() async {
    if (_keysRegistered) return;
    try {
      final deviceId = await ImCrypto.instance.deviceId();
      final publicKey = await ImCrypto.instance.publicKeyBase64();
      await _api.registerDeviceKey(deviceId, publicKey);
      _keysRegistered = true;
    } catch (_) {
      // 服务端未升级或网络不可用时保持明文发送。
    }
  }

  Future<void> refresh() async {
    loading = true;
    notifyListeners();
    try {
      await Future.wait([_loadConversations(), _loadContacts()]);
      error = null;
      // 群聊与 AI 会话也要落本地：列表刷新后预热一小段最近消息。
      unawaited(_warmCache());
    } catch (exception) {
      error = exception.toString();
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  /// 群聊、AI 会话即使没被打开过，也预取一段最近消息写入本地缓存，
  /// 保证重启后从会话列表点进去能立刻看到记录，离线时也有内容可读。
  /// 人类 1v1 只在打开时落盘（消息量小，且通常紧跟着就会进会话）。
  Future<void> _warmCache() async {
    if (_warming || _cacheUserId == null) return;
    _warming = true;
    try {
      final targets = <ImConversation>[];
      for (final conversation in conversations) {
        if (_warmed.contains(conversation.id)) continue;
        if (conversation.id == activeConversationId) continue;
        // 只预热多 AI 群聊和 AI 私聊；纯人类会话按需加载。
        if (!(conversation.isGroup || conversation.peer?.isElf == true)) continue;
        targets.add(conversation);
        if (targets.length >= 12) break;
      }
      if (targets.isEmpty) return;
      for (final conversation in targets) {
        _warmed.add(conversation.id);
        try {
          final cached = messagesOf(conversation.id);
          final res = cached.isEmpty
              ? await _api.messages(conversation.id, limit: 20)
              : await _api.messages(conversation.id,
                  afterSeq: cached.last.seq, limit: 50);
          final fresh = await _decodeList(conversation.id, res['messages']);
          if (fresh.isEmpty) continue;
          if (cached.isEmpty) {
            _messages[conversation.id] = fresh;
          } else {
            final merged = [...cached, ...fresh]
              ..sort((a, b) => a.seq.compareTo(b.seq));
            _messages[conversation.id] = merged;
          }
        } catch (_) {
          // 单个会话失败不影响其余会话，下次 reconnect 会再试。
          _warmed.remove(conversation.id);
        }
      }
      _persist();
    } finally {
      _warming = false;
    }
  }

  Future<void> _loadConversations() async {
    final rows = await _api.conversations();
    // 服务端只能看到「[加密消息]」占位；本地解密过的预览更准确，刷新时别覆盖回去。
    final localPreviews = <String, String>{};
    for (final item in conversations) {
      if (item.lastPreview.isNotEmpty && item.lastPreview != '[加密消息]') {
        localPreviews[item.id] = item.lastPreview;
      }
    }
    final list = rows
        .whereType<Map<String, dynamic>>()
        .map(ImConversation.fromJson)
        .map((item) {
      final local = localPreviews[item.id];
      if (local == null) return item;
      if (item.lastPreview.isNotEmpty && item.lastPreview != '[加密消息]') {
        return item;
      }
      return item.copyWith(lastPreview: local);
    }).toList()
      ..sort((a, b) => b.lastMessageAt.compareTo(a.lastMessageAt));
    conversations
      ..clear()
      ..addAll(list);
    unread = conversations.fold<int>(0, (sum, item) => sum + item.unreadCount);
    _persist();
  }

  Future<void> _loadContacts() async {
    contacts = ImContacts.fromJson(await _api.contacts());
  }

  Future<void> loadContacts() async {
    await _loadContacts();
    notifyListeners();
  }

  /// 打开会话：先用本地缓存秒开，再拉服务端增量；首次进入时取最近 50 条。
  Future<void> openConversation(String conversationId) async {
    activeConversationId = conversationId;
    if (messagesOf(conversationId).isEmpty) {
      final cached = _cache.loadMessages(conversationId);
      if (cached.isNotEmpty) {
        _messages[conversationId] = cached;
        notifyListeners();
      }
    }
    try {
      final detail = await _api.conversation(conversationId);
      final members = (detail['members'] as List?)
              ?.whereType<Map<String, dynamic>>()
              .map(ImPeer.fromJson)
              .toList() ??
          const <ImPeer>[];
      _members[conversationId] = members;
      if (detail['conversation'] is Map<String, dynamic>) {
        final conversation = ImConversation.fromJson(
            detail['conversation'] as Map<String, dynamic>);
        _upsertConversation(conversation, unreadValue: 0);
      }
      final known = messagesOf(conversationId);
      if (known.isEmpty) {
        final res = await _api.messages(conversationId, limit: 50);
        _messages[conversationId] = await _decodeList(conversationId, res['messages']);
      } else {
        // 本地已有缓存：只补最近一段增量，避免整段重拉。
        final res = await _api.messages(conversationId,
            afterSeq: known.last.seq, limit: 100);
        final fresh = await _decodeList(conversationId, res['messages']);
        if (fresh.isNotEmpty) {
          final merged = [...known, ...fresh]
            ..sort((a, b) => a.seq.compareTo(b.seq));
          _messages[conversationId] = merged;
        }
      }
      _persist();
      await markRead(conversationId);
    } catch (exception) {
      error = exception.toString();
    }
    notifyListeners();
  }

  void leaveConversation(String conversationId) {
    if (activeConversationId == conversationId) activeConversationId = null;
  }

  /// 正在输入提示：由 WS 转发给同会话其他在线成员，失败静默。
  void typing(String conversationId) => _api.typing(conversationId);

  /// 向上翻历史：用当前最早一条的 seq 作为 beforeSeq。
  Future<bool> loadOlder(String conversationId) async {
    final list = messagesOf(conversationId);
    if (list.isEmpty) return false;
    final res = await _api.messages(conversationId,
        beforeSeq: list.first.seq, limit: 50);
    final older = await _decodeList(conversationId, res['messages']);
    if (older.isEmpty) return false;
    _messages[conversationId] = [...older, ...list];
    _persist();
    notifyListeners();
    return older.length >= 50;
  }

  Future<ImMessage> send(String conversationId, String text) async {
    final clientMsgId = 'c${DateTime.now().microsecondsSinceEpoch}';
    var payload = text;
    var encrypted = false;
    final envelope = await _seal(conversationId, text);
    if (envelope != null) {
      payload = envelope;
      encrypted = true;
    }
    final res =
        await _api.sendMessage(conversationId, payload, clientMsgId, encrypted: encrypted);
    var message = ImMessage.fromJson(res['message'] as Map<String, dynamic>);
    if (encrypted) {
      // 服务端只回存密文；本地保留明文用于展示与缓存。
      message = message.copyWith(body: text, encrypted: true);
    }
    _appendMessage(conversationId, message);
    _touchConversation(conversationId, message);
    _persist();
    notifyListeners();
    return message;
  }

  /// 人类 1v1、含 AI 的私聊与群聊都加密：给每个成员设备各生成一份密文，
  /// AI 成员用服务端下发的运行时公钥接收。任何一方缺公钥或信封会超限时
  /// 返回 null，调用方退回明文，优先保证消息能送达。
  Future<String?> _seal(String conversationId, String text) async {
    final conversation = conversationById(conversationId);
    final me = myUserId;
    if (conversation == null || me == null) return null;

    final userIds = <String>{me};
    final elfIds = <String>{};
    final members = _members[conversationId] ?? const <ImPeer>[];
    for (final member in members) {
      if (member.type == 'elf') {
        elfIds.add(member.id);
      } else {
        userIds.add(member.id);
      }
    }
    final peer = conversation.peer;
    if (members.isEmpty) {
      // 群成员还没加载完时不能只加密给自己，否则别人读不到。
      if (conversation.isGroup || peer == null) return null;
      if (peer.type == 'elf') {
        elfIds.add(peer.id);
      } else {
        userIds.add(peer.id);
      }
    }

    try {
      final recipients = <ImRecipientKey>[];
      final deviceRes = await _api.deviceKeys(userIds.toList());
      final keys = deviceRes['keys'];
      final byUser = <String, List<ImRecipientKey>>{};
      if (keys is List) {
        for (final row in keys) {
          if (row is! Map<String, dynamic>) continue;
          final key = ImRecipientKey.fromJson(row);
          if (key == null) continue;
          byUser.putIfAbsent(key.userId, () => []).add(key);
        }
      }
      for (final userId in userIds) {
        final own = byUser[userId];
        if (own == null || own.isEmpty) return null;
        recipients.addAll(own);
      }

      if (elfIds.isNotEmpty) {
        final agentRes = await _api.agentKeys(elfIds.toList());
        final agentKeys = agentRes['keys'];
        final byElf = <String, ImRecipientKey>{};
        if (agentKeys is List) {
          for (final row in agentKeys) {
            if (row is! Map<String, dynamic>) continue;
            final elfId = row['elfId'];
            final deviceId = row['deviceId'];
            final publicKey = row['publicKey'];
            if (elfId is! String || deviceId is! String || publicKey is! String) {
              continue;
            }
            byElf[elfId] =
                ImRecipientKey(userId: elfId, deviceId: deviceId, publicKey: publicKey);
          }
        }
        for (final elfId in elfIds) {
          final key = byElf[elfId];
          if (key == null) return null;
          recipients.add(key);
        }
      }

      // 信封按接收设备线性增长，超出服务端上限时退回明文，避免发出无人能读的消息。
      if (recipients.length > 16) return null;
      final plainBytes = utf8.encode(text).length;
      final estimated = recipients.length * ((plainBytes * 4 ~/ 3) + 200);
      if (estimated > 55 * 1024) return null;

      return await ImCrypto.instance.encrypt(
        conversationId: conversationId,
        plaintext: text,
        recipients: recipients,
      );
    } catch (_) {
      return null;
    }
  }

  Future<void> markRead(String conversationId) async {
    final list = messagesOf(conversationId);
    if (list.isEmpty) return;
    final seq = list.last.seq;
    await _markReadThrough(conversationId, seq);
  }

  /// An official AI opens the platform chat instead of mounting ImChatPage.
  Future<void> markOfficialConversationRead(String conversationId) async {
    try {
      final response = await _api.messages(conversationId, limit: 1);
      final messages = response['messages'];
      if (messages is! List || messages.isEmpty) return;
      final latest = messages.last;
      if (latest is! Map || latest['seq'] is! num) return;
      await _markReadThrough(conversationId, (latest['seq'] as num).toInt());
    } catch (_) {
      // Leave unread intact when the server could not acknowledge it.
    }
  }

  Future<void> _markReadThrough(String conversationId, int seq) async {
    try {
      await _api.markRead(conversationId, seq);
    } catch (_) {
      return;
    }
    final index = conversations.indexWhere((item) => item.id == conversationId);
    if (index >= 0) {
      conversations[index] = conversations[index].copyWith(unreadCount: 0);
      unread = conversations.fold<int>(0, (sum, item) => sum + item.unreadCount);
      _persist();
      notifyListeners();
    }
  }

  Future<ImConversation> openDirect(String peerType, String peerId) async {
    final res = await _api.openDirect(peerType, peerId);
    final conversation =
        ImConversation.fromJson(res['conversation'] as Map<String, dynamic>);
    if (conversationById(conversation.id) == null) {
      _upsertConversation(conversation, unreadValue: 0);
    }
    if (messagesOf(conversation.id).isEmpty) {
      final list = await _api.messages(conversation.id, limit: 50);
      _messages[conversation.id] =
          await _decodeList(conversation.id, list['messages']);
      _persist();
    }
    notifyListeners();
    return conversation;
  }

  Future<ImConversation> createGroup(
      String title, List<ImPeerRef> members) async {
    final res = await _api.createGroup(title, members);
    final conversation =
        ImConversation.fromJson(res['conversation'] as Map<String, dynamic>);
    _upsertConversation(conversation, unreadValue: 0);
    notifyListeners();
    return conversation;
  }

  Future<void> recall(String conversationId, String messageId) async {
    await _api.recall(conversationId, messageId);
    final list = messagesOf(conversationId);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id == messageId) {
        list[i] = list[i].copyWith(state: 'recalled', body: '');
      }
    }
    _persist();
    notifyListeners();
  }

  Future<void> rename(String conversationId, String title) async {
    await _api.updateSettings(conversationId, title: title);
    await openConversation(conversationId);
  }

  Future<void> updateMember(String conversationId, String type, String id,
      {String? activity, int? turnLimit, int? mutedUntil}) async {
    await _api.updateSettings(conversationId, member: {
      'type': type,
      'id': id,
      if (activity != null) 'activity': activity,
      if (turnLimit != null) 'turnLimit': turnLimit,
      if (mutedUntil != null) 'mutedUntil': mutedUntil,
    });
    await openConversation(conversationId);
  }

  Future<void> removeMember(String conversationId, String type, String id) async {
    await _api.removeMember(conversationId, type, id);
    await openConversation(conversationId);
  }

  Future<void> addMembers(String conversationId, List<ImPeerRef> members) async {
    await _api.addMembers(conversationId, members);
    await openConversation(conversationId);
  }

  Future<void> respondContact(String peerId, bool accept) async {
    await _api.respondContact(peerId, accept);
    await loadContacts();
  }

  Future<void> requestContact(String peerId) async {
    await _api.requestContact(peerId);
    await loadContacts();
  }

  Future<void> removeContact(String peerId) async {
    await _api.removeContact(peerId);
    await loadContacts();
  }

  // —— 实时事件 ——

  void _onEvent(Map<String, dynamic> frame) {
    switch (frame['type']) {
      case 'ready':
        connected = true;
        // 重连后重新预热一次，把断线期间群聊/AI 会话漏掉的消息补齐。
        _warmed.clear();
        unawaited(_afterReconnect());
        break;
      case 'message.new':
        _onMessageNew(frame);
        break;
      case 'message.recalled':
        _onRecalled(frame);
        break;
      case 'member.changed':
      case 'conversation.updated':
        final id = frame['conversationId'] as String?;
        if (id != null && id == activeConversationId) {
          unawaited(openConversation(id));
        }
        unawaited(refresh());
        break;
    }
    notifyListeners();
  }

  /// 重连成功后：先刷新会话列表与预热缓存，再把当前打开的会话补齐。
  Future<void> _afterReconnect() async {
    await refresh();
    final id = activeConversationId;
    if (id != null) await openConversation(id);
  }

  void _onMessageNew(Map<String, dynamic> frame) {
    final id = frame['conversationId'] as String?;
    final raw = frame['message'];
    if (id == null || raw is! Map<String, dynamic>) return;
    unawaited(_ingest(id, raw));
  }

  /// 收到新消息：先解密再入库，避免把密文直接渲染到界面。
  Future<void> _ingest(String conversationId, Map<String, dynamic> raw) async {
    final message = await _decode(conversationId, raw);
    final known = messagesOf(conversationId);
    if (known.any((item) => item.id == message.id)) return;
    _appendMessage(conversationId, message);
    _touchConversation(conversationId, message);
    if (conversationId == activeConversationId) {
      unawaited(markRead(conversationId));
    }
    _persist();
    notifyListeners();
  }

  Future<List<ImMessage>> _decodeList(String conversationId, dynamic raw) async {
    if (raw is! List) return const [];
    final result = <ImMessage>[];
    for (final item in raw) {
      if (item is! Map<String, dynamic>) continue;
      result.add(await _decode(conversationId, item));
    }
    return result;
  }

  Future<ImMessage> _decode(
      String conversationId, Map<String, dynamic> raw) async {
    final message = ImMessage.fromJson(raw);
    if (!message.encrypted) return message;
    final deviceId = await ImCrypto.instance.deviceId();
    final plain = await ImCrypto.instance.decrypt(
      conversationId: conversationId,
      envelope: message.body,
      deviceId: deviceId,
    );
    if (plain == null) {
      return message.copyWith(body: '', decryptFailed: true);
    }
    return message.copyWith(body: plain);
  }

  void _persist() {
    if (_cacheUserId == null) return;
    _cache.scheduleSave(conversations: conversations, messages: _messages);
  }

  void _onRecalled(Map<String, dynamic> frame) {
    final conversationId = frame['conversationId'] as String?;
    final messageId = frame['messageId'] as String?;
    if (conversationId == null || messageId == null) return;
    final list = messagesOf(conversationId);
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id == messageId) {
        list[i] = list[i].copyWith(state: 'recalled', body: '');
      }
    }
    _persist();
  }

  void _appendMessage(String conversationId, ImMessage message) {
    final list = _messages.putIfAbsent(conversationId, () => <ImMessage>[]);
    if (list.any((item) => item.id == message.id)) return;
    list.add(message);
    list.sort((a, b) => a.seq.compareTo(b.seq));
  }

  /// 新消息到达时更新列表里的预览与未读，保证不刷新也能看到变化。
  void _touchConversation(String conversationId, ImMessage message) {
    final index = conversations.indexWhere((item) => item.id == conversationId);
    final preview = message.decryptFailed
        ? '[加密消息]'
        : (message.isText
            ? message.body
            : (message.kind == 'system' ? message.body : '[${message.kind}]'));
    if (index < 0) {
      unawaited(refresh());
      return;
    }
    final conversation = conversations[index];
    final mine = message.senderType == 'user' && message.senderId == myUserId;
    final increment =
        (activeConversationId == conversationId || mine) ? 0 : 1;
    conversations[index] = conversation.copyWith(
      lastPreview: preview.length > 60 ? preview.substring(0, 60) : preview,
      lastMessageAt: message.createdAt,
      unreadCount: conversation.unreadCount + increment,
    );
    conversations.sort((a, b) => b.lastMessageAt.compareTo(a.lastMessageAt));
    unread = conversations.fold<int>(0, (sum, item) => sum + item.unreadCount);
    _persist();
  }

  void _upsertConversation(ImConversation conversation, {int? unreadValue}) {
    final index = conversations.indexWhere((item) => item.id == conversation.id);
    final next = unreadValue == null
        ? conversation
        : conversation.copyWith(unreadCount: unreadValue);
    if (index >= 0) {
      conversations[index] = next;
    } else {
      conversations.add(next);
    }
    conversations.sort((a, b) => b.lastMessageAt.compareTo(a.lastMessageAt));
    unread = conversations.fold<int>(0, (sum, item) => sum + item.unreadCount);
    _persist();
  }
}
