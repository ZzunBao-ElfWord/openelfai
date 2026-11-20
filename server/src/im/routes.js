'use strict';

const { createImStore } = require('./store');
const { createImHub } = require('./realtime');
const { createImService } = require('./service');
const { createImAgent } = require('./agent');

function readConversationId(request) {
  return typeof request.params?.id === 'string' ? request.params.id : '';
}

/// IM 路由与实时通道的装配入口。具体业务在 service.js，AI 行为在 agent.js。
function registerIm(app, {
  db, authenticate, authenticateToken, elves, compliance = null, moderate = null,
  reply, push = null, memory = null, agentCrypto = null, limits = {}, logger = null,
}) {
  const store = createImStore({ db });
  // HTTP 的 authenticateToken 返回 { user, session }；WS 侧只关心用户本身。
  const hub = createImHub({
    authenticateToken: async (token) => (await authenticateToken(token)).user,
    store,
    logger: logger || app.log,
  });

  let agent = null;
  const service = createImService({
    store, elves, compliance, moderate, realtime: hub, agentCrypto,
    onUserMessage: (payload) => agent?.onUserMessage(payload),
    limits, logger: logger || app.log,
  });
  agent = createImAgent({
    store, service, elves, reply, memory, push, agentCrypto, limits, logger: logger || app.log,
  });

  hub.attach(app.server);
  app.addHook('onClose', async () => { hub.close(); });
  app.decorate('im', { store, service, agent, hub });

  // —— 会话 ——

  app.get('/api/v1/im/conversations', async (request) => {
    const { user } = await authenticate(request);
    return { conversations: await service.listConversations(user) };
  });

  app.post('/api/v1/im/conversations', { bodyLimit: 16 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const body = request.body || {};
    if (body.kind === 'group') {
      return { conversation: await service.createGroup(user, {
        title: body.title, members: Array.isArray(body.members) ? body.members : [],
      }) };
    }
    return service.openDirect(user, {
      peerType: body.peerType === 'elf' ? 'elf' : 'user',
      peerId: typeof body.peerId === 'string' ? body.peerId : '',
    });
  });

  app.get('/api/v1/im/conversations/:id', async (request) => {
    const { user } = await authenticate(request);
    return service.getConversationDetail(user, readConversationId(request));
  });

  app.get('/api/v1/im/conversations/:id/messages', async (request) => {
    const { user } = await authenticate(request);
    const query = request.query || {};
    return service.listMessages(user, readConversationId(request), {
      afterSeq: Number(query.afterSeq) || 0,
      beforeSeq: query.beforeSeq == null || query.beforeSeq === '' ? null : Number(query.beforeSeq),
      limit: Number(query.limit) || 50,
    });
  });

  app.post('/api/v1/im/conversations/:id/messages', {
    // 加密消息的 body 是逐设备密文信封，比明文大，单独放宽到 64KB。
    bodyLimit: 64 * 1024,
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
  }, async (request) => {
    const { user } = await authenticate(request);
    const body = request.body || {};
    const message = await service.sendMessage(user, readConversationId(request), {
      kind: body.kind || 'text', body: body.body, clientMsgId: body.clientMsgId,
    });
    return { message };
  });

  app.post('/api/v1/im/conversations/:id/read', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    return service.markRead(user, readConversationId(request), request.body?.seq);
  });

  app.post('/api/v1/im/conversations/:id/recall', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const messageId = typeof request.body?.messageId === 'string' ? request.body.messageId : '';
    return { message: await service.recallMessage(user, readConversationId(request), messageId) };
  });

  app.post('/api/v1/im/conversations/:id/members', { bodyLimit: 16 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const members = Array.isArray(request.body?.members) ? request.body.members : [];
    return { added: await service.addMembers(user, readConversationId(request), members) };
  });

  app.post('/api/v1/im/conversations/:id/members/remove', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const type = request.body?.type === 'elf' ? 'elf' : 'user';
    const id = typeof request.body?.id === 'string' ? request.body.id : '';
    return service.removeMember(user, readConversationId(request), type, id);
  });

  app.post('/api/v1/im/conversations/:id/settings', { bodyLimit: 8 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const body = request.body || {};
    return service.updateSettings(user, readConversationId(request), {
      title: body.title, member: body.member,
    });
  });

  // —— 通讯录 ——

  app.get('/api/v1/im/contacts', async (request) => {
    const { user } = await authenticate(request);
    return service.listContacts(user);
  });

  app.post('/api/v1/im/contacts/request', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    return service.requestContact(user, {
      peerType: request.body?.peerType, peerId: request.body?.peerId,
    });
  });

  app.post('/api/v1/im/contacts/respond', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    return service.respondContact(user, {
      peerType: request.body?.peerType,
      peerId: request.body?.peerId,
      accept: request.body?.accept === true,
    });
  });

  app.post('/api/v1/im/contacts/remove', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    return service.removeContact(user, {
      peerType: request.body?.peerType, peerId: request.body?.peerId,
    });
  });

  app.get('/api/v1/im/unread', async (request) => {
    const { user } = await authenticate(request);
    return service.unreadTotal(user);
  });

  // —— 端到端加密的设备公钥 ——

  app.post('/api/v1/im/keys', { bodyLimit: 4 * 1024 }, async (request) => {
    const { user } = await authenticate(request);
    const body = request.body || {};
    return service.registerDeviceKey(user, {
      deviceId: body.deviceId,
      publicKey: body.publicKey,
      algorithm: body.algorithm || 'x25519',
    });
  });

  app.get('/api/v1/im/keys', async (request) => {
    const { user } = await authenticate(request);
    const raw = typeof request.query?.users === 'string' ? request.query.users : '';
    const ids = raw.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 20);
    return service.listDeviceKeys(user, ids);
  });

  // AI 参与方的运行时公钥：客户端向 AI 发加密消息时需要它。
  app.get('/api/v1/im/agent-keys', async (request) => {
    await authenticate(request);
    const raw = typeof request.query?.ids === 'string' ? request.query.ids : '';
    const ids = raw.split(',').map((id) => id.trim()).filter(Boolean).slice(0, 20);
    return service.agentKeys(ids);
  });

  return { store, service, agent, hub };
}

module.exports = { registerIm };
