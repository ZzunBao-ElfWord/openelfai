import 'dart:convert';
import 'dart:math';

import 'package:cryptography/cryptography.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// 一台设备在会话里需要的一把公钥。
class ImRecipientKey {
  final String userId;
  final String deviceId;
  final String publicKey;

  const ImRecipientKey({
    required this.userId,
    required this.deviceId,
    required this.publicKey,
  });

  static ImRecipientKey? fromJson(Map<String, dynamic> json) {
    final userId = json['userId'];
    final deviceId = json['deviceId'];
    final publicKey = json['publicKey'];
    if (userId is! String || deviceId is! String || publicKey is! String) {
      return null;
    }
    if (userId.isEmpty || deviceId.isEmpty || publicKey.isEmpty) return null;
    return ImRecipientKey(
        userId: userId, deviceId: deviceId, publicKey: publicKey);
  }
}

/// 端到端加密：每台设备持有自己的 X25519 私钥（只进系统安全存储），
/// 发送时用「临时密钥 + 每个接收设备」各算一份 AES-256-GCM 密文。
/// 服务端只转发密文信封，拿不到明文，也拿不到任何私钥。
class ImCrypto {
  ImCrypto._();
  static final instance = ImCrypto._();

  static const algorithm = 'x25519-hkdf-sha256-aes-256-gcm';
  static const envelopeVersion = 1;

  static const _kDeviceId = 'im.deviceId';
  static const _kPrivateKey = 'im.x25519.private';
  static const _salt = 'openelf-im-salt-v1';
  static const _nonceLength = 12;
  static const _macLength = 16;

