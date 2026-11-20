'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseGithubSource, frontmatter, buildGithubSkill } = require('../src/developer/github_import');
const { validateSource } = require('../src/developer/manifest');

const SKILL_MD = `---
name: 天气播报
description: 把天气信息写成一句简短播报
license: MIT
---

# 天气播报

先读取用户给的城市，再写一句 40 字以内的播报。
`;

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    const hit = routes[url];
    if (hit === undefined) return new Response('not found', { status: 404 });
    return new Response(hit, { status: 200 });
  };
  impl.calls = calls;
  return impl;
}

test('GitHub 地址：仓库、目录、raw 与 owner/repo 简写都能解析', () => {
  assert.deepEqual(parseGithubSource('acme/skills'), { owner: 'acme', repo: 'skills', ref: '', path: '' });
  assert.deepEqual(parseGithubSource('https://github.com/acme/skills'),
    { owner: 'acme', repo: 'skills', ref: '', path: '' });
  assert.deepEqual(parseGithubSource('https://github.com/acme/skills/tree/main/packs/weather'),
    { owner: 'acme', repo: 'skills', ref: 'main', path: 'packs/weather' });
  assert.deepEqual(parseGithubSource('https://raw.githubusercontent.com/acme/skills/main/packs/weather/SKILL.md'),
    { owner: 'acme', repo: 'skills', ref: 'main', path: 'packs/weather' });
  for (const bad of ['', 'http://github.com/acme/skills', 'https://evil.com/acme/skills',
    'https://github.com/acme', 'https://github.com/acme/skills/tree/main/../x']) {
    assert.throws(() => parseGithubSource(bad), { statusCode: 400 });
  }
});

test('frontmatter 提取 name/description，正文保留 Markdown', () => {
  const { meta, body } = frontmatter(SKILL_MD);
  assert.equal(meta.name, '天气播报');
  assert.equal(meta.description, '把天气信息写成一句简短播报');
  assert.equal(meta.license, 'MIT');
  assert.match(body, /^# 天气播报/);
  // 没有 frontmatter 时整段都是正文。
  assert.equal(frontmatter('# 标题\n正文').body, '# 标题\n正文');
});

test('导入生成可执行技能：manifest 合法、源码调用 ctx.llm.chat', async () => {
  const fetchImpl = fakeFetch({
    'https://raw.githubusercontent.com/acme/skills/main/packs/weather/SKILL.md': SKILL_MD,
  });
  const built = await buildGithubSkill({
    repoUrl: 'https://github.com/acme/skills/tree/main/packs/weather',
    track: 'writing',
    priceDiamonds: 18,
    fetchImpl,
  });
  assert.match(built.manifest.slug, /^[a-z0-9][a-z0-9-]{1,31}$/);
  assert.equal(built.manifest.name, '天气播报');
  assert.equal(built.manifest.summary, '把天气信息写成一句简短播报');
  assert.equal(built.manifest.track, 'writing');
  assert.equal(built.manifest.pricing.book_diamonds, 18);
  assert.equal(built.manifest.limits.max_llm_calls, 1);
  assert.equal(built.github.ref, 'main');
  assert.equal(built.github.path, 'packs/weather');
  assert.doesNotThrow(() => validateSource(built.source));
  assert.match(built.source, /ctx\.llm\.chat/);
  assert.match(built.source, /天气播报/);
});

test('默认分支回落到 master，价格与赛道校验生效', async () => {
  const fetchImpl = fakeFetch({
    'https://raw.githubusercontent.com/acme/skills/master/SKILL.md': SKILL_MD,
  });
  const built = await buildGithubSkill({ repoUrl: 'acme/skills', fetchImpl });
  assert.equal(built.github.ref, 'master');
  assert.equal(built.manifest.pricing.book_diamonds, 18);
  await assert.rejects(() => buildGithubSkill({ repoUrl: 'acme/skills', priceDiamonds: 1, fetchImpl }),
    { code: 'INVALID_PRICE' });
  await assert.rejects(() => buildGithubSkill({ repoUrl: 'acme/skills', track: 'unknown', fetchImpl }),
    { code: 'INVALID_TRACK' });
});

test('仓库没有 SKILL.md 时返回明确错误', async () => {
  const fetchImpl = fakeFetch({});
  await assert.rejects(() => buildGithubSkill({ repoUrl: 'acme/empty', fetchImpl }),
    { code: 'SKILL_NOT_FOUND', statusCode: 404 });
});
