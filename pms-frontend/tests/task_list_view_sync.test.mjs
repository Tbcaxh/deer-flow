// Run with Node >= 22.18: node --test frontend/tests/task_list_view_sync.test.mjs
// 组件级回归：真实 TaskList.vue 脚本 + 真实工具函数，仅替换 HTTP 与 store。
// 覆盖：后台偏好同步回写旧视图、跨项目批量变更迭代候选、切换上下文残留搜索词。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { sharedIterations } from '../src/utils/iterations.ts';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeRequire = createRequire(path.join(frontend, 'package.json'));
const Vue = nodeRequire('vue');
const ts = nodeRequire('typescript');
const { parse, compileScript } = nodeRequire('@vue/compiler-sfc');

/* ---------- 浏览器环境桩 ---------- */
const storage = new Map();
const localStorage = {
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.localStorage = localStorage;
globalThis.window = { innerWidth: 1440, addEventListener() {}, removeEventListener() {} };
globalThis.document = {
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  createElement: () => ({ getContext: () => null }),
};
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);

/* ---------- 消息与 HTTP 桩 ---------- */
const messages = [];
let apiHandler = async () => null;
let calls = [];
const ElMessage = {
  success: (text) => messages.push({ type: 'success', text }),
  error: (text) => messages.push({ type: 'error', text }),
  warning: (text) => messages.push({ type: 'warning', text }),
  info: (text) => messages.push({ type: 'info', text }),
};
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const api = (route, method = 'GET', body) => {
  calls.push({ path: route, method, body });
  return apiHandler(route, method, body);
};
const run = async (action, success) => {
  try {
    await action();
    if (success) ElMessage.success(success);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '操作失败');
  }
};

/* ---------- store 桩 ---------- */
const state = Vue.reactive({
  me: { id: 'user-1' },
  projects: [],
  users: [],
  categories: { todo: '未开始', doing: '进行中', done: '已完成' },
  priorityModes: [{ id: 'default', default_option: 'medium', options: [] }],
});
const storeMock = {
  state,
  userName: (id) => id || '未设置',
  formatDate: (value) => value || '',
  priorityNames: { high: '高', medium: '中', low: '低' },
  priorityLabels: () => ({ high: '高', medium: '中', low: '低' }),
  priorityOptions: () => [{ id: 'high', name: '高' }, { id: 'medium', name: '中' }],
  taskDone: (task) => task.status === 'done',
};

/* ---------- 迷你 loader：真实 .ts 工具函数 + 桩组件 ---------- */
const apiFile = path.join(frontend, 'src/api.ts');
const storeFile = path.join(frontend, 'src/store.ts');
const vueMock = { ...Vue, onMounted() {}, onUnmounted() {}, onUpdated() {} };
const elementMock = {
  ElMessage,
  ElMessageBox: { confirm: async () => {}, prompt: async () => ({ value: '' }) },
};
const catchAll = () => ({});
const cache = new Map();
function resolveModule(id, fromFile) {
  if (id === 'vue') return { kind: 'value', value: vueMock };
  if (id === 'element-plus') return { kind: 'value', value: elementMock };
  if (id.startsWith('@element-plus/icons-vue')) return { kind: 'value', value: new Proxy({}, { get: () => catchAll }) };
  if (!id.startsWith('.')) return { kind: 'value', value: {} };
  const base = path.resolve(path.dirname(fromFile), id);
  for (const candidate of [base, base + '.ts', base + '.vue', path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return { kind: 'file', file: candidate };
  }
  return { kind: 'value', value: {} };
}
function requireModule(id, fromFile) {
  const resolved = resolveModule(id, fromFile);
  if (resolved.kind === 'value') return resolved.value;
  const file = resolved.file;
  if (file === apiFile) return { api, run, ApiError };
  if (file === storeFile) return storeMock;
  if (file.endsWith('.vue')) return { default: {} };
  if (!file.endsWith('.ts')) return {};
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} };
  cache.set(file, module);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  new Function('require', 'module', 'exports', code)((nestedId) => requireModule(nestedId, file), module, module.exports);
  return module.exports;
}
const component = path.join(frontend, 'src/components/TaskList.vue');
const descriptor = parse(readFileSync(component, 'utf8'), { filename: component }).descriptor;
const compiled = compileScript(descriptor, { id: 'task-list-sync' });
const scriptModule = { exports: {} };
new Function('require', 'module', 'exports', ts.transpileModule(compiled.content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText)((id) => requireModule(id, component), scriptModule, scriptModule.exports);
const TaskList = scriptModule.exports.default;

/* ---------- 场景搭建 ---------- */
const taskType = {
  id: 'task', name: '任务', icon: '✓', priority_mode_id: 'default',
  states: [{ id: 'todo', name: '未开始', category: 'todo' }, { id: 'done', name: '已完成', category: 'done' }],
  fields: [{ key: 'check', name: '检查项', type: 'text' }],
};
const makeTask = (patch) => ({
  id: 'task-' + (patch.project_id || 'p') + (patch.title || ''), project_id: 'project-1', type_id: 'task',
  title: '默认任务', number: 1, status: 'todo', owner: 'user-1', created_by: 'user-1',
  participants: [], dependencies: [], line_ids: [], allowed_roles: [], tags: [], fields: {}, priority: 'medium',
  can_edit: true, _version: 1, archived_at: null, iteration: '', ...patch,
});
const makeProject = (id, iterations) => ({
  id, name: id, owner: 'user-1', members: {}, roles: {}, lines: [], can_manage: true, _version: 1,
  iterations: iterations.map((row) => row.name), iteration_details: iterations,
  types: [taskType], tasks: [], label_schemes: {}, field_defs: [], fields: {}, notify_events: [],
  status: 'normal', visibility: 'related', start: '', end: '', created_at: '', created_by: 'user-1',
  description: '', status_description: '',
});

function mount({ props: values = {}, preferences = {}, views = [] } = {}) {
  calls = [];
  messages.length = 0;
  apiHandler = async (route, method) => {
    if (route.startsWith('/task-views')) return views;
    if (route.startsWith('/view-preferences')) {
      if (method === 'PUT') return {};
      return typeof preferences.get === 'function' ? preferences.get(route) : preferences.value ?? null;
    }
    return {};
  };
  const props = Vue.reactive({
    tasks: [], types: [taskType], presentation: 'list', contextKey: '', ...values,
  });
  const bindings = TaskList.setup(props, { expose() {}, emit() {} });
  return { props, bindings };
}
const settle = async () => {
  for (let index = 0; index < 12; index += 1) await Vue.nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let index = 0; index < 12; index += 1) await Vue.nextTick();
};
const lastPut = () => calls.filter((call) => call.path === '/view-preferences' && call.method === 'PUT').at(-1);

