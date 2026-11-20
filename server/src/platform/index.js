'use strict';
const fp = require('fastify-plugin');
const config = require('./config');
const { createBillingService } = require('./billing');
const { createUpstream } = require('./upstream');
const { createGateway } = require('./gateway');
const { createImageUpstream } = require('./image_upstream');
const { createImageService, resolveVendorKey, verifyVendorSecrets } = require('./images');
const { seedPlatformModels } = require('./seed');

async function platformPlugin(fastify, opts) {
  const db = fastify.db;
  const billing = createBillingService(db);
  const upstream = createUpstream({
    baseUrl: config.litellm.baseUrl,
    masterKey: config.litellm.masterKey,
    timeoutMs: config.litellm.timeoutMs,
    telemetry: opts?.telemetry,
  });
  // 平台图片模型：目录与价格由后台维护，种子只在缺失时补齐。
  // 单测用注入的内存 db 不允许任意 SQL，跳过种子；生产启动失败则直接暴露问题。
  if (process.env.NODE_ENV !== 'test') {
    await seedPlatformModels(db);
    await verifyVendorSecrets(db, { logger: fastify.log });
  }
  const imageUpstream = createImageUpstream({
    resolveKey: (vendor) => resolveVendorKey(db, vendor, { logger: fastify.log }),
  });
  const imageService = createImageService({
    db, billing, upstream: imageUpstream, logger: fastify.log,
  });
  const gateway = createGateway({ db, billing, upstream, imageService });

  if (!fastify.hasDecorator('imageService')) {
    fastify.decorate('imageService', imageService);
  }

  // App 内对话的上下文最多约 1 万字符（中文 UTF-8 会超过默认 16KB），因此单独放宽该路由。
  // 外部 Agent 类工具单次请求会带上大量历史与工具定义，64KB 会直接 413，按 4MB 放宽。
  fastify.post('/v1/chat/completions', { bodyLimit: 4 * 1024 * 1024 }, gateway.chatCompletionsHandler);
  fastify.post('/internal/v1/chat/completions', { bodyLimit: 4 * 1024 * 1024 }, gateway.internalChatHandler);
  // 图片编辑请求会携带 base64 参考图，body 上限放宽到 32MB。
  fastify.post('/v1/images/generations', { bodyLimit: 32 * 1024 * 1024 }, gateway.imageGenerationsHandler);

  fastify.get('/v1/models', async (req, reply) => {
    const [rows] = await db.execute("SELECT model_id, display_name, kind FROM platform_model_catalog WHERE status = 'active'");
    return {
      object: 'list',
      data: rows.map((r) => ({ id: r.model_id, object: 'model', owned_by: 'openelf', kind: r.kind })),
    };
  });

  fastify.get('/health', async () => ({ status: 'ok' }));
}

module.exports = fp(platformPlugin, { name: 'platform' });
