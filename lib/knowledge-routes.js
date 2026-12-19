// @ts-check
'use strict';
const { aborted } = require('./abort');
const path = require('node:path'), { createHash, randomUUID } = require('node:crypto');
const vectors = require('./knowledge-vector-routes');
const { createRepositoryAccess } = require('./knowledge-repository');
const { createMapReader } = require('./map-reader');
const { parseXml } = require('./xml-tree');
const { readJson, sendJson } = require('./http-utils');
const { includesTopic } = require('../public/knowledge/knowledge-plan');
const { createManualService } = require('../public/manual-service');
const { defaultBuilder } = require('./knowledge-index');
const domain = require('../public/manual-core'), rules = require('../public/note-rules-core');
const { describeNoteIssues } = require('../public/manual-domain');
const refs = require('../public/publication-resolver'), xml = require('../public/xml-source');
/**
 * @typedef {Parameters<ReturnType<typeof createRepositoryAccess>['open']>[0]} Selection
 * @typedef {Record<string,unknown>} Input
 * @param {string} message */
const fail = (message, status = 400) => Object.assign(Error(message), { status });
/** @param {unknown} error */
const message = error => error instanceof Error ? error.message : String(error);
/** @param {unknown} value @returns {value is Input} */
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {Input} body @returns {Selection} */
function selection({repositoryRoot, revision, branch}) {
  if (typeof repositoryRoot !== 'string') throw fail('请选择文档库');
  if ((revision !== undefined && typeof revision !== 'string') || (branch !== undefined && typeof branch !== 'string')) throw fail('来源版本无效');
  return {repositoryRoot, revision, branch};
}
/** @param {{workspace:{readonly root:string},git:Parameters<typeof createRepositoryAccess>[0]['git'],demoMode?:boolean,indexBuilder?:typeof defaultBuilder}} deps */
function createKnowledgeHandler({ workspace, git, demoMode, indexBuilder = defaultBuilder }) {
  const access = createRepositoryAccess({ git, getRoot: () => workspace.root }); let running = 0;
  /** @param {Input} body @param {AbortSignal} signal */
  async function catalog(body, signal) {
    const reader = await access.open(selection(body), { signal }), maps = [], filters = [];
    for (const name of [...reader.inventory.keys()].sort()) {
      if (/\.ditamap$/i.test(name)) maps.push({ path: name, title: path.posix.basename(name) });
      if (/\.ditaval$/i.test(name)) filters.push(name);
    }
    if (!maps.length) for (const name of reader.inventory.keys()) if (/\.(dita|xml)$/i.test(name)) maps.push({ path: name, title: path.posix.basename(name) });
    const entry = body.entryPath;
    if (typeof entry === 'string' && reader.inventory.has(entry) && /\.(dita|xml)$/i.test(entry) && !maps.some(map => map.path === entry)) {
      maps.push({ path: entry, title: path.posix.basename(entry) });
    }
    return { root: reader.root, branch: reader.branch, revision: reader.revision, commit: reader.commit, dirty: (await reader.provenance()).dirty, refs: await reader.refs(), maps, filters };
  }
  /** @param {Input} body @param {AbortSignal} signal */
  async function capture(body, signal) {
    if (typeof body.path !== 'string' || !body.path || (body.filterPath !== undefined && typeof body.filterPath !== 'string') ||
        (body.prefixes !== undefined && typeof body.prefixes !== 'boolean') || (body.model !== undefined && typeof body.model !== 'string')) throw fail('来源手册或筛选配置无效');
    const reader = await access.open(selection(body), { signal }), mapReader = createMapReader();
    const projectContent = await reader.text('.dita-project.json', true), rulesContent = await reader.text('.dita-note-rules.json', true);
    /** @type {import('../public/data-contracts').ProjectConfig} */
    let project = { schema: 1, models: [] }, projectError;
    try { if (projectContent != null) project = domain.validateProject(JSON.parse(projectContent)); } catch (cause) { projectError = '项目配置无效：' + message(cause); }
    /** @type {import('../public/data-contracts').NoteRulesSnapshot['config']} */
    let config = { schema: 1, rules: [] }, rulesError;
    try { if (rulesContent != null) config = rules.validate(JSON.parse(rulesContent)); } catch (cause) { rulesError = '注脚规则无效：' + message(cause); }
    const noteRules = { config, expectedContent: rulesContent, supported: true, ...(rulesError ? { error: rulesError } : {}) }, texts = new Map();
    /** @type {import('../public/data-contracts').CapturePorts['api']} */
    const api = { token: randomUUID(), error: response => response.text(), async request(url, options) {
      const parsed = new URL(url, 'http://snapshot.invalid');
      if (parsed.pathname === '/api/map/resolve') { if (typeof options?.body !== 'string') throw fail('缺少地图数据'); const value = JSON.parse(options.body); return Response.json(mapReader.describe(parseXml(value.content).root, value.path)); }
      if (parsed.pathname !== '/api/file') throw fail('不支持的快照请求');
      const name = parsed.searchParams.get('path');
      if (!name) throw fail('缺少来源路径');
      const text = await reader.text(name); texts.set(name, text); return new Response(text);
    } };
    const service = createManualService({ state: { root: reader.root, currentBranch: reader.branch, activePath: body.path, selectedMap: body.path, filesMap: new Map() }, api,
      project: { value: project, expectedContent: projectContent, error: projectError },
      noteRuleStore: { current: () => true, read: async () => noteRules, verify: async () => {} } });
    const model = typeof body.model === 'string' ? body.model : '';
    const snapshot = await service.capture(body.path, { filterPath: body.filterPath || '', model, includeTopic: includesTopic });
    let prepared;
    try { prepared = service.prepare(snapshot, model, true, { prefixes: !!body.prefixes, requireNoteReview: true }); }
    catch (cause) {
      if (!object(cause) || !Array.isArray(cause.issues)) throw cause;
      const noteIssues = await describeNoteIssues(cause.issues, (/** @type {string} */ value) => createHash('sha256').update(value).digest('hex'));
      if (!noteIssues.length) throw cause;
      return { error: message(cause), noteIssues };
    }
    const assets = new Map();
    const imageSources = prepared.entries.map(entry => {
      const file = prepared.files.get(entry.path);
      if (!file) throw fail('找不到章节来源：' + entry.path);
      return { path: entry.path, content: file.current };
    });
    imageSources.push(...prepared.notes.map(note => ({ path: note.path, content: note.xml })));
    for (const entry of imageSources) {
      /** @type {string[]} */
      const images = []; refs.walk(xml.inspectSource(entry.content), node => { if (node.name === 'image' && node.attrs.href) images.push(refs.decode(node.attrs.href)); });
      for (const href of images) {
        if (/^data:image\//i.test(href)) continue;
        const name = refs.localTarget(href.split('?')[0], entry.path).path; if (assets.has(name)) continue;
        if (!/\.(png|jpe?g|gif|bmp|webp|svg)$/i.test(name)) throw fail('图片格式不受支持：' + name);
        const image = await reader.read(name);
        if (!image) throw fail('未找到图片：' + name);
        assets.set(name, image.toString('base64'));
      }
    }
    const provenance = { ...await reader.provenance(), repositoryId: await reader.repositoryId() };
    await reader.assertCurrent();
    return { schema: 1, snapshot: { ...snapshot, files: [...snapshot.files], buffers: [] }, texts: [...texts], assets: [...assets], provenance, receipt: reader.receipt() };
  }
  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {string} pathname */
  return async function handle(req, res, pathname) {
    if (!pathname.startsWith('/api/knowledge/')) return false;
    if (demoMode) throw fail('演示环境不提供多仓库读取，请在本地工作台使用', 403);
    if (req.method !== 'POST') throw fail('Method not allowed', 405);
    const controller = new AbortController(), signal = controller.signal;
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.on?.('close', close); req.on?.('aborted', close);
    if (res.destroyed || req.aborted) controller.abort();
    let admitted = false;
    try {
      const body = await readJson(req, ['/api/knowledge/chunks', '/api/knowledge/semantic', '/api/knowledge/estimate', '/api/knowledge/publish'].includes(pathname) ? 64 * 1024 * 1024 : undefined);
      aborted(signal);
      if (!object(body)) throw fail('来源配置必须为对象');
      if (running >= 2) throw fail('已有两个来源正在核对，请稍后重试', 429);
      running++; admitted = true;
      let result;
      if (['/api/knowledge/semantic', '/api/knowledge/estimate', '/api/knowledge/publish'].includes(pathname)) {
        await vectors.stream(pathname, body, res, signal, indexBuilder);
        return true;
      } else if (pathname === '/api/knowledge/chunks') result = await vectors.chunks(body, signal);
      else if (pathname === '/api/knowledge/embed') result = await vectors.embed(body, signal);
      else if (pathname === '/api/knowledge/catalog') result = await catalog(body, signal);
      else if (pathname === '/api/knowledge/capture') result = await capture(body, signal);
      else if (pathname === '/api/knowledge/verify') {
        if (typeof body.commit !== 'string' || !Array.isArray(body.files) || body.files.some(item => !item || typeof item.path !== 'string' ||
            (item.sha256 !== null && typeof item.sha256 !== 'string'))) throw fail('来源核对凭据无效');
        result = await access.verify({ ...selection(body), commit: body.commit, files: body.files }, { signal });
      } else throw fail('Not found', 404);
      aborted(signal);
      if (!res.destroyed && !res.writableEnded) sendJson(res, 'noteIssues' in result ? 422 : 200, result);
      return true;
    } catch (cause) {
      if (signal.aborted) return true;
      throw cause;
    } finally {
      if (admitted) running--;
      res.removeListener?.('close', close); req.removeListener?.('aborted', close);
    }
  };
}
module.exports = { createKnowledgeHandler };