/* ---------- 1. 后台偏好同步不得撤销刚选的视图 ---------- */
test('偏好同步返回时保留等待期间设置的配置及选中的视图', async () => {
  storage.clear();
  // 该迭代此前保存过「我负责的任务」，用户切回后才发起同步。
  storage.set('pms-preference:user-1:project-1:list:iteration-2', JSON.stringify({ selected: 'builtin:owner' }));
  let releasePreference;
  const { props, bindings } = mount({
    props: { project: makeProject('project-1', []), contextKey: 'iteration-1' },
    preferences: {
      get: (route) => new URLSearchParams(route.split('?')[1]).get('context') === 'iteration-2'
        ? new Promise((resolve) => { releasePreference = resolve; })
        : null,
    },
  });
  await settle();
  props.contextKey = 'iteration-2';
  await Vue.nextTick();
  assert.equal(bindings.selected.value, 'builtin:owner', '本地偏好先回显');

  bindings.changeTreeMode('flat');
  bindings.choose('builtin:open', true); // 用户切到「未完成的任务」
  assert.equal(bindings.selected.value, 'builtin:open');

  releasePreference({ selected: 'builtin:owner' }); // 延迟的偏好 GET 才返回
  await settle();
  assert.equal(bindings.selected.value, 'builtin:open', '后台同步不得把页面跳回旧视图');
  assert.equal(lastPut().body.preference.selected, 'builtin:open', '保存的应是用户较新的选择');
  assert.equal(lastPut().body.preference.view_configs['builtin:owner'].hierarchy, 'flat');
  bindings.choose('builtin:owner', true);
  assert.equal(bindings.config.value.hierarchy, 'flat');
  assert.equal(props.contextKey, 'iteration-2');
});

test('用户未操作时仍按远端偏好恢复视图', async () => {
  storage.clear();
  const { bindings } = mount({
    props: { project: makeProject('project-1', []), contextKey: 'iteration-3' },
    preferences: { value: { selected: 'builtin:done', hidden_views: ['builtin:open'], view_order: ['builtin:done'] } },
  });
  await settle();
  assert.equal(bindings.selected.value, 'builtin:done');
  assert.deepEqual([...bindings.hiddenViews.value], ['builtin:open']);
  assert.deepEqual([...bindings.viewOrder.value], ['builtin:done']);
});

/* ---------- 2. 跨项目批量变更迭代 ---------- */
test('sharedIterations 只保留全部项目共有的迭代，并保持推荐排序', () => {
  const iter = (name, status, start) => ({ id: name, name, status, start });
  const shared = sharedIterations([
    [iter('公共迭代', 'active', '2026-12-01'), iter('甲项目迭代', 'active', '2026-12-02'), iter('公共迭代', 'closed', '')],
    [iter('公共迭代', 'closed', ''), iter('乙项目迭代', 'active', '2026-12-03')],
    [iter('公共迭代', 'planned', '')],
  ]);
  assert.deepEqual(shared.map((row) => row.name), ['公共迭代']);
  assert.equal(shared[0].status, 'active', '同名迭代保留首次出现的定义');
  assert.deepEqual(sharedIterations([[iter('甲', 'active', ''), iter('甲', 'closed', '')]]).map((row) => row.name), ['甲']);
  assert.deepEqual(sharedIterations([[iter('甲', 'active', '')], [iter('乙', 'active', '')]]), []);
  assert.deepEqual(sharedIterations([]), []);
});

