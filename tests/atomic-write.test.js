'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const {createAtomicWriter} = require('../lib/document-files');
const { replaceWithBackup } = require('../lib/file-replace');
function mockIO(failAt, code = 'EPERM') {
  const calls = [], error = Object.assign(new Error('Original write failure'), {code});
  const op = name => async () => { calls.push(name); if (failAt === name) throw error; };
  const handle = {writeFile:op('write'), sync:op('sync'), close:op('close')};
  const io = {stat:async()=>({mode:0o644}), open:async()=>{await op('open')();return handle;}, link:op('link'), rename:op('rename'), rm:op('rm')};
  return {io,calls,error};
}
test('denied temporary-file creation reports the target and stage without removing unowned files',async()=>{
 const {io,calls,error}=mockIO('open');
 await assert.rejects(createAtomicWriter(io)('/repo/.dita-project.json',Buffer.from('new'),true),e=>e.code==='EPERM'&&e.status===403&&e.cause===error&&e.message.includes('创建临时文件')&&e.message.includes('.dita-project.json'));
 assert.deepEqual(calls,['open']);
});
test('failed replacement preserves its original error even if temporary cleanup also fails',async()=>{
 const {io,calls,error}=mockIO('rename');io.rm=async()=>{calls.push('rm');throw Object.assign(new Error('cleanup'),{code:'EACCES'});};
 const writer=createAtomicWriter(io);
 await assert.rejects(writer('/repo/a.dita',Buffer.from('new'),false),e=>e.cause===error&&e.message.includes('提交目标文件'));
 assert.deepEqual(calls,['open','write','sync','close','rename','rm']);
});
test('atomic create conflicts remain conflicts and successful replace needs no cleanup',async()=>{
 const a=mockIO('link','EEXIST');await assert.rejects(createAtomicWriter(a.io)('/repo/a.dita',Buffer.from('new'),true),e=>e.code==='EEXIST'&&e.status===409);assert.equal(a.calls.at(-1),'rm');
 const b=mockIO();await createAtomicWriter(b.io)('/repo/a.dita',Buffer.from('new'),false);assert.deepEqual(b.calls,['open','write','sync','close','rename']);
});

test('a late external replacement keeps the live file and both recoverable byte streams', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-save-race-'));
  const prior = process.env.DITA_SAVE_JOURNAL_DIR;
  process.env.DITA_SAVE_JOURNAL_DIR = path.join(root, 'recovery');
  t.after(async () => {
    if (prior === undefined) delete process.env.DITA_SAVE_JOURNAL_DIR;
    else process.env.DITA_SAVE_JOURNAL_DIR = prior;
    await fs.rm(root, { recursive: true, force: true });
  });
  const file = path.join(root, 'topic.dita'), before = '<topic>old</topic>';
  const draft = Buffer.from('<topic>draft</topic>'), external = Buffer.from('\uFEFF<topic>外部修改</topic>\r\n', 'utf16le');
  await fs.writeFile(file, before);
  const writer = createAtomicWriter({ ...fs, open: async (...args) => {
    const handle = await fs.open(...args);
    return { writeFile: data => handle.writeFile(data), close: () => handle.close(), sync: async () => {
      await handle.sync();
      const temp = path.join(root, 'oxygen.tmp');
      await fs.writeFile(temp, external); await fs.rename(temp, file);
    } };
  } });
  await assert.rejects(writer(file, draft, false, before), error => error.status === 409 && error.message.includes('conflicts'));
  assert.deepEqual(await fs.readFile(file), external);
  const parent = path.join(process.env.DITA_SAVE_JOURNAL_DIR, 'conflicts');
  const [folder] = await fs.readdir(parent);
  assert.deepEqual(await fs.readFile(path.join(parent, folder, 'workbench')), draft);
  assert.deepEqual(await fs.readFile(path.join(parent, folder, 'disk')), external);
  assert.equal(await fs.readFile(path.join(parent, folder, 'target.txt'), 'utf8'), file);
});

