'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createManualService } = require('../public/manual-service');
const { createDraftStore } = require('../public/draft-store');
const { createReleaseStore } = require('../public/delivery/release-store');
const domain = require('../public/manual-core');
const notes = require('../public/footnotes-core');
const publication = require('../public/publication-core');
const { findMatches } = require('../public/search-core');
function storage() {
  const map = new Map(); return { get length() { return map.size; }, key: index => [...map.keys()][index], getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}
function app() {
  const source = '<topic id="t"><body><p>Command<fn conref="shared.dita#s/n"/></p><p><xref href="shared.dita#s/n" type="fn"/></p></body></topic>';
  const resource = '<topic id="s"><body><section product="M100"><fn id="n">SHARED</fn></section></body></topic>';
  const state = { root: '/docs', currentBranch: 'main', activePath: 'main.ditamap', filesMap: new Map([
    ['main.ditamap', { path: 'main.ditamap', current: '<map/>', disk: '<map/>', dirty: false }],
    ['topic.dita', { path: 'topic.dita', current: source, disk: source, dirty: false }],
    ['shared.dita', { path: 'shared.dita', current: resource.replace('SHARED', 'WORKING'), disk: resource, dirty: true }],
    ['other.dita', { path: 'other.dita', current: '<topic>dirty</topic>', disk: '<topic/>', dirty: true }]
  ]) };
  const A = { state, project: { value: { schema: 1, models: ['M100', 'M200'] }, expectedContent: 'config' },
    api: { token: 'one', request: async url => { assert.equal(url, '/api/map/resolve'); return { ok: true, json: async () => ({ title: 'Function', children: [{ type: 'file', path: 'topic.dita' }] }) }; }, error: async () => 'failed' } };
  return A;
}
test('manual snapshot shares buffers, dependency save scope and the exact note publication origins', async () => {
  const A = app(), service = createManualService(A), snapshot = await service.capture();
  assert.deepEqual([...snapshot.files.keys()], ['topic.dita', 'shared.dita']);
  assert.deepEqual(service.saveCandidates(snapshot).map(file => file.path), ['shared.dita']);
  assert.match(snapshot.files.get('shared.dita').current, /WORKING/);
  const data = service.listNotes(snapshot, 'M100');
  assert.equal(data.notes.length, data.report.included);
  const external = data.notes.find(note => note.reused);
  assert.equal(external.sourceNote.path, 'shared.dita');
  assert.equal(external.sourceNote.source, A.state.filesMap.get('shared.dita').current);
  A.state.filesMap.get('shared.dita').current += ' ';
  assert.equal(service.current(snapshot), false);
});

test('delivery defaults to the selected manual only for its own topics', () => {
  const A = app();
  A.state.maps = [{ path: 'main.ditamap', children: [{ type: 'file', path: 'topic.dita' }] }];
  A.state.selectedMap = 'main.ditamap';
  const service = createManualService(A);
  for (const [active, expected] of [['main.ditamap', 'main.ditamap'], ['topic.dita', 'main.ditamap'],
    ['independent.dita', 'independent.dita'], ['other.ditamap', 'other.ditamap']]) {
    A.state.activePath = active;
    assert.equal(service.scopePath(), expected);
  }
});
test('manual snapshots become stale after save acknowledgements, project updates and workspace switches', async () => {
  for (const change of [A => { A.state.filesMap.get('shared.dita').disk += ' '; }, A => { A.project.expectedContent = 'next'; }, A => { A.api.token = 'next'; }, A => { A.state.filesMap.delete('topic.dita'); }]) {
    const A = app(), service = createManualService(A), snapshot = await service.capture(); change(A); assert.equal(service.current(snapshot), false);
  }
});
test('project registry rejects typos during delivery while source notes remain editable', async () => {
  const A = app(); A.state.filesMap.get('shared.dita').current = A.state.filesMap.get('shared.dita').current.replace('M100', 'M1O0');
  const service = createManualService(A), snapshot = await service.capture();
  assert.throws(() => service.prepare(snapshot), /未登记型号/);
  assert.equal(service.listNotes(snapshot).notes.length, 2);
  assert.deepEqual(domain.checkModels(['M100', 'M1O0'], A.project.value), ['M1O0']);
  assert.throws(() => domain.validateProject({ schema: 1, models: ['M100', 'M100'] }), /重复/);
  assert.throws(() => domain.validateProject({ schema: 1, models: ['M 100'] }), /型号/);
});
test('confirmed common notes retain unrelated metadata and remain distinct from unknown applicability', () => {
  const source = '<topic id="t"><body><p>Context<fn otherprops="market(cn)">Note &amp; text</fn></p></body></topic>';
  const note = notes.listFootnotes(source)[0];
  const updated = notes.updateFootnote(source, note, { content: note.text, common: true });
  assert.match(updated, /market\(cn\) applicability\(common\)/);
  const data = publication.prepareTopic(updated, 'a.dita', 'M100');
  assert.equal(data.report.included, 1); assert.equal(data.report.unmarked, 0);
  assert.equal(notes.listFootnotes(updated)[0].common, true);
  const inherited = '<topic><body product="M100"><p><fn>Restricted</fn></p></body></topic>', restricted = notes.listFootnotes(inherited)[0];
  assert.equal(notes.filterNotes([restricted], 'M200').length, 0);
  assert.throws(() => notes.updateFootnote(inherited, restricted, { content: restricted.text, common: true }), /祖先条件/);
  assert.throws(() => publication.prepareTopic(inherited.replace('<fn>', '<fn otherprops="applicability(common)">'), 'a.dita'), /通用注脚与型号条件冲突/);
});
test('drafts are isolated by repository and branch and retain their comparison base', () => {
  const data = storage(), store = createDraftStore(data), scope = { root: '/repo-a', branch: 'main' };
  const file = { path: 'topic.dita', current: '<topic>Unsaved</topic>', disk: '<topic/>', dirty: true };
  store.put(scope, file);
  assert.equal(store.list(scope)[0].base, file.disk);
  assert.equal(store.list({ ...scope, branch: 'other' }).length, 0);
  assert.equal(store.list({ ...scope, root: '/repo-b' }).length, 0);
  data.setItem('dita.draft.v1:broken', '{bad'); assert.equal(store.list(scope).length, 1);
  store.put(scope, { ...file, dirty: false }); assert.equal(store.list(scope).length, 0);
  assert.throws(() => createDraftStore({ setItem() { throw new Error('quota'); } }).put(scope, file), /quota/);
});
test('clean draft updates preserve unrelated recovery content and remove only acknowledged or owned backups', () => {
  const data = storage(), store = createDraftStore(data), scope = { root: '/repo', branch: 'main' };
  const backup = { path: 'a.dita', disk: 'Original', current: 'Prior session', dirty: true };
  store.put(scope, backup);
  store.put(scope, { ...backup, current: 'Original', dirty: false });
  assert.equal(store.list(scope)[0].current, 'Prior session');
  store.put(scope, { ...backup, disk: backup.current, dirty: false });
  assert.equal(store.list(scope).length, 0, 'saving the recovered content removes its backup');
  store.put(scope, backup);
  store.put(scope, { ...backup, current: 'Original', dirty: false }, backup);
  assert.equal(store.list(scope).length, 0, 'undo can clear the exact backup owned by this file session');
  store.put(scope, { ...backup, current: 'Other tab' });
  store.put(scope, { ...backup, current: 'Original', dirty: false }, backup);
  assert.equal(store.list(scope)[0].current, 'Other tab', 'cleanup cannot delete a replacement written elsewhere');
  const key = data.key(0), damaged = JSON.stringify({ schema: 1, ...scope, path: 'a.dita', current: 'Original' });
  data.setItem(key, damaged);
  store.put(scope, { ...backup, current: 'Original', dirty: false }, backup);
  assert.equal(data.getItem(key), damaged, 'a malformed backup is retained for explicit recovery');
});
test('independent pages retain competing drafts and update or discard only their own snapshots', () => {
  const data = storage(), a = createDraftStore(data), b = createDraftStore(data), scope = { root: '/repo', branch: 'main' };
  const file = current => ({ path: 'a.dita', disk: 'BASE', current, dirty: true });
  a.put(scope, file('A')); b.put(scope, file('B')); a.put(scope, file('A2'));
  assert.deepEqual(a.list(scope).map(draft => draft.current).sort(), ['A2', 'B']);
  const reloaded = createDraftStore(data);
  assert.deepEqual(reloaded.list(scope).map(draft => draft.current).sort(), ['A2', 'B']);
  a.remove(scope, 'a.dita'); assert.deepEqual(b.list(scope).map(draft => draft.current), ['B']);
  assert.equal(b.list(scope)[0].fromCurrentWindow, true);
});
test('a restored draft is consumed only when saved; undo and stale selection cannot remove competing versions', () => {
  const data = storage(), a = createDraftStore(data), b = createDraftStore(data), page = createDraftStore(data), scope = { root: '/repo', branch: 'main' };
  const file = current => ({ path: 'a.dita', disk: 'BASE', current, dirty: true });
  a.put(scope, file('A')); b.put(scope, file('B'));
  const selected = page.list(scope).find(draft => draft.current === 'A'); page.adopt(scope, selected); page.put(scope, file('A'));
  page.put(scope, { ...file('BASE'), dirty: false }, file('A'));
  assert.deepEqual(page.list(scope).map(draft => draft.current).sort(), ['A', 'B'], 'undo only clears the restoring page backup');
  page.put(scope, file('A')); page.put(scope, { ...file('A'), disk: 'A', dirty: false });
  assert.deepEqual(page.list(scope).map(draft => draft.current), ['B']);
  const stale = page.list(scope)[0]; b.put(scope, file('B2'));
  assert.throws(() => page.remove(scope, 'a.dita', stale), /草稿已更新/);
  assert.throws(() => page.adopt(scope, stale), /草稿已更新/);
  assert.deepEqual(page.list(scope).map(draft => draft.current), ['B2']);
});
test('draft replacement retains the last backup on quota failure and preserves legacy or damaged data', () => {
  const data = storage(), store = createDraftStore(data), scope = { root: '/repo', branch: 'main' }, file = { path: 'a.dita', disk: 'BASE', current: 'A', dirty: true };
  const legacyKey = 'dita.draft.v1:' + JSON.stringify([scope.root, scope.branch, file.path]);
  const legacy = JSON.stringify({ schema: 1, ...scope, path: file.path, base: 'BASE', current: 'LEGACY', updatedAt: 1 });
  data.setItem(legacyKey, legacy); store.put(scope, file);
  const write = data.setItem; data.setItem = () => { throw Error('quota'); };
  assert.throws(() => store.put(scope, { ...file, current: 'A2' }), /quota/);
  assert.deepEqual(store.list(scope).map(draft => draft.current).sort(), ['A', 'LEGACY']);
  data.setItem = write;
  const old = store.list(scope).find(draft => draft.current === 'LEGACY');
  store.adopt(scope, old); store.put(scope, { ...file, current: 'LEGACY' });
  store.put(scope, { ...file, current: 'LEGACY', disk: 'LEGACY', dirty: false });
  assert.equal(data.getItem(legacyKey), null); assert.equal(store.list(scope).length, 0);
});
test('interleaved page writes keep both revisions and concurrent deletion is not reported as corruption', () => {
  const data = storage(), a = createDraftStore(data), b = createDraftStore(data), scope = { root: '/repo', branch: 'main' };
  const file = current => ({ path: 'a.dita', disk: 'BASE', current, dirty: true });
  a.put(scope, file('A')); b.put(scope, file('B'));
  const write = data.setItem; let interleave = true;
  data.setItem = (key, value) => { write(key, value); if (interleave) { interleave = false; b.put(scope, file('B2')); } };
  a.put(scope, file('A2'));
  assert.deepEqual(a.list(scope).map(draft => draft.current).sort(), ['A2', 'B2']);
  data.getItem = key => { data.removeItem(key); return null; };
  assert.equal(a.list(scope).length, 0); assert.equal(a.warnings.length, 0);
});
test('plaintext search crosses inline markup, decodes entities and returns exact source selection ranges', () => {
  const source = '<?xml version="1.0"?><topic><body><p>TCP <b>connection</b> &amp; MQTT</p><p>中文参数 <![CDATA[AT+OPEN]]></p></body></topic>';
  for (const [query, span] of [['TCP connection', 'TCP <b>connection'], ['& MQTT', '&amp; MQTT'], ['中文参数', '中文参数'], ['AT+OPEN', 'AT+OPEN']]) {
    const [hit] = findMatches(source, query); assert.ok(hit, query); assert.equal(source.slice(hit.start, hit.end), span); assert.equal(hit.matchedSource, span);
  }
  assert.equal(findMatches(source, 'xml version').length, 0);
  assert.equal(findMatches(source, '').length, 0);
  assert.equal(findMatches('<topic><p>A A A</p></topic>', 'a', 2).length, 2);
});
test('release history is bounded, repository-isolated and stores only caller-provided provenance records', () => {
  const store = createReleaseStore(storage());
  for (let i = 0; i < 55; i++) store.append('/a', { schema: 1, manualPath: 'main.ditamap', index: i, source: { commit: 'abc' } });
  assert.equal(store.list('/a').length, 50); assert.equal(store.list('/a')[0].index, 54); assert.equal(store.list('/b').length, 0);
  assert.equal('current' in store.list('/a')[0], false);
});

test('a failing extension listener cannot interrupt document events for other features', () => {
  const errors = [], events = domain.createEvents(error => errors.push(error.message)), received = [];
  events.on('changed', () => { throw new Error('extension failed'); }); events.on('changed', value => received.push(value));
  events.emit('changed', 'new'); assert.deepEqual(errors, ['extension failed']); assert.deepEqual(received, ['new']);
});

test('XML downloads normalize their declaration to the browser UTF-8 bytes without changing the editor source', async () => {
  const vm = require('node:vm'), fs = require('node:fs'); let output;
  const sandbox = { window: {}, Blob, URL: { createObjectURL(blob) { output = blob; return 'blob:test'; }, revokeObjectURL() {} }, setTimeout: fn => fn(), document: { body: { append() {} }, createElement: () => ({ click() {}, remove() {} }) } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/browser-files'), 'utf8'), sandbox);
  const source = '<?xml version="1.0" encoding="GBK"?><topic>中文</topic>';
  sandbox.window.DitaBrowserFiles.downloadXML(source, 'topic.xml');
  assert.equal(await output.text(), '<?xml version="1.0" encoding="UTF-8"?><topic>中文</topic>');
  assert.match(source, /encoding="GBK"/);
});

test('delivery hashes use binary bytes for Blob, buffer and typed array outputs', async () => {
  const { sha256 } = require('../public/browser-files'), { createHash } = require('node:crypto');
  const bytes = new Uint8Array([0, 255, 128, 3, 65]), expected = createHash('sha256').update(bytes).digest('hex');
  assert.equal(await sha256(bytes), expected); assert.equal(await sha256(bytes.buffer), expected); assert.equal(await sha256(new Blob([bytes])), expected);
  assert.equal(await sha256('中文'), createHash('sha256').update('中文').digest('hex'));
});

test('manual capture waits for project identity before freezing its model rules', async () => {
  const A = app(); let release, requested = false;
  A.project.ready = () => new Promise(resolve => { release = resolve; });
  const request = A.api.request; A.api.request = (...args) => { requested = true; return request(...args); };
  const promise = createManualService(A).capture(); assert.equal(requested, false);
  A.project.value = { schema: 1, models: ['M100', 'M200', 'M300'] }; A.project.expectedContent = 'latest'; release();
  const snapshot = await promise; assert.deepEqual(snapshot.project.models, ['M100', 'M200', 'M300']); assert.equal(snapshot.projectContent, 'latest');
});

test('manual capture rejects model/workspace changes during IO instead of mixing capture generations', async () => {
  for (const change of [
    A => { A.project.expectedContent = 'updated'; A.project.value = { schema: 1, models: ['M100'] }; },
    A => { A.project.value.models.push('M300'); },
    A => { A.project.error = 'Configuration read failed'; },
    A => { A.state.root = '/another-repository'; },
    A => { A.state.currentBranch = 'another-branch'; }
  ]) {
    const A = app(); let release, started;
    const held = new Promise(resolve => { started = resolve; });
    A.api.request = () => new Promise(resolve => { release = () => resolve({ ok: true, json: async () => ({ children: [{ type: 'file', path: 'topic.dita' }] }) }); started(); });
    const pending = createManualService(A).capture(); await held;
    change(A); release();
    await assert.rejects(pending, /变化|快照/);
  }
});

test('captured project/file records are detached and protected while service freshness follows live state', async () => {
  const A = app(), service = createManualService(A), snapshot = await service.capture();
  assert.notEqual(snapshot.project, A.project.value); assert.notEqual(snapshot.project.models, A.project.value.models);
  assert.throws(() => snapshot.project.models.push('BAD'), TypeError);
  assert.throws(() => { snapshot.files.get('topic.dita').current = '<topic>BAD</topic>'; }, TypeError);
  A.project.value.models.push('M300');
  assert.deepEqual(snapshot.project.models, ['M100', 'M200']); assert.equal(service.current(snapshot), false);
});

test('Map save scope ignores publication limits and pins dirty reuse targets and Map revisions', async () => {
  const A = app(), service = createManualService(A), map = A.state.filesMap.get('main.ditamap');
  map.dirty = true; map.current = '<map><title>Modified</title></map>';
  const resolve = A.api.request;
  A.api.request = async (url, options) => {
    const response = await resolve(url);
    assert.equal(JSON.parse(options.body).content, map.current);
    return { ok: true, json: async () => ({ ...await response.json(), children: Array.from({ length: 140 }, (_, i) => ({ type: 'file', path: i + '.dita' })) }) };
  };
  A.state.filesMap.delete('shared.dita'); A.state.filesMap.delete('other.dita');
  const scope = await service.captureSaveScope('main.ditamap');
  assert.deepEqual(scope.candidates.map(file => file.path), ['main.ditamap']);
  assert.equal(scope.current(), true);
  map.current += ' '; assert.equal(scope.current(), false);
  const B = app(), reuse = await createManualService(B).captureSaveScope('main.ditamap');
  assert.deepEqual(reuse.candidates.map(file => file.path), ['shared.dita']);
  B.state.filesMap.get('shared.dita').disk += ' '; assert.equal(reuse.current(), false);
});

test('closed chapters can reference dirty buffers and missing chapters produce a partial-scope warning', async () => {
  const A = app(), topic = A.state.filesMap.get('topic.dita'), resolve = A.api.request;
  A.state.filesMap.delete('topic.dita');
  A.api.request = async url => url === '/api/map/resolve' ? resolve(url) : new Response(topic.current);
  const service = createManualService(A), scope = await service.captureSaveScope('main.ditamap');
  assert.deepEqual(scope.candidates.map(file => file.path), ['shared.dita']);
  A.api.request = async url => url === '/api/map/resolve' ? resolve(url) : new Response('', { status: 404 });
  assert.match((await service.captureSaveScope('main.ditamap')).warning, /topic.dita/);
});

test('delivery rechecks disk project settings, including creation and removal', async () => {
  for (const [before, after] of [[null, 'new'], ['old', null], ['old', 'new'], ['old', 'old']]) {
    const A = app(), service = createManualService(A);
    A.project.expectedContent = before;
    const snapshot = await service.capture();
    let refreshes = 0;
    A.project.load = async () => { refreshes++; };
    A.api.request = async url => url === '/api/project' ? Response.json({ expectedContent: after }) :
      new Response(A.state.filesMap.get(new URL(url, 'http://localhost').searchParams.get('path')).disk);
    if (before === after) await service.verifyDeliverySources(snapshot);
    else await assert.rejects(service.verifyDeliverySources(snapshot), /项目配置/);
    assert.equal(refreshes, Number(before !== after));
  }
});
