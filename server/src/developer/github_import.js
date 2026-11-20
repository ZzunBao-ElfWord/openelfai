'use strict';

// GitHub 技能导入：读取仓库里的 SKILL.md（Agent Skills 通用格式），
// 转换成平台的「技能」能力：manifest + 单文件源码。
// SKILL.md 只提供提示词，转换后的源码在沙箱里调用 ctx.llm.chat 产出文本。

const { TRACKS, BOOK_DIAMONDS_MIN, BOOK_DIAMONDS_MAX, validateManifest, validateSource } = require('./manifest');

const SKILL_FILE_LIMIT = 32 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com']);

function fail(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function safeSegment(value, label, max = 100) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (text.length > max || text.includes('..') || !/^[A-Za-z0-9._/-]+$/.test(text)) {
    throw fail(400, 'INVALID_GITHUB_SOURCE', `${label}不合法`);
  }
  return text.replace(/^\/+|\/+$/g, '');
}

/// 支持三种写法：github.com 仓库地址、带 /tree/ 的目录地址、raw 文件地址，或 owner/repo。
function parseGithubSource(raw) {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) throw fail(400, 'INVALID_GITHUB_SOURCE', '请填写 GitHub 仓库地址');
  // URL 解析会吞掉 ../，这里先拒绝路径穿越写法。
  if (input.includes('..')) throw fail(400, 'INVALID_GITHUB_SOURCE', 'GitHub 地址不能包含 ..');

  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input)) {
    const [owner, repo] = input.split('/');
    return { owner, repo, ref: '', path: '' };
  }

  let url;
  try {
    url = new URL(input);
  } catch (_) {
    throw fail(400, 'INVALID_GITHUB_SOURCE', 'GitHub 地址格式不正确');
  }
  if (url.protocol !== 'https:') throw fail(400, 'INVALID_GITHUB_SOURCE', '仅支持 https 的 GitHub 地址');

  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'raw.githubusercontent.com') {
    if (parts.length < 4) throw fail(400, 'INVALID_GITHUB_SOURCE', 'raw 地址缺少仓库或文件路径');
    const [owner, repo, ref, ...rest] = parts;
    const filePath = rest.join('/');
    if (!/SKILL\.md$/i.test(filePath)) throw fail(400, 'INVALID_GITHUB_SOURCE', 'raw 地址必须指向 SKILL.md');
    return { owner, repo, ref, path: filePath.replace(/\/?SKILL\.md$/i, '') };
  }
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') {
    throw fail(400, 'INVALID_GITHUB_SOURCE', '目前只支持 github.com 仓库');
  }
  if (parts.length < 2) throw fail(400, 'INVALID_GITHUB_SOURCE', 'GitHub 地址缺少 owner/repo');
  const [owner, repo] = parts;
  if (parts[2] === 'tree') {
    const ref = safeSegment(parts[3], '分支名', 100);
    const path = safeSegment(parts.slice(4).join('/'), '目录路径', 120);
    return { owner, repo, ref, path };
  }
  return { owner, repo, ref: '', path: '' };
}

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line || /^\s/.test(line)) continue;
    const item = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!item) continue;
    let value = item[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (value) meta[item[1].toLowerCase()] = value;
  }
  return { meta, body: match[2].trim() };
}