test('a failed conflict archive retains the synced draft without changing the target', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-save-recovery-'));
  const target = path.join(root, 'a.dita'), old = process.env.DITA_SAVE_JOURNAL_DIR;
  await fs.writeFile(target, '<external/>');
  process.env.DITA_SAVE_JOURNAL_DIR = target; // A regular file cannot contain a recovery folder.
  t.after(async () => {
    if (old === undefined) delete process.env.DITA_SAVE_JOURNAL_DIR;
    else process.env.DITA_SAVE_JOURNAL_DIR = old;
    await fs.rm(root, { recursive: true, force: true });
  });
  let message;
  await assert.rejects(createAtomicWriter()(target, Buffer.from('<draft/>'), false, '<original/>'), error => {
    message = error.message; return error.status === 409;
  });
  const [draft] = (await fs.readdir(root)).filter(name => name.startsWith('.dita-save-'));
  assert.ok(draft && message.includes(draft));
  assert.equal(await fs.readFile(path.join(root, draft), 'utf8'), '<draft/>');
  assert.equal(await fs.readFile(target, 'utf8'), '<external/>');
});

test('guarded saves recover edits at the actual publish boundary', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-publish-')), prior = process.env.DITA_SAVE_JOURNAL_DIR;
  const journal = path.join(root, 'journal');
  process.env.DITA_SAVE_JOURNAL_DIR = journal;
  t.after(async () => {
    if (prior === undefined) delete process.env.DITA_SAVE_JOURNAL_DIR; else process.env.DITA_SAVE_JOURNAL_DIR = prior;
    await fs.rm(root, { recursive: true, force: true });
  });
  const original = '<topic>旧</topic>', external = Buffer.from('<topic>Oxygen</topic>'), draft = Buffer.from('<topic>Workbench</topic>');
  for (const phase of ['edit-before-replace', 'replace-before-replace', 'write-open-original', 'replace-after-replace']) {
    await t.test(phase, async () => {
      const file = path.join(root, phase + '.dita');
      await fs.writeFile(file, original);
      let injected = false;
      const writer = createAtomicWriter({ ...fs, async replaceWithBackup(target, staged, previous, options) {
        if (injected) return replaceWithBackup(target, staged, previous, options);
        injected = true;
        if (phase === 'edit-before-replace') await fs.writeFile(file, external);
        if (phase === 'replace-before-replace') {
          await fs.writeFile(file + '.oxygen', external);
          await fs.rename(file + '.oxygen', file);
        }
        replaceWithBackup(target, staged, previous, options);
        if (phase === 'write-open-original') await fs.writeFile(previous, external);
        if (phase === 'replace-after-replace') {
          await fs.writeFile(file + '.oxygen', external);
          await fs.rename(file + '.oxygen', target);
        }
      } });
      let folder;
      await assert.rejects(writer(file, draft, false, original), e => {
        folder = e.message.split('：').at(-1);
        return e.status === 409;
      });
      assert.deepEqual(await fs.readFile(path.join(folder, 'workbench')), draft);
      assert.deepEqual(await fs.readFile(path.join(folder, 'disk')), external);
      assert.deepEqual(await fs.readFile(file), external);
    });
  }
  await t.test('a target removed immediately before the exchange is not recreated', async () => {
    const file = path.join(root, 'removed.dita');
    await fs.writeFile(file, original);
    const writer = createAtomicWriter({ ...fs, async replaceWithBackup(target, staged, previous) {
      await fs.rename(target, target + '.renamed');
      return replaceWithBackup(target, staged, previous);
    } });
    await assert.rejects(writer(file, draft, false, original), { status: 409 });
    await assert.rejects(fs.stat(file), { code: 'ENOENT' });
    assert.equal(await fs.readFile(file + '.renamed', 'utf8'), original);
  });
  await t.test('unsupported hard links leave the original in place', async () => {
    const file = path.join(root, 'unsupported.dita'); await fs.writeFile(file, original);
    const writer = createAtomicWriter({ ...fs, link: async () => { throw Object.assign(Error('unsupported'), { code: 'ENOTSUP' }); } });
    await assert.rejects(writer(file, draft, false, original), { code: 'ENOTSUP' });
    assert.equal(await fs.readFile(file, 'utf8'), original);
  });
  await t.test('a terminated process archives the missing path without recreating it, or preserves a later external file', async () => {
    const { spawnSync } = require('node:child_process');
    const { createDocumentBatch } = require('../lib/document-batch');
    const nested = path.join(root, 'topics'); await fs.mkdir(nested);
    for (const restore of [true, false]) {
      const file = path.join(nested, String(restore) + '.dita'); await fs.writeFile(file, original);
      const worker = `const fs = require('node:fs/promises'); const [modulePath, file, root, old, draft] = process.argv.slice(1);
        const replace = require(require('node:path').join(require('node:path').dirname(modulePath), 'file-replace')).replaceWithBackup;
        const writer = require(modulePath).createAtomicWriter({ ...fs, async replaceWithBackup(target, staged, previous) {
          replace(target, staged, previous); process.exit(81);
        } }); writer(file, Buffer.from(draft), false, old, root).catch(() => process.exit(82));`;
      const child = spawnSync(process.execPath, ['-e', worker, require.resolve('../lib/document-files'), file, root, original, draft.toString()]);
      assert.equal(child.status, 81, child.stderr.toString());
      assert.deepEqual(await fs.readFile(file), draft);
      if (restore) await fs.rm(file); // Simulate a separately removed live path.
      else await fs.writeFile(file, external);
      await createDocumentBatch({ directory: journal }).recover(root);
      if (restore) await assert.rejects(fs.stat(file), { code: 'ENOENT' });
      else assert.deepEqual(await fs.readFile(file), external);
      const recovered = await fs.readdir(path.join(journal, 'conflicts'));
      assert.ok((await Promise.all(recovered.map(folder => fs.readFile(path.join(journal, 'conflicts', folder, 'original')).catch(() => null)))).some(value => value?.equals(Buffer.from(original))));
      await createDocumentBatch({ directory: journal }).recover(root);
      assert.ok(!(await fs.readdir(nested)).some(name => name.startsWith('.dita-save-')));
    }
  });
});

