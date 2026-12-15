// 隔离浏览器流程验证：真实 Vue/Element Plus/TaskList，HTTP 仅桩数据。
// 需要 node_modules 中有 playwright（root `npm install`），PMS_CHROME 可指定本机 Chrome。
// 运行：node frontend/tests/taskListFlows.browser.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(frontend, 'package.json'));
const { chromium } = require('playwright');

const PORT = Number(process.env.PMS_HARNESS_PORT || 5199);
const base = `http://127.0.0.1:${PORT}`;
const chrome =
  process.env.PMS_CHROME ||
  (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);

const taskType = {
  id: 'task', name: '任务', icon: '✓', priority_mode_id: 'default',
  states: [
    { id: 'todo', name: '未开始', category: 'todo' },
    { id: 'doing', name: '进行中', category: 'doing' },
    { id: 'done', name: '已完成', category: 'done' },
  ],
  fields: [],
};
const task = (patch) => ({
  id: 'task-' + patch.title, project_id: 'project-a', type_id: 'task', title: patch.title, number: patch.number || 1,
  status: 'todo', owner: 'user-1', created_by: 'user-1', participants: [], dependencies: [], line_ids: [],
  allowed_roles: [], tags: [], fields: {}, priority: 'medium', can_edit: true, _version: 1,
  archived_at: null, iteration: '', source_number: '', ...patch,
});
const project = (id, iterations) => ({
  id, name: id, owner: 'user-1', members: {}, roles: {}, lines: [], can_manage: true, _version: 1,
  iterations: iterations.map((row) => row.name), iteration_details: iterations, types: [taskType], tasks: [],
  label_schemes: {}, field_defs: [], fields: {}, notify_events: [], status: 'normal', visibility: 'related',
  start: '', end: '', created_at: '', created_by: 'user-1', description: '', status_description: '',
});

const server = spawn(process.execPath, [path.join(frontend, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: frontend, stdio: 'ignore',
});
async function waitForServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(`${base}/tests/harness/task-list.html`);
      if (response.ok) return;
    } catch { /* 尚未就绪 */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Vite 开发服务器启动超时');
}

const requests = [];
let preference = null;
let holdPreference = false;
let releasePreference = null;
let savedPreference = null;

async function newPage(browser, init) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN' });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const routePath = new URL(request.url()).pathname.replace(/^\/api/, '');
    requests.push({ path: routePath, method: request.method(), body: request.postDataJSON?.() ?? null });
    if (routePath.startsWith('/task-views')) return route.fulfill({ json: [] });
    if (routePath.startsWith('/view-preferences')) {
      if (request.method() === 'PUT') {
        savedPreference = request.postDataJSON();
        return route.fulfill({ json: {} });
      }
      if (holdPreference) await new Promise((resolve) => { releasePreference = resolve; });
      return route.fulfill({ json: preference });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto(`${base}/tests/harness/task-list.html`);
  await page.waitForFunction(() => !!window.__taskList);
  return { page, errors };
}

