'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const Fastify = require('fastify');

const { registerBilibiliRoutes } = require('../src/bilibili_routes');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function authenticate(request) {
  if (String(request.headers.authorization || '') !== 'Bearer ok') {
    const error = new Error('请先登录');
    error.statusCode = 401;
    throw error;
  }
  return { user: { id: 'u1' } };
}

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    async json() {
      return data;
    },
  };
}

async function buildApp() {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, options });
    if (path === '/x/account-oauth2/v1/token') {
      return jsonResponse({ code: 0, data: { access_token: 'token-secret' } });
    }
    if (path === '/arcopen/fn/article/categories') {
      // 使用嵌套结构，覆盖路由层的健壮解析。
      return jsonResponse({ code: 0, data: { list: [{ id: '31', name: '科技', children: [] }] } });
    }
    if (path === '/arcopen/fn/article/upload/image') {
      assert.match(options.headers['Content-Type'], /^multipart\/form-data; boundary=/);
      assert.equal(options.headers['x-bili-content-md5'],
        createHash('md5').update(options.body).digest('hex'));
      return jsonResponse({ code: 0, data: { url: 'https://i0.hdslb.com/bfs/article/card.png' } });
    }
    if (path === '/arcopen/fn/article/add') {
      assert.match(options.headers['Content-Type'], /^multipart\/form-data; boundary=/);
      assert.equal(options.headers['x-bili-content-md5'],
        createHash('md5').update(options.body).digest('hex'));
      const body = options.body.toString('utf8');
      assert.match(body, /name="title"/);
      assert.match(body, /name="template_id"\r\n\r\n5/);
      assert.match(body, /class="img-box"/);
      assert.match(body, /card\.png/);
      return jsonResponse({ code: 0, data: { id: 987654 } });
    }
    throw new Error(`unexpected url: ${path}`);
  };
  const app = Fastify({ logger: false });
  registerBilibiliRoutes(app, {
    authenticate,
    clientId: 'client-id',
    appSecret: 'app-secret',
    fetchImpl,
  });
  await app.ready();
  return { app, calls };
}

async function multipart(fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Blob) form.append(key, value, 'card.png');
    else form.append(key, String(value));
  }
  const request = new Request('http://localhost/', { method: 'POST', body: form });
  return {
    payload: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get('content-type'),
  };
}

async function authorize(app) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/bilibili/article/authorize',
    headers: { authorization: 'Bearer ok' },
    payload: { code: 'oauth-code' },
  });
}

async function submit(app, sessionId, overrides = {}) {
  const { payload, contentType } = await multipart({
    title: '专栏测试标题',
    category: '31',
    summary: '简'.repeat(200),
    content: '正'.repeat(200),
    tags: 'AI,OpenElf',
    image: new Blob([PNG], { type: 'image/png' }),
    ...overrides,
  });
  return app.inject({
    method: 'POST',
    url: '/api/v1/bilibili/articles',
    headers: {
      authorization: 'Bearer ok',
      'content-type': contentType,
      'x-openelf-bilibili-session': sessionId,
    },
    payload,
  });
}

test('专栏授权后提交图文并返回文章链接', async () => {
  const { app, calls } = await buildApp();
  try {
    const auth = await authorize(app);
    assert.equal(auth.statusCode, 200);
    const session = auth.json();
    assert.equal(typeof session.sessionId, 'string');
    assert.deepEqual(session.categories, [{ id: 31, name: '科技' }]);

    const res = await submit(app, session.sessionId);
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.articleId, '987654');
    assert.equal(body.url, 'https://www.bilibili.com/read/cv987654');
    assert.equal(JSON.stringify(body).includes('token-secret'), false);
    assert.ok(calls.some((call) => call.path === '/arcopen/fn/article/upload/image'));
    assert.ok(calls.some((call) => call.path === '/arcopen/fn/article/add'));
  } finally {
    await app.close();
  }
});

test('会话失效时拒绝专栏投稿', async () => {
  const { app } = await buildApp();
  try {
    const res = await submit(app, 'missing-session');
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().error.code, 'BILIBILI_SESSION_EXPIRED');
  } finally {
    await app.close();
  }
});

test('简介不足 200 字时不调用 B 站接口', async () => {
  const { app, calls } = await buildApp();
  try {
    const session = (await authorize(app)).json();
    const uploads = calls.filter((call) => call.path === '/arcopen/fn/article/upload/image').length;
    const res = await submit(app, session.sessionId, { summary: '太短' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'BILIBILI_FORM_INVALID');
    assert.equal(calls.filter((call) => call.path === '/arcopen/fn/article/upload/image').length, uploads);
    assert.equal(calls.filter((call) => call.path === '/arcopen/fn/article/add').length, 0);
  } finally {
    await app.close();
  }
});
