// @ts-check
'use strict';
(function (root) {
  // Own structural keystrokes before the browser mutates contenteditable HTML.
  // Every mutation is made on a detached copy and committed as one undo step.
  /** @typedef {ReturnType<typeof DitaAuthorSelection.createController>} SelectionService
   * @typedef {import('../data-contracts').DocumentState} FileState
   * @typedef {{target:ReturnType<SelectionService['capture']>,copy:HTMLElement,range:Range}} Context
   * @param {{authorSelection:SelectionService,dom:{visualEditor:HTMLElement},
   * state:Pick<import('../data-contracts').WorkspaceState,'mode'>,
   * events:{on(name:string,handler:(file:FileState)=>void):void},
   * authorCommands:Pick<ReturnType<typeof DitaAuthorCommands.createController>,'capture'>,
   * setStatus(text:string,error:boolean):void,toast(text:string,kind:string):void}} A */
  function createController(A) {
    const selection = A.authorSelection, host = A.dom.visualEditor;
    /** @param {Node} node */
    function element(node) {
      if (node instanceof Element) return node;
      if (!node.parentElement) throw new Error('选区已离开正文，请重新选择');
      return node.parentElement;
    }
    /** @param {Element} node */
    const tag = node => node?.getAttribute('data-dita-source') || node?.localName;
    /** @param {string} name */
    const fresh = (name, html = name) => { const node = document.createElement(html); node.dataset.ditaSource = name; return node; };
    let composing = false, escapeTab = false;
    /** @param {unknown} error */
    function fail(error) { const message = error instanceof Error ? error.message : String(error); A.setStatus(message, true); A.toast(message, 'error'); }
    /** @param {()=>unknown} action */
    function run(action) { try { return action(); } catch (error) { fail(error); } }
    function context() { const target = selection.capture(), cloned = selection.clone(target); return { target, ...cloned }; }
    /** @param {Context} ctx @param {Node|null} node */
    function commit(ctx, node, start = 0, end = start) { selection.commit(ctx.target, ctx.copy, node, start, end); }
    /** @param {Context} ctx @param {string} value */
    function insertText(ctx, value) {
      const deleted = selection.deleteRange(ctx.range, ctx.copy), node = document.createTextNode(value);
      deleted.range.insertNode(node);
      commit(ctx, deleted.block, selection.offset(deleted.block, node, node.length));
    }
    /** @param {Element} node */
    function duplicate(node) { const copy = /** @type {Element} */ (node.cloneNode(false)); copy.removeAttribute('id'); copy.classList.remove('author-selected'); return copy; }
    /** @param {Element} from @param {Element} into */
    function inherit(from, into) {
      for (const attr of from.attributes) {
        if (['id', 'class', 'style', 'contenteditable'].includes(attr.name) || attr.name.startsWith('data-')) continue;
        if (!['product', 'platform', 'audience', 'otherprops', 'props', 'rev', 'xml:lang', 'outputclass', 'importance', 'translate', 'dir', 'xml:space', 'deliveryTarget', 'base'].includes(attr.name)) continue;
        if (into.hasAttribute(attr.name) && into.getAttribute(attr.name) !== attr.value) throw new Error('适用条件或属性不同，无法直接调整层级');
        into.setAttribute(attr.name, attr.value);
      }
    }
    /** @param {Context} ctx @param {Element} block */
    function split(ctx, block) {
      const range = ctx.range;
      range.deleteContents();
      const tail = range.cloneRange(); tail.setEnd(block, block.childNodes.length);
      const next = duplicate(block); next.append(tail.extractContents()); block.after(next);
      commit(ctx, next);
    }
    /** @param {Context} ctx @param {Element} item @returns {void} */
    function exitList(ctx, item) {
      const list = item.parentElement;
      if (!list) throw new Error('请在普通列表项中操作');
      if (list.parentElement?.matches('li')) return indent(ctx, item, true);
      const paragraph = fresh('p'); inherit(list, paragraph); inherit(item, paragraph);
      if (item.id) paragraph.id = item.id;
      const trailing = duplicate(list);
      while (item.nextSibling) trailing.append(item.nextSibling);
      list.after(paragraph); if (trailing.children.length) paragraph.after(trailing);
      item.remove(); if (!list.children.length) list.remove();
      commit(ctx, paragraph);
    }
    /** @param {Context} ctx */
    function enter(ctx) {
      const block = selection.validateRange(ctx.range, ctx.copy), name = tag(block);
      if (block.matches('h2,h3,h4') || name === 'shortdesc') {
        const top = block.matches('h2') || name === 'shortdesc' && block.parentElement === ctx.copy;
        const container = top ? ctx.copy.querySelector('[data-dita-body]') : block.parentElement;
        if (!container) throw new Error('找不到正文容器，请检查主题结构');
        if (container.closest('[data-dita-source="table"]')) throw new Error('表格标题请保持单行；在单元格中继续编写');
        let paragraph = top ? container.firstElementChild : block.nextElementSibling;
        if (!paragraph?.matches('p[data-dita-source="p"]')) { paragraph = fresh('p'); if (top) container.prepend(paragraph); else block.after(paragraph); }
        paragraph.removeAttribute('data-dita-placeholder');
        commit(ctx, paragraph); return;
      }
      if (name === 'codeblock' || block.matches('pre')) {
        const start = selection.offset(block, ctx.range.startContainer, ctx.range.startOffset), prefix = block.textContent.slice(0, start), indent = prefix.slice(prefix.lastIndexOf('\n') + 1).match(/^[\t ]*/)?.[0] ?? '';
        insertText(ctx, '\n' + indent); return;
      }
      const item = element(ctx.range.startContainer).closest('li');
      if (item && tag(item) === 'li') {
        if (!item.textContent.trim() && !item.querySelector('img,ul,ol,table,' + selection.PROTECTED)) return exitList(ctx, item);
        split(ctx, item); return;
      }
      if (['p', 'note', 'entry', 'dd', 'cmd'].includes(name)) {
        if (name === 'p') return split(ctx, block);
        // Containers keep their identity; new paragraphs stay inside the entry,
        // note or command instead of becoming sibling table cells or notes.
        ctx.range.deleteContents();
        const tail = ctx.range.cloneRange(); tail.setEnd(block, block.childNodes.length);
        const next = fresh('p'); next.append(tail.extractContents()); block.append(next); commit(ctx, next); return;
      }
      throw new Error('此处请使用正文插入工具创建新段落');
    }
    /** @param {Context} ctx @param {boolean} backward */
    function boundary(ctx, backward) {
      const block = selection.validateRange(ctx.range, ctx.copy);
      const position = selection.offset(block, ctx.range.startContainer, ctx.range.startOffset);
      if (position !== (backward ? 0 : block.textContent.length)) return false;
      const other = backward ? block.previousElementSibling : block.nextElementSibling;
      if (!other || tag(other) !== tag(block) || !['p', 'li'].includes(tag(block))) throw new Error('此处是结构边界，请使用段落或表格工具调整');
      if (selection.attributes(other) !== selection.attributes(block)) throw new Error('段落的适用条件或属性不同，不能直接合并');
      const first = backward ? other : block, last = backward ? block : other, offset = first.textContent.length;
      if (first.querySelector(selection.PROTECTED) || last.querySelector(selection.PROTECTED)) throw new Error('段落包含注脚、引用或修订，请使用对应工具调整');
      if (last.id) { const phrase = fresh('ph', 'span'); phrase.id = last.id; first.append(phrase); }
      first.append(...last.childNodes);
      last.remove(); commit(ctx, first, offset); return true;
    }
    /** @param {Context} ctx @param {Element|null} item @param {boolean} out @returns {void} */
    function indent(ctx, item, out) {
      if (!item || tag(item) !== 'li' || !item.parentElement?.matches('ul,ol')) throw new Error('请在普通列表项中调整层级');
      const list = item.parentElement, offset = selection.offset(item, ctx.range.startContainer, ctx.range.startOffset);
      if (out) {
        const parent = list.parentElement;
        if (!parent?.matches('li') || !parent.parentElement?.matches('ul,ol')) { if (item.textContent.trim()) throw new Error('当前已是最外层列表，可用“转换为段落”退出列表'); return exitList(ctx, item); }
        inherit(list, item); inherit(parent, item);
        const trailing = duplicate(list); while (item.nextSibling) trailing.append(item.nextSibling);
        parent.after(item); if (trailing.children.length) item.append(trailing);
        if (!list.children.length) list.remove();
      } else {
        const previous = item.previousElementSibling;
        if (!previous || selection.attributes(previous) !== selection.attributes(item)) throw new Error('需要前一个属性相同的列表项，才能增加缩进');
        let nested = previous.lastElementChild;
        if (nested?.localName !== list.localName || selection.attributes(nested) !== selection.attributes(list)) { nested = duplicate(list); previous.append(nested); }
        nested.append(item);
      }
      commit(ctx, item, offset);
    }
    /** @param {Context} ctx @param {Element} block @param {boolean} out */
    function codeIndent(ctx, block, out) {
      const text = block.textContent, start = selection.offset(block, ctx.range.startContainer, ctx.range.startOffset), end = selection.offset(block, ctx.range.endContainer, ctx.range.endOffset);
      if (!out && start === end) return insertText(ctx, '    ');
      const lineStart = start ? text.lastIndexOf('\n', start - 1) + 1 : 0, last = end > start && text[end - 1] === '\n' ? end - 1 : end, lineEnd = text.indexOf('\n', last);
      const stop = lineEnd < 0 ? text.length : lineEnd, lines = text.slice(lineStart, stop).split('\n');
      const transformed = lines.map(line => out ? line.replace(/^(?:\t| {1,4})/, '') : '    ' + line), firstDelta = transformed[0].length - lines[0].length, delta = transformed.join('\n').length - lines.join('\n').length;
      block.textContent = text.slice(0, lineStart) + transformed.join('\n') + text.slice(stop);
      commit(ctx, block, Math.max(lineStart, start + firstDelta), Math.max(lineStart, end + delta));
    }
    // Keep at most one source version per file, even when tabbing through many tables.
    /** @type {WeakMap<FileState,{source:string,tables:WeakSet<HTMLTableElement>}>} */
    const checkedTables = new WeakMap();
    A.events.on('document:changed', file => { checkedTables.delete(file); });
    /** @param {HTMLTableCellElement} cell @param {boolean} out */
    function tableTab(cell, out) {
      const target = selection.capture();
      selection.validateRange(target.range, target.surface);
      const table = cell.closest('table'), currentRow = cell.parentElement;
      if (!table || !(currentRow instanceof HTMLTableRowElement)) throw new Error('请在表格单元格中操作');
      let checked = checkedTables.get(target.file);
      if (checked?.source !== target.current) checked = { source: target.current, tables: new WeakSet() };
      if (!checked.tables.has(table)) {
        const sourceTable = A.authorCommands.capture(cell).node.closest('table');
        if (!sourceTable) throw new Error('无法定位表格源码，请重新选择');
        root.DitaTableCore.inspect(sourceTable);
        checked.tables.add(table);
        checkedTables.set(target.file, checked);
      }
      const adjacent = table.rows[currentRow.rowIndex + (out ? -1 : 1)];
      const next = out ? cell.previousElementSibling || adjacent?.lastElementChild : cell.nextElementSibling || adjacent?.firstElementChild;
      if (next) {
        // Navigation leaves XML, the live DOM and the undo stack untouched.
        if (next.closest(selection.PROTECTED)) throw new Error('此单元格包含受保护的引用或修订');
        /** @type {Node} */
        let point = next;
        while (point.firstChild && !(point.firstChild instanceof Element && point.firstChild.matches(selection.PROTECTED + ',img,br,[contenteditable="false"]'))) {
          point = point.firstChild;
        }
        root.getSelection()?.collapse(point, 0);
        next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        selection.remember();
        return;
      }
      if (out) throw new Error('已经是第一个单元格，可按 Esc 后用 Tab 离开编辑区');
      const ctx = { target, ...selection.clone(target) };
      const body = element(ctx.range.startContainer).closest('table')?.querySelector('tbody');
      if (!body) throw new Error('请先为表格添加正文行');
      const row = document.createElement('tr'); row.dataset.ditaSection = 'tbody'; row.dataset.ditaRowAttrs = '{}';
      for (let column = 0; column < currentRow.cells.length; column++) { const entry = fresh('entry', 'td'); entry.dataset.ditaEntryAttrs = '{}'; row.append(entry); }
      body.append(row); commit(ctx, row.firstElementChild);
    }
    host.addEventListener('beforeinput', event => {
      if (event.defaultPrevented || A.state.mode !== 'visual' || event.isComposing || composing) return;
      const type = event.inputType, selected = root.getSelection(); if (!selected?.rangeCount || !host.contains(selected.anchorNode)) return;
      const title = element(selected.getRangeAt(0).startContainer).closest('[data-map-title]');
      if (title) {
        // Map titles use their own source-preserving input/history path.
        if (!title.contains(selected.getRangeAt(0).endContainer) || ['insertParagraph', 'insertLineBreak'].includes(type)) {
          event.preventDefault(); fail(new Error('手册标题仅支持单行文字，请在标题内编辑'));
        }
        return;
      }
      if (['insertParagraph', 'insertLineBreak'].includes(type)) { event.preventDefault(); run(() => enter(context())); return; }
      if (!['insertText', 'insertReplacementText', 'deleteContentBackward', 'deleteContentForward', 'deleteByCut'].includes(type)) return;
      const live = selected.getRangeAt(0), first = selection.blockOf(live.startContainer), last = selection.blockOf(live.endContainer);
      if (!first || !last) { event.preventDefault(); fail(new Error('请在正文段落中输入，跨结构修改请使用对应工具')); return; }
      if (element(live.startContainer).closest(selection.PROTECTED) || element(live.endContainer).closest(selection.PROTECTED)) { event.preventDefault(); fail(new Error('此处是受保护的引用、注脚或修订内容，请使用对应工具')); return; }
      if (type.startsWith('delete')) for (const target of event.getTargetRanges?.() || []) {
        const affected = document.createRange(); affected.setStart(target.startContainer, target.startOffset); affected.setEnd(target.endContainer, target.endOffset);
        if (Array.from(host.querySelectorAll(selection.PROTECTED)).some(node => affected.intersectsNode(node))) { event.preventDefault(); fail(new Error('请使用注脚、引用或修订工具修改受保护内容')); return; }
      }
      if (!live.collapsed) {
        if (first !== last) { event.preventDefault(); run(() => insertText(context(), type.startsWith('insert') ? event.data || '' : '')); }
        else if (Array.from(first?.querySelectorAll(selection.PROTECTED) || []).some(node => live.intersectsNode(node))) { event.preventDefault(); fail(new Error('选区包含注脚、引用或修订，请缩小选区后编辑')); }
      } else if (type.startsWith('deleteContent') && first) {
        const offset = selection.offset(first, live.startContainer, live.startOffset), backward = type.endsWith('Backward');
        if (offset === (backward ? 0 : first.textContent.length)) { event.preventDefault(); run(() => boundary(context(), backward)); }
      }
    }, true);
    host.addEventListener('keydown', event => {
      if (A.state.mode !== 'visual' || event.isComposing || composing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape') { escapeTab = true; return; }
      if (event.key === 'Tab' && escapeTab) { escapeTab = false; return; }
      escapeTab = false;
      if (event.key !== 'Tab') return;
      const selected = root.getSelection(), anchor = element(selected?.anchorNode || host), block = selection.blockOf(anchor);
      if (!block || !host.contains(block)) return;
      const cell = anchor.closest('td,th'), item = anchor.closest('li');
      if (!cell && !item && !block.matches('pre')) return;
      if (cell && event.shiftKey && cell === cell.closest('table')?.querySelector('td,th')) return;
      event.preventDefault(); run(() => {
        if (cell instanceof HTMLTableCellElement) return tableTab(cell, event.shiftKey);
        const ctx = context(), cloned = selection.validateRange(ctx.range, ctx.copy);
        if (cloned.matches('pre')) codeIndent(ctx, cloned, event.shiftKey);
        else indent(ctx, element(ctx.range.startContainer).closest('li'), event.shiftKey);
      });
    });
    host.addEventListener('compositionstart', () => { composing = true; }); host.addEventListener('compositionend', () => { composing = false; });
    host.addEventListener('pointerdown', () => { escapeTab = false; });
    for (const event of ['workspace:willChange', 'file:opened']) A.events.on(event, () => { composing = false; escapeTab = false; });
    return {};
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAuthorInput = api;
})(typeof window === 'undefined' ? globalThis : window);
