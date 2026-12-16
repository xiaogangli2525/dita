'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const iconv = require('iconv-lite');
const { createDocumentBatch } = require('../lib/document-batch');
const { replaceWithBackup } = require('../lib/file-replace');

async function fixture(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-batch-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'docs'), directory = path.join(base, 'journal');
  await fs.mkdir(path.join(root, 'topics'), { recursive: true });
  const map = path.join(root, 'manual.ditamap'), topic = path.join(root, 'topics', 'a.dita');
  const original = '<?xml version="1.0" encoding="GBK"?>\r\n<map><title>原始文档</title><topicref href="topics/a.dita"/></map>\r\n';
  const previous = '<topic><title>Previous</title></topic>';
  const requests = [{ path: 'manual.ditamap', expectedContent: original, content: original.replace('原始', '更新') },
    { path: 'topics/a.dita', expectedContent: previous, content: previous.replace('Previous', 'Revised') }];
  const originals = [iconv.encode(original, 'gbk'), Buffer.from(previous)];
  await Promise.all([fs.writeFile(map, originals[0]), fs.writeFile(topic, originals[1])]);
  const disk = () => Promise.all([fs.readFile(map), fs.readFile(topic)]);
  const clean = async ({ archived = false } = {}) => {
    assert.deepEqual((await fs.readdir(root)).sort(), ['manual.ditamap', 'topics']);
    assert.deepEqual(await fs.readdir(path.dirname(topic)), ['a.dita']);
    const entries = await fs.readdir(directory, { recursive: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const expected = name => name === 'single' || /^single[/\\][a-f0-9]{64}$/.test(name) ||
      name.split(path.sep)[0] === 'retired' || (archived && name.split(path.sep)[0] === 'conflicts');
    assert.deepEqual(entries.filter(name => !expected(name)), []);
  };
  return { root, directory, map, topic, originals, requests, disk, clean };
}

test('batch preflight refuses a stale buffer, lossy encoding or duplicate resolved path before any write', async t => {
  const f = await fixture(t), service = createDocumentBatch(f);
  const [map, topic] = f.requests;
  for (const [requests, error] of [
    [[map, { ...topic, expectedContent: '<topic/>' }], /a\.dita.*已在磁盘上变化/],
    [[map, { ...topic, content: '<?xml version="1.0" encoding="GBK"?><topic>😀</topic>' }], /a\.dita.*无损保存/],
    [[map, { ...map, path: 'topics/../manual.ditamap' }], /重复文件/]
  ]) {
    await assert.rejects(service.save(f.root, requests), error);
    assert.deepEqual(await f.disk(), f.originals);
    await f.clean();
  }
});

test('a failure replacing the second file restores the exact first-file bytes and permits retry', async t => {
  const f = await fixture(t);
  let failureInjected = false;
  const service = createDocumentBatch({ directory: f.directory, io: { ...fs, async replaceWithBackup(from, staged, to, options) {
    if (from === f.topic && to.endsWith('.previous') && !failureInjected) {
      failureInjected = true;
      assert.deepEqual((await f.disk())[0], iconv.encode(f.requests[0].content, 'gbk'));
      throw Object.assign(Error('locked'), { code: 'EPERM' });
    }
    replaceWithBackup(from, staged, to, options);
  } } });
  await assert.rejects(service.save(f.root, f.requests), /a\.dita.*EPERM/);
  assert.ok(failureInjected);
  assert.deepEqual(await f.disk(), f.originals);
  await f.clean();
  await service.save(f.root, f.requests);
  assert.deepEqual(await f.disk(), [iconv.encode(f.requests[0].content, 'gbk'), Buffer.from(f.requests[1].content)]);
  await f.clean();
});

test('restart rolls back incomplete batches and preserves batches committed before cleanup', async t => {
  for (const phase of ['prepared', 'committed']) await t.test(phase, async sub => {
    const f = await fixture(sub);
    const script = [
      'const fs = require("node:fs/promises"), { createDocumentBatch } = require(process.argv[1]);',
      'const { replaceWithBackup } = require(require("node:path").join(require("node:path").dirname(process.argv[1]), "file-replace"));',
      'const { root, directory, topic, requests, phase } = JSON.parse(process.argv[2]);',
      'const io = { ...fs, async replaceWithBackup(from, staged, to, options) {',
      '  if (phase === "prepared" && from === topic && to.endsWith(".previous")) process.exit(79);',
      '  replaceWithBackup(from, staged, to, options);',
      '}, async rm(file, options) {',
      '  if (phase === "committed" && file.includes(".dita-batch-") && file.endsWith(".previous")) process.exit(79);',
      '  await fs.rm(file, options);',
      '} };',
      'createDocumentBatch({ directory, io }).save(root, requests).catch(error => { console.error(error); process.exitCode = 1; });'
    ].join('\n');
    const child = spawnSync(process.execPath, ['-e', script, require.resolve('../lib/document-batch'), JSON.stringify({ ...f, phase })], { encoding: 'utf8' });
    assert.equal(child.status, 79, child.stderr);
    const committed = [iconv.encode(f.requests[0].content, 'gbk'), Buffer.from(f.requests[1].content)];
    assert.deepEqual(await f.disk(), [committed[0], phase === 'committed' ? committed[1] : f.originals[1]]);
    await createDocumentBatch(f).recover(f.root);
    assert.deepEqual(await f.disk(), phase === 'committed' ? committed : f.originals);
    if (phase === 'prepared') {
      const parent = path.join(f.directory, 'conflicts'), [folder] = await fs.readdir(parent);
      assert.deepEqual(await fs.readFile(path.join(parent, folder, 'workbench')), committed[1]);
    }
    await f.clean({ archived: phase === 'prepared' });
  });
});

test('rollback retains the original backup when an outside edit supersedes a replacement', async t => {
  const f = await fixture(t), external = '<map><title>External</title></map>';
  const service = createDocumentBatch({ directory: f.directory, io: { ...fs, async replaceWithBackup(from, staged, to, options) {
    if (from === f.topic && to.endsWith('.previous')) {
      await fs.writeFile(f.map, external);
      throw Error('second write failed');
    }
    replaceWithBackup(from, staged, to, options);
  } } });
  await assert.rejects(service.save(f.root, f.requests), /恢复未完成.*manual\.ditamap/);
  await assert.rejects(service.recover(f.root), /恢复未完成.*manual\.ditamap/);
  assert.deepEqual(await f.disk(), [Buffer.from(external), f.originals[1]]);
  const backup = (await fs.readdir(f.root)).find(file => file.endsWith('.previous'));
  assert.deepEqual(await fs.readFile(path.join(f.root, backup)), f.originals[0]);
  await fs.writeFile(f.map, f.originals[0]);
  await service.recover(f.root);
  await f.clean();
});

test('recovery preserves a pending journal when probing its owner is denied', async t => {
  const f = await fixture(t);
  const key = createHash('sha256').update(f.root).digest('hex');
  const journal = path.join(f.directory, key + '.json');
  const owner = process.pid + 1;
  const plan = JSON.stringify({ root: f.root, pid: owner, host: os.hostname(), id: randomUUID(), phase: 'prepared', entries: [] });
  await fs.mkdir(f.directory);
  await fs.writeFile(journal, plan);
  let code = 'EPERM';
  const kill = process.kill;
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid !== owner || signal !== 0) return kill(pid, signal);
    throw Object.assign(Error(code), { code });
  });
  const service = createDocumentBatch(f);
  await assert.rejects(service.recover(f.root), { status: 409, message: /另一个工作台操作在保存/ });
  assert.equal(await fs.readFile(journal, 'utf8'), plan);
  assert.deepEqual(await f.disk(), f.originals);
  code = 'EIO';
  await assert.rejects(service.recover(f.root), { code: 'EIO' });
  assert.equal(await fs.readFile(journal, 'utf8'), plan);
  code = 'ESRCH';
  await service.recover(f.root);
  await f.clean();
});

