// @ts-check
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs/promises');
const { spawn } = require('child_process');
const { decodeXmlBuffer } = require('./document-files');
const { aborted } = require('./abort');

// Read the workspace root at each operation. A repository switch must never
// leave Git pointing at the root captured when the server was constructed.
/** @typedef {{cwd?:string,env?:NodeJS.ProcessEnv,binary?:boolean,timeoutMs?:number,maxOutputBytes?:number,
 * processGroup?:boolean,signal?:AbortSignal,errorStatus?:number}} GitOptions
 * @param {{getRoot:()=>string,repositoriesRoot:string,checkedResolve:(path:string)=>Promise<string>}} dependencies */
function createGitService({ getRoot, repositoriesRoot, checkedResolve }) {
  /** @param {unknown} error */
  function cleanGitError(error) {
    if (!(error instanceof Error)) return String(error || 'Git command failed');
    const detail = String(('stderr' in error && error.stderr) || ('stdout' in error && error.stdout) || error.message || '').trim();
    return detail || error.message || 'Git command failed';
  }

  /** @param {string} message */
  function gitError(message, status = 400) {
    return Object.assign(new Error(message), { status });
  }

  /** @param {string} executable @param {string[]} args @param {GitOptions & {cwd:string}} options */
  async function runGitOnce(executable, args, options) {
    aborted(options.signal);
    const output = path.join(os.tmpdir(), `dita-git-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`);
    /** @type {import('node:fs/promises').FileHandle|undefined} */
    let handle;
    try {
      handle = await fs.open(output, 'w');
      aborted(options.signal);
      const fd = handle.fd;
      await new Promise((resolve, reject) => {
        const child = spawn(executable, args, {
          cwd: options.cwd,
          windowsHide: true,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          detached: Boolean(options.processGroup && process.platform !== 'win32'),
          stdio: ['ignore', fd, 'pipe']
        });
        let stderr = '', timedOut = false, cancelled = false;
        /** @type {NodeJS.Timeout|undefined} */
        let killTimer;
        child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
        /** @param {NodeJS.Signals} signal */
        function stop(signal) {
          try {
            if (options.processGroup && process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
            else if (options.processGroup && process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
            else child.kill(signal);
          } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) console.warn('Git 子进程终止失败：', cleanGitError(error)); }
        }
        const timer = setTimeout(() => { timedOut = true; stop('SIGTERM'); killTimer = setTimeout(() => stop('SIGKILL'), 1000); }, options.timeoutMs || 30000);
        function cancel() {
          cancelled = true; stop('SIGTERM'); clearTimeout(killTimer);
          killTimer = setTimeout(() => stop('SIGKILL'), 1000);
        }
        function cleanup() { clearTimeout(timer); clearTimeout(killTimer); options.signal?.removeEventListener('abort', cancel); }
        options.signal?.addEventListener('abort', cancel, { once: true });
        if (options.signal?.aborted) cancel();
        child.once('error', error => { cleanup(); reject(error); });
        child.once('close', code => {
          cleanup();
          if (cancelled) reject(Object.assign(Error('已取消 Git 操作'), { name: 'AbortError' }));
          else if (timedOut) reject(new Error('Git command timed out'));
          else if (code === 0) resolve(undefined);
          else reject(Object.assign(new Error(`Git command failed with exit code ${code}`), { code, stderr }));
        });
      });
      aborted(options.signal);
      if ((await handle.stat()).size > (options.maxOutputBytes || 20 * 1024 * 1024)) throw new Error('Git output exceeded limit');
      return await fs.readFile(output, { encoding: options.binary ? undefined : 'utf8', signal: options.signal });
    } finally {
      await handle?.close().catch(() => {});
      await fs.rm(output, { force: true }).catch(() => {});
    }
  }

  /** @overload @param {string[]} args @param {GitOptions & {binary:true}} options @returns {Promise<Buffer>} */
  /** @overload @param {string[]} args @param {GitOptions & {binary?:false}} [options] @returns {Promise<string>} */
  /** @overload @param {string[]} args @param {GitOptions} options @returns {Promise<string|Buffer>} */
  /** @param {string[]} args @param {GitOptions} [options] */
  async function runGit(args, options = {}) {
    try {
      aborted(options.signal);
      const git = await findGitExecutable();
      aborted(options.signal);
      return await runGitOnce(git, args, { ...options, cwd: options.cwd || getRoot() });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'EACCES')) executable = undefined;
      throw Object.assign(new Error(cleanGitError(error)), { status: Number(options.errorStatus || 500) });
    }
  }


  // Share discovery across the requests for a manual. Explicit overrides are
  // read on every call, and a failed probe must not poison later attempts.
  /** @type {Promise<string>|undefined} */
  let executable;
  function findGitExecutable() {
    if (process.env.GIT_EXECUTABLE) return Promise.resolve(process.env.GIT_EXECUTABLE);
    executable ??= probeExecutable().catch(error => {
      executable = undefined;
      throw error;
    });
    return executable;
  }

  async function probeExecutable() {
    const candidates = process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'cmd', 'git.exe'), 'C:\\Program Files\\Git\\cmd\\git.exe', 'git.exe', 'git']
      : ['git'];
    for (const candidate of candidates) {
      const available = await new Promise(resolve => {
        const child = spawn(candidate, ['--version'], { windowsHide: true, stdio: 'ignore' });
        child.once('error', () => resolve(false));
        child.once('spawn', () => {
          child.kill();
          resolve(true);
        });
      });
      if (available) return candidate;
    }
    throw gitError('Git executable not available', 500);
  }
  /** @param {string} [target] @param {AbortSignal} [signal] */
  async function gitRoot(target = getRoot(), signal) {
    const stdout = await runGit(['rev-parse', '--show-toplevel'], { cwd: target, errorStatus: 404, signal });
    return path.resolve(stdout.trim());
  }

  /** @param {string} directory @param {AbortSignal} [signal] */
  async function isRepositoryRoot(directory, signal) {
    try {
      const root = await gitRoot(directory, signal);
      return path.relative(await fs.realpath(directory), await fs.realpath(root)) === '';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return false;
    }
  }

  /** @param {string} value @param {{signal?:AbortSignal}} [options] */
  async function resolveSelectedRepository(value, { signal } = {}) {
    aborted(signal);
    const target = await fs.realpath(path.resolve(String(value || '')));
    const allowedRoot = await fs.realpath(repositoriesRoot);
    const parent = path.dirname(target);
    if (target !== allowedRoot && parent !== allowedRoot) {
      throw gitError('Repository must be a direct child of the repositories root', 403);
    }
    const stat = await fs.stat(target).catch(() => null);
    if (!stat?.isDirectory()) throw gitError('Repository directory not found', 404);
    if (!await isRepositoryRoot(target, signal)) throw gitError('请选择 Git 仓库的根目录或链接工作树的根目录。', 400);
    return target;
  }

  async function listRepositories() {
    const entries = await fs.readdir(repositoriesRoot, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    const repositories = [];
    if (await isRepositoryRoot(repositoriesRoot)) {
      const root = await fs.realpath(repositoriesRoot);
      repositories.push({ path: root, name: path.basename(root) });
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.dita-import-')) continue;
      const absolute = path.join(repositoriesRoot, entry.name);
      if (await isRepositoryRoot(absolute)) repositories.push({ path: absolute, name: path.basename(absolute) });
    }
    repositories.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return repositories;
  }

  async function listBranches() {
    if (!await isRepositoryRoot(getRoot())) throw gitError('请先选择 Git 工作树根目录，再查看或切换分支。', 400);
    let current = '';
    try {
      current = (await runGit(['branch', '--show-current'])).trim();
    } catch {
      current = '';
    }
    const stdout = await runGit(['for-each-ref', '--format=%(refname:short)%09%(objectname:short)%09%(committerdate:iso8601)', 'refs/heads']);
    const branches = stdout.split(/\r?\n/).filter(Boolean).map(line => {
      const [name, commit, date = ''] = line.split('\t');
      return { name, commit, date, current: name === current };
    });
    return { current: current || '(detached)', branches };
  }

  async function gitWorktreeStatus() {
    const stdout = await runGit(['status', '--porcelain']);
    return { clean: !stdout.trim(), changes: stdout.trim() ? stdout.trim().split(/\r?\n/) : [] };
  }


  // Only overlap identical lookups. A nested repository can appear between
  // opens and the next request must discover it even if the path is unchanged.
  /** @type {Map<string, Promise<string>>} */
  const pendingRoots = new Map();
  /** @param {string} directory */
  function documentRoot(directory) {
    const existing = pendingRoots.get(directory);
    if (existing) return existing;
    const pending = gitRoot(directory).finally(() => pendingRoots.delete(directory));
    pendingRoots.set(directory, pending);
    return pending;
  }

  /** @param {string} relativeFilePath */
  async function gitInfo(relativeFilePath) {
    try {
      const absolute = await checkedResolve(relativeFilePath);
      const root = await documentRoot(path.dirname(absolute));
      const gitRelative = path.relative(root, absolute).replace(/\\/g, '/');
      let status = 'unknown';
      try {
        const statusResult = await runGit(['--literal-pathspecs', 'status', '--porcelain', '--', gitRelative], { cwd: root });
        status = statusResult ? statusResult.slice(0, 2) : 'clean';
      } catch {
        status = 'unknown';
      }
      try {
        const content = decodeXmlBuffer(await runGit(['show', `HEAD:${gitRelative}`], { cwd: root, binary: true }));
        return { available: true, status, content };
      } catch {
        return { available: false, status, content: '' };
      }
    } catch {
      return null;
    }
  }

  /** @param {unknown} value */
  async function switchBranch(value) {
    const branch = String(value || '').trim();
    if (!branch || /[\r\n\0^:?*[\\]/.test(branch) || branch.startsWith('-') || branch === '.' || branch === '..') {
      throw gitError('Invalid branch name');
    }
    const branches = await listBranches();
    if (!branches.branches.some(item => item.name === branch)) throw gitError('Branch not found', 404);
    const status = await gitWorktreeStatus();
    if (!status.clean) {
      throw gitError('工作区有尚未提交的修改。请先提交或暂存（git stash），再切换分支；当前内容已保留。', 409);
    }
    try {
      await runGit(['switch', '--no-overwrite-ignore', branch], { env: { LC_ALL: 'C' } });
    } catch (error) {
      if (error instanceof Error && /would be (?:overwritten|removed) by (?:checkout|switch)/i.test(error.message)) {
        throw gitError('切换分支会覆盖本地文件。请先将下列文件移出工作区或另存，再切换分支。\n' + error.message, 409);
      }
      throw error;
    }
  }

  return { runGit, gitInfo, listRepositories, listBranches, gitWorktreeStatus,
    resolveSelectedRepository, switchBranch };
}
module.exports = { createGitService };
