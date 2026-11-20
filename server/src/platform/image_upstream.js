'use strict';

// 图片生成上游：当前只接方舟 Seedream（OpenAI 兼容 images/generations）。
// 模型名约定为 <vendor>/<upstream-model>，例如 volcengine/doubao-seedream-4-0-250828。
const VENDOR_BASE_URLS = {
  volcengine: 'https://ark.cn-beijing.volces.com/api/v3',
};
const DEFAULT_TIMEOUT_MS = 120_000;

function upstreamError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function splitModel(model) {
  const index = String(model || '').indexOf('/');
  if (index <= 0 || index === model.length - 1) {
    throw upstreamError(400, 'bad_model', 'model 必须形如 vendor/model');
  }
  return { vendor: model.slice(0, index), upstreamModel: model.slice(index + 1) };
}

function createImageUpstream({ resolveKey, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  async function generate({ model, prompt, image, size, responseFormat = 'b64_json', seed = null }) {
    const { vendor, upstreamModel } = splitModel(model);
    const baseUrl = VENDOR_BASE_URLS[vendor];
    if (!baseUrl) throw upstreamError(400, 'unsupported_vendor', `暂不支持厂商 ${vendor}`);

    const apiKey = await resolveKey(vendor);
    const body = {
      model: upstreamModel,
      prompt,
      response_format: responseFormat,
      size,
      // 方舟默认会加「AI 生成」水印，平台出图必须关闭；单图请求不开组图。
      watermark: false,
      sequential_image_generation: 'disabled',
    };
    if (image !== undefined && image !== null) body.image = image;
    if (Number.isSafeInteger(seed) && seed >= 0) body.seed = seed;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const message = payload?.error?.message || payload?.message || `上游返回 ${response.status}`;
        throw upstreamError(response.status === 400 ? 400 : 502, 'upstream_error', message);
      }
      return payload;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw upstreamError(504, 'upstream_timeout', '图片生成超时');
      }
      if (error.statusCode) throw error;
      throw upstreamError(502, 'upstream_error', '图片生成上游不可用');
    } finally {
      clearTimeout(timer);
    }
  }

  return { generate };
}

module.exports = { createImageUpstream, VENDOR_BASE_URLS, splitModel };
