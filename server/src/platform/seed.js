'use strict';

// 平台图片模型种子：只在缺失时补齐，绝不覆盖运营已在后台调整过的配置或价格。
const SEED_MODELS = [
  {
    modelId: 'volcengine/doubao-seedream-4-0-250828',
    vendor: 'volcengine',
    displayName: 'Doubao Seedream 4.0',
    region: 'domestic',
    capabilities: 'image',
    contextTokens: 0,
    kind: 'image',
    // 方舟官方价 0.2 元/张；micro 为 1/1000000 元。
    imageMicroPerCall: 200_000,
    markupBp: 1150,
  },
];

async function seedPlatformModels(db) {
  for (const model of SEED_MODELS) {
    await db.execute(
      `INSERT IGNORE INTO platform_model_catalog
         (model_id, vendor, display_name, region, capabilities, context_tokens, kind, status, external_only)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0)`,
      [
        model.modelId, model.vendor, model.displayName, model.region,
        model.capabilities, model.contextTokens, model.kind,
      ],
    );
    await db.execute(
      `INSERT INTO platform_model_price
         (model_id, input_micro_per_1m, output_micro_per_1m, image_micro_per_call, markup_bp, effective_from)
       SELECT ?, 0, 0, ?, ?, 0 FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM platform_model_price WHERE model_id = ?)`,
      [model.modelId, model.imageMicroPerCall, model.markupBp, model.modelId],
    );
  }
}

module.exports = { seedPlatformModels, SEED_MODELS };
