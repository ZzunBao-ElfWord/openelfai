'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const Fastify = require('fastify');
const { registerKokoLogin } = require('../src/koko_login');

test('KOKO authorization binds only to an authenticated Openelf user and logs into the same account', async (t) => {
  const previousOrigin = process.env.KOKO_CONNECTED_LOGIN_ORIGIN;
  const previousSecret = process.env.KOKO_CONNECTED_LOGIN_CLIENT_SECRET;
  process.env.KOKO_CONNECTED_LOGIN_ORIGIN = 'https://koko.example';
  process.env.KOKO_CONNECTED_LOGIN_CLIENT_SECRET = 'test-server-credential';
  t.after(() => {
    if (previousOrigin === undefined) delete process.env.KOKO_CONNECTED_LOGIN_ORIGIN;
    else process.env.KOKO_CONNECTED_LOGIN_ORIGIN = previousOrigin;
    if (previousSecret === undefined) delete process.env.KOKO_CONNECTED_LOGIN_CLIENT_SECRET;
    else process.env.KOKO_CONNECTED_LOGIN_CLIENT_SECRET = previousSecret;
  });
  const app = Fastify();
  t.after(() => app.close());
  const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
  const users = new Map();
  const redeemed = new Set();
  const verifier = 'a'.repeat(43);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(url.origin, 'https://koko.example');
    assert.equal(body.client_id, 'openelf');
    assert.equal(body.redirect_uri, 'https://openelfai.com/auth/koko/callback');
    if (url.pathname.endsWith('/requests')) {
      assert.equal(body.state, verifier);
      assert.equal(body.code_challenge, verifier);
      return Response.json({ authorization_url: 'https://koko.example/authorize' });
    }
    assert.equal(url.pathname, '/koko/auth/connected/token');
    assert.equal(options.headers['X-Koko-Client-Secret'], 'test-server-credential');
    if (body.code_verifier !== verifier || redeemed.has(body.code)) {
      return Response.json({}, { status: 400 });
    }
    redeemed.add(body.code);
    return Response.json({
      sub: body.code.startsWith('new-') ? 'new-koko-user' : 'koko-user',
      ...(body.code === 'new-phone' ? { phone_number: '+8613800000000', phone_number_verified: true } : {}),
    });
  });

  registerKokoLogin(app, {
    fail,
    sessionSecret: 'test-openelf-session-secret',
    readDeviceId: body => body.deviceId,
    issueSession: (user, deviceId) => ({ userId: user.id, deviceId }),
    authenticate: async request => {
      if (!request.headers.authorization) throw fail(401, 'UNAUTHORIZED', '请先登录');
      return { user: { id: request.headers.authorization } };
    },
    db: {
      async getConnection() {
        let created;
        let binding;
        return {
          async beginTransaction() {},
          async execute(sql, args) {
            if (sql.includes('INSERT INTO users')) {
              created = args[0];
              assert.match(args[1], /^koko_[a-f0-9]{14}$/);
            } else {
              assert.equal(args[1], created);
              binding = args;
            }
          },
          async commit() {
            if (users.has(binding[0])) {
              throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
            }
            users.set(...binding);
          },
          async rollback() {},
          release() {},
        };
      },
      async execute(sql, [subject, userId]) {
        if (sql.startsWith('INSERT')) {
          if (users.has(subject)) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
          users.set(subject, userId);
          return [{ affectedRows: 1 }];
        }
        if (sql.startsWith('SELECT 1')) return [[...users.values()].filter(id => id === subject)];
        const id = users.get(subject);
        return [id ? [{ id, user_id: id }] : []];
      },
    },
  });

  const post = (route, payload, authorization) => app.inject({
    method: 'POST',
    url: '/api/v1/auth/koko/' + route,
    payload,
    headers: authorization ? { authorization } : {},
  });
  const status = authorization => app.inject({
    method: 'GET', url: '/api/v1/auth/koko/status',
    headers: authorization ? { authorization } : {},
  });
  assert.equal((await status()).statusCode, 401);
  assert.deepEqual((await status('openelf-owner')).json(), { linked: false });

  const attempt = code => ({ code, codeVerifier: verifier, deviceId: 'device1' });

  const start = await post('start', { state: verifier, codeChallenge: verifier });
  assert.equal(start.statusCode, 200);
  assert.equal(start.json().authorizationUrl, 'https://koko.example/authorize');
  assert.equal((await post('start', { state: 'invalid' })).statusCode, 400);
  const first = await post('login', attempt('new-first'));
  assert.equal(first.statusCode, 200);
  const { onboardingToken, canRequestPhone } = first.json();
  assert.equal(canRequestPhone, true);
  assert.equal(users.size, 0);
  const onboarding = { onboardingToken, deviceId: 'device1' };
  const hint = await post('phone', { ...onboarding, ...attempt('new-phone') });
  assert.deepEqual(hint.json(), { phone: '13800000000' });
  assert.equal((await post('phone', { ...onboarding, ...attempt('different-account') })).json().code,
    'KOKO_ACCOUNT_CHANGED');
  assert.equal((await post('create', { ...onboarding, deviceId: 'wrong-device' })).statusCode, 400);
  const newLogins = await Promise.all([post('create', onboarding), post('create', onboarding)]);
  for (const response of newLogins) assert.equal(response.statusCode, 200);
  const newId = newLogins[0].json().userId;
  assert.match(newId, /^u_[a-f0-9]{32}$/);
  assert.equal(newLogins[1].json().userId, newId);
  assert.equal((await post('login', attempt('new-returning'))).json().userId, newId);

  const link = { ...attempt('bind'), userId: 'openelf-owner' };
  assert.equal((await post('bind', link)).statusCode, 401);
  assert.equal((await post('bind', link, 'other')).json().code, 'KOKO_ACCOUNT_CHANGED');
  assert.equal((await post('bind', link, 'openelf-owner')).statusCode, 200);
  assert.deepEqual((await status('openelf-owner')).json(), { linked: true });
  assert.equal((await post('bind', { ...attempt('conflict'), userId: 'other' }, 'other')).json().code,
    'KOKO_BINDING_CONFLICT');

  assert.equal((await post('login', { ...attempt('login'), codeVerifier: 'b'.repeat(43) })).json().code,
    'KOKO_CODE_REJECTED');
  const login = await post('login', attempt('login'));
  assert.equal(login.statusCode, 200);
  assert.deepEqual(login.json(), { userId: 'openelf-owner', deviceId: 'device1' });
  assert.equal((await post('login', attempt('login'))).json().code, 'KOKO_CODE_REJECTED');
});
