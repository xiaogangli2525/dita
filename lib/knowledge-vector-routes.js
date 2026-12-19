// @ts-check
'use strict';
const { once } = require('node:events');
const { aborted } = require('./abort');
const { PROFILE, LEGACY_PROFILE } = require('../public/knowledge/knowledge-semantic');
const { ARCHIVE_BYTES } = require('../public/knowledge/knowledge-limits');
const { encoder } = require('./knowledge-semantic');
const structure = require('../public/knowledge/knowledge-structure');
/** @typedef {Record<string,unknown>} Input
 * @param {string} message */
const fail = message => Object.assign(Error(message), { status: 400 });
/** @param {unknown} value @returns {value is Input} */
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** @param {unknown} value */
function entry(value) {
  if (!object(value) || typeof value.anchor !== 'string' || typeof value.title !== 'string' ||
      typeof value.text !== 'string' || value.text.length > 40 * 1024 * 1024 ||
      (value.sourcePath !== undefined && typeof value.sourcePath !== 'string')) throw fail('语义片段来源无效');
  const { anchor, title, text, sourcePath } = value;
  let validated;
  try { validated = structure.validate({ title, text, structure: value.structure }); }
  catch (cause) { throw fail(cause instanceof Error ? cause.message : '章节结构无效'); }
  return { anchor, title, text, sourcePath, ...(validated ? { structure: validated } : {}) };
}
/** @param {unknown} value */
function manual(value) {
  if (!object(value) || typeof value.id !== 'string' || !value.id || typeof value.title !== 'string' ||
      !Array.isArray(value.entries) || !value.entries.length) throw fail('手册向量来源无效');
  return { id: value.id, title: value.title, entries: value.entries.map(entry) };
}

/** @param {Input} body @param {AbortSignal} signal */
async function chunks({record, position, strategy}, signal) {
  if (!object(record) || typeof record.manualId !== 'string' || typeof record.manualTitle !== 'string' ||
      typeof position !== 'number' || !Number.isInteger(position) || position < 0 || position > 100000) throw fail('语义片段来源无效');
  if (strategy !== undefined && strategy !== 'legacy' && strategy !== 'structure') throw fail('分片方式无效');
  const legacy = strategy === 'legacy';
  const source = { ...entry(record), manualId: record.manualId, manualTitle: record.manualTitle };
  const parts = await encoder.chunksFor([source], { legacy, signal });
  return { profile: (legacy ? LEGACY_PROFILE : PROFILE).id, chunks: parts.map(chunk => ({ ...chunk, position })) };
}

/** @param {Input} body @param {AbortSignal} signal */
async function embed({profile, texts}, signal) {
  if (profile !== PROFILE.id) throw fail('向量编码配置已更新，请刷新工作台后重新发布');
  if (!Array.isArray(texts) || texts.some(text => typeof text !== 'string')) throw fail('向量文本无效');
  return { profile: PROFILE.id, vectors: await encoder.encode(texts, false, { signal }) };
}

/** @param {string} pathname @param {Input} body @param {import('node:http').ServerResponse} res
 * @param {AbortSignal} signal @param {typeof import('./knowledge-index').defaultBuilder} indexBuilder */
async function stream(pathname, body, res, signal, indexBuilder) {
  if (body.profile !== PROFILE.id || typeof body.model !== 'string' || body.model.length > 80 ||
      (body.force !== undefined && typeof body.force !== 'boolean') || (body.compact !== undefined && typeof body.compact !== 'boolean')) throw fail('向量编码配置无效，请刷新工作台后重试');
  const estimating = pathname.endsWith('/estimate'), publishing = pathname.endsWith('/publish');
  const input = estimating || publishing ? body.manuals : [body.manual];
  if (!Array.isArray(input) || !input.length || input.length > 30) throw fail('知识库手册数量无效');
  const manuals = input.map(manual);
  if (new Set(manuals.map(item => item.id)).size !== manuals.length) throw fail('知识库手册标识重复');
  const archiveOverhead = publishing ? body.archiveOverhead : 0;
  if (typeof archiveOverhead !== 'number' || !Number.isSafeInteger(archiveOverhead) ||
      archiveOverhead < 0 || archiveOverhead > ARCHIVE_BYTES) throw fail('知识库容量预算无效');
  const builder = indexBuilder();
  /** @param {unknown} value */
  const write = value => { if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(value) + '\n'); };
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  try {
    const options = { model: body.model, force: body.force, compact: body.compact, signal, onProgress: (/** @type {import('../public/knowledge/knowledge-contracts').VectorProgress} */ progress) => write({ type: 'progress', ...progress }) };
    const book = { model: body.model, manuals };
    const value = publishing ? await builder.publish(book, { ...options, archiveOverhead,
      onEstimate: estimate => write({ type: 'estimate', ...estimate }),
      onManual: async result => {
        aborted(signal);
        if (!res.write(JSON.stringify({ type: 'manual', ...result }) + '\n')) await once(res, 'drain', { signal });
      }
    }) : estimating ? await builder.estimate(book, options) : await builder.manual(manuals[0], options);
    write({ type: 'result', ...value });
  } catch (cause) {
    if (!(cause instanceof Error && cause.name === 'AbortError')) write({ type: 'error', message: cause instanceof Error ? cause.message : String(cause) });
  } finally { if (!res.destroyed) res.end(); }
}
module.exports = { stream, chunks, embed };
