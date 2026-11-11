import 'dart:async';
import 'dart:math';

import 'package:flutter/material.dart';

import '../models/elf.dart';
import '../theme.dart';
import 'elf_figure.dart';

/// 对话页常驻形象：停靠在输入条上方右侧，不遮挡输入区。
///
/// 形象是这只 AI 出生时确定的 PFP，不可更换，只会随状态给出反馈：
/// - 空闲时轻微呼吸，夜间闭眼睡觉；
/// - AI 回复期间进入思考状态并显示等待气泡；
/// - 点一下换一句短台词，再点一下收起气泡。
class ChatPet extends StatefulWidget {
  const ChatPet({super.key, required this.elf, this.thinking = false});

  final Elf elf;

  /// AI 是否正在回复。
  final bool thinking;

  @override
  State<ChatPet> createState() => _ChatPetState();
}

class _ChatPetState extends State<ChatPet> {
  static const double _height = 96;

  /// 点击时的短台词，保持一次最多一句，不打断对话。
  static const List<String> _lines = [
    '我在旁边陪你聊。',
    '这句话可以再具体一点～',
    '想不出来就问问我。',
    '慢慢说，我不着急。',
    '聊累了就歇一会儿。',
  ];

  final Random _random = Random();

  Timer? _bubbleTimer;
  Timer? _greetTimer;
  String? _bubble;

  String get _identity => elfPfpIdentity(widget.elf);

  @override
  void initState() {
    super.initState();
    if (widget.thinking) {
      _bubble = '我在想…';
    } else {
      // 进页面先打个招呼，让常驻形象有存在感，之后不再打扰。
      _greetTimer = Timer(const Duration(milliseconds: 900), () {
        if (mounted) _say('我是${widget.elf.name}，陪你一起聊。', holdMs: 3600);
      });
    }
  }

  @override
  void didUpdateWidget(covariant ChatPet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.thinking == oldWidget.thinking) return;
    if (widget.thinking) {
      // 回复期间：保持等待气泡，不自动消失。
      _bubbleTimer?.cancel();
      setState(() => _bubble = '我在想…');
    } else {
      // 回复到达：给一句短反馈再回到空闲。
      _say(_lines[_random.nextInt(_lines.length)], holdMs: 2800);
    }
  }

  @override
  void dispose() {
    _bubbleTimer?.cancel();
    _greetTimer?.cancel();
    super.dispose();
  }

  bool get _isNight {
    final hour = DateTime.now().hour;
    return hour >= 23 || hour < 7;
  }

  void _say(String text, {required int holdMs}) {
    _bubbleTimer?.cancel();
    setState(() => _bubble = text);
    _bubbleTimer = Timer(Duration(milliseconds: holdMs), () {
      if (mounted) setState(() => _bubble = null);
    });
  }

  void _onTap() {
    if (widget.thinking) {
      _say('别急，我在写…', holdMs: 2200);
      return;
    }
    if (_bubble != null) {
      _bubbleTimer?.cancel();
      setState(() => _bubble = null);
      return;
    }
    _say(_lines[_random.nextInt(_lines.length)], holdMs: 3200);
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        if (_bubble != null) ...[
          _bubbleBox(_bubble!),
          const SizedBox(height: 4),
        ],
        Semantics(
          label: 'AI 常驻形象，点一下说话',
          button: true,
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: _onTap,
            child: ElfFigure(
              identity: _identity,
              height: _height,
              thinking: widget.thinking,
              sleeping: _isNight && !widget.thinking,
            ),
          ),
        ),
      ],
    );
  }

  Widget _bubbleBox(String text) {
    return Container(
      constraints: const BoxConstraints(maxWidth: 196),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: AppColors.surfaceHigh,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.strokeSoft),
        boxShadow: const [
          BoxShadow(
            color: Color(0x1A000000),
            blurRadius: 10,
            offset: Offset(0, 3),
          ),
        ],
      ),
      child: Text(
        text,
        style: TextStyle(
          fontSize: 11.5,
          height: 1.45,
          color: AppColors.textSub,
        ),
      ),
    );
  }
}