async function run() {
  await waitForServer();
  const browser = await chromium.launch({ headless: true, ...(chrome ? { executablePath: chrome } : {}) });
  const results = [];
  try {
    /* ---------- 流程 1：后台偏好同步不得撤销刚选的视图 ---------- */
    {
      holdPreference = false;
      preference = null;
      savedPreference = null;
      const { page, errors } = await newPage(browser, () => {
        localStorage.setItem('pms-preference:user-1:project-a:list:iteration-2', JSON.stringify({ selected: 'builtin:owner' }));
      });
      // 先在第一个迭代完成一次加载（列表已可见），再切回有本地偏好的迭代并让偏好 GET 延迟。
      await page.evaluate((config) => window.__taskList.mount(config), {
        props: { types: [taskType], project: project('project-a', []), contextKey: 'iteration-1', tasks: [task({ title: '甲任务' })] },
        projects: [project('project-a', [])],
      });
      const tabs = page.getByRole('tab');
      await tabs.filter({ hasText: '我负责的任务' }).waitFor();
      preference = { selected: 'builtin:owner' };
      holdPreference = true;
      await page.evaluate(() => window.__taskList.set({ contextKey: 'iteration-2' }));
      await page.waitForFunction(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent?.includes('我负责的任务'));
      // 延迟偏好 GET 未返回时，用户切到「未完成的任务」
      await tabs.filter({ hasText: '未完成的任务' }).click();
      await page.waitForFunction(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent?.includes('未完成的任务'));
      releasePreference?.();
      holdPreference = false;
      await page.waitForTimeout(500);
      const active = await page.locator('[role=tab][aria-selected=true]').innerText();
      assert.match(active, /未完成的任务/, '后台同步返回后不得跳回旧视图');
      assert.equal(savedPreference?.preference?.selected, 'builtin:open', '保存的应是较新的选择');
      assert.deepEqual(errors, []);
      results.push('流程1 通过：延迟偏好返回后仍停在用户新选的视图，并保存新选择');
      await page.context().close();
    }

    /* ---------- 流程 2：跨项目批量变更迭代不提供单项目迭代 ---------- */
    {
      holdPreference = false;
      preference = null;
      requests.length = 0;
      const shared = { id: 'shared', name: '公共迭代', status: 'active', start: '2026-12-01' };
      const { page, errors } = await newPage(browser);
      await page.evaluate((config) => window.__taskList.mount(config), {
        props: {
          types: [taskType], contextKey: '',
          tasks: [
            task({ title: '甲任务', project_id: 'project-a', number: 1 }),
            task({ title: '乙任务', project_id: 'project-b', number: 2 }),
          ],
        },
        projects: [
          project('project-a', [shared, { id: 'only-a', name: '甲项目迭代', status: 'active', start: '2026-12-02' }]),
          project('project-b', [shared, { id: 'only-b', name: '乙项目迭代', status: 'active', start: '2026-12-03' }]),
        ],
      });
      await page.getByLabel('选择任务：甲任务').check();
      await page.getByLabel('选择任务：乙任务').check();
      await page.getByRole('button', { name: '变更属性' }).click();
      const dialog = page.getByRole('dialog', { name: '批量变更属性' });
      await dialog.waitFor();
      await dialog.locator('.el-select').first().click();
      await page.getByRole('option', { name: '迭代', exact: true }).click();
      await page.waitForTimeout(400);
      const iterationSelect = dialog.locator('.el-select').nth(1);
      await iterationSelect.click();
      await page.waitForTimeout(300);
      const options = await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').allInnerTexts();
      assert.deepEqual(options.filter((text) => text.trim()), ['公共迭代 · 进行中', '清空迭代'], '迭代候选含共同迭代与清空迭代');
      await page.getByRole('option', { name: '公共迭代 · 进行中', exact: true }).click();
      assert.match(await dialog.innerText(), /共同迭代/, '给出共同迭代说明');
      await dialog.getByRole('button', { name: '确认变更' }).click();
      await page.waitForTimeout(300);
      const batchRequests = requests.filter((request) => request.path === '/tasks/batch');
      assert.equal(batchRequests.length, 1, '合法迭代可以提交');
      assert.equal(batchRequests[0].body.patch.iteration, '公共迭代');
      assert.deepEqual(errors, []);
      results.push('流程2 通过：跨项目迭代候选仅含共同迭代，提交成功');
      requests.length = 0;
      await page.getByLabel('选择任务：甲任务').check();
      await page.getByLabel('选择任务：乙任务').check();
      await page.getByRole('button', { name: '变更属性' }).click();
      await dialog.waitFor();
      await dialog.locator('.el-select').first().click();
      await page.getByRole('option', { name: '迭代', exact: true }).click();
      await page.waitForTimeout(400);
      await dialog.locator('.el-select').nth(1).click();
      await page.getByRole('option', { name: '清空迭代', exact: true }).click();
      await dialog.getByRole('button', { name: '确认变更' }).click();
      await page.waitForTimeout(300);
      const clearRequests = requests.filter((request) => request.path === '/tasks/batch');
      assert.equal(clearRequests.length, 1, '清空迭代可以提交');
      assert.equal(clearRequests[0].body.patch.iteration, '', '清空迭代提交空迭代值');
      results.push('流程2 通过：清空迭代提交 patch.iteration 为空');
      await page.context().close();
    }

    /* ---------- 流程 3：切换迭代后不再沿用旧搜索词 ---------- */
    {
      const { page, errors } = await newPage(browser);
      await page.evaluate((config) => window.__taskList.mount(config), {
        props: {
          types: [taskType], project: project('project-a', []), contextKey: 'iteration-1',
          tasks: [task({ title: '登录接口联调', iteration: 'iteration-1' }), task({ title: '权限校验', iteration: 'iteration-1', number: 2 })],
        },
        projects: [project('project-a', [])],
      });
      const search = page.getByLabel('搜索任务标题或编号');
      await search.fill('登录');
      await search.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('.task-data-table tbody tr').length === 1);
      await page.evaluate(() => window.__taskList.set({
        contextKey: 'iteration-2',
        tasks: [
          { id: 'task-新迭代甲', project_id: 'project-a', type_id: 'task', title: '新迭代任务甲', number: 11, status: 'todo', owner: 'user-1', created_by: 'user-1', participants: [], dependencies: [], line_ids: [], allowed_roles: [], tags: [], fields: {}, priority: 'medium', can_edit: true, _version: 1, archived_at: null, iteration: 'iteration-2' },
          { id: 'task-新迭代乙', project_id: 'project-a', type_id: 'task', title: '新迭代任务乙', number: 12, status: 'todo', owner: 'user-1', created_by: 'user-1', participants: [], dependencies: [], line_ids: [], allowed_roles: [], tags: [], fields: {}, priority: 'medium', can_edit: true, _version: 1, archived_at: null, iteration: 'iteration-2' },
        ],
      }));
      await page.waitForFunction(() => document.querySelectorAll('.task-data-table tbody tr').length >= 2, null, { timeout: 5000 })
        .catch(() => {});
      assert.equal(await search.inputValue(), '', '切换迭代后清空搜索输入');
      const rows = await page.locator('.task-data-table tbody tr').count();
      assert.ok(rows >= 2, `切换迭代后应显示新迭代的全部任务，实际 ${rows} 行`);
      assert.deepEqual(errors, []);
      results.push('流程3 通过：切换迭代后搜索词清空，新迭代任务正常显示');
      await page.context().close();
    }
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(results.join('\n'));
}

run().catch(async (error) => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  server.kill();
  console.error(error);
  process.exitCode = 1;
});