test('a finished save can be recovered in the same process while an active save is left alone', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { recoverInterruptedSaves } = require('../lib/guarded-save');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-live-retry-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita');
  await fs.writeFile(file, '<base/>');
  let checked = false;
  const io = { ...fs, async replaceWithBackup(target, staged, previous) {
    if (!checked) {
      checked = true;
      await recoverInterruptedSaves(root, directory);
      assert.equal(await fs.readFile(file, 'utf8'), '<base/>');
    }
    await fs.rename(target, previous); // Simulate a native operation failing partway.
    throw Object.assign(Error('busy'), { code: 'EBUSY' });
  } };
  await assert.rejects(createAtomicWriter(io, directory)(file, Buffer.from('<draft/>'), false, '<base/>'), { status: 409, keepStaged: true });
  await recoverInterruptedSaves(root, directory);
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  const [folder] = await fs.readdir(path.join(directory, 'conflicts'));
  assert.equal(await fs.readFile(path.join(directory, 'conflicts', folder, 'original'), 'utf8'), '<base/>');
  assert.equal(await fs.readFile(path.join(directory, 'conflicts', folder, 'workbench'), 'utf8'), '<draft/>');
});

test('a crash after publication retains independent workbench bytes after an in-place outside edit', async t => {
  const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
  const { spawnSync } = require('node:child_process'), { createDocumentBatch } = require('../lib/document-batch');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-independent-recovery-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita');
  const draft = Buffer.from('\uFEFF<topic>工作台</topic>\r\n', 'utf16le');
  await fs.writeFile(file, '<base/>');
  const worker = `const fs = require('node:fs/promises'), [mod, directory, file, draft] = process.argv.slice(1);
    const replace = require(require('node:path').join(require('node:path').dirname(mod), 'file-replace')).replaceWithBackup;
    require(mod).createAtomicWriter({ ...fs, async replaceWithBackup(target, staged, previous) {
      replace(target, staged, previous); process.exit(81);
    } }, directory)(file, Buffer.from(draft, 'base64'), false, '<base/>').catch(() => process.exit(82));`;
  const child = spawnSync(process.execPath, ['-e', worker, require.resolve('../lib/document-files'), directory, file, draft.toString('base64')]);
  assert.equal(child.status, 81, child.stderr.toString());
  assert.deepEqual(await fs.readFile(file), draft);
  await fs.writeFile(file, '<outside/>');
  await createDocumentBatch({ directory }).recover(root);
  assert.equal(await fs.readFile(file, 'utf8'), '<outside/>');
  const parent = path.join(directory, 'conflicts'), [folder] = await fs.readdir(parent);
  assert.deepEqual(await fs.readFile(path.join(parent, folder, 'workbench')), draft);
  assert.equal(await fs.readFile(path.join(parent, folder, 'disk'), 'utf8'), '<outside/>');
  assert.equal(await fs.readFile(path.join(parent, folder, 'previous'), 'utf8'), '<base/>');
});