test('outside edits at the publish and rollback boundaries are never overwritten', async t => {
  for (const phase of ['publish', 'rollback']) await t.test(phase, async sub => {
    const f = await fixture(sub), external = Buffer.from('<map><title>Outside edit</title></map>');
    let rollingBack = false, changed = false;
    const batch = createDocumentBatch({ directory: f.directory, io: { ...fs, async replaceWithBackup(from, staged, to, options) {
      if (phase === 'rollback' && from === f.topic && to.endsWith('.previous')) {
        rollingBack = true; throw Object.assign(Error('locked'), { code: 'EBUSY' });
      }
      if (from === f.map && to.endsWith('.previous') && (phase === 'publish' || rollingBack)) {
        changed = true; await fs.writeFile(from + '.external', external); await fs.rename(from + '.external', from);
      }
      return replaceWithBackup(from, staged, to, options);
    } } });
    await assert.rejects(batch.save(f.root, f.requests), { status: 409 });
    assert.equal(changed, true);
    assert.deepEqual(await f.disk(), [external, f.originals[1]]);
    const parent = path.join(f.directory, 'conflicts'), [folder] = await fs.readdir(parent);
    assert.deepEqual(await fs.readFile(path.join(parent, folder, 'disk')), external);
    assert.equal(await fs.readFile(path.join(parent, folder, 'target.txt'), 'utf8'), f.map);
  });
});

