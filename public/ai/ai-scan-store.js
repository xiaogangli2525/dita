// @ts-check
'use strict';
(function (root) {
  const core = typeof module !== 'undefined' ? require('./ai-scan-core') : root.DitaAiScanCore;
  /** @typedef {import('../data-contracts').ManualSnapshot} Snapshot */
  /** @typedef {{phase:'section'|'cross'|'parameter', command?:string, evidence:readonly {id:string, path:string, text:string, kind:string, conditions:readonly string[]}[]}} Batch */
  /** @typedef {{category:keyof typeof core.categories, summary:string, suggestion:string, evidence:{id:string,quote:string}[]}} Finding */
  /** @typedef {{findings:Finding[], covered:string[], failures:string[], omitted:number}} ScanResult */
  /** @typedef {{status:'done'|'failed', result:ScanResult|null, error:string}} Outcome */
  /** @param {unknown} value @returns {value is Record<string,unknown>} */
  function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
  // One paragraph can contain several issues of the same category. Identify
  // the problem and its exact quotes; advice can evolve on a retry.
  /** @param {Finding} finding */
  const findingKey = finding => JSON.stringify([finding.category, finding.summary,
    finding.evidence.map(ref => JSON.stringify([ref.id, ref.quote])).sort()]);

  // A retried batch can keep the same evidence but return different advice.
  /** @param {Finding} finding */
  const decisionKey = finding => JSON.stringify([findingKey(finding), finding.suggestion]);
  /** @typedef {Map<string,'verified'|'ignored'>} Decisions */

  /** @param {Batch} batch @param {unknown} result @param {ScanResult|null} [previous] @returns {ScanResult} */
  function mergeResult(batch, result, previous = null) {
    if (!record(result) || !Array.isArray(result.findings) || result.findings.length > core.limits.items * 10) throw Error('扫描建议格式无效');
    // Server recovery can combine several individually validated model replies.
    /** @type {{findings:Finding[], omitted:number}} */
    const checked = { findings: [], omitted: 0 };
    for (let index = 0; index < result.findings.length; index += 10) {
      const part = core.validateFindings({ findings: result.findings.slice(index, index + 10) }, batch);
      checked.findings.push(...part.findings); checked.omitted += part.omitted;
    }
    const failures = result.failures ?? [];
    if (!Array.isArray(failures) || failures.some(value => typeof value !== 'string')) throw Error('扫描批次的失败说明无效');
    const ids = new Set(batch.evidence.map(item => item.id));
    const covered = result.covered ?? (failures.length ? [] : [...ids]);
    if (!Array.isArray(covered) || covered.some(id => !ids.has(id))) throw Error('扫描覆盖范围无效');
    const findings = new Map((previous?.findings || []).map(finding => [findingKey(finding), finding]));
    for (const finding of checked.findings) findings.set(findingKey(finding), finding);
    const combined = [...new Set([...(previous?.covered || []), ...covered])];
    const errors = [...failures];
    if (!errors.length && batch.phase === 'section' && combined.length !== ids.size) errors.push('仍有正文片段未完成');
    if (!errors.length && batch.phase !== 'section' && new Set(covered).size !== ids.size) errors.push(batch.phase === 'cross' ? '跨章节证据未完整核对' : '参数证据未完整核对');
    return { findings: [...findings.values()], covered: combined, failures: errors,
      omitted: (previous?.omitted || 0) + (typeof result.omitted === 'number' && Number.isSafeInteger(result.omitted) && result.omitted >= 0 ? result.omitted : 0) + checked.omitted };
  }

  /** @param {Pick<Storage,'getItem'|'setItem'>|null} [storage] */
  function createScanStore(storage) {
    /** @type {Map<string,string>} */
    const memory = new Map();
    let warning = storage ? '' : '扫描进度暂时仅保存在本页，浏览器存储不可用。';
    /** @param {Snapshot} snapshot */
    const key = snapshot => 'dita.ai-scan.v1:' + JSON.stringify([snapshot.root, snapshot.branch, snapshot.path]);
    /** @param {Snapshot} snapshot */
    const context = snapshot => JSON.stringify([snapshot.project, snapshot.projectContent,
      /\.ditamap$/i.test(snapshot.path) ? snapshot.content : '', snapshot.noteRules?.expectedContent]);
    /** @param {unknown} error */
    function failed(error) {
      warning = '扫描进度暂时仅保存在本页，浏览器存储不可用。';
      console.warn('扫描进度存储失败', error);
    }
    /** @param {Snapshot} snapshot @param {readonly Batch[]} batches @param {string} profile */
    function load(snapshot, batches, profile) {
      /** @type {Map<number,Outcome>} */
      const outcomes = new Map();
      /** @type {Decisions} */
      const decisions = new Map();
      let discarded = 0;
      try {
        const raw = memory.get(key(snapshot)) || storage?.getItem(key(snapshot));
        if (!raw) return { outcomes, decisions, discarded, restored: false };
        const saved = /** @type {unknown} */ (JSON.parse(raw));
        if (!record(saved) || saved.schema !== 1 || !Array.isArray(saved.outcomes) || !Array.isArray(saved.sources)) throw Error('扫描进度格式无效');
        if (saved.context !== context(snapshot) || saved.profile !== profile) {
          return { outcomes, decisions, discarded: saved.outcomes.length, restored: true };
        }
        /** @type {Map<string,string>} */
        const sources = new Map();
        for (const pair of saved.sources) {
          if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') sources.set(pair[0], pair[1]);
        }
        /** @type {Map<string,{result?:unknown,error?:unknown}>} */
        const indexed = new Map();
        for (const item of saved.outcomes) {
          if (record(item) && record(item.batch)) indexed.set(JSON.stringify(item.batch), item);
        }
        batches.forEach((batch, index) => {
          const item = indexed.get(JSON.stringify(batch));
          if (!item) return;
          if (batch.evidence.some(ref => !sources.has(ref.path) || sources.get(ref.path) !== snapshot.files.get(ref.path)?.current)) { discarded++; return; }
          try {
            const result = item.result == null ? null : mergeResult(batch, item.result);
            if (!result && (typeof item.error !== 'string' || !item.error)) throw Error('扫描批次进度无效');
            const error = typeof item.error === 'string' ? item.error : '';
            outcomes.set(index, { result, error, status: result && !error && !result.failures.length ? 'done' : 'failed' });
          } catch (error) { discarded++; failed(error); }
        });
        if (Array.isArray(saved.decisions)) {
          const allowed = new Set();
          for (const outcome of outcomes.values()) {
            for (const finding of outcome.result?.findings || []) allowed.add(decisionKey(finding));
          }
          for (const pair of saved.decisions) {
            if (Array.isArray(pair) && allowed.has(pair[0]) && (pair[1] === 'verified' || pair[1] === 'ignored')) {
              decisions.set(pair[0], pair[1]);
            }
          }
        }
        return { outcomes, decisions, discarded: saved.outcomes.length - outcomes.size, restored: true };
      } catch (error) { failed(error); return { outcomes, decisions, discarded, restored: false }; }
    }
    /** @param {{snapshot:Snapshot, profile:string, decisions?:Decisions, outcomes:ReadonlyMap<number,Outcome>, batches:readonly Batch[]}} run */
    function save(run) {
      try {
        const sources = [...run.snapshot.files].map(([path, file]) => [path, file.current]);
        const outcomes = [...run.outcomes].map(([index, outcome]) => ({ batch: run.batches[index], ...outcome }));
        const raw = JSON.stringify({ schema: 1, context: context(run.snapshot), profile: run.profile, sources, outcomes, decisions: [...(run.decisions || [])] });
        memory.set(key(run.snapshot), raw);
        storage?.setItem(key(run.snapshot), raw);
      } catch (error) { failed(error); }
    }
    return { load, save, get warning() { return warning; } };
  }
  const api = { createScanStore, mergeResult, findingKey, decisionKey };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiScanStore = api;
})(typeof window === 'undefined' ? globalThis : window);
