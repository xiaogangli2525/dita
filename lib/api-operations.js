// @ts-check
'use strict';
const knowledgeReads = new Set(['/api/knowledge/catalog', '/api/knowledge/capture', '/api/knowledge/verify']);

/** @param {string | undefined} method @param {string} pathname @returns {'none'|'read'|'write'} */
function workspaceAccess(method, pathname) {
  const source = knowledgeReads.has(pathname);
  if ((method === 'POST' && ['/api/remotes/branches', '/api/remote/check'].includes(pathname)) ||
      (pathname.startsWith('/api/knowledge/') && !source) ||
      ['/api/ai/propose', '/api/ai/scan', '/api/ai/config'].includes(pathname)) return 'none';
  if (pathname === '/api/workspace' || (method !== 'GET' && !source && pathname !== '/api/export/pdf')) return 'write';
  return 'read';
}

/** @param {(file: string, content: string, opts: {expectedContent: string, root?: string}) => Promise<void>} writer
 * @param {string} file @param {string} content @param {unknown} expected @param {string} [root] */
function saveExisting(writer, file, content, expected, root) {
  if (typeof expected !== 'string') throw Object.assign(Error('保存需要打开文件时的磁盘版本，请保留修改并重新打开。'), { status: 409 });
  return writer(file, content, { expectedContent: expected, root });
}

/** @param {{listBranches(url: string, options?: {signal?: AbortSignal}): Promise<{branches: string[], defaultBranch: string}>}} remote
 * @param {unknown} url @param {() => void} assertCurrent @param {AbortSignal} [signal] */
async function remoteBranches(remote, url, assertCurrent, signal) {
  if (typeof url !== 'string') throw Object.assign(Error('请输入远程 Git 地址'), { status: 400 });
  assertCurrent();
  const result = await remote.listBranches(url, { signal });
  assertCurrent();
  return result;
}
module.exports = { workspaceAccess, saveExisting, remoteBranches };
