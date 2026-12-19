'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { compose, start } = require('../public/application');
const store = require('../public/document-store');

test('document construction and frozen snapshots keep disk, Git base and undo ownership separate', () => {
  const file = store.createDocument({ path: 'a.dita', content: '<topic>disk</topic>', baseline: '<topic>git</topic>', gitStatus: 'modified' });
  store.editDocument(file, '<topic>working</topic>'); const snapshot = store.snapshotDocument(file);
  assert.equal(snapshot.dirty, true); assert.equal(snapshot.disk, '<topic>disk</topic>'); assert.equal(snapshot.baseline, '<topic>git</topic>');
  assert.equal(Object.hasOwn(snapshot, 'history'), false); assert.equal(Object.isFrozen(snapshot), true);
  store.travelHistory(file, 'undo'); assert.equal(file.current, file.disk); assert.equal(snapshot.current, '<topic>working</topic>');
  assert.throws(() => store.createDocument({ path: '', content: '' }), /路径/);
});

test('feature contexts expose only declared capabilities, resolve late services and limit writes', () => {
  const host = { state: {}, saving: false, secret: 'not a feature dependency' }; let firstContext;
  compose(host, [
    { name: 'first', ports: ['state', 'saving', 'second'], writable: ['saving'], create: context => { firstContext = context; return { read: () => context.second.value }; } },
    { name: 'second', ports: [], create: () => ({ value: 42 }) }
  ]);
  assert.equal(host.first.read(), 42); assert.equal(firstContext.secret, undefined); assert.equal(Object.isFrozen(firstContext), true);
  assert.throws(() => { firstContext.state = {}; }, TypeError); firstContext.saving = true; assert.equal(host.saving, true);
  assert.deepEqual(Object.keys(firstContext), ['state', 'saving', 'second']);
});

test('composition validates the full initialization plan before invoking a feature factory', () => {
  for (const bad of [
    { name: 'bad', ports: ['missing'], create() {} },
    { name: 'bad', ports: ['state', 'state'], create() {} },
    { name: 'bad', ports: [], requires: ['later'], create() {} },
    { name: 'bad', ports: [] },
    { name: 'bad', ports: ['state'], writable: ['missing'], create() {} }
  ]) {
    let installed = false; const host = { state: {} };
    assert.throws(() => compose(host, [{ name: 'first', ports: [], create: () => { installed = true; } }, bad]));
    assert.equal(installed, false); assert.equal(Object.hasOwn(host, 'first'), false);
  }
  assert.throws(() => compose({}, [{ name: 'first', create() {}, expose: ['later'] }, { name: 'later', create() {} }]), /重复/);
});

test('composition preserves live public getters without sharing controller state across applications', () => {
  const definition = { name: 'service', ports: [], expose: ['lastResult'], create() { let result = null; return { set: value => { result = value; }, get lastResult() { return result; } }; } };
  const first = compose({}, [definition]), second = compose({}, [definition]);
  first.service.set('first'); assert.equal(first.lastResult, 'first'); assert.equal(second.lastResult, null);
  assert.throws(() => compose(first, [definition]), /重复初始化/);
});

test('missing browser modules fail startup with a named dependency instead of partially wiring the app', () => {
  assert.throws(() => start({ state: {}, api: {}, ditaCore: {} }, {}, {}), /缺少功能工厂：manual/);
});

test('loading the delivery module registers a factory without touching DOM or the application facade', () => {
  let touched = 0;
  const window = new Proxy({}, { get(target, key) { if (key === 'DitaApp') touched++; return target[key]; } });
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/delivery/export'), 'utf8'), { window, document: new Proxy({}, { get() { throw Error('DOM touched during module load'); } }) });
  assert.equal(typeof window.DitaExport.createExportController, 'function'); assert.equal(touched, 0); assert.equal(Object.hasOwn(window, 'DitaApp'), false);
});

test('workspace modules register factories without reading the DOM or application facade at load time',()=>{
 for(const name of ['app-dom','workspace/document-tabs','workspace/workspace-view','workspace/workspace-controller','workspace/document-navigation','menu-controller','app-actions','editor/map-author-controller','ai/ai-authoring','ai/ai-context','ai/ai-connection']){
  const window=new Proxy({},{get(target,key){if(key==='DitaApp')throw Error('facade touched');return target[key];}});
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/'+name),'utf8'),{window,document:new Proxy({},{get(){throw Error('DOM touched');}})});
  assert.equal(Object.keys(window).length,1,name);
 }
});

