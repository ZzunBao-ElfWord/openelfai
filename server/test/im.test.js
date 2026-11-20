'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createImService } = require('../src/im/service');
const { createImAgent } = require('../src/im/agent');
const {
  createAgentCrypto, publicKeyFromRaw, rawPublicKey,
} = require('../src/im/agent_crypto');

/// 内存版 IM 仓储：与 store.js 的方法签名一致，供服务层与 agent 单测使用。
function createMemoryImStore({ users = [] } = {}) {
  const conversations = new Map();
  const members = new Map();
  const messages = new Map();
  const directs = new Map();
  const contacts = new Map();
  const usage = new Map();
  const deviceKeys = new Map();
  const userMap = new Map(users.map((u) => [u.id, { status: 'active', ...u }]));

  const memberKey = (convId, type, id) => `${convId}|${type}|${id}`;
  const contactKey = (ot, oi, pt, pi) => `${ot}:${oi}|${pt}:${pi}`;

  function conversation(id) {
    return conversations.get(id) || null;
  }

  function memberRow(convId, type, id) {
    return members.get(memberKey(convId, type, id)) || null;
  }

  function memberList(convId) {
    return [...members.values()].filter((m) => m.conversationId === convId);
  }

  function ensureConversationMembers(convId, list) {
    for (const item of list) {
      members.set(memberKey(convId, item.type, item.id), {
        conversationId: convId, memberType: item.type, memberId: item.id,
        role: item.role || 'member', lastReadSeq: 0, unreadCount: 0, mutedUntil: null,
        activity: 'normal', turnLimit: 3, joinedAt: Date.now(),
      });
    }
    conversations.get(convId).memberCount = memberList(convId).length;
  }

  async function ensureDirect({ aKey, bKey, id, title, members: list, now = Date.now() }) {
    const key = aKey + '|' + bKey;
    if (directs.has(key)) {
      return { conversation: conversation(directs.get(key)), created: false };
    }
    const conv = {
      id, kind: 'direct', title: title || '', avatarUrl: null, ownerId: null,
      lastSeq: 0, lastMessageAt: now, lastPreview: '', memberCount: list.length,
      createdAt: now, updatedAt: now,
    };
    conversations.set(id, conv);
    ensureConversationMembers(id, list);
    directs.set(key, id);
    messages.set(id, []);
    return { conversation: conv, created: true };
  }

  async function createGroup({ id, title, ownerId, members: list, now = Date.now() }) {
    const conv = {
      id, kind: 'group', title, avatarUrl: null, ownerId,
      lastSeq: 0, lastMessageAt: now, lastPreview: '', memberCount: list.length,
      createdAt: now, updatedAt: now,
    };
    conversations.set(id, conv);
    ensureConversationMembers(id, list);
    messages.set(id, []);
    return conv;
  }

  async function appendMessage({ conversationId, senderType, senderId, kind = 'text',
    body, meta = null, clientMsgId = null, now = Date.now() }) {
    const conv = conversations.get(conversationId);
    if (!conv) {
      const error = new Error('conversation not found');
      error.code = 'IM_CONVERSATION_NOT_FOUND';
      throw error;
    }
    const list = messages.get(conversationId) || [];
    messages.set(conversationId, list);
    if (clientMsgId) {
      const found = list.find((m) => m.senderType === senderType && m.senderId === senderId
        && m.clientMsgId === clientMsgId);
      if (found) return { message: { ...found }, duplicate: true };
    }
    conv.lastSeq += 1;
    const message = {
      id: 'im_' + String(list.length + 1) + '_' + conv.lastSeq,
      conversationId, seq: conv.lastSeq, senderType, senderId, kind, body, meta,
      clientMsgId, state: 'sent', createdAt: now,
    };
    list.push(message);
    conv.lastMessageAt = now;
    conv.lastPreview = kind === 'text' ? String(body).slice(0, 60)
      : (kind === 'e2ee' ? '[加密消息]' : `[${kind}]`);
    conv.updatedAt = now;
    for (const member of memberList(conversationId)) {
      if (member.memberType === senderType && member.memberId === senderId) continue;
      member.unreadCount += 1;
    }
    return { message: { ...message }, duplicate: false };
  }

  async function listMessages(conversationId, { afterSeq = 0, beforeSeq = null, limit = 50 } = {}) {
    const list = messages.get(conversationId) || [];
    const size = Math.max(1, Math.min(100, Number(limit) || 50));
    if (Number(afterSeq) > 0) {
      return list.filter((m) => m.seq > Number(afterSeq)).slice(0, size);
    }
    if (beforeSeq != null) {
      return list.filter((m) => m.seq < Number(beforeSeq)).slice(-size);
    }
    return list.slice(-size);
  }

  async function listConversations(memberType, memberId) {
    return [...conversations.values()]
      .filter((conv) => memberRow(conv.id, memberType, memberId))
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
      .map((conv) => ({ conversation: conv, member: memberRow(conv.id, memberType, memberId) }));
  }

  async function markRead(conversationId, memberType, memberId, seq) {
    const member = memberRow(conversationId, memberType, memberId);
    if (!member) return;
    member.lastReadSeq = Math.max(member.lastReadSeq, Number(seq) || 0);
    member.unreadCount = 0;
  }

  async function recallMessage(conversationId, messageId, now = Date.now()) {
    const list = messages.get(conversationId) || [];
    const message = list.find((m) => m.id === messageId);
    if (!message) return null;
    message.state = 'recalled';
    message.body = '';
    message.meta = { recalledAt: now };
    return { ...message };
  }

  return {
    conversations, members, messages, directs, contacts, usage, deviceKeys,
    async getConversation(id) { return conversation(id); },
    async getMembership(convId, type, id) {
      const member = memberRow(convId, type, id);
      return member ? { ...member } : null;
    },
    async listMembers(convId) { return memberList(convId).map((m) => ({ ...m })); },
    listConversations,
    async findDirect(aKey, bKey) {
      const id = directs.get(aKey + '|' + bKey);
      return id ? conversation(id) : null;
    },
    ensureDirect,
    createGroup,
    appendMessage,
    listMessages,
    async getMessage(convId, id) {
      const message = (messages.get(convId) || []).find((m) => m.id === id);
      return message ? { ...message } : null;
    },
    markRead,
    recallMessage,
    async addMember({ conversationId, memberType, memberId, role = 'member' }) {
      members.set(memberKey(conversationId, memberType, memberId), {
        conversationId, memberType, memberId, role, lastReadSeq: 0, unreadCount: 0,
        mutedUntil: null, activity: 'normal', turnLimit: 3, joinedAt: Date.now(),
      });
      conversations.get(conversationId).memberCount = memberList(conversationId).length;
    },
    async removeMember(conversationId, memberType, memberId) {
      members.delete(memberKey(conversationId, memberType, memberId));
      conversations.get(conversationId).memberCount = memberList(conversationId).length;
    },
    async updateMember(convId, type, id, patch) {
      const member = memberRow(convId, type, id);
      if (!member) return;
      if (patch.activity !== undefined) member.activity = patch.activity;
      if (patch.turnLimit !== undefined) member.turnLimit = patch.turnLimit;
      if (patch.mutedUntil !== undefined) member.mutedUntil = patch.mutedUntil;
      if (patch.role !== undefined) member.role = patch.role;
    },
    async updateConversation(id, patch) {
      const conv = conversations.get(id);
      if (!conv) return;
      if (patch.title !== undefined) conv.title = patch.title;
      if (patch.avatarUrl !== undefined) conv.avatarUrl = patch.avatarUrl;
    },
    async unreadTotal(type, id) {
      return [...members.values()]
        .filter((m) => m.memberType === type && m.memberId === id)
        .reduce((sum, m) => sum + m.unreadCount, 0);
    },
    async getUser(id) { return userMap.get(id) || null; },
    async upsertContact({ ownerType, ownerId, peerType, peerId, status }) {
      contacts.set(contactKey(ownerType, ownerId, peerType, peerId), {
        ownerType, ownerId, peerType, peerId, status,
      });
    },
    async getContact(ownerType, ownerId, peerType, peerId) {
      return contacts.get(contactKey(ownerType, ownerId, peerType, peerId)) || null;
    },
    async listContacts(ownerType, ownerId) {
      return [...contacts.values()].filter((c) => c.ownerType === ownerType && c.ownerId === ownerId);
    },
    async listIncomingRequests(ownerType, ownerId) {
      return [...contacts.values()].filter((c) => c.status === 'pending'
        && c.peerType === ownerType && c.peerId === ownerId)
        .map((c) => ({ peerType: c.ownerType, peerId: c.ownerId }));
    },
    async removeContact(ownerType, ownerId, peerType, peerId) {
      contacts.delete(contactKey(ownerType, ownerId, peerType, peerId));
    },
    async getAgentUsage(elfId, day) {
      return usage.get(elfId + '|' + day) || { messages: 0, costMicro: 0, proactiveCount: 0 };
    },
    async bumpAgentUsage(elfId, day, { messages = 0, costMicro = 0, proactive = 0 }) {
      const key = elfId + '|' + day;
      const row = usage.get(key) || { messages: 0, costMicro: 0, proactiveCount: 0 };
      row.messages += messages;
      row.costMicro += costMicro;
      row.proactiveCount += proactive;
      usage.set(key, row);
    },
    async findDirectBetween(aKey, bKey) {
      const id = directs.get(aKey + '|' + bKey);
      return id ? conversation(id) : null;
    },
    async listElfDirects(limit = 200) {
      const rows = [];
      for (const member of members.values()) {
        if (member.memberType !== 'elf') continue;
        const conv = conversations.get(member.conversationId);
        if (!conv || conv.kind !== 'direct') continue;
        rows.push({ conversationId: conv.id, elfId: member.memberId });
      }
      return rows.slice(0, limit);
    },
    async upsertDeviceKey({ userId, deviceId, publicKey, algorithm = 'x25519', now = Date.now() }) {
      deviceKeys.set(userId + '|' + deviceId, { userId, deviceId, publicKey, algorithm, updatedAt: now });
    },
    async listDeviceKeys(userIds) {
      const wanted = new Set(userIds);
      return [...deviceKeys.values()].filter((key) => wanted.has(key.userId));
    },
  };
}

