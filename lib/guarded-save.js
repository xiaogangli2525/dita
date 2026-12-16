// @ts-check
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { saveError, journalDirectory, archiveVersions, conflict, readVersion } = require('./save-recovery');
const { replaceWithBackup } = require('./file-replace');

/** @typedef {{name:string,host:string,pid:number,exchange?:boolean,draftBytes?:number}} Header
 * @typedef {Parameters<typeof archiveVersions>[5]} Retained
 * @param {unknown} error */
const absent = error => { if (saveError(error).code !== 'ENOENT') throw error; };
/** @type {Set<string>} */
const activeRecords = new Set();
/** @param {string} root */
const rootKey = root => createHash('sha256').update(root).digest('hex');
/** @param {string} root @param {string} directory */
const logDirectory = (root, directory) => path.join(directory, 'single', rootKey(root));
/** @param {unknown} name @returns {name is string} */
function validName(name) {
  return typeof name === 'string' && name.length > 0 && !path.isAbsolute(name) &&
    name.split(/[\\/]/).every(part => part && part !== '..' && part !== '.' && part.toLowerCase() !== '.git');
}

/** @param {string} log @param {Header} record @param {Buffer} draft */
async function writeRecord(log, record, draft) {
  await fs.mkdir(path.dirname(log), { recursive: true, mode: 0o700 });
  const handle = await fs.open(log + '.tmp', 'wx', 0o600);
  try {
    try {
      // The journal owns independent bytes even after the staged inode becomes public.
      await handle.writeFile(JSON.stringify({ ...record, draftBytes: draft.length }) + '\n');
      await handle.writeFile(draft);
      await handle.sync();
    }
    finally { await handle.close(); }
    await fs.rename(log + '.tmp', log);
  } finally { await fs.rm(log + '.tmp', { force: true }); }
}

/** @param {string} root @param {string} directory */
function archiveParents(root, directory) {
  return [path.join(directory, 'retired'), path.join(path.dirname(root), '.dita-save-recovery-' + rootKey(root).slice(0, 16))];
}

// Check the actual destination before moving the document. A filesystem
// without a writable same-volume recovery directory must leave it in place.
/** @param {string} staged @param {string} root @param {string} directory @param {string} id */
async function prepareOriginalArchive(staged, root, directory, id) {
  for (const parent of archiveParents(root, directory)) {
    const probe = path.join(parent, '.probe-' + id);
    try {
      await fs.mkdir(parent, { recursive: true, mode: 0o700 });
      await fs.link(staged, probe);
      await fs.rm(probe);
      return path.join(parent, id);
    } catch (error) {
      if (!['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EEXIST'].includes(saveError(error).code || '')) throw error;
    }
  }
  throw Object.assign(Error('无法在原文件所在卷保留恢复原件，请将 DITA_SAVE_JOURNAL_DIR 设置到同一卷的可写目录。'), { status: 409 });
}

// An open descriptor can keep writing a displaced file after the save has
// returned. Keep a permanent name for the actual inode, not a byte snapshot.
/** @param {string} previous @param {string} folder @param {string} file */
async function preserveOriginal(previous, folder, file) {
  const original = await fs.lstat(previous, { bigint: true });
  if (!original.isFile()) throw Error('原文件已被替换成非普通文件：' + previous);
  const disk = path.join(folder, 'disk');
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  try { await fs.writeFile(path.join(folder, 'target.txt'), file, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (saveError(error).code !== 'EEXIST' || await fs.readFile(path.join(folder, 'target.txt'), 'utf8') !== file) throw error;
  }
  try { await fs.link(previous, disk); }
  catch (error) {
    if (saveError(error).code !== 'EEXIST') throw error;
    const existing = await fs.lstat(disk, { bigint: true });
    if (existing.dev !== original.dev || existing.ino !== original.ino) throw error;
  }
}

/** @param {string} root @param {string} directory @param {string} id */
async function cleanArchiveProbes(root, directory, id) {
  for (const parent of archiveParents(root, directory)) {
    try { await fs.rm(path.join(parent, '.probe-' + id), { force: true }); }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EROFS'].includes(saveError(error).code || '')) throw error;
    }
  }
}

// Backups can exist before the native exchange if the process was stopped.
/** @param {string} previous @param {string} staged */
async function displaced(previous, staged) {
  const old = await fs.lstat(previous, { bigint: true }).catch(absent);
  if (!old) return false;
  const draft = await fs.lstat(staged, { bigint: true }).catch(absent);
  return !draft || old.dev !== draft.dev || old.ino !== draft.ino;
}

/**
 * @param {{io:Pick<typeof fs,'link'|'rm'> & {replaceWithBackup?:typeof replaceWithBackup},
 * file:string,staged:string,bytes:Buffer,expected:Buffer|string,decode:(data:Buffer)=>string,
 * root:string,directory?:string}} options */
