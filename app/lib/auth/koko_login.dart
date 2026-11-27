import 'dart:convert';
import 'dart:math';

import 'package:app_links/app_links.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:url_launcher/url_launcher.dart';

import 'auth_repository.dart';
import 'remote_auth_repository.dart';

class KokoLogin {
  KokoLogin._();

  static final instance = KokoLogin._();
  static const _enabled = bool.fromEnvironment('KOKO_CONNECTED_LOGIN');
  static const _storageKey = 'openelf.kokoAuthorization';
  static const _storage = FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  static bool get supported =>
      _enabled &&
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.android);

  final _androidCallbacks = const EventChannel('openelf/koko_callback')
      .receiveBroadcastStream()
      .map((event) => Uri.parse(event as String));

  bool get _isAndroid => defaultTargetPlatform == TargetPlatform.android;

  Stream<Uri> get callbacks =>
      _isAndroid ? _androidCallbacks : AppLinks().uriLinkStream;

  Future<Uri?> initialCallback() async =>
      _isAndroid ? null : AppLinks().getInitialLink();

  final _auth = RemoteAuthRepository.instance;
  bool _starting = false;
  bool _busy = false;

  String _randomValue() {
    final random = Random.secure();
    return _encode(List.generate(32, (_) => random.nextInt(256)));
  }

  String _encode(List<int> bytes) => base64UrlEncode(bytes).replaceAll('=', '');

  Future<void> start({String? userId, bool requestPhone = false}) async {
    if (_starting || _busy) return;
    _starting = true;
    try {
      final state = _randomValue();
      final verifier = _randomValue();
      final digest = await Sha256().hash(ascii.encode(verifier));
      final createdAt = DateTime.now();
      final result = await _auth.startKokoLogin(state, _encode(digest.bytes),
          requestPhone: requestPhone);
      final url = Uri.tryParse(result['authorizationUrl'] as String? ?? '');
      if (url == null || url.scheme != 'https' || !url.hasAuthority) {
        throw const AuthException('INVALID_RESPONSE', 'KOKO 授权地址无效');
      }
      if (_busy) {
        throw const AuthException('KOKO_BUSY', '正在处理 KOKO 授权，请稍后重试');
      }
      _busy = true;
      try {
        await _storage.write(
          key: _storageKey,
          value: jsonEncode({
            'state': state,
            'verifier': verifier,
            'userId': userId,
            'requestPhone': requestPhone,
            'expiresAt': createdAt
                .add(const Duration(minutes: 5, seconds: 90))
                .millisecondsSinceEpoch,
          }),
        );
      } finally {
        _busy = false;
      }
      if (!await launchUrl(url, mode: LaunchMode.externalApplication)) {
        throw const AuthException('KOKO_LAUNCH_FAILED', '无法打开 KOKO 授权页面');
      }
    } finally {
      _starting = false;
    }
  }

  static bool isCallback(Uri uri) =>
      uri.scheme == 'https' &&
      uri.authority == 'openelfai.com' &&
      uri.path == '/auth/koko/callback' &&
      !uri.hasFragment;

  Future<({String code, String verifier, bool requestPhone})?> takeCallback(
    Uri uri, {
    String? userId,
  }) async {
    if (!supported || _busy || !isCallback(uri)) return null;
    _busy = true;
    try {
      final raw = await _storage.read(key: _storageKey);
      if (raw == null) return null;
      final pending = jsonDecode(raw) as Map<String, dynamic>;
      final params = uri.queryParametersAll;
      final states = params['state'];
      if (pending['userId'] != userId ||
          states?.length != 1 ||
          states!.single != pending['state']) {
        return null;
      }
      await _storage.delete(key: _storageKey);
      if (DateTime.now().millisecondsSinceEpoch >
          (pending['expiresAt'] as int)) {
        throw const AuthException('KOKO_EXPIRED', 'KOKO 授权已过期，请重新授权');
      }
      final codes = params['code'];
      final errors = params['error'];
      if (errors?.length == 1 &&
          errors!.single == 'access_denied' &&
          codes == null) {
        throw const AuthException('KOKO_CANCELLED', '已取消 KOKO 授权');
      }
      if (errors != null || codes?.length != 1 || codes!.single.isEmpty) {
        throw const AuthException('KOKO_INVALID_CALLBACK', 'KOKO 回跳无效，请重新授权');
      }
      return (
        code: codes.single,
        verifier: pending['verifier'] as String,
        requestPhone: pending['requestPhone'] == true
      );
    } finally {
      _busy = false;
    }
  }
}
