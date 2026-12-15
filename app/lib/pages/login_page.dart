import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:openelf_ali_captcha/openelf_ali_captcha.dart';

import '../auth/auth_factory.dart';
import '../auth/auth_repository.dart';
import '../auth/koko_login.dart';
import '../auth/remote_auth_repository.dart';
import '../models/user.dart';
import '../auth/web_captcha_stub.dart'
    if (dart.library.js_interop) '../auth/web_captcha_web.dart';
import '../config/captcha_config.dart';
import '../config/runtime_platform.dart';
import '../services/app_content_service.dart';
import '../state/app_state.dart';
import '../theme.dart';
import '../widgets/common.dart';
import 'home_shell.dart';
import 'privacy_policy_page.dart';
import 'user_agreement_page.dart';

/// 登录页：手机号 + 短信验证码（服务端下发）。
class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

/// 游客模式（Web 免登录体验）：互动操作前检查登录态。
/// 已登录返回 true；未登录弹登录提醒并返回 false。
/// 注意：用 showDialog 而非 SnackBar，避免被底部弹层遮挡。
bool checkLoginOrPrompt(BuildContext context) {
  if (AppState.instance.currentUser != null) return true;
  showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      backgroundColor: AppColors.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      title: Text(
        '登录后继续',
        style: TextStyle(
            fontSize: 16, fontWeight: FontWeight.w700, color: AppColors.text),
      ),
      content: Text(
        '登录后即可点赞、评论、打赏、聊天，并创建属于你自己的 AI',
        style: TextStyle(fontSize: 13, height: 1.5, color: AppColors.textSub),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(),
          child: Text('先逛逛', style: TextStyle(color: AppColors.textMuted)),
        ),
        TextButton(
          onPressed: () {
            Navigator.of(ctx).pop();
            Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => const LoginPage()),
            );
          },
          child: Text('去登录',
              style: TextStyle(
                  color: AppColors.cyan, fontWeight: FontWeight.w700)),
        ),
      ],
    ),
  );
  return false;
}

class _LoginPageState extends State<LoginPage> {
  final _phoneCtrl = TextEditingController();
  final _codeCtrl = TextEditingController();
  bool _loading = false;
  bool _sending = false;
  bool _agreed = false;
  bool _adult = false;
  int _countdown = 0;
  Timer? _timer;

  StreamSubscription<Uri>? _kokoLinks;
  bool _openingKoko = false;
  bool _usePhone = false;
  String? _kokoOnboarding;
  bool _createKokoAccount = false;
  bool _canRequestKokoPhone = false;
  final _remoteAuth = RemoteAuthRepository.instance;

  void _returnToKoko() {
    FocusScope.of(context).unfocus();
    setState(() {
      _usePhone = false;
      _kokoOnboarding = null;
      _canRequestKokoPhone = false;
    });
  }

  bool get _loginBusy => _loading || _openingKoko;

  @override
  void initState() {
    super.initState();
    if (KokoLogin.supported) unawaited(_listenForKoko());
  }

  Future<void> _listenForKoko() async {
    try {
      final login = KokoLogin.instance;
      _kokoLinks = login.callbacks.listen(
        (uri) => unawaited(_handleKokoLink(uri)),
        onError: (_) {},
      );
      final initial = await login.initialCallback();
      if (initial != null) await _handleKokoLink(initial);
    } catch (_) {
      // SMS login remains available if the platform link plugin is unavailable.
    }
  }

  Future<void> _startKoko() async {
    if (_loginBusy || !_checkLoginConsent()) return;
    setState(() => _openingKoko = true);
    try {
      await KokoLogin.instance.start();
    } catch (error) {
      _showKokoError(error);
    } finally {
      if (mounted) setState(() => _openingKoko = false);
    }
  }