test('an open external writer can still recover its edits during old-file cleanup and after save acknowledgement', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-retired-inode-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'recovery'), file = path.join(root, 'topic.dita');
  await fs.writeFile(file, '<base/>');
  const outside = await fs.open(file, 'r+');
  const replace = async text => {
    await outside.truncate(0); await outside.write(Buffer.from(text), 0, Buffer.byteLength(text), 0); await outside.sync();
  };
  try {
    const io = { ...fs, async rm(target, options) {
      if (target.endsWith('.previous')) await replace('<late-external/>');
      return fs.rm(target, options);
    } };
    if (process.platform === 'win32') {
      await assert.rejects(createAtomicWriter(fs, directory)(file, Buffer.from('<draft/>'), false, '<base/>'), { status: 409 });
      assert.equal(await fs.readFile(file, 'utf8'), '<base/>');
      return;
    }
    await assert.rejects(createAtomicWriter(io, directory)(file, Buffer.from('<draft/>'), false, '<base/>'), { status: 409, published: true });
    const parent = path.join(directory, 'retired'), [id] = await fs.readdir(parent);
    const archived = path.join(parent, id, 'disk');
    assert.equal(await fs.readFile(file, 'utf8'), '<draft/>');
    assert.equal(await fs.readFile(archived, 'utf8'), '<late-external/>');
    const [conflict] = await fs.readdir(path.join(directory, 'conflicts'));
    assert.equal(await fs.readFile(path.join(directory, 'conflicts', conflict, 'disk'), 'utf8'), '<late-external/>');
    await replace('<later-external/>');
    assert.equal(await fs.readFile(archived, 'utf8'), '<later-external/>');
    assert.equal(await fs.readFile(path.join(parent, id, 'target.txt'), 'utf8'), file);
  } finally { await outside.close(); }
});