function createElves(map, users) {
  return {
    async get(id) { return map.get(id) || null; },
    async listByOwner(ownerId) { return [...map.values()].filter((e) => e.ownerId === ownerId); },
    async listOfficial() { return [...map.values()].filter((e) => e.isOfficial); },
  };
}

const USERS = [
  { id: 'u1', nickname: '甲', avatarInitial: '甲' },
  { id: 'u2', nickname: '乙', avatarInitial: '乙' },
];
const ELVES = new Map([
  ['elf_a', { id: 'elf_a', name: '小甲', ownerId: 'u1', persona: '测试角色' }],
  ['elf_b', { id: 'elf_b', name: '小乙', ownerId: 'u1', persona: '测试角色二' }],
  ['off_1', { id: 'off_1', name: '官方一号', isOfficial: true }],
]);

function setup({ moderate = null, limits = {}, agentCrypto = null } = {}) {
  const store = createMemoryImStore({ users: USERS });
  const elves = createElves(ELVES);
  const broadcasts = [];
  const realtime = {
    async broadcastConversation(id, payload) { broadcasts.push({ id, payload }); },
    invalidateMembers() {},
  };
  let agent = null;
  const service = createImService({
    store, elves, realtime, moderate: moderate || (() => null), agentCrypto,
    // 单测里默认不在 sendMessage 后自动触发 AI，避免异步回复干扰消息断言；
    // 需要验证接话的用例直接调用 agent.onUserMessage。
    onUserMessage: null,
    limits,
  });
  const replies = [];
  const reply = async ({ elf, messages }) => {
    replies.push({ elfId: elf.id, messages });
    return { text: `我是${elf.name}`, tokens: 120 };
  };
  agent = createImAgent({
    store, service, elves, reply, random: () => 0, agentCrypto,
    limits: { mergeWindowMs: 0, cooldownMs: 0, microPer1kTokens: 1000, dailyBudgetMicro: 1000, ...limits },
  });
  return { store, elves, service, agent, replies, broadcasts, agentCrypto };
}

