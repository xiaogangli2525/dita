'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { buildMockDom } = require('./visual-harness');
const core = require('../public/app-core');
function harness() {
  buildMockDom();
  const source = '<topic id="a"><title>Working title</title><body><p>Unsaved edit</p><image href="image.png"/></body></topic>';
  const disk = new Map([['main.ditamap', '<map/>'], ['a.dita', source.replace('Unsaved edit', 'Saved edit')]]);
  const state = { activePath: 'main.ditamap', filesMap: new Map([
    ['main.ditamap', { path: 'main.ditamap', current: '<map/>', disk: disk.get('main.ditamap') }],
    ['a.dita', { path: 'a.dita', current: source, disk: disk.get('a.dita') }]
  ]) };
  const map = { path: 'main.ditamap', title: 'Guide', children: [{ type: 'file', path: 'a.dita' }] };
  const pane = () => ({ classList: { remove() {}, toggle() {} } });
  let blob;
  const A = { state, ditaCore: core, dom: { editorPane: pane(), visualPane: pane(), previewPane: pane(), htmlPreviewPane: pane(), mdPreviewPane: pane(), htmlPreviewFrame: {} },
    api: { token: 'workspace', request: async url => {
      if (url === '/api/map/resolve') return { ok: true, json: async () => map };
      const request = new URL(url, 'http://localhost');
      const path = request.searchParams.get('path');
      if (request.pathname === '/api/file' && disk.has(path)) return new Response(disk.get(path));
      throw new Error('Unexpected disk read: ' + url);
    }, error: async () => 'failure' },
    setStatus(message, error) { A.status = message; A.failed = error; },
    showLoading() { A.loading = true; }, hideLoading() { A.loading = false; }
  };
  const sandbox = { window: { DitaDeliveryImages: require('../public/delivery/delivery-images'), DitaApp: A, DitaPublication: require('../public/publication-core'), DitaPublicationResolver: require('../public/publication-resolver'), DitaManualService: require('../public/manual-service'), addEventListener() {} }, Blob, AbortController, setTimeout: callback => callback(),
    URL: { createObjectURL(value) { blob = value; return 'blob:test'; }, revokeObjectURL() {} },
    document: { getElementById() { return null; }, body: { append() {} }, createElement() { return { click() {}, remove() {} }; } }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/browser-files.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/delivery/export.js'), 'utf8'), sandbox);
  A.manual = require('../public/manual-service').createManualService(A);
  let imageLoader = async () => 'data:image/png;base64,AAAA';
  const exporter = sandbox.window.DitaExport.createExportController(A, { loadImageBytes: (...args) => imageLoader(...args) });
  Object.assign(A, exporter);
  A.setImageLoader = loader => { imageLoader = loader; };
  return { A, output: async () => blob?.text() };
}
test('HTML download uses working buffers and embeds images just like preview', async () => {
  const { A, output } = harness();
  await A.exportMapToHtmlFile();
  const html = await output();
  assert.match(html, /Unsaved edit/);
  assert.match(html, /data:image\/png;base64,AAAA/);
  assert.doesNotMatch(html, /\/api\/asset/);
  assert.equal(A.loading, false);
  assert.equal(A.failed, undefined);
});
test('non-Map export does not leave the loading overlay active', async () => {
  const { A } = harness();
  A.state.activePath = 'a.dita';
  await A.previewMapHtml();
  assert.notEqual(A.loading, true);
  assert.equal(A.failed, true);
});
test('an unreadable image stops the download with a visible error', async () => {
  const { A, output } = harness();
  A.setImageLoader(async () => { throw new Error('image missing'); });
  await A.exportMapToHtmlFile();
  assert.equal(await output(), undefined);
  assert.equal(A.failed, true);
  assert.equal(A.loading, false);
});
test('a late Map capture cannot start a download after a newer preview', async () => {
  const { A } = harness();
  const capture = A.manual.capture;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0, downloads = 0;
  A.manual = { ...A.manual, async capture(...args) {
    const first = ++calls === 1;
    const snapshot = await capture(...args);
    if (first) await gate;
    return snapshot;
  } };
  A.downloadText = () => { downloads++; };
  const late = A.exportMapToHtmlFile();
  await A.previewMapHtml();
  release(); await late;
  assert.equal(calls, 2);
  assert.equal(downloads, 0);
  assert.match(A.status, /交付预览已更新/);
});
test('delivery stops reading assets on cancellation and detects same-size image edits', async () => {
  const { createImages } = require('../public/delivery/delivery-images');
  const controller = new AbortController(), reads = [];
  const images = new Map([['a.png', new Blob(['abc'])], ['b.png', new Blob(['xyz'])]]);
  const source = createImages({ async request(url, { signal }) {
    reads.push(url);
    assert.equal(signal, controller.signal);
    controller.abort();
    return new Response(new Blob(['abc']));
  } });
  await assert.rejects(source.verify(images, controller.signal), /已取消/);
  assert.equal(reads.length, 1);
  const changed = createImages({ request: async () => new Response(new Blob(['abd'])) });
  await assert.rejects(changed.verify(images, new AbortController().signal), /a.png.*图片已变化/);
});
