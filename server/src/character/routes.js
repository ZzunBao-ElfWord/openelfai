'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

const parts = require('./parts');
const render = require('./render');
const { createCharacterStore } = require('./store');
const { refineCharacter, buildRefinePrompt, buildPortraitPrompt } = require('./refine');
const modelBudget = require('./model_budget');
const { prepareAndMint, META_FILE_RE } = require('./mint');
const { createLinkspriteClient } = require('./linksprite');

const ASSET_FILE_RE = /^(char_[a-f0-9]{64}(_thumb)?\.(png|jpg|webp)|batch_[a-f0-9]{32}_sheet\.png)$/;
const ASSET_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function fail(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function readTraits(input) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw fail(400, 'INVALID_TRAITS', 'traits 必须是 {slot: partId} 对象');
  }
  const result = {};
  for (const slot of parts.SLOT_ORDER) {
    if (input[slot] === undefined) continue;
    const id = String(input[slot]);
    if (!parts.getTrait(slot, id)) {
      throw fail(400, 'INVALID_TRAITS', `配件 ${id} 不属于 ${slot}`);
    }
    result[slot] = id;
  }
  return result;
}

function readSeed(input) {
  if (input === undefined || input === null) return undefined;
  const seed = Number(input);
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw fail(400, 'INVALID_SEED', 'seed 必须是非负整数');
  }
  return seed;
}

function readDraftBody(body) {
  const payload = body && typeof body === 'object' ? body : {};
  const patch = {};
  if (payload.name !== undefined) patch.name = payload.name;
  if (payload.source !== undefined) patch.source = payload.source;
  if (payload.style !== undefined) patch.style = payload.style;
  if (payload.prompt !== undefined) patch.prompt = payload.prompt;
  if (payload.persona !== undefined) patch.persona = payload.persona;
  if (payload.fear !== undefined) patch.fear = payload.fear;
  if (payload.habit !== undefined) patch.habit = payload.habit;
  if (payload.traits !== undefined) patch.traits = readTraits(payload.traits);
  if (payload.seed !== undefined) patch.seed = readSeed(payload.seed);
  return patch;
}

function assetUrl(key) {
  return key ? `/api/v1/character-assets/${key}` : null;
}

// 局部覆盖时保留卡上已有的其他配件，避免只改一个 slot 把其余选择重掷掉。
function mergeTraits(base, patch) {
  if (patch === undefined) return base === undefined || base === null ? {} : base;
  return { ...(base && typeof base === 'object' ? base : {}), ...patch };
}

