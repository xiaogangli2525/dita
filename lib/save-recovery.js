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

/** @param {string} file @param {string} staged @param {Buffer | undefined} disk @returns {Promise<never>} */
async function conflict(file, staged, disk) {
  let folder;
  try {
    const parent = path.join(journalDirectory(), 'conflicts');
    await fs.mkdir(parent, { recursive: true, mode: 0o700 });
    folder = await fs.mkdtemp(path.join(parent, 'save-'));
    await saveCopy(path.join(folder, 'workbench'), await fs.readFile(staged));
    if (disk) await saveCopy(path.join(folder, 'disk'), disk);
    await saveCopy(path.join(folder, 'target.txt'), Buffer.from(file));
  } catch (cause) {
    throw Object.assign(Error('磁盘版本已变化，恢复副本写入失败。工作台修改保留在：' + staged, { cause }), { status: 409, keepStaged: true });
  }
  throw Object.assign(Error('文件已在磁盘上变化。工作台修改和可读取的磁盘版本保存在：' + folder), { status: 409 });
}

/** @param {import('node:fs').BigIntStats} a @param {import('node:fs').BigIntStats} b */
function sameVersion(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs;
}

/** Compare after staging and fsync. Also detect an editor replacing the path while its previous inode is being read.
 * @param {string} file @param {string} staged @param {string} expected @param {(bytes: Buffer) => string} decode */
async function verifyReplacement(file, staged, expected, decode) {
  let disk;
  try {
    const before = await fs.lstat(file, { bigint: true });
    if (before.isFile()) {
      const handle = await fs.open(file, 'r');
      try {
        if (sameVersion(before, await handle.stat({ bigint: true }))) disk = await handle.readFile();
      } finally { await handle.close(); }
      let matches = false;
      try { matches = disk !== undefined && decode(disk) === expected; }
      catch { /* Preserve undecodable bytes as a conflict too. */ }
      if (matches && sameVersion(before, await fs.lstat(file, { bigint: true }))) return;
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  return conflict(file, staged, disk);
}

module.exports = { journalDirectory, verifyReplacement };
