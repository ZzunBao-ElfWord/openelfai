'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const CLIENT_ID = 'openelf';
const REDIRECT_URI = 'https://openelfai.com/auth/koko/callback';
const PREFIX = '/api/v1/auth/koko';
const PKCE_VALUE = /^[A-Za-z0-9_-]{43}$/;

function registerKokoLogin(app, { db, authenticate, issueSession, readDeviceId, fail, sessionSecret }) {
  const configuredOrigin = process.env.KOKO_CONNECTED_LOGIN_ORIGIN;
  if (!configuredOrigin) return;
  const clientSecret = process.env.KOKO_CONNECTED_LOGIN_CLIENT_SECRET;
  const origin = new URL(configuredOrigin);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('KOKO_CONNECTED_LOGIN_ORIGIN must be an HTTPS origin');
  }

  async function callKoko(endpoint, fields) {
    let response;
    let result;
    try {
      response = await fetch(new URL('/koko/auth/connected/' + endpoint, origin), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(endpoint === 'token' && clientSecret ? { 'X-Koko-Client-Secret': clientSecret } : {}),
        },
        body: JSON.stringify({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, ...fields }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) result = await response.json();
    } catch (_) {
      throw fail(502, 'KOKO_UNAVAILABLE', '暂时无法连接 KOKO 空空，请稍后重试');
    }
    if (!response.ok) {
      if (endpoint === 'token' && [400, 401, 403, 409, 410, 422].includes(response.status)) {
        throw fail(400, 'KOKO_CODE_REJECTED', 'KOKO 授权无法兑换，请重新授权');
      }
      throw fail(502, 'KOKO_UNAVAILABLE', 'KOKO 空空暂时无法授权');
    }
    return result;
  }

  const options = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };
  app.post(PREFIX + '/start', options, async (request, reply) => {
    const { state, codeChallenge } = request.body || {};
    if (typeof state !== 'string' || !PKCE_VALUE.test(state) ||
        typeof codeChallenge !== 'string' || !PKCE_VALUE.test(codeChallenge)) {
      throw fail(400, 'INVALID_KOKO_REQUEST', 'KOKO 授权参数无效');
    }
    const requestPhone = request.body.requestPhone === true;
    if (requestPhone && !clientSecret) {
      throw fail(409, 'KOKO_PHONE_UNAVAILABLE', '请填写手机号并使用短信验证');
    }
    const result = await callKoko('requests', {
      state, code_challenge: codeChallenge, ...(requestPhone ? { request_phone: true } : {}),
    });
    let url;
    try {
      url = new URL(result?.authorization_url);
    } catch (_) {
      throw fail(502, 'KOKO_UNAVAILABLE', 'KOKO 返回的授权地址无效');
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw fail(502, 'KOKO_UNAVAILABLE', 'KOKO 返回的授权地址无效');
    }
    return reply.header('Cache-Control', 'no-store').send({ authorizationUrl: url.href });
  });

  async function redeem(request) {
    const { code, codeVerifier } = request.body || {};
    if (typeof code !== 'string' || !code || code.length > 1024 ||
        typeof codeVerifier !== 'string' || !PKCE_VALUE.test(codeVerifier)) {
      throw fail(400, 'INVALID_KOKO_REQUEST', 'KOKO 授权参数无效');
    }
    const result = await callKoko('token', { code, code_verifier: codeVerifier });
    if (typeof result?.sub !== 'string' || !result.sub || result.sub.length > 512) {
      throw fail(502, 'KOKO_UNAVAILABLE', 'KOKO 返回的账号标识无效');
    }
    return {
      subject: crypto.createHash('sha256').update(result.sub).digest('hex'),
      phone: result.phone_number_verified === true && typeof result.phone_number === 'string' &&
        /^\+861\d{10}$/.test(result.phone_number)
        ? result.phone_number.slice(3) : null,
    };
  }

  async function findUser(subject) {
    const [rows] = await db.execute(
      `SELECT u.* FROM users u JOIN koko_login_bindings k ON k.user_id = u.id
       WHERE k.subject = ? AND u.status = 'active'`,
      [subject],
    );
    return rows[0];
  }

  function readTicket(ticket, deviceId) {
    try {
      const claims = jwt.verify(ticket, sessionSecret, {
        algorithms: ['HS256'], audience: 'openelf-koko-onboarding',
      });
      if (claims.deviceId === deviceId && /^[a-f0-9]{64}$/.test(claims.sub)) return claims.sub;
    } catch (_) {}
    throw fail(400, 'KOKO_ONBOARDING_EXPIRED', 'KOKO 授权已失效，请重新授权');
  }

  async function findOrCreateKokoUser(subject) {
    const existing = await findUser(subject);
    if (existing) return existing;

    const now = new Date().toISOString();
    const user = {
      id: 'u_' + crypto.randomUUID().replace(/-/g, ''),
      // The legacy users table requires a unique, non-null phone value.
      phone: 'koko_' + crypto.randomBytes(7).toString('hex'),
      nickname: '用户' + crypto.randomBytes(2).toString('hex'),
      avatar_initial: '用',
      status: 'active',
      created_at: now,
      last_login_at: now,
    };
    const tx = await db.getConnection();
    try {
      await tx.beginTransaction();
      await tx.execute(
        `INSERT INTO users (id, phone, nickname, avatar_initial, status, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [user.id, user.phone, user.nickname, user.avatar_initial, user.status, now, now],
      );
      await tx.execute('INSERT INTO koko_login_bindings (subject, user_id) VALUES (?, ?)', [subject, user.id]);
      await tx.commit();
      return user;
    } catch (error) {
      await tx.rollback();
      if (error.code !== 'ER_DUP_ENTRY') throw error;
    } finally {
      tx.release();
    }
    const winner = await findUser(subject);
    if (winner) return winner;
    throw fail(409, 'KOKO_REGISTRATION_CONFLICT', '暂时无法创建 OpenElf 账号，请重新授权');
  }

  app.post(PREFIX + '/login', options, async (request, reply) => {
    const deviceId = readDeviceId(request.body);
    const { subject } = await redeem(request);
    const user = await findUser(subject);
    reply.header('Cache-Control', 'no-store');
    if (user) return reply.send(await issueSession(user, deviceId, request));
    const onboardingToken = jwt.sign({ sub: subject, deviceId }, sessionSecret, {
      algorithm: 'HS256', audience: 'openelf-koko-onboarding', expiresIn: '10m',
    });
    return reply.send({ onboardingToken, canRequestPhone: Boolean(clientSecret) });
  });

  app.post(PREFIX + '/create', options, async (request, reply) => {
    const deviceId = readDeviceId(request.body);
    const subject = readTicket(request.body?.onboardingToken, deviceId);
    const user = await findOrCreateKokoUser(subject);
    return reply.header('Cache-Control', 'no-store').send(await issueSession(user, deviceId, request));
  });

  app.post(PREFIX + '/phone', options, async (request, reply) => {
    const deviceId = readDeviceId(request.body);
    const expected = readTicket(request.body?.onboardingToken, deviceId);
    if (!clientSecret) throw fail(409, 'KOKO_PHONE_UNAVAILABLE', '请手动输入手机号并验证');
    const { subject, phone } = await redeem(request);
    if (subject !== expected) throw fail(409, 'KOKO_ACCOUNT_CHANGED', 'KOKO 账号已切换，请重新授权');
    return reply.header('Cache-Control', 'no-store').send({ phone });
  });

  async function bindUser(subject, user) {
    try {
      const [result] = await db.execute(
        `INSERT INTO koko_login_bindings (subject, user_id)
         SELECT ?, id FROM users WHERE id = ? AND status = 'active'`,
        [subject, user.id],
      );
      if (!result.affectedRows) {
        throw fail(409, 'KOKO_ACCOUNT_CHANGED', 'Openelf 账号已不可用');
      }
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      const [rows] = await db.execute(
        'SELECT user_id FROM koko_login_bindings WHERE subject = ?', [subject],
      );
      if (rows[0]?.user_id !== user.id) {
        throw fail(409, 'KOKO_BINDING_CONFLICT', 'KOKO 空空账号或当前 Openelf 账号已绑定其他账号');
      }
    }
  }

  app.get(PREFIX + '/status', options, async (request, reply) => {
    const { user } = await authenticate(request);
    const [rows] = await db.execute(
      'SELECT 1 FROM koko_login_bindings WHERE user_id = ? LIMIT 1',
      [user.id],
    );
    return reply.header('Cache-Control', 'no-store').send({ linked: rows.length > 0 });
  });

  app.post(PREFIX + '/bind', options, async (request, reply) => {
    const { user } = await authenticate(request);
    if (request.body?.userId !== user.id) {
      throw fail(409, 'KOKO_ACCOUNT_CHANGED', 'OpenElf 登录账号已切换，请重新授权');
    }
    const { subject } = await redeem(request);
    await bindUser(subject, user);
    return reply.header('Cache-Control', 'no-store').send({ linked: true });
  });

  return { readTicket, bindUser };
}

module.exports = { registerKokoLogin };
