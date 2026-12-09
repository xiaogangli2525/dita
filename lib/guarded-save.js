'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { journalDirectory, archiveVersions, conflict, readVersion } = require('./save-recovery');

const absent = error => { if (error.code !== 'ENOENT') throw error; };
const activeRecords = new Set();
const rootKey = root => createHash('sha256').update(root).digest('hex');
const logDirectory = (root, directory) => path.join(directory, 'single', rootKey(root));
function validName(name) {
  return typeof name === 'string' && name.length > 0 && !path.isAbsolute(name) &&
    name.split(/[\\/]/).every(part => part && part !== '..' && part !== '.' && part.toLowerCase() !== '.git');
}

async function restoreIfMissing(previous, file, io) {
  try { await io.link(previous, file); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
}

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

function archiveParents(root, directory) {
  return [path.join(directory, 'retired'), path.join(path.dirname(root), '.dita-save-recovery-' + rootKey(root).slice(0, 16))];
}

// Check the actual destination before moving the document. A filesystem
// without a writable same-volume recovery directory must leave it in place.
async function prepareOriginalArchive(staged, root, directory, id) {
  for (const parent of archiveParents(root, directory)) {
    const probe = path.join(parent, '.probe-' + id);
    try {
      await fs.mkdir(parent, { recursive: true, mode: 0o700 });
      await fs.link(staged, probe);
      await fs.rm(probe);
      return path.join(parent, id);
    } catch (error) {
      if (!['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'EEXIST'].includes(error.code)) throw error;
    }
  }
  throw Object.assign(Error('无法在原文件所在卷保留恢复原件，请将 DITA_SAVE_JOURNAL_DIR 设置到同一卷的可写目录。'), { status: 409 });
}

// An open descriptor can keep writing a displaced file after the save has
// returned. Keep a permanent name for the actual inode, not a byte snapshot.
async function preserveOriginal(previous, folder, file) {
  const original = await fs.lstat(previous, { bigint: true });
  if (!original.isFile()) throw Error('原文件已被替换成非普通文件：' + previous);
  const disk = path.join(folder, 'disk');
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  try { await fs.writeFile(path.join(folder, 'target.txt'), file, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code !== 'EEXIST' || await fs.readFile(path.join(folder, 'target.txt'), 'utf8') !== file) throw error;
  }
  try { await fs.link(previous, disk); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const existing = await fs.lstat(disk, { bigint: true });
    if (existing.dev !== original.dev || existing.ino !== original.ino) throw error;
  }
}

async function cleanArchiveProbes(root, directory, id) {
  for (const parent of archiveParents(root, directory)) {
    try { await fs.rm(path.join(parent, '.probe-' + id), { force: true }); }
    catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EROFS'].includes(error.code)) throw error;
    }
  }
}

// Publish only into a vacant name. A competing editor can take that name at
// any point; its file is never replaced during publication or restoration.
async function replaceChecked({ io, file, staged, bytes, expected, decode, root, directory = journalDirectory() }) {
  const matchesBaseline = Buffer.isBuffer(expected) ? data => data.equals(expected) : data => decode(data) === expected;
  const baseline = await readVersion(file, matchesBaseline);
  const rejectConflict = (disk, displaced) => conflict(file, staged, disk, displaced, bytes, directory);
  if (!baseline.matches) return rejectConflict(baseline.disk);
  const id = path.basename(staged).slice('.dita-save-'.length);
  const log = path.join(logDirectory(root, directory), id + '.save');
  const previous = staged + '.previous', probe = staged + '.probe';
  // Windows may spell the temporary directory using its 8.3 alias.
  const parent = await fs.realpath(path.dirname(file));
  const name = path.relative(root, path.join(parent, path.basename(file)));
  if (!validName(name)) throw Object.assign(Error('保存目标已移出当前工作区。'), { status: 409 });
  activeRecords.add(log);
  let moved = false, published = false, restored = false, previousRemoved = false, retain = false;
  try {
    await writeRecord(log, { name, host: os.hostname(), pid: process.pid }, bytes);
    // Check hard-link support while the original is still at its normal path.
    try { await io.link(staged, probe); }
    catch (error) {
      if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(error.code)) {
        throw Object.assign(Error('此文件系统不支持硬链接，无法安全覆盖现有文件。请保留草稿并另存到支持硬链接的位置。', { cause: error }), { status: 409, code: error.code });
      }
      throw error;
    }
    await io.rm(probe);
    const recovery = await prepareOriginalArchive(staged, root, directory, id);
    try { await io.rename(file, previous); moved = true; }
    catch (error) {
      if (error.code === 'ENOENT') return await rejectConflict(undefined);
      throw error;
    }
    await preserveOriginal(previous, recovery, path.join(root, name));
    const captured = await readVersion(previous, matchesBaseline);
    if (captured.matches) {
      try { await io.link(staged, file); published = true; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      if (published) {
        // An editor holding an open descriptor can still write the moved inode.
        const final = await readVersion(previous, matchesBaseline);
        const live = await readVersion(file, data => data.equals(bytes));
        if (final.matches && live.matches) {
          await io.rm(previous, { force: true });
          previousRemoved = true;
          const retired = await readVersion(path.join(recovery, 'disk'), matchesBaseline);
          if (retired.matches) return;
          return await rejectConflict(retired.disk);
        }
        return await rejectConflict(live.matches ? final.disk : live.disk, final.disk);
      }
    }
    await restoreIfMissing(previous, file, io);
    restored = true;
    const live = await readVersion(file, matchesBaseline);
    return await rejectConflict(live.disk, captured.disk);
  } catch (error) {
    if (published) error.published = true;
    if (moved && !published && !restored) {
      try { await restoreIfMissing(previous, file, io); }
      catch (cause) {
        retain = true;
        throw Object.assign(Error('保存中断，请保留恢复文件 ' + previous + ' 和 ' + staged + '，重新打开工作区后重试。', { cause }), { status: 409, keepStaged: true });
      }
    }
    if (moved && error.status !== 409) {
      retain = true;
      throw Object.assign(Error('无法完成保存。请保留磁盘原件 ' + previous + ' 和工作台副本 ' + staged + '，并核对 ' + file + '。', { cause: error }), { status: 409, keepStaged: true, published });
    }
    retain = Boolean(error.keepStaged);
    throw error;
  } finally {
    if (!retain) {
      try {
        await io.rm(probe, { force: true });
        await cleanArchiveProbes(root, directory, id);
        if (!previousRemoved) await io.rm(previous, { force: true });
        await fs.rm(log, { force: true });
      } catch (error) { console.warn('单文件保存记录待清理：', log, error.message); }
    }
    activeRecords.delete(log);
  }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; if (error.code === 'EPERM') return true; throw error; }
}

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
    const record = JSON.parse((newline < 0 ? raw : raw.subarray(0, newline)).toString('utf8'));
    const snapshot = newline < 0 ? undefined : raw.subarray(newline + 1);
    if (snapshot && snapshot.length !== record.draftBytes) throw Error('工作台草稿恢复记录不完整：' + log);
    if (!validName(record.name) || !Number.isSafeInteger(record.pid) || record.pid < 1) throw Error('单文件保存恢复记录无效：' + log);
    if (record.host !== os.hostname() || (record.pid !== process.pid && alive(record.pid))) continue;
    const file = path.join(root, record.name), parent = path.dirname(file);
    if (path.relative(await fs.realpath(parent), parent)) throw Error('保存目录已变化，请核对恢复记录：' + log);
    const staged = path.join(parent, '.dita-save-' + name.slice(0, -5)), previous = staged + '.previous';
    const id = name.slice(0, -5);
    await cleanArchiveProbes(root, directory, id);
    const original = await fs.lstat(previous).catch(absent);
    if (original) {
      await restoreIfMissing(previous, file, fs);
      const folder = await prepareOriginalArchive(previous, root, directory, id);
      await preserveOriginal(previous, folder, file);
    }
    const draft = snapshot ?? await fs.readFile(staged).catch(absent);
    if (draft) {
      const regularBytes = async target => (await readVersion(target, () => true)).disk;
      const folder = await archiveVersions(file, draft, await regularBytes(file), await regularBytes(previous), directory);
      console.warn('已恢复中断的单文件保存，版本副本：', folder);
    }
    for (const item of [staged + '.probe', staged, previous, log]) await fs.rm(item, { force: true });
  }
}

module.exports = { replaceChecked, recoverInterruptedSaves };
