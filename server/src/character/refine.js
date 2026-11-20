'use strict';

// 形象精修：走平台图片模型服务，使用用户自己的 OpenElf API Key 与人民币钱包按张计费。
// 精修是增强步骤：未配置模型、没有 Key、余额不足或上游异常都返回 skipped，保留本地合成图。
const DEFAULT_SIZE = '1024x1536';
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const SKIP = (reason) => ({ skipped: true, reason });

// 精修提示词：要求保结构，只提升质感与光影。
function buildRefinePrompt(card, traits = {}) {
  const style = String(card?.style || 'general');
  const name = String(card?.name || '');
  const description = String(card?.prompt || '').slice(0, 800);
  const persona = String(card?.persona || '').slice(0, 300);
  const partsText = Object.entries(traits)
    .map(([slot, id]) => `${slot}:${id}`)
    .join(', ');
  return [
    `请精修这张${style}风格的角色立绘（角色名：${name || '未命名'}）。`,
    description ? `角色描述：${description}` : '',
    persona ? `人格设定：${persona}` : '',
    partsText ? `形象配件：${partsText}` : '',
    '硬性要求：保持发型、发色、服装、配饰与整体轮廓完全不变，只提升材质、光影与清晰度；',
    '不要改变构图，不要添加文字、水印或额外人物。',
  ].filter(Boolean).join('');
}

// 上游只保证返回 base64，不承诺格式：按文件头识别，落盘时才能给对扩展名与 Content-Type。
function detectImageType(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12
    && buffer.subarray(0, 4).toString('latin1') === 'RIFF'
    && buffer.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

async function readImage(payload, fetchImpl) {
  const item = payload?.data?.[0] || {};
  if (typeof item.b64_json === 'string' && item.b64_json) {
    return Buffer.from(item.b64_json, 'base64');
  }
  // 兼容忽略 response_format 直接回 url 的上游。
  if (typeof item.url === 'string' && item.url) {
    const res = await fetchImpl(item.url);
    if (!res.ok) throw new Error(`image download ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  return Buffer.alloc(0);
}

/// 身份证授权线：以人像面为唯一身份依据，生成风格化角色立绘（保留可辨识五官）。
function buildPortraitPrompt(card, traits = {}, variant = 0) {
  const style = String(card?.style || 'general');
  const name = String(card?.name || '');
  const persona = String(card?.persona || '').slice(0, 300);
  const partsText = Object.entries(traits)
    .map(([slot, id]) => `${slot}:${id}`)
    .join(', ');
  return [
    `参考图中是用户本人的人像。请以这张脸为唯一身份依据，生成一张${style}风格的角色立绘（角色名：${name || '未命名'}）。`,
    '保留可辨识的五官与脸型特征，做适度风格化处理；',
    '改变发型造型、服装与背景，不要复刻证件照的底色、服装与构图；',
    partsText ? `形象配件：${partsText}。` : '',
    persona ? `人格气质：${persona}。` : '',
    '竖版全身或半身构图，不要添加文字、水印或额外人物。',
    variant > 0 ? `这是第 ${variant + 1} 个方案，请调整姿态、镜头与配色。` : '',
  ].filter(Boolean).join('');
}

async function refineCharacter({
  imageService, userId, png, prompt, size, reference = null, seed = null,
  fetchImpl = fetch, env = process.env,
} = {}) {
  if (!imageService) return SKIP('not_configured');
  // 有参考图（身份证人像面）时优先用参考图；否则以本地合成图为结构参考。
  const source = reference?.buffer?.length ? reference : { buffer: Buffer.isBuffer(png) ? png : Buffer.from(png || []), mime: 'image/png' };
  const image = source.buffer;
  if (!image.length) return SKIP('empty_input');

  let model;
  try {
    model = await imageService.resolveRefineModel();
  } catch (_) {
    return SKIP('model_unavailable');
  }
  if (!model) return SKIP('no_model');

  try {
    const body = {
      model,
      prompt,
      image: `data:${source.mime || 'image/png'};base64,${image.toString('base64')}`,
      size: String(env.CHARACTER_REFINE_SIZE || '').trim() || DEFAULT_SIZE,
      response_format: 'b64_json',
    };
    if (Number.isSafeInteger(seed) && seed >= 0) body.seed = seed;
    const result = await imageService.generateForUser({
      userId,
      source: 'internal',
      body,
    });
    const buffer = await readImage(result.payload, fetchImpl);
    if (!buffer.length) return SKIP('empty_image');
    if (buffer.length > MAX_OUTPUT_BYTES) return SKIP('image_too_large');
    const contentType = detectImageType(buffer);
    if (!contentType) return SKIP('unknown_format');

    return {
      skipped: false,
      imageBase64: buffer.toString('base64'),
      contentType,
      bytes: buffer.length,
      costMicro: result.costMicro || 0,
      priceMicro: result.priceMicro || 0,
      model: result.payload?.model || model,
      requestId: result.requestId,
    };
  } catch (error) {
    if (error.code === 'no_api_key') return SKIP('no_api_key');
    if (error.statusCode === 402) return SKIP('insufficient_balance');
    if (error.code === 'model_not_found' || error.code === 'model_price_missing') return SKIP('model_unavailable');
    return SKIP(error.code || 'request_failed');
  }
}

module.exports = {
  refineCharacter, buildRefinePrompt, buildPortraitPrompt, detectImageType,
};
