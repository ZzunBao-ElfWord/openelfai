'use strict';

const crypto = require('node:crypto');

/// IM 的 MySQL 仓储。所有方法只做数据读写，权限与审核在 service.js 里做。
/// 会话/消息与交易环境无关，因此不接收 environment 参数。
function createImStore({ db }) {
  const query = async (sql, params = []) => (await db.execute(sql, params))[0];

  function parseMessage(row) {
    if (!row) return null;
    let meta = null;
    if (row.meta) {
      try { meta = JSON.parse(row.meta); } catch (_) { meta = null; }
    }
    return {
      id: row.id,
      conversationId: row.conversation_id,
      seq: Number(row.seq),
      senderType: row.sender_type,
      senderId: row.sender_id,
      kind: row.kind,
      body: row.body,
      meta,
      clientMsgId: row.client_msg_id || null,
      state: row.state,
      createdAt: Number(row.created_at),
    };
  }

  function parseConversation(row) {
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      title: row.title || '',
      avatarUrl: row.avatar_url || null,
      ownerId: row.owner_id || null,
      lastSeq: Number(row.last_seq),
      lastMessageAt: Number(row.last_message_at),
      lastPreview: row.last_preview || '',
      memberCount: Number(row.member_count),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  function parseMember(row) {
    if (!row) return null;
    return {
      conversationId: row.conversation_id,
      memberType: row.member_type,
      memberId: row.member_id,
      role: row.role,
      lastReadSeq: Number(row.last_read_seq),
      unreadCount: Number(row.unread_count),
      mutedUntil: row.muted_until == null ? null : Number(row.muted_until),
      activity: row.activity,
      turnLimit: Number(row.turn_limit),
      joinedAt: Number(row.joined_at),
    };
  }

  async function getConversation(id) {
    const rows = await query('SELECT * FROM im_conversations WHERE id = ?', [id]);
    return parseConversation(rows[0]);
  }

  async function getMembership(conversationId, memberType, memberId) {
    const rows = await query(`SELECT * FROM im_members
      WHERE conversation_id = ? AND member_type = ? AND member_id = ?`,
    [conversationId, memberType, memberId]);
    return parseMember(rows[0]);
  }

  async function listMembers(conversationId) {
    const rows = await query('SELECT * FROM im_members WHERE conversation_id = ? ORDER BY joined_at ASC',
      [conversationId]);
    return rows.map(parseMember);
  }

  /// 会话列表按最近消息倒序；未读数由 im_members 自己维护。
  async function listConversations(memberType, memberId, limit = 100) {
    const size = Math.max(1, Math.min(200, Number(limit) || 100));
    const rows = await query(`SELECT c.*, m.role, m.last_read_seq, m.unread_count, m.muted_until,
        m.activity, m.turn_limit, m.joined_at
      FROM im_members m JOIN im_conversations c ON c.id = m.conversation_id
      WHERE m.member_type = ? AND m.member_id = ?
      ORDER BY c.last_message_at DESC, c.created_at DESC LIMIT ${size}`,
    [memberType, memberId]);
    return rows.map((row) => ({
      conversation: parseConversation(row),
      member: parseMember({ ...row, conversation_id: row.id, member_type: memberType, member_id: memberId }),
    }));
  }

  async function findDirect(aKey, bKey) {
    const rows = await query(`SELECT c.* FROM im_directs d
      JOIN im_conversations c ON c.id = d.conversation_id
      WHERE d.a_key = ? AND d.b_key = ?`, [aKey, bKey]);
    return parseConversation(rows[0]);
  }

  /// 1v1 会话的幂等创建：先抢占 im_directs 的唯一键，再建会话与成员。
  async function ensureDirect({ aKey, bKey, id, title, members, now = Date.now() }) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [claimed] = await connection.execute(
        'INSERT IGNORE INTO im_directs (a_key, b_key, conversation_id) VALUES (?, ?, ?)',
        [aKey, bKey, id],
      );
      if (claimed.affectedRows === 0) {
        const [rows] = await connection.execute(`SELECT c.* FROM im_directs d
          JOIN im_conversations c ON c.id = d.conversation_id
          WHERE d.a_key = ? AND d.b_key = ?`, [aKey, bKey]);
        await connection.commit();
        return { conversation: parseConversation(rows[0]), created: false };
      }
      await connection.execute(`INSERT INTO im_conversations
        (id, kind, title, owner_id, last_seq, last_message_at, last_preview, member_count, created_at, updated_at)
        VALUES (?, 'direct', ?, NULL, 0, ?, '', ?, ?, ?)`,
      [id, title || '', now, members.length, now, now]);
      for (const member of members) {
        await connection.execute(`INSERT INTO im_members
          (conversation_id, member_type, member_id, role, joined_at) VALUES (?, ?, ?, 'member', ?)`,
        [id, member.type, member.id, now]);
      }
      await connection.commit();
      return {
        conversation: await getConversation(id),
        created: true,
      };
    } catch (error) {
      await connection.rollback().catch(() => {});
      // 并发创建同一会话时，另一方已写入；回读即可。
      if (error.code === 'ER_DUP_ENTRY') {
        return { conversation: await findDirect(aKey, bKey), created: false };
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  async function createGroup({ id, title, ownerId, members, avatarUrl = null, now = Date.now() }) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute(`INSERT INTO im_conversations
        (id, kind, title, avatar_url, owner_id, last_seq, last_message_at, last_preview,
         member_count, created_at, updated_at)
        VALUES (?, 'group', ?, ?, ?, 0, ?, '', ?, ?, ?)`,
      [id, title, avatarUrl, ownerId, now, members.length, now, now]);
      for (const member of members) {
        await connection.execute(`INSERT INTO im_members
          (conversation_id, member_type, member_id, role, joined_at) VALUES (?, ?, ?, ?, ?)`,
        [id, member.type, member.id, member.role || 'member', now]);
      }
      await connection.commit();
      return getConversation(id);
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  /// 追加消息：会话行自增 last_seq 后插消息，保证同一会话内序号严格递增。
  /// client_msg_id 撞唯一键时视为重试，直接返回已存在的那条。
  async function appendMessage({ conversationId, senderType, senderId, kind = 'text',
    body, meta = null, clientMsgId = null, now = Date.now() }) {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      if (clientMsgId) {
        const [existing] = await connection.execute(`SELECT * FROM im_messages
          WHERE conversation_id = ? AND sender_type = ? AND sender_id = ? AND client_msg_id = ?`,
        [conversationId, senderType, senderId, clientMsgId]);
        if (existing[0]) {
          await connection.commit();
          return { message: parseMessage(existing[0]), duplicate: true };
        }
      }
      const [bumped] = await connection.execute(
        'UPDATE im_conversations SET last_seq = last_seq + 1 WHERE id = ?', [conversationId]);
      if (bumped.affectedRows === 0) {
        const error = new Error('conversation not found');
        error.code = 'IM_CONVERSATION_NOT_FOUND';
        throw error;
      }
      const [seqRow] = await connection.execute(
        'SELECT last_seq FROM im_conversations WHERE id = ?', [conversationId]);
      const seq = Number(seqRow[0].last_seq);

      const id = 'im_' + crypto.randomUUID().replaceAll('-', '');
      // 加密消息的 body 是密文信封，不能进预览，否则会在会话列表露出乱码。
      const preview = kind === 'text' ? String(body).slice(0, 60)
        : (kind === 'e2ee' ? '[加密消息]' : `[${kind}]`);
      await connection.execute(`INSERT INTO im_messages
        (id, conversation_id, seq, sender_type, sender_id, kind, body, meta, client_msg_id, state, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?)`,
      [id, conversationId, seq, senderType, senderId, kind, body,
        meta ? JSON.stringify(meta) : null, clientMsgId, now]);
      await connection.execute(`UPDATE im_conversations
        SET last_message_at = ?, last_preview = ?, updated_at = ? WHERE id = ?`,
      [now, preview, now, conversationId]);
      await connection.execute(`UPDATE im_members SET unread_count = unread_count + 1
        WHERE conversation_id = ? AND NOT (member_type = ? AND member_id = ?)`,
      [conversationId, senderType, senderId]);
      await connection.commit();
      return {
        message: {
          id, conversationId, seq, senderType, senderId, kind, body,
          meta: meta || null, clientMsgId, state: 'sent', createdAt: now,
        },
        duplicate: false,
      };
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  async function listMessages(conversationId, { afterSeq = 0, beforeSeq = null, limit = 50 } = {}) {
    const size = Math.max(1, Math.min(100, Number(limit) || 50));
    let rows;
    if (Number(afterSeq) > 0) {
      // 断线补齐：按 seq 升序取这一段。
      rows = await query(`SELECT * FROM im_messages WHERE conversation_id = ? AND seq > ?
          ORDER BY seq ASC LIMIT ${size}`, [conversationId, Number(afterSeq)]);
      return rows.map(parseMessage);
    }
    if (beforeSeq != null) {
      // 向上翻历史：倒序取 N 条后再正序返回。
      rows = await query(`SELECT * FROM im_messages WHERE conversation_id = ? AND seq < ?
          ORDER BY seq DESC LIMIT ${size}`, [conversationId, Number(beforeSeq)]);
      rows.reverse();
      return rows.map(parseMessage);
    }
    // 首次进入会话：服务端直接给最近 N 条，避免客户端从第一条开始拉。
    rows = await query(`SELECT * FROM im_messages WHERE conversation_id = ?
        ORDER BY seq DESC LIMIT ${size}`, [conversationId]);
    rows.reverse();
    return rows.map(parseMessage);
  }

  async function getMessage(conversationId, messageId) {
    const rows = await query('SELECT * FROM im_messages WHERE conversation_id = ? AND id = ?',
      [conversationId, messageId]);
    return parseMessage(rows[0]);
  }

  async function markRead(conversationId, memberType, memberId, seq) {
    await query(`UPDATE im_members
      SET last_read_seq = GREATEST(last_read_seq, ?), unread_count = 0
      WHERE conversation_id = ? AND member_type = ? AND member_id = ?`,
    [Math.max(0, Number(seq) || 0), conversationId, memberType, memberId]);
  }

  async function recallMessage(conversationId, messageId, now = Date.now()) {
    await query(`UPDATE im_messages SET state = 'recalled', body = '', meta = ?
      WHERE conversation_id = ? AND id = ?`,
    [JSON.stringify({ recalledAt: now }), conversationId, messageId]);
    const message = await getMessage(conversationId, messageId);
    if (message) {
      await query('UPDATE im_conversations SET last_preview = ?, updated_at = ? WHERE id = ?',
        ['[消息已撤回]', now, conversationId]);
    }
    return message;
  }

  async function addMember({ conversationId, memberType, memberId, role = 'member', now = Date.now() }) {
    await query(`INSERT IGNORE INTO im_members
      (conversation_id, member_type, member_id, role, joined_at) VALUES (?, ?, ?, ?, ?)`,
    [conversationId, memberType, memberId, role, now]);
    await query(`UPDATE im_conversations SET member_count =
        (SELECT COUNT(*) FROM im_members WHERE conversation_id = ?), updated_at = ? WHERE id = ?`,
    [conversationId, now, conversationId]);
  }

  async function removeMember(conversationId, memberType, memberId, now = Date.now()) {
    await query('DELETE FROM im_members WHERE conversation_id = ? AND member_type = ? AND member_id = ?',
      [conversationId, memberType, memberId]);
    await query(`UPDATE im_conversations SET member_count =
        (SELECT COUNT(*) FROM im_members WHERE conversation_id = ?), updated_at = ? WHERE id = ?`,
    [conversationId, now, conversationId]);
  }

  async function updateMember(conversationId, memberType, memberId, patch) {
    const sets = [];
    const params = [];
    if (patch.activity !== undefined) { sets.push('activity = ?'); params.push(patch.activity); }
    if (patch.turnLimit !== undefined) { sets.push('turn_limit = ?'); params.push(patch.turnLimit); }
    if (patch.mutedUntil !== undefined) { sets.push('muted_until = ?'); params.push(patch.mutedUntil); }
    if (patch.role !== undefined) { sets.push('role = ?'); params.push(patch.role); }
    if (!sets.length) return;
    params.push(conversationId, memberType, memberId);
    await query(`UPDATE im_members SET ${sets.join(', ')}
      WHERE conversation_id = ? AND member_type = ? AND member_id = ?`, params);
  }

  async function updateConversation(id, patch, now = Date.now()) {
    const sets = [];
    const params = [];
    if (patch.title !== undefined) { sets.push('title = ?'); params.push(patch.title); }
    if (patch.avatarUrl !== undefined) { sets.push('avatar_url = ?'); params.push(patch.avatarUrl); }
    if (!sets.length) return;
    sets.push('updated_at = ?');
    params.push(now, id);
    await query(`UPDATE im_conversations SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  async function unreadTotal(memberType, memberId) {
    const rows = await query(`SELECT COALESCE(SUM(unread_count), 0) AS total FROM im_members
      WHERE member_type = ? AND member_id = ?`, [memberType, memberId]);
    return Number(rows[0]?.total) || 0;
  }

  async function getUser(id) {
    const rows = await query('SELECT id, nickname, avatar_initial, status FROM users WHERE id = ?', [id]);
    const row = rows[0];
    if (!row) return null;
    return { id: row.id, nickname: row.nickname, avatarInitial: row.avatar_initial, status: row.status };
  }

  // —— 通讯录 ——

  async function upsertContact({ ownerType, ownerId, peerType, peerId, status, now = Date.now() }) {
    await query(`INSERT INTO im_contacts
      (owner_type, owner_id, peer_type, peer_id, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE status = VALUES(status), updated_at = VALUES(updated_at)`,
    [ownerType, ownerId, peerType, peerId, status, now, now]);
  }

  async function getContact(ownerType, ownerId, peerType, peerId) {
    const rows = await query(`SELECT * FROM im_contacts
      WHERE owner_type = ? AND owner_id = ? AND peer_type = ? AND peer_id = ?`,
    [ownerType, ownerId, peerType, peerId]);
    return rows[0] || null;
  }

  async function listContacts(ownerType, ownerId) {
    const rows = await query(`SELECT * FROM im_contacts
      WHERE owner_type = ? AND owner_id = ? ORDER BY updated_at DESC`, [ownerType, ownerId]);
    return rows.map((row) => ({
      ownerType: row.owner_type, ownerId: row.owner_id, peerType: row.peer_type,
      peerId: row.peer_id, status: row.status, createdAt: Number(row.created_at),
    }));
  }

  async function listIncomingRequests(ownerType, ownerId) {
    const rows = await query(`SELECT * FROM im_contacts
      WHERE peer_type = ? AND peer_id = ? AND status = 'pending' ORDER BY updated_at DESC`,
    [ownerType, ownerId]);
    return rows.map((row) => ({
      peerType: row.owner_type, peerId: row.owner_id, createdAt: Number(row.created_at),
    }));
  }

  async function removeContact(ownerType, ownerId, peerType, peerId) {
    await query(`DELETE FROM im_contacts
      WHERE owner_type = ? AND owner_id = ? AND peer_type = ? AND peer_id = ?`,
    [ownerType, ownerId, peerType, peerId]);
  }

  // —— 端到端加密的设备公钥 ——

  async function upsertDeviceKey({ userId, deviceId, publicKey, algorithm = 'x25519', now = Date.now() }) {
    await query(`INSERT INTO im_device_keys
      (user_id, device_id, public_key, algorithm, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE public_key = VALUES(public_key),
        algorithm = VALUES(algorithm), updated_at = VALUES(updated_at)`,
    [userId, deviceId, publicKey, algorithm, now, now]);
  }

  async function listDeviceKeys(userIds) {
    const ids = [...new Set((userIds || []).filter((id) => typeof id === 'string' && id))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = await query(`SELECT * FROM im_device_keys
      WHERE user_id IN (${placeholders}) ORDER BY updated_at DESC`, ids);
    return rows.map((row) => ({
      userId: row.user_id,
      deviceId: row.device_id,
      publicKey: row.public_key,
      algorithm: row.algorithm,
      updatedAt: Number(row.updated_at),
    }));
  }

  // —— AI 用量 ——

  async function getAgentUsage(elfId, day) {
    const rows = await query('SELECT * FROM im_agent_usage WHERE elf_id = ? AND day = ?', [elfId, day]);
    const row = rows[0];
    return {
      messages: Number(row?.messages) || 0,
      costMicro: Number(row?.cost_micro) || 0,
      proactiveCount: Number(row?.proactive_count) || 0,
    };
  }

  async function bumpAgentUsage(elfId, day, { messages = 0, costMicro = 0, proactive = 0 }) {
    await query(`INSERT INTO im_agent_usage (elf_id, day, messages, cost_micro, proactive_count)
      VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE
      messages = messages + VALUES(messages),
      cost_micro = cost_micro + VALUES(cost_micro),
      proactive_count = proactive_count + VALUES(proactive_count)`,
    [elfId, day, messages, costMicro, proactive]);
  }

  async function findDirectBetween(aKey, bKey) {
    return findDirect(aKey, bKey);
  }

  /// 主动消息的候选：已经和人类建过 1v1 的 AI（只扫 direct 会话，不碰全表）。
  async function listElfDirects(limit = 200) {
    const size = Math.max(1, Math.min(500, Number(limit) || 200));
    const rows = await query(`SELECT c.id AS conversation_id, m.member_id AS elf_id
      FROM im_members m JOIN im_conversations c ON c.id = m.conversation_id
      WHERE c.kind = 'direct' AND m.member_type = 'elf'
      ORDER BY c.last_message_at DESC LIMIT ${size}`);
    return rows.map((row) => ({ conversationId: row.conversation_id, elfId: row.elf_id }));
  }

  return {
    getConversation, getMembership, listMembers, listConversations, findDirect,
    ensureDirect, createGroup, appendMessage, listMessages, getMessage, markRead,
    recallMessage, addMember, removeMember, updateMember, updateConversation,
    unreadTotal, getUser, upsertContact, getContact, listContacts, listIncomingRequests,
    removeContact, getAgentUsage, bumpAgentUsage, findDirectBetween, listElfDirects,
    upsertDeviceKey, listDeviceKeys,
  };
}

module.exports = { createImStore };
