// @ts-check
'use strict';
(function (root) {
  // All inspector commands start from the acknowledged rendered source and
  // commit through the same validated history boundary as selection tools.
  /** @typedef {import('../data-contracts').XmlSourceElement} XmlElement
   * @param {{state:Pick<import('../data-contracts').WorkspaceState,'activePath'|'mode'|'filesMap'>, dom:{visualEditor:HTMLElement},
   * core:Pick<typeof DitaVisualCore,'parseXml'>,selection:Pick<ReturnType<typeof DitaAuthorSelection.createController>,'PROTECTED'|'bookmark'|'afterNode'>,
   * apply(file:import('../data-contracts').DocumentState,content:string,surface:HTMLElement,meta:import('../data-contracts').AuthorEditSelection):void,
   * validate(content:string):void}} options */
  function createController({ state, dom, core, selection, apply, validate }) {
    /** @param {Element} node */
    const elements = node => Array.from(node.children || []);
    /** @param {Element} node @param {string} path */
    const at = (node, path) => path === '' ? node : String(path).split('/').reduce((parent, i) => elements(parent)[Number(i)], node);
    /** @param {XmlElement} node @param {string} path */
    const spanAt = (node, path) => path === '' ? node : String(path).split('/').reduce((parent, i) => parent.children.filter(child => child.kind === 'element')[Number(i)], node);
    /** @param {Element} element */
    function capture(element) {
      const surface = /** @type {HTMLElement|null} */ (element.closest('.map-topic-surface')) || dom.visualEditor, path = surface.dataset.mapTopicPath || state.activePath;
      const file = state.filesMap.get(path);
      if (state.mode !== 'visual' || !file || !surface.contains(element) || element.ditaSourcePath === undefined || surface.ditaSourceContent !== file.current) throw new Error('正文或选中元素已变化，请重新选择');
      if (element.closest(selection.PROTECTED)) throw new Error('引用内容、注脚或修订标记请使用对应编辑工具');
      const xmlPath = element.ditaSourcePath, document = core.parseXml(file.current), node = at(document.documentElement, xmlPath);
      return { file, surface, element, node, document, xmlPath, current: file.current, activePath: state.activePath, before: selection.bookmark(surface) };
    }
    /** @param {ReturnType<typeof capture>} target @param {string} path @param {string} replacement @param {import('../data-contracts').AuthorBookmark|null} [after] @param {XmlElement} [xml] */
    function commit(target, path, replacement, after, xml) {
      if (state.activePath !== target.activePath || state.filesMap.get(target.file.path) !== target.file || target.file.current !== target.current || target.surface.ditaSourceContent !== target.current || !target.element.isConnected) throw new Error('正文已变化，请重新选择元素');
      const span = spanAt(xml || root.DitaXmlSource.inspectSource(target.current), path), end = span.close?.end ?? span.end;
      const content = target.current.slice(0, span.start) + replacement + target.current.slice(end);
      validate(content);
      apply(target.file, content, target.surface, { selectionBefore: target.before, selectionAfter: after || target.before });
    }
    /** @param {Element} node */
    function serialize(node) { return new XMLSerializer().serializeToString(node); }
    /** @param {ReturnType<typeof capture>} target @param {Element} node */
    function replace(target, node) { commit(target, target.xmlPath, serialize(node), selection.afterNode(target.xmlPath)); }
    /** @param {ReturnType<typeof capture>} target @param {string} name @param {string} value */
    function attribute(target, name, value) {
      if (!/^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/.test(name) || /^(?:xmlns(?::|$)|data-|on)/i.test(name)) throw new Error('属性名无效或由编辑器保留');
      const span = spanAt(root.DitaXmlSource.inspectSource(target.current), target.xmlPath);
      const opening = /** @type {Element} */ (target.node.cloneNode(false)); opening.setAttribute(name, value);
      // Patch the opening tag only; preserve all text, comments and child XML.
      let open = serialize(opening);
      if (span.close) open = open.replace(/\/>$/, '>');
      const replacement = open + (span.close ? target.current.slice(span.end, span.close.end) : '');
      commit(target, target.xmlPath, replacement);
    }
    /** @param {ReturnType<typeof capture>} target @param {Parameters<typeof DitaTableCore.apply>[2]|'unlink'|'delete'|'remove'} action @param {string} [value] */
    function context(target, action, value) {
      let node = target.node;
      const table = node.closest('table');
      if (action === 'unlink') {
        if (node.localName !== 'xref' || node.getAttribute('type') === 'fn') throw new Error('请先选择普通链接');
        const span = spanAt(root.DitaXmlSource.inspectSource(target.current), target.xmlPath), phrase = target.document.createElement('ph');
        for (const attr of node.attributes) if (!['href', 'keyref', 'scope', 'format', 'type', 'query', 'reftitle'].includes(attr.name)) phrase.setAttribute(attr.name, attr.value);
        const opening = serialize(phrase).replace(/\/>$/, '>');
        commit(target, target.xmlPath, opening + (span.close ? target.current.slice(span.end, span.close.start) : '') + '</ph>'); return;
      }
      if (action === 'delete' && table) node = table;
      if (action === 'delete' || action === 'remove') {
        if (['title', 'body', 'conbody', 'taskbody', 'refbody'].includes(node.localName)) throw new Error('此结构不能直接删除');
        commit(target, corePath(node), '', null); return;
      }
      if (/^(row-|col-)|^(header|width)$/.test(action)) {
        const entry = node.closest('entry');
        if (!table || !entry) throw new Error('请先选择表格单元格');
        const path = corePath(table); root.DitaTableCore.apply(table, entry, action, value);
        const cell = node.closest('entry'), after = cell ? { start: { block: corePath(cell), offset: 0 }, end: { block: corePath(cell), offset: 0 } } : null;
        commit(target, path, serialize(table), after); return;
      }
      throw new Error('不支持的内容操作，请使用正文插入工具');
    }
    /** @param {Element} node */
    function corePath(node) { const parts = []; while (node.parentElement) { parts.unshift(elements(node.parentElement).indexOf(node)); node = node.parentElement; } return parts.join('/'); }
    // Patch only colwidth values. Serializing the table would rewrite entities,
    // line endings, comments and authoring markup unrelated to this gesture.
    /** @param {string} opening @param {string} width */
    function patchWidth(opening, width) {
      for (const match of opening.matchAll(/\s+([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
        if (match[1] !== 'colwidth') continue;
        const start = match.index + match[0].length - match[2].length;
        return opening.slice(0,start+1) + width + opening.slice(start+match[2].length-1);
      }
      return opening.replace(/\/?>$/, end => ' colwidth="' + width + '"' + end);
    }
    /** @param {HTMLTableCellElement} cell */
    function planColumns(cell) {
      const target = capture(cell), table = target.node.closest('table');
      if (!table || target.node.localName !== 'entry') throw Error('请重新选择表格单元格');
      const {group, index, specs, count, widths} = root.DitaTableCore.columnPair(table,target.node);
      if (cell.cellIndex !== index || cell.parentElement?.children.length !== count) throw Error('表格显示与源文件不一致，请重新打开');
      /** @param {number} ratio */
      function resize(ratio) {
        const pair = widths(ratio), source = target.current;
        const xml = root.DitaXmlSource.inspectSource(source);
        const span = spanAt(xml,corePath(group));
        if (!span.close) throw Error('表格缺少正文');
        const parts = source.slice(span.start,span.close.end);
        let next = parts;
        if (specs.length) {
          for (const offset of [1,0]) {
            const spec = spanAt(xml,corePath(specs[index+offset]));
            const start = spec.start - span.start, end = spec.end - span.start;
            next = next.slice(0,start) + patchWidth(parts.slice(start,end),pair[offset]) + next.slice(end);
          }
        } else {
          const section = elements(group).find(node => ['thead','tbody'].includes(node.localName));
          if (!section) throw Error('请检查表格行分组');
          const start = spanAt(xml,corePath(section)).start - span.start;
          let added = '';
          for (let i=0; i<count; i++) {
            const spec = target.document.createElement('colspec');
            spec.setAttribute('colname','c' + (i+1));
            spec.setAttribute('colwidth',pair[i-index] || '1*');
            group.insertBefore(spec,section);
            added += serialize(spec);
          }
          next = parts.slice(0,start) + added + parts.slice(start);
        }
        const path = corePath(target.node);
        const after = specs.length && target.before ? target.before :
          {start:{block:path,offset:0},end:{block:path,offset:0},scrollTop:dom.visualEditor.scrollTop,scrollLeft:dom.visualEditor.scrollLeft};
        commit(target,corePath(group),next,after,xml);
        return Array.from(target.surface.querySelectorAll('td,th')).find(node => node.ditaSourcePath === path);
      }
      return {widths,resize};
    }
    return { capture, attribute, context, replace, planColumns };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAuthorCommands = api;
})(typeof window === 'undefined' ? globalThis : window);
