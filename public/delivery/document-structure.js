// @ts-check
'use strict';
(function (root) {
  // Each projection lives only as long as its parsed publication DOM.
  // References to source elements preserve rich content, IDs and conditions.
  /** @param {Element} node @param {...string} names */
  function children(node, ...names) {
    return Array.from(node.childNodes).filter(/** @returns {child is Element} */ child =>
      child.nodeType === 1 && (!names.length || names.includes(/** @type {Element} */ (child).localName)));
  }
  const topics = new Set(['topic', 'concept', 'task', 'reference']);
  /** @param {Node | null} node */
  function topicId(node) {
    while (node?.nodeType === 1) {
      const element = /** @type {Element} */ (node);
      if (topics.has(element.localName)) return element.getAttribute('id') || '';
      node = node.parentNode;
    }
    return '';
  }
  /** @param {Element} node */
  function fragment(node) {
    const id = node.getAttribute('id');
    if (!id) return '';
    return topics.has(node.localName) ? id : topicId(node) + '/' + id;
  }
  /** @param {Element} node */
  function definitions(node) {
    return children(node, 'dlentry', 'plentry').map(entry => ({
      entry, parts: children(entry, 'dt', 'pt', 'dd', 'pd').map(part => ({
        node: part, term: part.localName === 'dt' || part.localName === 'pt'
      }))
    }));
  }

  /** @typedef {{node: Element | null, column:number, width:number, height:number}} Cell */
  /** @param {Element} node */
  function table(node) {
    const title = children(node, 'title')[0];
    const groups = children(node, 'tgroup');
    return { title, groups: (groups.length ? groups : [node]).map(groupLayout) };
  }
  /** @param {Element} group */
  function groupLayout(group) {
    /** @type {Map<string,number>} */
    const names = new Map();
    /** @type {Map<string,Element>} */
    const spans = new Map();
    /** @type {(Element|null)[]} */
    const specs = [];
    for (const spec of children(group, 'colspec')) {
      const index = Number(spec.getAttribute('colnum') || specs.length + 1) - 1;
      if (!Number.isInteger(index) || index < specs.length || index >= 1024) throw Error('表格列号无效');
      while (specs.length < index) specs.push(null);
      const name = spec.getAttribute('colname');
      if (name && names.has(name)) throw Error('表格列名重复：' + name);
      if (name) names.set(name, index);
      specs.push(spec);
    }
    for (const spec of children(group, 'spanspec')) {
      const name = spec.getAttribute('spanname');
      if (!name || spans.has(name)) throw Error('表格列跨度名称缺失或重复');
      spans.set(name, spec);
    }
    const declared = Number(group.getAttribute('cols') || 0);
    if (!Number.isInteger(declared) || declared < 0 || declared > 1024) throw Error('表格列数无效');
    let columns = Math.max(declared, specs.length);
    /** @type {number[]} */
    let occupied = [];
    /** @param {Element} row @param {number} index */
    function rowLayout(row, index) {
      /** @type {Cell[]} */
      const cells = [];
      let column = 0;
      for (const node of children(row, 'entry', 'stentry')) {
        while (occupied[column] > index) column++;
        const span = node.getAttribute('spanname'), spec = span ? spans.get(span) : node;
        if (!spec) throw Error('表格列跨度名称无效：' + span);
        const first = spec.getAttribute('namest'), last = spec.getAttribute('nameend');
        const name = first || node.getAttribute('colname');
        const start = name ? names.get(name) : column, end = last ? names.get(last) : start;
        const height = 1 + Number(node.getAttribute('morerows') || 0);
        if (!!first !== !!last || start == null || end == null || start < column || end < start ||
            !Number.isSafeInteger(height) || height < 1) throw Error('表格列跨度无效或单元格重叠');
        // Implicit gaps before named cells are real columns. Rowspans, on
        // the other hand, already occupy their columns in HTML.
        for (; column < start; column++) if (!(occupied[column] > index)) cells.push({ node: null, column, width: 1, height: 1 });
        for (; column <= end; column++) {
          if (occupied[column] > index) throw Error('表格合并单元格重叠');
          occupied[column] = index + height;
        }
        cells.push({ node, column: start, width: end - start + 1, height });
      }
      columns = Math.max(columns, column);
      return { node: row, cells };
    }
    const heads = children(group, 'thead'), bodies = children(group, 'tbody');
    const headers = (heads.length ? heads.flatMap(head => children(head, 'row')) : children(group, 'sthead')).map(rowLayout);
    occupied = [];
    const rows = (bodies.length ? bodies.flatMap(body => children(body, 'row')) : children(group, 'row', 'strow')).map(rowLayout);
    return { group, specs, columns, headers, rows, head: heads[0], body: bodies[0] };
  }
  const api = { children, topicId, fragment, definitions, table };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentStructure = api;
})(typeof window === 'undefined' ? globalThis : window);
