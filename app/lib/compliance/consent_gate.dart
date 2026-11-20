import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../pages/privacy_policy_page.dart';
import '../pages/user_agreement_page.dart';
import '../services/app_content_service.dart';
import '../push/push_service.dart';
import '../theme.dart';

/// 冷启动隐私授权门禁。
///
/// 应用市场审核要求：首次启动、收集任何个人信息之前，必须弹窗请求用户
/// 同意《隐私政策》与《用户协议》，且弹窗按钮需明确提供「同意」与「不同意」。
/// 未同意时只展示弹窗，不加载业务页面、不初始化推送与网络配置。
class PrivacyConsentGate extends StatefulWidget {
  const PrivacyConsentGate({super.key, required this.child});

  final Widget child;

  /// 同意状态存储键。政策发生重大变更时可升级版本号重新征得同意。
  static const storageKey = 'openelf.privacy.consent.v1';

  @override
  State<PrivacyConsentGate> createState() => _PrivacyConsentGateState();
}

enum _ConsentStatus { loading, pending, declined, agreed }

class _PrivacyConsentGateState extends State<PrivacyConsentGate> {
  _ConsentStatus _status = _ConsentStatus.loading;

  @override
  void initState() {
    super.initState();
    _restore();
  }

  Future<void> _restore() async {
    final prefs = await SharedPreferences.getInstance();
    final agreed = prefs.getBool(PrivacyConsentGate.storageKey) == true;
    if (!mounted) return;
    if (agreed) {
      await _prepareApp();
      if (!mounted) return;
      setState(() => _status = _ConsentStatus.agreed);
    } else {
      setState(() => _status = _ConsentStatus.pending);
    }
  }

  /// 仅在用户同意后初始化需要联网或使用设备信息的服务。
  Future<void> _prepareApp() async {
    await AppContentService.instance.loadCached();
    unawaited(AppContentService.instance.refresh());
    unawaited(PushService.instance.restore());
  }

  Future<void> _accept() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(PrivacyConsentGate.storageKey, true);
    await _prepareApp();
    if (!mounted) return;
    setState(() => _status = _ConsentStatus.agreed);
  }

  Future<void> _decline() async {
    setState(() => _status = _ConsentStatus.declined);
    // 拒绝后不进入应用；Android 按应用市场惯例直接退出。
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      await SystemNavigator.pop();
    }
  }

  void _openPolicy({required bool privacy}) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) =>
            privacy ? const PrivacyPolicyPage() : const UserAgreementPage(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    switch (_status) {
      case _ConsentStatus.agreed:
        return widget.child;
      case _ConsentStatus.declined:
        return _ConsentBackdrop(child: _declinedCard(context));
      case _ConsentStatus.pending:
        return _ConsentBackdrop(child: _consentCard(context));
      case _ConsentStatus.loading:
        return const _ConsentBackdrop(child: SizedBox.shrink());
    }
  }

  Widget _consentCard(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final width = size.width > 480 ? 420.0 : size.width - 44;
    final height = (size.height * 0.84).clamp(380.0, 700.0).toDouble();
    return SizedBox(
      width: width,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: height),
        child: Material(
          color: AppColors.surface,
          borderRadius: BorderRadius.circular(18),
          clipBehavior: Clip.antiAlias,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
                child: Text(
                  '隐私政策与用户协议',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.text,
                  ),
                ),
              ),
              Flexible(
                child: SingleChildScrollView(
                  key: const ValueKey('privacy-consent-scroll'),
                  padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      _body('欢迎使用开放精灵（OpenElf）。请在使用前阅读并同意《用户协议》与'
                          '《隐私政策》；未同意前我们不会收集你的个人信息。'),
                      _body('我们遵循最小必要原则，仅在提供对应功能时收集信息：'
                          '手机号用于注册登录与账号安全；设备标识、IP 与日志用于服务运行与风控；'
                          '你提交的文字、图片、视频用于 AI 创作与分享；'
                          '实名信息用于实名认证与提现；交易记录用于计费与对账。'),
                      _body('通知、位置、相册权限仅在你使用对应功能时申请，'
                          '拒绝授权不影响浏览、发布等其他功能。'),
                      _body('我们接入极光推送、微信 / 抖音 / 快手 / 哔哩哔哩分享、'
                          '支付宝、阿里云与火山方舟等第三方 SDK，仅在实现对应功能时处理必要信息，'
                          '不出售你的个人信息。'),
                      _body('你可在「我的 - 设置」查看政策全文、撤回授权或注销账号。'
                          '如不同意，请点击「不同意」退出应用。'),
                    ],
                  ),
                ),
              ),
              Divider(height: 1, color: AppColors.stroke),
              // 协议入口固定在底部，避免长文案滚动后用户找不到全文。
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                child: Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 4,
                  children: [
                    Text('阅读全文：',
                        style:
                            TextStyle(fontSize: 13, color: AppColors.textMuted)),
                    _policyLink(
                      key: const ValueKey('consent-open-terms'),
                      label: '《用户协议》',
                      privacy: false,
                    ),
                    _policyLink(
                      key: const ValueKey('consent-open-privacy'),
                      label: '《隐私政策》',
                      privacy: true,
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        key: const ValueKey('consent-decline'),
                        onPressed: _decline,
                        style: OutlinedButton.styleFrom(
                          foregroundColor: AppColors.textSub,
                          side: BorderSide(color: AppColors.stroke),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('不同意'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: FilledButton(
                        key: const ValueKey('consent-accept'),
                        onPressed: _accept,
                        style: FilledButton.styleFrom(
                          backgroundColor: AppColors.brand,
                          foregroundColor: AppColors.onBrand,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                        ),
                        child: const Text('同意'),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _declinedCard(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    return SizedBox(
      width: size.width > 480 ? 420.0 : size.width - 44,
      child: Material(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(18),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(22, 24, 22, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('未同意隐私政策',
                  style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: AppColors.text)),
              const SizedBox(height: 12),
              Text('我们无法在未获得你同意的情况下收集和处理个人信息，'
                  '因此暂时无法为你提供服务。你可以重新阅读协议后选择同意。',
                  style: TextStyle(
                      fontSize: 13.5, height: 1.6, color: AppColors.textSub)),
              const SizedBox(height: 20),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton(
                      onPressed: () =>
                          setState(() => _status = _ConsentStatus.pending),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppColors.textSub,
                        side: BorderSide(color: AppColors.stroke),
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                      child: const Text('重新阅读'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: FilledButton(
                      onPressed: () => SystemNavigator.pop(),
                      style: FilledButton.styleFrom(
                        backgroundColor: AppColors.brand,
                        foregroundColor: AppColors.onBrand,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                      child: const Text('退出应用'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _body(String text) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Text(text,
            style: TextStyle(
                fontSize: 13.5, height: 1.6, color: AppColors.textSub)),
      );

  Widget _policyLink({
    required Key key,
    required String label,
    required bool privacy,
  }) =>
      GestureDetector(
        key: key,
        onTap: () => _openPolicy(privacy: privacy),
        child: Text(label,
            style: TextStyle(
                fontSize: 13,
                color: AppColors.brand,
                fontWeight: FontWeight.w600)),
      );
}

class _ConsentBackdrop extends StatelessWidget {
  const _ConsentBackdrop({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: AppColors.bg,
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(vertical: 20),
              child: child,
            ),
          ),
        ),
      );
}
