'use strict';

const { createHash, createHmac, randomUUID } = require('node:crypto');

const MEMBER = 'https://member.bilibili.com/arcopen/fn/archive';
const UPLOAD = 'https://openupos.bilivideo.com/video/v2';
const TOKEN = 'https://api.bilibili.com/x/account-oauth2/v1/token';
const SMALL_VIDEO_LIMIT = 100_000_000;
const PART_SIZE = 8 * 1024 * 1024;

class BilibiliApiError extends Error {
  constructor(operation, { status, code } = {}) {
    super(`Bilibili request failed: ${operation}`);
    this.name = 'BilibiliApiError';
    this.operation = operation;
    this.status = status;
    this.code = code;
  }
}

function createBilibiliClient({ clientId, appSecret, fetchImpl = fetch }) {
  if (!clientId || !appSecret) throw new Error('Bilibili credentials are missing');

  async function request(operation, url, options) {
    let response;
    let result;
    try {
      response = await fetchImpl(url, {
        ...options,
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      result = await response.json();
    } catch {
      // Network error URLs can contain authorization or upload credentials.
      throw new BilibiliApiError(operation, { status: response?.status });
    }
    if (!response.ok || result?.code !== 0) {
      throw new BilibiliApiError(operation, {
        status: response.status,
        code: typeof result?.code === 'number' ? result.code : undefined,
      });
    }
    return result.data;
  }

  function signed(operation, path, accessToken, { json, form, query } = {}) {
    const body = json === undefined ? form : JSON.stringify(json);
    const headers = {
      'x-bili-accesskeyid': clientId,
      'x-bili-content-md5': createHash('md5').update(typeof body === 'string' ? body : '').digest('hex'),
      'x-bili-signature-method': 'HMAC-SHA256',
      'x-bili-signature-nonce': randomUUID(),
      'x-bili-signature-version': '2.0',
      'x-bili-timestamp': String(Math.floor(Date.now() / 1000)),
    };
    const canonical = Object.keys(headers).sort().map((key) => `${key}:${headers[key]}`).join('\n');
    headers.Authorization = createHmac('sha256', appSecret).update(canonical).digest('hex');
    headers.Accept = 'application/json';
    headers['Access-Token'] = accessToken;
    if (!form) headers['Content-Type'] = 'application/json';
    const url = new URL(MEMBER + path);
    if (query) url.search = new URLSearchParams(query).toString();
    return request(operation, url, { method: body === undefined ? 'GET' : 'POST', headers, body });
  }

  async function exchangeCode(code) {
    const url = new URL(TOKEN);
    url.search = new URLSearchParams({
      client_id: clientId, client_secret: appSecret, grant_type: 'authorization_code', code,
    }).toString();
    const data = await request('exchange_code', url, { method: 'POST' });
    if (!data?.access_token) throw new BilibiliApiError('exchange_code');
    return data;
  }

  async function uploadVideo(accessToken, video) {
    if (!Buffer.isBuffer(video) || video.length < 12 || video.toString('ascii', 4, 8) !== 'ftyp') {
      throw new TypeError('Bilibili upload requires an MP4 video');
    }
    const small = video.length <= SMALL_VIDEO_LIMIT;
    const data = await signed('init_video', '/video/init', accessToken, {
      json: { name: 'openelf-video.mp4', utype: small ? '1' : '0' },
    });
    const uploadToken = data?.upload_token;
    if (!uploadToken) throw new BilibiliApiError('init_video');
    const partSize = small ? video.length : PART_SIZE;
    for (let offset = 0; offset < video.length; offset += partSize) {
      const url = new URL(UPLOAD + (small ? '/upload' : '/part/upload'));
      url.searchParams.set('upload_token', uploadToken);
      if (!small) url.searchParams.set('part_number', String(offset / partSize + 1));
      await request('upload_video', url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: video.subarray(offset, offset + partSize),
      });
    }
    if (!small) {
      await signed('complete_video', '/video/complete', accessToken, {
        query: { upload_token: uploadToken }, json: {},
      });
    }
    return uploadToken;
  }

  async function uploadCover(accessToken, cover, mime) {
    if (!Buffer.isBuffer(cover) || !cover.length || cover.length > 5_000_000 ||
        !['image/png', 'image/jpeg'].includes(mime)) {
      throw new TypeError('Bilibili cover requires a PNG or JPEG up to 5 MB');
    }
    const form = new FormData();
    form.append('file', new Blob([cover], { type: mime }), mime === 'image/png' ? 'cover.png' : 'cover.jpg');
    const data = await signed('upload_cover', '/cover/upload', accessToken, { form });
    if (!data?.url) throw new BilibiliApiError('upload_cover');
    return data.url;
  }

  async function submitVideo(accessToken, uploadToken, { title, cover, tid, tags, description }) {
    const data = await signed('submit_video', '/add-by-utoken', accessToken, {
      query: { upload_token: uploadToken },
      json: { title, cover, tid, tag: tags.join(','), desc: description, copyright: 1, no_reprint: 0 },
    });
    if (!data?.resource_id) throw new BilibiliApiError('submit_video');
    return data.resource_id;
  }

  return {
    exchangeCode,
    uploadVideo,
    uploadCover,
    submitVideo,
    viewSubmission: (accessToken, resourceId) => signed('view_submission', '/view', accessToken, {
      query: { resource_id: resourceId },
    }),
    listCategories: (accessToken) => signed('list_categories', '/type/list', accessToken),
  };
}

module.exports = { createBilibiliClient, BilibiliApiError };