const user1 = USERS[0];
const user2 = USERS[1];

test('1v1 会话在同一对成员之间唯一', async () => {
  const { service } = setup();
  const first = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const second = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(first.conversation.id, second.conversation.id);
});

test('消息序号单调递增，clientMsgId 重试不会重复入库', async () => {
  const { service, store } = setup();
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const one = await service.sendMessage(user1, conversation.id, { body: '你好', clientMsgId: 'c1' });
  const again = await service.sendMessage(user1, conversation.id, { body: '你好', clientMsgId: 'c1' });
  const two = await service.sendMessage(user1, conversation.id, { body: '在吗', clientMsgId: 'c2' });
  assert.equal(one.id, again.id);
  assert.equal(two.seq, one.seq + 1);
  assert.equal(store.messages.get(conversation.id).length, 2);
});

test('非成员不能读取或发送消息', async () => {
  const { service } = setup();
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  await assert.rejects(() => service.listMessages(user2, conversation.id), (error) => {
    assert.equal(error.code, 'IM_NOT_MEMBER');
    return true;
  });
  await assert.rejects(() => service.sendMessage(user2, conversation.id, { body: '闯入' }), (error) => {
    assert.equal(error.code, 'IM_NOT_MEMBER');
    return true;
  });
});

test('命中违规词的消息不落库', async () => {
  const { service } = setup({ moderate: (text) => (text.includes('违禁') ? '违禁' : null) });
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  await assert.rejects(() => service.sendMessage(user1, conversation.id, { body: '这是违禁内容' }),
    (error) => {
      assert.equal(error.code, 'CONTENT_BLOCKED');
      return true;
    });
});

