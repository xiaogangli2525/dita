// @ts-check
'use strict';
const fs = require('fs/promises');
const path = require('path');
const { validateProject } = require('../public/manual-core');
const { findMatches } = require('../public/search-core');
const { repositoryId } = require('./knowledge-repository-id');
const { atomicWrite } = require('./document-files');
/** @type {(message:string,status?:number)=>never} */
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const imagePattern = /\.(png|jpe?g|gif|bmp|svg|webp)$/i;
/** @param {string} name @param {Buffer} bytes */
function validateImage(name, bytes) { try { require('../public/asset-core').validateImage(name, bytes); } catch (error) { fail((error instanceof Error ? error.message : String(error))); } }
/** @param {string} root @param {(name:string)=>Promise<string>} checkedResolve @param {RegExp} pattern */
async function workspaceFiles(root, checkedResolve, pattern) {
  /** @type {string[]} */
  const files = []; let visited = 0, truncated = false;
  /** @param {string} directory */
  async function walk(directory, prefix = '') {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (++visited > 10000 || files.length >= 2000) { truncated = true; return; }
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
      const relative = prefix + entry.name;
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative + '/');
      else if (entry.isFile() && pattern.test(entry.name)) { await checkedResolve(relative); files.push(relative); }
    }
  }
  await walk(root); return { files: files.sort(), truncated };
}
// Serialize writes to one sidecar so two clients using the same comparison base
// cannot both pass the optimistic check before the first atomic rename finishes.
/** @type {Map<string,Promise<void>>} */
const noteRuleWrites = new Map();
/** @param {string} file @param {()=>Promise<void>} action */
async function writeNoteRules(file, action) {
  const pending = (noteRuleWrites.get(file) || Promise.resolve()).then(action, action);
  noteRuleWrites.set(file, pending);
  try { return await pending; }
  finally { if (noteRuleWrites.get(file) === pending) noteRuleWrites.delete(file); }
}
/** @typedef {import('../public/data-contracts').MapEntry} Entry
 * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 * @param {string} pathname @param {URLSearchParams} params
 * @param {{root:string,readJson:typeof import('./http-utils').readJson,sendJson:typeof import('./http-utils').sendJson,
 * checkedResolve(name:string,options?:{create?:boolean}):Promise<string>,readXmlFile(name:string):Promise<string>,
 * walkFileTree():Promise<Entry[]>} & Pick<ReturnType<typeof import('./git-service').createGitService>,'runGit'|'gitWorktreeStatus'>} env */