async function replaceChecked({ io, file, staged, bytes, expected, decode, root, directory = journalDirectory() }) {
  /** @type {(data:Buffer)=>boolean} */
  const matchesBaseline = Buffer.isBuffer(expected) ? data => data.equals(expected) : data => decode(data) === expected;
  /** @param {Buffer|undefined} disk @param {Buffer} [prior] @param {Retained} [retained] @param {string} [reason] */
  const rejectConflict = (disk, prior, retained, reason) => conflict(file, staged, disk, prior, bytes, directory, retained, reason);
  const baseline = await readVersion(file, matchesBaseline);
  if (!baseline.matches) return rejectConflict(baseline.disk);
  const id = path.basename(staged).slice('.dita-save-'.length);
  const log = path.join(logDirectory(root, directory), id + '.save');
  const previous = staged + '.previous', rollback = staged + '.rollback', reconcile = staged + '.reconcile';
  const replace = io.replaceWithBackup || replaceWithBackup;
  const parent = await fs.realpath(path.dirname(file));
  const name = path.relative(root, path.join(parent, path.basename(file)));
  if (!validName(name)) throw Object.assign(Error('保存目标已移出当前工作区。'), { status: 409 });
  const target = path.join(root, name);
  activeRecords.add(log);
  let published = false, retain = false, removed = false, preserved = false, rollbackPreserved = false, reconcilePreserved = false, recovery;
  try {
    await writeRecord(log, { name, host: os.hostname(), pid: process.pid, exchange: true }, bytes);
    const probe = staged + '.probe';
    try { await io.link(staged, probe); }
    catch (caught) {
      const error = saveError(caught);
      if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(error.code || '')) {
        throw Object.assign(Error('此文件系统不支持硬链接，无法安全覆盖现有文件。'), { status: 409, code: error.code, cause: error });
      }
      throw error;
    } finally { await io.rm(probe, { force: true }); }
    recovery = await prepareOriginalArchive(staged, root, directory, id);
    const final = await readVersion(file, matchesBaseline);
    if (!final.matches) return await rejectConflict(final.disk);
    await replace(file, staged, previous, { expected: final.disk, version: final.version });
    published = true;
    await preserveOriginal(previous, recovery, target);
    preserved = true;
    const captured = await readVersion(previous, matchesBaseline);
    const live = await readVersion(file, data => data.equals(bytes));
    if (!captured.matches) {
      const retained = [{ name: 'original', retainedPath: path.join(recovery, 'disk'), bytes: captured.disk }];
      if (live.matches) {
        // Restore A. If another editor wrote B before the restore, capture B
        // and make one corrective exchange, without silently discarding C.
        try {
          await replace(file, previous, rollback, { preserveStreams: false, expected: live.disk, version: live.version });
        } catch (caught) {
          const error = saveError(caught);
          if (!['ESTALE', 'ENOENT'].includes(error.code || '')) throw error;
          const current = await readVersion(file, data => data.equals(bytes));
          published = current.matches;
          return await rejectConflict(current.disk, captured.disk, retained, error.code === 'ENOENT' ? '保存冲突期间目标已移动或删除，未重建原路径。' : error.message);
        }
        published = false;
        const restored = path.join(path.dirname(recovery), id + '-rollback');
        await preserveOriginal(rollback, restored, target);
        rollbackPreserved = true;
        const displacedDraft = await readVersion(rollback, data => data.equals(bytes));
        retained.push({ name: 'rollback-displaced', retainedPath: path.join(restored, 'disk'), bytes: displacedDraft.disk });
        const current = await readVersion(file, data => Boolean(captured.disk?.equals(data)));
        if (!displacedDraft.matches && current.matches) {
          try {
            await replace(file, rollback, reconcile, { preserveStreams: false, expected: current.disk, version: current.version });
          } catch (caught) {
            const error = saveError(caught);
            if (!['ESTALE', 'ENOENT'].includes(error.code || '')) throw error;
            return await rejectConflict((await readVersion(file, () => true)).disk, captured.disk, retained, error.code === 'ENOENT' ? '保存冲突期间目标已移动或删除，未重建原路径。' : error.message);
          }
          const reconciled = path.join(path.dirname(recovery), id + '-reconcile');
          await preserveOriginal(reconcile, reconciled, target);
          reconcilePreserved = true;
          const intervening = await readVersion(reconcile, () => true);
          retained.push({ name: 'reconcile-displaced', retainedPath: path.join(reconciled, 'disk'), bytes: intervening.disk });
        }
      }
      const current = await readVersion(file, () => true);
      return await rejectConflict(current.disk, captured.disk, retained);
    }
    if (!live.matches) return await rejectConflict(live.disk, captured.disk);
    await io.rm(previous, { force: true });
    removed = true;
    const retired = await readVersion(path.join(recovery, 'disk'), matchesBaseline);
    if (!retired.matches) return await rejectConflict(retired.disk);
  } catch (caught) {
    const error = saveError(caught);
    const original = await displaced(previous, staged), restored = await displaced(rollback, previous), reconciled = await displaced(reconcile, rollback);
    if (['ENOENT', 'ESTALE'].includes(error.code || '') && !original && !published) {
      return await rejectConflict((await readVersion(file, () => true)).disk, undefined, [], error.code === 'ENOENT' ? '保存目标已移动或删除，未重建原路径。' : error.message);
    }
    if (original && !published && !restored) published = (await readVersion(file, data => data.equals(bytes))).matches;
    if (published) error.published = true;
    if ((original && !preserved) || (restored && !rollbackPreserved) || (reconciled && !reconcilePreserved) || (error.status !== 409 && (original || published))) {
      retain = true;
      throw Object.assign(Error('保存中断，请保留恢复文件 ' + [previous, rollback, reconcile].join('；') + ' 和草稿 ' + staged + '，重新打开工作区后核对。', { cause: error }), { status: 409, keepStaged: true, published });
    }
    retain = Boolean(error.keepStaged);
    throw error;
  } finally {
    if (!retain) {
      try {
        await cleanArchiveProbes(root, directory, id);
        for (const temp of [...(removed ? [] : [previous]), previous + '.candidate', rollback, rollback + '.candidate', reconcile, reconcile + '.candidate']) await io.rm(temp, { force: true });
        await fs.rm(log, { force: true });
      } catch (error) { console.warn('单文件保存记录待清理：', log, saveError(error).message); }
    }
    activeRecords.delete(log);
  }
}
/** @param {number} pid */
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    const { code } = saveError(error);
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    throw error;
  }
}

