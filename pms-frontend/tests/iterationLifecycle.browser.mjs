// Isolated browser regression: real Vue/Element Plus/API client, mock HTTP data only.
// Install playwright and esbuild separately, then set PMS_BROWSER_TOOLS to that node_modules.
// PMS_CHROME may select an existing Chrome executable. No server or database is used.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(frontend, 'package.json'));
const tools = process.env.PMS_BROWSER_TOOLS;
const toolRequire = tools ? createRequire(path.join(path.resolve(tools), '__test.cjs')) : require;
const { chromium } = toolRequire('playwright');
const { build } = toolRequire('esbuild');
const { parse, compileScript, compileStyle } = require('@vue/compiler-sfc');
let css = await fs.readFile(path.join(frontend, 'node_modules/element-plus/dist/index.css'), 'utf8');
const component = path.join(frontend, 'src/components/ProjectIterations.vue');
const built = await build({
  stdin: {
    resolveDir: frontend,
    contents: `import {createApp,h,ref} from 'vue';
      import ElementPlus from 'element-plus';
      import Iterations from './src/components/ProjectIterations.vue';
      import {state} from './src/store';
      state.me={id:'manager'};
      const project=ref(window.fixture);
      window.setProject=value=>{project.value={...project.value,...value}};
      window.saved=0;
      createApp({setup:()=>()=>h(Iterations,{project:project.value,onSaved:()=>{
        window.saved++;project.value={...project.value,_version:project.value._version+1};
      }})}).use(ElementPlus).mount('#app');`,
  },
  bundle: true, write: false, format: 'iife', platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'vue-isolated', setup(builder) {
    builder.onLoad({ filter: /\.css$/ }, async ({ path: filename }) => {
      css += await fs.readFile(filename, 'utf8');
      return { contents: '', loader: 'js' };
    });
    builder.onLoad({ filter: /\.vue$/ }, async ({ path: filename }) => {
      if (filename !== component) return { contents: 'export default {render(){return null}}', loader: 'js' };
      const { descriptor } = parse(await fs.readFile(filename, 'utf8'), { filename });
      const script = compileScript(descriptor, { id: 'iterations-test', inlineTemplate: true });
      for (const style of descriptor.styles) css += compileStyle({ source: style.content, filename, id: 'iterations-test', scoped: false }).code;
      return { contents: script.content, loader: 'ts', resolveDir: path.dirname(filename) };
    });
  } }],
});
const bundle = built.outputFiles[0].text;
const browser = await chromium.launch({ headless: true, ...(process.env.PMS_CHROME ? { executablePath: process.env.PMS_CHROME } : {}) });
const errors = [];
const today = '2026-11-12';
let scenarioCount = 0;
async function scenario({ row = {}, manage = true, fail = false, delay = false } = {}) {
  const context = await browser.newContext({ timezoneId: 'Asia/Shanghai', viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-12T12:00:00+08:00') });
  let iteration = { id: 'i', name: 'Sprint', owner: 'manager', status: 'planned', start: '', end: '', description: 'keep description', ...row };
  const posts = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('http://pms.test/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/projects/p/iterations') {
      if (request.method() === 'GET') return route.fulfill({ json: [iteration] });
      assert.equal(request.method(), 'POST');
      const body = request.postDataJSON();
      posts.push(body);
      if (delay) await gate;
      if (fail) return route.fulfill({ status: 409, json: { detail: '版本冲突' } });
      iteration = { ...iteration, ...body };
      return route.fulfill({ json: { id: 'p', _version: body._version + 1 } });
    }
    if (url.pathname === '/bundle.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/style.css') return route.fulfill({ contentType: 'text/css', body: css });
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><link rel="stylesheet" href="/style.css"><div id="app" style="padding:24px"></div><script>window.fixture=${JSON.stringify({ id: 'p', owner: 'manager', members: {}, _version: 7, can_manage: manage, types: [{ id: 'type', states: [{ id: 'todo', category: 'todo' }] }], tasks: [{ id: 't', type_id: 'type', status: 'todo', iteration: 'Sprint', created_at: today, completed_at: null }] })}</script><script src="/bundle.js"></script>` });
    throw new Error('Unexpected network request: ' + request.url());
  });
  await page.goto('http://pms.test/');
  await page.getByRole('heading', { name: 'Sprint', exact: true }).waitFor();
  scenarioCount++;
  return { page, context, posts, release, iteration: () => iteration };
}
async function saved(page, value) { await page.waitForFunction(value => window.saved === value, value); }
try {
  const life = await scenario();
  await life.page.getByRole('button', { name: '开始迭代', exact: true }).click();
  await saved(life.page, 1);
  assert.equal(life.posts[0].start, today);
  assert.equal(life.posts[0].end, '');
  assert.equal(life.posts[0]._version, 7);
  assert.equal(life.posts[0].description, 'keep description');
  await life.page.getByRole('button', { name: '结束迭代', exact: true }).click();
  await saved(life.page, 2);
  assert.equal(life.posts[1].end, today);
  assert.equal(life.posts[1]._version, 8);
  await life.page.getByRole('button', { name: '重新开启迭代', exact: true }).click();
  await saved(life.page, 3);
  assert.equal(life.posts[2].status, 'active');
  assert.equal(life.posts[2].start, today);
  assert.equal(life.posts[2].end, today);
  assert.equal(life.posts[2]._version, 9);
  const svg = life.page.getByRole('img', { name: '迭代燃尽图' });
  assert.doesNotMatch(await svg.innerHTML(), /NaN|Infinity/);
  assert.equal(await svg.locator('circle').count(), 2);
  await fs.mkdir(path.join(frontend, '../output'), { recursive: true });
  await life.page.screenshot({ path: path.join(frontend, '../output/iteration-burndown-1440.png') });
  await life.page.setViewportSize({ width: 1024, height: 900 });
  await life.page.screenshot({ path: path.join(frontend, '../output/iteration-burndown-1024.png') });
  await life.context.close();

  const dated = await scenario({ row: { start: '2026-11-10', end: '2026-11-20' } });
  await dated.page.getByRole('button', { name: '开始迭代', exact: true }).click();
  await saved(dated.page, 1);
  assert.equal(dated.posts[0].start, '2026-11-10');
  assert.equal(dated.posts[0].end, '2026-11-20');
  await dated.page.getByRole('button', { name: '结束迭代', exact: true }).click();
  await saved(dated.page, 2);
  assert.equal(dated.posts[1].end, '2026-11-20');
  await dated.context.close();

  const readonly = await scenario({ manage: false });
  assert.equal(await readonly.page.getByRole('button', { name: /^(开始迭代|结束迭代|重新开启迭代)$/ }).count(), 0);
  assert.equal(readonly.posts.length, 0);
  await readonly.context.close();

  const conflict = await scenario({ fail: true });
  await conflict.page.getByRole('button', { name: '开始迭代', exact: true }).click();
  await conflict.page.getByText('版本冲突', { exact: true }).waitFor();
  assert.equal(await conflict.page.evaluate(() => window.saved), 0);
  assert.equal(conflict.iteration().status, 'planned');
  assert.equal(await conflict.page.getByRole('button', { name: '开始迭代', exact: true }).isEnabled(), true);
  await conflict.context.close();

  const duplicate = await scenario({ delay: true });
  const button = duplicate.page.getByRole('button', { name: '开始迭代', exact: true });
  await button.click();
  await button.dispatchEvent('click');
  assert.equal(duplicate.posts.length, 1);
  duplicate.release();
  await saved(duplicate.page, 1);
  assert.equal(duplicate.posts.length, 1);
  await duplicate.context.close();
  assert.deepEqual(errors, []);
  console.log(`PASS: ${scenarioCount} browser scenarios; lifecycle, dates, version, permission, conflict, duplicate click, single-day SVG and desktop screenshots`);
} finally {
  await browser.close();
}
