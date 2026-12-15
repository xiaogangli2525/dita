'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createPdfRenderer } = require('../lib/pdf-export');

function fixture(options = {}) {
  const calls = [], logs = [];
  const page = {
    setDefaultTimeout(ms) { calls.push(['defaultTimeout', ms]); },
    async setContent(html, config) { calls.push(['load', config]); assert.match(html, /Content-Security-Policy/); },
    async emulateMedia() {},
    async evaluate() { return calls.filter(call => call === 'evaluate').length ? '中文正文' : (calls.push('evaluate'), true); },
    async pdf() { calls.push('pdf'); return Buffer.from('%PDF-mock'); }
  };
  const browser = {
    async newContext(config) {
      calls.push(['context', config]);
      return { async route() {}, async newPage() { return page; } };
    },
    async close() { calls.push('close'); }
  };
  const settings = { launch: async config => { calls.push(['launch', config]); return browser; },
    ensureFonts: async text => { calls.push(['fonts', text]); },
    logger: { info: line => logs.push(line), warn: line => logs.push(line) }, ...options };
  return { calls, logs, page, browser, settings, render: createPdfRenderer(settings) };
}
test('PDF defaults provide separate cold-start and render budgets with non-content phase logs', async () => {
  const f = fixture({ env: {} });
  assert.equal((await f.render('<p>PRIVATE_DOCUMENT</p>')).toString(), '%PDF-mock');
  assert.equal(f.calls.find(call => call[0] === 'launch')[1].timeout, 60000);
  assert.equal(f.calls.find(call => call[0] === 'load')[1].timeout, 120000);
  assert.equal(f.calls.find(call => call[0] === 'defaultTimeout')[1], 120000);
  assert.deepEqual(f.calls.find(call => call[0] === 'context')[1], { javaScriptEnabled: false, serviceWorkers: 'block', acceptDownloads: false });
  for (const phase of ['Chromium 启动', '创建隔离页面', '加载页面', '等待字体与解码图片', '中文字体覆盖检查', '生成 PDF']) {
    assert.ok(f.logs.some(line => line.includes(phase)), phase);
  }
  assert.ok(f.logs.every(line => !line.includes('PRIVATE_DOCUMENT') && !line.includes('中文正文')));
  assert.equal(f.calls.filter(call => call === 'close').length, 1);
});
test('launch timeout is distinct from a missing browser; the next job may retry', async () => {
  const f = fixture(); let attempt = 0;
  const { launch } = f.settings;
  const render = createPdfRenderer({ ...f.settings, launch: config => {
    if (++attempt === 1) throw Object.assign(Error('cold launch stalled'), { name: 'TimeoutError' });
    if (attempt === 2) throw Error('executable does not exist');
    return launch(config);
  } });
  await assert.rejects(render('<p>sample</p>'), { status: 503, code: 'PDF_TIMEOUT', message: /Chromium 启动/ });
  await assert.rejects(render('<p>sample</p>'), { status: 503, message: /启动失败/ });
  assert.equal((await render('<p>sample</p>')).toString(), '%PDF-mock');
});
test('render timeout reports the stalled phase and releases the isolated browser', async () => {
  const f = fixture({ renderTimeoutMs: 20 });
  const pdf = f.page.pdf;
  f.page.pdf = () => new Promise(() => {});
  await assert.rejects(f.render('<p>sample</p>'), { status: 503, code: 'PDF_TIMEOUT', message: /生成 PDF/ });
  assert.equal(f.calls.filter(call => call === 'close').length, 1);
  f.page.pdf = pdf;
  assert.equal((await f.render('<p>sample</p>')).toString(), '%PDF-mock');
  assert.equal(f.calls.filter(call => call === 'close').length, 2);
});
test('cancelling a pending PDF job closes Chromium exactly once and rejects parallel jobs', async () => {
  const f = fixture();
  let entered;
  const ready = new Promise(resolve => { entered = resolve; });
  f.page.pdf = () => { entered(); return new Promise(() => {}); };
  const controller = new AbortController();
  const pending = f.render('<p>sample</p>', controller.signal);
  await ready;
  await assert.rejects(f.render('<p>other</p>'), { status: 429 });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.calls.filter(call => call === 'close').length, 1);
});
test('invalid configured budgets fall back; valid environment values reach the renderer', async () => {
  for (const [env, launch, load] of [[{ DITA_PDF_LAUNCH_TIMEOUT_MS: '0', DITA_PDF_RENDER_TIMEOUT_MS: 'Infinity' }, 60000, 120000],
    [{ DITA_PDF_LAUNCH_TIMEOUT_MS: '45000', DITA_PDF_RENDER_TIMEOUT_MS: '90000', DITA_CHROMIUM_EXECUTABLE: 'custom' }, 45000, 90000]]) {
    const f = fixture({ env });
    await f.render('<p>sample</p>');
    const config = f.calls.find(call => call[0] === 'launch')[1];
    assert.equal(config.timeout, launch);
    assert.equal(config.executablePath, env.DITA_CHROMIUM_EXECUTABLE);
    assert.equal(f.calls.find(call => call[0] === 'load')[1].timeout, load);
  }
});
test('abort during a delayed cold launch cleans up the eventual Chromium instance', async () => {
  const f = fixture();
  let ready;
  const launched = new Promise(resolve => { ready = resolve; });
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const render = createPdfRenderer({ ...f.settings, launch: async config => { ready(); await wait; return f.settings.launch(config); } });
  const controller = new AbortController();
  const pending = render('<p>sample</p>', controller.signal);
  await launched;
  controller.abort();
  release();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.calls.filter(call => call === 'close').length, 1);
  assert.equal(f.calls.some(call => call[0] === 'context'), false);
});
test('broken images and slow browser protocols remain distinct failures', async () => {
  const f = fixture();
  f.page.evaluate = async () => false;
  await assert.rejects(f.render('<img src="bad">'), { status: 400, message: /图片无法解码/ });
  f.page.evaluate = async () => { throw Object.assign(Error('protocol duration exceeded'), { name: 'TimeoutError' }); };
  await assert.rejects(f.render('<p>sample</p>'), { status: 503, code: 'PDF_TIMEOUT', message: /等待字体与解码图片/ });
});

test('a malformed PDF request fails with a client error before launching Chromium', async () => {
  const { handlePdfExport } = require('../lib/pdf-export');
  for (const value of [null, [], {}, { html: 1 }, { html: '<p>测试</p>', publication: {} }]) {
    await assert.rejects(handlePdfExport({ method: 'POST' }, {}, '/api/export/pdf',
      { readJson: async () => value }), { status: 400 });
  }
});
