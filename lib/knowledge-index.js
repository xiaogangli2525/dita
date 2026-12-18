// @ts-check
'use strict';
const { endianness } = require('node:os');
const semantic = require('./knowledge-semantic');
const data = require('../public/knowledge/knowledge-semantic');
const { ASSETS } = require('./semantic-encoder');
const { flatten } = require('./knowledge-book');
const { createVectorCache, aborted } = require('./knowledge-vector-cache');
const { ARCHIVE_BYTES, assertReadable } = require('../public/knowledge/knowledge-limits');
const encoding = JSON.stringify([require('../package.json').dependencies['@huggingface/transformers'], ASSETS]);
/**
 * @typedef {import('./knowledge-book').ReadManual} Manual
 * @typedef {Pick<import('./knowledge-book').Book,'manuals'|'model'|'semantic'>} Book
 * @typedef {import('../public/knowledge/knowledge-semantic').SemanticProfile} Profile
 * @typedef {import('../public/knowledge/knowledge-semantic').SemanticChunk} Chunk
 * @typedef {import('../public/knowledge/knowledge-semantic').SemanticIndex} Index
 * @typedef {import('../public/knowledge/knowledge-contracts').VectorProgress} Progress
 * @typedef {import('../public/knowledge/knowledge-contracts').SemanticEstimate} Estimate
 * @typedef {{signal?:AbortSignal,force?:boolean,legacy?:boolean,compact?:boolean,onProgress?:(info:Progress)=>void}} Options
 * @typedef {{index:Index,warnings:string[]}} Result
 * @typedef {(done:number,total:number)=>void} Listener
 * @typedef {{controller:AbortController,listeners:Set<Listener>,promise:Promise<Result>}} Job
 * @param {{cache?:ReturnType<typeof createVectorCache>,generate?:typeof semantic.build,
 * generateChunks?:typeof semantic.buildChunks,chunksFor?:typeof semantic.encoder.chunksFor}} [dependencies]
 */
