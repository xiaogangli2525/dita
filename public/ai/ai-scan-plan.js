// @ts-check
'use strict';
(function (root) {
  const { commands } = typeof module !== 'undefined' ? require('./ai-scan-evidence') : root.DitaAiScanEvidence;
  const limits = Object.freeze({ text: 1600, items: 56, batch: 14000, sections: 72, comparisons: 20 });
  /** @typedef {{id:string, path:string, kind:string, text:string, conditions:readonly string[]}} Input */
  /** @typedef {{phase:'section', evidence:Input[]} | {phase:'cross'|'parameter', command:string, evidence:Input[]}} Batch */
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

  // A long AT table may put syntax, definitions and examples on different
  // pages. Use the literal command (including its quoted option) as the key.
  /** @param {string} command @param {Input[]} inputs @param {Map<Input, number>} pages
   * @param {Batch[]} batches @param {string[]} warnings */
  function compareParameters(command, inputs, pages, batches, warnings) {
    if (!command.startsWith('AT') || pages.get(inputs[0]) === pages.get(inputs[inputs.length - 1])) return;
    /** @type {Map<string,Input[]>} */
    const invocations = new Map(), definitions = new Map(), responses = new Map();
    /** @param {Map<string, Input[]>} index @param {string} key @param {Input} input */
    function add(index, key, input) {
      if (!index.has(key)) index.set(key, []);
      index.get(key)?.push(input);
    }
    /** @param {string} text */
    const names = text => new Set(Array.from(text.matchAll(/<([a-zA-Z_]\w{0,63})>/g), m => m[1]));
    for (const item of inputs) {
      const call = /^(AT[+^%]\w+)\s*=\s*(?:"([\w-]+)"|(?!"))/i.exec(item.text);
      const response = /^\[?([+^%]\w+):\s*"([\w-]+)"/.exec(item.text);
      if (call?.[1].toUpperCase() === command && commands(item.text).length === 1) {
        add(invocations, call[2] || '', item);
      } else if (response && 'AT' + response[1].toUpperCase() === command && !item.text.includes('\n+')) {
        add(responses, response[2], item);
      } else if (item.kind === 'fn' || item.kind === 'note' || item.text.startsWith('<')) {
        for (const name of names(item.text)) add(definitions, name, item);
      }
    }
    const order = new Map(inputs.map((input, index) => [input, index]));
    for (const [option, calls] of invocations) {
      const syntax = calls.find(item => names(item.text).size);
      if (!syntax) continue;
      const linked = new Set([...calls, ...(responses.get(option) || [])]);
      const parameters = new Set([...linked].flatMap(item => [...names(item.text)]));
      // A shared <httpid> alone must not pull in the settings for every option.
      for (const name of parameters) for (const item of definitions.get(name) || []) {
        if ([...names(item.text)].every(value => parameters.has(value))) linked.add(item);
      }
      if (![...linked].some(item => pages.get(item) !== pages.get(syntax))) continue;
      let evidence = [syntax], length = size(syntax);
      const emit = () => {
        if (evidence.length > 1) {
          evidence.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
          batches.push({ phase: 'parameter', command, evidence });
        }
        evidence = [syntax]; length = size(syntax);
      };
      for (const item of linked) {
        if (item === syntax) continue;
        if (length + size(item) > limits.batch || evidence.length >= limits.items) emit();
        if (length + size(item) > limits.batch) {
          warnings.push(command + ' · 参数引文合计超出单批上限，请手动核对。'); continue;
        }
        evidence.push(item); length += size(item);
      }
      emit();
    }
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
    /** @type {Map<Input,number>} */
    const pages = new Map();
    for (const { input, commands } of records) {
      if (group.length && (group[0].path !== input.path || group.length === limits.items || length + size(input) > limits.batch)) {
        sections.push({ phase: 'section', evidence: group }); group = []; length = 0;
      }
      group.push(input); length += size(input);
      pages.set(input, sections.length);
      for (const command of commands) {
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
    for (const [command, paths] of byCommand) {
      if (compare) compareCommand(command, paths, comparisons, warnings);
      for (const items of paths.values()) compareParameters(command, items, pages, sections, warnings);
    }
    const batches = all ? [...sections, ...comparisons] :
      [...sections.slice(0, limits.sections), ...comparisons.slice(0, limits.comparisons)];
    return { batches, warnings, skipped: sections.length + comparisons.length - batches.length };
  }

  const api = { plan, limits, size };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScanPlan = api;
})(typeof window === 'undefined' ? globalThis : window);
