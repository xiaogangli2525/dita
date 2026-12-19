#!/usr/bin/env node
// @ts-check
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const semantic = require('../lib/knowledge-semantic');
const semanticData = require('../public/knowledge/knowledge-semantic');
const { createSearchEngine, rulesVersion } = require('../public/knowledge/knowledge-search');
const { queryConstraints } = require('../public/knowledge/knowledge-retrieval').createSdkSearch();
const { assertReadable } = require('../public/knowledge/knowledge-limits');

class CliError extends Error {
  /** @param {number} exitCode @param {string} message */
  constructor(exitCode, message) {
    super(message);
    this.exitCode = exitCode;
  }
}

function defaultKnowledgePath() {
  if (process.env.BLINK_KB) return process.env.BLINK_KB;
  const candidates = [
    path.resolve(process.cwd(), 'docs', 'knowledge.json'),
    path.resolve(process.cwd(), 'knowledge.json'),
    path.resolve(process.cwd(), 'docs', 'index.html'),
    path.resolve(process.cwd(), 'index.html')
  ].filter(Boolean);
  const existing = candidates.find(candidate => fs.existsSync(candidate));
  if (existing) return existing;
  const archives = fs.readdirSync(process.cwd()).filter(name => /knowledge.*\.zip$/i.test(name));
  return archives.length === 1 ? path.resolve(process.cwd(), archives[0]) : '';
}

/**
 * @typedef {import('../lib/knowledge-book').Book} Book
 * @typedef {{query:string[],json:boolean,limit:number,merge:string[],list?:boolean,info?:boolean,serve?:boolean,
 * rebuild?:boolean,help?:boolean,kb?:string,get?:string,block?:string,manual?:string,module?:string,mode?:string,
 * 'build-index'?:string,chunking?:string,search?:'auto'|'lexical'|'hybrid'|'semantic'}} Options
 * @param {string[]} args
 */
function parseArgs(args) {
  /** @type {Options} */
  const options = { query: [], json: false, limit: 10, merge: [] };
  /** @type {Map<string,(value:string)=>void>} */
  const values = new Map([
    ['--kb', value => { options.kb = value; }],
    ['--manual', value => { options.manual = value; }],
    ['--module', value => { options.module = value; }],
    ['--mode', value => { options.mode = value; }],
    ['--get', value => { options.get = value; }],
    ['--block', value => { options.block = value; }],
    ['--build-index', value => { options['build-index'] = value; }],
    ['--chunking', value => { options.chunking = value; }],
    ['--limit', value => { options.limit = Number(value); }],
    ['--search', value => {
      if (value !== 'auto' && value !== 'lexical' && value !== 'hybrid' && value !== 'semantic')
        throw Error('--search 须为 auto、lexical、hybrid 或 semantic');
      options.search = value;
    }],
    ['--merge', value => {
      options.merge.push(value);
      if (options.merge.length > 29) throw Error('最多合并 30 个知识库包');
    }]
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') { options.query.push(...args.slice(i + 1)); break; }
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const key = equals < 0 ? arg : arg.slice(0, equals);
    const assign = values.get(key);
    if (assign) {
      const value = equals < 0 ? args[++i] : arg.slice(equals + 1);
      if (!value?.trim() || (equals < 0 && value.startsWith('--'))) throw Error(key + ' 缺少参数');
      assign(value);
    } else if (arg === '--json') options.json = true;
    else if (arg === '--list') options.list = true;
    else if (arg === '--rebuild') options.rebuild = true;
    else if (arg === '--info') options.info = true;
    else if (arg === '--serve') options.serve = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg.startsWith('-') && !queryConstraints(arg).numeric) throw new Error('未知参数：' + arg);
    else options.query.push(arg);
  }
  if (options.query.length > 1 && /^kb$/i.test(options.query[0])) options.query.shift();
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 50) throw new Error('--limit 必须是 1～50 的整数');
  if (options.rebuild && !options['build-index']) throw Error('--rebuild 仅用于 --build-index');
  if (options.get !== undefined && !/^[^#]+#[\s\S]+$/.test(options.get)) throw Error('--get 引用格式应为 manualId#章节锚点');
  if (options.block !== undefined && (!options.block || !options.get)) throw Error('--block 仅用于 --get');
  if (options.chunking && (!options['build-index'] || !['structure', 'legacy'].includes(options.chunking))) throw Error('--chunking 仅用于 --build-index，可选 structure 或 legacy');
  const commands = [options.list, options.info, options.get, options['build-index'], options.serve].filter(Boolean);
  if (commands.length > 1) throw new Error('管理命令不能同时使用');
  if (commands.length && options.query.length) throw new Error('管理命令不能同时带搜索问题');
  if (!commands.length && !options.query.length && !options.help) throw new Error('请输入搜索内容，或使用 --list / --info');
  if (options.serve && (options.merge.length || options.json)) throw Error('--serve 一次打开一份已解压的知识库，使用文本输出');
  if (options.query.length) {
    const length = options.query.join(' ').trim().length;
    if (!length || length > 500) throw Error('请输入 1～500 字符的搜索内容');
  }
  return options;
}

/** @param {Book} book @param {string} value */
function resolveManual(book, value) {
  const key = String(value).trim().toLocaleLowerCase();
  const byId = book.manuals.find(manual => manual.id.toLocaleLowerCase() === key);
  if (byId) return byId;
  const exact = book.manuals.filter(manual => manual.title.toLocaleLowerCase() === key);
  const matches = exact.length ? exact : book.manuals.filter(manual => manual.title.toLocaleLowerCase().includes(key));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const candidates = matches.map(manual => {
      const labels = new Set([manual.module, manual.source?.repository].filter(label => label && label !== manual.title));
      return [manual.title + ' [' + manual.id + ']', ...labels].join(' · ');
    });
    throw new CliError(2, '--manual 匹配到多份手册，请指定 ID：\n' + candidates.join('\n'));
  }
  throw new CliError(2, '找不到手册：' + value);
}

