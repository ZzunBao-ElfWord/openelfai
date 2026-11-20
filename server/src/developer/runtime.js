'use strict';

const config = require('../config');
const { ensureDefaultKey, getDefaultKeyPlain } = require('../platform/user_keys');
const { createSandbox } = require('./sandbox');
const { createDeveloperService } = require('./service');

const CHAT_TIMEOUT_MS = 30_000;

// 沙箱内的大模型调用走平台自己的网关：用当前用户默认 Key 计费，
// 与 App 内对话、开放平台调用共用同一套人民币钱包。
function createLlmChat({ db, baseUrl, defaultModel }) {
  return async ({ user, messages, model, max_tokens }) => {
    // 用户可能还没打开过「我的 API Key」，这里按需补一把默认 Key。
    await ensureDefaultKey(db, user.id);
    const apiKey = await getDefaultKeyPlain(db, user.id);
    if (!apiKey) throw new Error('账号暂无可用 API Key');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || defaultModel,
          messages,
          max_tokens: max_tokens || 400,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 402) throw new Error('钱包余额不足，无法发起大模型调用');
        throw new Error(`大模型调用失败（${response.status}）`);
      }
      const payload = await response.json().catch(() => null);
      return {
        content: payload?.choices?.[0]?.message?.content || '',
        usage: payload?.usage || null,
        model: payload?.model || model || defaultModel,
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

function createDeveloperRuntime({ db, app }) {
  const baseUrl = process.env.PLATFORM_SELF_URL || `http://127.0.0.1:${config.port}`;
  const defaultModel = process.env.PLATFORM_CHAT_MODEL || 'deepseek/deepseek-chat';
  const sandbox = createSandbox({
    mode: process.env.DEV_SANDBOX_RUNNER || 'disabled',
    endpoint: process.env.DEV_SANDBOX_ENDPOINT || '',
    token: process.env.DEV_SANDBOX_TOKEN || '',
    logger: app?.log,
  });
  const service = createDeveloperService({
    db,
    sandbox,
    llmChat: createLlmChat({ db, baseUrl, defaultModel }),
    maxDailyRuns: Number(process.env.DEV_MAX_DAILY_RUNS) || 50,
    maxUserDailyRuns: Number(process.env.DEV_USER_DAILY_RUNS) || 50,
  });
  const runSkill = (args) => service.runApprovedSkill(args);
  return { sandbox, service, runSkill };
}

module.exports = { createDeveloperRuntime, createLlmChat };
