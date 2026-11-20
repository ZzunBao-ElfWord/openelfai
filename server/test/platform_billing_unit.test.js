'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBillingService } = require('../src/platform/billing');

const PRICE = { input_micro_per_1m: 1_000_000, output_micro_per_1m: 1_000_000 };

/// 最小内存 DB：实现 billing 用到的钱包、冻结、流水与请求记录语句。
function fakePool({ balance = 0, frozen = 0 } = {}) {
  const state = {
    wallet: { balance_micro: balance, frozen_micro: frozen },
    freezes: new Map(),
    ledger: [],
    requests: [],
  };
  const execute = async (sql, params = []) => {
    if (/FROM platform_wallets WHERE user_id = \? FOR UPDATE/i.test(sql)) {
      return [[{ ...state.wallet }]];
    }
    if (/^SELECT balance_micro, frozen_micro/i.test(sql)) return [[{ ...state.wallet }]];
    if (/^SELECT balance_micro/i.test(sql)) return [[{ balance_micro: state.wallet.balance_micro }]];
    if (/INSERT INTO platform_wallets/i.test(sql)) {
      state.wallet.balance_micro += Number(params[1]) || 0;
      return [{ affectedRows: 1 }];
    }
    if (/SET frozen_micro = frozen_micro \+ \?/i.test(sql)) {
      state.wallet.frozen_micro += Number(params[0]);
      return [{ affectedRows: 1 }];
    }
    if (/SET balance_micro = balance_micro - \?, frozen_micro = IF/i.test(sql)) {
      state.wallet.balance_micro -= Number(params[0]);
      state.wallet.frozen_micro = Math.max(0, state.wallet.frozen_micro - Number(params[2]));
      return [{ affectedRows: 1 }];
    }
    if (/SET frozen_micro = IF\(frozen_micro >= \?/i.test(sql)) {
      state.wallet.frozen_micro = Math.max(0, state.wallet.frozen_micro - Number(params[0]));
      return [{ affectedRows: 1 }];
    }
    if (/^INSERT INTO platform_freezes/i.test(sql)) {
      state.freezes.set(params[0], { userId: params[1], amount: Number(params[2]) });
      return [{ affectedRows: 1 }];
    }
    if (/SELECT amount_micro FROM platform_freezes/i.test(sql)) {
      const row = state.freezes.get(params[0]);
      return [row ? [{ amount_micro: row.amount }] : []];
    }
    if (/^DELETE FROM platform_freezes/i.test(sql)) {
      state.freezes.delete(params[0]);
      return [{ affectedRows: 1 }];
    }
    if (/^INSERT INTO platform_ledger/i.test(sql)) {
      state.ledger.push({ type: params[3], delta: Number(params[4]), note: params[6] });
      return [{ affectedRows: 1 }];
    }
    if (/^INSERT INTO platform_requests/i.test(sql)) {
      state.requests.push({ id: params[0], images: Number(params[8]), cost: Number(params[9]),
        price: Number(params[10]), status: params[13] });
      return [{ affectedRows: 1 }];
    }
    return [[]];
  };
  const conn = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute,
  };
  return { state, pool: { getConnection: async () => conn, execute } };
}

test('余额不足时预授权返回 402，且不产生冻结', async () => {
  const { state, pool } = fakePool({ balance: 100 });
  const billing = createBillingService(pool);
  await assert.rejects(
    () => billing.preauth({ userId: 'u1', promptTokens: 100, maxTokens: 900, price: PRICE, markupBp: 1000 }),
    (error) => error.statusCode === 402,
  );
  assert.equal(state.wallet.frozen_micro, 0);
  assert.equal(state.freezes.size, 0);
});

test('预授权按估算金额冻结，结算只扣实际金额并释放冻结', async () => {
  const { state, pool } = fakePool({ balance: 1000 });
  const billing = createBillingService(pool);
  const { requestId } = await billing.preauth({
    userId: 'u1', promptTokens: 100, maxTokens: 900, price: PRICE, markupBp: 1000,
  });
  assert.equal(state.wallet.frozen_micro, 1000);
  assert.equal(state.freezes.get(requestId).amount, 1000);

  const settled = await billing.settle({
    userId: 'u1', requestId, promptTokens: 100, completionTokens: 200, resolvedModel: 'm',
    latencyMs: 10, price: PRICE, markupBp: 1000,
  });
  assert.equal(settled.actualCost, 300);
  assert.equal(settled.charged, 300);
  assert.equal(state.wallet.balance_micro, 700);
  assert.equal(state.wallet.frozen_micro, 0);
  assert.equal(state.freezes.size, 0);
  assert.deepEqual(state.ledger.at(-1), { type: 'charge', delta: -300, note: 'm' });
  assert.equal(state.requests.at(-1).price, 300);
});

test('并发请求各自冻结，释放一笔不影响另一笔', async () => {
  const { state, pool } = fakePool({ balance: 5000 });
  const billing = createBillingService(pool);
  const first = await billing.preauth({ userId: 'u1', promptTokens: 100, maxTokens: 900, price: PRICE, markupBp: 1000 });
  const second = await billing.preauth({ userId: 'u1', promptTokens: 100, maxTokens: 900, price: PRICE, markupBp: 1000 });
  assert.equal(state.wallet.frozen_micro, 2000);

  await billing.release({ userId: 'u1', requestId: first.requestId });
  assert.equal(state.wallet.frozen_micro, 1000);
  assert.equal(state.freezes.has(first.requestId), false);
  assert.equal(state.freezes.get(second.requestId).amount, 1000);
});

test('实际费用高于估算时，最多扣掉已冻结金额', async () => {
  const { state, pool } = fakePool({ balance: 1000 });
  const billing = createBillingService(pool);
  const { requestId } = await billing.preauth({ userId: 'u1', promptTokens: 100, maxTokens: 900, price: PRICE, markupBp: 1000 });
  const settled = await billing.settle({
    userId: 'u1', requestId, promptTokens: 1000, completionTokens: 4000, resolvedModel: 'm',
    latencyMs: 10, price: PRICE, markupBp: 1000,
  });
  assert.equal(settled.charged, 1000);
  assert.equal(state.wallet.balance_micro, 0);
  assert.equal(state.wallet.frozen_micro, 0);
});

test('图片按张计费：预估 6 张、实际 4 张时只扣 4 张', async () => {
  const { state, pool } = fakePool({ balance: 3_000_000 });
  const billing = createBillingService(pool);
  const imagePrice = { image_micro_per_call: 200_000 };
  const { requestId } = await billing.preauth({
    userId: 'u1', kind: 'image', images: 6, price: imagePrice, markupBp: 1150,
  });
  assert.equal(state.wallet.frozen_micro, 1_380_000);

  const settled = await billing.settle({
    userId: 'u1', requestId, kind: 'image', images: 4, resolvedModel: 'seedream',
    latencyMs: 20, price: imagePrice, markupBp: 1150,
  });
  assert.equal(settled.actualCost, 800_000);
  assert.equal(settled.charged, 920_000);
  assert.equal(state.wallet.balance_micro, 3_000_000 - 920_000);
  assert.equal(state.requests.at(-1).images, 4);
});
