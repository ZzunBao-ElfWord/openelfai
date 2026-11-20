'use strict';

const { randomUUID } = require('node:crypto');
const { createBilibiliClient, BilibiliApiError } = require('./bilibili');

const PREFIX = '/api/v1/bilibili';
const SESSION_MS = 15 * 60_000;
const VIDEO_LIMIT = 50 * 1024 * 1024;
const BODY_LIMIT = VIDEO_LIMIT + 5_100_000;
const ARTICLE_IMAGE_LIMIT = 5 * 1024 * 1024;
// 专栏图片上限 5MB，额外留出 multipart 表单与 boundary 开销。
const ARTICLE_BODY_LIMIT = ARTICLE_IMAGE_LIMIT + 700_000;

const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

const articleUrl = (id) => `https://www.bilibili.com/read/cv${id}`;

/// B 站专栏分类结构可能随账号权限变化，做多形态与嵌套解析，只保留可用 id/name。
function normalizeArticleCategories(data) {
  const roots = Array.isArray(data)
    ? data
    : Array.isArray(data?.list)
      ? data.list
      : Array.isArray(data?.categories)
        ? data.categories
        : Array.isArray(data?.data) ? data.data : [];
  const options = new Map();
  const walk = (items, parent, depth) => {
    if (!Array.isArray(items) || depth > 3 || options.size >= 500) return;
    for (const item of items.slice(0, 500)) {
      if (!item || typeof item !== 'object') continue;
      const id = Number(item.id);
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (Number.isSafeInteger(id) && id > 0 && name) {
        options.set(id, parent ? `${parent} · ${name}` : name);
      }
      if (Array.isArray(item.children)) walk(item.children, name || parent, depth + 1);
    }
  };
  walk(roots, '', 0);
  return [...options].map(([id, name]) => ({ id, name }));
}

function detectArticleImageMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes.toString('latin1', 1, 4) === 'PNG') {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function registerBilibiliRoutes(app, { authenticate, clientId, appSecret, fetchImpl }) {
  const client = clientId && appSecret
    ? createBilibiliClient({ clientId, appSecret, fetchImpl })
    : null;
  const sessions = new Map();
  const error = (reply, status, code, message) => reply.code(status).send({ error: { code, message } });
  const prune = () => {
    for (const [id, session] of sessions) {
      if (session.expires <= Date.now() && !session.busy) sessions.delete(id);
    }
  };

  app.get(PREFIX + '/status', async (request) => {
    await authenticate(request);
    return { enabled: Boolean(client) };
  });
  if (!client) return;

  app.post(PREFIX + '/authorize', {
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { user } = await authenticate(request);
    const code = request.body?.code;
    if (typeof code !== 'string' || !code.trim() || code.length > 512) {
      return error(reply, 400, 'BILIBILI_CODE_INVALID', 'B站授权码无效');
    }
    prune();
    if (sessions.size >= 1000) {
      return error(reply, 503, 'BILIBILI_BUSY', '投稿服务繁忙，请稍后重试');
    }
    try {
      const { access_token: accessToken } = await client.exchangeCode(code);
      const categories = await client.listCategories(accessToken);
      const id = randomUUID();
      sessions.set(id, { userId: user.id, accessToken, expires: Date.now() + SESSION_MS });
      reply.header('Cache-Control', 'no-store');
      return { sessionId: id, categories };
    } catch (err) {
      if (!(err instanceof BilibiliApiError)) throw err;
      return error(reply, 502, 'BILIBILI_AUTH_FAILED', 'B站授权或分区查询失败，请重新授权');
    }
  });

  app.post(PREFIX + '/article/authorize', {
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { user } = await authenticate(request);
    const code = request.body?.code;
    if (typeof code !== 'string' || !code.trim() || code.length > 512) {
      return error(reply, 400, 'BILIBILI_CODE_INVALID', 'B站授权码无效');
    }
    prune();
    if (sessions.size >= 1000) {
      return error(reply, 503, 'BILIBILI_BUSY', '投稿服务繁忙，请稍后重试');
    }
    try {
      const { access_token: accessToken } = await client.exchangeCode(code);
      const categories = normalizeArticleCategories(await client.listArticleCategories(accessToken));
      if (!categories.length) {
        return error(reply, 502, 'BILIBILI_CATEGORIES', 'B站专栏分类暂不可用，请确认账号已开通专栏权限');
      }
      const id = randomUUID();
      sessions.set(id, {
        userId: user.id, accessToken, expires: Date.now() + SESSION_MS, kind: 'article',
      });
      reply.header('Cache-Control', 'no-store');
      return { sessionId: id, categories };
    } catch (err) {
      if (!(err instanceof BilibiliApiError)) throw err;
      return error(reply, 502, 'BILIBILI_AUTH_FAILED', 'B站授权或专栏分类查询失败，请重新授权');
    }
  });

  app.post(PREFIX + '/submission-status', {
    config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { user } = await authenticate(request);
    prune();
    const session = sessions.get(request.body?.sessionId);
    if (!session || session.userId !== user.id || session.expires <= Date.now() || !session.resourceId) {
      return error(reply, 403, 'BILIBILI_STATUS_UNAVAILABLE', '请在B站创作中心查看审核状态');
    }
    try {
      const details = await client.viewSubmission(session.accessToken, session.resourceId);
      const status = details?.addit_info?.state_desc;
      return { status: typeof status === 'string' && status ? status : 'B站暂未返回审核状态' };
    } catch (err) {
      if (!(err instanceof BilibiliApiError)) throw err;
      return error(reply, 502, 'BILIBILI_STATUS_FAILED', '暂时无法查询，请稍后重试或前往B站创作中心');
    }
  });

  app.register(async (routes) => {
    routes.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: BODY_LIMIT },
      (request, body, done) => done(null, body));
    routes.post(PREFIX + '/submissions', {
      bodyLimit: BODY_LIMIT,
      config: { rateLimit: { max: 4, timeWindow: '1 minute' } },
      onRequest: async (request, reply) => {
        const { user } = await authenticate(request);
        prune();
        const session = sessions.get(request.headers['x-openelf-bilibili-session']);
        if (!session || session.userId !== user.id || session.expires <= Date.now()) {
          return error(reply, 403, 'BILIBILI_SESSION_EXPIRED', '请重新授权B站账号');
        }
        request.bilibiliSession = session;
      },
    }, async (request, reply) => {
      const session = request.bilibiliSession;
      if (session.resourceId) return { resourceId: session.resourceId, status: 'submitted' };
      if (session.busy || session.submitting) {
        return error(reply, 409, 'BILIBILI_SUBMISSION_PENDING', '请在B站创作中心核对稿件状态');
      }
      session.busy = true;
      try {
        let form;
        try {
          form = await new Response(request.body, {
            headers: { 'Content-Type': request.headers['content-type'] },
          }).formData();
        } catch {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '投稿数据无效');
        }
        const title = form.get('title');
        const tid = Number(form.get('tid'));
        const description = form.get('description');
        const tags = form.get('tags');
        const video = form.get('video');
        const cover = form.get('cover');
        if (typeof title !== 'string' || !title.trim() || [...title].length > 80 ||
            typeof description !== 'string' || [...description].length > 250 ||
            typeof tags !== 'string' || !tags.trim() || [...tags].length > 200 ||
            !Number.isSafeInteger(tid) || tid <= 0 ||
            !(video instanceof Blob) || video.size < 12 || video.size > VIDEO_LIMIT ||
            !(cover instanceof Blob) || !cover.size || cover.size > 5_000_000 ||
            !['image/jpeg', 'image/png'].includes(cover.type)) {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '请检查标题、分区、标签、封面和视频大小');
        }
        const videoBytes = Buffer.from(await video.arrayBuffer());
        if (videoBytes.toString('ascii', 4, 8) !== 'ftyp') {
          return error(reply, 400, 'BILIBILI_VIDEO_INVALID', '请选择有效的 MP4 视频');
        }
        const uploadToken = await client.uploadVideo(session.accessToken, videoBytes);
        const coverUrl = await client.uploadCover(session.accessToken, Buffer.from(await cover.arrayBuffer()), cover.type);
        session.submitting = true;
        session.resourceId = await client.submitVideo(session.accessToken, uploadToken, {
          title: title.trim(), cover: coverUrl, tid, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean),
          description,
        });
        return { resourceId: session.resourceId, status: 'submitted' };
      } catch (err) {
        if (!(err instanceof BilibiliApiError)) throw err;
        if (err.code != null) session.submitting = false;
        return error(reply, 502, session.submitting ? 'BILIBILI_RESULT_UNKNOWN' : 'BILIBILI_SUBMISSION_FAILED', session.submitting
          ? 'B站未返回投稿结果，请先到创作中心核对，避免重复投稿'
          : 'B站投稿失败，请检查授权和稿件信息');
      } finally {
        session.busy = false;
      }
    });
  });

  // 专栏（图文）投稿：图片先上传拿到 URL，再把图文模板拼进正文后提交文章。
  app.register(async (routes) => {
    routes.addContentTypeParser('multipart/form-data', { parseAs: 'buffer', bodyLimit: ARTICLE_BODY_LIMIT },
      (request, body, done) => done(null, body));
    routes.post(PREFIX + '/articles', {
      bodyLimit: ARTICLE_BODY_LIMIT,
      config: { rateLimit: { max: 4, timeWindow: '1 minute' } },
      onRequest: async (request, reply) => {
        const { user } = await authenticate(request);
        prune();
        const session = sessions.get(request.headers['x-openelf-bilibili-session']);
        if (!session || session.userId !== user.id || session.kind !== 'article' ||
            session.expires <= Date.now()) {
          return error(reply, 403, 'BILIBILI_SESSION_EXPIRED', '请重新授权B站账号');
        }
        request.bilibiliSession = session;
      },
    }, async (request, reply) => {
      const session = request.bilibiliSession;
      if (session.articleId) {
        return { articleId: session.articleId, url: articleUrl(session.articleId) };
      }
      if (session.busy || session.articleSubmitting) {
        return error(reply, 409, 'BILIBILI_SUBMISSION_PENDING', '请在B站创作中心核对专栏投稿状态');
      }
      session.busy = true;
      try {
        let form;
        try {
          form = await new Response(request.body, {
            headers: { 'Content-Type': request.headers['content-type'] },
          }).formData();
        } catch {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '投稿数据无效');
        }
        const title = form.get('title');
        const category = Number(form.get('category'));
        const summary = form.get('summary');
        const content = form.get('content');
        const tags = form.get('tags');
        const image = form.get('image');
        if (typeof title !== 'string' || !title.trim() || [...title.trim()].length > 40 ||
            !Number.isSafeInteger(category) || category <= 0 ||
            typeof summary !== 'string' || [...summary.trim()].length < 200 ||
            typeof content !== 'string' || [...content.trim()].length < 200 ||
            (typeof tags === 'string' && [...tags.trim()].length > 200) ||
            !(image instanceof Blob) || !image.size || image.size > ARTICLE_IMAGE_LIMIT) {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '请检查标题、分类、简介、正文和图片');
        }
        const imageBytes = Buffer.from(await image.arrayBuffer());
        const mime = detectArticleImageMime(imageBytes);
        if (!mime) {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '作品图片仅支持 PNG 或 JPEG');
        }
        const imageUrl = await client.uploadArticleImage(session.accessToken, imageBytes, mime);
        const figure = '<figure class="img-box" contenteditable="false">' +
          `<img src="${escapeHtml(imageUrl)}">` +
          `<figcaption class="caption" contenteditable="">${escapeHtml(title.trim())}</figcaption></figure>`;
        const html = `${content.trim()}\n${figure}`;
        if ([...html].length > 40_000) {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '正文过长，请精简后再投稿');
        }
        session.articleSubmitting = true;
        session.articleId = await client.submitArticle(session.accessToken, {
          title: title.trim(), category, summary: summary.trim(), content: html,
          tags: typeof tags === 'string' ? tags.trim() : '', imageUrls: imageUrl,
        });
        return { articleId: session.articleId, url: articleUrl(session.articleId) };
      } catch (err) {
        if (err instanceof TypeError) {
          return error(reply, 400, 'BILIBILI_FORM_INVALID', '请检查标题、分类、简介、正文和图片');
        }
        if (!(err instanceof BilibiliApiError)) throw err;
        if (err.code != null) session.articleSubmitting = false;
        return error(reply, 502, session.articleSubmitting
          ? 'BILIBILI_RESULT_UNKNOWN' : 'BILIBILI_SUBMISSION_FAILED', session.articleSubmitting
          ? 'B站未返回投稿结果，请先到创作中心核对，避免重复投稿'
          : 'B站专栏投稿失败，请检查授权和稿件信息');
      } finally {
        session.busy = false;
      }
    });
  });
}

module.exports = { registerBilibiliRoutes };
