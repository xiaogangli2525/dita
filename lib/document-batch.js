// @ts-check
'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const { journalDirectory, saveError } = require('./save-recovery');
const { recoverInterruptedSaves } = require('./guarded-save');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createAtomicWriter, decodeXmlBuffer, encodeXmlFile, resolveWorkspacePath } = require('./document-files');

const MAX_FILES = 512;
const MAX_JOURNAL_BYTES = 4 * 1024 * 1024;
const MAX_BYTES = 40 * 1024 * 1024;
/**
 * @typedef {{name:string,before:string,after:string}} Entry
 * @typedef {{root:string,id:string,phase:'staging'|'prepared'|'committed'|'rolledBack',pid:number,host:string,entries:Entry[]}} Plan
 * @typedef {typeof fs & {replaceWithBackup?:typeof import('./file-replace').replaceWithBackup}} BatchIO
 * @param {Buffer|string} value */
const digest = value => createHash('sha256').update(value).digest('hex');
/** @param {string} message */
const failure = (message, status = 409) => Object.assign(Error(message), { status });
/** @param {string} name */
const conflict = name => failure(name + ' 已在磁盘上变化，请保留编辑内容并重新打开比较。');
const identity = /^[a-f0-9-]{36}$/;
const hash = /^[a-f0-9]{64}$/;
/** @param {unknown} name @returns {name is string} */
const isDocument = name => typeof name === 'string' && name.length <= 4096 &&
  /\.(dita|ditamap|xml)$/i.test(name) && !name.includes('\0');
/** @param {unknown} name @returns {name is string} */
const isRelative = name => isDocument(name) && !name.split('/').some(part => !part ||
  part === '.' || part === '..' || part.toLowerCase() === '.git') && !name.includes('\\') && !path.isAbsolute(name);

/**
 * A repeated path cannot come from a preflighted plan. Refuse the whole
 * journal before removing a backup or starting the first replacement.
 * @param {unknown} value @param {string} root @returns {value is Plan}
 */
function validPlan(value, root) {
  if (!value || typeof value !== 'object' || !('root' in value) || value.root !== root ||
      !('id' in value) || typeof value.id !== 'string' || !identity.test(value.id) ||
      !('phase' in value) || typeof value.phase !== 'string' || !['staging', 'prepared', 'committed', 'rolledBack'].includes(value.phase) ||
      !('pid' in value) || typeof value.pid !== 'number' || !Number.isSafeInteger(value.pid) || value.pid < 1 ||
      !('host' in value) || typeof value.host !== 'string' ||
      !('entries' in value) || !Array.isArray(value.entries) || value.entries.length > MAX_FILES) return false;
  const paths = new Set();
  for (const entry of value.entries) {
    if (!entry || !isRelative(entry.name) || paths.has(entry.name) ||
        typeof entry.before !== 'string' || !hash.test(entry.before) || typeof entry.after !== 'string' || !hash.test(entry.after)) return false;
    paths.add(entry.name);
  }
  return true;
}

// The caller serializes workspace writes. A private journal survives a process
// restart; staged and backup files live beside each target for same-volume rename.
/** @type {Set<string>} */
const activePlans = new Set();
/** @type {Map<string,Promise<void>>} */
const recovering = new Map();

