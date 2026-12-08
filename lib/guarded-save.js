'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { journalDirectory, archiveVersions, conflict, readVersion } = require('./save-recovery');

const absent = error => { if (error.code !== 'ENOENT') throw error; };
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

async function writeRecord(log, record) {
  await fs.mkdir(path.dirname(log), { recursive: true, mode: 0o700 });
  const handle = await fs.open(log + '.tmp', 'wx', 0o600);
  try {
    try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(log + '.tmp', log);
  } finally { await fs.rm(log + '.tmp', { force: true }); }
}

// Publish only into a vacant name. A competing editor can take that name at
// any point; its file is never replaced during publication or restoration.
async function replaceChecked({ io, file, staged, bytes, expected, decode, root }) {
  const matchesBaseline = data => decode(data) === expected;
  const baseline = await readVersion(file, matchesBaseline);
  if (!baseline.matches) return conflict(file, staged, baseline.disk);
  const id = path.basename(staged).slice('.dita-save-'.length);
  const log = path.join(logDirectory(root, journalDirectory()), id + '.json');
  const previous = staged + '.previous', probe = staged + '.probe';
  // Windows may spell the temporary directory using its 8.3 alias.
  const parent = await fs.realpath(path.dirname(file));
  const name = path.relative(root, path.join(parent, path.basename(file)));
  if (!validName(name)) throw Object.assign(Error('保存目标已移出当前工作区。'), { status: 409 });
  await writeRecord(log, { name, host: os.hostname(), pid: process.pid });
  let moved = false, published = false, restored = false, retain = false;
  try {
    // Check hard-link support while the original is still at its normal path.
    try { await io.link(staged, probe); }
    catch (error) {
      if (['ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes(error.code)) {
        throw Object.assign(Error('此文件系统不支持硬链接，无法安全覆盖现有文件。请保留草稿并另存到支持硬链接的位置。', { cause: error }), { status: 409, code: error.code });
      }
      throw error;
    }
    await io.rm(probe);
    try { await io.rename(file, previous); moved = true; }
    catch (error) {
      if (error.code === 'ENOENT') return await conflict(file, staged, undefined);
      throw error;
    }
    const captured = await readVersion(previous, matchesBaseline);
    if (captured.matches) {
      try { await io.link(staged, file); published = true; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      if (published) {
        // An editor holding an open descriptor can still write the moved inode.
        const final = await readVersion(previous, matchesBaseline);
        const live = await readVersion(file, data => data.equals(bytes));
        if (final.matches && live.matches) return;
        return await conflict(file, staged, live.matches ? final.disk : live.disk, final.disk, bytes);
      }
    }
    await restoreIfMissing(previous, file, io);
    restored = true;
    const live = await readVersion(file, matchesBaseline);
    return await conflict(file, staged, live.disk, captured.disk, bytes);
  } catch (error) {
    if (moved && !published && !restored) {
      try { await restoreIfMissing(previous, file, io); }
      catch (cause) {
        retain = true;
        throw Object.assign(Error('保存中断，请保留恢复文件 ' + previous + ' 和 ' + staged + '，重新打开工作区后重试。', { cause }), { status: 409, keepStaged: true });
      }
    }
    if (moved && error.status !== 409) {
      retain = true;
      throw Object.assign(Error('无法完成保存。请保留磁盘原件 ' + previous + ' 和工作台副本 ' + staged + '，并核对 ' + file + '。', { cause: error }), { status: 409, keepStaged: true });
    }
    retain = Boolean(error.keepStaged);
    throw error;
  } finally {
    if (!retain) {
      try {
        await io.rm(probe, { force: true });
        await io.rm(previous, { force: true });
        await fs.rm(log, { force: true });
      } catch (error) { console.warn('单文件保存记录待清理：', log, error.message); }
    }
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
    if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
    const log = path.join(dir, name), raw = await fs.readFile(log, 'utf8').catch(absent);
    if (!raw) continue;
    const record = JSON.parse(raw);
    if (!validName(record.name) || !Number.isSafeInteger(record.pid) || record.pid < 1) throw Error('单文件保存恢复记录无效：' + log);
    if (record.host !== os.hostname() || alive(record.pid)) continue;
    const file = path.join(root, record.name), parent = path.dirname(file);
    if (path.relative(await fs.realpath(parent), parent)) throw Error('保存目录已变化，请核对恢复记录：' + log);
    const staged = path.join(parent, '.dita-save-' + name.slice(0, -5)), previous = staged + '.previous';
    const original = await fs.lstat(previous).catch(absent);
    if (original) await restoreIfMissing(previous, file, fs);
    const draft = await fs.readFile(staged).catch(absent);
    if (draft) {
      const regularBytes = async target => (await readVersion(target, () => true)).disk;
      const folder = await archiveVersions(file, draft, await regularBytes(file), await regularBytes(previous));
      console.warn('已恢复中断的单文件保存，版本副本：', folder);
    }
    for (const item of [staged + '.probe', staged, previous, log]) await fs.rm(item, { force: true });
  }
}

module.exports = { replaceChecked, recoverInterruptedSaves };