function registerCharacterRoutes(app, { db, authenticate, commerce, androidCommerce, chainClient, imageService } = {}) {
  const store = createCharacterStore({
    db,
    assetsDir: process.env.CHARACTER_ASSETS_DIR || undefined,
  });
  const auth = (request) => authenticate(request);
  const mintClient = chainClient || createLinkspriteClient();

  const safeInsertRun = async (payload) => {
    try {
      await store.insertRun(payload);
    } catch (error) {
      app.log?.warn?.({ err: error, action: payload?.action }, 'character run record failed');
    }
  };

  app.get('/api/v1/character/parts', async (request) => {
    await auth(request);
    return { slots: parts.listSlots(), comboSpace: parts.comboSpace() };
  });

  // 身份证授权线必须以服务端实名记录为准，客户端声明不采信。
  const assertIdCardVerified = async (user, source) => {
    if (source !== 'idCard') return;
    if (!commerce || typeof commerce.identityVerified !== 'function') {
      throw fail(503, 'REALNAME_UNAVAILABLE', '实名服务不可用');
    }
    if (!await commerce.identityVerified(user)) {
      throw fail(403, 'IDENTITY_REQUIRED', '请先完成实名认证');
    }
  };

  app.post('/api/v1/character/drafts', { bodyLimit: 32 * 1024 }, async (request) => {
    const { user } = await auth(request);
    const patch = readDraftBody(request.body);
    await assertIdCardVerified(user, patch.source);
    return store.createCard(user.id, patch);
  });

  app.put('/api/v1/character/drafts/:id', { bodyLimit: 32 * 1024 }, async (request) => {
    const { user } = await auth(request);
    const patch = readDraftBody(request.body);
    await assertIdCardVerified(user, patch.source);
    return store.updateCard(user.id, request.params.id, patch);
  });

  app.get('/api/v1/character/cards', async (request) => {
    const { user } = await auth(request);
    const cards = await store.listCards(user.id, { limit: request.query?.limit });
    return { cards };
  });

  // 预览：本地合成给出结构与稀有度；默认再用图片模型出图覆盖缩略图（失败自动降级）。
  app.post('/api/v1/character/drafts/:id/preview', { bodyLimit: 16 * 1024 }, async (request) => {
    const { user } = await auth(request);
    const card = await store.getCard(user.id, request.params.id);
    const traits = readTraits(request.body?.traits);
    const seed = readSeed(request.body?.seed);
    const preview = render.renderPreview({
      ...card,
      traits: mergeTraits(card.traits, traits),
      seed: seed === undefined ? card.seed : seed,
    });
    let thumbDataUrl = `data:image/png;base64,${preview.png.toString('base64')}`;
    let model = { skipped: true, reason: 'not_requested' };
    if (request.body?.model !== false) {
      // 成本护栏：限频 + 每日预算；同一次预览（同一卡、同一 seed）命中缓存不再计费。
      const budget = await modelBudget.reserve({ db, userId: user.id });
      if (!budget.ok) {
        model = { skipped: true, reason: budget.reason, retryAfterMs: budget.retryAfterMs };
      } else {
        const effectiveSeed = Number(seed ?? card.seed) || 0;
        const cacheKey = `${user.id}:${card.id}:${effectiveSeed}:${preview.compositionHash}`;
        const cached = modelBudget.get(cacheKey);
        if (cached) {
          thumbDataUrl = cached.thumbDataUrl;
          model = { skipped: false, cached: true, model: cached.model };
        } else {
          // 身份证授权线：用人像面做参考图，生成更像本人的形象；未留存时降级为本地合成图精修。
          const portrait = card.source === 'idCard' && commerce?.portraitReference
            ? await commerce.portraitReference(user, 'character_preview').catch(() => null) : null;
          const refined = await refineCharacter({
            imageService: imageService || app.imageService,
            userId: user.id,
            png: preview.png,
            reference: portrait,
            seed: effectiveSeed,
            prompt: portrait
              ? buildPortraitPrompt({ ...card, seed: effectiveSeed },
                  preview.traits, effectiveSeed % 3)
              : buildRefinePrompt(card, preview.traits),
          });
          if (!refined.skipped) {
            thumbDataUrl = `data:${refined.contentType};base64,${refined.imageBase64}`;
            model = { skipped: false, model: refined.model, priceMicro: refined.priceMicro };
            modelBudget.set(cacheKey, { thumbDataUrl, model: refined.model });
          } else {
            model = { skipped: true, reason: refined.reason };
          }
        }
      }
    }
    return {
      thumbDataUrl,
      compositionHash: preview.compositionHash,
      rarity: preview.rarity,
      traits: preview.traits,
      model,
    };
  });

  // 生成：本地合成为主（免费）；refine 走用户自己的 Key，失败自动降级。
  app.post('/api/v1/character/drafts/:id/generate', { bodyLimit: 32 * 1024 }, async (request) => {
    const { user } = await auth(request);
    const startedAt = Date.now();
    let result;
    try {
      const traits = readTraits(request.body?.traits);
      const seed = readSeed(request.body?.seed);
      const card = await store.getCard(user.id, request.params.id);
      result = await store.saveGenerated(user.id, request.params.id, {
        traits: mergeTraits(card.traits, traits),
        seed,
      });
    } catch (error) {
      await safeInsertRun({
        userId: user.id, cardId: request.params.id, action: 'generate', status: 'failed',
        durationMs: Date.now() - startedAt, error: error.message,
      });
      throw error;
    }

    let refine = { skipped: true, reason: 'not_requested' };
    // 生成默认走 Seedream 精修；显式传 refine:false 可只保留本地合成（离线/省额度）。
    if (request.body?.refine !== false) {
      const refineStarted = Date.now();
      const portrait = result.card.source === 'idCard' && commerce?.portraitReference
        ? await commerce.portraitReference(user, 'character_generate').catch(() => null) : null;
      refine = await refineCharacter({
        imageService: imageService || app.imageService,
        userId: user.id,
        png: result.render.png,
        reference: portrait,
        seed: Number(result.card.seed) || 0,
        prompt: portrait
          ? buildPortraitPrompt(result.card, result.render.traits)
          : buildRefinePrompt(result.card, result.render.traits),
      });
      // 精修成功就落盘替换角色卡形象，让后续铸造上链的是精修图；失败保留本地合成图。
      if (!refine.skipped) {
        try {
          const saved = await store.saveRefinedImage(user.id, result.card.id, {
            buffer: Buffer.from(refine.imageBase64, 'base64'),
            contentType: refine.contentType,
          });
          result.card = saved.card;
          refine = {
            skipped: false,
            model: refine.model,
            bytes: saved.bytes,
            costMicro: refine.costMicro,
            priceMicro: refine.priceMicro,
          };
        } catch (error) {
          app.log?.warn?.({ err: error, cardId: result.card.id }, 'refined image persist failed');
          refine = { skipped: true, reason: 'persist_failed' };
        }
      }
      await safeInsertRun({
        userId: user.id, cardId: result.card.id, action: 'refine',
        status: refine.skipped ? 'skipped' : 'success',
        costMicro: refine.costMicro || 0,
        durationMs: Date.now() - refineStarted,
        error: refine.skipped ? refine.reason : null,
      });
    }

    await safeInsertRun({
      userId: user.id, cardId: result.card.id, action: 'generate', status: 'success',
      costMicro: 0, durationMs: Date.now() - startedAt,
    });

    return {
      card: result.card,
      imageUrl: assetUrl(result.card.image_key),
      thumbUrl: assetUrl(result.card.thumb_key),
      refine,
    };
  });

  app.get('/api/v1/character/cards/:id', async (request) => {
    const { user } = await auth(request);
    const card = await store.getCard(user.id, request.params.id);
    return { ...card, imageUrl: assetUrl(card.image_key), thumbUrl: assetUrl(card.thumb_key) };
  });

  // UGC 单角色铸造：链上成功后扣 200 钻石并建 AI；重复铸造直接返回同一结果。
  app.post('/api/v1/character/cards/:id/mint', { bodyLimit: 16 * 1024 }, async (request) => {
    const { user } = await auth(request);
    const service = request.body?.platform === 'android' && androidCommerce
      ? androidCommerce : commerce;
    if (!service) throw fail(503, 'COMMERCE_DISABLED', '消费服务尚未开放');
    return prepareAndMint(db, {
      userId: user.id,
      user,
      cardId: request.params.id,
      commerce: service,
      client: mintClient,
      assetsDir: store.assetsDir,
      logger: app.log,
    });
  });

  // 形象图片与元数据白名单：char_<sha256>.png / 缩略图 / 批次联系表 / meta_<hash>.json。
  app.get('/api/v1/character-assets/:file', async (request, reply) => {
    const file = String(request.params.file || '');
    if (META_FILE_RE.test(file)) {
      let text;
      try {
        text = await fs.readFile(path.join(store.assetsDir, path.basename(file)), 'utf8');
      } catch (_) {
        throw fail(404, 'NOT_FOUND', '元数据不存在');
      }
      return reply
        .type('application/json; charset=utf-8')
        .header('cache-control', 'no-store')
        .send(text);
    }
    if (!ASSET_FILE_RE.test(file)) {
      throw fail(404, 'NOT_FOUND', '图片不存在');
    }
    let buffer;
    try {
      buffer = await fs.readFile(path.join(store.assetsDir, path.basename(file)));
    } catch (_) {
      throw fail(404, 'NOT_FOUND', '图片不存在');
    }
    const ext = path.extname(file).slice(1).toLowerCase();
    return reply
      .type(ASSET_MIME[ext] || 'application/octet-stream')
      .header('cache-control', 'public, max-age=31536000, immutable')
      .send(buffer);
  });

  return store;
}

module.exports = { registerCharacterRoutes, ASSET_FILE_RE, META_FILE_RE };
