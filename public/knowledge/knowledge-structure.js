// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./knowledge-structure').StructureTree} Tree */
  /** @typedef {import('./knowledge-structure').StructureUnit} Unit */
  /** @typedef {Node|import('parse5').DefaultTreeAdapterTypes.Node} Source */
  /** @typedef {{cell:Tree, left:number}} Span */
  const SCHEMA = 1;
  /** @param {unknown} value */
  const prose = value => String(value || '').replace(/\s+/g, ' ').trim();
  // A deterministic content identity for invalidation, not an authenticity signature.
  /** @param {unknown} value */
  function fingerprint(value) {
    /** @param {Tree} node @returns {string} */
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    let a = 2166136261, b = 2654435769;
    for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 16777619); b = Math.imul(b ^ text.charCodeAt(i), 2246822519); }
    return text.length + '-' + (a >>> 0).toString(16) + '-' + (b >>> 0).toString(16);
  }
  /** @param {Source} node @param {{omitDeleted?:boolean}} [options] @returns {Tree} */
  function tree(node, { omitDeleted = false } = {}) {
    const dom = 'nodeType' in node;
    if (dom && node.nodeType === 3) return { name: '#text', value: node.nodeValue };
    if (!dom && 'value' in node && node.nodeName === '#text') return { name: '#text', value: node.value };
    const name = dom && 'localName' in node ? String(node.localName) : 'tagName' in node ? node.tagName : '#root';
    const attributes = dom && 'attributes' in node ? Array.from(/** @type {Element} */ (node).attributes) : 'attrs' in node ? node.attrs : [];
    const attrs = Object.fromEntries(attributes.map(attr => [attr.name, attr.value]));
    const result = { name, attrs, origin: node };
    if (omitDeleted && name === 'del' && hasClass(result, 'oxy-delete')) return { ...result, children: [] };
    const children = dom ? Array.from(node.childNodes) : 'childNodes' in node ? node.childNodes : [];
    return { ...result, children: children.map(child => tree(child, { omitDeleted })) };
  }
  /** @param {Tree} node @returns {string} */
  const rawText = node => node.name === '#text' ? node.value || '' : (node.children || []).map(rawText).join('');
  /** @param {Tree} node @param {string} name */
  const hasClass = (node, name) => (node.attrs?.class || '').split(/\s+/).includes(name);
  /** @param {Tree} node @param {(node:Tree)=>boolean} predicate @param {(node:Tree)=>boolean} [stop] */
  function descendants(node, predicate, stop = () => false) {
    /** @type {Tree[]} */
    const result = [];
    /** @param {Tree} current */
    function visit(current) { if (predicate(current)) result.push(current); if (!stop(current)) (current.children || []).forEach(visit); }
    visit(node); return result;
  }
  /** @param {Tree} node @returns {string} */
  function text(node, raw = false) {
    if (node.name === '#text') return node.value || '';
    if (['script', 'style', 'button', 'nav'].includes(node.name) || hasClass(node, 'fn-ref') || hasClass(node, 'footnote-backlink') || node.attrs?.['aria-hidden'] === 'true') return '';
    if (node.name === 'br') return '\n';
    if (node.name === 'img') return node.attrs?.alt || '';
    const value = (node.children || []).map(child => text(child, raw || node.name === 'pre')).join('');
    return !raw && /^(p|div|li|pre|dl|dt|dd|tr|td|th|h[2-6])$/.test(node.name) ? '\n' + value.trim() + '\n' : value;
  }
  /** @param {Tree} node */
  const clean = node => text(node).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  /** @param {Tree} node */
  function definitions(node) {
    /** @type {Map<string,string>} */
    const notes = new Map();
    for (const current of descendants(node, child => Boolean(child.attrs?.id))) {
      const content = current.children?.find(child => hasClass(child, 'footnote-content'));
      if (current.attrs?.id && content) notes.set(current.attrs.id, clean(content));
    }
    return notes;
  }
  /** @param {Tree} fragment @param {ReadonlyMap<string,string>} [noteMap] */
  function extract(fragment, noteMap = new Map(), chapterAnchor = '') {
    /** @type {Unit[]} */
    const units = [];
    /** @type {string[]} */
    const warnings = [];
    /** @type {Map<string, number>} */
    const occurrences = new Map();
    /** @type {string[]} */
    let section = [];
    /** @param {Tree} node */
    function notesFor(node) {
      const ids = [...new Set(descendants(node, current => hasClass(current, 'fn-ref')).flatMap(current => descendants(current, child => child.name === 'a')
        .map(link => (link.attrs?.href || '').replace(/^#/, ''))))];
      return ids.map(id => { const value = noteMap.get(id); if (value === undefined) throw Error('结构化分片缺少关联注脚：' + id); return { id, text: value }; });
    }
    /** @param {Tree} node @param {string} kind @param {string} [content] @param {string[]} [context] @param {Tree[]} [noteNodes] */
    function add(node, kind, content = clean(node), context = [], noteNodes = []) {
      if (!content.trim()) return;
      const notes = [...new Map([...notesFor(node), ...noteNodes.flatMap(notesFor)].map(note => [note.id, note])).values()], values = { kind, section: section.filter(Boolean), context: context.filter(Boolean), text: content, notes };
      const signature = fingerprint(values), duplicate = occurrences.get(signature) || 0; occurrences.set(signature, duplicate + 1);
      const id = 'b-' + signature + (duplicate ? '-' + duplicate : '');
      const origin = node.origin && 'setAttribute' in node.origin ? node.origin : null;
      const sourceAnchor = node.attrs?.id || (chapterAnchor && origin ? chapterAnchor + '--' + id : chapterAnchor);
      // This marker only enriches the sealed published DOM. Source DITA is untouched.
      if (sourceAnchor && origin && typeof origin.setAttribute === 'function') { origin.setAttribute('id', sourceAnchor); origin.setAttribute('data-kb-block', id); }
      units.push({ id, ...values, sourceAnchor, fingerprint: signature });
      if (units.length > 12000) throw Error('结构块超过 12000 个，请减少本次发布内容');
    }
    /** @param {Tree} node @param {string[]} inherited @param {Tree[]} [inheritedNotes] */
    function table(node, inherited, inheritedNotes = []) {
      const title = node.children?.find(child => child.name === 'caption');
      if (title) {
        inherited = [...inherited, prose(clean(title))];
        inheritedNotes = [...inheritedNotes, title];
        add(title, 'heading', clean(title), inherited.slice(0, -1), inheritedNotes);
      }
      /** @type {{node:Tree,head:boolean}[]} */
      const rows = [];
      /** @param {Tree} current */
      function collect(current, head = false) {
        if (current !== node && current.name === 'table') return;
        if (current.name === 'tr') { rows.push({ node: current, head }); return; }
        (current.children || []).forEach(child => collect(child, head || current.name === 'thead'));
      }
      collect(node);
      /** @type {Span[]} */
      let spans = [];
      /** @type {string[]} */
      let headers = [];
      /** @type {Tree[]} */
      let headerNodes = [];
      /** @type {Tree[]} */
      let labelNodes = [];
      /** @type {Tree[]} */
      let captionNodes = [];
      /** @type {{text:string,node:Tree}|null} */
      let parameter = null;
      let caption = '', labels = [...inherited];
      const headerWord = /^(?:参数(?:名)?|名称|类型|最大组数|组数|数量|说明|描述|取值|范围|默认值|单位|语法|响应|错误码|含义|值|结果|parameter|description|syntax|response|value|default|type|code|meaning|name|range|unit)$/i;
      for (const row of rows) {
        const grid = /** @type {Tree[]} */ ([]), next = /** @type {Span[]} */ ([]);
        for (const [column, span] of spans.entries()) if (span?.left > 0) { grid[column] = span.cell; if (span.left > 1) next[column] = { cell: span.cell, left: span.left - 1 }; }
        let column = 0;
        for (const cell of (row.node.children || []).filter(child => child.name === 'td' || child.name === 'th')) {
          while (grid[column]) column++;
          const width = Number(cell.attrs?.colspan || 1), height = Number(cell.attrs?.rowspan || 1);
          if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 128 || height > 2000 || column + width > 128) throw Error('表格跨度超出结构化分片支持范围');
          for (let offset = 0; offset < width; offset++) { if (grid[column + offset]) throw Error('表格合并单元格重叠，请核对原文'); grid[column + offset] = cell; if (height > 1) next[column + offset] = { cell, left: height - 1 }; }
          column += width;
        }
        spans = next;
        const cells = [...new Set(grid.filter(Boolean))], values = cells.map(cell => prose(clean(cell)));
        if (row.head || cells.length > 1 && cells.every(cell => cell.name === 'th') || cells.length > 1 && values.every(value => headerWord.test(value))) {
          parameter = null; headerNodes.push(...cells);
          headers = grid.map((cell, i) => [...new Set([headers[i], cell && prose(clean(cell))].filter(Boolean))].join(' / ')); continue;
        }
        if (cells.length === 1) {
          const cell = cells[0], value = values[0];
          const heading = /^(?:AT\+[\w+.-]+|命令描述|参数描述|语法|响应|示例|注意事项|command description|parameters?|syntax|responses?|examples?)$/i.test(value);
          if (heading) {
            if (/^AT\+/i.test(value)) { caption = value; captionNodes = [row.node]; }
            parameter = null; labels = [...inherited, caption, value === caption ? '' : value].filter(Boolean); labelNodes = [...captionNodes, row.node]; headers = []; headerNodes = []; add(row.node, 'heading', value, inherited, inheritedNotes); continue;
          }
          // A full-width DITA cell often contains all parameter definitions as p/dl.
          const parameterName = /^<[a-z_][a-z0-9_]*>/i.test(value);
          const enumeration = descendants(cell, child => ['dl', 'ul', 'ol', 'pre'].includes(child.name)).length > 0;
          if (!parameterName && enumeration && parameter) {
            add(cell, 'table-row', clean(cell), [...labels, '参数定义：' + parameter.text], [...inheritedNotes, ...headerNodes, ...labelNodes, parameter.node]); continue;
          }
          if (parameterName) {
            const first = descendants(cell, child => child.name === 'p')[0], children = cell.children || [];
            const boundary = children.findIndex(child => ['dl', 'ul', 'ol', 'pre'].includes(child.name));
            const definition = first && /^<[a-z_][a-z0-9_]*>/i.test(prose(clean(first))) ? prose(clean(first)) : prose(clean({ name: '#root', children: children.slice(0, boundary < 0 ? children.length : boundary) }));
            parameter = { text: definition, node: cell };
            if (!descendants(cell, child => child.name === 'p').length) { add(cell, 'table-row', clean(cell), [...labels, '参数定义：' + definition], [...inheritedNotes, ...headerNodes, ...labelNodes]); continue; }
          } else parameter = null;
          const children = cell.children || [], intro = (/** @type {Tree} */ child) => child.name === 'p' && /^<[a-z_][a-z0-9_]*>/i.test(prose(clean(child)));
          const parameters = children.map((child, i) => intro(child) ? i : -1).filter(i => i >= 0);
          const context = [...labels, ...headers.filter(Boolean)], attached = [...inheritedNotes, ...headerNodes, ...labelNodes];
          if (parameters.length) {
            const prefix = children.slice(0, parameters[0]), shared = prose(clean({ name: '#root', children: prefix }));
            if (shared) walk({ name: '#root', children: prefix }, context, 'table-row', attached);
            parameters.forEach((start, i) => {
              const definition = children[start], group = { ...cell, attrs: definition.attrs || {}, origin: definition.origin, children: children.slice(start, parameters[i + 1] ?? children.length) };
              // Enumeration lists and examples belong to their parameter, not to
              // an isolated zero/one value. Repeat the definition on long splits.
              parameter = { text: prose(clean(definition)), node: group };
              add(group, 'table-row', clean(group), [...context, ...(shared ? ['共同说明：' + shared] : []), '参数定义：' + prose(clean(definition))], [...attached, { name: '#root', children: prefix }]);
            });
            continue;
          }
          const blocks = children.filter(child => ['p', 'pre', 'div', 'dl', 'ul', 'ol'].includes(child.name));
          if (blocks.length) { walk(cell, context, 'table-row', attached); continue; }
        }
        const lines = [], seen = new Set();
        // Older HTML may have dropped an empty cell. Its position cannot be inferred.
        const aligned = grid.length === headers.length && Object.keys(grid).length === grid.length;
        for (const [i, cell] of grid.entries()) if (cell && !seen.has(cell)) { seen.add(cell); const value = clean(cell); if (value) lines.push((aligned && headers[i] ? headers[i] + '：' : '') + value); }
        const notes = cells.flatMap(notesFor), synthetic = { ...row.node, children: cells };
        // Inherited rowspan content contributes both its label and any referenced note.
        const key = cells[0] && prose(clean(cells[0]));
        const rowContext = key && key.length <= 160 && cells.length > 1 ? [...labels, '行标识：' + key] : labels;
        add(synthetic, 'table-row', lines.join('\n'), rowContext, [...inheritedNotes, ...headerNodes, ...labelNodes]);
        if (notes.length && !units.at(-1)?.notes.length) throw Error('表格注脚关联失败');
      }
    }
    /** @param {Tree} node @param {string[]} [context] @param {string} [inheritedKind] @param {Tree[]} [noteNodes] */
    function walk(node, context = [], inheritedKind = '', noteNodes = []) {
      if (!node || node.name === '#text' || ['script', 'style', 'nav', 'button'].includes(node.name) || hasClass(node, 'export-footnotes')) return;
      if (/^h[2-6]$/.test(node.name)) { const depth = node.attrs?.id === chapterAnchor ? -1 : Math.max(0, Number(node.name[1]) - 2); if (depth >= 0) { section = section.slice(0, depth); section[depth] = prose(clean(node)); } add(node, 'heading', prose(clean(node)), context, noteNodes); return; }
      if (node.name === 'table') { table(node, context, noteNodes); return; }
      if (node.name === 'pre') { add(node, 'code', text(node, true).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, ''), context, noteNodes); return; }
      if (node.name === 'dl') {
        let terms = /** @type {Tree[]} */ ([]), described = false;
        for (const child of descendants(node, current => current.name === 'dt' || current.name === 'dd', current => current !== node && current.name === 'dl')) {
          if (child.name === 'dt') {
            if (described) terms = [];
            terms.push(child); described = false;
          } else {
            const group = [...terms, child];
            add({ ...child, children: group }, inheritedKind || 'definition', group.map(clean).filter(Boolean).join('\n'), context, noteNodes);
            described = true;
          }
        }
        return;
      }
      if (node.name === 'ol' || node.name === 'ul') {
        let i = 0;
        for (const child of (node.children || []).filter(current => current.name === 'li')) add(child, node.name === 'ol' ? 'step' : inheritedKind || 'list-item', (node.name === 'ol' ? '步骤 ' + (++i) + '：' : '') + clean(child), context, noteNodes);
        return;
      }
      if (hasClass(node, 'dita-note')) { add(node, 'note', clean(node), context, noteNodes); return; }
      if (node.name === 'p' || node.name === 'figcaption' || node.name === 'figure' || node.name === 'img') { add(node, inheritedKind || (node.name === 'figure' || node.name === 'img' ? 'figure' : 'paragraph'), clean(node), context, noteNodes); return; }
      const savedSection = [...section];
      let inline = /** @type {Tree[]} */ ([]);
      const flush = () => { if (inline.length) { add({ name: '#root', children: inline }, inheritedKind || 'paragraph', clean({ name: '#root', children: inline }), context, noteNodes); inline = []; } };
      for (const child of node.children || []) {
        if (/^(?:h[2-6]|table|pre|dl|ol|ul|p|div|section|figure|figcaption)$/.test(child.name)) { flush(); walk(child, context, inheritedKind, noteNodes); }
        else inline.push(child);
      }
      flush();
      if (node.name === 'section') section = savedSection;
    }
    walk(fragment);
    return { units, warnings };
  }
  /** @param {string} title @param {string} value @param {readonly Unit[]} units @param {readonly string[]} [warnings] @returns {import('./knowledge-structure').KnowledgeStructure} */
  function seal(title, value, units, warnings = []) { return { schema: SCHEMA, source: fingerprint(title + '\n' + prose(value)), units, warnings }; }
  /** @param {{title:string,text:string,structure?:unknown}} record */
  function validate(record) {
    // The offline reader embeds validate.toString() without the module scope.
    /** @param {unknown} value @param {{title:string,text:string}} record
     * @returns {value is import('./knowledge-structure').KnowledgeStructure} */
    function validStructure(value, record) {
      if (!value || typeof value !== 'object' || !('schema' in value && 'source' in value && 'units' in value && 'warnings' in value) ||
          value.schema !== SCHEMA || value.source !== fingerprint(record.title + '\n' + prose(record.text)) || !Array.isArray(value.units) || value.units.length > 12000 || !Array.isArray(value.warnings) || value.warnings.some(warning => typeof warning !== 'string')) throw Error('章节结构与正文不一致，请重新发布：' + record.title);
      const ids = new Set();
      for (const unit of value.units) {
        if (!unit || typeof unit.id !== 'string' || ids.has(unit.id) || typeof unit.kind !== 'string' || typeof unit.text !== 'string' || !Array.isArray(unit.section) || !Array.isArray(unit.context) || [...unit.section, ...unit.context].some(item => typeof item !== 'string') || !Array.isArray(unit.notes) || unit.notes.some((/** @type {import('./knowledge-structure').StructureNote} */ note) => !note || typeof note.id !== 'string' || typeof note.text !== 'string') || typeof unit.sourceAnchor !== 'string' || unit.fingerprint !== fingerprint({ kind: unit.kind, section: unit.section, context: unit.context, text: unit.text, notes: unit.notes })) throw Error('章节结构块无效，请重新发布：' + record.title);
        ids.add(unit.id);
      }
      return true;
    }
    const value = record.structure;
    return value != null && validStructure(value, record) ? value : null;
  }
  /** @satisfies {typeof import('./knowledge-structure')} */
  const api = { SCHEMA, prose, fingerprint, tree, rawText, definitions, extract, seal, validate };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeStructure = api;
})(typeof window === 'undefined' ? globalThis : window);
