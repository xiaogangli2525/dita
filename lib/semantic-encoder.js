// @ts-check
'use strict';
const { aborted } = require('./abort');
const { setImmediate: yieldTask } = require('node:timers/promises');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { PROFILE, normalizeInput, chunksFor: prepareChunks, legacyChunksFor } = require('../public/knowledge/knowledge-semantic');

const ASSETS = Object.freeze(require('../public/knowledge/semantic-model-assets.json'));
// Validate the optional native pipeline at its lazy-loading boundary. The
// Node ONNX options are checked against the runtime actually used on CPU.
/** @typedef {{allowRemoteModels:boolean,allowLocalModels:boolean,localModelPath:string,useFSCache:boolean}} RuntimeEnv */
/** @typedef {{dtype:'q8',device:'cpu',local_files_only:boolean,session_options:import('onnxruntime-common').InferenceSession.SessionOptions}} ModelOptions */
/** @typedef {{env:RuntimeEnv, pipeline:(task:'feature-extraction',name:string,options:ModelOptions)=>Promise<unknown>}} Runtime */
/** @typedef {((texts:string[],options:{pooling:'cls',normalize:boolean,truncation:boolean})=>Promise<{tolist():unknown}>) &
 * {tokenizer:(text:string,options:{truncation:boolean,padding:boolean})=>{input_ids:{data:{length:number}}}}} Extractor */
/** @param {unknown} value @returns {value is Runtime} */
function isRuntime(value) {
  return !!value && typeof value === 'object' && 'pipeline' in value && typeof value.pipeline === 'function' &&
    'env' in value && !!value.env && typeof value.env === 'object';
}
/** @param {unknown} model @returns {model is Extractor} */
function isExtractor(model) {
  return typeof model === 'function' && 'tokenizer' in model && typeof model.tokenizer === 'function';
}
function createEncoder(modelRoot = process.env.BLINK_MODELS || path.join(__dirname, '..', 'models')) {
  /** @type {Promise<Extractor>|null|undefined} */
  let loaded;
  async function check() {
    for (const [name, sha] of Object.entries(ASSETS)) {
      let bytes;
      try { bytes = await fs.readFile(path.join(modelRoot, PROFILE.model, name)); }
      catch (cause) { throw Error('离线模型组件未准备好，请使用包含模型的完整包', { cause }); }
      if (createHash('sha256').update(bytes).digest('hex') !== sha) throw Error('离线模型组件校验失败，请重新准备：' + name);
    }
    return PROFILE;
  }
  async function load() {
    await check();
    const packageName = '@huggingface/transformers';
    const runtime = /** @type {unknown} */ (await import(packageName));
    if (!isRuntime(runtime)) throw Error('本地语义模型运行环境无效');
    const { pipeline, env } = runtime;
    env.allowRemoteModels = false; env.allowLocalModels = true;
    env.localModelPath = path.resolve(modelRoot) + path.sep;
    env.useFSCache = false;
    const model = await pipeline('feature-extraction', PROFILE.model, { dtype: PROFILE.dtype, device: 'cpu',
      local_files_only: true, session_options: { intraOpNumThreads: 2 } });
    if (!isExtractor(model)) throw Error('本地语义模型缺少文本编码器');
    return model;
  }
  async function extractor() {
    if (!loaded) loaded = load().catch(error => { loaded = null; throw error; });
    return loaded;
  }
  /** @param {string} text */
  async function countTokens(text) {
    const model = await extractor();
    return model.tokenizer(normalizeInput(text), { truncation: false, padding: false }).input_ids.data.length;
  }
  /** @param {readonly import('../public/knowledge/knowledge-contracts').SearchRecord[]} records @param {{legacy?:boolean, signal?:AbortSignal}} [options] */
  async function chunksFor(records, { legacy = false, signal } = {}) {
    let calls = 0;
    return (legacy ? legacyChunksFor : prepareChunks)(records, async text => {
      if (++calls % 32 === 0) await yieldTask();
      aborted(signal); const count = await countTokens(text); aborted(signal); return count;
    });
  }
  /** @param {readonly string[]} texts @param {boolean} [query] @param {{signal?:AbortSignal}} [options] @returns {Promise<number[][]>} */
  async function encode(texts, query = false, { signal } = {}) {
    aborted(signal);
    if (!Array.isArray(texts) || !texts.length || texts.length > 32 || texts.some(text => typeof text !== 'string' || !text.trim() || text.length > PROFILE.maxInputChars)) throw Error('每批向量化须提供 1～32 个有效文本片段');
    const model = await extractor(), inputs = texts.map(text => normalizeInput(query ? PROFILE.queryPrefix + text : text));
    for (const text of inputs) {
      aborted(signal);
      if (await countTokens(text) > PROFILE.tokenLimit) throw Error(query ? '搜索内容超出模型 Token 预算，请缩短问题' : '语义片段超出模型 Token 预算，请重新分片');
    }
    const output = await model(inputs, { pooling: PROFILE.pooling, normalize: true, truncation: false });
    aborted(signal);
    const result = output.tolist();
    if (!Array.isArray(result) || result.length !== texts.length || result.some(row =>
      !Array.isArray(row) || row.length !== PROFILE.dimensions || !row.every(Number.isFinite))) {
      throw Error('语义模型返回的向量格式无效');
    }
    return result;
  }
  return { check, encode, countTokens, chunksFor };
}
module.exports = { ASSETS, createEncoder };
