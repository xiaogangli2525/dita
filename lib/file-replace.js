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
    native = (file, staged, previous) => {
      const candidate = previous + '.candidate';
      fs.linkSync(staged, candidate);
      const extended = value => path.toNamespacedPath(path.resolve(value));
      try {
        if (!replace(extended(file), extended(candidate), extended(previous), 0, null, null)) {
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
