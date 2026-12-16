// @ts-check
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sameVersion } = require('./save-recovery');
/**
 * @typedef {import('node:fs').BigIntStats} Version
 * @typedef {{preserveStreams?:boolean, expected?:Buffer, version?:Version}} ReplaceOptions
 * @typedef {(file:string,staged:string,previous:string,options?:ReplaceOptions)=>void} Replace
 * @typedef {number|bigint} Handle
 * @param {string} [message] */
const stale = message => Object.assign(Error(message || '保存前目标版本已变化。'), { code: 'ESTALE' });

// POSIX has no compare-and-exchange filesystem operation. Make the last
// comparison synchronous, immediately beside the native replacement.
/** @param {string} file @param {Buffer} [expected] @param {Version} [version] */
function checkExpected(file, expected, version) {
  if (!expected) return;
  const before = fs.lstatSync(file, { bigint: true });
  if (!before.isFile() || version && !sameVersion(before, version) ||
      !fs.readFileSync(file).equals(expected) || !sameVersion(before, fs.lstatSync(file, { bigint: true }))) throw stale();
}
/** @type {Replace|undefined} */
let native;

function loadNative() {
  if (native) return native;
  // Koffi exposes index.cjs to require and a single ESM type declaration.
  /** @type {typeof import('koffi', { with: { 'resolution-mode': 'import' } })} */
  const koffi = require('node:module').createRequire(__filename)('koffi');
  if (process.platform === 'win32') {
    const kernel = koffi.load('kernel32.dll');
    const replace = kernel.func('int __stdcall ReplaceFileW(str16 file, str16 replacement, str16 backup, uint32_t flags, void *exclude, void *reserved)');
    const lastError = kernel.func('uint32_t __stdcall GetLastError()');
    const close = kernel.func('int __stdcall CloseHandle(intptr_t handle)');
    const ktm = koffi.load('KtmW32.dll');
    const createTransaction = ktm.func('intptr_t __stdcall CreateTransaction(void *attributes, void *uow, uint32_t options, uint32_t level, uint32_t flags, uint32_t timeout, str16 description)');
    const commit = ktm.func('int __stdcall CommitTransaction(intptr_t transaction)');
    const rollback = ktm.func('int __stdcall RollbackTransaction(intptr_t transaction)');
    const move = kernel.func('int __stdcall MoveFileTransactedW(str16 existing, str16 destination, void *progress, void *data, uint32_t flags, intptr_t transaction)');
    const findFirstStream = kernel.func('intptr_t __stdcall FindFirstStreamTransactedW(str16 file, int level, void *data, uint32_t flags, intptr_t transaction)');
    const findNextStream = kernel.func('int __stdcall FindNextStreamW(intptr_t search, void *data)');
    const findClose = kernel.func('int __stdcall FindClose(intptr_t search)');
    const openStream = kernel.func('intptr_t __stdcall CreateFileTransactedW(str16 file, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, intptr_t templateFile, intptr_t transaction, void *miniVersion, void *extended)');
    const fileInfo = kernel.func('int __stdcall GetFileInformationByHandle(intptr_t handle, void *info)');
    const read = kernel.func('int __stdcall ReadFile(intptr_t handle, void *buffer, uint32_t length, void *count, void *overlapped)');
    const write = kernel.func('int __stdcall WriteFile(intptr_t handle, void *buffer, uint32_t length, void *count, void *overlapped)');
    /** @param {Handle} handle */
    const invalid = handle => BigInt(handle) === -1n;
    /** @param {string} source @param {string} destination @param {Handle} transaction @returns {number} */
    function copyStream(source, destination, transaction) {
      const input = openStream(source, 0x80000000, 7, null, 3, 0x80, 0, transaction, null, null);
      if (invalid(input)) return lastError();
      try {
        const output = openStream(destination, 0x40000000, 7, null, 2, 0x80, 0, transaction, null, null);
        if (invalid(output)) return lastError();
        try {
          const buffer = Buffer.alloc(64 * 1024), count = Buffer.alloc(4);
          while (true) {
            if (!read(input, buffer, buffer.length, count, null)) return lastError();
            const length = count.readUInt32LE();
            if (!length) return 0;
            let offset = 0;
            while (offset < length) {
              if (!write(output, buffer.subarray(offset, length), length - offset, count, null)) return lastError();
              const written = count.readUInt32LE();
              if (!written) return 29; // ERROR_WRITE_FAULT
              offset += written;
            }
          }
        } finally { close(output); }
      } finally { close(input); }
    }
    // Validate the actual displaced data inside the transaction. TxF hides
    // both renames until commit and excludes non-transacted writers.
    /** @param {string} source @param {Buffer} expected @param {Version|undefined} version @param {Handle} transaction @returns {number} */
    function checkTransacted(source, expected, version, transaction) {
      const input = openStream(source, 0x80000000, 7, null, 3, 0x80, 0, transaction, null, null);
      if (invalid(input)) return lastError();
      try {
        if (version) {
          // BY_HANDLE_FILE_INFORMATION: volume serial at 28, 64-bit NTFS
          // file index (high/low DWORDs) at 44/48. Compare the same identity
          // recorded by Node's bigint stat before moving the target.
          const info = Buffer.alloc(52);
          if (!fileInfo(input, info)) return lastError() || 6800;
          const volume = BigInt(info.readUInt32LE(28));
          const index = (BigInt(info.readUInt32LE(44)) << 32n) | BigInt(info.readUInt32LE(48));
          if (volume !== version.dev || index !== version.ino) return -1;
        }
        const buffer = Buffer.alloc(64 * 1024), count = Buffer.alloc(4);
        let offset = 0;
        while (true) {
          if (!read(input, buffer, buffer.length, count, null)) return lastError();
          const length = count.readUInt32LE();
          if (!length) return offset === expected.length ? 0 : -1;
          if (!buffer.subarray(0, length).equals(expected.subarray(offset, offset + length))) return -1;
          offset += length;
        }
      } finally { close(input); }
    }
    // Copy named NTFS data streams from the actual displaced original, inside
    // the same transaction. The unnamed stream contains the workbench draft.
    /** @param {string} source @param {string} destination @param {Handle} transaction @returns {number} */
    function copyStreams(source, destination, transaction) {
      // WIN32_FIND_STREAM_DATA: LARGE_INTEGER + WCHAR[MAX_PATH + 36].
      const data = Buffer.alloc(8 + (260 + 36) * 2);
      const search = findFirstStream(source, 0, data, 0, transaction);
      if (invalid(search)) {
        const error = lastError();
        return error === 38 ? 0 : error; // ERROR_HANDLE_EOF
      }
      try {
        do {
          const name = data.toString('utf16le', 8).split('\0')[0];
          if (name !== '::$DATA' && name.endsWith(':$DATA')) {
            const error = copyStream(source + name, destination + name, transaction);
            if (error) return error;
          }
        } while (findNextStream(search, data));
        const error = lastError();
        return error === 38 ? 0 : error;
      } finally { findClose(search); }
    }
    /** @param {string} value */
    const extended = value => path.toNamespacedPath(path.resolve(value));
    /** @param {string} file @param {string} candidate @param {string} previous @param {boolean} preserveStreams
     * @param {Buffer|undefined} expected @param {Version|undefined} version @returns {number} */
    function transact(file, candidate, previous, preserveStreams, expected, version) {
      const transaction = createTransaction(null, null, 0, 0, 0, 0, null);
      if (BigInt(transaction) === -1n) return lastError();
      let committed = false;
      try {
        if (!move(file, previous, null, null, 0, transaction)) return lastError();
        if (expected) {
          const error = checkTransacted(previous, expected, version, transaction);
          if (error) return error === 2 || error === 3 ? 6800 : error;
        }
        if (preserveStreams) {
          const error = copyStreams(previous, candidate, transaction);
          if (error) return error === 2 || error === 3 ? 6800 : error; // A missing stream is not a missing target.
        }
        if (!move(candidate, file, null, null, 0, transaction)) return lastError();
        if (!commit(transaction)) return lastError();
        committed = true;
        return 0;
      } finally {
        if (!committed) rollback(transaction);
        close(transaction);
      }
    }
    native = (file, staged, previous, { preserveStreams = true, expected, version } = {}) => {
      const candidate = previous + '.candidate';
      fs.linkSync(staged, candidate);
      /** @type {[string,string,string]} */
      const names = [extended(file), extended(candidate), extended(previous)];
      try {
        checkExpected(file, expected, version);
        const transactionError = transact(...names, preserveStreams, expected, version);
        if (!transactionError) return;
        if (transactionError === 2 || transactionError === 3) {
          throw Object.assign(Error('保存目标已移动或删除。'), { code: 'ENOENT' });
        }
        // Some volumes and open writers disallow transactional operations.
        // Rollback must have completed before using the backup-producing API.
        if (fs.existsSync(previous) || !fs.existsSync(candidate)) {
          throw Object.assign(Error('Windows transactional replacement incomplete: ' + transactionError), { code: 'EPERM' });
        }
        if (transactionError === -1) throw stale();
        // An unguarded fallback would expose a draft before discovering a
        // conflict. Refuse guarded publication when isolation is unavailable.
        if (expected) throw stale('无法取得安全保存事务（' + transactionError + '），请关闭占用文件的编辑器或检查文件系统支持后重试。');
        console.warn('Windows transactional replacement unavailable:', transactionError);
        if (!replace(...names, 0, null, null)) {
          const code = lastError();
          throw Object.assign(Error('Windows ReplaceFileW failed: ' + code), { code: code === 2 || code === 3 ? 'ENOENT' : 'EPERM' });
        }
      } finally { fs.rmSync(candidate, { force: true }); }
    };
  } else {
    const libc = koffi.load(null);
    /** @type {((a:string,b:string)=>number)|null} */
    const exchange = process.platform === 'linux'
      ? (() => {
        const rename = libc.func('int renameat2(int olddirfd, const char *oldpath, int newdirfd, const char *newpath, unsigned int flags)');
        return (a, b) => rename(-100, a, -100, b, 2); // AT_FDCWD, RENAME_EXCHANGE
      })()
      : process.platform === 'darwin'
        ? (() => {
          const rename = libc.func('int renamex_np(const char *oldpath, const char *newpath, unsigned int flags)');
          return (a, b) => rename(a, b, 2); // RENAME_SWAP
        })()
        : null;
    if (!exchange) throw Object.assign(Error('此系统暂不支持带原件保留的文件交换。'), { code: 'ENOTSUP' });
    native = (file, staged, previous, { expected, version } = {}) => {
      fs.linkSync(staged, previous);
      try { checkExpected(file, expected, version); }
      catch (error) { fs.unlinkSync(previous); throw error; }
      if (exchange(file, previous) !== 0) {
        const errno = koffi.errno();
        fs.unlinkSync(previous);
        const code = Object.keys(koffi.os.errno).find(key => koffi.os.errno[key] === errno);
        throw Object.assign(Error('文件交换失败：' + (code || errno)), { code: code || 'EIO' });
      }
    };
  }
  return native;
}

// Capture the actual file displaced by the filesystem, even if another editor
// replaced the path immediately before publication. Keep the staged draft name.
/** @param {string} file @param {string} staged @param {string} previous @param {ReplaceOptions} [options] */
function replaceWithBackup(file, staged, previous, options) {
  return loadNative()(file, staged, previous, options);
}
module.exports = { replaceWithBackup };
