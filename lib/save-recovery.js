// @ts-check
'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

/** @param {NodeJS.ProcessEnv} [env] */
function journalDirectory(env = process.env) {
  const windows = process.platform === 'win32';
  return env.DITA_SAVE_JOURNAL_DIR || path.join(windows ?
    env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local') :
    env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), windows ? 'DITA Lite' : 'dita-lite', 'map-saves');
}

/** @param {string} file @param {Buffer} bytes */
async function saveCopy(file, bytes) {
  const handle = await fs.open(file, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

/** @typedef {{name: string, bytes?: Buffer, retainedPath: string}} RetainedVersion */
/** @param {string} file @param {Buffer} draft @param {Buffer | undefined} disk @param {Buffer} [displaced] @param {string} [directory] @param {RetainedVersion[]} [retained] */
async function archiveVersions(file, draft, disk, displaced, directory = journalDirectory(), retained = []) {
  const parent = path.join(directory, 'conflicts');
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  const folder = await fs.mkdtemp(path.join(parent, 'save-'));
  await saveCopy(path.join(folder, 'target.txt'), Buffer.from(file));
  await saveCopy(path.join(folder, 'workbench'), draft);
  if (disk) await saveCopy(path.join(folder, 'disk'), disk);
  if (displaced && (!disk || !displaced.equals(disk))) await saveCopy(path.join(folder, 'previous'), displaced);
  if (retained.length) {
    for (const version of retained) {
      if (version.bytes) await saveCopy(path.join(folder, version.name), version.bytes);
    }
    await saveCopy(path.join(folder, 'versions.json'), Buffer.from(JSON.stringify(retained.map(({ name, bytes, retainedPath }) => ({
      snapshot: bytes ? name : null, retainedPath
    })), null, 2)));
  }
  return folder;
}

/** @param {string} file @param {string} staged @param {Buffer | undefined} disk @param {Buffer} [displaced] @param {Buffer} [draft] @param {string} [directory] @param {RetainedVersion[]} [retained] @param {string} [reason] @returns {Promise<never>} */
async function conflict(file, staged, disk, displaced, draft, directory, retained = [], reason = '文件已在磁盘上变化。') {
  let folder;
  try { folder = await archiveVersions(file, draft || await fs.readFile(staged), disk, displaced, directory, retained); }
  catch (cause) {
    throw Object.assign(Error('磁盘版本已变化，恢复副本写入失败。请保留临时文件：' + [staged, ...retained.map(v => v.retainedPath)].join('；'), { cause }), { status: 409, keepStaged: true });
  }
  throw Object.assign(Error(reason + '请比较恢复目录中的文件' + (retained.length ? '（含回滚期间捕获的版本，原件路径见 versions.json）' : '') + '：' + folder), { status: 409 });
}

/** @param {import('node:fs').BigIntStats} a @param {import('node:fs').BigIntStats} b */
function sameVersion(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
}

/** Compare after staging and fsync. Also detect an editor replacing the path while its previous inode is being read.
 * @param {string} file @param {(bytes: Buffer) => boolean} accept
 * @returns {Promise<{matches:true,disk:Buffer,version:import('node:fs').BigIntStats}|{matches:false,disk?:Buffer}>} */
async function readVersion(file, accept) {
  let disk;
  try {
    const before = await fs.lstat(file, { bigint: true });
    if (before.isFile()) {
      const handle = await fs.open(file, 'r');
      try {
        if (sameVersion(before, await handle.stat({ bigint: true }))) disk = await handle.readFile();
      } finally { await handle.close(); }
      let matches = false;
      try { matches = disk !== undefined && accept(disk); }
      catch { /* Preserve undecodable bytes as a conflict too. */ }
      if (matches && disk !== undefined && sameVersion(before, await fs.lstat(file, { bigint: true }))) return { matches: true, disk, version: before };
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  return { matches: false, disk };
}

// Keep publication and recovery flags attached to the original error across
// the atomic writer, single-file recovery and batch rollback.
/** @param {unknown} cause
 * @returns {Error & {code?:string,status?:number,published?:boolean,keepStaged?:boolean}} */
function saveError(cause) {
  if (cause instanceof Error) return cause;
  return new Error('保存操作异常', { cause });
}

module.exports = { saveError, journalDirectory, archiveVersions, conflict, readVersion, sameVersion };
