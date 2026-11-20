'use strict';

/// IM 里 AI 回复的模型调用：用 AI 持有人的平台 Key 走本地 OpenAI 兼容代理，
/// 费用由平台网关按 usage 自动结算，这里只负责拿文本与 token 数。
function createImReplier({ baseUrl, getOwnerKey, walletOk = null, model, timeoutMs = 60000, logger = null }) {
  const chatModel = model || process.env.PLATFORM_CHAT_MODEL || 'deepseek/deepseek-chat';

  return async function reply({ elf, messages }) {
    const ownerId = elf?.ownerId;
    if (!ownerId) throw new Error('im reply: elf has no owner');
    if (walletOk && !(await walletOk(ownerId))) throw new Error('im reply: owner balance is empty');
    const apiKey = await getOwnerKey(ownerId);
    if (!apiKey) throw new Error('im reply: owner has no api key');

    const response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: chatModel, messages, max_tokens: 800 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      logger?.warn?.({ status: response.status, elfId: elf.id }, 'im upstream rejected');
      throw new Error(`im reply: upstream ${response.status}`);
    }
    const payload = await response.json().catch(() => null);
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new Error('im reply: empty content');
    return { text: content.trim(), tokens: Number(payload?.usage?.total_tokens) || 0 };
  };
}

module.exports = { createImReplier };
