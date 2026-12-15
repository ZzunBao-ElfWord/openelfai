import 'package:flutter/material.dart';

import '../state/app_state.dart';
import '../state/im_state.dart';
import '../theme.dart';
import 'elf_chat_page.dart';
import 'im_chat_page.dart';

/// 统一入口：普通的 AI 会话进入 IM 私聊，WorkBuddy 仍走带技能栏的旧对话页。
/// 这样世界页、视频页、通知、最近的跳转都落在同一套会话模型上。
class ElfChatEntry extends StatefulWidget {
  final String elfId;
  final bool isOfficial;

  const ElfChatEntry({super.key, required this.elfId, this.isOfficial = false});

  @override
  State<ElfChatEntry> createState() => _ElfChatEntryState();
}

class _ElfChatEntryState extends State<ElfChatEntry> {
  /// 形象工坊技能只挂在 WorkBuddy 官方账号上，它的对话页不替换。
  static const _workBuddyElfId = 'off_workbuddy';

  String? _conversationId;
  String _title = '';
  Object? _error;

  bool get _keepLegacy =>
      widget.isOfficial ||
      widget.elfId == _workBuddyElfId ||
      AppState.instance.elves.any((elf) => elf.id == widget.elfId && elf.isOfficial);

  @override
  void initState() {
    super.initState();
    if (!_keepLegacy) _open();
  }

  Future<void> _open() async {
    try {
      final conversation =
          await ImState.instance.openDirect('elf', widget.elfId);
      if (!mounted) return;
      setState(() {
        _conversationId = conversation.id;
        _title = conversation.title;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_keepLegacy || _error != null) {
      return ElfChatPage(elfId: widget.elfId);
    }
    if (_conversationId == null) {
      return Scaffold(
        backgroundColor: AppColors.bg,
        body: const Center(
          child: SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    return ImChatPage(conversationId: _conversationId!, title: _title);
  }
}
