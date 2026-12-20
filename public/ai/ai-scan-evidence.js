// @ts-check
'use strict';
(function (root) {
  const categories = Object.freeze({ wording: '术语与表述', technical: '参数或示例待核对', applicability: '型号范围待核对', missing: '步骤或条件待核对' });
  /** @typedef {{id:string, text:string, path:string, conditions:readonly string[]}} Source */
  /** @typedef {{category:keyof typeof categories, summary:string, suggestion:string, evidence:{id:string, quote:string}[]}} Finding */
  /** @param {unknown} value @returns {value is Record<string,unknown>} */
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  /** @param {unknown} key @returns {key is keyof typeof categories} */
  const categoryKey = key => typeof key === 'string' && Object.hasOwn(categories, key);
  /** @param {string} value */
  const commands = value => [...new Set([
    ...(value.match(/\bAT[+^%][A-Z][A-Z0-9_]*/gi) || []).map(text => text.toUpperCase()),
    ...(value.match(/\bcm_[a-zA-Z]\w*\b/g) || [])
  ].filter(text => text.length <= 67))];

  // A bare number cannot be attributed to one of several commands in a sample.
  /** @param {string} text @param {string} quote @param {string} command */
  function matchesCommand(text, quote, command) {
    const explicit = commands(text);
    if (!explicit.length) return true;
    if (!explicit.includes(command)) return false;
    if (explicit.length === 1) return true;
    const quoted = commands(quote);
    return quoted.length === 1 && quoted[0] === command;
  }

  // Only concrete model lists constrain the intersection. Unknown conditions
  // leave that branch unrestricted. Each map reference is an alternative.
  /** @param {Set<string> | null} left @param {Set<string> | null} right @returns {Set<string> | null} */
  function intersect(left, right) {
    if (!left || !right) return left || right;
    return new Set([...left].filter(name => right.has(name)));
  }
  /** @param {string} value @returns {Set<string> | null} */
  function models(value) {
    if (!/^(?:product|注脚规则)=/.test(value)) return null;
    const names = value.slice(value.indexOf('=') + 1).trim().split(/\s+/);
    return names.every(name => /^(?:ML|MR|MN|M)\d{2,5}[A-Z0-9-]*$/.test(name)) ? new Set(names) : null;
  }
  /** @param {string} value */
  function scope(value) {
    const prefix = 'Map 引用（任选其一）=';
    if (!value.startsWith(prefix)) return models(value);
    const union = new Set();
    for (const branch of value.slice(prefix.length).split(' | ')) {
      const allowed = branch.split(' & ').map(models).reduce(intersect, null);
      if (!allowed) return null;
      for (const name of allowed) union.add(name);
    }
    return union;
  }

  /** @param {unknown} result @param {{phase:string,command?:string,evidence:readonly Source[]}} batch */
  function validateFindings(result, batch) {
    if (!record(result) || !Array.isArray(result.findings) || result.findings.length > 10) {
      throw Object.assign(new Error('模型返回的扫描结果格式无效'), { status: 502 });
    }
    const source = new Map(batch.evidence.map(item => [item.id, item]));
    /** @type {Finding[]} */
    const findings = [];
    for (const entry of result.findings) {
      if (!record(entry) || !categoryKey(entry.category) ||
        typeof entry.summary !== 'string' || !entry.summary.trim() || entry.summary.length > 300 ||
        typeof entry.suggestion !== 'string' || !entry.suggestion.trim() || entry.suggestion.length > 600 ||
        !Array.isArray(entry.evidence) || entry.evidence.length < 1 || entry.evidence.length > 4) continue;
      const refs = new Set(), cited = [], evidence = [];
      for (const ref of entry.evidence) {
        if (!record(ref) || typeof ref.id !== 'string' || refs.has(ref.id) || typeof ref.quote !== 'string' || !ref.quote.trim() || ref.quote.length > 240) break;
        const item = source.get(ref.id);
        if (!item?.text.includes(ref.quote)) break;
        if (batch.phase !== 'section' && batch.command && !matchesCommand(item.text, ref.quote, batch.command)) break;
        refs.add(ref.id); cited.push(item); evidence.push({ id: ref.id, quote: ref.quote });
      }
      if (evidence.length !== entry.evidence.length || (['technical', 'applicability'].includes(entry.category) && evidence.length < 2)) continue;
      if (batch.phase === 'parameter' && (evidence.length < 2 || !['technical', 'applicability'].includes(entry.category))) continue;
      if (batch.phase === 'cross' && new Set(cited.map(item => item.path)).size < 2) continue;
      let category = entry.category;
      if (category === 'technical') {
        const common = cited.flatMap(item => item.conditions).map(scope).reduce(intersect, null);
        if (common?.size === 0) continue;
        if (cited.some(item => item.conditions.some(value => value.startsWith('注脚规则待核对=')))) category = 'applicability';
      }
      findings.push({ category, summary: entry.summary.trim(), suggestion: entry.suggestion.trim(), evidence });
    }
    return { findings, omitted: result.findings.length - findings.length };
  }

  const api = { commands, categories, validateFindings };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScanEvidence = api;
})(typeof window === 'undefined' ? globalThis : window);
