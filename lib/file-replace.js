'use strict';
const fs = require('node:fs');
const path = require('node:path');
let native;

function loadNative() {
  if (native) return native;
  const koffi = require('koffi');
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
    const extended = value => path.toNamespacedPath(path.resolve(value));
    function transact(file, candidate, previous) {
      const transaction = createTransaction(null, null, 0, 0, 0, 0, null);
      if (BigInt(transaction) === -1n) return lastError();
      let committed = false;
      try {
        if (!move(file, previous, null, null, 0, transaction)) return lastError();
        if (!move(candidate, file, null, null, 0, transaction)) return lastError();
        if (!commit(transaction)) return lastError();
        committed = true;
        return 0;
      } finally {
        if (!committed) rollback(transaction);
        close(transaction);
      }
    }
    native = (file, staged, previous) => {
      const candidate = previous + '.candidate';
      fs.linkSync(staged, candidate);
      const names = [file, candidate, previous].map(extended);
      try {
        const transactionError = transact(...names);
        if (!transactionError) return;
        if (transactionError === 2 || transactionError === 3) {
          throw Object.assign(Error('保存目标已移动或删除。'), { code: 'ENOENT' });
        }
        // Some volumes and open writers disallow transactional operations.
        // Rollback must have completed before using the backup-producing API.
        if (fs.existsSync(previous) || !fs.existsSync(candidate)) {
          throw Object.assign(Error('Windows transactional replacement incomplete: ' + transactionError), { code: 'EPERM' });
        }
        console.warn('Windows transactional replacement unavailable:', transactionError);
        if (!replace(...names, 0, null, null)) {
          const code = lastError();
          throw Object.assign(Error('Windows ReplaceFileW failed: ' + code), { code: code === 2 || code === 3 ? 'ENOENT' : 'EPERM' });
        }
      } finally { fs.rmSync(candidate, { force: true }); }
    };
  } else {
    const libc = koffi.load(null);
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
    native = (file, staged, previous) => {
      fs.linkSync(staged, previous);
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
function replaceWithBackup(file, staged, previous) {
  return loadNative()(file, staged, previous);
}
module.exports = { replaceWithBackup };