test('domain modules stay independent of application, UI and filesystem controllers', () => {
  const directory = path.join(__dirname, '../public');
  for (const name of ['manual-core', 'manual-domain', 'xml-source', 'editor/map-source', 'map-context', 'document-store', 'footnotes-core', 'publication-core', 'publication-resolver', 'table-core', 'search-core', 'reference-paths', 'note-reuse-core']) {
    const source = fs.readFileSync(path.join(directory, name + '.js'), 'utf8');
    assert.doesNotMatch(source, /(?:window|root)\.DitaApp|require\(['"](?:\.\.?\/)+(?:editor\/|delivery\/)?(?:app|app-core|delivery-core|manual-service|application|editor-controller|export|workspace-shell|save|documents)(?:\.js)?['"]\)/, name);
  }
});

test('optional script manifest stays disjoint from startup and matches the worker and CLI rules', () => {
  const { manifest } = require('../public/feature-loader');
  const directory = path.resolve(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(directory, 'index.html'), 'utf8');
  const paths = Object.values(manifest).flat();
  assert.equal(paths.length, new Set(paths).size);
  for (const src of paths) {
    assert.equal(html.includes('src="' + src + '"'), false, src);
    assert.ok(fs.statSync(path.join(directory, src)).isFile(), src);
  }
  const worker = fs.readFileSync(path.join(directory, 'knowledge/knowledge-publish-worker.js'), 'utf8');
  const python = fs.readFileSync(path.join(directory, '../python/blink_kb/search.py'), 'utf8');
  const portable = fs.readFileSync(path.join(directory, '../scripts/build-blink-portable.js'), 'utf8');
  for (const source of [worker, python, manifest.knowledge.join(' '), portable]) {
    assert.ok(source.includes('knowledge-reader-search.js') && source.indexOf('knowledge-reader-search.js') < source.indexOf('knowledge-reader.js'));
    assert.ok(source.includes('knowledge-highlights.js') && source.indexOf('knowledge-highlights.js') < source.indexOf('knowledge-reader.js'));
  }
  for (const file of ['knowledge-retrieval.js', 'knowledge-search-profile.js', 'knowledge-baud.js', 'knowledge-evidence.js']) {
    for (const source of [worker, python, manifest.knowledge.join(' ')]) {
      assert.ok(source.indexOf(file) >= 0 && source.indexOf(file) < source.indexOf('knowledge-search.js'), file);
    }
    assert.ok(portable.includes(file));
  }
});

test('concurrent feature opens share one install and resume after the first failed dependency', async () => {
  const { manifest, createLoader } = require('../public/feature-loader');
  const calls = [], released = [];
  const load = createLoader(async path => {
    calls.push(path);
    if (calls.length === 2) throw Error('temporary');
  }, paths => () => released.push(paths.length));
  const first = load('ai');
  assert.equal(first, load('ai'));
  await assert.rejects(first, /temporary/);
  assert.deepEqual(calls, manifest.ai.slice(0, 2));
  await Promise.all([load('ai'), load('ai')]);
  await load('ai');
  assert.deepEqual(calls, [manifest.ai[0], manifest.ai[1], ...manifest.ai.slice(1)]);
  assert.deepEqual(released, [manifest.ai.length, manifest.ai.length - 1]);
});

test('editing the search query invalidates the in-flight response before the debounce fires', async t => {
  const { createSearchController } = require('../public/search');
  const previous = globalThis.document;
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const nodes = new Map();
  globalThis.document = { getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), { replaceChildren() {} }));
    return nodes.get(id);
  } };
  let resolveReply;
  const reply = new Promise(resolve => { resolveReply = resolve; });
  let calls = 0;
  const controller = createSearchController({
    state: { filesMap: new Map() }, events: { on() {} },
    api: { token: 'test', request() { calls++; return reply; } }
  });
  const input = nodes.get('contentSearchInput'), meta = globalThis.document.getElementById('contentSearchMeta');
  input.value = 'old';
  const pending = controller.search();
  input.value = 'new';
  input.dispatchEvent(new Event('input'));
  resolveReply({ ok: true, json: async () => ({ matches: [] }) });
  await pending;
  assert.doesNotMatch(meta.textContent, /0 个结果/);
  input.value = '';
  await controller.search();
  assert.match(meta.textContent, /搜索当前/);
  assert.equal(calls, 1);
});