function fallbackDescription(body) {
  for (const line of body.split(/\r?\n/)) {
    const text = line.replace(/^#+\s*/, '').trim();
    if (text && !/^```/.test(text)) return text;
  }
  return '';
}

function slugOf(owner, repo, path) {
  const base = String(repo || 'skill').toLowerCase().replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'skill';
  const seed = `${owner}/${repo}/${path || ''}`;
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  const suffix = hash.toString(16).padStart(8, '0').slice(0, 4);
  return `${base}-${suffix}`.slice(0, 32);
}

/// 转成沙箱可执行的源码：提示词来自 SKILL.md，输入沿用 App 的 topic / elf。
function buildSource(prompt, repoUrl) {
  const literal = JSON.stringify(prompt);
  return [
    `// 由 GitHub SKILL.md 导入：${repoUrl}`,
    `const PROMPT = ${literal};`,
    '',
    'exports.handler = async (event, ctx) => {',
    '  const input = event && event.input ? event.input : {};',
    '  const topic = typeof input.topic === "string" ? input.topic : "";',
    '  const elf = input.elf && typeof input.elf === "object" ? input.elf : {};',
    '  const lines = [];',
    '  if (topic) lines.push("主题：" + topic);',
    '  if (elf.name) lines.push("角色：" + elf.name);',
    '  if (elf.persona) lines.push("人格：" + elf.persona);',
    '  const reply = await ctx.llm.chat([',
    '    { role: "system", content: PROMPT },',
    '    { role: "user", content: lines.join("\\n") || "请按技能说明产出内容。" }',
    '  ], { max_tokens: 400 });',
    '  return { text: reply && reply.content ? reply.content : "" };',
    '};',
    '',
  ].join('\n');
}

async function fetchSkillFile({ owner, repo, ref, path, fetchImpl }) {
  const directory = path ? `${path.replace(/^\/+|\/+$/g, '')}/` : '';
  const refs = [...new Set([ref, 'main', 'master'].filter(Boolean))];
  let lastStatus = 0;

  for (const branch of refs) {
    const url = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${directory}SKILL.md`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { accept: 'text/plain, text/markdown;q=0.9, */*;q=0.1', 'user-agent': 'openelf-skill-import' },
      });
      if (!response.ok) {
        lastStatus = response.status;
        continue;
      }
      if (!ALLOWED_HOSTS.has(new URL(response.url || url).hostname)) {
        throw fail(400, 'INVALID_GITHUB_SOURCE', 'GitHub 返回了不受支持的地址');
      }
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > SKILL_FILE_LIMIT) {
        throw fail(400, 'SKILL_TOO_LARGE', 'SKILL.md 不能超过 32KB');
      }
      return { text, branch, url };
    } catch (error) {
      if (error.code) throw error;
      if (error.name === 'AbortError') throw fail(504, 'GITHUB_TIMEOUT', '读取 GitHub 超时，请稍后重试');
      throw fail(502, 'GITHUB_UNAVAILABLE', '暂时无法访问 GitHub');
    } finally {
      clearTimeout(timer);
    }
  }
  if (lastStatus === 404) {
    throw fail(404, 'SKILL_NOT_FOUND', '仓库中没有找到 SKILL.md，请检查分支与目录路径');
  }
  throw fail(502, 'GITHUB_UNAVAILABLE', `读取 GitHub 失败（${lastStatus || '未知'}）`);
}

/// 组装可直接落库的 manifest 与源码，供导入接口与测试共用。
async function buildGithubSkill({ repoUrl, path, ref, track = 'writing', priceDiamonds = BOOK_DIAMONDS_MIN,
  fetchImpl = fetch } = {}) {
  const source = parseGithubSource(repoUrl);
  const cleanPath = path === undefined ? source.path : safeSegment(path, '目录路径', 120);
  const cleanRef = ref === undefined ? source.ref : safeSegment(ref, '分支名', 100);
  if (!TRACKS.includes(track)) throw fail(400, 'INVALID_TRACK', `赛道需为 ${TRACKS.join(' / ')} 之一`);
  const price = Number(priceDiamonds);
  if (!Number.isInteger(price) || price < BOOK_DIAMONDS_MIN || price > BOOK_DIAMONDS_MAX) {
    throw fail(400, 'INVALID_PRICE', `定价需为 ${BOOK_DIAMONDS_MIN}-${BOOK_DIAMONDS_MAX} 的整数钻石`);
  }

  const file = await fetchSkillFile({ ...source, ref: cleanRef, path: cleanPath, fetchImpl });
  const { meta, body } = frontmatter(file.text);
  if (!body) throw fail(400, 'EMPTY_SKILL', 'SKILL.md 没有正文内容');

  const name = [...(meta.name || source.repo)].slice(0, 32).join('');
  const summary = [...(meta.description || fallbackDescription(body) || '来自 GitHub 的开源技能')]
    .slice(0, 140).join('');
  if (summary.length < 4) throw fail(400, 'INVALID_SUMMARY', 'SKILL.md 缺少可用的技能描述');

  const manifest = validateManifest({
    slug: slugOf(source.owner, source.repo, cleanPath),
    name,
    track,
    summary,
    runtime: 'node20',
    models: [],
    pricing: { book_diamonds: price },
    limits: { timeout_ms: 15000, max_llm_calls: 1, max_input_chars: 2000 },
    samples: [{ title: '按技能说明生成一段内容', input: { topic: '今天的计划', elf: { name: '示例 AI', persona: '简洁' } } }],
  });
  const code = buildSource(body, `https://github.com/${source.owner}/${source.repo}`);
  validateSource(code);

  return {
    manifest,
    source: code,
    github: {
      owner: source.owner, repo: source.repo, ref: file.branch,
      path: cleanPath, url: `https://github.com/${source.owner}/${source.repo}`,
    },
  };
}

module.exports = { parseGithubSource, frontmatter, buildGithubSkill, fetchSkillFile };