test('跨项目批量变更迭代只提供交集候选，并拦截只属于单个项目的迭代', async () => {
  const shared = { id: 'shared', name: '公共迭代', status: 'active', start: '2026-12-01' };
  const onlyA = { id: 'only-a', name: '甲项目迭代', status: 'active', start: '2026-12-02' };
  const onlyB = { id: 'only-b', name: '乙项目迭代', status: 'active', start: '2026-12-03' };
  state.projects = [
    makeProject('project-a', [shared, onlyA]),
    makeProject('project-b', [shared, onlyB]),
  ];
  const taskA = makeTask({ id: 'a1', project_id: 'project-a', title: '甲任务' });
  const taskB = makeTask({ id: 'b1', project_id: 'project-b', title: '乙任务' });
  const { bindings } = mount({ props: { tasks: [taskA, taskB] } });
  await settle();
  // 任务列表刷新会清空勾选，先让数据集稳定再模拟用户勾选。
  bindings.selection.value = { 全部任务: [taskA, taskB] };
  bindings.batchKind.value = 'attribute';
  bindings.batchField.value = 'iteration';
  await settle();

  assert.deepEqual(bindings.batchIterationOptions.value.map((row) => row.name), ['公共迭代']);
  assert.match(bindings.batchIterationHint.value, /共同迭代/);

  bindings.batchValue.value = '甲项目迭代';
  await bindings.submitBatch();
  assert.equal(calls.filter((call) => call.path === '/tasks/batch').length, 0, '无效迭代不再发请求');
  assert.ok(messages.some((message) => message.type === 'error' && /按项目分别修改/.test(message.text)));

  bindings.batchValue.value = '公共迭代';
  await bindings.submitBatch();
  const batch = calls.filter((call) => call.path === '/tasks/batch');
  assert.equal(batch.length, 1);
  assert.equal(batch[0].body.patch.iteration, '公共迭代');
});

test('没有共同迭代时阻止空白提交，明确选择后可清空迭代', async () => {
  state.projects = [
    makeProject('project-a', [{ id: 'only-a', name: '甲项目迭代', status: 'active' }]),
    makeProject('project-b', [{ id: 'only-b', name: '乙项目迭代', status: 'active' }]),
  ];
  const taskA = makeTask({ id: 'a1', project_id: 'project-a' });
  const taskB = makeTask({ id: 'b1', project_id: 'project-b' });
  const { bindings } = mount({ props: { tasks: [taskA, taskB] } });
  await settle();
  // 任务列表刷新会清空勾选，先让数据集稳定再模拟用户勾选。
  bindings.selection.value = { 全部任务: [taskA, taskB] };
  bindings.batchKind.value = 'attribute';
  bindings.batchField.value = 'iteration';
  await settle();
  assert.deepEqual(bindings.batchIterationOptions.value, []);
  assert.match(bindings.batchIterationHint.value, /没有共同迭代/);

  await bindings.submitBatch();
  assert.equal(calls.filter((call) => call.path === '/tasks/batch').length, 0);
  bindings.batchValue.value = false; // 选择「清空迭代」
  await bindings.submitBatch();
  const batch = calls.filter((call) => call.path === '/tasks/batch');
  assert.equal(batch.length, 1);
  assert.equal(batch[0].body.patch.iteration, '');
});

/* ---------- 3. 切换迭代后不再沿用旧搜索词 ---------- */
test('切换迭代上下文时清空搜索输入与已生效的搜索条件', async () => {
  const tasks = [makeTask({ id: 't1', title: '登录接口联调' }), makeTask({ id: 't2', title: '权限校验' })];
  const { props, bindings } = mount({ props: { tasks, contextKey: 'iteration-1' } });
  await settle();
  bindings.quickSearchDraft.value = '登录';
  bindings.quickSearch.value = '登录';
  bindings.page.value = 2;
  await Vue.nextTick();
  assert.deepEqual(bindings.filtered.value.map((task) => task.id), ['t1']);

  props.contextKey = 'iteration-2'; // 切到第二个迭代
  await settle();
  assert.equal(bindings.quickSearch.value, '');
  assert.equal(bindings.quickSearchDraft.value, '');
  assert.equal(bindings.page.value, 1);
  assert.deepEqual(bindings.filtered.value.map((task) => task.id), ['t1', 't2'], '新迭代显示全部任务');
});

test('同一上下文内保留用户输入的搜索词', async () => {
  const tasks = [makeTask({ id: 't1', title: '登录接口联调' }), makeTask({ id: 't2', title: '权限校验' })];
  const { props, bindings } = mount({ props: { tasks, contextKey: 'iteration-1' } });
  await settle();
  bindings.quickSearchDraft.value = '登录';
  bindings.quickSearch.value = '登录';
  props.tasks = [...tasks, makeTask({ id: 't3', title: '登录界面' })];
  await settle();
  assert.equal(bindings.quickSearch.value, '登录');
  assert.deepEqual(bindings.filtered.value.map((task) => task.id), ['t1', 't3']);
});
