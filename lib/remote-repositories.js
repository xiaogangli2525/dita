// @ts-check
'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { randomUUID } = require('node:crypto');
const { aborted } = require('./abort');
/** @typedef {import('../public/data-contracts').RemoteGitTarget} Target
 * @typedef {Omit<Target,'remoteHead'>} Local */
/** @param {string} message */
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
/** @type {(keyof Local)[]} */
const targetFields = ['cwd', 'url', 'branch', 'upstreamBranch', 'head'];
/** @param {Target} expected */
function validateCheck(expected) {
  if (!targetFields.every(field => typeof expected?.[field] === 'string' && expected[field]) ||
      ![expected.head, expected.remoteHead].every(value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value))) {
    throw fail('请先检查远程状态');
  }
}
/** @param {Local} expected @param {Local} current */
function verifyTarget(expected, current) {
  if (targetFields.some(field => expected[field] !== current[field])) throw fail('本地仓库、分支或远程目标已变化，请重新检查', 409);
}
/** @param {unknown} value */
function validateRemote(value) {
  // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
  if (typeof value !== 'string' || value.length > 2048 || /[\s\x00-\x1f\\]/.test(value)) throw fail('请输入有效的 HTTPS 或 SSH Git 地址');
  if (/^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9_./%~-]+$/.test(value)) return value;
  let url; try { url = new URL(value); } catch { throw fail('仅支持 HTTPS 和 SSH Git 地址'); }
  if (!['https:', 'ssh:'].includes(url.protocol) || !url.hostname || url.hostname.startsWith('-') || url.password || url.search || url.hash || url.protocol === 'https:' && url.username || !url.pathname || url.pathname === '/') throw fail('仅支持不含密码、Token、查询参数的 HTTPS 或 SSH 仓库地址');
  if (url.protocol === 'ssh:' && url.username && !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(url.username)) throw fail('SSH 用户名无效');
  let pathname; try { pathname = decodeURIComponent(url.pathname); } catch { throw fail('仓库地址编码无效'); }
  // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
  if (/[\s\x00-\x1f\\]/.test(pathname)) throw fail('仓库地址路径无效');
  return value;
}
/** @param {unknown} value */
function validateName(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) || value.includes('..') || /\.$|\.lock$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) throw fail('本地名称须为 1–64 位字母、数字、短横线或下划线');
  return value;
}
/** @param {unknown} error */
function safeError(error) {
  return String(error && typeof error === 'object' && 'message' in error ? error.message : error).replace(/(https?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi, '$1[redacted]@').replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, '[redacted]').replace(/(Authorization\s*:\s*(?:Bearer|Basic)\s+)\S+/gi, '$1[redacted]').replace(/((?:password|access_token|token)\s*[:=]\s*)\S+/gi, '$1[redacted]');
}
// Transport injection is for local bare-repository tests, never HTTP input.
/** @param {{getRoot():string,repositoriesRoot:string,transport?:(url:string)=>string,
 * runGit:ReturnType<typeof import('./git-service').createGitService>['runGit']}} deps */
