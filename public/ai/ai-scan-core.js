'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('../xml-source') : root.DitaXmlSource;
  const { decode } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  /** @type {typeof import("./ai-scan-evidence")} */
  const evidenceCore = typeof module !== 'undefined' ? require('./ai-scan-evidence') : root.DitaAiScanEvidence;
  const { commands, categories, validateFindings } = evidenceCore;
  const limits = Object.freeze({ text: 1600, items: 56, batch: 14000, sections: 72, comparisons: 20 });
  const inline = new Set('b i u tt sup sub ph keyword term codeph cmdname msgph varname parmname apiname cite q xref uicontrol option userinput systemoutput filepath menucascade wintitle tm'.split(' '));
  const skip = new Set(['prolog', 'foreign', 'unknown', 'indexterm', 'draft-comment', 'required-cleanup']);
  const conditionNames = ['product', 'platform', 'audience', 'otherprops', 'props'];
  const line = (source, offset) => source.slice(0, offset).split(/\r\n?|\n/).length;
  const size = item => item.text.length + item.path.length + item.kind.length + item.conditions.join('').length + 80;
  const conditionsOf = node => conditionNames.filter(key => node.attrs[key]).map(key => key + '=' + decode(node.attrs[key]));

  function mapScopes(map) {
    const scopes = new Map();
    if (!map?.source) return scopes;
    const indexed = new Map();
    function index(node, path, inherited) {
      const conditions = [...new Set([...inherited, ...conditionsOf(node)])];
      indexed.set(path, conditions);
      node.children.filter(child => child.kind === 'element').forEach((child, i) => index(child, path ? path + '.' + i : String(i), conditions));
    }
    index(xml.inspectSource(map.source), '', []);
    function visit(entries) {
      for (const entry of entries) {
        if (entry.type === 'file' && entry.processingRole !== 'resource-only') {
          if (!scopes.has(entry.path)) scopes.set(entry.path, new Set());
          scopes.get(entry.path).add((indexed.get(entry.sourcePath) || []).join(' & '));
        }
        visit(entry.children || []);
      }
    }
    visit(map.children || []);
    return scopes;
  }

  function noteScopes(file, config, warnings = []) {
    const labels = new Map();
    const rules = config?.rules?.filter(rule => rule.path === file.path);
    if (!rules?.length) return labels;
    const notes = typeof module !== 'undefined' ? require('../footnotes-core') : root.DitaFootnotesCore;
    const policy = typeof module !== 'undefined' ? require('../note-rules-core') : root.DitaNoteRulesCore;
    const originals = new Map(notes.listFootnotes(file.current, file.path).map(note => [note.xmlPath, note]));
    for (const rule of rules) {
      let label;
      if (!rule.confirmed || !policy.matches(rule, originals.get(rule.xmlPath))) {
        label = '注脚规则待核对=已过期';
        warnings.push(file.path + ' · 注脚规则已过期 · ' + rule.xmlPath);
      } else {
        const variants = new Set(rule.decisions.map(d => d.scope === 'common' ? '通用' : [...d.models].sort().join(' ')));
        label = variants.size === 1 ? '注脚规则=' + [...variants][0] : '注脚规则待核对=分段适用，请核对独立规则';
      }
      labels.set(rule.xmlPath, label);
    }
    return labels;
  }

  // Retain a sparse map between decoded UTF-16 text and XML. Only markup
  // boundaries and entities break linear runs. CDATA stays literal.
  function appendText(block, raw, text, start) {
    const base = block.text.length;
    let consumed = 0, offset = 0;
    function run(length, width = length) {
      if (length) block.runs.push({ from: base + offset, length, start: start + consumed, width });
      offset += length; consumed += width;
    }
    if (raw !== text) for (const entity of raw.matchAll(/&[^;\s]+;/g)) {
      run(entity.index - consumed);
      run(text.codePointAt(offset) > 0xffff ? 2 : 1, entity[0].length);
    }
    run(text.length - offset);
    block.text += text;
  }

  function sourceRange(runs, from, length) {
    function at(index, last) {
      let lo = 0, hi = runs.length;
      while (lo + 1 < hi) {
        const next = (lo + hi) >> 1;
        if (runs[next].from <= index) lo = next;
        else hi = next;
      }
      const run = runs[lo];
      if (run.width !== run.length) return run.start + (last ? run.width : 0);
      return run.start + index - run.from + Number(last);
    }
    return { start: at(from, false), end: at(from + length - 1, true) };
  }

  function quoteRange(record, quote) {
    const text = record.input.text, index = text.indexOf(quote);
    if (!quote || index < 0 || index !== text.lastIndexOf(quote)) return { start: record.start, end: record.end };
    return sourceRange(record.runs, record.offset + index, quote.length);
  }

  function collect(files, map, config) {
    const records = [], warnings = [];
    const scopes = mapScopes(map);
    // IDs are labels only. Cache reuse also requires the exact batch and source.
    const occurrences = new Map();
    function evidenceId(path, kind, conditions, text) {
      const key = JSON.stringify([path, kind, conditions, text]);
      let hash = 2166136261;
      for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
      const n = occurrences.get(hash) || 0;
      occurrences.set(hash, n + 1);
      return 'e' + (hash >>> 0) + (n ? '_' + n : '');
    }
    for (const file of files) {
      const source = file.current;
      let tree;
      try { tree = xml.inspectSource(source); }
      catch { warnings.push(file.path + ' · 无法解析 XML'); continue; }
      if (!['dita', 'topic', 'concept', 'reference', 'task', 'glossentry', 'glossgroup'].includes(tree.name)) {
        warnings.push(file.path + ' · 非 Topic 正文'); continue;
      }
      const labels = noteScopes(file, config, warnings);
      const title = tree.children.find(node => node.name === 'title');
      function visible(node) {
        if (skip.has(node.name) || node.name === 'fn') return '';
        return node.children.map(child => {
          if (child.kind === 'text') return decode(source.slice(child.start, child.end));
          if (child.kind === 'cdata') return source.slice(child.start + 9, child.end - 3);
          return child.kind === 'element' ? (inline.has(child.name) ? visible(child) : ' ' + visible(child) + ' ') : '';
        }).join('');
      }
      const primary = title ? commands(visible(title)) : [];
      let pending = null, unsupported = false, oversized = false;
      const before = records.length;
      function flush() {
        if (!pending) return;
        const { runs, xmlPath, kind, conditions, text } = pending;
        const value = text.trim();
        let rest = value, cursor = text.length - text.trimStart().length;
        while (rest) {
          let stop = Math.min(rest.length, limits.text);
          if (stop < rest.length) {
            const boundary = rest.lastIndexOf('\n', stop - 1);
            if (boundary > stop / 2) stop = boundary + 1;
            else if (/^[\uDC00-\uDFFF]$/u.test(rest[stop])) stop--;
          }
          const raw = rest.slice(0, stop), part = raw.trim();
          const offset = cursor + raw.length - raw.trimStart().length;
          cursor += stop;
          rest = rest.slice(stop);
          if (!part) continue;
          const input = { id: evidenceId(file.path, kind, conditions, part), path: file.path, kind, conditions, text: part };
          if (file.path.length > 512 || kind.length > 64 || conditions.length > 20 || conditions.some(value => value.length > 1024) || size(input) > limits.batch) {
            oversized = true; continue;
          }
          const explicit = commands(part);
          records.push({ input, ...sourceRange(runs, offset, part.length), runs, offset, split: value.length > limits.text, xmlPath, commands: explicit.length ? explicit : pending.symbols });
        }
        pending = null;
      }
      function visit(node, path, owner, conditions, note = '', symbols = primary.length === 1 ? primary : []) {
        if (skip.has(node.name)) return;
        if (node.attrs.conkeyref || node.attrs.keyref) { unsupported = true; return; }
        if (node.attrs.conref || node.name === 'xref' && decode(node.attrs.type) === 'fn') return; // Dependency sources are captured once.
        const next = conditionsOf(node);
        if (node.name === 'fn' && labels.has(path)) next.push(labels.get(path));
        if (['section', 'example', 'table', 'simpletable'].includes(node.name)) {
          const heading = node.children.find(child => child.name === 'title');
          const anchor = heading || (['table', 'simpletable'].includes(node.name) ? node : null);
          if (anchor) {
            const local = commands(visible(anchor));
            if (local.length) symbols = local.length === 1 ? local : [];
          }
        }
        const inherited = next.length ? [...new Set([...conditions, ...next])] : conditions;
        const block = !owner || !inline.has(node.name) || next.length ? { path, kind: note || node.name } : owner;
        const noteKind = note || (['fn', 'note'].includes(node.name) ? node.name : '');
        let index = 0;
        for (const child of node.children) {
          if (child.kind === 'element') {
            visit(child, path ? path + '/' + index : String(index), block, inherited, noteKind, symbols);
            index++;
          } else if (child.kind === 'text' || child.kind === 'cdata') {
            const start = child.start + (child.kind === 'cdata' ? 9 : 0), end = child.end - (child.kind === 'cdata' ? 3 : 0);
            const raw = source.slice(start, end);
            const text = child.kind === 'cdata' ? raw : decode(raw);
            if (!text.trim() && pending?.owner !== block) continue;
            if (pending?.owner !== block) {
              flush(); pending = { symbols, owner: block, runs: [], xmlPath: block.path, kind: block.kind, conditions: inherited, text: '' };
            }
            appendText(pending, raw, text, start);
          } else if (child.kind === 'pi' && /^<\?oxy_/i.test(source.slice(child.start, child.end))) unsupported = true;
        }
      }
      const variants = [...(scopes.get(file.path) || [])];
      const inherited = variants.some(Boolean) ? ['Map 引用（任选其一）=' + variants.map(value => value || '无条件').join(' | ')] : [];
      visit(tree, '', null, inherited); flush();
      if (unsupported) warnings.push(file.path + ' · 含键引用或 Oxygen 修订，请结合原文核对');
      if (oversized) warnings.push(file.path + ' · 部分片段的条件或路径超出模型输入限制');
      if (before === records.length) warnings.push(file.path + ' · 无可扫描正文');
    }
    return { records, warnings };
  }

  function plan(records, compare, { all = false } = {}) {
    const sections = [];
    let group = [], length = 0;
    for (const { input } of records) {
      if (group.length && (group[0].path !== input.path || group.length === limits.items || length + size(input) > limits.batch)) {
        sections.push({ phase: 'section', evidence: group }); group = []; length = 0;
      }
      group.push(input); length += size(input);
    }
    if (group.length) sections.push({ phase: 'section', evidence: group });

    const byCommand = new Map();
    if (compare) for (const record of records) for (const command of record.commands) {
      if (!byCommand.has(command)) byCommand.set(command, new Map());
      const paths = byCommand.get(command), evidence = paths.get(record.input.path) || [];
      evidence.push(record.input); paths.set(record.input.path, evidence);
    }
    const comparisons = [];
    for (const [command, paths] of byCommand) {
      if (paths.size < 2) continue;
      const relevance = input => Number(/超时|毫秒|默认|范围|返回|失败|秒|不支持|参数|成功|return|timeout|\bms\b/i.test(input.text)) * 4 +
        Number(commands(input.text).includes(command)) * 2 + Number(input.kind === 'fn');
      const queues = [...paths.values()].map(items => items.sort((a, b) => relevance(b) - relevance(a)));
      const evidence = []; let budget = 0;
      for (let row = 0; row < limits.items && evidence.length < limits.items; row++) {
        if (!queues.some(queue => queue.length > row)) break;
        for (const queue of queues) {
          const item = queue[row];
          if (!item || evidence.length === limits.items || budget + size(item) > limits.batch) continue;
          budget += size(item); evidence.push(item);
        }
      }
      if (new Set(evidence.map(item => item.path)).size > 1) comparisons.push({ phase: 'cross', command, evidence });
    }
    if (all) return { batches: [...sections, ...comparisons], skipped: 0 };
    return { batches: [...sections.slice(0, limits.sections), ...comparisons.slice(0, limits.comparisons)],
      skipped: Math.max(0, sections.length - limits.sections) + Math.max(0, comparisons.length - limits.comparisons) };
  }

  function validateBatch(batch) {
    const fail = () => { throw Object.assign(new Error('扫描批次格式或范围无效'), { status: 400 }); };
    if (!batch || !['section', 'cross'].includes(batch.phase) || !Array.isArray(batch.evidence) ||
      !batch.evidence.length || batch.evidence.length > limits.items ||
      (batch.phase === 'cross' && (typeof batch.command !== 'string' || !/^(?:AT\+[A-Z][A-Z0-9_]{0,63}|cm_[a-zA-Z]\w{0,63})$/.test(batch.command)))) fail();
    const ids = new Set(); let total = 0;
    const evidence = batch.evidence.map(item => {
      if (!item || typeof item.id !== 'string' || !/^e\d{1,10}(?:_\d{1,7})?$/.test(item.id) || ids.has(item.id) ||
        typeof item.path !== 'string' || !item.path || item.path.length > 512 ||
        typeof item.kind !== 'string' || !item.kind || item.kind.length > 64 ||
        typeof item.text !== 'string' || !item.text.trim() || item.text.length > limits.text ||
        !Array.isArray(item.conditions) || item.conditions.length > 20 || item.conditions.some(value => typeof value !== 'string' || value.length > 1024)) fail();
      ids.add(item.id); total += size(item);
      return { id: item.id, path: item.path, kind: item.kind, text: item.text, conditions: item.conditions };
    });
    if (total > limits.batch || batch.phase === 'cross' && new Set(evidence.map(item => item.path)).size < 2) fail();
    return { phase: batch.phase, ...(batch.phase === 'cross' ? { command: batch.command } : {}), evidence };
  }

  // Match the exact source and model conditions again. Repeated passages need
  // an unchanged offset as well, so a duplicate cannot inherit another's action.
  function rebase(file, current, records, map, config) {
    const source = file.current, matches = new Map();
    const index = (text, entries) => {
      const groups = new Map();
      for (const record of entries) {
        const { kind, conditions, text: excerpt } = record.input;
        const key = JSON.stringify([record.commands, kind, conditions, excerpt, text.slice(record.start, record.end)]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(record);
      }
      return groups;
    };
    const before = index(source, records), after = index(current, collect([{ path: file.path, current }], map, config).records);
    let prefix = 0, suffix = 0;
    const limit = Math.min(source.length, current.length);
    while (prefix < limit && source[prefix] === current[prefix]) prefix++;
    while (suffix < limit - prefix && source[source.length - 1 - suffix] === current[current.length - 1 - suffix]) suffix++;
    const delta = current.length - source.length;
    for (const [key, previous] of before) {
      const candidates = after.get(key);
      if (!candidates || candidates.length !== previous.length) continue;
      for (const record of previous) {
        const shift = record.end <= prefix ? 0 : record.start >= source.length - suffix ? delta : null;
        const translated = shift === null ? null : candidates.find(item => item.start === record.start + shift && item.end === record.end + shift);
        const match = translated || (candidates.length === 1 && candidates[0].xmlPath === record.xmlPath ? candidates[0] : null);
        if (match) matches.set(record.input.id, match);
      }
    }
    return matches;
  }

  const api = { mapScopes, noteScopes, categories, limits, collect, plan, line, quoteRange, validateBatch, validateFindings, rebase };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiScanCore = api;
})(typeof window === 'undefined' ? globalThis : window);
