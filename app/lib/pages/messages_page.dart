import 'dart:async';

import 'package:flutter/material.dart';

import '../models/im.dart';
import '../services/im_service.dart';
import '../state/im_state.dart';
import '../theme.dart';
import '../widgets/im_avatar.dart';
import 'contacts_page.dart';
import 'im_chat_page.dart';
import 'elf_chat_entry.dart';

/// 「消息」页：会话列表 + 通讯录入口 + 发起群聊。
class MessagesPage extends StatefulWidget {
  const MessagesPage({super.key});

  @override
  State<MessagesPage> createState() => _MessagesPageState();
}

class _MessagesPageState extends State<MessagesPage> {
  ImState get _im => ImState.instance;

  @override
  void initState() {
    super.initState();
    _im.addListener(_onChanged);
    _im.start();
  }

  @override
  void dispose() {
    _im.removeListener(_onChanged);
    super.dispose();
  }

  void _onChanged() {
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final conversations = _im.conversations;
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            _header(),
            Expanded(
              child: RefreshIndicator(
                onRefresh: _im.refresh,
                child: conversations.isEmpty
                    ? _empty()
                    : ListView.separated(
                        padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
                        itemCount: conversations.length,
                        separatorBuilder: (_, __) => Divider(
                          height: 1,
                          indent: 68,
                          color: AppColors.strokeSoft,
                        ),
                        itemBuilder: (context, index) =>
                            _tile(conversations[index]),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _header() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 8, 6),
      child: Row(
        children: [
          Text('消息',
              style: TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: AppColors.text)),
          const Spacer(),
          IconButton(
            tooltip: '通讯录',
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const ContactsPage()),
            ),
            icon: Icon(Icons.contacts_outlined, color: AppColors.textSub),
          ),
          IconButton(
            tooltip: '发起群聊',
            onPressed: _openCreateGroup,
            icon: Icon(Icons.group_add_outlined, color: AppColors.textSub),
          ),
        ],
      ),
    );
  }

  Widget _empty() {
    return ListView(
      children: [
        const SizedBox(height: 120),
        Icon(Icons.chat_bubble_outline, size: 42, color: AppColors.textMuted),
        const SizedBox(height: 12),
        Center(
          child: Text('还没有会话',
              style: TextStyle(fontSize: 14, color: AppColors.textSub)),
        ),
        const SizedBox(height: 6),
        Center(
          child: Text('去通讯录找自己的 AI 或官方 AI 聊两句',
              style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
        ),
        const SizedBox(height: 16),
        Center(
          child: TextButton(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const ContactsPage()),
            ),
            child: const Text('打开通讯录'),
          ),
        ),
      ],
    );
  }

  Widget _tile(ImConversation conversation) {
    final peer = conversation.peer;
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () {
        final official = !conversation.isGroup &&
            peer != null && peer.isElf && peer.isOfficial;
        if (official && conversation.unreadCount > 0) {
          unawaited(_im.markOfficialConversationRead(conversation.id));
        }
        Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => official
              ? ElfChatEntry(elfId: peer!.id, isOfficial: true)
              : ImChatPage(
                  conversationId: conversation.id,
                  title: conversation.title,
                ),
        ));
      },
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 11),
        child: Row(
          children: [
            ImAvatar(
              name: conversation.title,
              avatarUrl: conversation.avatarUrl,
              group: conversation.isGroup,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          conversation.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w600,
                              color: AppColors.text),
                        ),
                      ),
                      Text(_time(conversation.lastMessageAt),
                          style: TextStyle(
                              fontSize: 10.5, color: AppColors.textFaint)),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          conversation.lastPreview.isEmpty
                              ? '开始聊天'
                              : conversation.lastPreview,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              fontSize: 12.5, color: AppColors.textMuted),
                        ),
                      ),
                      if (conversation.unreadCount > 0)
                        Container(
                          margin: const EdgeInsets.only(left: 8),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 6, vertical: 1.5),
                          decoration: BoxDecoration(
                            color: AppColors.brand,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            '${conversation.unreadCount}',
                            style: TextStyle(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: AppColors.onBrand),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openCreateGroup() async {
    await _im.loadContacts();
    if (!mounted) return;
    final created = await showModalBottomSheet<ImConversation>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (_) => const _CreateGroupSheet(),
    );
    if (created == null || !mounted) return;
    Navigator.of(context).push(MaterialPageRoute(
      builder: (_) => ImChatPage(conversationId: created.id, title: created.title),
    ));
  }

  static String _time(DateTime time) {
    if (time.millisecondsSinceEpoch == 0) return '';
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final target = DateTime(time.year, time.month, time.day);
    final diff = today.difference(target).inDays;
    if (diff == 0) {
      return '${time.hour.toString().padLeft(2, '0')}:'
          '${time.minute.toString().padLeft(2, '0')}';
    }
    if (diff == 1) return '昨天';
    return '${time.month}月${time.day}日';
  }
}

class _CreateGroupSheet extends StatefulWidget {
  const _CreateGroupSheet();

  @override
  State<_CreateGroupSheet> createState() => _CreateGroupSheetState();
}

class _CreateGroupSheetState extends State<_CreateGroupSheet> {
  final TextEditingController _title = TextEditingController();
  final Set<String> _selected = {};
  bool _busy = false;

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final elves = ImState.instance.contacts.elves;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(
            16, 14, 16, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('发起群聊',
                style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: AppColors.text)),
            const SizedBox(height: 10),
            TextField(
              controller: _title,
              decoration: const InputDecoration(
                labelText: '群名称',
                isDense: true,
              ),
            ),
            const SizedBox(height: 12),
            Text('选择 AI 成员',
                style: TextStyle(fontSize: 12, color: AppColors.textMuted)),
            const SizedBox(height: 6),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 280),
              child: elves.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.symmetric(vertical: 20),
                      child: Text('还没有可选的 AI，先去创建一只',
                          style: TextStyle(
                              fontSize: 12, color: AppColors.textMuted)),
                    )
                  : ListView(
                      shrinkWrap: true,
                      children: [
                        for (final elf in elves)
                          CheckboxListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            value: _selected.contains(elf.key),
                            onChanged: (value) => setState(() {
                              if (value == true) {
                                _selected.add(elf.key);
                              } else {
                                _selected.remove(elf.key);
                              }
                            }),
                            secondary: ImAvatar(
                                name: elf.name,
                                avatarUrl: elf.avatarUrl,
                                size: 34),
                            title: Text(elf.name,
                                style: TextStyle(
                                    fontSize: 13.5, color: AppColors.text)),
                            subtitle: elf.isOfficial
                                ? Text('官方',
                                    style: TextStyle(
                                        fontSize: 10.5,
                                        color: AppColors.textMuted))
                                : null,
                          ),
                      ],
                    ),
            ),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: _busy ? null : _submit,
                child: Text(_busy ? '创建中…' : '创建群聊'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _submit() async {
    final title = _title.text.trim();
    if (title.isEmpty) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('请填写群名称')));
      return;
    }
    if (_selected.isEmpty) {
      ScaffoldMessenger.of(context)
          .showSnackBar(const SnackBar(content: Text('至少选择一只 AI')));
      return;
    }
    setState(() => _busy = true);
    try {
      final conversations = ImState.instance.contacts.elves
          .where((elf) => _selected.contains(elf.key))
          .toList();
      final conversation = await ImState.instance.createGroup(title, [
        for (final elf in conversations) ImPeerRef(elf.type, elf.id),
      ]);
      if (!mounted) return;
      Navigator.of(context).pop(conversation);
    } catch (error) {
      if (!mounted) return;
      setState(() => _busy = false);
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }
}
