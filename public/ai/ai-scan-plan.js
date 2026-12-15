// @ts-check
'use strict';
(function (root) {
  const { commands } = typeof module !== 'undefined' ? require('./ai-scan-evidence') : root.DitaAiScanEvidence;
  const limits = Object.freeze({ text: 1600, items: 56, batch: 14000, sections: 72, comparisons: 20 });
  /** @typedef {{id:string, path:string, kind:string, text:string, conditions:readonly string[]}} Input */
  /** @typedef {{phase:'section', evidence:Input[]} | {phase:'cross', command:string, evidence:Input[]}} Batch */
  /** @param {Input} item */
  const size = item => item.text.length + item.path.length + item.kind.length + item.conditions.join('').length + 80;

  /** @param {string} command @param {Input} input */
  function relevance(command, input) {
    return Number(/超时|毫秒|默认|范围|返回|失败|秒|不支持|参数|成功|return|timeout|\bms\b/i.test(input.text)) * 4 +
      Number(commands(input.text).includes(command)) * 2 + Number(input.kind === 'fn');
  }

  /** @param {string} command @param {Map<string,Input[]>} paths @param {Batch[]} comparisons @param {string[]} warnings */
  function compareCommand(command, paths, comparisons, warnings) {
    if (paths.size < 2) return;
    // Interleave sources but keep each chapter's table cells in reading
    // order. Sorting all cells by keyword would detach values from labels.
    const queues = [...paths.values()];
    const ordinal = new Map(queues.flat().map((item, index) => [item, index]));
    const ranked = queues.flatMap(items => items.map((input, rank) => ({ input, rank })));
    ranked.sort((a, b) => a.rank - b.rank);
    const heads = queues.map(items => items.map(input => ({ input, score: relevance(command, input) }))
      .reduce((a, b) => a.score >= b.score ? a : b)).sort((a, b) => b.score - a.score);
    // Two distinct paths suffice to find the shortest partner outside any one chapter.
    const smallest = queues.map(items => items.reduce((a, b) => size(a) <= size(b) ? a : b))
      .sort((a, b) => size(a) - size(b));
    const partners = [...heads.slice(0, 2).map(item => item.input), ...smallest.slice(0, 2)];
    const context = heads.slice(0, 10).map(item => item.input);
    /** @type {Set<string>} */
    const seen = new Set();
    /** @type {Input[]} */
    let evidence = [];
    let budget = 0, omitted = 0;
    function emit() {
      // Restore source order inside the request, including a partner taken
      // from the middle of a different table.
      evidence.sort((a, b) => (ordinal.get(a) ?? 0) - (ordinal.get(b) ?? 0));
      comparisons.push({ phase: 'cross', command, evidence });
      evidence = []; budget = 0;
    }
    for (const { input } of ranked) {
      if (seen.has(input.id)) continue;
      const cost = size(input);
      if (evidence.length && (evidence.length === limits.items || budget + cost > limits.batch)) emit();
      if (!evidence.length) {
        const other = partners.find(item => item.path !== input.path && size(item) + cost <= limits.batch);
        if (!other) { omitted++; continue; }
        evidence.push(input, other); seen.add(other.id);
        budget = cost + size(other);
        // Reuse a few distinct comparisons on overflow pages, even when
        // only a large parameter table is left to process.
        if (seen.size > 1) for (const ref of context) {
          if (evidence.length >= 4) break;
          if (!seen.has(ref.id) || ref.path === input.path || evidence.some(item => item.text === ref.text)) continue;
          if (budget + size(ref) > limits.batch / 3) continue;
          evidence.push(ref); budget += size(ref);
        }
      } else {
        evidence.push(input); budget += cost;
      }
      seen.add(input.id);
    }
    if (evidence.length) emit();
    if (omitted) warnings.push(command + ' · ' + omitted + ' 个片段与其他章节的引文合计超出单批上限，仅完成章节内分组。');
  }

  /** @param {readonly {input:Input,commands:readonly string[]}[]} records @param {boolean} compare */
  function plan(records, compare, { all = false } = {}) {
    /** @type {Batch[]} */
    const sections = [];
    /** @type {Input[]} */
    let group = [];
    let length = 0;
    /** @type {Map<string,Map<string,Input[]>>} */
    const byCommand = new Map();
    for (const { input, commands } of records) {
      if (group.length && (group[0].path !== input.path || group.length === limits.items || length + size(input) > limits.batch)) {
        sections.push({ phase: 'section', evidence: group }); group = []; length = 0;
      }
      group.push(input); length += size(input);
      if (compare) for (const command of commands) {
        let paths = byCommand.get(command);
        if (!paths) { paths = new Map(); byCommand.set(command, paths); }
        const evidence = paths.get(input.path) || [];
        evidence.push(input); paths.set(input.path, evidence);
      }
    }
    if (group.length) sections.push({ phase: 'section', evidence: group });
    /** @type {Batch[]} */
    const comparisons = [];
    /** @type {string[]} */
    const warnings = [];
    for (const [command, paths] of byCommand) compareCommand(command, paths, comparisons, warnings);
    const batches = all ? [...sections, ...comparisons] :
      [...sections.slice(0, limits.sections), ...comparisons.slice(0, limits.comparisons)];
    return { batches, warnings, skipped: sections.length + comparisons.length - batches.length };
  }

  const api = { plan, limits, size };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScanPlan = api;
})(typeof window === 'undefined' ? globalThis : window);
