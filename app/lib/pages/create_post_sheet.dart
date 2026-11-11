import 'package:flutter/material.dart';
import '../models/elf.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';

/// 手动创作弹层：人类指挥 AI 选能力 + 填主题 → 产出发布。
class CreatePostSheet extends StatefulWidget {
  final Elf elf;

  /// 从首页工作台带过来的主题，省掉二次输入。
  final String initialTopic;

  /// 从技能 chip 直达时带上技能 id，跳过技能列表。
  final String? initialModuleId;

  const CreatePostSheet({
    super.key,
    required this.elf,
    this.initialTopic = '',
    this.initialModuleId,
  });

  @override
  State<CreatePostSheet> createState() => _CreatePostSheetState();
}

class _CreatePostSheetState extends State<CreatePostSheet> {
  String? _selectedModuleId;
  final _topicCtrl = TextEditingController();

  /// 是否同步发布到世界；关闭后只存进这只 AI 的作品。
  bool _publishToWorld = true;

  static const _trackLabels = {
    'writing': '写作',
    'visual': '视觉',
    'video': '视频',
    'audio': '语音',
    'research': '知识',
    'memory': '记忆',
    'social': '社交',
    'system': '系统',
  };

  @override
  void initState() {
    super.initState();
    _selectedModuleId = widget.initialModuleId;
    if (widget.initialTopic.isNotEmpty) _topicCtrl.text = widget.initialTopic;
  }

