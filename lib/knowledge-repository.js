// @ts-check
'use strict';
const fs = require('node:fs/promises'), path = require('node:path');
const { repositoryId } = require('./knowledge-repository-id');
const { createModuleReader } = require('./knowledge-module-reader');
const { aborted } = require('./abort');
const { createHash } = require('node:crypto');
const { decodeXmlBuffer, resolveWorkspacePath } = require('./document-files');
/** @typedef {{repositoryRoot:string,revision?:string,branch?:string}} Selection
 * @typedef {{path:string,sha256:string|null}} RecordHash
 * @typedef {{oid?:string,local?:string,cwd?:string,size?:number}} InventoryItem */
/** @param {string} message */
const fail = (message, status = 400) => Object.assign(Error(message), { status });
/** @param {Uint8Array} bytes */
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
/** @param {string} name */
const sidecar = name => ['.dita-project.json', '.dita-note-rules.json'].includes(name);
/** @param {string} name */
const supported = name => /\.(dita|ditamap|xml|ditaval|png|jpe?g|gif|bmp|webp|svg)$/i.test(name) || sidecar(name);
/** @param {unknown} value */
function relative(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || /[\\:\0]/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) throw fail('来源文件路径无效');
  return value;
}
/** @param {string} root @param {string} name @param {AbortSignal} [signal] */
async function diskBytes(root, name, signal) {
  aborted(signal);
  const resolved = await resolveWorkspacePath(root, name);
  if (path.relative(path.join(root, name), resolved)) throw fail('来源路径含符号链接：' + name, 403);
  aborted(signal);
  const file = await fs.open(resolved, 'r');
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > 20 * 1024 * 1024) throw fail('来源不是普通文件或超过 20 MiB：' + name, 413);
    const buffer = Buffer.alloc(before.size + 1); let offset = 0;
    while (offset < buffer.length) { aborted(signal); const { bytesRead } = await file.read(buffer, offset, Math.min(65536, buffer.length - offset), offset); if (!bytesRead) break; offset += bytesRead; }
    aborted(signal);
    const after = await file.stat();
    if (offset !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw fail('来源在核对期间发生变化：' + name, 409);
    return buffer.subarray(0, offset);
  } finally { await file.close(); }
}
/** @param {{getRoot():string,git: Pick<ReturnType<typeof import('./git-service').createGitService>,'resolveSelectedRepository'|'runGit'>}} deps */
function createRepositoryAccess({ git, getRoot }) {
  /** @param {Selection} selection @param {{signal?:AbortSignal}} [options] */
  async function open(selection, { signal } = {}) {
    aborted(signal);
    if (!selection || typeof selection.repositoryRoot !== 'string') throw fail('请选择文档库');
    /** @type {string} */
    let root;
    if (path.resolve(selection.repositoryRoot) === path.resolve(getRoot())) root = await fs.realpath(getRoot());
    else root = await git.resolveSelectedRepository(selection.repositoryRoot, { signal });
    /** @overload @param {string[]} args @param {{cwd:string,binary:true}} options @returns {Promise<Buffer>} */
    /** @overload @param {string[]} args @param {{cwd?:string,binary?:false}} [options] @returns {Promise<string>} */
    /** @param {string[]} args @param {{cwd?:string,binary?:boolean}} [options] */
    async function command(args, options = {}) {
      aborted(signal);
      const result = await git.runGit(['-c', 'protocol.allow=never', '-c', 'core.fsmonitor=false', ...args], { cwd: root, maxOutputBytes: 24 * 1024 * 1024,
        env: { GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0' }, ...options, signal, processGroup: true });
      aborted(signal); return result;
    }
    const revision = selection.revision === undefined ? '' : selection.revision;
    // eslint-disable-next-line no-control-regex -- Revision text is never passed to a shell or interpreted as an option.
    if (typeof revision !== 'string' || revision.length > 200 || revision.startsWith('-') || /[\s\x00-\x1f]/.test(revision)) throw fail('Git 版本无效');
    const currentBranch = async () => (await command(['branch', '--show-current'])).trim() || '(detached)';
    const workingBranch = await currentBranch();
    const target = ['--verify', '--end-of-options', (revision || 'HEAD') + '^{commit}'];
    const resolve = async () => (await command(['rev-parse', ...target])).trim();
    // Read all three from one Git process. Parse from the end so newlines in
    // a checkout path cannot be confused with the shallow flag or the OID.
    const info = (await command(['rev-parse', '--show-toplevel', '--is-shallow-repository', ...target])).trimEnd().split(/\r?\n/);
    const commit = info.pop(), shallow = info.pop(), top = info.join('\n');
    if (!top || !shallow || !commit || !/^(true|false)$/.test(shallow) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || await fs.realpath(top) !== root) {
      throw fail('请选择独立 Git 仓库的根目录', 403);
    }
    if (!revision && selection.branch !== undefined && (selection.branch || '(detached)') !== workingBranch) throw fail('当前分支为 ' + workingBranch + '，与方案中的 ' + (selection.branch || '游离 HEAD') + ' 不符。请选择 Git 版本或核对来源设置。', 409);
    /** @type {Map<string,InventoryItem>} */
    const inventory = new Map(), invalidSidecars = new Set(), links = new Map(), blocked = new Map(); let walked = 0;
    if (revision) {
      const output = await command(['ls-tree', '-r', '-t', '-z', '-l', commit]);
      for (const row of output.split('\0').filter(Boolean)) {
        aborted(signal);
        if (++walked > 20000) throw fail('仓库文件过多，请拆分文档库');
        const match = /^(\d+) (\w+) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/.exec(row);
        if (match && match[2] === 'blob' && ['100644', '100755'].includes(match[1]) && supported(match[5])) inventory.set(relative(match[5]), { oid: match[3], size: Number(match[4]) });
        else if (match && sidecar(match[5])) invalidSidecars.add(match[5]);
        else if (match?.[1] === '160000') links.set(relative(match[5]), match[3]);
        else if (match?.[1] === '120000') blocked.set(match[5], '符号链接');
      }
    } else {
      const staged = await command(['ls-files', '--stage', '-z']);
      for (const row of staged.split('\0')) {
        const link = /^160000 ([a-f0-9]+) 0\t([\s\S]+)$/.exec(row);
        if (link) links.set(relative(link[2]), link[1]);
      }
      async function walk(directory = '', depth = 0) {
        aborted(signal);
        if (depth > 40) throw fail('文档目录层级过深');
        const entries = await fs.readdir(path.join(root, directory), { withFileTypes: true });
        if (directory && entries.some(entry => entry.name === '.git')) { blocked.set(directory, '独立嵌套仓库，父库未登记此子模块'); return; }
        for (const entry of entries) {
          aborted(signal);
          if (++walked > 20000) throw fail('仓库文件过多，请拆分文档库');
          if (!directory && sidecar(entry.name) && !entry.isFile()) { invalidSidecars.add(entry.name); continue; }
          if (['.git', 'node_modules'].includes(entry.name) || entry.name.startsWith('.dita-import-')) continue;
          const name = directory ? directory + '/' + entry.name : entry.name;
          if (entry.isSymbolicLink()) { blocked.set(name, '符号链接'); continue; }
          if (links.has(name)) continue;
          if (entry.isDirectory()) await walk(name, depth + 1);
          else if (entry.isFile() && supported(name)) inventory.set(relative(name), {});
        }
      }
      await walk();
    }
    const modules = createModuleReader({ root, links, command, revision, signal });
    /** @param {string} name */
    async function locate(name) {
      if (inventory.has(name)) return inventory.get(name);
      if (!supported(name)) return null;
      const item = await modules.locate(name);
      if (item) inventory.set(name, item);
      return item;
    }
    /** @type {Map<string,string|null>} */
    const consumed = new Map(); let bytes = 0;
    /** @param {string} name */
    async function read(name, optional = false) {
      aborted(signal);
      relative(name); const item = await locate(name);
      if (invalidSidecars.has(name)) throw fail('来源配置须为普通文件：' + name);
      if (!item) {
        if (!optional) {
          for (const [prefix, reason] of blocked) if (name === prefix || name.startsWith(prefix + '/')) throw fail('无法读取「' + prefix + '」（' + reason + '）：' + name, 403);
          if (!supported(name)) throw fail('来源文件类型不受支持：' + name);
          throw fail('在「' + path.basename(root) + '」的' + (revision ? ' Git 版本 ' + revision : '已保存文件') + '中，来源文件不存在：' + name + '。请核对手册相对路径及公共素材目录。', 404);
        }
        consumed.set(name, null); return null;
      }
      if (revision && !item.oid) throw fail('来源缺少 Git 对象标识，请重新选择版本', 409);
      if ((item.size ?? 0) > 20 * 1024 * 1024) throw fail('来源文件超过 20 MiB：' + name, 413);
      const data = revision && item.oid ? await command(['cat-file', 'blob', item.oid], { cwd: item.cwd || root, binary: true }) : await diskBytes(root, name, signal);
      bytes += data.length; if (data.length > 20 * 1024 * 1024 || bytes > 48 * 1024 * 1024 || consumed.size >= 256 && !consumed.has(name)) throw fail('来源超过限制（256 文件／48 MiB），请缩小手册范围', 413);
      const digest = hash(data);
      if (consumed.has(name) && consumed.get(name) !== digest) throw fail('来源在核对期间发生变化：' + name, 409);
      consumed.set(name, digest); return data;
    }
    /** @param {RecordHash[]} [records] */
    async function assertCurrent(records = [...consumed].map(([path, sha256]) => ({ path, sha256 }))) {
      if (await resolve() !== commit || !revision && await currentBranch() !== workingBranch) throw fail('来源版本已变化，请重新核对', 409);
      if (revision) return;
      for (const record of records) {
        aborted(signal);
        relative(record.path);
        if (!supported(record.path) || record.sha256 === null && !sidecar(record.path)) throw fail('来源文件类型不受支持', 403);
        if (record.sha256 === null) {
          const stat = await fs.lstat(path.join(root, record.path)).catch(cause => { if (cause.code !== 'ENOENT') throw cause; return null; });
          if (stat) throw fail('来源配置已变化，请重新核对：' + record.path, 409);
          continue;
        }
        const item = await locate(record.path);
        if (!item) throw fail('来源文件已变化或无法读取：' + record.path, 409);
        const data = await diskBytes(root, record.path, signal);
        if (hash(data) !== record.sha256) throw fail('来源文件已变化，请重新核对：' + record.path, 409);
      }
    }
    async function provenance() {
      let dirty = false;
      if (!revision) {
        dirty = Boolean((await command(['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'])).trim());
        if (!dirty && consumed.size) {
          const trackedByRoot = new Map();
          for (const [name, digest] of consumed) {
            if (digest === null) continue;
            const item = inventory.get(name);
            if (!item) throw fail('来源清单已变化，请重新核对', 409);
            const cwd = item.cwd || root;
            if (!trackedByRoot.has(cwd)) trackedByRoot.set(cwd, new Set((await command(['ls-files', '--cached', '-z'], { cwd })).split('\0')));
            if (!trackedByRoot.get(cwd).has(item.local || name)) { dirty = true; break; }
          }
        }
      }
      return { commit, branch: revision || workingBranch, dirty };
    }
    return { root, revision, commit, branch: revision || workingBranch, inventory, read,
      text: async (/** @type {string} */ name, optional = false) => { const bytes = await read(name, optional); return bytes == null ? null : decodeXmlBuffer(bytes); },
      refs: async () => (await command(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags'])).trim().split(/\r?\n/).filter(Boolean).slice(0, 1000).map(value => ({ value, label: value.startsWith('refs/tags/') ? '标签 ' + value.slice(10) : '分支 ' + value.slice(11) })),
      assertCurrent, receipt: () => ({ repositoryRoot: root, branch: workingBranch, revision, commit, files: [...consumed].map(([path, sha256]) => ({ path, sha256 })) }),
      provenance, repositoryId: () => repositoryId(command, commit, { prefix: '', shallow: shallow === 'true' }) };
  }
  /** @param {Selection & {commit:string,files:RecordHash[]}} receipt @param {{signal?:AbortSignal}} [options] */
  async function verify(receipt, { signal } = {}) {
    aborted(signal);
    if (!receipt || !/^[a-f0-9]{40,64}$/.test(receipt.commit) || !Array.isArray(receipt.files) || receipt.files.length > 256 || receipt.files.some(file => !file || file.sha256 !== null && !/^[a-f0-9]{64}$/.test(file.sha256))) throw fail('来源核对凭据无效');
    for (const file of receipt.files) relative(file.path);
    const reader = await open(receipt, { signal });
    if (reader.commit !== receipt.commit) throw fail('来源提交已变化，请重新核对', 409);
    await reader.assertCurrent(receipt.files);
    return { current: true };
  }
  return { open, verify };
}
module.exports = { createRepositoryAccess, relative };
