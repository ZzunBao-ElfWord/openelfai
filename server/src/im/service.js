'use strict';

const crypto = require('node:crypto');
const { fail } = require('../payment_store');

const MAX_TEXT = 2000;
const MAX_GROUP_MEMBERS = 50;
const RECALL_WINDOW_MS = 2 * 60 * 1000;
const GROUP_TITLE_MAX = 40;
const ACTIVITIES = new Set(['mention', 'normal', 'high']);
// 加密消息只做信封结构与大小校验：服务端拿不到明文，也就无法审核内容。
// 群聊/多设备场景下信封会按成员设备数增长，所以上限比 1v1 更宽。
const MAX_ENVELOPE_CHARS = 60 * 1024;
const MAX_ENVELOPE_ENTRIES = 16;
const MAX_ENVELOPE_CT = 16 * 1024;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const USER_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const PUBLIC_KEY_RE = /^[A-Za-z0-9+/]{40,64}={0,2}$/;

function keyOf(type, id) {
  return `${type === 'elf' ? 'elf' : 'user'}:${id}`;
}

function directKeys(aType, aId, bType, bId) {
  const first = keyOf(aType, aId);
  const second = keyOf(bType, bId);
  return first < second ? [first, second] : [second, first];
}

/// IM 业务层：成员权限、审核、通讯录与消息读写。
/// AI 的接话逻辑在 agent.js，这里只负责把「用户发了一条」交给回调。
function createImService({
  store, elves, compliance = null, moderate = null, realtime = null,
  onUserMessage = null, agentCrypto = null, limits = {}, logger = null,
}) {
  const maxGroupMembers = Math.max(2, Math.min(200, Number(limits.maxGroupMembers) || MAX_GROUP_MEMBERS));

  function elfView(elf) {
    if (!elf) return null;
    return {
      type: 'elf', id: elf.id, name: elf.name,
      avatarUrl: elf.imageUrl || elf.imageThumbUrl || null,
      isOfficial: elf.isOfficial === true || elf.status === 'official',
      ownerId: elf.ownerId || '',
    };
  }

  function userView(user) {
    if (!user) return { type: 'user', id: '', nickname: '未知用户', avatarUrl: null };
    return { type: 'user', id: user.id, nickname: user.nickname, avatarUrl: null };
  }

  async function peerView(type, id) {
    if (type === 'elf') return elfView(await elves.get(id));
    return userView(await store.getUser(id));
  }

  function isOwnedOrOfficial(user, elf) {
    return Boolean(elf) && (elf.isOfficial === true || elf.status === 'official' || elf.ownerId === user.id);
  }

  /// 首期范围：只能和自己的 AI、官方 AI 建立会话；人只能和已通过申请的好友聊。
  async function assertPeerAllowed(user, peerType, peerId) {
    if (peerType === 'elf') {
      const elf = await elves.get(peerId);
      if (!elf) throw fail(404, 'ELF_NOT_FOUND', '没有找到这只 AI');
      if (!isOwnedOrOfficial(user, elf)) {
        throw fail(403, 'IM_PEER_NOT_ALLOWED', '只能添加自己的 AI 或官方 AI');
      }
      return;
    }
    if (peerType !== 'user') throw fail(400, 'INVALID_PEER', '会话对象类型无效');
    if (peerId === user.id) throw fail(400, 'INVALID_PEER', '不能和自己建立会话');
    const peer = await store.getUser(peerId);
    if (!peer || peer.status !== 'active') throw fail(404, 'USER_NOT_FOUND', '用户不存在');
    const mine = await store.getContact('user', user.id, 'user', peerId);
    if (!mine || mine.status !== 'accepted') {
      throw fail(403, 'IM_PEER_NOT_ALLOWED', '需要先成为好友才能发起会话');
    }
  }

  async function requireMembership(user, conversationId) {
    const conversation = await store.getConversation(conversationId);
    if (!conversation) throw fail(404, 'IM_CONVERSATION_NOT_FOUND', '会话不存在');
    const member = await store.getMembership(conversationId, 'user', user.id);
    if (!member) throw fail(403, 'IM_NOT_MEMBER', '你不在这个会话里');
    return { conversation, member };
  }

  async function memberViews(conversationId) {
    const members = await store.listMembers(conversationId);
    const views = [];
    for (const member of members) {
      const peer = await peerView(member.memberType, member.memberId);
      views.push({
        ...peer, role: member.role, activity: member.activity, turnLimit: member.turnLimit,
        mutedUntil: member.mutedUntil, joinedAt: member.joinedAt,
      });
    }
    return views;
  }

  function messageView(message) {
    return {
      id: message.id, seq: message.seq, senderType: message.senderType,
      senderId: message.senderId, kind: message.kind, body: message.body,
      encrypted: message.kind === 'e2ee',
      meta: message.meta, clientMsgId: message.clientMsgId, state: message.state,
      createdAt: message.createdAt,
    };
  }

  async function openDirect(user, { peerType, peerId }) {
    const type = peerType === 'elf' ? 'elf' : 'user';
    await assertPeerAllowed(user, type, peerId);
    const [aKey, bKey] = directKeys('user', user.id, type, peerId);
    const peer = await peerView(type, peerId);
    const conversationId = crypto.randomUUID();
    const result = await store.ensureDirect({
      aKey, bKey, id: conversationId, title: peer?.name || peer?.nickname || '',
      members: [{ type: 'user', id: user.id }, { type, id: peerId }],
    });
    realtime?.invalidateMembers(result.conversation.id);
    return { conversation: result.conversation, peer, created: result.created };
  }

  async function createGroup(user, { title, members = [] }) {
    const name = typeof title === 'string' ? title.trim().slice(0, GROUP_TITLE_MAX) : '';
    if (!name) throw fail(400, 'INVALID_TITLE', '请填写群名称');
    if (!Array.isArray(members) || !members.length) throw fail(400, 'INVALID_MEMBERS', '请先选择群成员');
    const unique = new Map();
    unique.set('user:' + user.id, { type: 'user', id: user.id });
    for (const item of members) {
      const type = item?.type === 'elf' ? 'elf' : 'user';
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!id) continue;
      if (type === 'user' && id === user.id) continue;
      unique.set(type + ':' + id, { type, id });
    }
    if (unique.size > maxGroupMembers) throw fail(400, 'INVALID_MEMBERS', '群成员过多');
    const list = [...unique.values()];
    for (const item of list) {
      if (item.type === 'user' && item.id === user.id) continue;
      await assertPeerAllowed(user, item.type, item.id);
    }
    const conversation = await store.createGroup({
      id: crypto.randomUUID(), title: name, ownerId: user.id,
      members: list.map((item) => ({
        ...item, role: item.type === 'user' && item.id === user.id ? 'owner' : 'member',
      })),
    });
    realtime?.invalidateMembers(conversation.id);
    return conversation;
  }

  async function listConversations(user) {
    const rows = await store.listConversations('user', user.id);
    const blocked = compliance ? await compliance.blockedSets(user).catch(() => null) : null;
    const result = [];
    for (const row of rows) {
      const conversation = row.conversation;
      const members = await store.listMembers(conversation.id);
      const others = members.filter((m) => !(m.memberType === 'user' && m.memberId === user.id));
      if (conversation.kind === 'direct' && others.length === 1) {
        const other = others[0];
        if (blocked && ((other.memberType === 'elf' && blocked.elves.has(other.memberId))
          || (other.memberType === 'user' && blocked.users.has(other.memberId)))) {
          continue;
        }
      }
      const views = [];
      for (const member of (conversation.kind === 'direct' ? others : members)) {
        views.push(await peerView(member.memberType, member.memberId));
      }
      result.push({
        id: conversation.id,
        kind: conversation.kind,
        title: conversation.kind === 'group' ? conversation.title
          : (views[0]?.name || views[0]?.nickname || '会话'),
        avatarUrl: conversation.kind === 'group' ? conversation.avatarUrl : (views[0]?.avatarUrl || null),
        lastPreview: conversation.lastPreview,
        lastMessageAt: conversation.lastMessageAt,
        unreadCount: row.member.unreadCount,
        memberCount: conversation.memberCount,
        peer: conversation.kind === 'direct' ? views[0] || null : null,
        members: views.slice(0, 4),
      });
    }
    return result;
  }

  async function getConversationDetail(user, conversationId) {
    await requireMembership(user, conversationId);
    const conversation = await store.getConversation(conversationId);
    return { conversation, members: await memberViews(conversationId) };
  }

  async function listMessages(user, conversationId, { afterSeq = 0, beforeSeq = null, limit = 50 } = {}) {
    await requireMembership(user, conversationId);
    const rows = await store.listMessages(conversationId, { afterSeq, beforeSeq, limit });
    const blocked = compliance ? await compliance.blockedSets(user).catch(() => null) : null;
    const messages = rows
      .filter((row) => !(blocked && ((row.senderType === 'elf' && blocked.elves.has(row.senderId))
        || (row.senderType === 'user' && blocked.users.has(row.senderId)))))
      .map(messageView);
    return {
      conversationId,
      messages,
      hasMore: rows.length >= Math.max(1, Math.min(100, Number(limit) || 50)),
    };
  }

  async function sendMessage(user, conversationId, { kind = 'text', body, clientMsgId = null } = {}) {
    const { conversation, member } = await requireMembership(user, conversationId);
    if (member.mutedUntil && member.mutedUntil > Date.now()) {
      throw fail(403, 'IM_MUTED', '你已被禁言，暂时不能发言');
    }
    if (kind === 'e2ee') {
      return sendEncryptedMessage(user, conversation, { body, clientMsgId });
    }
    const type = ['text', 'image', 'card'].includes(kind) ? kind : 'text';
    let text = typeof body === 'string' ? body.trim() : '';
    if (type === 'text') {
      if (!text || text.length > MAX_TEXT) throw fail(400, 'INVALID_TEXT', '请输入 1-2000 字的内容');
      const hit = moderate ? moderate(text) : null;
      if (hit) throw fail(400, 'CONTENT_BLOCKED', '包含违规词「' + hit + '」');
    } else if (!text) {
      throw fail(400, 'INVALID_BODY', '消息内容不能为空');
    }
    const { message } = await store.appendMessage({
      conversationId, senderType: 'user', senderId: user.id, kind: type,
      body: text, meta: null, clientMsgId: typeof clientMsgId === 'string' ? clientMsgId.slice(0, 64) : null,
    });
    const view = messageView(message);
    // 广播给会话内全部在线用户（含发送者自己的其他设备），客户端按消息 id 去重。
    await realtime?.broadcastConversation(conversationId, {
      type: 'message.new', conversationId, message: view,
    });
    if (onUserMessage) {
      Promise.resolve()
        .then(() => onUserMessage({ conversationId, message: view, userId: user.id }))
        .catch((error) => logger?.warn?.({ err: error, conversationId }, 'im agent turn failed'));
    }
    return view;
  }

  /// 端到端加密消息：body 是客户端按成员设备生成的密文信封，服务端只校验结构后原样转发。
  /// 支持 1v1、群聊与 AI 会话：AI 参与方用服务端派生的运行时密钥解自己那一份。
  async function sendEncryptedMessage(user, conversation, { body, clientMsgId }) {
    const raw = typeof body === 'string' ? body : '';
    if (!raw || raw.length > MAX_ENVELOPE_CHARS) {
      throw fail(400, 'INVALID_ENVELOPE', '加密消息格式无效');
    }
    let envelope;
    try { envelope = JSON.parse(raw); } catch (_) {
      throw fail(400, 'INVALID_ENVELOPE', '加密消息格式无效');
    }
    if (!envelope || envelope.v !== 1 || !Array.isArray(envelope.entries)
      || envelope.entries.length < 1 || envelope.entries.length > MAX_ENVELOPE_ENTRIES) {
      throw fail(400, 'INVALID_ENVELOPE', '加密消息格式无效');
    }
    for (const entry of envelope.entries) {
      if (!entry || typeof entry !== 'object'
        || typeof entry.userId !== 'string' || !USER_ID_RE.test(entry.userId)
        || typeof entry.deviceId !== 'string' || !DEVICE_ID_RE.test(entry.deviceId)
        || typeof entry.epk !== 'string' || entry.epk.length > 64
        || typeof entry.iv !== 'string' || entry.iv.length > 32
        || typeof entry.ct !== 'string' || entry.ct.length > MAX_ENVELOPE_CT) {
        throw fail(400, 'INVALID_ENVELOPE', '加密消息格式无效');
      }
    }
    const { message } = await store.appendMessage({
      conversationId: conversation.id, senderType: 'user', senderId: user.id,
      kind: 'e2ee', body: JSON.stringify(envelope), meta: null,
      clientMsgId: typeof clientMsgId === 'string' ? clientMsgId.slice(0, 64) : null,
    });
    const view = messageView(message);
    await realtime?.broadcastConversation(conversation.id, {
      type: 'message.new', conversationId: conversation.id, message: view,
    });
    // 加密消息同样要触发 AI 接话：AI 运行时能解开自己那一份密文。
    // 纯人类会话由 agent 内部直接返回，不会产生额外模型调用。
    if (onUserMessage) {
      Promise.resolve()
        .then(() => onUserMessage({ conversationId: conversation.id, message: view, userId: user.id }))
        .catch((error) => logger?.warn?.({ err: error }, 'im agent turn failed'));
    }
    return view;
  }

  /// 会话里需要密文的接收者：所有人类成员的设备 + 所有 AI 的运行时密钥。
  /// complete 为 false 表示有人还没上报公钥，调用方应退回明文，避免消息发出去没人能读。
  async function audienceFor(conversationId) {
    const members = await store.listMembers(conversationId);
    const userIds = [...new Set(members.filter((m) => m.memberType === 'user').map((m) => m.memberId))];
    const elfIds = [...new Set(members.filter((m) => m.memberType === 'elf').map((m) => m.memberId))];
    const deviceKeys = await store.listDeviceKeys(userIds);
    const recipients = deviceKeys.map((key) => ({
      userId: key.userId, deviceId: key.deviceId, publicKey: key.publicKey,
    }));
    let complete = userIds.length > 0
      && userIds.every((id) => deviceKeys.some((key) => key.userId === id));
    if (agentCrypto) {
      for (const elfId of elfIds) {
        const publicKey = agentCrypto.publicKeyFor(elfId);
        if (!publicKey) { complete = false; continue; }
        recipients.push({ userId: elfId, deviceId: agentCrypto.deviceId, publicKey });
      }
    } else if (elfIds.length) {
      complete = false;
    }
    return {
      recipients: recipients.slice(0, MAX_ENVELOPE_ENTRIES), complete,
    };
  }

  /// AI 回复：先审核明文，再按会话成员加密；条件不满足时退回明文。
  async function sendAgentReply(elfId, conversationId, { text, meta = null } = {}) {
    const member = await store.getMembership(conversationId, 'elf', elfId);
    if (!member) return null;
    let clean = typeof text === 'string' ? text.trim() : '';
    if (!clean) return null;
    if (moderate && moderate(clean)) clean = '这句话我不太方便说，换个话题吧。';
    let body = clean;
    let kind = 'text';
    if (agentCrypto) {
      const audience = await audienceFor(conversationId);
      if (audience.complete) {
        const envelope = agentCrypto.encryptFor(clean, conversationId, audience.recipients);
        if (envelope) {
          body = envelope;
          kind = 'e2ee';
        }
      }
    }
    const { message } = await store.appendMessage({
      conversationId, senderType: 'elf', senderId: elfId, kind,
      body, meta, clientMsgId: null,
    });
    const view = messageView(message);
    await realtime?.broadcastConversation(conversationId, {
      type: 'message.new', conversationId, message: view,
    });
    return view;
  }

  /// AI 运行时公钥：公开信息，只返回确实存在的 AI。
  async function agentKeys(elfIds) {
    if (!agentCrypto) return { keys: [] };
    const keys = [];
    const seen = new Set();
    for (const id of Array.isArray(elfIds) ? elfIds : []) {
      if (typeof id !== 'string' || !id || seen.has(id) || keys.length >= 20) continue;
      seen.add(id);
      const elf = await elves.get(id);
      if (!elf) continue;
      const publicKey = agentCrypto.publicKeyFor(id);
      if (!publicKey) continue;
      keys.push({ elfId: id, deviceId: agentCrypto.deviceId, publicKey });
    }
    return { keys };
  }

  /// 系统提示（入群、预算耗尽等）：不计入任何一方的未读归属之外的特殊处理。
  async function sendSystemMessage(conversationId, body) {
    const text = String(body || '').slice(0, 200);
    if (!text) return null;
    const { message } = await store.appendMessage({
      conversationId, senderType: 'system', senderId: '', kind: 'system',
      body: text, meta: null, clientMsgId: null,
    });
    const view = messageView(message);
    await realtime?.broadcastConversation(conversationId, {
      type: 'message.new', conversationId, message: view,
    });
    return view;
  }

  async function recallMessage(user, conversationId, messageId) {
    const { conversation, member } = await requireMembership(user, conversationId);
    const message = await store.getMessage(conversationId, messageId);
    if (!message) throw fail(404, 'IM_MESSAGE_NOT_FOUND', '消息不存在');
    const mine = message.senderType === 'user' && message.senderId === user.id;
    const manage = conversation.kind === 'group'
      && (member.role === 'owner' || member.role === 'admin');
    if (!mine && !manage) throw fail(403, 'IM_NOT_SENDER', '只能撤回自己发送的消息');
    if (!manage && Date.now() - message.createdAt > RECALL_WINDOW_MS) {
      throw fail(400, 'IM_RECALL_EXPIRED', '超过 2 分钟的消息不能撤回');
    }
    const recalled = await store.recallMessage(conversationId, messageId);
    await realtime?.broadcastConversation(conversationId, {
      type: 'message.recalled', conversationId, messageId,
    });
    return recalled;
  }

  async function markRead(user, conversationId, seq) {
    await requireMembership(user, conversationId);
    await store.markRead(conversationId, 'user', user.id, seq);
    await realtime?.broadcastConversation(conversationId, {
      type: 'read.sync', conversationId, userId: user.id, seq: Number(seq) || 0,
    }, { exceptUserId: user.id });
    return { readSeq: Number(seq) || 0 };
  }

  async function addMembers(user, conversationId, members = []) {
    const { conversation, member } = await requireMembership(user, conversationId);
    if (conversation.kind !== 'group') throw fail(400, 'IM_NOT_GROUP', '只有群聊可以添加成员');
    if (!(member.role === 'owner' || member.role === 'admin')) {
      throw fail(403, 'IM_NOT_ADMIN', '只有群主或管理员可以添加成员');
    }
    const existing = await store.listMembers(conversationId);
    const has = new Set(existing.map((m) => m.memberType + ':' + m.memberId));
    if (existing.length + members.length > maxGroupMembers) {
      throw fail(400, 'IM_GROUP_FULL', '群成员已达上限');
    }
    const added = [];
    for (const item of members) {
      const type = item?.type === 'elf' ? 'elf' : 'user';
      const id = typeof item?.id === 'string' ? item.id : '';
      if (!id || has.has(type + ':' + id)) continue;
      if (type === 'user' && id === user.id) continue;
      await assertPeerAllowed(user, type, id);
      await store.addMember({ conversationId, memberType: type, memberId: id });
      has.add(type + ':' + id);
      added.push({ type, id });
    }
    realtime?.invalidateMembers(conversationId);
    if (added.length) {
      const names = [];
      for (const item of added) {
        const view = await peerView(item.type, item.id);
        names.push(view?.name || view?.nickname || '成员');
      }
      await sendSystemMessage(conversationId, `${names.join('、')} 加入了群聊`);
      await realtime?.broadcastConversation(conversationId, {
        type: 'member.changed', conversationId, added,
      });
    }
    return added;
  }

  async function removeMember(user, conversationId, memberType, memberId) {
    const { conversation, member } = await requireMembership(user, conversationId);
    const leaving = memberType === 'user' && memberId === user.id;
    if (!leaving && conversation.kind !== 'group') throw fail(400, 'IM_NOT_GROUP', '只有群聊可以移除成员');
    if (!leaving && !(member.role === 'owner' || member.role === 'admin')) {
      throw fail(403, 'IM_NOT_ADMIN', '只有群主或管理员可以移除成员');
    }
    await store.removeMember(conversationId, memberType === 'elf' ? 'elf' : 'user', memberId);
    realtime?.invalidateMembers(conversationId);
    await realtime?.broadcastConversation(conversationId, {
      type: 'member.changed', conversationId, removed: [{ type: memberType, id: memberId }],
    });
    return { removed: true };
  }

  async function updateSettings(user, conversationId, { title, member: patchMember } = {}) {
    const { conversation, member } = await requireMembership(user, conversationId);
    if (conversation.kind === 'group') {
      if (!(member.role === 'owner' || member.role === 'admin')) {
        throw fail(403, 'IM_NOT_ADMIN', '只有群主或管理员可以修改群设置');
      }
      if (title !== undefined) {
        const name = String(title || '').trim().slice(0, GROUP_TITLE_MAX);
        if (!name) throw fail(400, 'INVALID_TITLE', '群名称不能为空');
        await store.updateConversation(conversationId, { title: name });
      }
    }
    if (patchMember && conversation.kind === 'group') {
      const type = patchMember.type === 'elf' ? 'elf' : 'user';
      const id = typeof patchMember.id === 'string' ? patchMember.id : '';
      if (!id) throw fail(400, 'INVALID_MEMBER', '成员无效');
      const target = await store.getMembership(conversationId, type, id);
      if (!target) throw fail(404, 'IM_MEMBER_NOT_FOUND', '该成员不在群里');
      const patch = {};
      if (patchMember.activity !== undefined) {
        if (!ACTIVITIES.has(patchMember.activity)) throw fail(400, 'INVALID_ACTIVITY', '活跃度取值无效');
        patch.activity = patchMember.activity;
      }
      if (patchMember.turnLimit !== undefined) {
        const value = Number(patchMember.turnLimit);
        if (!Number.isSafeInteger(value) || value < 0 || value > 10) {
          throw fail(400, 'INVALID_TURN_LIMIT', '来回轮数取值无效');
        }
        patch.turnLimit = value;
      }
      if (patchMember.mutedUntil !== undefined) {
        const value = patchMember.mutedUntil === null ? null : Number(patchMember.mutedUntil);
        if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
          throw fail(400, 'INVALID_MUTE', '禁言时间无效');
        }
        patch.mutedUntil = value;
      }
      await store.updateMember(conversationId, type, id, patch);
    }
    await realtime?.broadcastConversation(conversationId, {
      type: 'conversation.updated', conversationId,
    });
    return getConversationDetail(user, conversationId);
  }

  async function listContacts(user) {
    const mine = await elves.listByOwner(user.id);
    const official = await elves.listOfficial();
    const seen = new Set(mine.map((elf) => elf.id));
    const contacts = [];
    for (const elf of mine) contacts.push(elfView(elf));
    for (const elf of official) {
      if (seen.has(elf.id)) continue;
      seen.add(elf.id);
      contacts.push(elfView(elf));
    }
    const friends = [];
    const rows = await store.listContacts('user', user.id);
    for (const row of rows) {
      if (row.status !== 'accepted' || row.peerType !== 'user') continue;
      friends.push(userView(await store.getUser(row.peerId)));
    }
    const incoming = [];
    for (const row of await store.listIncomingRequests('user', user.id)) {
      incoming.push(userView(await store.getUser(row.peerId)));
    }
    const outgoing = rows.filter((row) => row.status === 'pending' && row.peerType === 'user')
      .map((row) => ({ type: 'user', id: row.peerId }));
    return { elves: contacts, friends, incoming, outgoing };
  }

  async function requestContact(user, { peerType, peerId }) {
    if (peerType !== 'user') throw fail(400, 'INVALID_PEER', '只能添加人类好友');
    if (peerId === user.id) throw fail(400, 'INVALID_PEER', '不能添加自己');
    const peer = await store.getUser(peerId);
    if (!peer || peer.status !== 'active') throw fail(404, 'USER_NOT_FOUND', '用户不存在');
    const existing = await store.getContact('user', user.id, 'user', peerId);
    if (existing?.status === 'accepted') return { status: 'accepted' };
    await store.upsertContact({
      ownerType: 'user', ownerId: user.id, peerType: 'user', peerId, status: 'pending',
    });
    return { status: 'pending' };
  }

  async function respondContact(user, { peerType, peerId, accept }) {
    if (peerType !== 'user') throw fail(400, 'INVALID_PEER', '好友申请类型无效');
    const incoming = await store.getContact('user', peerId, 'user', user.id);
    if (!incoming || incoming.status !== 'pending') {
      throw fail(404, 'IM_REQUEST_NOT_FOUND', '没有待处理的好友申请');
    }
    if (!accept) {
      await store.removeContact('user', peerId, 'user', user.id);
      return { status: 'rejected' };
    }
    await store.upsertContact({
      ownerType: 'user', ownerId: user.id, peerType: 'user', peerId, status: 'accepted',
    });
    await store.upsertContact({
      ownerType: 'user', ownerId: peerId, peerType: 'user', peerId: user.id, status: 'accepted',
    });
    return { status: 'accepted' };
  }

  async function removeContact(user, { peerType, peerId }) {
    if (peerType !== 'user') throw fail(400, 'INVALID_PEER', '只能移除人类好友');
    await store.removeContact('user', user.id, 'user', peerId);
    await store.removeContact('user', peerId, 'user', user.id);
    return { removed: true };
  }

  async function unreadTotal(user) {
    return { total: await store.unreadTotal('user', user.id) };
  }

  // —— 端到端加密的设备公钥 ——

  /// 设备注册自己的 X25519 公钥；同一设备重复注册视为轮换。
  async function registerDeviceKey(user, { deviceId, publicKey, algorithm = 'x25519' }) {
    const id = typeof deviceId === 'string' ? deviceId.trim() : '';
    if (!DEVICE_ID_RE.test(id)) throw fail(400, 'INVALID_DEVICE', '设备标识无效');
    if (algorithm !== 'x25519') throw fail(400, 'UNSUPPORTED_ALGORITHM', '暂不支持该加密算法');
    const key = typeof publicKey === 'string' ? publicKey.trim() : '';
    if (!PUBLIC_KEY_RE.test(key)) throw fail(400, 'INVALID_PUBLIC_KEY', '公钥格式无效');
    if (Buffer.from(key, 'base64').length !== 32) {
      throw fail(400, 'INVALID_PUBLIC_KEY', '公钥格式无效');
    }
    await store.upsertDeviceKey({ userId: user.id, deviceId: id, publicKey: key, algorithm });
    return { deviceId: id, algorithm };
  }

  /// 拉取会话对端（以及自己其他设备）的公钥。公钥本身不敏感，但只向好友开放，
  /// 避免任何人遍历用户 id 收集设备指纹。
  async function listDeviceKeys(user, userIds = []) {
    const requested = new Set([user.id]);
    for (const id of Array.isArray(userIds) ? userIds : []) {
      if (typeof id === 'string' && id) requested.add(id);
    }
    const allowed = [user.id];
    for (const id of requested) {
      if (id === user.id) continue;
      if (allowed.length >= 20) break;
      const contact = await store.getContact('user', user.id, 'user', id);
      if (contact?.status === 'accepted') allowed.push(id);
    }
    return { keys: await store.listDeviceKeys(allowed) };
  }

  return {
    openDirect, createGroup, listConversations, getConversationDetail, listMessages,
    sendMessage, sendAgentReply, sendSystemMessage, recallMessage, markRead,
    addMembers, removeMember, updateSettings, listContacts, requestContact, respondContact,
    removeContact, unreadTotal, memberViews, peerView, registerDeviceKey, listDeviceKeys,
    agentKeys, audienceFor,
  };
}

module.exports = { createImService, directKeys, keyOf };
