// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('../xml-source') : root.DitaXmlSource;
  const { decode } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  /** @type {typeof import("./ai-scan-evidence")} */
  const evidenceCore = typeof module !== 'undefined' ? require('./ai-scan-evidence') : root.DitaAiScanEvidence;
  const { commands, categories, validateFindings } = evidenceCore;
  /** @type {typeof import('./ai-scan-plan')} */
  const planner = typeof module !== 'undefined' ? require('./ai-scan-plan') : root.DitaAiScanPlan;
  const { limits, plan, size } = planner;
  const inline = new Set('b i u tt sup sub ph keyword term codeph cmdname msgph varname parmname apiname cite q xref uicontrol option userinput systemoutput filepath menucascade wintitle tm'.split(' '));
  const skip = new Set(['prolog', 'foreign', 'unknown', 'indexterm', 'draft-comment', 'required-cleanup']);
  const conditionNames = ['product', 'platform', 'audience', 'otherprops', 'props'];
  /** @typedef {import('../data-contracts').XmlSourceElement} ElementNode
   * @typedef {import('../data-contracts').MapEntry} MapEntry
   * @typedef {import('../data-contracts').FileContent} FileContent
   * @typedef {import('../data-contracts').NoteRulesSnapshot['config']} Rules
   * @typedef {Parameters<typeof size>[0]} Input
   * @typedef {{from:number,length:number,start:number,width:number}} Run
   * @typedef {{path:string,kind:string}} Owner
   * @typedef {{runs:Run[],text:string,kind:string,conditions:string[],xmlPath:string,owner:Owner,symbols:string[]}} Block
   * @typedef {{input:Input,runs:Run[],start:number,end:number,offset:number,split:boolean,xmlPath:string,commands:string[]}} ScanRecord
   * @param {string} source @param {number} offset */
  const line = (source, offset) => source.slice(0, offset).split(/\r\n?|\n/).length;
  /** @param {ElementNode} node */
  const conditionsOf = node => conditionNames.filter(key => node.attrs[key]).map(key => key + '=' + decode(node.attrs[key]));

  /** @param {MapEntry|null} [map] */
  function mapScopes(map) {
    /** @type {Map<string,Set<string>>} */
    const scopes = new Map();
    if (!map?.source) return scopes;
    /** @type {Map<string,string[]>} */
    const indexed = new Map();
    /** @param {ElementNode} node @param {string} path @param {string[]} inherited */
    function index(node, path, inherited) {
      const conditions = [...new Set([...inherited, ...conditionsOf(node)])];
      indexed.set(path, conditions);
      node.children.filter(child => child.kind === 'element').forEach((child, i) => index(child, path ? path + '.' + i : String(i), conditions));
    }
    index(xml.inspectSource(map.source), '', []);
    /** @param {readonly MapEntry[]} entries */
    function visit(entries) {
      for (const entry of entries) {
        if (entry.type === 'file' && entry.processingRole !== 'resource-only') {
          const variants = scopes.get(entry.path) || new Set();
          variants.add((entry.sourcePath !== undefined ? indexed.get(entry.sourcePath) || [] : []).join(' & '));
          scopes.set(entry.path, variants);
        }
        visit(entry.children || []);
      }
    }
    visit(map.children || []);
    return scopes;
  }

  /** @param {FileContent} file @param {Rules|null} [config] @param {string[]} [warnings] */
  function noteScopes(file, config, warnings = []) {
    /** @type {Map<string,string>} */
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
  /** @param {Block} block @param {string} raw @param {string} text @param {number} start */
  function appendText(block, raw, text, start) {
    const base = block.text.length;
    let consumed = 0, offset = 0;
    /** @param {number} length */
    function run(length, width = length) {
      if (length) block.runs.push({ from: base + offset, length, start: start + consumed, width });
      offset += length; consumed += width;
    }
    if (raw !== text) for (const entity of raw.matchAll(/&[^;\s]+;/g)) {
      run(entity.index - consumed);
      run((text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1, entity[0].length);
    }
    run(text.length - offset);
    block.text += text;
  }

  /** @param {Run[]} runs @param {number} from @param {number} length */
  function sourceRange(runs, from, length) {
    /** @param {number} index @param {boolean} last */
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

  /** @param {ScanRecord} record @param {string} quote */
  function quoteRange(record, quote) {
    const text = record.input.text, index = text.indexOf(quote);
    if (!quote || index < 0 || index !== text.lastIndexOf(quote)) return { start: record.start, end: record.end };
    return sourceRange(record.runs, record.offset + index, quote.length);
  }

  /** @param {Iterable<FileContent>} files @param {MapEntry|null} [map] @param {Rules|null} [config] */
  function collect(files, map, config) {
    /** @type {ScanRecord[]} */
    const records = [];
    /** @type {string[]} */
    const warnings = [];
    const scopes = mapScopes(map);
    // IDs are labels only. Cache reuse also requires the exact batch and source.
    /** @type {Map<number,number>} */
    const occurrences = new Map();
    /** @param {string} path @param {string} kind @param {string[]} conditions @param {string} text */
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
      const title = tree.children.find(node => node.kind === 'element' && node.name === 'title');
      /** @param {ElementNode} node @returns {string} */
      function visible(node) {
        if (skip.has(node.name) || node.name === 'fn') return '';
        return node.children.map(child => {
          if (child.kind === 'text') return decode(source.slice(child.start, child.end));
          if (child.kind === 'cdata') return source.slice(child.start + 9, child.end - 3);
          return child.kind === 'element' ? (inline.has(child.name) ? visible(child) : ' ' + visible(child) + ' ') : '';
        }).join('');
      }
      const primary = title?.kind === 'element' ? commands(visible(title)) : [];
      /** @type {Block|null} */
      let pending = null;
      let unsupported = false, oversized = false;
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
      /** @param {ElementNode} node @param {string} path @param {Owner|null} owner @param {string[]} conditions
       * @param {string} [note] @param {string[]} [symbols] */
      function visit(node, path, owner, conditions, note = '', symbols = primary.length === 1 ? primary : []) {
        if (skip.has(node.name)) return;
        if (node.attrs.conkeyref || node.attrs.keyref) { unsupported = true; return; }
        if (node.attrs.conref || node.name === 'xref' && decode(node.attrs.type) === 'fn') return; // Dependency sources are captured once.
        const next = conditionsOf(node);
        const label = node.name === 'fn' && labels.get(path);
        if (label) next.push(label);
        // A mention in a data row (e.g. a revision log) only belongs to
        // that fragment. Only headings can scope the whole section or table.
        if (['section', 'example', 'table', 'simpletable', 'tgroup'].includes(node.name)) {
          const title = node.children.find(child => child.kind === 'element' && child.name === 'title');
          const header = node.children.find(child => child.kind === 'element' && (child.name === 'thead' || child.name === 'sthead'));
          for (const anchor of [title, header]) {
            if (anchor?.kind !== 'element') continue;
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

  /** @param {unknown} value @returns {value is Record<string,unknown>} */
  function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }

  /** @returns {never} */
  function invalidBatch() { throw Object.assign(new Error('扫描批次格式或范围无效'), { status: 400 }); }

  /** @param {unknown} batch @returns {ReturnType<typeof plan>['batches'][number]} */
  function validateBatch(batch) {
    if (!object(batch) || (batch.phase !== 'section' && batch.phase !== 'cross' && batch.phase !== 'parameter') || !Array.isArray(batch.evidence) ||
      !batch.evidence.length || batch.evidence.length > limits.items) return invalidBatch();
    const ids = new Set(); let total = 0;
    /** @type {Input[]} */
    const evidence = [];
    for (const item of batch.evidence) {
      if (!object(item) || typeof item.id !== 'string' || !/^e\d{1,10}(?:_\d{1,7})?$/.test(item.id) || ids.has(item.id) ||
        typeof item.path !== 'string' || !item.path || item.path.length > 512 ||
        typeof item.kind !== 'string' || !item.kind || item.kind.length > 64 ||
        typeof item.text !== 'string' || !item.text.trim() || item.text.length > limits.text ||
        !Array.isArray(item.conditions) || item.conditions.length > 20 ||
        !item.conditions.every(value => typeof value === 'string' && value.length <= 1024)) return invalidBatch();
      const input = { id: item.id, path: item.path, kind: item.kind, text: item.text, conditions: item.conditions };
      ids.add(input.id); total += size(input);
      if (total > limits.batch) return invalidBatch();
      evidence.push(input);
    }
    if (batch.phase === 'section') return { phase: 'section', evidence };
    // Accept only a complete, canonical symbol recognized by the planner.
    const command = batch.command;
    if (typeof command !== 'string' || command.length > 67 || !commands(command).includes(command)) return invalidBatch();
    const paths = new Set(evidence.map(item => item.path));
    if (batch.phase === 'parameter') {
      if (paths.size !== 1 || evidence.length < 2 || !command.startsWith('AT') ||
          !evidence.some(item => commands(item.text).includes(command) && /<\w+>/.test(item.text))) return invalidBatch();
      return { phase: 'parameter', command, evidence };
    }
    if (paths.size < 2) return invalidBatch();
    return { phase: 'cross', command, evidence };
  }

  // Match the exact source and model conditions again. Repeated passages need
  // an unchanged offset as well, so a duplicate cannot inherit another's action.
  /** @param {FileContent} file @param {string} current @param {readonly ScanRecord[]} records
   * @param {MapEntry|null} [map] @param {Rules|null} [config] */
  function indexRevision(file, current, records, map, config) {
    const source = file.current;
    /** @type {Map<string,ScanRecord>} */
    const matches = new Map();
    /** @type {Map<string,string[]>} */
    const blocks = new Map();
    /** @param {string} text @param {readonly ScanRecord[]} entries @param {boolean} [live] */
    const index = (text, entries, live = false) => {
      /** @type {Map<string,ScanRecord[]>} */
      const groups = new Map();
      for (const record of entries) {
        const { kind, conditions, text: excerpt } = record.input;
        const key = JSON.stringify([record.commands, kind, conditions, excerpt, text.slice(record.start, record.end)]);
        if (live) {
          const block = blocks.get(record.xmlPath) || [];
          block.push(key);
          blocks.set(record.xmlPath, block);
        }
        const group = groups.get(key) || [];
        group.push(record); groups.set(key, group);
      }
      return groups;
    };
    const before = index(source, records), after = index(current, collect([{ path: file.path, current }], map, config).records, true);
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
    return { matches, blocks };
  }

  /** @param {FileContent} file @param {string} current @param {readonly ScanRecord[]} records
   * @param {MapEntry|null} [map] @param {Rules|null} [config] */
  function rebase(file, current, records, map, config) {
    return indexRevision(file, current, records, map, config).matches;
  }

  const api = { indexRevision, mapScopes, noteScopes, categories, limits, collect, plan, line, quoteRange, validateBatch, validateFindings, rebase };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiScanCore = api;
})(typeof window === 'undefined' ? globalThis : window);