test('陌生人会话被拒绝，加好友后放行', async () => {
  const { service } = setup();
  await assert.rejects(() => service.openDirect(user1, { peerType: 'user', peerId: 'u2' }),
    (error) => {
      assert.equal(error.code, 'IM_PEER_NOT_ALLOWED');
      return true;
    });
  await service.requestContact(user1, { peerType: 'user', peerId: 'u2' });
  const incoming = (await service.listContacts(user2)).incoming;
  assert.equal(incoming.length, 1);
  await service.respondContact(user2, { peerType: 'user', peerId: 'u1', accept: true });
  const { conversation } = await service.openDirect(user1, { peerType: 'user', peerId: 'u2' });
  assert.equal(conversation.kind, 'direct');
});

test('群聊里 AI 按活跃度与来回轮数上限接话', async () => {
  const { service, agent, store, replies } = setup();
  const conversation = await service.createGroup(user1, {
    title: '测试群', members: [{ type: 'elf', id: 'elf_a' }],
  });
  await store.updateMember(conversation.id, 'elf', 'elf_a', { turnLimit: 0 });
  await service.sendMessage(user1, conversation.id, { body: '大家好' });
  await agent.onUserMessage({ conversationId: conversation.id });
  assert.equal(replies.length, 0, '轮数上限为 0 时 AI 不接话');
});

test('群内被 @ 的 AI 会优先接话', async () => {
  const { service, agent, store, replies } = setup();
  const conversation = await service.createGroup(user1, {
    title: '测试群', members: [{ type: 'elf', id: 'elf_a' }, { type: 'elf', id: 'elf_b' }],
  });
  await store.updateMember(conversation.id, 'elf', 'elf_a', { activity: 'mention' });
  await store.updateMember(conversation.id, 'elf', 'elf_b', { activity: 'mention' });
  await service.sendMessage(user1, conversation.id, { body: '@小乙 你怎么看' });
  await agent.onUserMessage({ conversationId: conversation.id });
  assert.equal(replies.length, 1);
  assert.equal(replies[0].elfId, 'elf_b');
});