/** @param {string} root @param {string} directory */
async function recoverInterruptedSaves(root, directory) {
  const dir = logDirectory(root, directory);
  const logs = await fs.readdir(dir).catch(absent) || [];
  for (const name of logs) {
    if (!/^[a-f0-9-]{36}\.(?:save|json)$/.test(name)) continue;
    const log = path.join(dir, name);
    if (activeRecords.has(log)) continue;
    const raw = await fs.readFile(log).catch(absent);
    if (!raw) continue;
    // Older journals contain just the JSON header and have no private draft.
    const newline = name.endsWith('.save') ? raw.indexOf(10) : -1;
    if (name.endsWith('.save') && newline < 0) throw Error('保存恢复记录缺少文件头：' + log);
    /** @type {unknown} */
    const record = JSON.parse((newline < 0 ? raw : raw.subarray(0, newline)).toString('utf8'));
    if (!record || typeof record !== 'object' || !('name' in record) || !validName(record.name) ||
        !('pid' in record) || typeof record.pid !== 'number' || !Number.isSafeInteger(record.pid) || record.pid < 1 ||
        !('host' in record) || typeof record.host !== 'string' ||
        ('exchange' in record && typeof record.exchange !== 'boolean')) throw Error('单文件保存恢复记录无效：' + log);
    const exchange = 'exchange' in record && record.exchange === true;
    const snapshot = newline < 0 ? undefined : raw.subarray(newline + 1);
    if (snapshot && (!('draftBytes' in record) || snapshot.length !== record.draftBytes)) throw Error('工作台草稿恢复记录不完整：' + log);
    if (record.host !== os.hostname() || (record.pid !== process.pid && alive(record.pid))) continue;
    const file = path.join(root, record.name), parent = path.dirname(file);
    if (path.relative(await fs.realpath(parent), parent)) throw Error('保存目录已变化，请核对恢复记录：' + log);
    const staged = path.join(parent, '.dita-save-' + name.slice(0, -5)), previous = staged + '.previous';
    const id = name.slice(0, -5);
    await cleanArchiveProbes(root, directory, id);
    const rollback = staged + '.rollback', reconcile = staged + '.reconcile';
    const original = exchange ? await displaced(previous, staged) : Boolean(await fs.lstat(previous).catch(absent));
    const restored = exchange && await displaced(rollback, previous);
    const reconciled = exchange && await displaced(reconcile, rollback);
    const retained = [];
    /** @param {string} target */
    const regularBytes = async target => (await readVersion(target, () => true)).disk;
    // An absent path may have been deliberately renamed or deleted by an
    // outside editor. Archive all versions; never recreate it during recovery.
    /** @type {[boolean,string,string,string][]} */
    const versions = [
      [original, previous, '', 'original'],
      [restored, rollback, '-rollback', 'rollback-displaced'],
      [reconciled, reconcile, '-reconcile', 'reconcile-displaced']
    ];
    for (const [exists, version, suffix, role] of versions) {
      if (!exists) continue;
      const folder = await prepareOriginalArchive(version, root, directory, id + suffix);
      await preserveOriginal(version, folder, file);
      retained.push({ name: role, retainedPath: path.join(folder, 'disk'), bytes: await regularBytes(version) });
    }
    const draft = snapshot ?? await fs.readFile(staged).catch(absent);
    if (draft) {
      const folder = await archiveVersions(file, draft, await regularBytes(file), original ? await regularBytes(previous) : undefined, directory, retained);
      console.warn('已恢复中断的单文件保存，版本副本：', folder);
    }
    for (const item of [staged + '.probe', staged, previous, previous + '.candidate', rollback, rollback + '.candidate', reconcile, reconcile + '.candidate', log]) await fs.rm(item, { force: true });
  }
}

module.exports = { replaceChecked, recoverInterruptedSaves };
