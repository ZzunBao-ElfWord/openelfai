import 'package:flutter/material.dart';

import '../models/im.dart';
import '../services/im_service.dart';
import '../state/app_state.dart';
import '../state/im_state.dart';
import '../theme.dart';
import '../widgets/im_avatar.dart';

/// 群设置：改名、成员管理、AI 的活跃度 / 来回轮数 / 禁言。
class GroupSettingsPage extends StatefulWidget {
  final String conversationId;
  final String title;

  const GroupSettingsPage({
    super.key,
    required this.conversationId,
    required this.title,
  });

  @override
  State<GroupSettingsPage> createState() => _GroupSettingsPageState();
}

class _GroupSettingsPageState extends State<GroupSettingsPage> {
  ImState get _im => ImState.instance;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _im.addListener(_onChanged);
    _im.openConversation(widget.conversationId);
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
    final conversation = _im.conversationById(widget.conversationId);
    final members = _im.membersOf(widget.conversationId);
    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        backgroundColor: AppColors.bg,
        elevation: 0,
        title: Text('群设置',
            style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w700,
                color: AppColors.text)),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(12, 4, 12, 24),
        children: [
          ListTile(
            contentPadding: const EdgeInsets.symmetric(horizontal: 4),
            title: Text('群名称',
                style: TextStyle(fontSize: 13, color: AppColors.textSub)),
            subtitle: Text(conversation?.title ?? widget.title,
                style: TextStyle(fontSize: 14, color: AppColors.text)),
            trailing: Icon(Icons.edit_outlined,
                size: 18, color: AppColors.textMuted),
            onTap: _rename,
          ),
          Divider(color: AppColors.strokeSoft),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 10, 4, 6),
            child: Row(
              children: [
                Text('成员 ${members.length}',
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: AppColors.textMuted)),
                const Spacer(),
                TextButton.icon(
                  onPressed: _busy ? null : _addMembers,
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('添加'),
                ),
              ],
            ),
          ),
          for (final member in members) _memberTile(member),
          const SizedBox(height: 20),
          OutlinedButton(
            onPressed: _busy ? null : _leave,
            child: const Text('退出群聊'),
          ),
        ],
      ),
    );
  }

  Widget _memberTile(ImPeer member) {
    final muted = member.muted;
    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 4),
      leading: ImAvatar(
          name: member.name, avatarUrl: member.avatarUrl, size: 38),
      title: Row(
        children: [
          Flexible(
            child: Text(member.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 13.5, color: AppColors.text)),
          ),
          if (member.role == 'owner')
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Text('群主',
                  style:
                      TextStyle(fontSize: 10, color: AppColors.textMuted)),
            ),
        ],
      ),
      subtitle: Text(
        member.isElf
            ? '${_activityLabel(member.activity)} · 连续 ${member.turnLimit} 轮'
                '${muted ? ' · 已禁言' : ''}'
            : '人类成员',
        style: TextStyle(fontSize: 11, color: AppColors.textMuted),
      ),
      trailing: member.isElf
          ? IconButton(
              tooltip: 'AI 发言设置',
              icon: Icon(Icons.tune_rounded,
                  size: 18, color: AppColors.textMuted),
              onPressed: () => _editElf(member),
            )
          : (member.role == 'owner'
              ? null
              : IconButton(
                  tooltip: '移出群聊',
                  icon: Icon(Icons.remove_circle_outline,
                      size: 18, color: AppColors.warn),
                  onPressed: () => _remove(member),
                )),
    );
  }

  static String _activityLabel(String activity) {
    switch (activity) {
      case 'mention':
        return '仅被 @ 时';
      case 'high':
        return '高活跃';
      default:
        return '正常';
    }
  }

  Future<void> _rename() async {
    final conversation = _im.conversationById(widget.conversationId);
    final controller =
        TextEditingController(text: conversation?.title ?? widget.title);
    final next = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('修改群名称'),
        content: TextField(controller: controller, autofocus: true),
        actions: [
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.of(ctx).pop(controller.text.trim()),
              child: const Text('保存')),
        ],
      ),
    );
    controller.dispose();
    if (next == null || next.isEmpty) return;
    await _run(() => _im.rename(widget.conversationId, next));
  }

  Future<void> _editElf(ImPeer member) async {
    var draftTurn = member.turnLimit;
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) => SafeArea(
        child: StatefulBuilder(
          builder: (context, setSheet) {
            return Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${member.name} 的发言设置',
                      style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: AppColors.text)),
                  const SizedBox(height: 12),
                  Text('活跃度',
                      style: TextStyle(
                          fontSize: 12, color: AppColors.textMuted)),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final entry in const {
                        'mention': '仅被 @ 时',
                        'normal': '正常',
                        'high': '高活跃',
                      }.entries)
                        ChoiceChip(
                          label: Text(entry.value),
                          selected: member.activity == entry.key,
                          onSelected: (_) async {
                            await _run(() => _im.updateMember(
                                widget.conversationId, 'elf', member.id,
                                activity: entry.key));
                            if (ctx.mounted) Navigator.of(ctx).pop();
                          },
                        ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Text('连续接话轮数：$draftTurn',
                      style: TextStyle(
                          fontSize: 12, color: AppColors.textMuted)),
                  Slider(
                    value: draftTurn.toDouble(),
                    min: 0,
                    max: 6,
                    divisions: 6,
                    label: '$draftTurn',
                    onChanged: (value) =>
                        setSheet(() => draftTurn = value.round()),
                    onChangeEnd: (value) => _run(() => _im.updateMember(
                        widget.conversationId, 'elf', member.id,
                        turnLimit: value.round())),
                  ),
                  const SizedBox(height: 4),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton(
                      onPressed: () async {
                        final until = member.muted
                            ? DateTime.now().millisecondsSinceEpoch
                            : DateTime.now()
                                .add(const Duration(hours: 1))
                                .millisecondsSinceEpoch;
                        await _run(() => _im.updateMember(
                            widget.conversationId, 'elf', member.id,
                            mutedUntil: until));
                        if (ctx.mounted) Navigator.of(ctx).pop();
                      },
                      child: Text(member.muted ? '解除禁言' : '禁言 1 小时'),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Future<void> _addMembers() async {
    await _im.loadContacts();
    if (!mounted) return;
    final existing = _im.membersOf(widget.conversationId).map((m) => m.key).toSet();
    final candidates = _im.contacts.elves
        .where((elf) => !existing.contains(elf.key))
        .toList();
    final selected = <String>{};
    final picked = await showDialog<List<ImPeer>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (context, setDialog) => AlertDialog(
          title: const Text('添加成员'),
          content: SizedBox(
            width: 320,
            child: candidates.isEmpty
                ? const Text('没有可添加的 AI')
                : ListView(
                    shrinkWrap: true,
                    children: [
                      for (final elf in candidates)
                        CheckboxListTile(
                          dense: true,
                          value: selected.contains(elf.key),
                          title: Text(elf.name, style: const TextStyle(fontSize: 13)),
                          onChanged: (value) => setDialog(() {
                            if (value == true) {
                              selected.add(elf.key);
                            } else {
                              selected.remove(elf.key);
                            }
                          }),
                        ),
                    ],
                  ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('取消')),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(
                  candidates.where((elf) => selected.contains(elf.key)).toList()),
              child: const Text('添加'),
            ),
          ],
        ),
      ),
    );
    if (picked == null || picked.isEmpty) return;
    await _run(() => _im.addMembers(
        widget.conversationId,
        [for (final elf in picked) ImPeerRef(elf.type, elf.id)]));
  }

  Future<void> _remove(ImPeer member) async {
    await _run(() => _im.removeMember(
        widget.conversationId, member.type, member.id));
  }

  Future<void> _leave() async {
    final userId = AppState.instance.currentUser?.id;
    if (userId == null) return;
    await _run(() =>
        _im.removeMember(widget.conversationId, 'user', userId));
    if (mounted) Navigator.of(context).pop();
  }

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$error')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}