test('pre-upgrade prepared journals can safely roll back a consumed staging file', async t => {
  const f = await fixture(t), id = randomUUID(), hash = b => createHash('sha256').update(b).digest('hex');
  const after = iconv.encode(f.requests[0].content, 'gbk');
  await fs.writeFile(f.map, after);
  await fs.writeFile(path.join(f.root, '.dita-batch-' + id + '-0.previous'), f.originals[0]);
  await fs.mkdir(f.directory);
  await fs.writeFile(path.join(f.directory, hash(f.root) + '.json'), JSON.stringify({ id, root: f.root,
    pid: process.pid, host: os.hostname(), phase: 'prepared', entries: [{ name: 'manual.ditamap', before: hash(f.originals[0]), after: hash(after) }] }));
  await createDocumentBatch(f).recover(f.root);
  assert.deepEqual(await f.disk(), f.originals);
  await f.clean();
});

test('a duplicate path in a damaged recovery plan leaves all backups and original bytes untouched', async t => {
  const f = await fixture(t), id = randomUUID();
  const key = createHash('sha256').update(f.root).digest('hex');
  const journal = path.join(f.directory, key + '.json');
  const entry = { name: 'manual.ditamap', before: createHash('sha256').update(f.originals[0]).digest('hex'), after: 'a'.repeat(64) };
  const record = JSON.stringify({ root: f.root, pid: process.pid, host: os.hostname(), id, phase: 'prepared', entries: [entry, entry] });
  const backup = path.join(f.root, '.dita-batch-' + id + '-0.previous');
  await fs.mkdir(f.directory);
  await fs.writeFile(journal, record);
  await fs.writeFile(backup, f.originals[0]);
  await assert.rejects(createDocumentBatch(f).recover(f.root), { status: 409, message: /恢复记录/ });
  assert.deepEqual(await f.disk(), f.originals);
  assert.deepEqual(await fs.readFile(backup), f.originals[0]);
  assert.equal(await fs.readFile(journal, 'utf8'), record);
});

test('a damaged single-file recovery header cannot consume the only retained draft', async t => {
  const f = await fixture(t), id = randomUUID();
  const key = createHash('sha256').update(f.root).digest('hex');
  const folder = path.join(f.directory, 'single', key);
  const journal = path.join(folder, id + '.save');
  const header = { name: 'manual.ditamap', pid: process.pid, host: os.hostname(), exchange: 'false', draftBytes: 5 };
  const record = JSON.stringify(header) + '\ndraft';
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(journal, record);
  await assert.rejects(createDocumentBatch(f).recover(f.root), /恢复记录无效/);
  assert.deepEqual(await f.disk(), f.originals);
  assert.equal(await fs.readFile(journal, 'utf8'), record);
});

test('the batch writer enforces the recovery file-count limit before processing requests', async t => {
  const f = await fixture(t), { MAX_FILES } = require('../lib/document-batch');
  const requests = Array(MAX_FILES + 1).fill(f.requests[0]);
  await assert.rejects(createDocumentBatch(f).save(f.root, requests), { status: 400, message: /每批请选择/ });
  assert.deepEqual(await f.disk(), f.originals);
  await f.clean();
});
