// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaAuthorSelection.createController>} SelectionService
   * @param {SelectionService} selection
   * @param {(text:string)=>void} setStatus
   * @param {(action:()=>unknown)=>unknown} guard */
  function createFormatting(selection, setStatus, guard) {
    const get = root.DitaAppDom.required;
    const formatNames = new Map([
      ['b', '粗体'],
      ['i', '斜体'],
      ['codeph', '行内代码'],
      ['ph', '短语标记']
    ]);
    /** @param {Node} node @param {string} tag */
    function hasFormat(node, tag) {
      for (let parent = node.parentElement; parent && !parent.matches(selection.BLOCKS); parent = parent.parentElement) {
        if ((parent.getAttribute('data-dita-source') || parent.localName) === tag) return true;
      }
      return false;
    }
    /** @param {Text} node @param {number} start @param {number} end @param {string} tag */
    function wrap(node, start, end, tag) {
      const fragment = document.createDocumentFragment();
      if (start) fragment.append(document.createTextNode(node.data.slice(0, start)));
      if (end > start) {
        const span = document.createElement('span');
        span.setAttribute('data-dita-source', tag);
        span.textContent = node.data.slice(start, end);
        fragment.append(span);
      }
      if (end < node.length) fragment.append(document.createTextNode(node.data.slice(end)));
      node.replaceWith(fragment);
    }
    function clearFormat() {
      return guard(() => {
        const target = selection.capture(),
          { copy, range } = selection.clone(target);
        const block = selection.validateRange(range, copy, { selected: true, formatting: true });
        stripFormat(target, copy, block, range);
      });
    }
    /** @param {ReturnType<SelectionService['capture']>} target @param {HTMLElement} copy @param {Element} block @param {Range} range */
    function stripFormat(target, copy, block, range, only = '') {
      const parts = selection.textParts(range, block),
        tags = new Set(only ? [only] : ['b', 'i', 'codeph']);
      const selected = new Map(parts.map((part) => [part.node, part]));
      /** @type {Set<HTMLElement>} */
      const ancestors = new Set();
      const name = (/** @type {Element} */ node) => node.getAttribute('data-dita-source') || node.localName;
      for (const part of parts)
        for (let node = part.node.parentElement; node && node !== block; node = node.parentElement)
          if (tags.has(name(node))) ancestors.add(node);
      if (!ancestors.size) {
        setStatus('所选文字没有需要清除的粗体、斜体或行内代码');
        return;
      }
      const begin = selection.offset(block, range.startContainer, range.startOffset),
        end = selection.offset(block, range.endContainer, range.endOffset);
      const formats = (/** @type {Node} */ node) => {
        const result = [];
        for (let parent = node.parentElement; parent && parent !== block; parent = parent.parentElement)
          if (ancestors.has(parent)) result.unshift(name(parent));
        return result;
      };
      const records = [],
        walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!(node instanceof Text) || node.parentElement?.closest(selection.PROTECTED)) continue;
        const keep = formats(node);
        if (!keep.length) continue;
        const part = selected.get(node);
        records.push({ node, keep, start: part?.start ?? 0, end: part?.end ?? 0 });
      }
      const protectedNodes = [...block.querySelectorAll(selection.PROTECTED + ',img')]
        .filter((node) => !node.parentElement?.closest(selection.PROTECTED))
        .map((node) => ({ node, keep: formats(node) }))
        .filter((item) => item.keep.length);
      for (const parent of ancestors) {
        const phrase = document.createElement('span');
        for (const attr of parent.attributes) phrase.setAttribute(attr.name, attr.value);
        phrase.dataset.ditaSource = 'ph';
        phrase.ditaSourcePath = parent.ditaSourcePath;
        phrase.append(...parent.childNodes);
        parent.replaceWith(phrase);
      }
      /** @param {Node} node @param {string[]} keep */
      function formatted(node, keep) {
        for (const tag of [...keep].reverse()) {
          const span = document.createElement('span');
          span.dataset.ditaSource = tag;
          span.append(node);
          node = span;
        }
        return node;
      }
      for (const { node, keep, start, end } of records) {
        const fragment = document.createDocumentFragment(),
          append = (/** @type {string} */ text, /** @type {boolean} */ preserve) => {
            if (text)
              fragment.append(preserve ? formatted(document.createTextNode(text), keep) : document.createTextNode(text));
          };
        if (!end) append(node.data, true);
        else {
          append(node.data.slice(0, start), true);
          append(node.data.slice(start, end), false);
          append(node.data.slice(end), true);
        }
        node.replaceWith(fragment);
      }
      for (const { node, keep } of protectedNodes) {
        const placeholder = document.createTextNode('');
        node.replaceWith(placeholder);
        placeholder.replaceWith(formatted(node, keep));
      }
      selection.commit(target, copy, block, begin, end);
      setStatus(
        only
          ? '已取消' + formatNames.get(only) + '，可撤销；保存后写入工作区'
          : '已清除所选文字格式，保留链接、标识和型号条件；可撤销'
      );
    }
    /** @param {string} tag */
    function format(tag) {
      return guard(() => {
        if (!formatNames.has(tag)) return;
        const target = selection.capture(),
          { copy, range } = selection.clone(target);
        const block = selection.validateRange(range, copy, { selected: true, formatting: true });
        const parts = selection.textParts(range, block),
          begin = selection.offset(block, range.startContainer, range.startOffset),
          end = selection.offset(block, range.endContainer, range.endOffset);
        if (!parts.length) throw new Error('请先选中需要设置格式的文字');
        const remove = tag !== 'ph' && parts.every((part) => hasFormat(part.node, tag));
        if (remove) return stripFormat(target, copy, block, range, tag);
        for (const part of parts) if (!hasFormat(part.node, tag)) wrap(part.node, part.start, part.end, tag);
        selection.commit(target, copy, block, begin, end);
        setStatus('已设置' + formatNames.get(tag) + '，可撤销；保存后写入工作区');
      });
    }
    const formatButtons = [
      ['authorBoldButton', 'b'],
      ['authorItalicButton', 'i'],
      ['authorCodeButton', 'codeph']
    ];
    function syncFormatState() {
      /** @type {ReturnType<SelectionService['textParts']>} */
      let parts = [];
      try {
        if (!document.querySelector('dialog[open]:not(.ai-docked)')) {
          const target = selection.capture();
          if (!target.range.collapsed) {
            const block = selection.validateRange(target.range, target.surface, { selected: true, formatting: true });
            parts = selection.textParts(target.range, block);
          }
        }
      } catch {
        /* Missing, protected or stale selections have no active format. */
      }
      for (const [id, tag] of formatButtons)
        get(id).setAttribute('aria-pressed', String(parts.length > 0 && parts.every((part) => hasFormat(part.node, tag))));
    }
    for (const [id, tag] of formatButtons) {
      get(id).addEventListener('mousedown', (event) => {
        if (event.button === 0) event.preventDefault();
      });
      get(id).addEventListener('click', () => format(tag));
    }
    document.addEventListener('selectionchange', syncFormatState);
    syncFormatState();
    return { format, clearFormat, supports: (/** @type {string} */ tag) => formatNames.has(tag) };
  }
  const api = { createFormatting };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaEditorFormat = api;
})(typeof window === 'undefined' ? globalThis : window);
