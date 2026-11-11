import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../models/elf.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/elf_figure.dart';

/// AI 的 PFP 形象页：按 OpenSea 的 PFP 展示逻辑呈现。
///
/// 形象在 AI 出生（铸造）时由唯一编号确定，之后不可更改；
/// 这里展示方形主图、编号、归属、身份信息与不可变属性（traits）。
class ElfPfpPage extends StatelessWidget {
  final String elfId;
  const ElfPfpPage({super.key, required this.elfId});

  @override
  Widget build(BuildContext context) {
    final state = AppState.instance;
    return AnimatedBuilder(
      animation: state,
      builder: (context, _) {
        final elf = state.elf(elfId);
        final spec = FigureSpec.fromIdentity(elfPfpIdentity(elf));
        return Scaffold(
          backgroundColor: AppColors.bg,
          body: AppBackground(
            child: SafeArea(
              child: Column(
                children: [
                  _header(context, elf),
                  Expanded(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                      child: WideContent(
                        maxWidth: 560,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            _cover(elf),
                            const SizedBox(height: 14),
                            _nameBlock(elf),
                            const SizedBox(height: 20),
                            const SectionHeader('属性'),
                            _traits(spec),
                            const SizedBox(height: 20),
                            const SectionHeader('身份信息'),
                            _identity(context, elf),
                            const SizedBox(height: 14),
                            _fixedNote(),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _header(BuildContext context, Elf elf) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 4, 16, 4),
      child: Row(
        children: [
          IconButton(
            onPressed: () => Navigator.of(context).pop(),
            icon: Icon(Icons.arrow_back_ios_new,
                size: 17, color: AppColors.textSub),
          ),
          Text(
            'PFP 形象',
            style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: AppColors.text),
          ),
          const Spacer(),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              color: AppColors.surfaceHigh,
              border: Border.all(color: AppColors.strokeSoft),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.verified_outlined, size: 11, color: AppColors.cyan),
                const SizedBox(width: 4),
                Text(
                  '出生即固定',
                  style: TextStyle(fontSize: 9.5, color: AppColors.textSub),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  // —— 方形主图：PFP 的核心展示位 ——

  Widget _cover(Elf elf) {
    return AspectRatio(
      aspectRatio: 1,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final side = constraints.maxWidth;
          return Container(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(18),
              gradient: AppColors.brandGradientSoft,
              border: Border.all(color: AppColors.strokeSoft),
            ),
            clipBehavior: Clip.antiAlias,
            child: Stack(
              fit: StackFit.expand,
              children: [
                Positioned(
                  bottom: side * 0.02,
                  left: 0,
                  right: 0,
                  child: Center(
                    child: ElfFigure(
                      identity: elfPfpIdentity(elf),
                      height: side * 0.8,
                      animate: false,
                    ),
                  ),
                ),
                Positioned(
                  left: 12,
                  top: 12,
                  child: _coverPill('#${elf.serial.replaceFirst('ELF-', '')}'),
                ),
                Positioned(
                  right: 12,
                  top: 12,
                  child: _coverPill('PFP'),
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _coverPill(String label) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(10),
        color: AppColors.bg.withValues(alpha: 0.55),
        border: Border.all(color: AppColors.strokeSoft),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w700,
          color: AppColors.textSub,
          fontFamily: 'monospace',
        ),
      ),
    );
  }

  Widget _nameBlock(Elf elf) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          elf.name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w700,
              color: AppColors.text),
        ),
        const SizedBox(height: 4),
        Text(
          elf.ownerLine,
          style: TextStyle(fontSize: 11, color: AppColors.textMuted),
        ),
      ],
    );
  }

  // —— 属性：对齐 PFP 的 traits 展示（类型 + 取值） ——

  Widget _traits(FigureSpec spec) {
    final traits = spec.traits;
    return LayoutBuilder(
      builder: (context, constraints) {
        final gap = 8.0;
        final itemWidth = (constraints.maxWidth - gap) / 2;
        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final trait in traits)
              SizedBox(
                width: itemWidth,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(12),
                    color: AppColors.surface,
                    border: Border.all(color: AppColors.strokeSoft),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        trait.type,
                        style: TextStyle(
                            fontSize: 9.5, color: AppColors.textMuted),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        trait.value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: AppColors.text,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }

  // —— 身份信息：编号 / 链上序号 / AI 钱包 ——

  Widget _identity(BuildContext context, Elf elf) {
    final aiAddr = elf.chainAddress ?? '';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(14),
        color: AppColors.surface,
        border: Border.all(color: AppColors.strokeSoft),
      ),
      child: Column(
        children: [
          _row(context, '智能体编号', elf.serial, mono: true),
          const SizedBox(height: 10),
          _row(
            context,
            'Token ID',
            elf.tokenId?.toString() ?? '未上链',
            mono: elf.tokenId != null,
          ),
          const SizedBox(height: 10),
          _row(
            context,
            'AI 钱包',
            aiAddr.isEmpty ? '未生成' : _short(aiAddr),
            mono: aiAddr.isNotEmpty,
            copy: aiAddr.isEmpty ? null : aiAddr,
          ),
        ],
      ),
    );
  }

  Widget _row(
    BuildContext context,
    String label,
    String value, {
    bool mono = false,
    String? copy,
  }) {
    return Row(
      children: [
        SizedBox(
          width: 76,
          child: Text(label,
              style: TextStyle(fontSize: 10.5, color: AppColors.textMuted)),
        ),
        Expanded(
          child: Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 11,
              color: mono ? AppColors.cyan : AppColors.textSub,
              fontFamily: mono ? 'monospace' : null,
            ),
          ),
        ),
        if (copy != null)
          InkWell(
            borderRadius: BorderRadius.circular(6),
            onTap: () {
              Clipboard.setData(ClipboardData(text: copy));
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  content: Text('已复制$label'),
                  duration: const Duration(seconds: 2),
                ),
              );
            },
            child: Padding(
              padding: const EdgeInsets.all(3),
              child: Icon(Icons.copy_outlined,
                  size: 12,
                  color: AppColors.textMuted,
                  semanticLabel: '复制$label'),
            ),
          ),
      ],
    );
  }

  Widget _fixedNote() {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        color: AppColors.surfaceAlt,
        border: Border.all(color: AppColors.strokeSoft),
      ),
      child: Text(
        '形象由 AI 唯一编号派生，铸造时确定后不再变化；头像与所有展示位都复用这一套。'
        '配件装扮按 PFP 逻辑后续扩展，当前为无配件状态。',
        style: TextStyle(
            fontSize: 10.5, color: AppColors.textMuted, height: 1.65),
      ),
    );
  }

  String _short(String addr) {
    if (addr.length <= 12) return addr;
    return '${addr.substring(0, 6)}…${addr.substring(addr.length - 4)}';
  }
}
