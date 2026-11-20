'use strict';

const { decrypt, keyHint } = require('./secret');
const { getDefaultKeyRow } = require('./user_keys');

// 后台厂商密钥优先；未配置或解密失败时回退到 Node 环境变量，保证本地与旧部署仍可用。
const VENDOR_ENV_KEYS = {
  volcengine: ['ARK_API_KEY', 'VOLCENGINE_API_KEY'],
  openai: ['OPENAI_API_KEY'],
};
const KEY_CACHE_MS = 60_000;
const MAX_IMAGE_INPUTS = 10;
const MAX_IMAGE_INPUT_CHARS = 28_000_000;
const keyCache = new Map();

function imageError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function vendorCacheKey(vendor) {
  return String(vendor || '');
}

async function resolveVendorKey(db, vendor, { logger } = {}) {
  const cacheKey = vendorCacheKey(vendor);
  const cached = keyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.key;

  let key = '';
  try {
    const [rows] = await db.execute(
      "SELECT key_cipher FROM platform_vendor_credentials WHERE vendor = ? AND status = 'active' LIMIT 1",
      [vendor],
    );
    if (rows.length && rows[0].key_cipher) {
      try {
        key = decrypt(rows[0].key_cipher);
      } catch (error) {
        logger?.warn?.({ vendor, err: error }, 'vendor key decrypt failed');
      }
    }
  } catch (error) {
    // 老库可能还没有厂商密钥表，继续走环境变量。
    logger?.warn?.({ vendor, err: error }, 'read vendor credential failed');
  }

  if (!key) {
    for (const name of VENDOR_ENV_KEYS[vendor] || []) {
      const value = String(process.env[name] || '').trim();
      if (value) {
        key = value;
        break;
      }
    }
  }

  if (!key) throw imageError(503, 'vendor_key_missing', `厂商 ${vendor} 未配置密钥`);
  logger?.info?.({ vendor, key: keyHint(key) }, 'vendor key resolved');
  keyCache.set(cacheKey, { key, expiresAt: Date.now() + KEY_CACHE_MS });
  return key;
}

function readImageInput(image) {
  if (image === undefined || image === null) return undefined;
  if (typeof image === 'string') {
    if (image.length > MAX_IMAGE_INPUT_CHARS) throw imageError(400, 'image_too_large', '输入图片过大');
    return image;
  }
  if (Array.isArray(image)) {
    if (image.length === 0 || image.length > MAX_IMAGE_INPUTS) {
      throw imageError(400, 'bad_image', `image 最多 ${MAX_IMAGE_INPUTS} 张`);
    }
    for (const item of image) {
      if (typeof item !== 'string' || item.length > MAX_IMAGE_INPUT_CHARS) {
        throw imageError(400, 'bad_image', 'image 必须是图片 URL 或 base64 字符串');
      }
    }
    return image;
  }
  throw imageError(400, 'bad_image', 'image 必须是字符串或字符串数组');
}

async function verifyVendorSecrets(db, { logger } = {}) {
  try {
    const [rows] = await db.execute(
      "SELECT vendor, key_cipher FROM platform_vendor_credentials WHERE status = 'active' LIMIT 1",
    );
    if (!rows.length || !rows[0].key_cipher) return;
    try {
      decrypt(rows[0].key_cipher);
    } catch (error) {
      logger?.warn?.(
        { vendor: rows[0].vendor, err: error },
        'PLATFORM_SECRETS_KEY 与后台 SECRETS_KEY 不一致，图片服务将回退到环境变量密钥',
      );
    }
  } catch (_) {
    // 厂商密钥表尚未创建时忽略，首次保存后由请求链路处理。
  }
}

