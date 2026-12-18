// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {ReturnType<typeof DitaAuthorSelection.createController>} SelectionService
   * @typedef {Pick<typeof DitaVisualCore,'parseXml'|'renderDitaNode'>} Core */
  // HTML-only clipboards still need useful plaintext in a code block. Keep
  // visual line/cell boundaries and discard active content before extraction.
  /** @param {string} html */
  function plainCode(html) {
    const input = new DOMParser().parseFromString(html, 'text/html');
    const blocks = /^(?:p|div|pre|li|ul|ol|table|thead|tbody|tr|h[1-6]|blockquote)$/;
    /** @param {Node} node @returns {string} */
    function read(node, exact = false) {
      if (node instanceof Text) return node.data;
      if (!(node instanceof Element) || /^(?:script|style|meta|link|object|iframe|noscript)$/.test(node.localName)) return '';
      if (node.localName === 'br') return '\n';
      if (node.localName === 'img') return node.getAttribute('alt') || '';
      if (node.localName === 'tr') return Array.from(node.children).map(child => read(child, exact)).join('\t');
      exact ||= node.localName === 'pre';
      const children = Array.from(node.childNodes), hasBlocks = children.some(child => child instanceof Element && blocks.test(child.localName));
      let value = '', previousBlock = false, previousEmptyBlock = false, hasPiece = false;
      for (const child of children) {
        const text = read(child, exact), block = child instanceof Element && blocks.test(child.localName);
        if (!text && !block || !exact && hasBlocks && child.nodeType === 3 && !text.trim()) continue;
        if (hasPiece && (block || previousBlock) && (previousEmptyBlock || !value.endsWith('\n') && !text.startsWith('\n'))) value += '\n';
        value += text; previousBlock = block; previousEmptyBlock = block && !text; hasPiece = true;
      }
      return /^(?:p|div|li|h[1-6])$/.test(node.localName) && value === '\n' ? '' : value;
    }
    return read(input.body);
  }
  // Whole-block selections may use the body positions just before/after a pre.
  // Canonicalize that one block without admitting selections of other blocks.
  /** @param {Range} range @param {Element} surface @param {SelectionService} selection */
  function codeRange(range, surface, selection) {
    const first = selection.blockOf(range.startContainer);
    if (first && first === selection.blockOf(range.endContainer)) return range;
    const parts = selection.textParts(range, surface), blocks = new Set(parts.map(part => selection.blockOf(part.node)).filter(Boolean));
    if (blocks.size !== 1) return range;
    const block = [...blocks][0];
    if (!block?.matches('pre') || parts.some(part => !block.contains(part.node) && part.node.data.slice(part.start, part.end).trim())) return range;
    const contents = range.cloneContents();
    if (contents.querySelectorAll(selection.BLOCKS).length > 1 || contents.querySelector('img,' + selection.PROTECTED)) return range;
    const inside = parts.filter(part => block.contains(part.node));
    if (!inside.length) return range;
    const next = range.cloneRange(); next.setStart(inside[0].node, inside[0].start); next.setEnd(inside[inside.length - 1].node, inside[inside.length - 1].end);
    return next;
  }
  // Clipboard HTML is parsed inertly and converted from an allowlist. No
  // attributes, IDs, Word metadata or browser HTML tables enter document XML.
  /** @param {string} html @param {string} text @param {Core} core @returns {{body:Element,warnings:string[]}} */
  function normalize(html, text, core) {
    const doc = core.parseXml('<body/>'), body = doc.documentElement;
    /** @type {string[]} */
    const warnings = [];
    /** @param {string} tag @param {string} [value] */
    const make = (tag, value) => { const node = doc.createElement(tag); if (value) node.textContent = value; return node; };
    if (!html) { String(text).replace(/\r\n?/g, '\n').split('\n').forEach(line => body.appendChild(make('p', line))); return { body, warnings }; }
    const input = new DOMParser().parseFromString(html, 'text/html');
    /** @param {Node} node @returns {Element|Text|DocumentFragment|null} */
    function convert(node) {
      if (node instanceof Text) return doc.createTextNode(node.data);
      if (!(node instanceof Element) || ['script', 'style', 'meta', 'link', 'object', 'iframe', 'noscript'].includes(node.localName)) return null;
      const tag = node.localName;
      if (tag === 'img') { warnings.push('图片请使用插入图片工具'); return doc.createTextNode(node.getAttribute('alt') || ''); }
      if (tag === 'br') return doc.createTextNode('\n');
      if (node instanceof HTMLTableElement) {
        const rows = Array.from(node.rows || []), count = rows[0]?.cells.length || 0;
        if (!count || count > 50 || rows.length > 500 || rows.some(row => row.cells.length !== count || Array.from(row.cells).some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1 || cell.querySelector('table')))) throw new Error('表格包含合并单元格或不规则列');
        const table = make('table'), group = make('tgroup'); group.setAttribute('cols', String(count)); table.appendChild(group);
        /** @type {Element|null} */
        let contents = null;
        rows.forEach((row, index) => {
          const header = index === 0 && Array.from(row.cells).every(cell => cell.localName === 'th') && rows.length > 1;
          let section = header ? null : contents;
          if (!section) { section = make(header ? 'thead' : 'tbody'); group.appendChild(section); if (!header) contents = section; }
          const newRow = make('row'); section.appendChild(newRow);
          for (const cell of row.cells) { const entry = make('entry'); newRow.appendChild(entry); for (const child of cell.childNodes) { const converted = convert(child); if (converted) entry.appendChild(converted); } }
        }); return table;
      }
      const mapped = { strong: 'b', b: 'b', em: 'i', i: 'i', u: 'u', code: 'codeph', pre: 'codeblock', p: 'p', div: 'p', h1: 'p', h2: 'p', h3: 'p', h4: 'p', ul: 'ul', ol: 'ol', li: 'li', a: 'xref' }[tag];
      const result = mapped ? make(mapped) : doc.createDocumentFragment();
      if (mapped === 'xref' && result instanceof Element) {
        const href = node.getAttribute('href') || '';
        if (/^(?:https?:\/\/|mailto:|#)/i.test(href)) { result.setAttribute('href', href); if (!href.startsWith('#')) result.setAttribute('scope', 'external'); }
        else { warnings.push('不支持的链接已保留文字'); return doc.createTextNode(node.textContent); }
      }
      if (mapped === 'codeblock') result.textContent = node.textContent;
      else for (const child of node.childNodes) { const converted = convert(child); if (converted) result.appendChild(converted); }
      // Browser/Word wrappers often enclose blocks in div/span. Flatten the
      // wrapper instead of creating invalid nested DITA paragraphs.
      if (mapped === 'p' && result.querySelector('p,table,ul,ol,codeblock')) { const fragment = doc.createDocumentFragment(); fragment.append(...result.childNodes); return fragment; }
      return result;
    }
    try { for (const node of input.body.childNodes) { const converted = convert(node); if (converted) body.appendChild(converted); } }
    catch (error) { const plain = normalize('', text || input.body.textContent, core); plain.warnings.push(messageOf(error) + '，已按纯文本粘贴'); return plain; }
    return { body, warnings: [...new Set(warnings)] };
  }
  /** @param {{dom:{visualEditor:HTMLElement}, state:Pick<import('../data-contracts').WorkspaceState,'mode'>,
   * selection:SelectionService, core:Core, status(message:string,error?:boolean):void, toast(message:string,kind:string):void}} options */
  function createController({ dom, state, selection, core, status, toast }) {
    dom.visualEditor.addEventListener('paste', event => {
      if (state.mode !== 'visual' || !(event.target instanceof Element) || !dom.visualEditor.contains(event.target)) return;
      // The title is a plaintext-only editing host; native paste strips markup
      // and its input event commits through the Map title/history controller.
      if (event.target.closest?.('[data-map-title][contenteditable="plaintext-only"]')) return;
      event.preventDefault();
      try {
        const html = event.clipboardData?.getData('text/html') || '', text = event.clipboardData?.getData('text/plain') || '';
        if (html.length + text.length > 1024 * 1024) throw new Error('粘贴内容过大，请分段插入');
        if (!html && !text) throw new Error('请先上传图片，再插入文档');
        const target = selection.capture(), cloned = selection.clone(target), copy = cloned.copy;
        let range = codeRange(cloned.range, copy, selection), block;
        if (selection.blockOf(range.startContainer) !== selection.blockOf(range.endContainer)) {
          selection.paragraphs(range, copy);
          ({ block, range } = selection.deleteRange(range, copy));
        } else block = selection.validateRange(range, copy, { body: true });
        if (block.matches('pre')) {
          const value = text || plainCode(html);
          if (!value && html) throw new Error('剪贴板没有可粘贴的代码文字');
          range.deleteContents(); const node = document.createTextNode(value); range.insertNode(node);
          selection.commit(target, copy, block, selection.offset(block, node, node.length));
          status('已粘贴代码，保留换行与缩进；可撤销，保存后写入工作区'); return;
        }
        const { body, warnings } = normalize(html, text, core), blocks = Array.from(body.children), hasBlocks = blocks.some(node => ['p', 'ul', 'ol', 'table', 'codeblock'].includes(node.localName));
        const fragment = document.createDocumentFragment();
        const inline = blocks.length === 1 && blocks[0].localName === 'p' && body.childNodes.length === 1;
        for (const child of inline ? blocks[0].childNodes : body.childNodes) { const rendered = core.renderDitaNode(child, document); if (rendered) fragment.appendChild(rendered); }
        range.deleteContents();
        let focus = block, caret;
        if (!inline && hasBlocks && block.matches('p')) {
          const tailRange = range.cloneRange(); tailRange.setEnd(block, block.childNodes.length); const tail = tailRange.extractContents(), after = document.createElement('p');
          after.setAttribute('data-dita-source', 'p'); after.appendChild(tail);
          // Splitting a conditioned paragraph must retain its applicability on
          // every new sibling, including a pasted table or list.
          for (const name of ['product', 'platform', 'audience', 'otherprops', 'rev', 'xml:lang', 'outputclass', 'importance', 'translate', 'dir', 'xml:space']) {
            const value = block.getAttribute(name); if (value === null) continue;
            after.setAttribute(name, value);
            for (const node of fragment.children) node.setAttribute(name, value);
          }
          const inserted = fragment.lastChild; block.after(fragment, after); focus = inserted instanceof Element ? inserted : after;
          if (focus.matches('[data-dita-source="table"]')) focus = after;
          caret = focus.textContent.length;
        } else {
          if (!inline && hasBlocks && !block.matches('td,th,li,[data-dita-source="dd"]')) throw new Error('此处仅支持普通文字粘贴，请选择正文段落');
          const last = fragment.lastChild; range.insertNode(fragment);
          if (last) caret = selection.offset(block, last, last instanceof Text ? last.length : last.childNodes.length); else caret = 0;
        }
        selection.commit(target, copy, focus, caret);
        status('已粘贴并转换为文档内容，可撤销；保存后写入工作区');
        if (warnings.length) toast(warnings.join('；'), 'info');
      } catch (error) { status('粘贴未应用：' + messageOf(error), true); toast(messageOf(error), 'error'); }
    });
    dom.visualEditor.addEventListener('dragover', event => { if (state.mode === 'visual') event.preventDefault(); });
    dom.visualEditor.addEventListener('drop', event => { if (state.mode === 'visual') { event.preventDefault(); status('请使用粘贴或插入图片工具添加内容'); } });
  }
  const api = { normalize, createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaClipboard = api;
})(typeof window === 'undefined' ? globalThis : window);