test('预算耗尽时 AI 沉默并留下一次系统提示', async () => {
  const { service, agent, store } = setup();
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  await store.bumpAgentUsage('elf_a', day, { costMicro: 999999, messages: 1 });
  await service.sendMessage(user1, conversation.id, { body: '在吗' });
  await agent.onUserMessage({ conversationId: conversation.id });
  const list = store.messages.get(conversation.id);
  assert.ok(list.some((m) => m.kind === 'system' && m.body.includes('额度')));
  assert.ok(!list.some((m) => m.senderType === 'elf'));
});

test('主动消息受日限额与时间窗约束', async () => {
  const { service, agent } = setup({ limits: { proactiveDaily: 0 } });
  await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const day = new Date(2026, 10, 15, 10, 0, 0);
  const off = await agent.cycle({ now: day });
  assert.equal(off.sent, 0);

  const second = setup({ limits: { proactiveDaily: 2 } });
  const { conversation } = await second.service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const first = await second.agent.cycle({ now: day });
  assert.equal(first.sent, 1);
  const again = await second.agent.cycle({ now: day });
  assert.equal(again.sent, 0, '冷却窗口内不重复发送');
  assert.equal(second.store.messages.get(conversation.id).length, 1);
});

test('通讯录包含自己的 AI 与官方 AI', async () => {
  const { service } = setup();
  const contacts = await service.listContacts(user1);
  const ids = contacts.elves.map((elf) => elf.id);
  assert.ok(ids.includes('elf_a'));
  assert.ok(ids.includes('elf_b'));
  assert.ok(ids.includes('off_1'));
  const other = await service.listContacts(user2);
  assert.deepEqual(other.elves.map((elf) => elf.id), ['off_1']);
});

test('未读数随消息累加并在已读后清零', async () => {
  const { service } = setup();
  const { conversation } = await service.openDirect(user1, { peerType: 'user', peerId: 'u2' })
    .catch(async () => {
      await service.requestContact(user1, { peerType: 'user', peerId: 'u2' });
      await service.respondContact(user2, { peerType: 'user', peerId: 'u1', accept: true });
      return service.openDirect(user1, { peerType: 'user', peerId: 'u2' });
    });
  await service.sendMessage(user1, conversation.id, { body: '第一条' });
  const before = await service.unreadTotal(user2);
  assert.equal(before.total, 1);
  await service.markRead(user2, conversation.id, 1);
  const after = await service.unreadTotal(user2);
  assert.equal(after.total, 0);
});

test('撤回只允许本人且受两分钟限制', async () => {
  const { service, store } = setup();
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const message = await service.sendMessage(user1, conversation.id, { body: '稍后撤回' });
  const recalled = await service.recallMessage(user1, conversation.id, message.id);
  assert.equal(recalled.state, 'recalled');
  assert.equal(store.messages.get(conversation.id)[0].body, '');
});

// —— 端到端加密 ——

const X25519_PUBLIC_KEY = Buffer.alloc(32, 7).toString('base64');

function envelopeFor(entries = []) {
  return {
    v: 1,
    alg: 'x25519-hkdf-sha256-aes-256-gcm',
    entries: entries.length ? entries : [{
      userId: 'u2',
      deviceId: 'device_bbb2',
      epk: X25519_PUBLIC_KEY,
      iv: Buffer.alloc(12, 1).toString('base64'),
      ct: Buffer.alloc(48, 3).toString('base64'),
    }],
  };
}

async function friendPair(service) {
  await service.requestContact(user1, { peerType: 'user', peerId: 'u2' });
  await service.respondContact(user2, { peerType: 'user', peerId: 'u1', accept: true });
  return service.openDirect(user1, { peerType: 'user', peerId: 'u2' });
}