/** @param {{io?:BatchIO,directory?:string}} [options] */
function createDocumentBatch({ io = fs, directory = journalDirectory() } = {}) {
  const writeAtomic = createAtomicWriter(io, directory);
  /** @param {string} root */
  const journalPath = root => path.join(directory, digest(root) + '.json');
  /** @param {unknown} error */
  const absent = error => { if (saveError(error).code === 'ENOENT') return null; throw error; };
  /** @param {string} file */
  const stat = file => io.lstat(file).catch(absent);

  /** @param {string} root @param {Plan} plan @param {Entry} entry @param {number} index */
  function paths(root, plan, entry, index) {
    const target = path.join(root, entry.name);
    const stem = path.join(path.dirname(target), '.dita-batch-' + plan.id + '-' + index);
    return { target, next: stem + '.next', applying: stem + '.applying', backup: stem + '.previous' };
  }

  /** @param {string} file */
  async function checkParent(file) {
    const parent = path.dirname(file);
    if (await io.realpath(parent) !== parent) throw failure('批量保存期间目标目录已变化。');
  }

  /** @param {string} root @param {{name:string}} entry */
  async function readTarget(root, entry) {
    const target = path.join(root, entry.name);
    const actual = await io.realpath(target).catch(absent);
    const info = actual === target ? await stat(target) : null;
    if (!info?.isFile()) throw conflict(entry.name);
    if (info.size > MAX_BYTES) throw failure(entry.name + ' 超过批量保存的文件大小上限。', 413);
    return { info, bytes: await io.readFile(target) };
  }

  /** @param {string} file @param {Buffer} bytes @param {number} mode */
  async function stage(file, bytes, mode) {
    await checkParent(file);
    const handle = await io.open(file, 'wx', mode & 0o777);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
  }

  /** @param {string} root @param {Plan} plan */
  async function cleanup(root, plan) {
    for (const [index, entry] of plan.entries.entries()) {
      const { next, applying, backup } = paths(root, plan, entry, index);
      await checkParent(backup);
      await io.rm(backup, { force: true });
      await io.rm(next, { force: true });
      await io.rm(applying, { force: true });
    }
    await io.rm(journalPath(root), { force: true });
  }

  /** @param {string} root @param {Plan} plan */
  async function rollback(root, plan) {
    const blocked = [];
    for (const [index, entry] of plan.entries.entries()) {
      const { target, next, backup } = paths(root, plan, entry, index);
      try {
        // A missing .next marks a possible write, including pre-upgrade journals.
        await checkParent(next);
        if (await stat(next)) continue;
        const { bytes } = await readTarget(root, entry);
        const current = digest(bytes);
        if (current === entry.before) continue;
        if (current !== entry.after || !(await stat(backup))?.isFile()) throw conflict(entry.name);
        const original = await io.readFile(backup);
        if (digest(original) !== entry.before) throw conflict(entry.name);
        await writeAtomic(target, original, false, bytes, root);
      } catch (error) { blocked.push(entry.name + '：' + saveError(error).message); }
    }
    if (blocked.length) throw failure('批量保存恢复未完成，原始备份已保留。请检查这些文件的权限、占用或外部修改后刷新工作区：' + blocked.join('、'));
  }

  /** @param {string} root @param {Plan} plan */
  async function persist(root, plan, exclusive = false) {
    await writeAtomic(journalPath(root), Buffer.from(JSON.stringify(plan)), exclusive);
  }

  /** @param {string} root */
  async function recoverRoot(root) {
    await recoverInterruptedSaves(root, directory);
    const file = journalPath(root), info = await stat(file);
    if (!info) return;
    let plan;
    try {
      if (!info.isFile() || info.size > MAX_JOURNAL_BYTES) throw Error('invalid journal');
      /** @type {unknown} */
      const parsed = JSON.parse(await io.readFile(file, 'utf8'));
      if (!validPlan(parsed, root)) throw Error('invalid journal');
      plan = parsed;
    } catch (cause) {
      throw Object.assign(failure('无法读取批量保存恢复记录，原始备份已保留。'), { cause });
    }
    if (plan.host !== os.hostname()) throw failure('批量保存记录属于另一台计算机，请在原计算机恢复。');
    if (activePlans.has(plan.id) || plan.pid !== process.pid && processExists(plan.pid)) throw failure('此仓库已有另一个工作台操作在保存。');
    if (plan.phase === 'prepared') await restore(root, plan);
    await cleanup(root, plan);
  }

  /** @param {number} pid */
  function processExists(pid) {
    try { return process.kill(pid, 0); }
    catch (error) {
      const { code } = saveError(error);
      if (code === 'ESRCH') return false;
      if (code === 'EPERM') return true;
      throw error;
    }
  }

  /** @param {string} root @param {Plan} plan */
  async function restore(root, plan) {
    await rollback(root, plan);
    await persist(root, { ...plan, phase: 'rolledBack' });
  }

  /** @param {string} root */
  async function recover(root) {
    const canonical = await io.realpath(root).catch(absent);
    if (!canonical) return;
    const key = journalPath(canonical);
    let pending = recovering.get(key);
    if (!pending) {
      pending = recoverRoot(canonical).finally(() => recovering.delete(key));
      recovering.set(key, pending);
    }
    await pending;
  }

  /** @param {string} root @param {readonly import('../public/data-contracts').SaveRequest[]} requests
   * @param {{validate?:(content:string)=>void}} [options] */
  async function save(root, requests, { validate = () => {} } = {}) {
    root = await io.realpath(root);
    await recover(root);
    if (!requests.length || requests.length > MAX_FILES) throw failure('每批请选择 1 至 ' + MAX_FILES + ' 个文件。', 400);
    /** @type {Plan} */
    const plan = { root, id: randomUUID(), phase: 'staging', pid: process.pid, host: os.hostname(), entries: [] };
    const seen = new Set(), files = [];
    const results = [];
    let firstError;
    let size = 0;
    for (const request of requests) {
      try {
        validate(request.content);
        const target = await resolveWorkspacePath(root, request.path);
        const name = path.relative(root, target).split(path.sep).join('/');
        if (!isRelative(name)) throw failure('不是可批量保存的 DITA/XML 文件：' + request.path, 400);
        if (seen.has(target)) throw failure('批量保存包含重复文件：' + name, 400);
        seen.add(target);
        const { info, bytes } = await readTarget(root, { name });
        size += bytes.length;
        if (size > MAX_BYTES) throw failure('本批原始内容和修改共超过 40 MiB，请缩小保存范围。', 413);
        if (decodeXmlBuffer(bytes) !== request.expectedContent) throw conflict(name);
        const next = encodeXmlFile(request.content);
        size += next.length;
        if (size > MAX_BYTES) throw failure('本批原始内容和修改共超过 40 MiB，请缩小保存范围。', 413);
        if (!bytes.equals(next)) {
          plan.entries.push({ name, before: digest(bytes), after: digest(next) });
          files.push({ bytes, next, mode: info.mode });
        }
        results.push({ path: request.path, status: 'notWritten' });
      } catch (caught) {
        const cause = saveError(caught);
        if (cause.status === 413 && size > MAX_BYTES) throw cause;
        const message = cause.status ? cause.message : cause.code ? '无法读取文件（' + cause.code + '）' : '无法完成文件检查';
        firstError ||= failure(message.startsWith(request.path) ? message : request.path + '：' + message,
          cause.status || (cause.code === 'ENOENT' ? 404 : 500));
        results.push({ path: request.path, status: cause.status === 409 ? 'conflict' : 'failed', message });
      }
    }
    if (firstError) throw Object.assign(firstError, { files: results });
    if (!files.length) return;
    // The longest phase name must fit the recovery reader even when UTF-8
    // paths and escaped characters use more bytes than JS string lengths.
    if (Buffer.byteLength(JSON.stringify({ ...plan, phase: 'rolledBack' })) > MAX_JOURNAL_BYTES) {
      throw failure('批量保存恢复记录过大，请缩小保存范围。', 413);
    }

    await io.mkdir(directory, { recursive: true, mode: 0o700 });
    activePlans.add(plan.id);
    try { await persist(root, plan, true); }
    catch (error) { activePlans.delete(plan.id); throw error; }
    try {
      for (const [index, entry] of plan.entries.entries()) {
        const { next, backup } = paths(root, plan, entry, index), file = files[index];
        await stage(next, file.next, file.mode);
        await stage(backup, file.bytes, file.mode);
      }
      await persist(root, { ...plan, phase: 'prepared' });
      plan.phase = 'prepared';
      for (const [index, entry] of plan.entries.entries()) {
        const { next, applying, target } = paths(root, plan, entry, index);
        await checkParent(target);
        // Record intent before publication so restart can undo even a write
        // interrupted immediately after the new file becomes visible.
        await io.rename(next, applying);
        try { await writeAtomic(target, files[index].next, false, files[index].bytes, root); }
        catch (caught) {
          const cause = saveError(caught);
          if (!cause.published) await io.rename(applying, next);
          if (cause.status === 409) throw cause;
          throw Object.assign(failure('无法写入 ' + entry.name + '（' + (cause.code || '写入失败') + '）。', cause.status || 500), { cause });
        }
      }
      await persist(root, { ...plan, phase: 'committed' });
    } catch (error) {
      try {
        if (plan.phase === 'prepared') {
          await recoverInterruptedSaves(root, directory);
          await restore(root, plan);
        }
        await cleanup(root, plan);
      } finally { activePlans.delete(plan.id); }
      throw error;
    }
    // The commit decision is durable across process restarts. Cleanup failure
    // must not turn a successful write into a failed acknowledgement.
    try { await cleanup(root, plan); }
    catch (error) { console.warn('批量保存临时文件待清理：', saveError(error).code || saveError(error).message); }
    finally { activePlans.delete(plan.id); }
  }

  return { save, recover };
}

module.exports = { createDocumentBatch, journalDirectory, isDocument, MAX_FILES, MAX_BYTES };
