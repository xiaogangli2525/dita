'use strict';
const { createSession } = require('../public/workspace/workspace-session');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createGitService } = require('../lib/git-service');
const { resolveWorkspacePath } = require('../lib/document-files');
const { createEditorController } = require('../public/editor/editor-controller');
const domain = require('../public/manual-core');
const core = require('../public/app-core');
const { buildMockDom } = require('./dom-mock');

test('Git service instances stay isolated and follow the selected workspace root', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-services-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const roots = [];
  for (const name of ['first repo', 'second repo']) {
    const directory = path.join(temporary, name); await fs.mkdir(directory); roots.push(directory);
    await fs.writeFile(path.join(directory, 'a.dita'), `<topic><title>${name}</title></topic>`);
    const git = (...args) => execFileSync('git', args, { cwd: directory, stdio: 'ignore' });
    git('init'); git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', name);
    git('branch', 'feature');
  }
  let selected = roots[0];
  const moving = createGitService({ getRoot: () => selected, repositoriesRoot: temporary, checkedResolve: relative => resolveWorkspacePath(selected, relative) });
  const fixed = createGitService({ getRoot: () => roots[0], repositoriesRoot: temporary, checkedResolve: relative => resolveWorkspacePath(roots[0], relative) });
  assert.match((await moving.gitInfo('a.dita')).content, /first repo/);
  selected = roots[1];
  assert.equal(await moving.resolveSelectedRepository(selected), selected);
  assert.deepEqual((await moving.listRepositories()).map(repo => repo.name), ['first repo', 'second repo']);
  assert.match((await moving.gitInfo('a.dita')).content, /second repo/);
  assert.match((await fixed.gitInfo('a.dita')).content, /first repo/);
  await moving.switchBranch('feature');
  assert.equal((await moving.listBranches()).current, 'feature');
  assert.notEqual((await fixed.listBranches()).current, 'feature');
  await fs.writeFile(path.join(selected, 'a.dita'), '<topic>unsaved worktree</topic>');
  const previous = (await moving.listBranches()).branches.find(branch => branch.name !== 'feature').name;
  await assert.rejects(moving.switchBranch(previous), error => error.status === 409);
  assert.equal((await moving.listBranches()).current, 'feature');
  await assert.rejects(moving.switchBranch('--detach'), error => error.status === 400);
});

test('concurrent Git reads share discovery but retain independent statuses and refresh nested roots', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-root-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'chapters');
  await fs.mkdir(dir);
  const write = (file, text) => fs.writeFile(path.join(dir, file), '<topic>' + text + '</topic>');
  const commit = cwd => {
    for (const args of [['init'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'initial']])
      execFileSync('git', args, { cwd, stdio: 'ignore' });
  };
  await write('a.dita', 'old'); await write('b.dita', 'clean');
  commit(root);
  await write('a.dita', 'new');
  await write('c.dita', 'added');
  const service = createGitService({ getRoot: () => root, repositoriesRoot: root, checkedResolve: async name => path.join(dir, name) });
  const proto = require('node:child_process').ChildProcess.prototype, spawn = proto.spawn;
  const calls = [];
  t.mock.method(proto, 'spawn', function (options) {
    calls.push(options.args);
    return spawn.call(this, options);
  });
  const [a, b, c] = await Promise.all(['a.dita', 'b.dita', 'c.dita'].map(service.gitInfo));
  assert.equal(calls.filter(args => args.includes('rev-parse')).length, 1);
  assert.ok(calls.filter(args => args.includes('--version')).length <= 1);
  assert.equal(a.content, '<topic>old</topic>');
  assert.equal(a.status.trim(), 'M');
  assert.equal(b.status, 'clean');
  assert.equal(c.status, '??');
  assert.equal(c.available, false);
  commit(dir);
  const nested = await service.gitInfo('a.dita');
  assert.equal(nested.content, '<topic>new</topic>');
  assert.equal(nested.status, 'clean');
  assert.equal(calls.filter(args => args.includes('rev-parse')).length, 2);
});

