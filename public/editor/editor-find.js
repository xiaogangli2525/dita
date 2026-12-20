// @ts-check
'use strict';
(function (root) {
  /** @param {string} query @param {boolean} sensitive */
  function literal(query, sensitive) {
    return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), sensitive ? 'g' : 'gi');
  }

  /** @typedef {{node:Text,start:number,end:number}} Part
   * @typedef {{block:Element,nodes:Part[],text:string}} Group
   * @param {HTMLElement} surface @param {string} query @param {boolean} sensitive
   * @param {{blockOf(node:Text):Element|null|undefined,PROTECTED:string}} selection */
  function collectMatches(surface, query, sensitive, selection) {
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
    /** @type {{range:Range,parts:Part[],block:Element,text:string}[]} */
    const matches = [];
    if (!query) return { matches, truncated: false };
    const regex = literal(query, sensitive);
    /** @type {Group|null} */
    let group = null;
    // Scan a block at a time. Both hits and text nodes are ordered, so the cursor
    // never needs to rescan the prefix of a heavily formatted paragraph.
    /** @param {Group} block */
    function append(block) {
      let cursor = 0;
      for (const hit of block.text.matchAll(regex)) {
        if (matches.length === 2000) return false;
        const start = hit.index, end = start + hit[0].length, parts = [];
        while (cursor < block.nodes.length && block.nodes[cursor].end <= start) cursor++;
        for (let i = cursor; i < block.nodes.length && block.nodes[i].start < end; i++) {
          const part = block.nodes[i];
          parts.push({ node: part.node, start: Math.max(0, start - part.start), end: Math.min(part.node.length, end - part.start) });
        }
        const range = document.createRange(), last = parts[parts.length - 1];
        range.setStart(parts[0].node, parts[0].start); range.setEnd(last.node, last.end);
        matches.push({ range, parts, block: block.block, text: hit[0] });
      }
      return true;
    }
    let node;
    while ((node = walker.nextNode())) {
      if (!(node instanceof Text) || !node.length) continue;
      const block = node.parentElement?.closest(selection.PROTECTED) ? null : selection.blockOf(node);
      if (group && group.block !== block) {
        if (!append(group)) return { matches, truncated: true };
        group = null;
      }
      if (!block) continue;
      group ??= { block, text: '', nodes: [] };
      group.nodes.push({ node, start: group.text.length, end: group.text.length + node.length });
      group.text += node.data;
    }
    return { matches, truncated: !!group && !append(group) };
  }

  // Textarea offsets count CRLF as one character. Keep the original line endings on disk.
  /** @param {HTMLTextAreaElement} editor @param {string} source */
  function sourceRange(editor, source) {
    if (source.replace(/\r\n?/g, '\n') !== editor.value) throw Error('源码已变化，请重新打开后再编辑');
    let offset = 0, position = 0;
    /** @param {number} end */
    function advance(end) {
      while (position < end) {
        if (source[offset] === '\r' && source[offset + 1] === '\n') offset++;
        offset++; position++;
      }
      return offset;
    }
    return { start: advance(editor.selectionStart), end: advance(editor.selectionEnd) };
  }

  /** @param {{state:Pick<import('../data-contracts').WorkspaceState,'filesMap'|'activePath'>,
   * dom:{editor:HTMLTextAreaElement,editFindInput:HTMLInputElement,editFindCase:HTMLInputElement,editReplaceInput:HTMLInputElement,
   * editFindMeta:HTMLElement,editSearchPanel:HTMLElement},setStatus(message:string):void,
   * setFileContent(file:import('../data-contracts').DocumentState,content:string):void}} options */
  function createSourceFind({ state, dom, setStatus, setFileContent }) {
    const { editor, editFindInput: input, editFindMeta: meta } = dom;
    function open() {
      dom.editSearchPanel.hidden = false;
      const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
      if (!input.value && selected) input.value = selected;
      input.focus(); input.select();
    }
    function move(backward = false) {
      const query = input.value;
      if (!query) { meta.textContent = '请输入查找内容'; return; }
      const from = backward ? editor.selectionStart : editor.selectionEnd;
      let index = -1, first = -1, last = -1, number = 0, total = 0;
      // Case folding can change the string length. Use offsets in the original textarea.
      const expression = literal(query, dom.editFindCase.checked);
      const text = editor.value;
      let hit;
      while ((hit = expression.exec(text))) {
        if (!total) first = hit.index;
        total++; last = hit.index;
        if (backward ? expression.lastIndex <= from : index < 0 && hit.index >= from) {
          index = hit.index; number = total;
        }
      }
      if (!total) { meta.textContent = '未找到'; setStatus('未找到“' + query + '”'); return; }
      const wrapped = index < 0;
      if (wrapped) { index = backward ? last : first; number = backward ? total : 1; }
      editor.focus(); editor.setSelectionRange(index, index + query.length);
      meta.textContent = (wrapped ? backward ? '已从末尾查找 · ' : '已从头查找 · ' : '') + number + '/' + total;
      setStatus('找到“' + query + '”');
    }
    function replace(all = false) {
      const file = state.filesMap.get(state.activePath), query = input.value;
      if (!file || !query) { meta.textContent = '请输入查找内容'; return; }
      const replacement = dom.editReplaceInput.value, expression = literal(query, dom.editFindCase.checked);
      const source = file.current;
      const range = sourceRange(editor, source);
      if (all) {
        let count = 0;
        const next = source.replace(expression, () => { count++; return replacement; });
        if (!count) { meta.textContent = '未找到'; setStatus('未找到“' + query + '”'); return; }
        setFileContent(file, next); editor.focus();
        meta.textContent = '已替换 ' + count + ' 处'; setStatus('已替换 ' + count + ' 处匹配');
        return;
      }
      const start = editor.selectionStart, end = editor.selectionEnd;
      if (end - start !== query.length || !expression.test(editor.value.slice(start, end))) return move();
      setFileContent(file, source.slice(0, range.start) + replacement + source.slice(range.end));
      editor.focus(); editor.setSelectionRange(start, start + replacement.length);
      move();
    }
    return { open, move, replace };
  }
  const api = { sourceRange, collectMatches, createSourceFind };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaEditorFind = api;
})(typeof window === 'undefined' ? globalThis : window);
