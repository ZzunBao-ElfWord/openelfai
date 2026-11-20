'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// 固定测试密钥，避免依赖部署环境。
process.env.PLATFORM_SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
const portrait = require('../src/identity_portrait');

const USER = 'u_0123456789abcdef0123456789abcdef';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/// 最小内存 DB：只实现 identity_portrait 用到的四条语句。
function memoryDb() {
  const rows = new Map();
  return {
    rows,
    async execute(sql, params = []) {
      if (/CREATE TABLE/i.test(sql)) return [[]];
      if (/^INSERT/i.test(sql)) {
        rows.set(params[0], {
          mime: params[1], sha256: params[2], cipher: params[3], created_at: params[5],
        });
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT/i.test(sql)) {
        const row = rows.get(params[0]);
        return [row ? [row] : []];
      }
      if (/^UPDATE/i.test(sql)) return [{ affectedRows: 1 }];
      if (/^DELETE/i.test(sql)) {
        rows.delete(params[0]);
        return [{ affectedRows: 1 }];
      }
      return [[]];
    },
  };
}

test('身份证人像面加密留存后可解密，删除后不可读', async () => {
  const db = memoryDb();
  const saved = await portrait.save(db, USER, PNG);
  assert.equal(saved.mime, 'image/png');
  assert.equal(saved.bytes, PNG.length);

  const stored = db.rows.get(USER);
  assert.ok(stored.cipher.length > PNG.length);
  assert.ok(!stored.cipher.includes(PNG.toString('base64').slice(0, 40)));

  const loaded = await portrait.load(db, USER);
  assert.ok(loaded.buffer.equals(PNG));
  assert.equal(loaded.mime, 'image/png');

  await portrait.remove(db, USER);
  assert.equal(await portrait.load(db, USER), null);
});

test('只接受 JPEG/PNG，其余格式拒绝留存', async () => {
  const db = memoryDb();
  await assert.rejects(() => portrait.save(db, USER, Buffer.from('not-an-image')), /JPG 或 PNG/);
});