function editor() {
  const { document } = buildMockDom();
  const create = name => document.createElement(name);
  const topic = { path: 'a.dita', current: '<topic>A</topic>', disk: '<topic>A</topic>' };
  const map = { path: 'main.ditamap', current: '<map/>', disk: '<map/>' };
  const other = { path: 'other.dita', current: '<topic>other</topic>', disk: '<topic>other</topic>' };
  const events = domain.createEvents(), changes = [], requests = [];
  events.on('document:changed', file => changes.push(file.path));
  const state = { activePath: map.path, historyTargetPath: map.path, mode: 'editor', filesMap: new Map([map, topic, other].map(file => [file.path, file])), mapAuthorPaths: new Set([topic.path]), maps: [], reviewDecisions: new Map() };
  const A = { state, session: createSession(state), events, ditaCore: core, api: { token: 'first', request: async url => { requests.push(url); throw new Error('Unexpected IO'); } },
    dom: { editor: create('textarea'), visualEditor: create('div'), undoButton: create('button'), redoButton: create('button') },
    setStatus() {}, refreshChrome() {}, validateXml: source => core.parseXml(source) };
  const controller = createEditorController(A, { renderTabs() {}, renderOutline() {}, renderInspector() {}, updateTree() {}, refreshChrome() {} });
  return { A, controller, topic, other, map, changes, requests };
}

test('editor coordination keeps Map child undo and review decisions on the same document history', () => {
  const { A, controller, topic, other, changes } = editor();
  const key = topic.path + '::0';
  controller.setFileContent(topic, '<topic>B</topic>', { render: false, historyMeta: { reviewDecisionsBefore: new Map(), reviewDecisionsAfter: new Map([[key, 'accept']]), reviewInManual: true } });
  controller.setFileContent(other, '<topic>background edit</topic>', { render: false });
  assert.equal(A.state.historyTargetPath, topic.path);
  controller.undoFile();
  assert.equal(topic.current, topic.disk); assert.equal(topic.dirty, false);
  assert.equal(other.current, '<topic>background edit</topic>');
  assert.equal(A.state.reviewDecisions.size, 0);
  controller.redoFile();
  assert.equal(topic.current, '<topic>B</topic>'); assert.equal(topic.dirty, true);
  assert.equal(A.state.reviewDecisions.get(key), 'accept');
  assert.deepEqual(changes, ['a.dita', 'other.dita', 'a.dita', 'a.dita']);
});

test('workspace changes discard pending Map refreshes and retain the editing buffer', async () => {
  const { A, controller, map, requests } = editor();
  controller.setFileContent(map, '<map><title>Pending edit</title></map>');
  A.events.emit('workspace:willChange');
  await new Promise(resolve => setTimeout(resolve, 220));
  assert.equal(requests.length, 0); assert.equal(map.current, '<map><title>Pending edit</title></map>');
});

test('cancelled knowledge work cannot finish a restarted publication', () => {
  const { createOperations } = require('../public/knowledge/knowledge-operations');
  let workspace = 'first';
  const operations = createOperations(() => workspace);
  const check = operations.begin('checking');
  operations.cancel();
  const publish = operations.begin('publishing');
  assert.ok(check.signal.aborted);
  assert.equal(check.current(), false);
  assert.equal(check.finish(), false);
  assert.ok(operations.setVectorStage(true));
  assert.equal(operations.phase, 'vectors');
  workspace = 'second';
  assert.equal(publish.current(), false);
  const sources = operations.begin('sources');
  assert.equal(publish.finish(), false);
  assert.equal(operations.busy, false);
  assert.ok(sources.current());
  assert.ok(sources.finish());
});

test('closing a restoring AI task discards the capture before loading another source', async () => {
  const { createRecovery } = require('../public/ai/ai-task-recovery');
  const calls = [];
  let current = true;
  const recovery = createRecovery(async path => {
    calls.push(path); current = false; return { content: 'text' };
  }, async () => 'stamp');
  const result = await recovery.checkSources({ fromScan: false, selected: { path: 'a', source: 'text' },
    manual: { path: 'book', stamp: 'stamp' } }, () => current);
  assert.equal(result, null);
  assert.deepEqual(calls, ['a']);
});