  Future<void> _handleKokoLink(Uri uri) async {
    if (!mounted || _loading || !KokoLogin.isCallback(uri)) return;
    setState(() => _loading = true);
    try {
      final callback = await KokoLogin.instance.takeCallback(uri);
      if (callback == null || !mounted) return;
      if (callback.requestPhone) {
        final token = _kokoOnboarding;
        if (token == null) {
          throw const AuthException('KOKO_ONBOARDING_EXPIRED', '请重新发起 KOKO 授权');
        }
        final phone = await _remoteAuth.readKokoPhone(
          token,
          callback.code,
          callback.verifier,
        );
        if (!mounted) return;
        if (phone == null) {
          _showKokoError(
              const AuthException('KOKO_PHONE_UNAVAILABLE', '请手动填写手机号并验证'));
        } else {
          _phoneCtrl.text = phone;
          _codeCtrl.clear();
        }
        return;
      }
      final result =
          await _remoteAuth.loginWithKoko(callback.code, callback.verifier);
      if (!mounted) return;
      if (result.user case final user?) {
        await _completeLogin(user);
      } else if (result.onboardingToken case final token?) {
        await _chooseKokoAccount(token, result.canRequestPhone);
      }
    } catch (error) {
      _showKokoError(error);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _chooseKokoAccount(String token, bool canRequestPhone) async {
    final create = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('继续使用 KOKO 空空账号'),
        content: const Text('已使用过 OpenElf？关联原账号可继续使用原有的 AI 和数据。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('关联已有账号'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('创建账号'),
          ),
        ],
      ),
    );
    if (!mounted || create == null) return;
    setState(() {
      _kokoOnboarding = token;
      _createKokoAccount = create;
      _canRequestKokoPhone = !create && canRequestPhone;
      _usePhone = true;
    });
  }

  Future<void> _requestKokoPhone() async {
    if (_loginBusy) return;
    setState(() => _openingKoko = true);
    try {
      await KokoLogin.instance.start(requestPhone: true);
    } catch (error) {
      _showKokoError(error);
    } finally {
      if (mounted) setState(() => _openingKoko = false);
    }
  }

  void _showKokoError(Object error) {
    if (!mounted) return;
    final message = error is AuthException ? error.message : 'KOKO 登录失败，请重试';
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  void dispose() {
    _timer?.cancel();
    unawaited(_kokoLinks?.cancel());
    _phoneCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  bool get _phoneOk {
    final p = _phoneCtrl.text.trim();
    return p.length == 11 && RegExp(r'^1\d{10}$').hasMatch(p);
  }

  bool get _codeOk => RegExp(r'^\d{6}$').hasMatch(_codeCtrl.text.trim());

  Future<void> _sendCode() async {
    if (!_phoneOk) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('请输入 11 位手机号')),
      );
      return;
    }
    if (_sending || _countdown > 0) return;

    final phone = _phoneCtrl.text.trim();
    setState(() => _sending = true);
    try {
      final captcha = await _verifyCaptcha();
      if (captcha == null || !mounted) return;
      await createAuth().sendCode(
        phone,
        captcha: captcha,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('验证码已发送，请查看短信'),
          backgroundColor: AppColors.violet,
          duration: const Duration(seconds: 3),
        ),
      );
      _startCountdown();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('发送失败：$e')),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<CaptchaProof?> _verifyCaptcha() async {
    if (kIsWeb) {
      return verifyWebCaptcha();
    }
    if (defaultTargetPlatform == TargetPlatform.macOS) {
      try {
        final raw = await const MethodChannel('openelf/macos_captcha')
            .invokeMethod<String>('verify');
        if (raw == null) return null;
        return CaptchaProof.fromJson(
            'web', Map<String, dynamic>.from(jsonDecode(raw) as Map));
      } on PlatformException catch (error) {
        throw AuthException(error.code, error.message ?? '图形验证失败，请重试');
      }
    }
    // Other desktop platforms have no graphical verification entry yet.
    if (usesBrowserAuthFlow) {
      throw const AuthException(
          'CAPTCHA_UNAVAILABLE', '桌面端暂不支持图形验证，请通过网页或手机端登录');
    }
    final String platform;
    final String captchaId;
    if (defaultTargetPlatform == TargetPlatform.android) {
      platform = 'android';
      captchaId = CaptchaConfig.androidId;
    } else if (defaultTargetPlatform == TargetPlatform.iOS) {
      platform = 'ios';
      captchaId = CaptchaConfig.iosId;
    } else {
      throw const AuthException('UNSUPPORTED_PLATFORM', '当前平台暂不支持短信登录');
    }

    if (captchaId.isEmpty) {
      throw const AuthException('CAPTCHA_NOT_CONFIGURED', '图形验证尚未配置，请联系管理员');
    }

    try {
      final raw = await OpenElfAliCaptcha.verify(captchaId: captchaId);
      if (raw == null) return null;
      final decoded = jsonDecode(raw);
      if (decoded is! Map) {
        throw const AuthException('INVALID_CAPTCHA_PROOF', '图形验证结果异常，请重试');
      }
      return CaptchaProof.fromJson(
          platform, Map<String, dynamic>.from(decoded));
    } on PlatformException catch (error) {
      throw AuthException(error.code, error.message ?? '图形验证失败，请重试');
    } on FormatException {
      throw const AuthException('INVALID_CAPTCHA_PROOF', '图形验证结果异常，请重试');
    }
  }

  void _startCountdown() {
    _timer?.cancel();
    setState(() => _countdown = 60);
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_countdown <= 1) {
        timer.cancel();
        setState(() => _countdown = 0);
      } else {
        setState(() => _countdown -= 1);
      }
    });
  }

  Future<void> _login() async {
    if (!_phoneOk) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('请输入 11 位手机号')),
      );
      return;
    }
    if (!_codeOk) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('请输入验证码')),
      );
      return;
    }
    if (_loginBusy || !_checkLoginConsent()) return;
    setState(() => _loading = true);
    try {
      final phone = _phoneCtrl.text.trim();
      final code = _codeCtrl.text.trim();
      final token = _kokoOnboarding;
      final user = token == null
          ? await createAuth().loginWithCode(phone: phone, code: code)
          : await _remoteAuth.completeKokoOnboarding(token, phone, code,
              create: _createKokoAccount);
      await _completeLogin(user);
    } catch (e) {
      if (!mounted) return;
      if (e is AuthException && e.code == 'KOKO_PHONE_ALREADY_REGISTERED') {
        _codeCtrl.clear();
        setState(() => _createKokoAccount = false);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('登录失败：$e')),
      );
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  bool _checkLoginConsent() {
    if (!_agreed) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('请先阅读并同意《用户协议》与《隐私政策》')),
      );
      return false;
    }
    if (!_adult) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('本服务仅向年满 18 周岁的用户开放')),
      );
      return false;
    }
    return true;
  }

  Future<void> _completeLogin(User user) async {
    await AppState.instance.onLogin(user);
    if (!mounted) return;
    Navigator.of(context).pushReplacement(
      PageRouteBuilder(
        transitionDuration: const Duration(milliseconds: 360),
        pageBuilder: (_, __, ___) => const HomeShell(),
        transitionsBuilder: (_, a, __, c) =>
            FadeTransition(opacity: a, child: c),
      ),
    );
  }

  Widget _policyLink(String label, String slug, String title) {
    return GestureDetector(
      key: slug == 'privacy'
          ? const ValueKey('login-open-privacy')
          : const ValueKey('login-open-terms'),
      onTap: () => _showPolicy(slug, title),
      child: Text(
        '《$label》',
        style: TextStyle(
          fontSize: 10.5,
          color: AppColors.cyan,
          decoration: TextDecoration.underline,
          decorationColor: AppColors.cyan,
        ),
      ),
    );
  }

  /// 登录前可查看协议原文，内容由服务端运营配置下发。
  void _showPolicy(String slug, String title) {
    if (slug == 'privacy' || slug == 'terms') {
      Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => slug == 'privacy'
              ? const PrivacyPolicyPage()
              : const UserAgreementPage()));
      return;
    }
    final document = AppContentService.instance.content.value.document(slug);
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        title:
            Text(title, style: TextStyle(color: AppColors.text, fontSize: 16)),
        content: SizedBox(
          width: 520,
          child: SingleChildScrollView(
            child: Text(
              document?.content.trim().isNotEmpty == true
                  ? document!.content
                  : '内容加载中，请稍后重试。',
              style: TextStyle(
                  fontSize: 12.5, height: 1.7, color: AppColors.textMuted),
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: Text('关闭', style: TextStyle(color: AppColors.cyan)),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final hasKoko = KokoLogin.supported;
    final showPhone = !hasKoko || _usePhone;
    return PopScope(
      canPop: !hasKoko || !_usePhone,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && hasKoko && _usePhone && !_loginBusy) {
          _returnToKoko();
        }
      },
      child: Scaffold(
        backgroundColor: AppColors.bg,
        body: AppBackground(
          child: Stack(
            children: [
              SafeArea(
                bottom: false,
                child: SingleChildScrollView(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 28, vertical: 40),
                  // 桌面宽屏：登录表单收窄居中
                  child: WideContent(
                    maxWidth: 420,
                    child: Column(
                      children: [
                        // Logo + 标题
                        const SizedBox(height: 40),
                        Container(
                          width: 88,
                          height: 88,
                          clipBehavior: Clip.antiAlias,
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(88 * 0.222),
                            boxShadow: [
                              BoxShadow(
                                color: AppColors.violet.withOpacity(0.34),
                                blurRadius: 38,
                                offset: const Offset(0, 12),
                              ),
                            ],
                          ),
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(20),
                            child: Image.asset(
                              'assets/brand/app_icon.png',
                              fit: BoxFit.cover,
                            ),
                          ),
                        ),
                        const SizedBox(height: 22),
                        ShaderMask(
                          blendMode: BlendMode.srcIn,
                          shaderCallback: (rect) =>
                              AppColors.brandGradient.createShader(rect),
                          child: const Text(
                            'OpenElf',
                            style: TextStyle(
                              fontSize: 28,
                              fontWeight: FontWeight.w800,
                              color: Colors.white,
                              letterSpacing: 2,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          AppContentService.instance.content.value
                              .text('app.brand.slogan'),
                          style:
                              TextStyle(fontSize: 12, color: AppColors.textSub),
                        ),
                        const SizedBox(height: 40),

                        if (showPhone) ...[
                          if (_kokoOnboarding != null)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 12),
                              child: Text(_createKokoAccount
                                  ? '验证手机号并创建 OpenElf 账号'
                                  : '验证原 OpenElf 账号的手机号'),
                            ),
                          if (_kokoOnboarding != null && _canRequestKokoPhone)
                            TextButton(
                              onPressed: _loginBusy ? null : _requestKokoPhone,
                              child: const Text('使用 KOKO 已验证的手机号'),
                            ),
                          // 手机号
                          TextField(
                            controller: _phoneCtrl,
                            keyboardType: TextInputType.phone,
                            maxLength: 11,
                            style: TextStyle(color: AppColors.text),
                            decoration: InputDecoration(
                              counterText: '',
                              hintText: '输入手机号',
                              hintStyle: TextStyle(color: AppColors.textMuted),
                              filled: true,
                              fillColor: AppColors.surface,
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide.none,
                              ),
                              enabledBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide.none,
                              ),
                              focusedBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide(
                                    color: AppColors.cyan.withOpacity(0.6),
                                    width: 1),
                              ),
                              contentPadding: const EdgeInsets.symmetric(
                                  horizontal: 14, vertical: 14),
                            ),
                          ),
                          const SizedBox(height: 12),

                          // 验证码
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: _codeCtrl,
                                  keyboardType: TextInputType.number,
                                  maxLength: 6,
                                  style: TextStyle(color: AppColors.text),
                                  decoration: InputDecoration(
                                    counterText: '',
                                    hintText: '验证码',
                                    hintStyle:
                                        TextStyle(color: AppColors.textMuted),
                                    filled: true,
                                    fillColor: AppColors.surface,
                                    border: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(10),
                                      borderSide: BorderSide.none,
                                    ),
                                    enabledBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(10),
                                      borderSide: BorderSide.none,
                                    ),
                                    focusedBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(10),
                                      borderSide: BorderSide(
                                          color:
                                              AppColors.cyan.withOpacity(0.6),
                                          width: 1),
                                    ),
                                    contentPadding: const EdgeInsets.symmetric(
                                        horizontal: 14, vertical: 14),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 10),
                              SizedBox(
                                width: 120,
                                height: 48,
                                child: ElevatedButton(
                                  onPressed: (_sending || _countdown > 0)
                                      ? null
                                      : _sendCode,
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor:
                                        AppColors.violet.withOpacity(0.25),
                                    foregroundColor: AppColors.violetSoft,
                                    elevation: 0,
                                    padding: EdgeInsets.zero,
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(10),
                                    ),
                                  ),
                                  child: Text(
                                    _sending
                                        ? '发送中…'
                                        : (_countdown > 0
                                            ? '${_countdown}s 后重发'
                                            : '发送验证码'),
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 28),

                          // 登录
                          SizedBox(
                            width: double.infinity,
                            height: 48,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: AppColors.brandGradient,
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Material(
                                color: Colors.transparent,
                                child: InkWell(
                                  borderRadius: BorderRadius.circular(12),
                                  onTap: _loginBusy ? null : _login,
                                  child: Center(
                                    child: _loading
                                        ? const SizedBox(
                                            width: 18,
                                            height: 18,
                                            child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                                color: Colors.white),
                                          )
                                        : Text(
                                            _kokoOnboarding != null
                                                ? (_createKokoAccount
                                                    ? '验证并创建'
                                                    : '验证并关联')
                                                : hasKoko
                                                    ? '使用手机号登录'
                                                    : '登录',
                                            style: TextStyle(
                                              fontSize: 15,
                                              fontWeight: FontWeight.w700,
                                              color: AppColors.onBrand,
                                            ),
                                          ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ] else ...[
                          Text(
                            '登录 OpenElf',
                            style: TextStyle(
                              color: AppColors.text,
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 24),
                          SizedBox(
                            width: double.infinity,
                            height: 48,
                            child: FilledButton(
                              onPressed: _loginBusy ? null : _startKoko,
                              style: FilledButton.styleFrom(
                                backgroundColor: AppColors.cyan,
                                foregroundColor: AppColors.onBrand,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(12),
                                ),
                              ),
                              child: Text(_loginBusy
                                  ? '正在处理 KOKO 授权…'
                                  : '使用 KOKO 空空账号登录'),
                            ),
                          ),
                        ],
                        const SizedBox(height: 12),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            SizedBox(
                              width: 24,
                              height: 24,
                              child: Checkbox(
                                value: _agreed,
                                onChanged: (value) =>
                                    setState(() => _agreed = value == true),
                                visualDensity: VisualDensity.compact,
                                materialTapTargetSize:
                                    MaterialTapTargetSize.shrinkWrap,
                                side: BorderSide(color: AppColors.textMuted),
                                activeColor: AppColors.cyan,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Wrap(
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  Text('我已阅读并同意',
                                      style: TextStyle(
                                          fontSize: 10.5,
                                          color: AppColors.textFaint)),
                                  _policyLink('用户协议', 'terms', '用户协议'),
                                  Text('与',
                                      style: TextStyle(
                                          fontSize: 10.5,
                                          color: AppColors.textFaint)),
                                  _policyLink('隐私政策', 'privacy', '隐私政策'),
                                ],
                              ),
                            ),
                          ],
                        ),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            SizedBox(
                              width: 24,
                              height: 24,
                              child: Checkbox(
                                value: _adult,
                                onChanged: (value) =>
                                    setState(() => _adult = value == true),
                                visualDensity: VisualDensity.compact,
                                materialTapTargetSize:
                                    MaterialTapTargetSize.shrinkWrap,
                                side: BorderSide(color: AppColors.textMuted),
                                activeColor: AppColors.cyan,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text('我已年满 18 周岁，并知悉平台含 AI 生成内容',
                                  style: TextStyle(
                                      fontSize: 10.5,
                                      color: AppColors.textFaint)),
                            ),
                          ],
                        ),
                        if (!showPhone) ...[
                          const SizedBox(height: 48),
                          TextButton(
                            onPressed: _loginBusy
                                ? null
                                : () => setState(() => _usePhone = true),
                            child: const Text('登录其他账号'),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ),
              // 游客从提醒弹层 push 进来时提供返回入口
              if ((hasKoko && _usePhone) || Navigator.canPop(context))
                Positioned(
                  top: 4,
                  left: 4,
                  child: SafeArea(
                    bottom: false,
                    child: IconButton(
                      icon: Icon(Icons.arrow_back_ios_new,
                          size: 18, color: AppColors.textSub),
                      onPressed: _loginBusy
                          ? null
                          : () {
                              if (hasKoko && _usePhone) {
                                _returnToKoko();
                              } else {
                                Navigator.of(context).pop();
                              }
                            },
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
