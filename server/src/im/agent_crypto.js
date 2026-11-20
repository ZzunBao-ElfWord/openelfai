'use strict';

const crypto = require('node:crypto');

/// X25519 公钥/私钥的 DER 前缀：Node 只接受 DER 结构，客户端传的是 32 字节裸公钥。
const SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SALT = 'openelf-im-salt-v1';
const AGENT_SALT = 'openelf-im-agent-salt-v1';
const ALGORITHM = 'x25519-hkdf-sha256-aes-256-gcm';

function privateKeyFromRaw(raw) {
  return crypto.createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, raw]), format: 'der', type: 'pkcs8',
  });
}

function publicKeyFromRaw(raw) {
  return crypto.createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki',
  });
}

function rawPublicKey(publicKey) {
  return publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
}

function hkdf(secret, info) {
  return Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.from(SALT), Buffer.from(info), 32));
}

/// AI 参与方的加密身份。
/// 私钥由服务端主密钥确定性地派生（主密钥变化会让历史密文不可读），
/// 所以 AI 会话能做到「除 AI 运行时外的人读不到」，但不是对平台严格的端到端。
function createAgentCrypto({ masterSecret, logger = null } = {}) {
  if (!masterSecret || String(masterSecret).length < 16) {
    throw new Error('AI 加密主密钥未配置或长度不足 16 位');
  }
  const deviceId = 'agent_runtime';
  const cache = new Map();

  function keyPairFor(elfId) {
    const id = typeof elfId === 'string' ? elfId : '';
    if (!id) return null;
    const cached = cache.get(id);
    if (cached) return cached;
    const raw = Buffer.from(crypto.hkdfSync(
      'sha256', Buffer.from(masterSecret), Buffer.from(AGENT_SALT),
      Buffer.from('openelf-im-agent|' + id), 32,
    ));
    const privateKey = privateKeyFromRaw(raw);
    const pair = {
      privateKey,
      publicKey: rawPublicKey(crypto.createPublicKey(privateKey)).toString('base64'),
    };
    if (cache.size > 2000) cache.clear();
    cache.set(id, pair);
    return pair;
  }

  function publicKeyFor(elfId) {
    const pair = keyPairFor(elfId);
    return pair ? pair.publicKey : null;
  }

  /// 解开消息信封里属于这只 AI 的那一份；解不开返回 null。
  function decryptMessage(body, conversationId, elfId) {
    try {
      if (typeof body !== 'string' || !body) return null;
      const envelope = JSON.parse(body);
      if (!envelope || envelope.v !== 1 || !Array.isArray(envelope.entries)) return null;
      const pair = keyPairFor(elfId);
      if (!pair) return null;
      const entry = envelope.entries.find(
        (item) => item && item.userId === elfId && item.deviceId === deviceId,
      );
      if (!entry || typeof entry.epk !== 'string' || typeof entry.iv !== 'string'
        || typeof entry.ct !== 'string') return null;

      const shared = crypto.diffieHellman({
        privateKey: pair.privateKey,
        publicKey: publicKeyFromRaw(Buffer.from(entry.epk, 'base64')),
      });
      const key = hkdf(shared, `openelf-im-v1|${conversationId}`);
      const cipher = Buffer.from(entry.ct, 'base64');
      if (cipher.length <= 16) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'));
      decipher.setAuthTag(cipher.subarray(-16));
      const clear = Buffer.concat([decipher.update(cipher.subarray(0, -16)), decipher.final()]);
      return clear.toString('utf8');
    } catch (error) {
      logger?.warn?.({ err: error, elfId }, 'im agent decrypt failed');
      return null;
    }
  }

  /// 为每个接收设备各生成一份密文，结构必须与 Dart 端 ImCrypto 完全一致。
  function encryptFor(plaintext, conversationId, recipients) {
    if (!Array.isArray(recipients) || !recipients.length) return null;
    const ephemeral = crypto.generateKeyPairSync('x25519');
    const epk = rawPublicKey(ephemeral.publicKey).toString('base64');
    const entries = [];
    for (const recipient of recipients) {
      if (!recipient || typeof recipient.userId !== 'string'
        || typeof recipient.deviceId !== 'string' || typeof recipient.publicKey !== 'string') {
        continue;
      }
      try {
        const shared = crypto.diffieHellman({
          privateKey: ephemeral.privateKey,
          publicKey: publicKeyFromRaw(Buffer.from(recipient.publicKey, 'base64')),
        });
        const key = hkdf(shared, `openelf-im-v1|${conversationId}`);
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
        entries.push({
          userId: recipient.userId,
          deviceId: recipient.deviceId,
          epk,
          iv: iv.toString('base64'),
          ct: Buffer.concat([encrypted, cipher.getAuthTag()]).toString('base64'),
        });
      } catch (error) {
        logger?.warn?.({ err: error, elfId: recipient.userId }, 'im agent encrypt entry failed');
      }
    }
    if (!entries.length) return null;
    return JSON.stringify({ v: 1, alg: ALGORITHM, entries });
  }

  return { deviceId, publicKeyFor, decryptMessage, encryptFor, keyPairFor };
}

module.exports = {
  createAgentCrypto, privateKeyFromRaw, publicKeyFromRaw, rawPublicKey, ALGORITHM,
};
