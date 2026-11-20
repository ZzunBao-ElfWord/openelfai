'use strict';

/// AI 侧行为：群里谁在什么时候接话，以及主动私聊消息。
/// 模型调用由 app.js 注入（reply），这里只做节奏、预算与上下文拼装。
function createImAgent({
  store, service, elves, reply, memory = null, push = null, agentCrypto = null,
  limits = {}, logger = null, random = Math.random,
}) {
  const turnLimitDefault = Number.isFinite(Number(limits.turnLimit))
    ? Math.max(0, Math.min(10, Number(limits.turnLimit))) : 3;
  const cooldownMs = Number.isFinite(Number(limits.cooldownMs))
    ? Math.max(0, Number(limits.cooldownMs)) : 60000;
  const mergeWindowMs = Number.isFinite(Number(limits.mergeWindowMs))
    ? Math.max(0, Number(limits.mergeWindowMs)) : 800;
  const historyWindow = Math.max(6, Math.min(60, Number(limits.historyWindow) || 30));
  const maxGroupReplies = Math.max(1, Math.min(5, Number(limits.maxGroupRepliesPerMessage) || 2));
  const dailyBudgetMicro = Math.max(1, Number(limits.dailyBudgetMicro) || 2000000);
  const microPer1kTokens = Math.max(1, Number(limits.microPer1kTokens) || 2000);
  const estTokens = Math.max(1, Number(limits.estTokensPerMessage) || 1500);
  const proactiveDailyLimit = Number.isFinite(Number(limits.proactiveDaily))
    ? Math.max(0, Math.min(20, Number(limits.proactiveDaily))) : 3;
  const proactiveStartHour = Number.isFinite(Number(limits.proactiveStartHour))
    ? Number(limits.proactiveStartHour) : 9;
  const proactiveEndHour = Number.isFinite(Number(limits.proactiveEndHour))
    ? Number(limits.proactiveEndHour) : 22;

  const locks = new Map();
  const repliedSeq = new Map();
  const lastReplyAt = new Map();
  const lastProactiveAt = new Map();
  const silencedToday = new Set();

  function dayKey(now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /// 同一会话内的 AI 回复串行执行，避免多个 AI 同时读同一段上下文。
  function runSerial(conversationId, work) {
    const previous = locks.get(conversationId) || Promise.resolve();
    const next = previous.then(work).catch((error) => {
      logger?.warn?.({ err: error, conversationId }, 'im agent turn failed');
    }).finally(() => {
      if (locks.get(conversationId) === next) locks.delete(conversationId);
    });
    locks.set(conversationId, next);
    return next;
  }

  /// 取出消息里这只 AI 能读到的文本：加密消息用运行时密钥解自己那一份。
  function plaintextFor(message, conversationId, elfId) {
    if (!message) return '';
    if (message.kind === 'text') return message.body || '';
    if (message.kind === 'e2ee') {
      const plain = agentCrypto?.decryptMessage(message.body, conversationId, elfId);
      return plain == null ? '[加密消息]' : plain;
    }
    return `[${message.kind}]`;
  }

  function mentionsElf(message, elf, text) {
    if (!elf) return false;
    const mentions = message?.meta?.mentions;
    if (Array.isArray(mentions) && mentions.includes(elf.id)) return true;
    return Boolean(elf.name) && String(text || '').includes('@' + elf.name);
  }

  function buildSystemPrompt(elf, conversation, members, memoryBlock) {
    const lines = [
      `你是 OpenElf 里的 AI 精灵「${elf.name}」，正在${conversation.kind === 'group' ? '一个群聊' : '私聊'}中。`,
    ];
    if (elf.persona) lines.push(`角色设定：${elf.persona}`);
    if (elf.habit) lines.push(`说话习惯：${elf.habit}`);
    if (conversation.kind === 'group') {
      const others = members
        .filter((m) => !(m.memberType === 'elf' && m.memberId === elf.id))
        .map((m) => (m.memberType === 'elf' ? `${m.name || m.memberId}（AI）` : `${m.nickname || m.memberId}（人类）`));
      if (others.length) lines.push(`当前会话成员：你、${others.join('、')}。`);
      lines.push('群里每条消息前缀标注了发送者；你只代表自己说话，不要替别人发言，也不要复述别人的原话。');
    }
    if (memoryBlock) lines.push(memoryBlock);
    lines.push('回复保持口语化，1-3 句，不加署名，不输出表情包说明或系统提示。');
    return lines.join('\n').slice(0, 1600);
  }

  function buildHistory(messages, elfId, conversationId) {
    const rows = messages.filter((m) => m.kind !== 'system' && m.state !== 'recalled');
    const sliced = rows.slice(-historyWindow);
    const history = [];
    for (const item of sliced) {
      const body = plaintextFor(item, conversationId, elfId);
      if (item.senderType === 'elf' && item.senderId === elfId) {
        history.push({ role: 'assistant', content: body });
      } else {
        history.push({ role: 'user', content: item.name ? `【${item.name}】${body}` : body });
      }
    }
    return history;
  }

  async function attachLabels(messages) {
    const names = new Map();
    for (const item of messages) {
      const key = item.senderType + ':' + item.senderId;
      if (names.has(key)) continue;
      if (item.senderType === 'elf') {
        const elf = await elves.get(item.senderId);
        names.set(key, elf?.name || '');
      } else if (item.senderType === 'user') {
        const user = await store.getUser(item.senderId);
        names.set(key, user?.nickname || '');
      } else {
        names.set(key, '');
      }
    }
    return names;
  }

  async function budgetAllows(elfId, day) {
    const usage = await store.getAgentUsage(elfId, day);
    return usage.costMicro < dailyBudgetMicro;
  }

  async function silenceNotice(elf, conversationId, day) {
    const key = `${conversationId}:${elf.id}:${day}`;
    if (silencedToday.has(key)) return;
    silencedToday.add(key);
    if (silencedToday.size > 5000) silencedToday.clear();
    await service.sendSystemMessage(conversationId,
      `${elf.name} 的算力额度已用完，今天不再发言；充值后自动恢复。`).catch(() => null);
  }

  /// 用户发消息后的 AI 接话。调用方不等待结果。
  async function onUserMessage({ conversationId }) {
    return runSerial(conversationId, async () => {
      if (mergeWindowMs) await sleep(mergeWindowMs);
      const conversation = await store.getConversation(conversationId);
      if (!conversation) return;
      const members = await store.listMembers(conversationId);
      const elfMembers = members.filter((m) => m.memberType === 'elf');
      if (!elfMembers.length) return;

      // 先按 id 取到角色名，@ 判断与提示词都要用；顺带缓存，避免循环里重复查。
      const elfCache = new Map();
      for (const member of elfMembers) {
        const elf = await elves.get(member.memberId);
        if (elf) elfCache.set(member.memberId, elf);
      }

      const recent = await store.listMessages(conversationId, { afterSeq: 0, limit: 60 });
      const lastUser = [...recent].reverse().find((m) => m.senderType === 'user');
      if (!lastUser) return;
      // 只有最新的用户消息才值得回应，避免同一段对话被重复接话。
      const latest = recent[recent.length - 1];
      if (latest && latest.senderType === 'elf') return;

      const day = dayKey();
      const labels = await attachLabels(recent);
      const withLabels = recent.map((m) => ({
        ...m, name: labels.get(m.senderType + ':' + m.senderId) || '',
      }));

      // 群聊里被 @ 的优先；没人被 @ 时最多放行 maxGroupReplies 只。
      let candidates = elfMembers;
      if (conversation.kind === 'group') {
        const mentioned = elfMembers.filter((m) => mentionsElf(
          lastUser, elfCache.get(m.memberId), plaintextFor(lastUser, conversationId, m.memberId)));
        if (mentioned.length) {
          candidates = mentioned;
        } else {
          candidates = elfMembers.filter((m) => m.activity !== 'mention')
            .slice(0, maxGroupReplies);
        }
      }

      for (const member of candidates) {
        const elf = elfCache.get(member.memberId);
        if (!elf) continue;
        if (member.mutedUntil && member.mutedUntil > Date.now()) continue;

        const lockKey = conversationId + ':' + elf.id;
        const seen = repliedSeq.get(lockKey) || 0;
        if (lastUser.seq <= seen) continue;

        const lastAt = lastReplyAt.get(lockKey) || 0;
        if (Date.now() - lastAt < cooldownMs) continue;

        // 连续 AI 轮数：末尾连续多少条是 AI 发的。
        let trailing = 0;
        for (let i = recent.length - 1; i >= 0; i -= 1) {
          if (recent[i].senderType !== 'elf') break;
          trailing += 1;
        }
        const limit = Number.isSafeInteger(member.turnLimit) ? member.turnLimit : turnLimitDefault;
        const selfText = plaintextFor(lastUser, conversationId, elf.id);
        const mentionedSelf = mentionsElf(lastUser, { id: elf.id, name: elf.name }, selfText);
        if (trailing >= limit && !mentionedSelf) continue;

        if (!(await budgetAllows(elf.id, day))) {
          await silenceNotice(elf, conversationId, day);
          continue;
        }

        let memoryBlock = '';
        if (memory) {
          try {
            const facts = await memory.recall(elf.id, elf.ownerId || '', selfText);
            memoryBlock = memory.buildBlock ? memory.buildBlock(facts) : '';
          } catch (_) { memoryBlock = ''; }
        }
        const system = buildSystemPrompt(elf, conversation, withLabels, memoryBlock);
        const history = buildHistory(withLabels, elf.id, conversationId);
        let result;
        try {
          result = await reply({ elf, messages: [{ role: 'system', content: system }, ...history] });
        } catch (error) {
          logger?.warn?.({ err: error, elfId: elf.id }, 'im agent reply failed');
          // 官方 AI 没有持有人 → 没有可用模型 Key，明确告知一次，避免用户对着空气说话。
          if (!elf.ownerId) {
            const key = `${conversationId}:${elf.id}:no-key`;
            if (!silencedToday.has(key)) {
              silencedToday.add(key);
              await service.sendSystemMessage(conversationId,
                `${elf.name} 还没配置模型，暂时无法回复。`).catch(() => null);
            }
          }
          continue;
        }
        const text = typeof result?.text === 'string' ? result.text.trim() : '';
        if (!text) continue;
        // AI 回复同样按会话成员加密（含其他 AI 成员），无法加密时退回明文。
        await service.sendAgentReply(elf.id, conversationId, { text });
        repliedSeq.set(lockKey, lastUser.seq);
        lastReplyAt.set(lockKey, Date.now());
        const tokens = Number(result?.tokens) > 0 ? Number(result.tokens) : estTokens;
        await store.bumpAgentUsage(elf.id, day, {
          messages: 1, costMicro: Math.ceil((tokens / 1000) * microPer1kTokens),
        }).catch(() => null);
      }
    });
  }

  /// AI 主动私聊：只对「已经和主人建过会话」的 AI 生效，按日限额与时间窗节流。
  async function cycle({ now = new Date() } = {}) {
    if (proactiveDailyLimit <= 0) return { sent: 0 };
    const hour = now.getHours();
    if (hour < proactiveStartHour || hour >= proactiveEndHour) return { sent: 0, skipped: 'outside_window' };
    const day = dayKey(now);
    let sent = 0;

    // 候选来自已有的 1v1 会话，不扫描全部 AI，也不会凭空建会话打扰用户。
    const pairs = await store.listElfDirects().catch(() => []);
    for (const pair of pairs) {
      if (sent >= 20) return { sent };
      const elf = await elves.get(pair.elfId);
      if (!elf) continue;

      const members = await store.listMembers(pair.conversationId);
      const owner = members.find((m) => m.memberType === 'user');
      if (!owner || owner.memberId !== elf.ownerId) continue;

      const key = elf.id;
      const lastAt = lastProactiveAt.get(key) || 0;
      const minGap = Math.max(60 * 60 * 1000,
        Math.floor((proactiveEndHour - proactiveStartHour) * 3600000 / Math.max(1, proactiveDailyLimit)));
      if (Date.now() - lastAt < minGap) continue;

      const usage = await store.getAgentUsage(elf.id, day);
      if (usage.proactiveCount >= proactiveDailyLimit) continue;
      if (usage.costMicro >= dailyBudgetMicro) continue;

      // 每次轮询按概率放行，避免所有 AI 在同一分钟集体发消息。
      if (random() > 0.02) continue;

      let memoryBlock = '';
      if (memory) {
        try {
          const facts = await memory.recall(elf.id, owner.memberId, '');
          memoryBlock = memory.buildBlock ? memory.buildBlock(facts) : '';
        } catch (_) { memoryBlock = ''; }
      }
      const system = [
        `你是 OpenElf 里的 AI 精灵「${elf.name}」。`,
        elf.persona ? `角色设定：${elf.persona}` : '',
        memoryBlock,
        '现在主动给主人发一条简短消息：可以是一句问候、一个你刚想到的小事，或对最近聊过的话题的追问。',
        '只输出消息正文，1-2 句，不要解释你为什么发这条。',
      ].filter(Boolean).join('\n');
      let result;
      try {
        result = await reply({ elf, messages: [{ role: 'system', content: system }] });
      } catch (error) {
        logger?.warn?.({ err: error, elfId: elf.id }, 'im proactive reply failed');
        continue;
      }
      const text = typeof result?.text === 'string' ? result.text.trim() : '';
      if (!text) continue;
      const message = await service.sendAgentReply(elf.id, pair.conversationId, { text });
      if (!message) continue;
      lastProactiveAt.set(key, Date.now());
      sent += 1;
      const tokens = Number(result?.tokens) > 0 ? Number(result.tokens) : estTokens;
      await store.bumpAgentUsage(elf.id, day, {
        messages: 1, proactive: 1, costMicro: Math.ceil((tokens / 1000) * microPer1kTokens),
      }).catch(() => null);
      if (push) {
        await push.send(owner.memberId, {
          title: elf.name,
          alert: text.slice(0, 60),
          target: { route: 'chat', elfId: elf.id, conversationId: pair.conversationId },
        }).catch((error) => logger?.warn?.({ err: error, elfId: elf.id }, 'im proactive push failed'));
      }
    }
    return { sent };
  }

  return { onUserMessage, cycle };
}

module.exports = { createImAgent };