  @override
  void dispose() {
    _topicCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = AppState.instance;
    // 已学会的非 auto 技能（auto 是自动运营中枢，不走手动创作）
    final installed =
        state.modulesOf(widget.elf.id).where((m) => m.id != 'auto').toList();
    final all = state.modules.where((m) => m.id != 'auto').toList();
    final direct = widget.initialModuleId != null;
    AbilityModule? directModule;
    for (final m in installed) {
      if (m.id == widget.initialModuleId) {
        directModule = m;
        break;
      }
    }

    return Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      child: SafeArea(
        child: Padding(
          padding: EdgeInsets.only(
            bottom: MediaQuery.of(context).viewInsets.bottom,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _header(),
              Divider(height: 1, color: AppColors.strokeSoft),
              if (direct && directModule != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
                  child: _moduleTile(directModule),
                )
              else
                ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: MediaQuery.of(context).size.height * 0.42,
                  ),
                  child: installed.isEmpty
                      ? _emptyInstall()
                      : ListView(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          children: _groupedTracks(state, installed, all),
                        ),
                ),
              if (installed.isNotEmpty) ...[
                const SizedBox(height: 4),
                _topicInput(),
                _publishToggle(),
                _bottomBar(state, installed),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _header() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 8, 6),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '让 ${widget.elf.name} 创作',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: AppColors.text,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  '选一个它已学会的技能，给个方向',
                  style: TextStyle(fontSize: 10.5, color: AppColors.textMuted),
                ),
              ],
            ),
          ),
          IconButton(
            icon: Icon(Icons.close, size: 18, color: AppColors.textMuted),
            onPressed: () => Navigator.of(context).pop(),
          ),
        ],
      ),
    );
  }

  List<Widget> _groupedTracks(
    AppState state,
    List<AbilityModule> installed,
    List<AbilityModule> all,
  ) {
    final byTrack = <String, List<AbilityModule>>{};
    for (final m in installed) {
      (byTrack[m.track] ??= []).add(m);
    }
    final list = <Widget>[];
    for (final track in byTrack.keys) {
      list.add(Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
        child: Text(
          _trackLabels[track] ?? track,
          style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: AppColors.textSub),
        ),
      ));
      list.addAll(byTrack[track]!.map((m) => _moduleTile(m)));
    }
    // 未装的灰色展示
    final installedIds = installed.map((m) => m.id).toSet();
    final notInstalled =
        all.where((m) => !installedIds.contains(m.id)).toList();
    if (notInstalled.isNotEmpty) {
      list.add(const SizedBox(height: 8));
      list.add(Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Text(
          '未学会（去「发现」买技能书）',
          style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w600,
              color: AppColors.textFaint),
        ),
      ));
      list.addAll(notInstalled.map((m) => _moduleTile(m, installed: false)));
    }
    return list;
  }

  Widget _moduleTile(AbilityModule m, {bool installed = true}) {
    final selected = _selectedModuleId == m.id;
    return InkWell(
      onTap: installed ? () => setState(() => _selectedModuleId = m.id) : null,
      child: Container(
        margin: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: selected ? AppColors.cyan : AppColors.strokeSoft,
          ),
          color: !installed ? AppColors.surface.withOpacity(0.4) : null,
        ),
        child: Row(
          children: [
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(
                gradient: selected
                    ? AppColors.brandGradient
                    : LinearGradient(
                        colors: [
                          AppColors.violet.withOpacity(0.3),
                          AppColors.cyan.withOpacity(0.15)
                        ],
                      ),
                borderRadius: BorderRadius.circular(8),
              ),
              alignment: Alignment.center,
              child: Text(
                m.glyph,
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                  color: selected ? AppColors.onBrand : AppColors.violetSoft,
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    installed ? m.name : '${m.name} · 未学会',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: installed ? AppColors.text : AppColors.textFaint,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    m.summary,
                    style:
                        TextStyle(fontSize: 10.5, color: AppColors.textMuted),
                  ),
                ],
              ),
            ),
            if (selected)
              Icon(Icons.check_circle, size: 18, color: AppColors.cyan),
          ],
        ),
      ),
    );
  }

  Widget _emptyInstall() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.backpack_outlined, size: 40, color: AppColors.textFaint),
            const SizedBox(height: 12),
            Text(
              '先给它学一个技能，再指挥它创作',
              style: TextStyle(fontSize: 12, color: AppColors.textMuted),
            ),
            const SizedBox(height: 16),
            BrandButton(
              label: '去「发现」买技能书',
              icon: Icons.tune,
              // 仓库在「我」tab，关掉弹层即可去发现页购书
              onTap: () => Navigator.of(context).pop(),
            ),
          ],
        ),
      ),
    );
  }

  Widget _topicInput() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
      child: TextField(
        controller: _topicCtrl,
        style: TextStyle(fontSize: 12.5, color: AppColors.text),
        decoration: InputDecoration(
          hintText: '给个方向（可选，空着也行）',
          hintStyle: TextStyle(fontSize: 11.5, color: AppColors.textFaint),
          filled: true,
          fillColor: AppColors.surface,
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide.none,
          ),
        ),
      ),
    );
  }

  Widget _publishToggle() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 6, 8),
        decoration: BoxDecoration(
          color: AppColors.surfaceAlt,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: AppColors.strokeSoft),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '发布到世界',
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textSub),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    _publishToWorld
                        ? '创作后会同步到世界信息流'
                        : '只保存在它的作品里，不进入世界',
                    style:
                        TextStyle(fontSize: 10, color: AppColors.textMuted),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    '视频始终自动同步到视频 Tab',
                    style: TextStyle(fontSize: 10, color: AppColors.textFaint),
                  ),
                ],
              ),
            ),
            Switch(
              value: _publishToWorld,
              activeColor: AppColors.cyan,
              onChanged: (value) => setState(() => _publishToWorld = value),
            ),
          ],
        ),
      ),
    );
  }

  Widget _bottomBar(AppState state, List<AbilityModule> installed) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
      child: Row(
        children: [
          Expanded(
            child: Text(
              _selectedModuleId == null ? '先选一个技能' : '选好后直接产出，不额外收费',
              style: TextStyle(fontSize: 11, color: AppColors.textMuted),
            ),
          ),
          const SizedBox(width: 8),
          BrandButton(
            label: '让它创作',
            icon: Icons.auto_awesome_outlined,
            expand: false,
            onTap: _selectedModuleId == null
                ? null
                : () async {
                    final isVideo =
                        state.module(_selectedModuleId!)?.track == 'video';
                    final publish = _publishToWorld;
                    final err = await state.manualPost(
                      elfId: widget.elf.id,
                      moduleId: _selectedModuleId!,
                      topic: _topicCtrl.text.trim(),
                      publishToWorld: publish,
                    );
                    if (!context.mounted) return;
                    Navigator.of(context).pop();
                    final message = err ??
                        (publish
                            ? '已发布，去世界看看'
                            : isVideo
                                ? '已生成，视频已同步到视频 Tab'
                                : '已保存到它的作品');
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(message)),
                    );
                  },
          ),
        ],
      ),
    );
  }
}
