'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const Fastify = require('fastify');

process.env.NODE_ENV = 'test';
for (const name of ['DB_PASSWORD', 'JWT_SECRET', 'SMS_CODE_PEPPER', 'REFRESH_TOKEN_PEPPER']) {
  process.env[name] = 'isolated-test-secret-not-for-deployment';
}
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
  const accountPhones = new Map();
  const duplicate = () => Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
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

  const koko = registerKokoLogin(app, {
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
        let phone;
        let binding;
        return {
          async beginTransaction() {},
          async execute(sql, args) {
            if (sql.includes('INSERT INTO users')) {
              created = args[0];
              phone = args[1];
            } else {
              assert.equal(args[1], created);
              binding = args;
            }
          },
          async commit() {
            if (users.has(binding[0]) || [...accountPhones.values()].includes(phone)) throw duplicate();
            users.set(...binding);
            accountPhones.set(created, phone);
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
        return [id ? [{ id, user_id: id, phone: accountPhones.get(id) }] : []];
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
  assert.throws(() => koko.readTicket(onboardingToken, 'wrong-device'), { code: 'KOKO_ONBOARDING_EXPIRED' });
  const subject = koko.readTicket(onboardingToken, 'device1');
  const insert = async (phone, tx) => {
    const user = { id: 'u_' + crypto.randomBytes(16).toString('hex'), phone };
    await tx.execute('INSERT INTO users', [user.id, phone]);
    return user;
  };
  const phone = '13800000000';
  const [newAccount, retry] = await Promise.all([
    koko.registerPhoneUser(subject, phone, insert),
    koko.registerPhoneUser(subject, phone, insert),
  ]);
  const newId = newAccount.id;
  assert.match(newId, /^u_[a-f0-9]{32}$/);
  assert.equal(retry.id, newId);
  assert.equal(newAccount.phone, phone);
  await assert.rejects(koko.registerPhoneUser('unbound', phone, insert), { code: 'KOKO_PHONE_ALREADY_REGISTERED' });
  await assert.rejects(koko.registerPhoneUser(subject, '13800000001', insert), { code: 'KOKO_BINDING_CONFLICT' });
  assert.equal(users.size, 1);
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

test('SMS onboarding links or creates only after ownership verification and reuses the account on KOKO login', async (t) => {
  const origin = process.env.KOKO_CONNECTED_LOGIN_ORIGIN;
  process.env.KOKO_CONNECTED_LOGIN_ORIGIN = 'https://koko.example';
  t.after(() => {
    if (origin === undefined) delete process.env.KOKO_CONNECTED_LOGIN_ORIGIN;
    else process.env.KOKO_CONNECTED_LOGIN_ORIGIN = origin;
  });
  const buildApp = require('../src/app');
  const config = require('../src/config');
  const { hmacHex } = require('../src/security');
  const { memoryStore } = require('./helpers/payment_memory');
  const user = { id: 'u_original', phone: '13800000123', status: 'active' };
  const createdAt = Date.now();
  const code = '952471';
  let consumed = false;
  let verifiedPhone = user.phone;
  let kokoAccount = 'existing-koko-test';
  const accounts = new Map([[user.phone, user]]);
  const bindings = new Map();
  const subject = () => crypto.createHash('sha256').update(kokoAccount).digest('hex');
  t.mock.method(globalThis, 'fetch', async () => Response.json({ sub: kokoAccount }));
  const app = await buildApp({
    db: {
      async getConnection() {
        let pendingUser;
        let pendingBinding;
        return {
          async beginTransaction() {},
          async execute(sql, args) {
            if (sql.includes('INSERT INTO users')) {
              const [id, phone, nickname, avatar_initial, status, created_at] = args;
              if (accounts.has(phone)) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
              pendingUser = { id, phone, nickname, avatar_initial, status, created_at };
            } else if (sql.includes('INSERT INTO koko_login_bindings')) {
              const [key, id] = args;
              assert.equal(id, pendingUser.id);
              pendingBinding = key;
            } else {
              throw Error('Unexpected transactional SQL: ' + sql);
            }
          },
          async commit() {
            accounts.set(pendingUser.phone, pendingUser);
            bindings.set(pendingBinding, pendingUser);
          },
          async rollback() {},
          release() {},
        };
      },
      async execute(sql, args) {
        if (sql.includes('FROM users u JOIN koko_login_bindings')) {
          const linked = bindings.get(args[0]);
          return [linked ? [linked] : []];
        }
        if (sql.includes('SELECT * FROM sms_codes')) {
          return [consumed ? [] : [{
            id: 42, attempts: 0, created_at: createdAt,
            code_hash: hmacHex(config.smsCodePepper, `${verifiedPhone}:${code}:${createdAt}`),
          }]];
        }
        if (sql.includes('UPDATE sms_codes SET attempts')) return [{ affectedRows: 1 }];
        if (sql.includes('UPDATE sms_codes SET consumed_at')) {
          if (sql.includes('WHERE id')) consumed = true;
          return [{ affectedRows: 1 }];
        }
        if (sql.includes('SELECT * FROM users WHERE phone')) {
          const account = accounts.get(args[0]);
          return [account ? [account] : []];
        }
        if (sql.includes('INSERT INTO koko_login_bindings')) {
          assert.equal(args[1], user.id);
          bindings.set(args[0], user);
          return [{ affectedRows: 1 }];
        }
        if (sql.includes('INSERT INTO refresh_sessions')) return [{ affectedRows: 1 }];
        throw Error('Unexpected SQL: ' + sql);
      },
    },
    paymentStore: memoryStore(), sms: {}, captcha: {}, logger: false,
  });
  t.after(() => app.close());

  const post = (url, payload) => app.inject({ method: 'POST', url, payload });
  const deviceId = 'test-koko-device';
  const authorize = () => post('/api/v1/auth/koko/login', {
    code: 'fresh-code', codeVerifier: 'a'.repeat(43), deviceId,
  });
  const first = await authorize();
  assert.equal(first.statusCode, 200);
  const kokoOnboardingToken = first.json().onboardingToken;
  assert.ok(kokoOnboardingToken);
  const finish = value => post('/api/v1/auth/login-by-code', {
    deviceId, kokoOnboardingToken, kokoMode: 'link', phone: user.phone, code: value,
  });
  assert.equal((await finish('000000')).json().error.code, 'INVALID_CODE');
  assert.equal(bindings.has(subject()), false);
  const result = await finish(code);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().user.id, user.id);
  assert.equal(bindings.get(subject()).id, user.id);
  assert.equal((await authorize()).json().user.id, user.id);
  assert.equal((await finish(code)).json().error.code, 'INVALID_CODE');

  kokoAccount = 'new-koko-test';
  const registration = (await authorize()).json().onboardingToken;
  const register = () => post('/api/v1/auth/login-by-code', {
    deviceId, kokoOnboardingToken: registration, kokoMode: 'create',
    phone: verifiedPhone, code,
  });
  consumed = false;
  const collision = await register();
  assert.equal(collision.statusCode, 409);
  assert.equal(collision.json().error.code, 'KOKO_PHONE_ALREADY_REGISTERED');
  assert.equal(accounts.size, 1);
  assert.equal(bindings.has(subject()), false);

  consumed = false;
  verifiedPhone = '13800000124';
  const created = await register();
  assert.equal(created.statusCode, 200, created.body);
  const newId = created.json().user.id;
  assert.notEqual(newId, user.id);
  assert.equal(created.json().user.phone, verifiedPhone);
  assert.equal((await authorize()).json().user.id, newId);
  assert.equal(accounts.get(user.phone).id, user.id);

});