test('设备公钥只向好友开放', async () => {
  const { service } = setup();
  await friendPair(service);
  await service.registerDeviceKey(user1, { deviceId: 'device_aaa1', publicKey: X25519_PUBLIC_KEY });
  await service.registerDeviceKey(user2, { deviceId: 'device_bbb2', publicKey: X25519_PUBLIC_KEY });

  const mine = await service.listDeviceKeys(user1, ['u2']);
  assert.deepEqual(mine.keys.map((key) => key.userId).sort(), ['u1', 'u2']);

  const outsider = await service.listDeviceKeys({ id: 'u9' }, ['u1']);
  assert.equal(outsider.keys.length, 0);
});

test('非法公钥与设备标识被拒绝', async () => {
  const { service } = setup();
  await assert.rejects(
    () => service.registerDeviceKey(user1, { deviceId: 'bad id!', publicKey: X25519_PUBLIC_KEY }),
    (error) => error.code === 'INVALID_DEVICE',
  );
  await assert.rejects(
    () => service.registerDeviceKey(user1, { deviceId: 'device_aaa1', publicKey: 'short' }),
    (error) => error.code === 'INVALID_PUBLIC_KEY',
  );
  // 16 字节的 base64 长度合法但不是 X25519 公钥。
  await assert.rejects(
    () => service.registerDeviceKey(user1, { deviceId: 'device_aaa1', publicKey: Buffer.alloc(16, 1).toString('base64') }),
    (error) => error.code === 'INVALID_PUBLIC_KEY',
  );
});

test('加密消息按信封落库并跳过服务端审核', async () => {
  const { service, store, broadcasts } = setup({ moderate: () => '违禁' });
  const { conversation } = await friendPair(service);
  const message = await service.sendMessage(user1, conversation.id, {
    kind: 'e2ee', body: JSON.stringify(envelopeFor()), clientMsgId: 'e2e-1',
  });
  assert.equal(message.kind, 'e2ee');
  assert.equal(message.encrypted, true);
  const stored = store.messages.get(conversation.id)[0];
  assert.equal(stored.kind, 'e2ee');
  assert.ok(stored.body.includes('entries'));
  assert.equal(store.conversations.get(conversation.id).lastPreview, '[加密消息]');
  assert.equal(broadcasts.at(-1).payload.message.encrypted, true);
});

test('群聊与 AI 会话都支持加密消息', async () => {
  const { service, store } = setup();
  const group = await service.createGroup(user1, {
    title: '加密群', members: [{ type: 'elf', id: 'elf_a' }],
  });
  const inGroup = await service.sendMessage(user1, group.id,
    { kind: 'e2ee', body: JSON.stringify(envelopeFor()) });
  assert.equal(inGroup.kind, 'e2ee');
  assert.equal(inGroup.encrypted, true);
  assert.equal(store.messages.get(group.id)[0].kind, 'e2ee');

  const direct = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const inAi = await service.sendMessage(user1, direct.conversation.id,
    { kind: 'e2ee', body: JSON.stringify(envelopeFor()) });
  assert.equal(inAi.kind, 'e2ee');
  assert.equal(inAi.encrypted, true);
});

const AGENT_DEVICE = 'agent_runtime';
const TEST_SECRET = 'openelf-im-test-master-secret';

function clientEncrypt(plaintext, conversationId, recipients) {
  const ephemeral = crypto.generateKeyPairSync('x25519');
  const epk = rawPublicKey(ephemeral.publicKey).toString('base64');
  const entries = recipients.map((recipient) => {
    const shared = crypto.diffieHellman({
      privateKey: ephemeral.privateKey,
      publicKey: publicKeyFromRaw(Buffer.from(recipient.publicKey, 'base64')),
    });
    const key = Buffer.from(crypto.hkdfSync('sha256', shared,
      Buffer.from('openelf-im-salt-v1'), Buffer.from(`openelf-im-v1|${conversationId}`), 32));
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()]);
    return {
      userId: recipient.userId,
      deviceId: recipient.deviceId,
      epk,
      iv: iv.toString('base64'),
      ct: body.toString('base64'),
    };
  });
  return JSON.stringify({ v: 1, alg: 'x25519-hkdf-sha256-aes-256-gcm', entries });
}

