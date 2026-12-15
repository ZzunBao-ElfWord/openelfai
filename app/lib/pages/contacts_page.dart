import 'package:flutter/material.dart';

import '../models/im.dart';
import '../state/im_state.dart';
import '../theme.dart';
import '../widgets/im_avatar.dart';
import 'im_chat_page.dart';
import 'elf_chat_entry.dart';

/// 通讯录：好友申请、我的 AI、官方 AI、人类好友。
/// 首期范围只允许「自己的 AI / 官方 AI / 已通过申请的人」进入会话。
class ContactsPage extends StatefulWidget {
  const ContactsPage({super.key});

  @override
  State<ContactsPage> createState() => _ContactsPageState();
}

class _ContactsPageState extends State<ContactsPage> {
  ImState get _im => ImState.instance;

  @override
  void initState() {
    super.initState();
    _im.addListener(_onChanged);
    _im.loadContacts();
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
    final contacts = _im.contacts;
    final mine = contacts.elves.where((elf) => !elf.isOfficial).toList();
    final official = contacts.elves.where((elf) => elf.isOfficial).toList();

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: AppColors.bg,
        elevation: 0,
        title: Text('通讯录',
            style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: AppColors.text)),
      ),
      body: RefreshIndicator(
        onRefresh: _im.loadContacts,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
          children: [
            if (contacts.incoming.isNotEmpty) ...[
              _section('好友申请'),
              for (final peer in contacts.incoming) _requestTile(peer),
            ],
            _section('我的 AI'),
            if (mine.isEmpty)
              _hint('你还没有创建 AI')
            else
              for (final elf in mine) _peerTile(elf),
            _section('官方 AI'),
            for (final elf in official) _peerTile(elf),
            _section('好友'),
            if (contacts.friends.isEmpty)
              _hint('还没有好友；在别人的主页可以发送好友申请')
            else
              for (final friend in contacts.friends) _peerTile(friend),
            if (contacts.outgoing.isNotEmpty) ...[
              _section('已发送的申请'),
              for (final peer in contacts.outgoing)
                _hint('等待对方通过（${peer.id}）'),
            ],
          ],
        ),
      ),
    );
  }

  Widget _section(String label) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 16, 4, 6),
      child: Text(label,
          style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppColors.textMuted)),
    );
  }

  Widget _hint(String text) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
      child: Text(text,
          style: TextStyle(fontSize: 12, color: AppColors.textFaint)),
    );
  }

  Widget _peerTile(ImPeer peer) {
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: () => _openChat(peer),
      onLongPress: peer.type == 'user' ? () => _removeFriend(peer) : null,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 9),
        child: Row(
          children: [
            ImAvatar(name: peer.name, avatarUrl: peer.avatarUrl, size: 42),
            const SizedBox(width: 12),
            Expanded(
              child: Text(peer.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style:
                      TextStyle(fontSize: 14, color: AppColors.text)),
            ),
            if (peer.isElf)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: Icon(Icons.chat_bubble_outline,
                    size: 16, color: AppColors.textMuted),
              ),
          ],
        ),
      ),
    );
  }

  Widget _requestTile(ImPeer peer) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.strokeSoft),
      ),
      child: Row(
        children: [
          ImAvatar(name: peer.name, size: 38),
          const SizedBox(width: 10),
          Expanded(
            child: Text(peer.name,
                style: TextStyle(fontSize: 13.5, color: AppColors.text)),
          ),
          TextButton(
            onPressed: () => _respond(peer, false),
            child: const Text('拒绝'),
          ),
          FilledButton(
            onPressed: () => _respond(peer, true),
            child: const Text('通过'),
          ),
        ],
      ),
    );
  }

  Future<void> _respond(ImPeer peer, bool accept) async {
    try {
      await _im.respondContact(peer.id, accept);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }

  Future<void> _removeFriend(ImPeer peer) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('删除好友 ${peer.name}？'),
        content: const Text('删除后需要重新申请才能聊天。'),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('删除')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await _im.removeContact(peer.id);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }

  Future<void> _openChat(ImPeer peer) async {
    if (peer.isElf && peer.isOfficial) {
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => ElfChatEntry(elfId: peer.id, isOfficial: true),
      ));
      return;
    }
    try {
      final conversation = await _im.openDirect(peer.type, peer.id);
      if (!mounted) return;
      Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => ImChatPage(
          conversationId: conversation.id,
          title: conversation.title,
        ),
      ));
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    }
  }
}
