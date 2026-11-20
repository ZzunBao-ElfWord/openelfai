'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCommerceService } = require('../src/commerce');
const { memoryStore } = require('./helpers/payment_memory');
const { RESOURCE_POLICY } = require('../src/resource_policy');

test('character mint derives a chain address when the profile has no usable wallet', async () => {
  const store = memoryStore();
  const user = { id: 'u_merge_recipient', nickname: 'merge fixture' };
  store.addUser(user);
  const service = createCommerceService({ store, settings: { enabled: true } });
  // 历史脏数据：把 userId 写进了 humanAddress，不是可上链的地址。
  await store.transaction('Production', tx => tx.put('profile', user.id,
    { humanAddress: user.id }, { owner: user.id }));
  const derived = await service.characterAddress(user, 'Production');
  assert.match(derived, /^0x[0-9a-f]{40}$/);
  assert.notEqual(derived, user.id);
  // 派生结果写回 profile，后续读取稳定一致。
  assert.equal(await service.characterAddress(user, 'Production'), derived);
  const registered = '0x' + 'a'.repeat(40);
  await store.transaction('Production', tx => tx.put('profile', user.id,
    { humanAddress: registered }, { owner: user.id }));
  assert.equal(await service.characterAddress(user, 'Production'), registered);
});

test('selected character chain workflow does not reopen resale or balance cashout', () => {
  assert.equal(RESOURCE_POLICY.characterMint.onChain, true);
  assert.equal(RESOURCE_POLICY.characterMint.requiresConfiguredProvider, true);
  assert.equal(RESOURCE_POLICY.characterMint.requiresRegisteredRecipient, true);
  assert.equal(RESOURCE_POLICY.resale, false);
  assert.equal(RESOURCE_POLICY.diamondCashout, false);
  assert.equal(RESOURCE_POLICY.earningsTransfer, false);
});