test('successful saves retain the inode for modifications after acknowledgement', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-retired-success-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'recovery'), file = path.join(root, 'topic.dita');
  await fs.writeFile(file, '<base/>');
  const outside = await fs.open(file, 'r+');
  try {
    if (process.platform === 'win32') {
      await assert.rejects(createAtomicWriter(fs, directory)(file, Buffer.from('<draft/>'), false, '<base/>'), { status: 409, message: /安全保存事务/ });
      assert.equal(await fs.readFile(file, 'utf8'), '<base/>');
      const [folder] = await fs.readdir(path.join(directory, 'conflicts'));
      assert.equal(await fs.readFile(path.join(directory, 'conflicts', folder, 'workbench'), 'utf8'), '<draft/>');
      return;
    }
    await createAtomicWriter(fs, directory)(file, Buffer.from('<draft/>'), false, '<base/>');
    const external = Buffer.from('<external after success/>');
    await outside.truncate(0); await outside.write(external, 0, external.length, 0); await outside.sync();
    const [id] = await fs.readdir(path.join(directory, 'retired'));
    assert.equal(await fs.readFile(path.join(directory, 'retired', id, 'disk'), 'utf8'), '<external after success/>');
    assert.equal(await fs.readFile(file, 'utf8'), '<draft/>');
  } finally { await outside.close(); }
});

test('unavailable recovery storage refuses before moving the original filename', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const { createHash } = require('node:crypto');
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-archive-unavailable-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const directory = path.join(base, 'journal'), root = path.join(base, 'docs');
  await fs.mkdir(directory); await fs.mkdir(root);
  const localArchive = path.join(base, '.dita-save-recovery-' + createHash('sha256').update(root).digest('hex').slice(0, 16));
  await fs.writeFile(path.join(directory, 'retired'), 'not a directory');
  await fs.writeFile(localArchive, 'not a directory');
  const file = path.join(root, 'topic.dita');
  await fs.writeFile(file, '<base/>');
  await assert.rejects(createAtomicWriter(fs, directory)(file, Buffer.from('<draft/>'), false, '<base/>', root), { status: 409, message: /同一卷/ });
  assert.equal(await fs.readFile(file, 'utf8'), '<base/>');
  assert.deepEqual(await fs.readdir(root), ['topic.dita']);
  await require('../lib/guarded-save').recoverInterruptedSaves(root, directory);
});

test('ordinary replacement leaves a continuously readable complete target', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const { spawn } = require('node:child_process');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-visible-replace-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita'), stop = path.join(root, 'done');
  const a = '<topic>old</topic>', b = '<topic>new</topic>';
  await fs.writeFile(file, a);
  if (process.platform === 'win32') await fs.writeFile(file + ':review-note', 'review');
  const script = `const fs = require('node:fs'), [file, stop, a, b] = process.argv.slice(1);
    let reads = 0, missing = 0, unexpected = 0, errors = {};
    process.stdout.write('ready\\n');
    while (!fs.existsSync(stop)) {
      try { const text = fs.readFileSync(file, 'utf8'); reads++; if (text !== a && text !== b) unexpected++; }
      catch (e) { if (e.code === 'ENOENT') missing++; else errors[e.code] = (errors[e.code] || 0) + 1; }
    }
    process.stdout.write(JSON.stringify({reads, missing, unexpected, errors}));`;
  const child = spawn(process.execPath, ['-e', script, file, stop, a, b], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', stderr = '';
  const done = new Promise(resolve => child.on('close', resolve));
  child.stderr.on('data', chunk => { stderr += chunk; });
  await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stdout.on('data', chunk => { output += chunk; if (output.includes('ready')) resolve(); });
  });
  try {
    const writer = createAtomicWriter(fs, directory);
    for (let i = 0; i < 16; i++) {
      const from = i % 2 ? b : a, to = i % 2 ? a : b;
      await writer(file, Buffer.from(to), false, from);
      if (process.platform === 'win32') assert.equal(await fs.readFile(file + ':review-note', 'utf8'), 'review');
    }
  } finally { await fs.writeFile(stop, ''); await done; }
  assert.equal(await done, 0, stderr);
  const result = JSON.parse(output.slice(output.indexOf('\n') + 1));
  console.log('Continuous read test:', result);
  assert.ok(result.reads >= 16);
  assert.equal(result.unexpected, 0);
  assert.equal(result.missing, 0);
  assert.deepEqual(result.errors, {});
});

