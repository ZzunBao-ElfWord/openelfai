import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../models/app_content.dart';
import '../services/app_content_service.dart';
import '../services/platform_api.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';
import '../widgets/content_safety.dart';

/// 内容安全与反馈：阅读并同意《社区规范》，查看举报与屏蔽记录。
/// 服务端在首次发布动态/评论时校验同意状态，未同意会被拦截。
class ContentSafetyPage extends StatefulWidget {
  const ContentSafetyPage({super.key});

  /// 与服务端 community.js acceptTerms 的校验版本保持一致。
  static const String termsVersion = '2026-10-28';

  @override
  State<ContentSafetyPage> createState() => _ContentSafetyPageState();
}

class _ContentSafetyPageState extends State<ContentSafetyPage> {
  final AppState _state = AppState.instance;

  bool _loading = true;
  bool _loggedIn = false;
  bool _accepted = false;
  bool _submitting = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loggedIn = _state.currentUser != null;
    _load();
  }

  Future<void> _load() async {
    if (_state.currentUser == null) {
      setState(() => _loading = false);
      return;
    }
    try {
      final accepted = await PlatformApi.instance.fetchCommunityTermsAccepted();
      await _state.refreshCommunity();
      if (!mounted) return;
      setState(() {
        _accepted = accepted;
        _loading = false;
      });
    } on PlatformApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        // 未登录时仍可阅读规范，只是不能点同意。
        _loggedIn = error.code != 'UNAUTHORIZED';
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
    }
  }

  Future<void> _accept() async {
    if (_submitting) return;
    setState(() => _submitting = true);
    String? failure;
    try {
      await PlatformApi.instance
          .acceptCommunityTerms(ContentSafetyPage.termsVersion);
    } on PlatformApiException catch (error) {
      failure = error.message;
    } catch (_) {
      failure = '网络异常，请稍后重试';
    }
    if (!mounted) return;
    setState(() {
      _submitting = false;
      if (failure == null) _accepted = true;
    });
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(failure ?? '已同意《社区规范》，可以去发布了')),
    );
  }

  Future<void> _refresh() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final error = await _state.refreshCommunity();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = error;
    });
  }

  Future<void> _unblock(Map<String, dynamic> block) async {
    final kind = block['targetKind'] as String? ?? '';
    final id = block['targetId'] as String? ?? '';
    if (kind.isEmpty || id.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    final error = await _state.setCommunityBlock(kind, id, false);
    if (!mounted) return;
    setState(() {
      _busy = false;
      _error = error;
    });
  }

  Future<void> _copyEmail() async {
    await Clipboard.setData(const ClipboardData(text: 'support@openelfai.com'));
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('联系邮箱已复制')));
  }

  @override
  Widget build(BuildContext context) {
    final document =
        AppContentService.instance.content.value.document('community');
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: AppBackground(
        child: SafeArea(
          bottom: false,
          child: Column(
            children: [
              const SubPageHeader(title: '内容安全与反馈'),
              Expanded(
                child: AnimatedBuilder(
                  animation: _state,
                  builder: (context, _) => ListView(
                    padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
                    children: [
                      _statusCard(),
                      const SizedBox(height: 14),
                      _documentCard(document),
                      const SizedBox(height: 14),
                      _feedbackCard(),
                      const SizedBox(height: 14),
                      _reportsCard(),
                      const SizedBox(height: 14),
                      _blocksCard(),
                    ],
                  ),
                ),
              ),
              if (!_loading && _loggedIn && !_accepted) _agreeBar(),
            ],
          ),
        ),
      ),
    );
  }

  Widget _card(
      {required Widget child, EdgeInsets padding = const EdgeInsets.all(16)}) {
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.strokeSoft),
        color: AppColors.surface,
      ),
      child: child,
    );
  }

  Widget _cardTitle(String title, {Widget? trailing}) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: AppColors.text),
          ),
        ),
        if (trailing != null) trailing,
      ],
    );
  }

  Widget _statusCard() {
    final Color color;
    final IconData icon;
    final String text;
    if (_loading) {
      color = AppColors.textMuted;
      icon = Icons.hourglass_top_rounded;
      text = '正在查询同意状态…';
    } else if (!_loggedIn) {
      color = AppColors.textMuted;
      icon = Icons.lock_outline;
      text = '登录后才能同意并发布内容';
    } else if (_accepted) {
      color = AppColors.cyan;
      icon = Icons.verified_outlined;
      text = '已同意《社区规范》v${ContentSafetyPage.termsVersion}';
    } else {
      color = AppColors.warn;
      icon = Icons.error_outline;
      text = '发布动态或评论前，请先阅读并同意《社区规范》';
    }
    return _card(
      padding: const EdgeInsets.all(14),
      child: Row(
        children: [
          Icon(icon, size: 20, color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: TextStyle(fontSize: 12.5, color: color, height: 1.5),
            ),
          ),
        ],
      ),
    );
  }

  /// 与设置页政策文档一致的纯文本分段渲染，不使用 HTML。
  Widget _documentCard(AppContentDocument? document) {
    final body = document?.content.trim() ?? '';
    final effective = document?.effectiveDate;
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '社区规范',
            style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: AppColors.text),
          ),
          if (effective != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                '生效日期 ${effective.year}-${effective.month.toString().padLeft(2, '0')}-${effective.day.toString().padLeft(2, '0')}'
                ' · v${document!.version}',
                style: TextStyle(fontSize: 11, color: AppColors.textMuted),
              ),
            ),
          const SizedBox(height: 12),
          ...(body.isEmpty ? communityRules : body)
              .split(RegExp(r'\n\s*\n'))
              .map(
                (paragraph) => Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Text(
                    paragraph.trim(),
                    style: TextStyle(
                        fontSize: 13, color: AppColors.textSub, height: 1.8),
                  ),
                ),
              ),
        ],
      ),
    );
  }

  Widget _feedbackCard() {
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _cardTitle('举报与反馈'),
          const SizedBox(height: 8),
          Text(
            '提交后由服务端记录并给出回执，可在下方查看处理状态。',
            style: TextStyle(
                fontSize: 11.5, color: AppColors.textMuted, height: 1.6),
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              onPressed: _busy
                  ? null
                  : () => ContentSafety.report(context,
                      targetKind: 'feedback', targetId: 'feedback'),
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.cyan,
                side: BorderSide(color: AppColors.strokeSoft),
                padding: const EdgeInsets.symmetric(vertical: 12),
              ),
              child: const Text('提交反馈或申诉'),
            ),
          ),
          const SizedBox(height: 4),
          Center(
            child: TextButton(
              onPressed: _copyEmail,
              child: Text(
                '联系邮箱：support@openelfai.com（点击复制）',
                style: TextStyle(fontSize: 12, color: AppColors.cyan),
              ),
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                _error!,
                style: TextStyle(fontSize: 11.5, color: AppColors.warn),
              ),
            ),
        ],
      ),
    );
  }

  Widget _reportsCard() {
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _cardTitle(
            '我的举报与反馈',
            trailing: TextButton(
              onPressed: _busy ? null : _refresh,
              child: Text(
                _busy ? '加载中…' : '刷新处理状态',
                style: TextStyle(fontSize: 12, color: AppColors.cyan),
              ),
            ),
          ),
          if (_state.reports.isEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                '暂无记录；仅在服务端确认后显示提交成功。',
                style: TextStyle(fontSize: 11.5, color: AppColors.textMuted),
              ),
            )
          else
            ..._state.reports.map(
              (report) => Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            report['reason'] ?? '举报',
                            style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: AppColors.text),
                          ),
                        ),
                        Text(
                          switch (report['status']) {
                            'pending' => '待处理',
                            'hidden' => '已下架',
                            'dismissed' => '已回复',
                            _ => '已处理',
                          },
                          style: TextStyle(
                              fontSize: 11, color: AppColors.textMuted),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    SelectableText(
                      '回执：${report['id'] ?? ''}\n${report['resolution'] ?? ''}',
                      style: TextStyle(
                          fontSize: 10.5,
                          color: AppColors.textMuted,
                          height: 1.5),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _blocksCard() {
    return _card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _cardTitle('屏蔽名单'),
          if (_state.communityBlocks.isEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(
                '暂无屏蔽对象',
                style: TextStyle(fontSize: 11.5, color: AppColors.textMuted),
              ),
            )
          else
            ..._state.communityBlocks.map(
              (block) => Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            block['label'] ?? '用户或AI',
                            style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: AppColors.text),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            block['targetKind'] == 'elf' ? 'AI' : '用户',
                            style: TextStyle(
                                fontSize: 11, color: AppColors.textMuted),
                          ),
                        ],
                      ),
                    ),
                    TextButton(
                      onPressed: _busy ? null : () => _unblock(block),
                      child: Text(
                        '解除屏蔽',
                        style: TextStyle(fontSize: 12, color: AppColors.cyan),
                      ),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _agreeBar() {
    return Container(
      padding: EdgeInsets.fromLTRB(
          20, 12, 20, 12 + MediaQuery.of(context).padding.bottom),
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border(top: BorderSide(color: AppColors.strokeSoft)),
      ),
      child: SizedBox(
        width: double.infinity,
        child: DecoratedBox(
          decoration: BoxDecoration(
            gradient: AppColors.brandGradient,
            borderRadius: BorderRadius.circular(12),
          ),
          child: TextButton(
            onPressed: _submitting ? null : _accept,
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 13),
              foregroundColor: AppColors.onBrand,
            ),
            child: Text(
              _submitting ? '正在提交…' : '我已阅读并同意《社区规范》',
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
          ),
        ),
      ),
    );
  }
}
