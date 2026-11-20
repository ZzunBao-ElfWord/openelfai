'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createImageService } = require('../src/platform/images');
const { createImageUpstream } = require('../src/platform/image_upstream');

function fakeDb(row) {
  return {
    execute: async (sql) => {
      if (String(sql).includes('FROM platform_model_catalog')) return [[row], []];
      return [[], []];
    },
  };
}

function fakeBilling() {
  const calls = { preauth: [], settle: [], release: [] };
  return {
    calls,
    preauth: async (input) => {
      calls.preauth.push(input);
      return { requestId: 'req-image', frozen: 230000 };
    },
    settle: async (input) => {
      calls.settle.push(input);
      return { charged: 230000, actualCost: 200000, actualPrice: 230000 };
    },
    release: async (input) => {
      calls.release.push(input);
    },
  };
}

test('图片模型按张预授权、按实际返回张数结算', async () => {
  const db = fakeDb({
    model_id: 'volcengine/doubao-seedream-4-0-250828',
    kind: 'image',
    status: 'active',
    image_micro_per_call: 200000,
    markup_bp: 1150,
  });
  const billing = fakeBilling();
  const upstream = {
    generate: async () => ({ data: [{ b64_json: 'a' }, { b64_json: 'b' }] }),
  };
  const service = createImageService({ db, billing, upstream });

  const result = await service.generate({
    key: { id: 'k1', user_id: 'u1' },
    body: {
      model: 'volcengine/doubao-seedream-4-0-250828',
      prompt: '精修',
      size: '1024x1536',
    },
  });

  assert.equal(result.imageCount, 2);
  assert.equal(result.costMicro, 200000);
  assert.equal(result.priceMicro, 230000);
  assert.equal(billing.calls.preauth.length, 1);
  assert.equal(billing.calls.preauth[0].kind, 'image');
  assert.equal(billing.calls.preauth[0].images, 1);
  assert.equal(billing.calls.settle.length, 1);
  assert.equal(billing.calls.settle[0].images, 2);
  assert.equal(billing.calls.settle[0].kind, 'image');
  assert.equal(billing.calls.settle[0].source, 'external');
});

test('图片模型不存在时返回 404，且不预授权', async () => {
  const billing = fakeBilling();
  const service = createImageService({ db: fakeDb(null), billing, upstream: { generate: async () => ({}) } });

  await assert.rejects(
    () => service.generate({ key: { id: 'k1', user_id: 'u1' }, body: { model: 'x/y', prompt: 'p' } }),
    (error) => error.statusCode === 404 && error.code === 'model_not_found',
  );
  assert.equal(billing.calls.preauth.length, 0);
});

test('上游失败时释放本笔冻结', async () => {
  const db = fakeDb({
    model_id: 'volcengine/doubao-seedream-4-0-250828',
    kind: 'image',
    status: 'active',
    image_micro_per_call: 200000,
    markup_bp: 1150,
  });
  const billing = fakeBilling();
  const service = createImageService({
    db,
    billing,
    upstream: { generate: async () => { throw new Error('boom'); } },
  });

  await assert.rejects(() => service.generate({
    key: { id: 'k1', user_id: 'u1' },
    body: { model: 'volcengine/doubao-seedream-4-0-250828', prompt: 'p' },
  }));
  assert.equal(billing.calls.release.length, 1);
  assert.equal(billing.calls.release[0].requestId, 'req-image');
});

test('方舟图片上游使用 vendor/model 并关闭水印', async () => {
  const calls = [];
  const upstream = createImageUpstream({
    resolveKey: async () => 'ark-key',
    fetchImpl: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body), headers: options.headers });
      return { ok: true, json: async () => ({ data: [{ url: 'https://img' }] }) };
    },
  });

  const payload = await upstream.generate({
    model: 'volcengine/doubao-seedream-4-0-250828',
    prompt: '精修',
    image: 'data:image/png;base64,AA==',
    size: '1024x1536',
  });

  assert.equal(payload.data[0].url, 'https://img');
  assert.equal(calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/images/generations');
  assert.equal(calls[0].headers.authorization, 'Bearer ark-key');
  assert.equal(calls[0].body.model, 'doubao-seedream-4-0-250828');
  assert.equal(calls[0].body.watermark, false);
  assert.equal(calls[0].body.sequential_image_generation, 'disabled');
  assert.equal(calls[0].body.response_format, 'b64_json');
});