function createImageService({ db, billing, upstream, logger } = {}) {
  async function resolveModel(model) {
    const now = Date.now();
    const [rows] = await db.execute(
      `SELECT c.model_id, c.kind, c.status, p.image_micro_per_call, p.markup_bp
       FROM platform_model_catalog c
       LEFT JOIN platform_model_price p ON p.model_id = c.model_id
         AND p.effective_from = (
           SELECT MAX(p2.effective_from) FROM platform_model_price p2
           WHERE p2.model_id = c.model_id AND p2.effective_from <= ?
         )
       WHERE c.model_id = ? AND c.kind = 'image' AND c.status = 'active'
       LIMIT 1`,
      [now, model],
    );
    const row = rows[0];
    if (!row) throw imageError(404, 'model_not_found', '图片模型不存在或已停用');
    if (!Number(row.image_micro_per_call)) {
      throw imageError(503, 'model_price_missing', '图片模型未配置按张价格');
    }
    return {
      modelId: row.model_id,
      price: {
        image_micro_per_call: Number(row.image_micro_per_call),
        markup_bp: Number(row.markup_bp) || 1150,
      },
    };
  }

  async function resolveRefineModel() {
    const preferred = String(process.env.CHARACTER_REFINE_MODEL || '').trim();
    const [rows] = await db.execute(
      "SELECT model_id FROM platform_model_catalog WHERE kind = 'image' AND status = 'active' ORDER BY model_id ASC",
    );
    const ids = rows.map((row) => row.model_id);
    if (preferred && ids.includes(preferred)) return preferred;
    return ids[0] || null;
  }

  async function generate({ key, body = {}, source = 'external' }) {
    const model = String(body.model || '').trim();
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!model) throw imageError(400, 'bad_request', 'model 不能为空');
    if (!prompt) throw imageError(400, 'bad_request', 'prompt 不能为空');
    if (body.n !== undefined && Number(body.n) !== 1) {
      throw imageError(400, 'bad_n', '当前图片模型仅支持 n=1');
    }
    const size = body.size === undefined ? undefined : String(body.size).trim();
    if (size && !/^(\d{2,4}x\d{2,4}|[124]K)$/.test(size)) {
      throw imageError(400, 'bad_size', 'size 只支持 1K/2K/4K 或 WxH');
    }
    const image = readImageInput(body.image);
    const responseFormat = body.response_format === 'b64_json' ? 'b64_json' : 'url';
    const seed = Number.isSafeInteger(body.seed) && body.seed >= 0 ? body.seed : null;

    const resolved = await resolveModel(model);
    const userId = key.user_id;
    const keyId = key.id;
    const start = Date.now();

    const preauth = await billing.preauth({
      userId, keyId, model,
      kind: 'image', images: 1,
      price: resolved.price, markupBp: resolved.price.markup_bp,
    });

    try {
      const payload = await upstream.generate({
        model, prompt, image, size, responseFormat, seed,
      });
      const images = Array.isArray(payload?.data) ? payload.data.length : 0;
      if (!images) {
        throw imageError(502, 'empty_image', '上游没有返回图片');
      }
      const settled = await billing.settle({
        userId, requestId: preauth.requestId, keyId,
        promptTokens: 0, completionTokens: 0,
        resolvedModel: model,
        latencyMs: Date.now() - start,
        kind: 'image', images, source,
        price: resolved.price, markupBp: resolved.price.markup_bp,
      });
      return {
        payload,
        requestId: preauth.requestId,
        imageCount: images,
        costMicro: settled.actualCost,
        priceMicro: settled.actualPrice,
      };
    } catch (error) {
      await billing.release({ userId, requestId: preauth.requestId });
      throw error;
    }
  }

  // 精修等内部场景：使用用户默认 OpenElf Key，与对外接口走同一套计费。
  async function generateForUser({ userId, body = {}, source = 'internal' }) {
    const key = await getDefaultKeyRow(db, userId);
    if (!key || key.revoked_at) {
      throw imageError(403, 'no_api_key', '用户没有可用的 API Key');
    }
    return generate({ key, body, source });
  }

  return { resolveModel, resolveRefineModel, generate, generateForUser };
}

module.exports = { createImageService, resolveVendorKey, verifyVendorSecrets, imageError };
