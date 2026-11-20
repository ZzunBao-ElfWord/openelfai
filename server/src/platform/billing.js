'use strict';
const crypto = require('node:crypto');
const { computeCost, computePrice, computeImageCost } = require('./catalog');

function safeInt(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid amount');
  return n;
}

function createBillingService(pool) {
  async function getWallet(userId) {
    const [rows] = await pool.execute(
      'SELECT user_id, balance_micro, frozen_micro, total_topup_micro, updated_at FROM platform_wallets WHERE user_id = ?',
      [userId]
    );
    if (!rows.length) {
      await pool.execute(
        'INSERT INTO platform_wallets (user_id, balance_micro, frozen_micro, total_topup_micro, updated_at) VALUES (?, 0, 0, 0, ?)',
        [userId, Date.now()]
      );
      return { user_id: userId, balance_micro: 0, frozen_micro: 0, total_topup_micro: 0, updated_at: Date.now() };
    }
    return rows[0];
  }

  async function topup(userId, amountMicro, note = 'topup') {
    safeInt(amountMicro);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        'INSERT INTO platform_wallets (user_id, balance_micro, frozen_micro, total_topup_micro, updated_at) VALUES (?, ?, 0, ?, ?) ON DUPLICATE KEY UPDATE balance_micro = balance_micro + ?, total_topup_micro = total_topup_micro + ?, updated_at = ?',
        [userId, amountMicro, amountMicro, Date.now(), amountMicro, amountMicro, Date.now()]
      );
      const [w] = await conn.execute('SELECT balance_micro FROM platform_wallets WHERE user_id = ? FOR UPDATE', [userId]);
      await conn.execute(
        'INSERT INTO platform_ledger (user_id, key_id, request_id, type, delta_micro, balance_after, note, created_at) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?)',
        [userId, 'topup', amountMicro, w[0].balance_micro, note, Date.now()]
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async function preauth({ userId, keyId, model, promptTokens, maxTokens, price, markupBp, kind = 'chat', images = 0 }) {
    const estCost = kind === 'image'
      ? computeImageCost(images, price)
      : computeCost(promptTokens, maxTokens, price);
    const estPrice = computePrice(estCost, markupBp);
    const requestId = crypto.randomUUID();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [w] = await conn.execute('SELECT balance_micro, frozen_micro FROM platform_wallets WHERE user_id = ? FOR UPDATE', [userId]);
      if (!w.length) {
        const err = new Error('insufficient_balance');
        err.statusCode = 402; throw err;
      }
      if (w[0].balance_micro - w[0].frozen_micro < estPrice) {
        const err = new Error('insufficient_balance');
        err.statusCode = 402; throw err;
      }
      await conn.execute('UPDATE platform_wallets SET frozen_micro = frozen_micro + ? WHERE user_id = ?', [estPrice, userId]);
      // 每笔请求单独记冻结，release/settle 只释放自己那一笔，避免并发请求互相清空冻结。
      await conn.execute(
        'INSERT INTO platform_freezes (request_id, user_id, amount_micro, created_at) VALUES (?, ?, ?, ?)',
        [requestId, userId, estPrice, Date.now()],
      );
      await conn.commit();
      return { requestId, frozen: estPrice };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async function settle({ userId, requestId, keyId, promptTokens, completionTokens, resolvedModel, latencyMs, ttftMs = 0, status = 'ok', errorCode = null, estimated = false, price, markupBp, kind = 'chat', images = 0, source = 'external' }) {
    const actualCost = kind === 'image'
      ? computeImageCost(images, price)
      : computeCost(promptTokens, completionTokens, price);
    const actualPrice = computePrice(actualCost, markupBp);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [f] = await conn.execute(
        'SELECT amount_micro FROM platform_freezes WHERE request_id = ? AND user_id = ? FOR UPDATE',
        [requestId, userId],
      );
      const frozen = f.length ? Number(f[0].amount_micro) : 0;
      const charge = Math.min(frozen, actualPrice);
      await conn.execute(
        'UPDATE platform_wallets SET balance_micro = balance_micro - ?, frozen_micro = IF(frozen_micro >= ?, frozen_micro - ?, 0) WHERE user_id = ?',
        [charge, frozen, frozen, userId],
      );
      await conn.execute('DELETE FROM platform_freezes WHERE request_id = ?', [requestId]);
      const [w2] = await conn.execute('SELECT balance_micro FROM platform_wallets WHERE user_id = ?', [userId]);
      await conn.execute(
        'INSERT INTO platform_ledger (user_id, key_id, request_id, type, delta_micro, balance_after, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [userId, keyId || null, requestId, 'charge', -charge, w2[0].balance_micro, resolvedModel, Date.now()]
      );
      await conn.execute(
        `INSERT INTO platform_requests (id, user_id, key_id, source, requested_model, resolved_model, prompt_tokens, completion_tokens, image_count, cost_micro, price_micro, latency_ms, ttft_ms, status, error_code, estimated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [requestId, userId, keyId || null, source, resolvedModel, resolvedModel, promptTokens, completionTokens, images, actualCost, actualPrice, latencyMs, ttftMs, status, errorCode, estimated ? 1 : 0, Date.now()]
      );
      await conn.commit();
      return { charged: charge, actualCost, actualPrice };
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async function release({ userId, requestId }) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [f] = await conn.execute(
        'SELECT amount_micro FROM platform_freezes WHERE request_id = ? AND user_id = ? FOR UPDATE',
        [requestId, userId],
      );
      if (f.length) {
        const amount = Number(f[0].amount_micro);
        await conn.execute(
          'UPDATE platform_wallets SET frozen_micro = IF(frozen_micro >= ?, frozen_micro - ?, 0) WHERE user_id = ?',
          [amount, amount, userId],
        );
        await conn.execute('DELETE FROM platform_freezes WHERE request_id = ?', [requestId]);
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  return { getWallet, topup, preauth, settle, release };
}

module.exports = { createBillingService };