function createRemoteRepositories({ getRoot, repositoriesRoot, runGit, transport = value => value }) {
  /** @param {string} value @param {boolean} [optional] @param {AbortSignal} [signal] */
  async function branch(value, optional = false, signal) {
    aborted(signal);
    if (optional && !value) return '';
    // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
    if (typeof value !== 'string' || value.length > 200 || value.startsWith('-') || /[\s\x00-\x1f]/.test(value)) throw fail('分支名称无效');
    try { await runGit(['check-ref-format', '--branch', value], { cwd: await fs.realpath(repositoriesRoot), signal }); } catch { aborted(signal); throw fail('分支名称无效'); }
    return value;
  }
  /** @param {string[]} args @param {string} cwd @param {boolean} [network] @param {AbortSignal} [signal] */
  async function command(args, cwd, network = false, signal) {
    aborted(signal);
    const hooks = await fs.mkdtemp(path.join(os.tmpdir(), 'dita-empty-hooks-'));
    try {
      return await runGit(['-c', 'core.hooksPath=' + hooks, '-c', 'submodule.recurse=false', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', ...args], {
        cwd, signal, timeoutMs: network ? 120000 : 30000, processGroup: true, maxOutputBytes: 2 * 1024 * 1024,
        env: { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GCM_INTERACTIVE: 'never', GIT_LFS_SKIP_SMUDGE: '1', ...(!process.env.GIT_SSH_COMMAND ? { GIT_SSH_COMMAND: 'ssh -oBatchMode=yes -oStrictHostKeyChecking=yes -oConnectTimeout=15' } : {}) }
      });
    } catch (error) { if (error instanceof Error && error.name === 'AbortError') throw error; aborted(signal); throw fail(safeError(error) + (network ? '\n请检查网络及运行服务机器的 Git 凭据／SSH 主机信任配置。' : ''), network ? 502 : error instanceof Error && 'status' in error && typeof error.status === 'number' ? error.status : 500); }
    finally { await fs.rm(hooks, { recursive: true, force: true }); }
  }
  /** @param {string} url @param {{signal?: AbortSignal}} [options] @returns {Promise<{branches: string[], defaultBranch: string}>} */
  async function listBranches(url, { signal } = {}) {
    aborted(signal);
    url = validateRemote(url); await fs.mkdir(repositoriesRoot, { recursive: true });
    const output = await command(['ls-remote', '--symref', '--', transport(url), 'HEAD', 'refs/heads/*'], await fs.realpath(repositoriesRoot), true, signal);
    const names = new Set(); let defaultBranch = '';
    for (const line of output.split(/\r?\n/)) {
      const symbolic = /^ref: refs\/heads\/(.+)\tHEAD$/.exec(line); if (symbolic) defaultBranch = symbolic[1];
      const ref = /^[a-f0-9]{40,64}\trefs\/heads\/(.+)$/.exec(line); if (ref) names.add(ref[1]);
    }
    if (names.size > 500) throw fail('远程分支超过 500 个，请精简仓库分支后重试');
    return { branches: [...names].sort(), defaultBranch };
  }
  /** @param {{url:string,name:string,branch?:string}} input */
  async function clone({ url, name, branch: requested = '' }) {
    url = validateRemote(url); name = validateName(name); await fs.mkdir(repositoriesRoot, { recursive: true }); requested = await branch(requested, true);
    const root = await fs.realpath(repositoriesRoot), target = path.join(root, name);
    if (await fs.lstat(target).catch(() => null)) throw fail('本地名称已存在，请换一个名称', 409);
    const temporary = await fs.mkdtemp(path.join(root, '.dita-import-'));
    try {
      await command(['clone', '--no-recurse-submodules', '--single-branch', '--no-tags', ...(requested ? ['--branch', requested] : []), '--', transport(url), temporary], root, true);
      await command(['remote', 'set-url', 'origin', url], temporary); await current(temporary);
      if (await fs.lstat(target).catch(() => null)) throw fail('本地名称已存在，请换一个名称', 409);
      await fs.rename(temporary, target); return { path: target, name, url };
    } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  }
  /** @param {string} [cwd] @param {AbortSignal} [signal] */
  async function current(cwd = getRoot(), signal) {
    aborted(signal);
    cwd = await fs.realpath(cwd);
    const top = (await command(['rev-parse', '--show-toplevel'], cwd, false, signal)).trim();
    if (await fs.realpath(top) !== cwd) throw fail('请先选择 Git 仓库根目录');
    let url, name;
    try { url = (await command(['config', '--get', 'remote.origin.url'], cwd, false, signal)).trim(); name = (await command(['symbolic-ref', '--quiet', '--short', 'HEAD'], cwd, false, signal)).trim(); }
    catch { aborted(signal); throw fail('此仓库没有 origin 或处于游离 HEAD 状态，暂不能远程更新'); }
    validateRemote(url); await branch(name, false, signal);
    const merge = (await command(['config', '--get', 'branch.' + name + '.merge'], cwd, false, signal).catch(() => { aborted(signal); return ''; })).trim();
    const remote = (await command(['config', '--get', 'branch.' + name + '.remote'], cwd, false, signal).catch(() => { aborted(signal); return ''; })).trim();
    if (remote !== 'origin' || !merge.startsWith('refs/heads/')) throw fail('当前分支没有跟踪 origin 分支，请先在 Git 中配置上游');
    const upstreamBranch = await branch(merge.slice(11), false, signal), head = (await command(['rev-parse', '--verify', 'HEAD'], cwd, false, signal)).trim();
    const changes = (await command(['status', '--porcelain', '--untracked-files=normal'], cwd, false, signal)).trim();
    return { cwd, url, branch: name, upstreamBranch, head, dirty: Boolean(changes), changes: changes ? changes.split(/\r?\n/) : [] };
  }
  async function info() { try { return { available: true, ...(await current()) }; } catch (error) { return { available: false, message: safeError(error) }; } }
  /** @param {Target|null} [expected] @param {{signal?:AbortSignal}} [options] */
  async function check(expected, { signal } = {}) {
    const before = await current(getRoot(), signal), queryOnly = !expected;
    const ref = queryOnly ? 'refs/dita-check/' + randomUUID() : 'refs/remotes/origin/' + before.upstreamBranch;
    if (expected) verifyTarget(expected, before);
    try {
      const options = queryOnly ? ['--no-write-fetch-head', '--no-auto-maintenance', '--refmap='] : [];
      await command(['fetch', '--no-tags', '--no-recurse-submodules', ...options, '--', transport(before.url), '+refs/heads/' + before.upstreamBranch + ':' + ref], before.cwd, true, signal);
      const remoteHead = (await command(['rev-parse', '--verify', ref + '^{commit}'], before.cwd, false, signal)).trim();
      const after = await current(before.cwd, signal);
      verifyTarget(before, after);
      if (expected && expected.remoteHead !== remoteHead) throw fail('远程版本已变化，请重新检查', 409);
      const [ahead, behind] = (await command(['rev-list', '--left-right', '--count', after.head + '...' + remoteHead], after.cwd, false, signal)).trim().split(/\s+/).map(Number);
      const latest = await current(getRoot(), signal);
      verifyTarget(after, latest);
      return { available: true, ...latest, remoteHead, ahead, behind };
    } finally {
      if (queryOnly) await command(['update-ref', '-d', ref], before.cwd);
    }
  }
  /** @param {Target} expected */
  async function update(expected) {
    validateCheck(expected);
    const before = await current();
    verifyTarget(expected, before);
    if (before.dirty) throw fail('Git 工作区有未提交或未跟踪的文件，请先提交或暂存；内容已保留', 409);
    const status = await check(expected);
    if (status.dirty) throw fail('Git 工作区已变化，请先提交或暂存', 409);
    if (status.ahead) throw fail(status.behind ? '本地与远程已分叉，请在 Git 中处理后重试' : '本地有尚未推送的提交，请先在 Git 中处理', 409);
    if (!status.behind) return { updated: false, info: status };
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
      const file = (await command(['rev-parse', '--git-path', marker], status.cwd)).trim();
      if (await fs.lstat(path.resolve(status.cwd, file)).catch(() => null)) throw fail('Git 正在合并、变基或拣选，请先完成当前操作', 409);
    }
    const latest = await current();
    verifyTarget(expected, latest);
    if (latest.dirty) throw fail('Git 工作区已变化，请先提交或暂存', 409);
    await command(['merge', '--ff-only', '--no-edit', '--no-overwrite-ignore', status.remoteHead], status.cwd);
    return { updated: true, info: await current() };
  }
  /** @param {Target} expected */
  async function push(expected) {
    validateCheck(expected);
    const status = await check(expected);
    if (status.behind) throw fail('远程分支包含本地没有的提交，请先同步', 409);
    if (!status.ahead) return { pushed: false, info: status };
    verifyTarget(expected, await current());
    const ref = 'refs/heads/' + status.upstreamBranch;
    // Ancestry was checked above. The lease also requires the destination
    // to still have the exact reviewed commit when the remote accepts it.
    await command(['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
      '--force-with-lease=' + ref + ':' + status.remoteHead, '--', transport(status.url), status.head + ':' + ref], status.cwd, true);
    return { pushed: true, info: { ...status, remoteHead: status.head, ahead: 0, behind: 0 } };
  }
  return { listBranches, clone, info, check, update, push };
}
module.exports = { createRemoteRepositories, validateRemote, validateName, safeError };
