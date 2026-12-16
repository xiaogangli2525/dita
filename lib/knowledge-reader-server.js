// @ts-check
'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { bookFromPath, flatten } = require('./knowledge-book');
const { sendJson, sendText, readJson } = require('./http-utils');
const { createSearchEngine } = require('../public/knowledge/knowledge-search');
const { renderPage } = require('../public/knowledge/knowledge-reader');
const { assertReadable } = require('../public/knowledge/knowledge-limits');
const vectors = require('../public/knowledge/knowledge-semantic');
const semantic = require('./knowledge-semantic');

/** @typedef {import('./knowledge-book').Book} Book */
/** @param {unknown} value @returns {value is Record<string,unknown>} */
function isRecord(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
/** @param {unknown} input @returns {input is {query:string, manualId?:string, module?:string, mode?:string}} */
function isSearch(input) {
  return isRecord(input) && typeof input.query === 'string' && !!input.query.trim() && input.query.length <= 200 &&
    [input.manualId, input.module, input.mode].every(value => value === undefined || typeof value === 'string' && value.length <= 160);
}
/** @param {string} input */
async function startReader(input) {
  const source = path.resolve(input);
  if (/\.zip$/i.test(source)) throw Error('请先解压知识库，再用 --kb 指向 docs 目录');
  const directory = (await fs.stat(source)).isDirectory() ? source : path.dirname(source);
  const docs = await fs.realpath(await fs.stat(path.join(directory, 'docs', 'index.html')).then(() => path.join(directory, 'docs'), () => directory));
  const html = bookFromPath(path.join(docs, 'index.html'));
  /** @type {Book} */
  const book = bookFromPath(path.join(docs, 'knowledge.json'));
  /** @type {import('../public/knowledge/knowledge-contracts').SearchRecord[]} */
  const records = flatten(book);
  /** @param {Book} data */
  const identity = data => JSON.stringify([data.model, data.sdkVersion, flatten(data).map(/** @param {import('../public/knowledge/knowledge-contracts').SearchRecord} row */ row => [row.manualId, row.anchor, row.title, row.text])]);
  if (identity(book) !== identity(html)) throw Error('阅读页与知识库正文版本不一致，请重新解压同一份包');
  const manualsForPage = html.manuals.map(manual => {
    const { body, toc } = manual;
    if (typeof body !== 'string' || !Array.isArray(toc)) throw Error('阅读页缺少手册正文或目录，请重新发布知识库');
    if (toc.some(item => !item || typeof item.title !== 'string' || typeof item.anchor !== 'string')) {
      throw Error('手册目录格式无效，请重新发布知识库');
    }
    return { ...manual, body, toc };
  });
  if (!book.semantic || !vectors.compatible(book.semantic)) throw Error('请用附带兼容语义索引的知识库启动阅读器');
  const searchSemantic = semantic.createSearch(records, book.semantic);
  const engine = createSearchEngine(), index = engine.build(records);
  // The server already builds a current keyword index even for older HTML exports.
  const page = renderPage({
    ...html, manuals: manualsForPage, index,
    title: 'title' in html && typeof html.title === 'string' ? html.title : '开发者文档',
    generatedAt: 'generatedAt' in html && typeof html.generatedAt === 'string' ? html.generatedAt : '',
    model: html.model || '', sdkVersion: html.sdkVersion || ''
  }, { localSemantic: true });
  const script = page.slice(page.lastIndexOf('<script>') + '<script>'.length, page.lastIndexOf('</script>'));
  const scriptHash = createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  const manuals = new Set(book.manuals.map(manual => manual.id).filter(id => /^m-[a-f0-9]{12,64}$/.test(id)));
  /** @type {string} */
  let url = '';
  let searching = false;
  const server = http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    try {
      if (!url || req.headers.host !== new URL(url).host) { sendJson(res, 403, { error: '仅支持本机阅读地址' }); return; }
      if (req.method === 'GET' && ['/', '/index.html'].includes(req.url || '')) {
        res.setHeader('content-security-policy', "script-src 'sha256-" + scriptHash + "'; frame-ancestors 'none'");
        sendText(res, 200, page, 'text/html'); return;
      }
      const download = /^\/manuals\/(m-[a-f0-9]{12,64})\.html$/.exec(req.url || '');
      if (req.method === 'GET' && download && manuals.has(download[1])) {
        const name = download[1] + '.html', file = path.join(docs, 'manuals', name);
        const stat = await fs.lstat(file);
        if (!stat.isFile() || await fs.realpath(file) !== file) { sendJson(res, 404, { error: '手册文件不存在' }); return; }
        assertReadable(stat.size);
        res.setHeader('content-disposition', 'attachment; filename="' + name + '"');
        sendText(res, 200, await fs.readFile(file, 'utf8'), 'text/html'); return;
      }
      if (req.method !== 'POST' || req.url !== '/search') { sendJson(res, 404, { error: '未找到页面' }); return; }
      if (req.headers.origin !== url || req.headers['content-type'] !== 'application/json') { sendJson(res, 403, { error: '请求必须来自本机阅读页' }); return; }
      const input = await readJson(req, 4096);
      if (!isSearch(input) || input.manualId && !manuals.has(input.manualId)) {
        sendJson(res, 400, { error: '搜索条件无效' }); return;
      }
      const { query, manualId = '', module = '', mode = '' } = input;
      const scoped = engine.scopeQuery(query, book.model || '');
      if (scoped.warning) { sendJson(res, 400, { error: scoped.warning }); return; }
      if (searching) { sendJson(res, 429, { error: '上一条语义查询尚未结束，请稍后重试' }); return; }
      searching = true;
      try {
        const lexical = engine.search(records, index, scoped.query, manualId, 50, { module, mode });
        const hits = await searchSemantic(scoped.query, lexical, { manualId, module, mode, limit: 40 });
        sendJson(res, 200, { hits, searchMode: semantic.requiresLexical(scoped.query) ? 'lexical' : 'hybrid' });
      } finally { searching = false; }
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      const status = isRecord(error) && error.code === 'ENOENT' ? 404 :
        isRecord(error) && typeof error.status === 'number' ? error.status : error instanceof SyntaxError ? 400 : 500;
      sendJson(res, status, { error: error instanceof Error ? error.message : '阅读器请求失败' });
    }
  });
  url = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(Error('本地阅读器地址不可用'));
        return;
      }
      resolve('http://127.0.0.1:' + address.port);
    });
  });
  return { server, url };
}
module.exports = { startReader };
