// run_module 动作：执行前登记请求编号，同一编号的并发重试只执行一次。
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createCommerceService } = require('../src/commerce');

const USER = { id: 'u_' + 'a'.repeat(32) };
const MODULE_ID = 'cap_acceptance';
const ELF_ID = 'elf_acceptance';

function makeDb() {
  const rows = [{
    id: MODULE_ID, slug: 'acceptance', name: '验收技能', track: 'writing', kind: 'skill',
    summary: '返回一段验收文本', price_diamonds: 0, developer_name: '验收开发者',
  }];
  return {
    execute: async (sql) => (String(sql).includes('FROM dev_skill_defs d') ? [rows, []] : [[]]),
  };
}

function makeStore() {
  const objects = new Map();
  const tx = {
    get: async (kind, id) => objects.get(kind + ':' + id) || null,
    put: async (kind, id, value) => { objects.set(kind + ':' + id, value); },
    remove: async (kind, id) => { objects.delete(kind + ':' + id); },
  };
  return { objects, transaction: async (env, fn) => fn(tx) };
}

function setup() {
  const db = makeDb();
  const store = makeStore();
  store.objects.set('elf:' + ELF_ID, {
    id: ELF_ID, ownerId: USER.id, name: '验收精灵', persona: '严谨', fear: '', habit: '',
    learnedSkills: [MODULE_ID], baseCapacity: 3,
  });
  store.objects.set('elf:elf_not_learned', {
    id: 'elf_not_learned', ownerId: USER.id, name: '新手精灵', persona: '', fear: '', habit: '',
    learnedSkills: [], baseCapacity: 3,
  });

  let calls = 0;
  const service = createCommerceService({
    db,
    store,
    settings: { enabled: true, sandboxOnly: false, allowSandbox: true },
    runModuleSkill: async ({ input }) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 40));
      return { run_id: 'run_' + calls, text: '技能书验收：' + String(input.topic || ''), llm_calls: 0, duration_ms: 40 };
    },
  });
  return { service, store, calls: () => calls };
}

function body(requestId, overrides = {}) {
  return {
    type: 'run_module',
    requestId,
    moduleId: MODULE_ID,
    elfId: ELF_ID,
    topic: '并发',
    input: { topic: '并发' },
    environment: 'Production',
    ...overrides,
  };
}

test('run_module：未学会的技能不能执行', async () => {
  const { service, calls } = setup();
  await assert.rejects(
    () => service.action(USER, body('req_0000000000000001', { elfId: 'elf_not_learned' })),
    (error) => error.code === 'MODULE_NOT_LEARNED',
  );
  assert.equal(calls(), 0);
});

test('run_module：并发重试同一编号只执行一次', async () => {
  const { service, calls } = setup();
  const [first, second] = await Promise.all([
    service.action(USER, body('req_0000000000000002')),
    service.action(USER, body('req_0000000000000002')),
  ]);
  assert.equal(calls(), 1);
  assert.equal(first.run.text, '技能书验收：并发');
  assert.deepEqual(first, second);
});

test('run_module：成功后同一编号重试直接复用结果', async () => {
  const { service, calls } = setup();
  const first = await service.action(USER, body('req_0000000000000003'));
  const second = await service.action(USER, body('req_0000000000000003'));
  assert.equal(calls(), 1);
  assert.deepEqual(first, second);
});
