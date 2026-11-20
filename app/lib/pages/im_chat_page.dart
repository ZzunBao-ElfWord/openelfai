import 'dart:async';

import 'package:flutter/material.dart';

import '../models/im.dart';
import '../state/app_state.dart';
import '../state/im_state.dart';
import '../theme.dart';
import '../widgets/im_avatar.dart';
import 'group_settings_page.dart';

/// 统一会话页：1v1（人↔AI、人↔人）与群聊（多 AI + 人）共用。
class ImChatPage extends StatefulWidget {
  final String conversationId;
  final String title;

  const ImChatPage({
    super.key,
    required this.conversationId,
    required this.title,
  });

  @override
  State<ImChatPage> createState() => _ImChatPageState();
}

class _ImChatPageState extends State<ImChatPage> {
  final TextEditingController _input = TextEditingController();
  final ScrollController _scroll = ScrollController();
  bool _sending = false;
  bool _loadingOlder = false;
  bool _hasMore = true;
  int _lastCount = 0;

  ImState get _im => ImState.instance;

  @override
  void initState() {
    super.initState();
    _im.addListener(_onChanged);
    _scroll.addListener(_onScroll);
    unawaited(_im.openConversation(widget.conversationId));
  }

  @override
  void dispose() {
    _im.leaveConversation(widget.conversationId);
    _im.removeListener(_onChanged);
    _scroll.removeListener(_onScroll);
    _scroll.dispose();
    _input.dispose();
    super.dispose();
  }