/** @param {Book} book @param {string} manualId */
function sourceFor(book, manualId) {
  const manual = book.manuals.find(item => item.id === manualId);
  return manual ? { repository: manual.source?.repository || '', commit: manual.source?.commit || null, dirty: manual.source?.dirty ?? null } : null;
}

/** @param {unknown} value */
function outputJson(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

/** @param {string} value */
function shellQuote(value) {
  // POSIX shells and Windows PowerShell use single-quoted literal arguments.
  const quote = process.platform === 'win32' ? "''" : "'\\''";
  return "'" + value.replace(/'/g, quote) + "'";
}

/** @param {unknown} error */
function messageOf(error) { return error instanceof Error ? error.message : String(error); }
/** @param {unknown} error */
function codeOf(error) {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : '';
}

async function main() {
  /** @type {Options} */
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { process.stderr.write('错误：' + messageOf(error) + '\n'); process.exitCode = 2; return; }
  if (options.help) {
    process.stdout.write([
      'blink-cli — 离线 DITA 知识库检索',
      '',
      '用法：',
      '  blink-cli "搜索问题" [--json] [--limit 10]',
      '  blink-cli KB "搜索问题" [--json]',
      '  blink-cli "搜索问题" --manual "HTTP/HTTPS用户手册"',
      '  blink-cli --list [--json]',
      '  blink-cli --info [--json]',
      '  blink-cli --get "手册ID#章节锚点" [--json]',
      '  blink-cli --get "手册ID#章节锚点" --block "结构块ID" [--json]',
      '  blink-cli --json -- -17',
      '',
      '选项：',
      '  --kb <路径>       知识库 ZIP、解压目录、knowledge.json 或 index.html',
      '  --manual <名称>   限定手册',
      '  --module <模块>   限定功能模块',
      '  --mode <AT|OC>   限定开发方式',
      '  --limit <1-50>   返回数量，默认 10',
      '  --json            输出机器可读 JSON',
      '  --list            列出手册',
      '  --info            显示知识库版本和来源',
      '  --get <引用>      读取完整章节，引用格式为 manualId#anchor',
      '  --search <方式>   auto（默认）、lexical、hybrid、semantic；后两项需要离线模型与语义索引',
      '  --build-index <文件.json>  为发布内容生成离线语义索引，写入新 JSON 文件',
      '  --rebuild         本次重新生成全部手册向量，并更新本机缓存',
      '  --chunking <方式> structure（默认）或 legacy；生成索引时用于新旧分片对照',
      '  --merge <路径>    加入其它手册包，可重复指定；产品型号和 SDK 版本须一致',
      '  --serve          在本机启动已解压知识库的语义阅读页',
      '',
      '知识库路径优先级：--kb、BLINK_KB 环境变量、当前目录下 docs/knowledge.json、docs/index.html，或唯一的 *knowledge*.zip。'
    ].join('\n') + '\n');
    return;
  }

  try {
    const { bookFromPath, flatten, mergeBooks } = require('../lib/knowledge-book');
    const selectedPath = options.kb || defaultKnowledgePath();
    if (!selectedPath) throw new Error('没有找到知识库。请使用 --kb 指定 ZIP/目录，或设置 BLINK_KB 环境变量。');
    const knowledgePath = path.resolve(selectedPath);
    if (options.serve) {
      const { url } = await require('../lib/knowledge-reader-server').startReader(knowledgePath);
      process.stdout.write('打开本机离线阅读页 ' + url + '\n按 Ctrl+C 退出。\n');
      return;
    }
    const knowledgePaths = [knowledgePath, ...options.merge.map(name => path.resolve(name))];
    const books = knowledgePaths.map(name => bookFromPath(name, { structured: !!options['build-index'] && options.chunking !== 'legacy' }));
    const outdated = books.some(value => value.semantic && !semanticData.compatible(value.semantic));
    const auto = !options.search || options.search === 'auto';
    const hasAllIndexes = books.every(item => semanticData.compatible(item.semantic));
    const ignoreSemantic = options.info || options.list || !!options.get || !!options['build-index'] ||
      options.search === 'lexical' || outdated || (auto && !hasAllIndexes);
    const book = books.length === 1 ? books[0] : mergeBooks(books, { ignoreSemantic });
    // Report the same file identity for Windows short names, links and ordinary paths.
    const canonicalPaths = knowledgePaths.map(name => fs.realpathSync.native(name));
    const knowledgeBase = { path: canonicalPaths[0], paths: canonicalPaths, title: book.title, model: book.model, sdkVersion: book.sdkVersion };
    const records = flatten(book);
    if (options['build-index']) {
      const target = path.resolve(options['build-index']);
      if (!target.endsWith('.json')) throw Error('语义知识库请使用 .json 文件名');
      if (fs.existsSync(target)) throw Error('输出文件已存在，请使用新的文件名：' + target);
      const legacy = options.chunking === 'legacy';
      const structuredChapters = records.filter(record => record.structure).length;
      if (!legacy && structuredChapters < records.length) process.stderr.write((records.length - structuredChapters) + ' 个章节只有纯文本，将使用长度分片；从工作台重新核对发布可保留结构。\n');
      const { index, stats, warnings } = await require('../lib/knowledge-index').defaultBuilder().book(book, { seeds: books, legacy, force: !!options.rebuild,
        onProgress: progress => process.stderr.write(progress.manual + ' · ' + (progress.source === 'generated' ? '重新生成' : progress.source ? '复用向量' : '正在向量化 ' + progress.done + '/' + progress.total) + '\n') });
      for (const warning of warnings) process.stderr.write(warning + '\n');
      const output = { ...book, index: undefined, semantic: index,
        manuals: book.manuals.map(({ body: _body, toc: _toc, ...manual }) => manual) };
      const serialized = JSON.stringify(output);
      assertReadable(Buffer.byteLength(serialized), '语义知识库 JSON');
      fs.writeFileSync(target, serialized, { flag: 'wx' });
      if (options.json) outputJson({ schema: 1, path: target, model: book.model, profile: index.profile.id, chunks: index.chunks.length, ...stats, warnings, structuredChapters, fallbackChapters: records.length - structuredChapters });
      else process.stdout.write('已生成离线语义知识库：' + target + '\n向量：复用 ' + stats.reusedManuals + ' 份，重新生成 ' + stats.rebuiltManuals + ' 份 · ' + stats.totalChunks + ' 个片段\n');
      return;
    }
    const engine = createSearchEngine();
    const engineVersion = engine.engineVersion;
    const published = book.index;
    /** @type {import('../public/knowledge/knowledge-contracts').SearchIndex|null} */
    let searchIndex = published && typeof published === 'object' && 'schema' in published && published.schema === 2 &&
      'compiled' in published && published.compiled && typeof published.compiled === 'object'
      ? { schema: 2, compiled: published.compiled } : null;
    function ensureSearchIndex() { if (!searchIndex) searchIndex = engine.build(records); return searchIndex; }

    if (options.info) {
      const indexes = books.map(item => item.semantic).filter(index => index != null);
      const info = { schema: 1, title: book.title, model: book.model, sdkVersion: book.sdkVersion,
        generatedAt: book.generatedAt ?? null, manualCount: book.manuals.length, chapterCount: records.length,
        searchEngine: engineVersion, searchRulesVersion: rulesVersion,
        publishedRulesVersions: books.map(item => item.searchRulesVersion ?? null),
        semantic: indexes.length ? { profile: indexes[0].profile.id, chunks: indexes.reduce((n, index) => n + index.chunks.length, 0),
          vectorEncoding: indexes.every(index => index.schema === 2) ? 'int8' : 'float32', compatible: hasAllIndexes } : null,
        manuals: book.manuals.map(manual => ({
          id: manual.id, title: manual.title, version: manual.version || '', chapters: manual.entries.length,
          module: manual.module || manual.title, source: sourceFor(book, manual.id)
        })) };
      if (options.json) outputJson(info);
      else {
        process.stdout.write(book.title + '\n型号：' + book.model + ' · SDK：' + book.sdkVersion +
          '\n手册：' + book.manuals.length + ' · 章节：' + records.length + ' · 检索引擎：' + engineVersion +
          '\n运行时检索规则：' + rulesVersion + ' · 发布时：' + info.publishedRulesVersions.map(value => value || '未知').join(', ') +
          (info.semantic?.compatible ? ' · 向量：' + info.semantic.vectorEncoding : '') + '\n');
      }
      return;
    }

    if (options.list) {
      const manuals = book.manuals.map(manual => ({ id: manual.id, title: manual.title,
        version: manual.version || '', chapters: manual.entries.length, module: manual.module || manual.title }));
      if (options.json) outputJson({ schema: 1, title: book.title, manuals });
      else manuals.forEach(manual => process.stdout.write(manual.title + ' [' + manual.id + '] · ' + manual.chapters + ' 章\n'));
      return;
    }

    if (options.get) {
      const split = options.get.indexOf('#');
      const manualId = options.get.slice(0, split), anchor = options.get.slice(split + 1);
      const manual = book.manuals.find(item => item.id === manualId);
      if (!manual) throw new CliError(1, '找不到手册 ID：' + manualId);
      const entry = manual.entries.find(item => item.anchor === anchor);
      if (!entry) throw new CliError(1, '找不到章节锚点：' + anchor);
      const result = { schema: 1, id: manual.id + '#' + entry.anchor, title: entry.title,
        manual: manual.title, module: manual.module || manual.title, text: entry.text,
        sourcePath: entry.sourcePath || '', fingerprint: entry.fingerprint || '', source: sourceFor(book, manual.id), knowledgeBase };
      if (options.block) {
        const structure = require('../public/knowledge/knowledge-structure').validate(entry);
        if (!structure) throw new CliError(1, '本章没有结构块，请重新核对发布；仍可使用 --get 读取整章');
        const unit = structure.units.find(item => item.id === options.block);
        if (!unit) throw new CliError(1, '找不到结构块 ID：' + options.block);
        Object.assign(result, { block: { id: unit.id, kind: unit.kind, sourceAnchor: unit.sourceAnchor, fingerprint: unit.fingerprint,
          section: unit.section, context: unit.context, notes: unit.notes } });
        result.text = [...unit.section, ...unit.context, unit.text, ...unit.notes.map(note => '注脚：' + note.text)].filter(Boolean).join('\n');
      }
      if (options.json) outputJson(result);
      else process.stdout.write(result.title + '\n手册：' + result.manual + '\n来源：' + (result.source?.repository || '未知') +
        ' / ' + (result.source?.commit || '无提交记录') + '\n\n' + result.text + '\n');
      return;
    }

    const manual = options.manual ? resolveManual(book, options.manual) : null;
    const query = options.query.join(' ').trim();
    const scoped = engine.scopeQuery(query, book.model ?? '');
    if (scoped.warning) throw Error(scoped.warning);
    const filters = { module: options.module || '', mode: options.mode || '' };
    let searchMode = options.search || 'auto';
    if (searchMode === 'auto') searchMode = semanticData.compatible(book.semantic) ? 'hybrid' : 'lexical';
    const warnings = outdated && searchMode === 'lexical' ? ['语义索引版本已更新，当前使用关键词检索。请使用 --build-index 重新生成以启用新版语义检索。'] : [];
    const lexical = engine.search(records, ensureSearchIndex(), scoped.query, manual?.id || '', 50, filters);
    // Exact command names and error codes retain their existing hard constraints.
    if (semantic.requiresLexical(scoped.query)) searchMode = 'lexical';
    if (searchMode !== 'lexical' && outdated) throw Error('语义索引编码配置已更新，请使用 --build-index 重新生成');
    if (auto && !hasAllIndexes && !outdated && !semantic.requiresLexical(scoped.query)) warnings.push('缺少兼容的语义索引，当前使用关键词检索。');
    /** @type {import('../public/knowledge/knowledge-contracts').SearchHit[]} */
    let hits = lexical.slice(0, options.limit);
    if (searchMode !== 'lexical') {
      if (!book.semantic) throw Error('此知识库尚无语义索引，请在工作台勾选离线语义索引后重新发布，或由发布人员使用 --build-index 生成');
      try {
        hits = await semantic.search(records, book.semantic, scoped.query, lexical, { ...filters, manualId: manual?.id || '', limit: options.limit, semanticOnly: searchMode === 'semantic' });
      } catch (error) {
        if (!auto || !['ENOENT', 'MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED'].includes(codeOf(error instanceof Error && error.cause) || codeOf(error))) throw error;
        searchMode = 'lexical';
        warnings.push(messageOf(error) + ' 当前使用关键词检索。');
      }
    }
    const results = hits.map(hit => {
      const record = records[hit.position], source = sourceFor(book, record.manualId);
      const entity = query.match(/\b(?:https?|ftp|mqtt|webui|gpio|pdp|apn|ssl|tls|tcp|udp|dns|ntp)\b/i)?.[0];
      const bodyMention = entity && record.text.toLowerCase().includes(entity.toLowerCase()) && ![record.title, record.manualTitle, record.module].join(' ').toLowerCase().includes(entity.toLowerCase());
      return { id: record.manualId + '#' + record.anchor, title: record.title, manual: record.manualTitle,
        manualId: record.manualId, module: record.module, mode: record.mode, anchor: record.anchor,
        score: hit.score, reason: hit.reason + (bodyMention ? ' · 正文提及 ' + entity : ''), matchedTerms: hit.matchedTerms,
        evidence: hit.referenceOnly ? 'reference-only' : bodyMention ? 'body-mention' : 'chapter-match',
        sourcePath: record.sourcePath || '', fingerprint: record.fingerprint || '',
        excerpt: hit.excerpt || engine.excerpt(record.text, scoped.query), semanticScore: hit.semanticScore,
        ...(hit.chunk ? { chunk: { ...hit.chunk, blockId: record.structure?.units.some(unit => unit.id === hit.chunk?.unitId) ? hit.chunk.unitId : undefined } } : {}), source };
    });
    if (options.json) outputJson({ schema: 1, query, knowledgeBase,
      searchEngine: engineVersion, searchRulesVersion: rulesVersion, searchMode, warnings, count: results.length, results });
    else if (!results.length) {
      warnings.forEach(message => process.stderr.write(message + '\n'));
      process.stdout.write('没有找到相关内容：' + query + '\n');
    } else {
      warnings.forEach(message => process.stderr.write(message + '\n'));
      const modeLabel = { lexical: '关键词检索', semantic: '离线语义检索', hybrid: '离线混合检索' }[searchMode];
      process.stdout.write('知识库：' + book.title + '\n搜索：' + query + '\n找到 ' + results.length + ' 条相关内容 · ' + modeLabel + '\n\n');
      if (results.every(result => result.evidence === 'body-mention')) process.stdout.write('当前命中来自正文提及，请读取原文核对是否包含完整使用步骤。\n\n');
      results.forEach((result, index) => {
        process.stdout.write('[' + (index + 1) + '] ' + result.title + '\n');
        process.stdout.write('    手册：' + result.manual + ' · 模块：' + result.module + '\n');
        process.stdout.write('    匹配：' + result.reason + ' · 相关度：' + result.score + '\n');
        process.stdout.write('    摘要：' + result.excerpt + '\n');
        process.stdout.write('    来源：' + (result.source?.repository || '未知') + ' / ' + (result.source?.commit || '无提交记录') + '\n');
        process.stdout.write('    读取：blink-cli --kb ' + shellQuote(knowledgePath) + options.merge.map(name => ' --merge ' + shellQuote(path.resolve(name))).join('') + ' --get ' + shellQuote(result.id) +
          (result.chunk?.blockId ? ' --block ' + shellQuote(result.chunk.blockId) : '') + '\n\n');
      });
    }
  } catch (error) {
    process.stderr.write('错误：' + messageOf(error) + '\n');
    if (error instanceof CliError) process.exitCode = error.exitCode;
    else if (error instanceof ReferenceError || error instanceof TypeError) process.exitCode = 4;
    else process.exitCode = 3;
  }
}

main();

