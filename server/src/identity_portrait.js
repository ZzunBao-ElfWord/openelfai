'use strict';

// 身份证人像面留存：仅保存人像面，加密存储，用于「本人形象」生成参考图。
// 国徽面、完整证件号与姓名均不落库；用户删除或注销账号时同步清除。
const crypto = require('node:crypto');

// 人像面使用独立密钥：优先 IDENTITY_PORTRAIT_KEY（32 字节 base64），
// 否则以平台密钥材料 + 专用 salt 派生，避免与平台厂商密钥共用同一把钥匙。
const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
let cachedKey = null;
let cachedMaterial = null;

function deriveKey() {
  const direct = String(process.env.IDENTITY_PORTRAIT_KEY || '').trim();
  const material = direct
    || String(process.env.PLATFORM_SECRETS_KEY || '').trim()
    || String(process.env.PLATFORM_KEY_PEPPER || '').trim()
    || 'dev-pepper-change-me';
  if (cachedKey && cachedMaterial === material) return cachedKey;
  let key;
  if (direct) {
    key = Buffer.from(direct, 'base64');
    if (key.length !== 32) throw new Error('IDENTITY_PORTRAIT_KEY 必须是 32 字节的 base64 密钥');
  } else {
    key = crypto.scryptSync(material, 'openelf-identity-portrait', 32);
  }
  cachedKey = key;
  cachedMaterial = material;
  return key;
}

function encrypt(plain) {
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, deriveKey(), nonce);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64');
}

function decrypt(stored) {
  const raw = Buffer.from(stored, 'base64');
  if (raw.length <= NONCE_BYTES + TAG_BYTES) throw new Error('密文格式无效');
  const nonce = raw.subarray(0, NONCE_BYTES);
  const tag = raw.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
  const ciphertext = raw.subarray(NONCE_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv(ALGORITHM, deriveKey(), nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

const CONSENT_VERSION = '2026-11-24-separate';
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS identity_portraits (
  user_id VARCHAR(40) PRIMARY KEY,
  mime VARCHAR(32) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  cipher MEDIUMTEXT NOT NULL,
  consent_version VARCHAR(32) NOT NULL,
  created_at BIGINT NOT NULL,
  used_at BIGINT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

let ready = null;

async function ensure(db) {
  if (!db) throw new Error('数据库未就绪');
  if (!ready) ready = db.execute(CREATE_TABLE);
  return ready;
}

/// 按文件头识别格式：只接受 JPEG/PNG，与实名上传的限制保持一致。
function detectMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const png = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (jpeg) return 'image/jpeg';
  if (png) return 'image/png';
  return null;
}

async function save(db, userId, buffer, consentVersion = CONSENT_VERSION) {
  const mime = detectMime(buffer);
  if (!mime) throw new Error('身份证人像面需为 JPG 或 PNG');
  await ensure(db);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const cipher = encrypt(buffer.toString('base64'));
  const now = Date.now();
  await db.execute(
    `INSERT INTO identity_portraits
       (user_id, mime, sha256, cipher, consent_version, created_at, used_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)
     ON DUPLICATE KEY UPDATE mime = VALUES(mime), sha256 = VALUES(sha256),
       cipher = VALUES(cipher), consent_version = VALUES(consent_version),
       created_at = VALUES(created_at), used_at = NULL`,
    [userId, mime, sha256, cipher, consentVersion, now],
  );
  return { mime, sha256, bytes: buffer.length, savedAt: now };
}

async function load(db, userId) {
  await ensure(db);
  const [rows] = await db.execute(
    'SELECT mime, sha256, cipher, created_at FROM identity_portraits WHERE user_id = ? AND consent_version = ?', [userId, CONSENT_VERSION],
  );
  const row = rows[0];
  if (!row) return null;
  const buffer = Buffer.from(decrypt(row.cipher), 'base64');
  db.execute('UPDATE identity_portraits SET used_at = ? WHERE user_id = ?', [Date.now(), userId])
    .catch(() => {});
  return { buffer, mime: row.mime, sha256: row.sha256, savedAt: Number(row.created_at) };
}

async function remove(db, userId) {
  await ensure(db);
  await db.execute('DELETE FROM identity_portraits WHERE user_id = ?', [userId]);
}

module.exports = { CONSENT_VERSION, ensure, save, load, remove, detectMime };