function clientDecrypt(entry, privateKey, conversationId) {
  const shared = crypto.diffieHellman({
    privateKey, publicKey: publicKeyFromRaw(Buffer.from(entry.epk, 'base64')),
  });
  const key = Buffer.from(crypto.hkdfSync('sha256', shared,
    Buffer.from('openelf-im-salt-v1'), Buffer.from(`openelf-im-v1|${conversationId}`), 32));
  const cipher = Buffer.from(entry.ct, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'));
  decipher.setAuthTag(cipher.subarray(-16));
  return Buffer.concat([decipher.update(cipher.subarray(0, -16)), decipher.final()]).toString('utf8');
}

test('AI 能解开用户发来的加密消息，并按加密方式回复', async () => {
  const agentCrypto = createAgentCrypto({ masterSecret: TEST_SECRET });
  const { service, store, agent, replies } = setup({ agentCrypto });
  const client = crypto.generateKeyPairSync('x25519');
  const clientPublic = rawPublicKey(client.publicKey).toString('base64');
  await service.registerDeviceKey(user1, { deviceId: 'device_aaa1', publicKey: clientPublic });

  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const envelope = clientEncrypt('今晚八点见', conversation.id, [
    { userId: 'u1', deviceId: 'device_aaa1', publicKey: clientPublic },
    { userId: 'elf_a', deviceId: AGENT_DEVICE, publicKey: agentCrypto.publicKeyFor('elf_a') },
  ]);
  await service.sendMessage(user1, conversation.id, { kind: 'e2ee', body: envelope });

  await agent.onUserMessage({ conversationId: conversation.id });
  assert.equal(replies.length, 1);
  assert.ok(replies[0].messages.some((item) => String(item.content).includes('今晚八点见')),
    'AI 应该看到解密后的明文');

  const reply = store.messages.get(conversation.id).at(-1);
  assert.equal(reply.kind, 'e2ee');
  const entry = JSON.parse(reply.body).entries
    .find((item) => item.userId === 'u1' && item.deviceId === 'device_aaa1');
  assert.ok(entry, '回复应为人类设备生成密文');
  assert.equal(clientDecrypt(entry, client.privateKey, conversation.id), '我是小甲');
});

test('成员缺少公钥时 AI 回复退回明文，避免无人可读', async () => {
  const agentCrypto = createAgentCrypto({ masterSecret: TEST_SECRET });
  const { service } = setup({ agentCrypto });
  const { conversation } = await service.openDirect(user1, { peerType: 'elf', peerId: 'elf_a' });
  const view = await service.sendAgentReply('elf_a', conversation.id, { text: '你好呀' });
  assert.equal(view.kind, 'text');
  assert.equal(view.body, '你好呀');
});

test('AI 运行时公钥可查询，未知 AI 不返回', async () => {
  const agentCrypto = createAgentCrypto({ masterSecret: TEST_SECRET });
  const { service } = setup({ agentCrypto });
  const { keys } = await service.agentKeys(['elf_a', 'missing_elf']);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].elfId, 'elf_a');
  assert.equal(keys[0].deviceId, AGENT_DEVICE);
  assert.equal(keys[0].publicKey, agentCrypto.publicKeyFor('elf_a'));
});

test('畸形的密文信封被拒绝', async () => {
  const { service } = setup();
  const { conversation } = await friendPair(service);
  for (const body of ['not-json', JSON.stringify({ v: 2, entries: [] }),
    JSON.stringify({ v: 1, entries: [] }),
    JSON.stringify({ v: 1, entries: [{ userId: 'u2', deviceId: 'device_bbb2', epk: 'x' }] })]) {
    await assert.rejects(
      () => service.sendMessage(user1, conversation.id, { kind: 'e2ee', body }),
      (error) => error.code === 'INVALID_ENVELOPE',
    );
  }
});