  void _onChanged() {
    if (!mounted) return;
    final count = _im.messagesOf(widget.conversationId).length;
    final grew = count > _lastCount;
    _lastCount = count;
    setState(() {});
    // 只有在列表底部时才跟随新消息；向上翻历史时不打断阅读。
    if (grew && _scroll.hasClients && _scroll.position.pixels <= 40) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _jumpToLatest());
    }
  }

  void _jumpToLatest() {
    if (!_scroll.hasClients) return;
    if (_scroll.position.minScrollExtent == 0) return;
    _scroll.jumpTo(_scroll.position.minScrollExtent);
  }

  void _onScroll() {
    if (!_hasMore || _loadingOlder) return;
    if (_scroll.position.pixels < _scroll.position.maxScrollExtent - 40) return;
    unawaited(_loadOlder());
  }

  Future<void> _loadOlder() async {
    setState(() => _loadingOlder = true);
    try {
      final more = await _im.loadOlder(widget.conversationId);
      if (mounted) setState(() => _hasMore = more);
    } catch (_) {
      // 翻历史失败不打断当前会话，用户再次滑到底会重试。
    } finally {
      if (mounted) setState(() => _loadingOlder = false);
    }
  }

  Future<void> _send() async {
    final text = _input.text.trim();
    if (text.isEmpty || _sending) return;
    if (text.length > 2000) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('消息不能超过 2000 字')));
      return;
    }
    _input.clear();
    setState(() => _sending = true);
    try {
      await _im.send(widget.conversationId, text);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('发送失败：$error')));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = _im.messagesOf(widget.conversationId);
    final members = _im.membersOf(widget.conversationId);
    final conversation = _im.conversationById(widget.conversationId);
    final isGroup = conversation?.isGroup ?? members.length > 2;
    final peerIsUser = conversation?.peer?.type == 'user';
    final e2ee = messages.any((message) => message.encrypted);
    final hasElf = members.any((member) => member.type == 'elf');
    final subtitle = isGroup
        ? (e2ee
            ? (hasElf ? '会话加密 · AI 参与方可见' : '端到端加密 · 仅成员可读')
            : '${members.length} 位成员 · 多 AI 群聊')
        : e2ee
            ? (peerIsUser ? '端到端加密 · 仅双方可读' : '会话加密 · AI 运行时可见')
            : peerIsUser
                ? '对方设备尚未启用加密'
                : '内容由 AI 生成';

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: AppColors.bg,
        elevation: 0,
        titleSpacing: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              conversation?.title ?? widget.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: 15.5,
                  fontWeight: FontWeight.w700,
                  color: AppColors.text),
            ),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (e2ee)
                  Padding(
                    padding: const EdgeInsets.only(right: 4),
                    child: Icon(Icons.lock_outline,
                        size: 10, color: AppColors.cyan),
                  ),
                Text(
                  subtitle,
                  style: TextStyle(fontSize: 10.5, color: AppColors.textFaint),
                ),
              ],
            ),
          ],
        ),
        actions: [
          if (isGroup)
            IconButton(
              tooltip: '群设置',
              icon: Icon(Icons.tune_rounded, color: AppColors.textSub),
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                builder: (_) => GroupSettingsPage(
                  conversationId: widget.conversationId,
                  title: conversation?.title ?? widget.title,
                ),
              )),
            ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: Column(
          children: [
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => FocusScope.of(context).unfocus(),
                child: messages.isEmpty
                    ? Center(
                        child: Text('还没有消息，说点什么吧',
                            style: TextStyle(
                                fontSize: 13, color: AppColors.textMuted)),
                      )
                    : ListView.builder(
                        controller: _scroll,
                        reverse: true,
                        padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
                        itemCount: messages.length + (_loadingOlder ? 1 : 0),
                        itemBuilder: (context, i) {
                          if (_loadingOlder && i == messages.length) {
                            return const Padding(
                              padding: EdgeInsets.symmetric(vertical: 12),
                              child: Center(
                                child: SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(strokeWidth: 2),
                                ),
                              ),
                            );
                          }
                          final index = messages.length - 1 - i;
                          final message = messages[index];
                          final previous =
                              index > 0 ? messages[index - 1] : null;
                          return _bubble(message, previous, members, isGroup);
                        },
                      ),
              ),
            ),
            _inputBar(),
          ],
        ),
      ),
    );
  }

  Widget _bubble(ImMessage message, ImMessage? previous, List<ImPeer> members,
      bool isGroup) {
    if (message.isSystem) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Center(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: AppColors.surfaceAlt,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              message.recalled ? '消息已撤回' : message.body,
              style: TextStyle(fontSize: 11, color: AppColors.textMuted),
            ),
          ),
        ),
      );
    }

    final myId = AppState.instance.currentUser?.id;
    final mine = message.senderType == 'user' && message.senderId == myId;
    final peer = _peerOf(message.senderType, message.senderId, members);
    final sameAsPrevious = previous != null &&
        previous.senderType == message.senderType &&
        previous.senderId == message.senderId &&
        previous.kind == message.kind;
    final showName = isGroup && !mine && !sameAsPrevious;

    return Padding(
      padding: EdgeInsets.only(top: sameAsPrevious ? 4 : 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment:
            mine ? MainAxisAlignment.end : MainAxisAlignment.start,
        children: [
          if (!mine) ...[
            SizedBox(
              width: 34,
              child: sameAsPrevious
                  ? null
                  : ImAvatar(
                      name: peer?.name ?? '',
                      avatarUrl: peer?.avatarUrl,
                      size: 30),
            ),
            const SizedBox(width: 8),
          ],
          Flexible(
            child: Column(
              crossAxisAlignment:
                  mine ? CrossAxisAlignment.end : CrossAxisAlignment.start,
              children: [
                if (showName)
                  Padding(
                    padding: const EdgeInsets.only(left: 2, bottom: 3),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(peer?.name ?? '成员',
                            style: TextStyle(
                                fontSize: 11, color: AppColors.textMuted)),
                        if (peer?.isElf == true)
                          Container(
                            margin: const EdgeInsets.only(left: 4),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 4, vertical: 0.5),
                            decoration: BoxDecoration(
                              color: AppColors.cyan.withValues(alpha: 0.18),
                              borderRadius: BorderRadius.circular(4),
                            ),
                            child: Text('AI',
                                style: TextStyle(
                                    fontSize: 8.5, color: AppColors.cyan)),
                          ),
                      ],
                    ),
                  ),
                GestureDetector(
                  onLongPress: mine && !message.recalled
                      ? () => _confirmRecall(message)
                      : null,
                  child: Container(
                    constraints: BoxConstraints(
                        maxWidth: MediaQuery.sizeOf(context).width * 0.72),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
                    decoration: BoxDecoration(
                      color: mine
                          ? (AppColors.palette.isDark
                              ? AppColors.brand.withValues(alpha: 0.22)
                              : const Color(0xFFDBEAFE))
                          : AppColors.surfaceAlt,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: _bubbleContent(message),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  /// 加密消息在气泡里加一把小锁；本设备解不开时只提示，不展示密文。
  Widget _bubbleContent(ImMessage message) {
    if (message.recalled) return _bubbleText('消息已撤回', italic: true);
    if (message.decryptFailed) {
      return _bubbleText('此消息在另一台设备上加密，当前设备无法解密', muted: true);
    }
    final text = message.isText ? message.body : '[${message.kind}]';
    if (!message.encrypted) return _bubbleText(text);
    return Row(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 2, right: 4),
          child: Icon(Icons.lock_outline, size: 11, color: AppColors.textMuted),
        ),
        Flexible(child: _bubbleText(text)),
      ],
    );
  }

  Widget _bubbleText(String text, {bool italic = false, bool muted = false}) =>
      Text(
        text,
        style: TextStyle(
          fontSize: 14.5,
          height: 1.5,
          color: muted ? AppColors.textMuted : AppColors.text,
          fontStyle: italic ? FontStyle.italic : FontStyle.normal,
        ),
      );

  ImPeer? _peerOf(String type, String id, List<ImPeer> members) {
    for (final member in members) {
      if (member.type == type && member.id == id) return member;
    }
    return null;
  }

  Future<void> _confirmRecall(ImMessage message) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('撤回这条消息？'),
        content: const Text('两分钟内的消息可以撤回。'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('撤回')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await _im.recall(widget.conversationId, message.id);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }

  Widget _inputBar() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 6, 12, 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.fromLTRB(12, 4, 8, 4),
              decoration: BoxDecoration(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: AppColors.stroke),
              ),
              child: TextField(
                controller: _input,
                textInputAction: TextInputAction.send,
                onChanged: (_) => setState(() {}),
                onSubmitted: (_) => _send(),
                onEditingComplete: () => _im.typing(widget.conversationId),
                style: TextStyle(fontSize: 14, color: AppColors.text),
                cursorColor: AppColors.brand,
                decoration: InputDecoration(
                  isDense: true,
                  hintText: '发消息…',
                  hintStyle:
                      TextStyle(fontSize: 14, color: AppColors.textFaint),
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(vertical: 10),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: _sending ? null : _send,
            child: Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: AppColors.brand
                    .withValues(alpha: _sending ? 0.45 : 1),
                shape: BoxShape.circle,
              ),
              child: Icon(Icons.arrow_upward_rounded,
                  size: 20, color: AppColors.onBrand, semanticLabel: '发送'),
            ),
          ),
        ],
      ),
    );
  }
}
