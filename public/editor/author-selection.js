// @ts-check
'use strict';
(function (root) {
  const BLOCKS = 'p,li,td,th,pre,h2,h3,h4,[data-dita-source="note"],[data-dita-source="cmd"],[data-dita-source="dd"]';
  const PROTECTED = '.fn-ref,[data-dita-source="fn"],[data-dita-source="foreign"],[conref],.oxy-delete,.oxy-insert,.oxy-comment';
  /** @param {Node} node */
  const elementOf = node => node instanceof Element ? node : node.parentElement;
  // Compare authored attributes, not transient selection classes or DOM metadata.
  /** @param {Element} node */
  function attributes(node) {
    return JSON.stringify(Array.from(node.attributes).filter(a => !['id', 'class', 'style', 'contenteditable'].includes(a.name) && !a.name.startsWith('data-')).map(a => [a.name, a.value]).sort());
  }
  /** @param {Range} range @param {Element} container */
  function textParts(range, container) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT), parts = []; let node;
    while ((node = walker.nextNode())) {
      if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
      const start = range.startContainer === node ? range.startOffset : 0;
      const end = range.endContainer === node ? range.endOffset : node.length;
      if (end > start) parts.push({ node, start, end });
    }
    return parts;
  }
  /** @typedef {import('../data-contracts').DocumentState} FileState
   * @typedef {{surface:HTMLElement,file:FileState,range:Range,activePath:string,workspace:string,path:string}} Saved
   * @typedef {Saved & {current:string}} Target
   * @typedef {import('../data-contracts').AuthorPoint} Point
   * @typedef {import('../data-contracts').AuthorBookmark} Bookmark
   * @param {{state:Pick<import('../data-contracts').WorkspaceState,'mode'|'activePath'|'filesMap'>,
   * dom:{visualEditor:HTMLElement},api:{token:string},events:{on(name:string,handler:(path:string)=>void):void},
   * ditaCore:Pick<typeof DitaVisualCore,'updateCurrentFromVisual'>,tracking?:{active(file:FileState):boolean},
   * applyAuthorEdit(file:FileState,content:string,surface:HTMLElement,meta:import('../data-contracts').AuthorEditSelection):void}} A */
  function createController(A) {
    /** @type {Saved|null} */
    let remembered = null;
    let composing = false;
    /** @param {Node} node */
    const surfaceOf = node => /** @type {HTMLElement|null} */ (elementOf(node)?.closest('.map-topic-surface') ?? null) || A.dom.visualEditor;
    function remember() {
      if (A.state.mode !== 'visual' || composing || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      const selection = root.getSelection(); if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!A.dom.visualEditor.contains(range.endContainer)) return;
      remembered = null;
      if (!A.dom.visualEditor.contains(range.startContainer) || surfaceOf(range.startContainer) !== surfaceOf(range.endContainer)) return;
      const surface = surfaceOf(range.endContainer), path = surface.dataset.mapTopicPath || A.state.activePath;
      const file = A.state.filesMap.get(path); if (!file || /\.ditamap$/i.test(path)) return;
      remembered = { range: range.cloneRange(), surface, file, path, activePath: A.state.activePath, workspace: A.api.token };
    }
    /** @param {Saved|null} target */
    function connected(target) {
      return target && A.state.mode === 'visual' && target.activePath === A.state.activePath && target.workspace === A.api.token &&
        A.state.filesMap.get(target.path) === target.file && target.surface.isConnected &&
        target.surface.contains(target.range.startContainer) && target.surface.contains(target.range.endContainer);
    }
    function capture() {
      remember();
      if (composing || !remembered || !connected(remembered)) throw new Error('请先在编写模式的正文中放置光标或选择文字');
      if (remembered.surface.ditaSourceContent !== remembered.file.current) throw new Error('正文已变化，请重新打开此 Topic 后操作');
      return { ...remembered, range: remembered.range.cloneRange(), current: remembered.file.current };
    }
    /** @param {Target} target */
    function check(target) {
      if (!connected(target) || target.current !== target.file.current || target.surface.ditaSourceContent !== target.current) throw new Error('正文或编写位置已变化，请重新选择');
    }
    /** @param {Target} target @param {Map<Node,Node>} [copies] */
    function clone(target, copies) {
      check(target);
      /** @param {Node} node */
      function address(node) {
        const indexes = [];
        while (node !== target.surface) {
          const parent = node.parentNode;
          if (!parent) throw new Error('选区已离开正文，请重新选择');
          indexes.unshift(Array.prototype.indexOf.call(parent.childNodes, node));
          node = parent;
        }
        return indexes;
      }
      const copy = /** @type {HTMLElement} */ (target.surface.cloneNode(true));
      /** @param {Node} from @param {Node} to */
      function metadata(from, to) {
        copies?.set(from, to);
        if (from.ditaSourcePath !== undefined) to.ditaSourcePath = from.ditaSourcePath;
        Array.from(from.childNodes).forEach((child, i) => metadata(child, to.childNodes[i]));
      }
      metadata(target.surface, copy);
      /** @param {Node} node */
      const point = node => address(node).reduce((parent, index) => parent.childNodes[index], /** @type {Node} */ (copy));
      const range = document.createRange(); range.setStart(point(target.range.startContainer), target.range.startOffset); range.setEnd(point(target.range.endContainer), target.range.endOffset);
      return { copy, range };
    }
    /** @param {Node} node */
    function blockOf(node) { return elementOf(node)?.closest(BLOCKS); }
    /** @param {Range} range @param {Element} surface */
    function validateRange(range, surface, { selected = false, body = false, formatting = false } = {}) {
      const first = blockOf(range.startContainer), last = blockOf(range.endContainer);
      if (!first || first !== last || !surface.contains(first)) throw new Error('请在同一个段落、列表项或表格单元格中操作');
      if (body && !first.closest('[data-dita-body]')) throw new Error('请在正文中放置光标，不能在标题处插入');
      if (selected && range.collapsed) throw new Error('请先选中需要设置格式的文字');
      if (formatting && first.matches('pre')) throw new Error('代码块保留原有格式；请在普通正文中选择文字');
      if (elementOf(range.startContainer)?.closest(PROTECTED) || elementOf(range.endContainer)?.closest(PROTECTED) ||
          Array.from(first.querySelectorAll(PROTECTED)).some(node => range.intersectsNode(node))) throw new Error('选区包含注脚、引用内容或修订标记，请缩小选区后操作');
      return first;
    }
    /** @param {Range} range @param {Element} surface */
    function paragraphs(range, surface) {
      const first = blockOf(range.startContainer), last = blockOf(range.endContainer);
      if (!first?.matches('p[data-dita-source="p"]') || !last?.matches('p[data-dita-source="p"]') || !first.parentElement || first.parentNode !== last.parentNode || !surface.contains(first) || !first.closest('[data-dita-body]')) throw new Error('跨段落操作仅支持同一容器中的连续正文段落');
      const siblings = Array.from(first.parentElement.children), blocks = siblings.slice(siblings.indexOf(first), siblings.indexOf(last) + 1);
      if (!blocks.length || blocks.some(node => !node.matches('p[data-dita-source="p"]') || attributes(node) !== attributes(first))) throw new Error('这些段落的结构或适用条件不同，请分别编辑');
      if (elementOf(range.startContainer)?.closest(PROTECTED) || elementOf(range.endContainer)?.closest(PROTECTED) || Array.from(surface.querySelectorAll(PROTECTED)).some(node => range.intersectsNode(node))) throw new Error('选区包含注脚、引用内容或修订标记，请缩小选区后操作');
      return blocks;
    }
    /** @param {Range} range @param {Element} surface */
    function deleteRange(range, surface) {
      if (blockOf(range.startContainer) === blockOf(range.endContainer)) { const block = validateRange(range, surface); range.deleteContents(); return { block, range }; }
      const blocks = paragraphs(range, surface), first = blocks[0], last = blocks[blocks.length - 1], start = offset(first, range.startContainer, range.startOffset);
      const tail = range.cloneRange(); tail.setEnd(last, last.childNodes.length); tail.setStart(range.endContainer, range.endOffset);
      const remaining = tail.extractContents(), cut = range.cloneRange(); cut.setEnd(first, first.childNodes.length); cut.deleteContents();
      const caret = document.createRange(); caret.selectNodeContents(first); caret.collapse(false);
      // Retain an existing anchor on the surviving tail of the last paragraph.
      if (last.id && remaining.hasChildNodes()) { const phrase = document.createElement('span'); phrase.dataset.ditaSource = 'ph'; phrase.id = last.id; phrase.append(remaining); first.append(phrase); }
      else first.append(remaining);
      blocks.slice(1).forEach(node => node.remove());
      return { block: first, range: caret, start };
    }
    /** @param {{target:Target,copy:HTMLElement,range:Range}} ctx @param {string} value @param {Bookmark|null} [before] */
    function insertText(ctx, value, before) {
      const deleted = deleteRange(ctx.range, ctx.copy), node = document.createTextNode(value);
      deleted.range.insertNode(node);
      const caret = offset(deleted.block, node, node.length);
      commit(ctx.target, ctx.copy, deleted.block, caret, caret, before);
    }
    // IME beforeinput cannot reliably be cancelled. Inspect the original range
    // while its cells, conditions and protected inline nodes are still intact.
    /** @param {FileState} file @param {HTMLElement} surface */
    function prepareComposition(file, surface) {
      const range = activeRange();
      if (!range || !surface.contains(range.startContainer) || !surface.contains(range.endContainer)) {
        throw new Error('请在同一篇正文内输入');
      }
      if (blockOf(range.startContainer) === blockOf(range.endContainer)) {
        validateRange(range, surface);
        return null;
      }
      paragraphs(range, surface);
      // Snapshot only structural replacements. Native Chromium merges paragraphs
      // itself and can silently drop the ID of the surviving tail.
      const target = { range: range.cloneRange(), surface, file, path: file.path, current: file.current,
        activePath: A.state.activePath, workspace: A.api.token };
      const before = bookmark(surface, range), ctx = { target, ...clone(target) };
      return (/** @type {string} */ text) => insertText(ctx, text, before);
    }
    /** @param {Element} surface */
    function deduplicateIds(surface) {
      /** @type {Map<string,Element[]>} */
      const groups = new Map();
      for (const node of surface.querySelectorAll('[id]')) {
        const group = groups.get(node.id);
        if (group) group.push(node);
        else groups.set(node.id, [node]);
      }
      for (const nodes of groups.values()) {
        const original = nodes.find(node => node.ditaSourcePath !== undefined) || nodes[0];
        for (const node of nodes) if (node !== original && node.ditaSourcePath === undefined) node.removeAttribute('id');
      }
    }
    /** @param {Node} block @param {Node} node @param {number} offset */
    function offset(block, node, offset) { const range = document.createRange(); range.selectNodeContents(block); range.setEnd(node, offset); return range.toString().length; }
    function activeRange() {
      const selection = root.getSelection();
      return selection?.rangeCount ? selection.getRangeAt(0) : null;
    }
    /** @param {HTMLElement} surface @returns {Bookmark|null} */
    function bookmark(surface, range = activeRange()) {
      if (!range || !surface.contains(range.startContainer) || !surface.contains(range.endContainer)) return null;
      /** @param {Node} node @param {number} position */
      function point(node, position) {
        const block = blockOf(node) || surface;
        const previous = node.childNodes[position - 1], next = node.childNodes[position];
        const edgeNode = previous?.nodeType === 1 && previous.ditaSourcePath !== undefined ? previous : next?.nodeType === 1 && next.ditaSourcePath !== undefined ? next : null;
        return { block: block === surface ? null : block.ditaSourcePath, offset: offset(block, node, position), ...(edgeNode ? { edge: edgeNode.ditaSourcePath, after: edgeNode === previous } : {}) };
      }
      const selected = root.getSelection();
      return { start: point(range.startContainer, range.startOffset), end: point(range.endContainer, range.endOffset), backward: !range.collapsed && selected?.anchorNode === range.endContainer && selected.anchorOffset === range.endOffset,
        scrollTop: A.dom.visualEditor.scrollTop, scrollLeft: A.dom.visualEditor.scrollLeft };
    }
    /** @param {string|undefined} path @returns {Bookmark} */
    function afterNode(path) { return { start: { edge: path, after: true }, end: { edge: path, after: true } }; }
    /** @param {HTMLElement} surface @param {Bookmark|null} saved */
    function restore(surface, saved, { scroll = true } = {}) {
      if (!saved || !surface?.isConnected) return false;
      /** @param {string} path */
      const find = path => Array.from(surface.querySelectorAll('*')).find(node => node.ditaSourcePath === path);
      /** @param {Point} value @returns {[Node,number]|null} */
      function point(value) {
        if (value.edge !== undefined) { const edge = find(value.edge); if (edge?.parentNode) return [edge.parentNode, Array.from(edge.parentNode.childNodes).indexOf(edge) + (value.after ? 1 : 0)]; }
        const block = value.block == null ? surface : find(value.block); if (!block) return null;
        let remaining = value.offset || 0, node, last; const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        while ((node = walker.nextNode())) {
          if (!(node instanceof Text)) continue;
          last = node;
          if (remaining <= node.length) {
            const marker = node.parentElement?.closest('.fn-ref,[data-dita-source="fn"]');
            if (marker?.parentNode) return [marker.parentNode, Array.from(marker.parentNode.childNodes).indexOf(marker) + (remaining ? 1 : 0)];
            return [node, remaining];
          }
          remaining -= node.length;
        }
        return last ? [last, last.length] : [block, 0];
      }
      const start = point(saved.start), end = point(saved.end); if (!start || !end) return false;
      const range = document.createRange(); range.setStart(...start); range.setEnd(...end);
      surface.focus({ preventScroll: true }); const selected = root.getSelection(); if (!selected) return false; selected.removeAllRanges(); selected.addRange(range);
      if (saved.backward && selected.setBaseAndExtent) selected.setBaseAndExtent(...end, ...start);
      if (scroll && saved.scrollTop !== undefined) { A.dom.visualEditor.scrollTop = saved.scrollTop; A.dom.visualEditor.scrollLeft = saved.scrollLeft ?? 0; }
      else if (scroll) blockOf(range.endContainer)?.scrollIntoView({ block: 'nearest' });
      remember(); return true;
    }
    /** @param {Target} target */
    function restoreTarget(target) { check(target); const saved = bookmark(target.surface, target.range); return restore(target.surface, saved); }
    /** @param {HTMLElement} surface @param {string} path @param {number} start */
    function focus(surface, path, start, end = start) {
      restore(surface, { start: { block: path, offset: start }, end: { block: path, offset: end } }, { scroll: false });
      const block = Array.from(surface.querySelectorAll('*')).find(node => node.ditaSourcePath === path); block?.scrollIntoView({ block: 'nearest' });
    }
    /** @param {Target} target @param {HTMLElement} copy @param {Node|null} focusNode */
    function commit(target, copy, focusNode, start = 0, end = start, before = bookmark(target.surface, target.range)) {
      check(target);
      deduplicateIds(copy);
      const content = A.ditaCore.updateCurrentFromVisual(null, { visualEditor: copy }, target.current, A.tracking?.active(target.file));
      check(target);
      const path = focusNode?.ditaSourcePath;
      A.applyAuthorEdit(target.file, content, target.surface, { selectionBefore: before, selectionAfter: path === undefined ? null : { start: { block: path, offset: start }, end: { block: path, offset: end } } });
      if (path !== undefined) target.surface.querySelectorAll('*').forEach(node => { if (node.ditaSourcePath === path) node.scrollIntoView({ block: 'nearest' }); });
      return content;
    }
    /** @param {Target} target @param {HTMLElement} node */
    function insertInline(target, node, { collapse = false, wrap = false } = {}) {
      const { copy, range } = clone(target), block = validateRange(range, copy, { body: true });
      const element = elementOf(range.endContainer);
      if (block.matches('pre,h2,h3,h4') || element?.closest('[data-dita-source="xref"]') || Array.from(block.querySelectorAll('[data-dita-source="xref"]')).some(link => range.intersectsNode(link))) throw new Error('请在普通正文、列表或表格文字中插入，不能嵌套链接');
      let placed = node;
      if (wrap && !range.collapsed) {
        const parts = textParts(range, block), original = range.toString(), label = node.textContent;
        if (!parts.length) throw new Error('请选择正文文字作为链接');
        for (let i = parts.length - 1; i >= 0; i--) {
          const part = parts[i], text = part.node.data, fragment = document.createDocumentFragment();
          if (part.start) fragment.append(document.createTextNode(text.slice(0, part.start)));
          if (label === original || i === 0) {
            const link = /** @type {HTMLElement} */ (node.cloneNode(false)); link.textContent = label === original ? text.slice(part.start, part.end) : label; fragment.append(link); if (i === parts.length - 1 || label !== original) placed = link;
          }
          if (part.end < text.length) fragment.append(document.createTextNode(text.slice(part.end)));
          part.node.replaceWith(fragment);
        }
      } else { if (collapse) range.collapse(false); else range.deleteContents(); range.insertNode(node); }
      const content = A.ditaCore.updateCurrentFromVisual(null, { visualEditor: copy }, target.current); check(target);
      A.applyAuthorEdit(target.file, content, target.surface, { selectionBefore: bookmark(target.surface, target.range), selectionAfter: afterNode(placed.ditaSourcePath) });
      return content;
    }
    document.addEventListener('selectionchange', remember);
    A.dom.visualEditor.addEventListener('compositionstart', () => { composing = true; });
    A.dom.visualEditor.addEventListener('compositionend', () => { composing = false; remember(); });
    for (const event of ['workspace:willChange', 'file:opened']) A.events.on(event, () => { remembered = null; composing = false; });
    A.events.on('file:closed', path => { if (remembered?.path === path || remembered?.activePath === path) remembered = null; });
    return { capture, clone, check, commit, insertText, prepareComposition, insertInline, bookmark, restore, restoreTarget, afterNode, focus, offset, validateRange, paragraphs, deleteRange, attributes, blockOf, textParts, surfaceOf, connected, remember, BLOCKS, PROTECTED };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAuthorSelection = api;
})(typeof window === 'undefined' ? globalThis : window);