  final FlutterSecureStorage _secure = const FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );

  String? _deviceIdCache;
  SimpleKeyPair? _keyPair;

  /// 仅供单测注入固定密钥，避免测试环境依赖 Keychain/Keystore。
  ImCrypto.forTest({required SimpleKeyPair keyPair, required String deviceId}) {
    _keyPair = keyPair;
    _deviceIdCache = deviceId;
  }

  /// 设备标识：沿用 WebSocket/推送同一台设备的稳定 id，格式与服务端 DEVICE_RE 一致。
  Future<String> deviceId() async {
    final cached = _deviceIdCache;
    if (cached != null) return cached;
    final stored = await _secure.read(key: _kDeviceId);
    final id = (stored != null && _deviceIdPattern.hasMatch(stored))
        ? stored
        : _newDeviceId();
    if (id != stored) await _secure.write(key: _kDeviceId, value: id);
    _deviceIdCache = id;
    return id;
  }

  static final RegExp _deviceIdPattern = RegExp(r'^im_[0-9a-f]{24}$');

  String _newDeviceId() {
    final random = Random.secure();
    final bytes = List<int>.generate(12, (_) => random.nextInt(256));
    return 'im_${bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join()}';
  }

  /// 首次使用时生成密钥对；之后每次从安全存储恢复同一把私钥。
  /// 读不到或数据损坏时重新生成，并让上层重新上报公钥。
  Future<SimpleKeyPair> _ensureKeyPair() async {
    final cached = _keyPair;
    if (cached != null) return cached;
    final x25519 = X25519();
    final stored = await _secure.read(key: _kPrivateKey);
    if (stored != null) {
      try {
        final seed = base64Decode(stored);
        if (seed.length == 32) {
          final pair = await x25519.newKeyPairFromSeed(seed);
          _keyPair = pair;
          return pair;
        }
      } catch (_) {
        // 损坏的私钥无法解密历史消息，重新生成并覆盖。
      }
    }
    final pair = await x25519.newKeyPair();
    final seed = await pair.extractPrivateKeyBytes();
    await _secure.write(key: _kPrivateKey, value: base64Encode(seed));
    _keyPair = pair;
    return pair;
  }

  /// 返回 base64 的原始 32 字节 X25519 公钥。
  Future<String> publicKeyBase64() async {
    final pair = await _ensureKeyPair();
    final publicKey = await pair.extractPublicKey();
    return base64Encode(publicKey.bytes);
  }

  /// 生成发给自己其他设备和对方全部设备的密文信封。
  /// 返回的是可以直接作为消息 body 发送的 JSON 字符串。
  Future<String> encrypt({
    required String conversationId,
    required String plaintext,
    required List<ImRecipientKey> recipients,
  }) async {
    if (recipients.isEmpty) {
      throw const ImCryptoException('没有可用的接收设备公钥');
    }
    final x25519 = X25519();
    final ephemeral = await x25519.newKeyPair();
    final ephemeralPublic = await ephemeral.extractPublicKey();
    final plainBytes = utf8.encode(plaintext);
    final aes = AesGcm.with256bits();
    final entries = <Map<String, dynamic>>[];

    for (final recipient in recipients) {
      final remote = _decodePublicKey(recipient.publicKey);
      if (remote == null) continue;
      final shared = await x25519.sharedSecretKey(
        keyPair: ephemeral,
        remotePublicKey: remote,
      );
      final key = await _deriveKey(shared, conversationId);
      final nonce = _randomBytes(_nonceLength);
      final box = await aes.encrypt(
        plainBytes,
        secretKey: SecretKey(key),
        nonce: nonce,
      );
      final cipher = <int>[...box.cipherText, ...box.mac.bytes];
      entries.add({
        'userId': recipient.userId,
        'deviceId': recipient.deviceId,
        'epk': base64Encode(ephemeralPublic.bytes),
        'iv': base64Encode(nonce),
        'ct': base64Encode(cipher),
      });
    }
    if (entries.isEmpty) {
      throw const ImCryptoException('接收设备公钥无效');
    }
    return jsonEncode({
      'v': envelopeVersion,
      'alg': algorithm,
      'entries': entries,
    });
  }

  /// 用本机私钥解开信封里属于本设备的那一份。
  /// 返回 null 表示这个信封不是发给当前设备的，或数据已损坏。
  Future<String?> decrypt({
    required String conversationId,
    required String envelope,
    required String deviceId,
  }) async {
    try {
      final decoded = jsonDecode(envelope);
      if (decoded is! Map<String, dynamic>) return null;
      if (decoded['v'] != envelopeVersion) return null;
      final entries = decoded['entries'];
      if (entries is! List) return null;
      Map<String, dynamic>? mine;
      for (final item in entries) {
        if (item is Map<String, dynamic> && item['deviceId'] == deviceId) {
          mine = item;
          break;
        }
      }
      if (mine == null) return null;
      final epk = mine['epk'];
      final iv = mine['iv'];
      final cipherText = mine['ct'];
      if (epk is! String || iv is! String || cipherText is! String) return null;

      final pair = await _ensureKeyPair();
      final remote = _decodePublicKey(epk);
      if (remote == null) return null;
      final shared = await X25519()
          .sharedSecretKey(keyPair: pair, remotePublicKey: remote);
      final key = await _deriveKey(shared, conversationId);

      final cipher = base64Decode(cipherText);
      if (cipher.length <= _macLength) return null;
      final box = SecretBox(
        cipher.sublist(0, cipher.length - _macLength),
        nonce: base64Decode(iv),
        mac: Mac(cipher.sublist(cipher.length - _macLength)),
      );
      final clear = await AesGcm.with256bits()
          .decrypt(box, secretKey: SecretKey(key));
      return utf8.decode(clear);
    } catch (_) {
      return null;
    }
  }

  /// 会话标识参与派生，避免同一对密钥在不同会话间复用同一把会话密钥。
  Future<List<int>> _deriveKey(SecretKey shared, String conversationId) async {
    final hkdf = Hkdf(hmac: Hmac.sha256(), outputLength: 32);
    final derived = await hkdf.deriveKey(
      secretKey: shared,
      nonce: utf8.encode(_salt),
      info: utf8.encode('openelf-im-v1|$conversationId'),
    );
    return derived.extractBytes();
  }

  SimplePublicKey? _decodePublicKey(String base64Key) {
    try {
      final bytes = base64Decode(base64Key);
      if (bytes.length != 32) return null;
      return SimplePublicKey(bytes, type: KeyPairType.x25519);
    } catch (_) {
      return null;
    }
  }

  List<int> _randomBytes(int length) {
    final random = Random.secure();
    return List<int>.generate(length, (_) => random.nextInt(256));
  }

  /// 仅用于单测：丢弃内存里的密钥材料，模拟重新启动。
  void resetForTest() {
    _keyPair = null;
    _deviceIdCache = null;
  }
}

class ImCryptoException implements Exception {
  final String message;
  const ImCryptoException(this.message);

  @override
  String toString() => message;
}