test('rollback publishes the latest displaced external edit and exposes all versions', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-rollback-reconcile-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const draft = Buffer.from('<draft/>'), a = '<external A/>', b = '<external B/>', c = '<external C/>';
  for (const third of [false, true]) {
    const file = path.join(root, `topic-${third}.dita`), directory = path.join(root, `journal-${third}`);
    await fs.writeFile(file, '<base/>');
    let phase = 0, folder;
    const io = { ...fs, async replaceWithBackup(target, staged, previous, options) {
      phase++;
      if (phase === 1) await fs.writeFile(target, a);
      if (phase === 2) await fs.writeFile(target, b);
      if (phase === 3 && third) await fs.writeFile(target, c);
      // Force a simulated race AFTER the last comparison; recovery must remain safe.
      return replaceWithBackup(target, staged, previous, { preserveStreams: options.preserveStreams });
    } };
    await assert.rejects(createAtomicWriter(io, directory)(file, draft, false, '<base/>', root), error => {
      folder = error.message.split('：').at(-1);
      return error.status === 409 && error.message.includes('versions.json');
    });
    assert.equal(phase, 3);
    assert.equal(await fs.readFile(file, 'utf8'), b);
    assert.equal(await fs.readFile(path.join(folder, 'disk'), 'utf8'), b);
    assert.deepEqual(await fs.readFile(path.join(folder, 'workbench')), draft);
    assert.equal(await fs.readFile(path.join(folder, 'original'), 'utf8'), a);
    assert.equal(await fs.readFile(path.join(folder, 'rollback-displaced'), 'utf8'), b);
    assert.equal(await fs.readFile(path.join(folder, 'reconcile-displaced'), 'utf8'), third ? c : a);
    const manifest = JSON.parse(await fs.readFile(path.join(folder, 'versions.json'), 'utf8'));
    for (const { snapshot, retainedPath } of manifest) {
      // The retained original is a live inode; C can change it after the A snapshot.
      if (third && snapshot === 'original') assert.equal(await fs.readFile(retainedPath, 'utf8'), c);
      else assert.deepEqual(await fs.readFile(retainedPath), await fs.readFile(path.join(folder, snapshot)));
    }
  }
});

test('Windows saves preserve text, binary and empty named NTFS data streams', { skip: process.platform !== 'win32' }, async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-ntfs-streams-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'topic.dita'), directory = path.join(root, 'journal');
  await fs.writeFile(file, '<base/>');
  const streams = [
    ['review-note', Buffer.from('外部审阅备注')],
    ['binary', Buffer.from(Array.from({ length: 140000 }, (_, i) => i % 251))],
    ['empty', Buffer.alloc(0)]
  ];
  for (const [name, bytes] of streams) await fs.writeFile(file + ':' + name, bytes);
  const writer = createAtomicWriter(fs, directory);
  for (const [before, after] of [['<base/>', '<draft/>'], ['<draft/>', '<updated/>']]) {
    await writer(file, Buffer.from(after), false, before);
    assert.equal(await fs.readFile(file, 'utf8'), after);
    for (const [name, bytes] of streams) assert.deepEqual(await fs.readFile(file + ':' + name), bytes, name);
  }
});

