'use strict';

const { WebSocketServer } = require('ws');

/// 单进程实时通道：userId → 该用户的所有在线连接。
/// 写操作仍走 HTTP，这里只负责把「有新消息」推给在线成员；
/// 多实例部署时把 sendToUsers 换成 Redis pub/sub 即可，其余代码不用改。
function createImHub({ authenticateToken, store, logger = null }) {
  const online = new Map();
  let wss = null;
  let heartbeat = null;
  const memberCache = new Map();

  function socketsOf(userId) {
    return online.get(userId) || null;
  }

  function send(socket, payload) {
    if (socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(payload));
    } catch (error) {
      logger?.warn?.({ err: error }, 'im ws send failed');
    }
  }

  function sendToUsers(userIds, payload) {
    for (const userId of userIds) {
      const sockets = socketsOf(userId);
      if (!sockets) continue;
      for (const socket of sockets) send(socket, payload);
    }
  }

  /// 会话成员里有 socket 的只有人类，AI 没有连接，跳过即可。
  async function conversationUserIds(conversationId) {
    const cached = memberCache.get(conversationId);
    if (cached && cached.expiresAt > Date.now()) return cached.ids;
    const members = await store.listMembers(conversationId);
    const ids = members.filter((m) => m.memberType === 'user').map((m) => m.memberId);
    memberCache.set(conversationId, { ids, expiresAt: Date.now() + 10000 });
    return ids;
  }

  async function broadcastConversation(conversationId, payload, { exceptUserId = null } = {}) {
    const ids = await conversationUserIds(conversationId);
    if (process.env.IM_DEBUG === '1') {
      logger?.info?.({ conversationId, ids, online: [...online.keys()] }, 'im broadcast');
    }
    sendToUsers(exceptUserId ? ids.filter((id) => id !== exceptUserId) : ids, payload);
  }

  function invalidateMembers(conversationId) {
    memberCache.delete(conversationId);
  }

  function register(userId, socket) {
    if (!online.has(userId)) online.set(userId, new Set());
    online.get(userId).add(socket);
  }

  function unregister(userId, socket) {
    const sockets = online.get(userId);
    if (!sockets) return;
    sockets.delete(socket);
    if (!sockets.size) online.delete(userId);
  }

  function attach(server) {
    if (wss) return;
    wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(request.url, 'http://localhost').pathname;
      } catch (_) {
        return;
      }
      if (pathname !== '/api/v1/im/ws') return;
      wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws));
    });

    wss.on('connection', (socket) => {
      let userId = null;
      let authed = false;
      let alive = true;
      socket.isAlive = true;

      const authTimer = setTimeout(() => {
        if (!authed) socket.close(4401, 'auth timeout');
      }, 5000);
      authTimer.unref?.();

      socket.on('pong', () => { alive = true; socket.isAlive = true; });

      socket.on('message', async (raw) => {
        if (raw.length > 8192) {
          socket.close(4409, 'frame too large');
          return;
        }
        let frame;
        try {
          frame = JSON.parse(String(raw));
        } catch (_) {
          send(socket, { type: 'error', code: 'INVALID_FRAME' });
          return;
        }
        if (!authed) {
          if (frame?.type !== 'auth' || typeof frame?.token !== 'string') {
            socket.close(4401, 'auth required');
            return;
          }
          let user;
          try {
            user = await authenticateToken(frame.token);
          } catch (_) {
            socket.close(4401, 'invalid token');
            return;
          }
          authed = true;
          userId = user.id;
          clearTimeout(authTimer);
          register(userId, socket);
          send(socket, { type: 'ready', userId, at: Date.now() });
          return;
        }
        alive = true;
        socket.isAlive = true;
        try {
          if (frame?.type === 'ping') {
            send(socket, { type: 'pong', at: Date.now() });
          } else if (frame?.type === 'read' && typeof frame?.conversationId === 'string') {
            await store.markRead(frame.conversationId, 'user', userId, frame.seq);
            await broadcastConversation(frame.conversationId,
              { type: 'read.sync', conversationId: frame.conversationId, userId, seq: Number(frame.seq) || 0 },
              { exceptUserId: userId });
          } else if (frame?.type === 'typing' && typeof frame?.conversationId === 'string') {
            await broadcastConversation(frame.conversationId,
              { type: 'typing', conversationId: frame.conversationId, userId },
              { exceptUserId: userId });
          }
        } catch (error) {
          logger?.warn?.({ err: error }, 'im ws frame failed');
        }
      });

      socket.on('close', () => {
        clearTimeout(authTimer);
        if (userId) unregister(userId, socket);
      });
      socket.on('error', () => {
        clearTimeout(authTimer);
        if (userId) unregister(userId, socket);
      });
    });

    heartbeat = setInterval(() => {
      for (const socket of wss.clients) {
        if (socket.isAlive === false) {
          socket.terminate();
          continue;
        }
        socket.isAlive = false;
        try { socket.ping(); } catch (_) { socket.terminate(); }
      }
    }, 30000);
    heartbeat.unref?.();
  }

  function close() {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    if (wss) {
      for (const socket of wss.clients) {
        try { socket.close(1001, 'server closing'); } catch (_) { /* ignore */ }
      }
      wss.close();
      wss = null;
    }
    online.clear();
    memberCache.clear();
  }

  return {
    attach, close, sendToUsers, broadcastConversation, invalidateMembers,
    onlineCount: () => [...online.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

module.exports = { createImHub };