async function handleWorkspaceTools(req, res, pathname, params, env) {
  async function payload() {
    const value = await readJson(req);
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('需要 JSON 对象');
    return /** @type {Record<string, unknown>} */ (value);
  }
  const { root, readJson, sendJson, checkedResolve, readXmlFile, walkFileTree, runGit, gitWorktreeStatus } = env;
  if (pathname === '/api/note-rules' && ['GET', 'PUT'].includes(req.method || '')) {
    const rules = require('../public/note-rules-core'), file = await checkedResolve('.dita-note-rules.json', { create: true });
    const readCurrent = () => fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (req.method === 'GET') {
      const previous = await readCurrent();
      /** @type {import('../public/data-contracts').NoteRulesSnapshot['config']} */
      let config = { schema: 1, rules: [] }, error;
      try { if (previous != null) config = rules.validate(JSON.parse(previous)); } catch (e) { error = '导出规则配置无效，已保留原文件：' + (e instanceof Error ? e.message : String(e)); }
      sendJson(res, 200, { config, expectedContent: previous, ...(error ? { error } : {}) }); return true;
    }
    const body = await payload();
    let config; try { config = rules.validate(body.config); } catch (error) { fail((error instanceof Error ? error.message : String(error))); }
    const content = JSON.stringify(config, null, 2) + '\n';
    await writeNoteRules(file, async () => {
      const previous = await readCurrent();
      if (body.expectedContent !== previous) fail('导出规则已变化，请重新打开后保存', 409);
      for (const rule of config.rules) await checkedResolve(rule.path);
      await atomicWrite(file, Buffer.from(content), previous == null);
    });
    sendJson(res, 200, { config, expectedContent: content }); return true;
  }
  if (pathname === '/api/project' && ['GET', 'PUT'].includes(req.method || '')) {
    const file = await checkedResolve('.dita-project.json', { create: true });
    const previous = await fs.readFile(file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (req.method === 'GET') {
      /** @type {import('../public/data-contracts').ProjectConfig} */
      let config = { schema: 1, models: [] }, error;
      try { if (previous != null) config = validateProject(JSON.parse(previous)); } catch (e) { error = '项目配置无效，请修复型号清单：' + (e instanceof Error ? e.message : String(e)); }
      sendJson(res, 200, { config, expectedContent: previous, ...(error ? { error } : {}) }); return true;
    }
    const body = await payload();
    if (body.expectedContent !== previous) fail('项目配置已变化，请重新打开后保存', 409);
    let config; try { config = validateProject(body.config); } catch (error) { fail((error instanceof Error ? error.message : String(error))); }
    const content = JSON.stringify(config, null, 2) + '\n';
    await atomicWrite(file, Buffer.from(content), previous == null);
    sendJson(res, 200, { config, expectedContent: content }); return true;
  }
  if (pathname === '/api/provenance' && req.method === 'GET') {
    /** @type {{commit:string|null,branch:string|null,dirty:boolean|null,repositoryId?:string|null}} */
    let source;
    /** @param {string[]} args */
    const run = args => runGit(args, { cwd: root, env: { GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' } });
    try { source = { commit: (await run(['rev-parse', 'HEAD'])).trim(), branch: (await run(['branch', '--show-current'])).trim(), dirty: !(await gitWorktreeStatus()).clean }; }
    catch { source = { commit: null, branch: null, dirty: null }; }
    if (source.commit && params.get('knowledge') === '1') source.repositoryId = await repositoryId(run, source.commit);
    sendJson(res, 200, source); return true;
  }
  if (pathname === '/api/search' && req.method === 'POST') {
    const body = await payload(), query = String(body.query || '').trim();
    if (!query || query.length > 200) fail('请输入 1～200 字的搜索内容');
    /** @type {string[]} */
    const all = [];
    /** @param {readonly Entry[]} nodes */
    function collect(nodes) { for (const node of nodes) { if (node.children) collect(node.children); if (node.type === 'file' && /\.(dita|xml|ditamap)$/i.test(node.path)) all.push(node.path); } }
    collect(await walkFileTree());
    const requested = body.paths;
    if (requested != null && (!Array.isArray(requested) || requested.length > 2000 || requested.some(p => typeof p !== 'string'))) fail('搜索范围无效');
    const allowed = requested ? new Set(requested) : null, candidates = all.filter(p => !allowed || allowed.has(p));
    const matches = [], warnings = []; let bytes = 0, scanned = 0, truncated = candidates.length > 2000;
    for (const filePath of candidates.slice(0, 2000)) {
      try {
        const file = await checkedResolve(filePath), stat = await fs.stat(file);
        if (stat.size > 1024 * 1024 || bytes + stat.size > 10 * 1024 * 1024) { truncated = true; continue; }
        bytes += stat.size; scanned++;
        const source = await readXmlFile(file);
        for (const match of findMatches(source, query)) { matches.push({ path: filePath, ...match }); if (matches.length >= 100) break; }
        if (matches.length >= 100) { truncated = true; break; }
      } catch (error) { warnings.push({ path: filePath, message: (error instanceof Error ? error.message : String(error)) }); }
    }
    sendJson(res, 200, { matches, warnings, truncated, scanned }); return true;
  }
  if (pathname === '/api/assets' && req.method === 'GET') { sendJson(res, 200, await workspaceFiles(root, checkedResolve, imagePattern)); return true; }
  if (pathname === '/api/filters' && req.method === 'GET') {
    const listing=await workspaceFiles(root,checkedResolve,/\.ditaval$/i);
    /** @type {Record<string,string>} */
    const descriptions={};
    for(const filePath of listing.files.slice(0,100))try{
      const file=await checkedResolve(filePath);if((await fs.stat(file)).size>65536)continue;
      descriptions[filePath]=require('../public/profiling-core').compile(await readXmlFile(file)).summary;
    }catch(error){descriptions[filePath]='规则需检查';}
    sendJson(res,200,{...listing,descriptions});return true;
  }
  if (pathname === '/api/assets' && req.method === 'POST') {
    const body = await payload(), name = String(body.name || '');
    // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
    if (!name || name.length > 150 || /[/\\\x00-\x1f]/.test(name) || name.startsWith('.')) fail('图片文件名无效');
    if (typeof body.base64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.base64) || body.base64.length > 2800000) fail('图片数据无效或过大');
    const bytes = Buffer.from(body.base64, 'base64'); validateImage(name, bytes);
    const directory = path.join(root, 'assets');
    try { await checkedResolve('assets'); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; await fs.mkdir(directory); }
    const file = await checkedResolve('assets/' + name, { create: true });
    await atomicWrite(file, bytes, true);
    sendJson(res, 201, { path: 'assets/' + name }); return true;
  }
  return false;
}
module.exports = { handleWorkspaceTools, validateImage };