function createIndexBuilder({ cache = createVectorCache({ encoding }), generate = semantic.build, generateChunks = semantic.buildChunks, chunksFor = semantic.encoder.chunksFor } = {}) {
  /** @type {Map<string, Job>} */
  const jobs = new Map();
  /** @param {Manual} manual */
  function recordsFor(manual) {
    if (!manual || typeof manual.id !== 'string' || !manual.id || typeof manual.title !== 'string' || !Array.isArray(manual.entries) || !manual.entries.length) throw Error('手册向量来源无效');
    return flatten({ manuals: [manual] });
  }
  /** @param {string} key @param {ReturnType<typeof flatten>} records @param {string} model
   * @param {Profile} profile @param {Options} options @param {readonly Chunk[]} [chunks] @returns {Promise<Result>} */
  function subscribe(key, records, model, profile, options, chunks) {
    let job = jobs.get(key);
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController(), signal = controller.signal;
      /** @type {Set<Listener>} */
      const listeners = new Set();
      /** @type {Listener} */
      const notify = (done, total) => { for (const listener of listeners) listener(done, total); };
      const settings = { legacy: profile.id === data.LEGACY_PROFILE.id, signal };
      const promise = Promise.resolve().then(async () => {
        aborted(signal);
        const index = await (chunks ? generateChunks(chunks, notify, settings) : generate(records, notify, settings));
        aborted(signal); data.validate(records, index);
        if (index.profile.id !== profile.id) throw Error('向量生成配置不一致');
        const saved = await cache.put(records, model, profile, index, { signal });
        return { index, warnings: saved.warnings };
      }).finally(() => { if (jobs.get(key)?.controller === controller) jobs.delete(key); });
      job = { controller, listeners, promise };
      jobs.set(key, job);
    }
    const { controller, listeners, promise } = job;
    return new Promise((resolve, reject) => {
      // A progress writer belongs to one response, even when inference is shared.
      /** @type {Listener} */
      const listener = (done, total) => {
        try { options.onProgress?.({ done, total }); }
        catch (cause) { fail(cause); }
      };
      function leave() { options.signal?.removeEventListener('abort', cancel); listeners.delete(listener); }
      /** @param {unknown} cause */
      function fail(cause) { leave(); if (!listeners.size) controller.abort(); reject(cause); }
      function cancel() { fail(Object.assign(Error('已取消向量生成'), { name: 'AbortError' })); }
      listeners.add(listener);
      promise.then(value => { leave(); resolve(value); }, cause => { leave(); reject(cause); });
      options.signal?.addEventListener('abort', cancel, { once: true });
      if (options.signal?.aborted) cancel();
    });
  }
  /** @param {Manual} manual @param {Options & {model?:string,seed?:Index}} [options] */
  async function manual(manual, options = {}) {
    const { model = '', legacy = false, force = false, seed } = options, profile = legacy ? data.LEGACY_PROFILE : data.PROFILE;
    aborted(options.signal); const records = recordsFor(manual);
    let warnings = [];
    if (!force && seed) {
      try {
        data.validate(records, seed); if (seed.profile.id !== profile.id) throw Error('分片配置已更新');
        const saved = await cache.put(records, model, profile, seed, { signal: options.signal });
        return { index: seed, source: 'embedded', warnings: saved.warnings };
      } catch (cause) { if (cause instanceof Error && cause.name === 'AbortError') throw cause; warnings.push('已有向量与当前手册不一致，已检查缓存或重新生成。'); }
    }
    if (!force) {
      const cached = await cache.get(records, model, profile); aborted(options.signal); warnings.push(...cached.warnings);
      if (cached.index) return { index: cached.index, source: 'cache', warnings };
    }
    aborted(options.signal);
    const result = await subscribe(cache.key(records, model, profile), records, model, profile, options);
    aborted(options.signal); return { ...result, source: 'generated', warnings: [...warnings, ...result.warnings] };
  }
  /** @param {readonly Book[]} books @param {Profile} profile @param {string[]} warnings */
  function seedsFrom(books, profile, warnings) {
    /** @type {Map<string,Index>} */
    const seeds = new Map();
    for (const book of books) {
      // Compact distributions are approximate. Rebuild from the original
      // encoder or reuse an exact cache when publishing a new index.
      if (book.semantic?.schema !== 1 || book.semantic.profile?.id !== profile.id) continue;
      try {
        const { chunks } = book.semantic;
        const rows = data.validate(flatten(book), book.semantic);
        // Validation guarantees entry order. Slice whole rows from the decoded
        // buffer, keeping the archive's little-endian Float32 representation.
        const bytes = Buffer.from(rows.buffer, rows.byteOffset, rows.byteLength);
        if (endianness() === 'BE') bytes.swap32();
        const stride = profile.dimensions * Float32Array.BYTES_PER_ELEMENT;
        let offset = 0, cursor = 0;
        for (const source of book.manuals) {
          const start = cursor, end = offset + source.entries.length;
          while (cursor < chunks.length && chunks[cursor].position < end) cursor++;
          seeds.set(cache.key(recordsFor(source), book.model ?? '', profile), {
            schema: 1, profile,
            chunks: chunks.slice(start, cursor).map(chunk => ({ ...chunk, position: chunk.position - offset })),
            vectors: bytes.toString('base64', start * stride, cursor * stride)
          });
          offset = end;
        }
      } catch (cause) { warnings.push('已有向量校验失败，改用当前正文重新检查或生成：' + (cause instanceof Error ? cause.message : String(cause))); }
    }
    return seeds;
  }
  /** @param {Book} book @param {Options & {seeds?:readonly Book[]}} [options] */
  async function book(book, options = {}) {
    if (!book?.manuals?.length || book.manuals.length > 30 || new Set(book.manuals.map(item => item.id)).size !== book.manuals.length) throw Error('知识库手册数量或标识无效');
    /** @type {string[]} */
    const warnings = [];
    const profile = options.legacy ? data.LEGACY_PROFILE : data.PROFILE, seeds = seedsFrom(options.force ? [] : options.seeds || [book], profile, warnings);
    const indexes = [], stats = { reusedManuals: 0, rebuiltManuals: 0, totalManuals: book.manuals.length, totalChunks: 0 };
    for (const [i, source] of book.manuals.entries()) {
      const result = await manual(source, { ...options, model: book.model ?? '', seed: seeds.size ? seeds.get(cache.key(recordsFor(source), book.model ?? '', profile)) : undefined,
        onProgress: progress => options.onProgress?.({ ...progress, manual: source.title, position: i + 1, totalManuals: book.manuals.length }) });
      indexes.push(result.index); warnings.push(...result.warnings); stats[result.source === 'generated' ? 'rebuiltManuals' : 'reusedManuals']++;
      options.onProgress?.({ manual: source.title, position: i + 1, totalManuals: book.manuals.length, source: result.source });
    }
    const index = data.combineIndexes(book.manuals.map(recordsFor), indexes); stats.totalChunks = index.chunks.length;
    return { index, stats, warnings: [...new Set(warnings)] };
  }
  /** @param {Book} book @param {Options} options @param {boolean} retain */
  async function prepare(book, options, retain) {
    if (!book?.manuals?.length || book.manuals.length > 30 || new Set(book.manuals.map(item => item.id)).size !== book.manuals.length) throw Error('知识库手册数量或标识无效');
    const profile = data.PROFILE, schema = options.compact ? data.COMPACT_SCHEMA : /** @type {const} */ (1), plan = []; let offset = 0, count = 0;
    let bytes = Buffer.byteLength(JSON.stringify({ schema, profile, chunks: [], vectors: '' }));
    for (const [i, manual] of book.manuals.entries()) {
      aborted(options.signal);
      options.onProgress?.({ manual: manual.title, position: i + 1, totalManuals: book.manuals.length });
      const records = recordsFor(manual);
      const cached = options.force ? { index: null, warnings: [] } : await cache.get(records, book.model ?? '', profile);
      aborted(options.signal);
      const selected = cached.index?.chunks || await chunksFor(records, { signal: options.signal });
      aborted(options.signal);
      if (count + selected.length > 12000) throw Error('语义索引超过 12000 个片段，请减少手册后重试');
      for (const chunk of selected) bytes += Buffer.byteLength(JSON.stringify({ ...chunk, position: chunk.position + offset })) + (count++ ? 1 : 0);
      if (retain) plan.push({ manual, records, chunks: selected, cached });
      offset += records.length;
    }
    // The package encodes one base64 matrix. The wire and cache retain Float32.
    bytes += data.encodedVectorLength(count, schema);
    return { estimate: { profile, chunks: count, bytes, ...(options.compact ? { schema } : {}) }, plan };
  }
  /** @param {Book} book @param {Options} [options] */
  async function estimate(book, options = {}) { return (await prepare(book, options, false)).estimate; }
  /** @param {Book} book
   * @param {Omit<Options,'onProgress'> & {archiveOverhead?:number, onProgress?:(info:Progress & {stage:'estimate'|'vectors'})=>void,
   * onEstimate?:(estimate:Estimate)=>void|Promise<void>,onManual?:(item:{manualId:string,index:Index,source:string})=>void|Promise<void>}} [options] */
  async function publish(book, options = {}) {
    const { archiveOverhead, onEstimate = () => {}, onManual = () => {} } = options;
    if (archiveOverhead === undefined || !Number.isSafeInteger(archiveOverhead) || archiveOverhead < 0 || archiveOverhead > ARCHIVE_BYTES) throw Error('知识库容量预算无效');
    // The plan lives only for this request: no cross-request token/session cache.
    const { estimate, plan } = await prepare(book, { ...options, onProgress: info => options.onProgress?.({ stage: 'estimate', ...info }) }, true);
    const bytes = archiveOverhead + String(estimate.chunks).length + estimate.bytes;
    await onEstimate(estimate); aborted(options.signal);
    assertReadable(bytes, '知识库 ZIP');
    const stats = { reusedManuals: 0, rebuiltManuals: 0, totalManuals: plan.length, totalChunks: 0 }, warnings = [];
    for (let i = 0; i < plan.length; i++) {
      aborted(options.signal);
      const item = plan[i];
      /** @param {Progress} info */
      const progress = info => options.onProgress?.({ ...stats, stage: 'vectors', manual: item.manual.title, position: i + 1, ...info });
      progress({});
      const result = item.cached.index ? { index: item.cached.index, warnings: [], source: 'cache' } : {
        ...await subscribe(cache.key(item.records, book.model ?? '', data.PROFILE), item.records, book.model ?? '', data.PROFILE,
          { signal: options.signal, onProgress: progress }, item.chunks), source: 'generated'
      };
      aborted(options.signal);
      stats[result.source === 'generated' ? 'rebuiltManuals' : 'reusedManuals']++; stats.totalChunks += result.index.chunks.length;
      warnings.push(...item.cached.warnings, ...result.warnings);
      await onManual({ manualId: item.manual.id, index: result.index, source: result.source });
      progress({ source: result.source });
      delete plan[i]; // Release each manual's vectors/chunks after streaming it.
    }
    aborted(options.signal);
    return { stats, warnings: [...new Set(warnings)] };
  }
  return { manual, book, recordsFor, estimate, publish };
}
/** @type {ReturnType<typeof createIndexBuilder>|undefined} */
let shared;
const defaultBuilder = () => shared || (shared = createIndexBuilder());
module.exports = { createIndexBuilder, defaultBuilder };