test('restart recovery exposes versions captured by an interrupted corrective exchange', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const { spawnSync } = require('node:child_process'), { recoverInterruptedSaves } = require('../lib/guarded-save');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-reconcile-restart-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'topic.dita'), directory = path.join(root, 'journal');
  await fs.writeFile(file, '<base/>');
  const worker = `const fs = require('node:fs/promises'), [mod, file, directory, root] = process.argv.slice(1);
    const replace = require(require('node:path').join(require('node:path').dirname(mod), 'file-replace')).replaceWithBackup;
    let phase = 0;
    require(mod).createAtomicWriter({ ...fs, async replaceWithBackup(target, staged, previous, options) {
      phase++;
      await fs.writeFile(target, '<external ' + phase + '/>');
      // Simulate a post-comparison race on a platform without conditional exchange.
      replace(target, staged, previous, { preserveStreams: options.preserveStreams });
      if (phase === 3) process.exit(81);
    } }, directory)(file, Buffer.from('<draft/>'), false, '<base/>', root).catch(() => process.exit(82));`;
  const child = spawnSync(process.execPath, ['-e', worker, require.resolve('../lib/document-files'), file, directory, root]);
  assert.equal(child.status, 81, child.stderr.toString());
  await recoverInterruptedSaves(root, directory);
  assert.equal(await fs.readFile(file, 'utf8'), '<external 2/>');
  const conflicts = path.join(directory, 'conflicts'), [folder] = await fs.readdir(conflicts);
  assert.equal(await fs.readFile(path.join(conflicts, folder, 'workbench'), 'utf8'), '<draft/>');
  assert.equal(await fs.readFile(path.join(conflicts, folder, 'rollback-displaced'), 'utf8'), '<external 2/>');
  assert.equal(await fs.readFile(path.join(conflicts, folder, 'reconcile-displaced'), 'utf8'), '<external 3/>');
  const manifest = JSON.parse(await fs.readFile(path.join(conflicts, folder, 'versions.json'), 'utf8'));
  assert.ok(manifest.some(version => version.snapshot === 'reconcile-displaced'));
  assert.ok(!(await fs.readdir(root)).some(name => name.startsWith('.dita-save-')));
});

test('publish-boundary conflicts never expose rejected drafts to an independent reader', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const { spawn } = require('node:child_process');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-private-rejection-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita'), stop = path.join(root, 'stop');
  await fs.writeFile(file, '<base/>');
  const child = spawn(process.execPath, ['-e', `const fs = require('node:fs'), [file, stop] = process.argv.slice(1);
    let reads = 0, drafts = 0;
    process.stdout.write('ready\\n');
    while (!fs.existsSync(stop)) {
      try { const value = fs.readFileSync(file, 'utf8'); reads++; if (value === '<rejected/>') drafts++; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    process.stdout.write(JSON.stringify({ reads, drafts }));`, file, stop], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const done = new Promise(resolve => child.on('close', resolve));
  await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.stdout.on('data', chunk => { output += chunk; if (output.includes('ready')) resolve(); });
  });
  // The independent reader may briefly share-lock the synthetic external
  // writer on Windows. Retry only fixture operations, never the save under
  // test, and still require the external mutation and precise 409 outcome.
  async function externalWrite(operation) {
    for (let attempt = 0; ; attempt++) {
      try { return await operation(); }
      catch (error) {
        if (process.platform !== 'win32' || attempt >= 30 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
          throw Object.assign(Error('外部编辑器测试操作失败：' + error.message), { cause: error });
        }
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    }
  }
  try {
    for (const mode of ['in-place', 'replace', 'same-bytes']) {
      await externalWrite(() => fs.writeFile(file, '<base/>'));
      const external = mode === 'same-bytes' ? '<base/>' : '<external/>';
      const io = { ...fs, async replaceWithBackup(target, staged, previous, options) {
        if (mode === 'in-place') await externalWrite(() => fs.writeFile(target, external));
        else {
          await fs.writeFile(target + '.other', external);
          await externalWrite(() => fs.rename(target + '.other', target));
        }
        return replaceWithBackup(target, staged, previous, options);
      } };
      await assert.rejects(createAtomicWriter(io, directory)(file, Buffer.from('<rejected/>'), false, '<base/>'), error => {
        assert.equal(error.status, 409, mode + ': ' + error.message + ' / ' + (error.cause?.message || ''));
        return true;
      });
      assert.equal(await fs.readFile(file, 'utf8'), external);
    }
  } finally { await fs.writeFile(stop, ''); await done; }
  assert.equal(await done, 0, stderr);
  const result = JSON.parse(output.slice(output.indexOf('\n') + 1));
  console.log('Rejected draft visibility:', result);
  assert.ok(result.reads > 0);
  assert.equal(result.drafts, 0);
});