test('branch switch preserves an ignored draft when the target branch tracks its path', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-ignored-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-b', 'drafts');
  await fs.writeFile(path.join(root, '.gitignore'), 'notes.dita\n');
  git('add', '.gitignore');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Ignore drafts');
  git('switch', '-c', 'published');
  const file = path.join(root, 'notes.dita');
  await fs.writeFile(file, 'published');
  git('add', '-f', 'notes.dita');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'Track notes');
  git('switch', 'drafts');
  const draft = Buffer.from('<topic>本地草稿</topic>\r\n');
  await fs.writeFile(file, draft);
  const service = createGitService({ getRoot: () => root });
  assert.equal((await service.gitWorktreeStatus()).clean, true);
  await assert.rejects(service.switchBranch('published'), error => error.status === 409 && /notes\.dita/.test(error.message));
  assert.deepEqual(await fs.readFile(file), draft);
  assert.equal((await service.listBranches()).current, 'drafts');
  await fs.unlink(file);
  await service.switchBranch('published');
  assert.equal(await fs.readFile(file, 'utf8'), 'published');
});

test('repository discovery and branch switching respect nested repositories and linked worktrees', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-repo-scope-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, 'collection'), http = path.join(root, 'http'), mqtt = path.join(root, 'mqtt');
  const nested = path.join(root, 'independent'), worktree = path.join(root, 'release-copy');
  for (const folder of [http, mqtt, nested]) await fs.mkdir(folder, { recursive: true });
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  const commit = cwd => git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'fixture');
  git(root, 'init', '-b', 'main');
  const sibling = path.join(mqtt, 'a.dita');
  await fs.writeFile(sibling, '<main/>'); git(root, 'add', 'mqtt'); commit(root);
  git(root, 'switch', '-c', 'release');
  await fs.writeFile(sibling, '<release/>'); git(root, 'add', 'mqtt'); commit(root);
  git(root, 'switch', 'main');
  git(nested, 'init', '-b', 'independent');
  git(root, 'worktree', 'add', '-b', 'copy', worktree, 'main');
  const service = createGitService({ getRoot: () => http, repositoriesRoot: root });
  const canonical = await Promise.all([root, nested, worktree].map(dir => fs.realpath(dir)));
  assert.deepEqual((await service.listRepositories()).map(item => item.name).sort(), ['collection', 'independent', 'release-copy']);
  for (const dir of canonical) assert.equal(await service.resolveSelectedRepository(dir), dir);
  await assert.rejects(service.resolveSelectedRepository(http), e => e.status === 400);
  await assert.rejects(service.listBranches(), e => e.status === 400);
  await assert.rejects(service.switchBranch('release'), e => e.status === 400);
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  assert.equal(await fs.readFile(sibling, 'utf8'), '<main/>');
});

test('knowledge scheduling caps concurrency, drains active work and respects cancellation', async () => {
  const { forEachSource } = require('../public/knowledge/knowledge-operations');
  const seen = [];
  let release, current = true, active = 0, peak = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const done = forEachSource([1, 2, 3, 4], () => current, async (value, index) => {
    assert.equal(value, index + 1);
    seen.push(value);
    peak = Math.max(peak, ++active);
    if (value === 1) await gate;
    if (value === 3) current = false;
    active--;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(peak, 2);
  assert.equal(active, 1);
  release();
  await done;
  assert.equal(active, 0);
  assert.deepEqual(seen, [1, 2, 3]);
});

test('unexpected knowledge errors stop scheduling and settle both active requests before retry', async () => {
  const { forEachSource } = require('../public/knowledge/knowledge-operations');
  const events = [];
  await assert.rejects(forEachSource([1, 2, 3], () => true, async value => {
    events.push(value);
    if (value === 1) throw Error('failed');
    await new Promise(resolve => setImmediate(resolve));
    events.push('finished');
  }), /failed/);
  assert.deepEqual(events, [1, 2, 'finished']);
});