test('renaming a target during conflict rollback does not recreate its old filename, including after restart', async t => {
  const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
  const { recoverInterruptedSaves } = require('../lib/guarded-save');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-rollback-rename-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita'), renamed = path.join(root, 'renamed.dita');
  await fs.writeFile(file, '<base/>');
  const io = { ...fs, async replaceWithBackup(target, staged, previous, options) {
    if (previous.endsWith('.previous')) {
      // Emulate a conflict discovered only after publication.
      await fs.writeFile(target, '<external/>');
      return replaceWithBackup(target, staged, previous);
    }
    await fs.rename(target, renamed);
    return replaceWithBackup(target, staged, previous, options);
  } };
  let folder;
  await assert.rejects(createAtomicWriter(io, directory)(file, Buffer.from('<draft/>'), false, '<base/>', root), error => {
    folder = error.message.split('：').at(-1);
    return error.status === 409 && error.message.includes('未重建');
  });
  assert.equal(await fs.readFile(renamed, 'utf8'), '<draft/>');
  assert.equal(await fs.readFile(path.join(folder, 'original'), 'utf8'), '<external/>');
  assert.equal(await fs.readFile(path.join(folder, 'workbench'), 'utf8'), '<draft/>');
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  await recoverInterruptedSaves(root, directory);
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
});

for (const sameBytes of [false, true]) test('Windows transaction rejects ' + (sameBytes ? 'same-byte inode replacement' : 'a byte change') + ' after the final synchronous path check', { skip: process.platform !== 'win32' }, async t => {
  const fs = require('node:fs/promises'), sync = require('node:fs'), path = require('node:path'), os = require('node:os');
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dita-inside-transaction-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'journal'), file = path.join(root, 'topic.dita'), replacement = path.join(root, 'replacement.dita');
  const external = sameBytes ? '<base/>' : '<external after check/>';
  await fs.writeFile(file, '<base/>');
  const before = await fs.stat(file, { bigint: true });
  let externalIdentity;
  if (sameBytes) {
    await fs.writeFile(replacement, external);
    await fs.writeFile(replacement + ':review-note', 'Outside editor metadata');
    externalIdentity = await fs.stat(replacement, { bigint: true });
    assert.notEqual(before.ino, externalIdentity.ino);
  }
  const original = sync.lstatSync;
  let checks = 0, folder;
  // The second synchronous stat is the final result of checkExpected().
  // Change the actual original after that result has been computed.
  sync.lstatSync = function (name, ...options) {
    const stat = original.call(this, name, ...options);
    if (name === file && ++checks === 2) {
      if (sameBytes) sync.renameSync(replacement, file);
      else sync.writeFileSync(file, external);
    }
    return stat;
  };
  try {
    await assert.rejects(createAtomicWriter(fs, directory)(file, Buffer.from('<rejected/>'), false, '<base/>', root), error => {
      folder = error.message.split('：').at(-1);
      return error.status === 409 && error.message.includes('目标版本已变化');
    });
  } finally { sync.lstatSync = original; }
  assert.ok(checks >= 2);
  assert.equal(await fs.readFile(file, 'utf8'), external);
  assert.equal(await fs.readFile(path.join(folder, 'disk'), 'utf8'), external);
  assert.equal(await fs.readFile(path.join(folder, 'workbench'), 'utf8'), '<rejected/>');
  if (sameBytes) {
    const after = await fs.stat(file, { bigint: true });
    assert.equal(after.ino, externalIdentity.ino);
    assert.equal(after.dev, externalIdentity.dev);
    assert.equal(await fs.readFile(file + ':review-note', 'utf8'), 'Outside editor metadata');
  }
});
