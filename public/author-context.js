// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {ReturnType<typeof DitaAuthorSelection.createController>} SelectionService
   * @typedef {ReturnType<typeof DitaAuthorCommands.createController>} Commands
   * @typedef {ReturnType<SelectionService['capture']> & {link?:Element|null,cellCommand?:ReturnType<Commands['capture']>|null}} Target
   * @param {{authorSelection:SelectionService, authorCommands:Commands, state:Pick<import('./contracts').WorkspaceState,'mode'>,
   * dom:{visualEditor:HTMLElement}, events:{on(name:string,handler:()=>void):void}, setStatus(text:string,error?:boolean):void,
   * authorBlocks:{convert(value:string):void}, editorTools:{format(tag:string):void,insert(name:string):void,clearFormat():void},
   * resources:{edit(link:Element):void}, noteReuse:{show():void}}} A */
  function createController(A) {
    const toolbar = root.DitaAppDom.required('authorQuickTools'), selection = A.authorSelection;
    /** @type {Target|null} */
    let target = null;
    let composing = false;
    /** @param {KeyboardEvent} event */
    const shortcut = event => event.altKey && event.code === 'KeyZ' && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && event.keyCode !== 229;
    const more = root.DitaAppDom.required('quickMoreActions'), moreButton = toolbar.querySelector('[data-quick-more]');
    /** @param {Node} node */
    const elementOf = node => node instanceof Element ? node : node.parentElement;
    function hide() { toolbar.hidden = true; target = null; more.hidden = true; moreButton?.setAttribute('aria-expanded', 'false'); }
    function show() {
      if (composing || A.state.mode !== 'visual' || document.querySelector('dialog[open]:not(.ai-docked)')) return hide();
      const live = root.getSelection();
      if (!live?.rangeCount || !A.dom.visualEditor.contains(live.anchorNode) || !A.dom.visualEditor.contains(live.focusNode)) return hide();
      try {
        target = selection.capture();
        const block = selection.validateRange(target.range, target.surface, { body: true });
        if (block.matches('h2,h3,h4')) return hide();
        const begin = elementOf(target.range.startContainer), end = elementOf(target.range.endContainer), cell = begin?.closest('td,th'), code = block.matches('pre');
        const link = begin?.closest('[data-dita-source="xref"]');
        target.link = link && link === end?.closest('[data-dita-source="xref"]') && !link.matches('.fn-ref') ? link : null;
        target.cellCommand = cell && cell === end?.closest('td,th') ? A.authorCommands.capture(cell) : null;
        const range = target.range;
        const parts = range.collapsed ? [] : selection.textParts(range, block);
        const touchesLink = Boolean(link) || [...block.querySelectorAll('[data-dita-source="xref"]')].some(node => range.intersectsNode(node));
        let tableError = '';
        if (target.cellCommand) try {
          const table = target.cellCommand.node.closest('table');
          if (!table) throw new Error('无法定位表格源码');
          root.DitaTableCore.inspect(table);
        } catch (error) { tableError = messageOf(error); }
        for (const button of toolbar.querySelectorAll('button')) {
          button.hidden = false; button.disabled = false; button.removeAttribute('title');
          const action = button.dataset.quickAction || '', insert = button.dataset.quickInsert || '';
          if (button.dataset.quickFormat || action === 'clear') button.hidden = target.range.collapsed || code;
          if (['row-after', 'col-after', 'header'].includes(action)) { button.hidden = !target.cellCommand; button.disabled = Boolean(tableError); if (tableError) button.title = tableError; }
          if (action === 'header' && target.cellCommand) button.textContent = target.cellCommand.node.parentElement?.parentElement?.localName === 'thead' ? '改为正文行' : '设为表头';
          if (['edit-link', 'unlink'].includes(action)) button.hidden = !target.link;
          if (['fn', 'xref', 'image'].includes(insert) || action === 'reuse') button.hidden = code || touchesLink;
          if (insert === 'p') button.hidden = Boolean(target.cellCommand);
          if (insert === 'table') button.hidden = code;
          if (button.dataset.quickConvert) button.hidden = Boolean(cell);
          if (button.dataset.quickFormat) {
            const tag = button.dataset.quickFormat;
            button.setAttribute('aria-pressed', String(parts.length > 0 && parts.every(part => {
              for (let node = part.node.parentElement; node && node !== block; node = node.parentElement) if ((node.dataset.ditaSource || node.localName) === tag) return true;
              return false;
            })));
          }
        }
        more.hidden = true; moreButton?.setAttribute('aria-expanded', 'false');
        toolbar.hidden = false; position(block);
        const first = [...toolbar.querySelectorAll('button')].find(button => !button.disabled && button.getClientRects().length);
        first?.focus({ preventScroll: true });
      } catch { hide(); }
    }
    function position(block = target && selection.blockOf(target.range.startContainer)) {
      if (!target || !block) return;
        const bounds = A.dom.visualEditor.getBoundingClientRect(), rect = target.range.getBoundingClientRect();
        const anchor = rect.height ? rect : block.getBoundingClientRect();
        if (anchor.bottom < bounds.top || anchor.top > bounds.bottom) return hide();
        const width = toolbar.offsetWidth, height = toolbar.offsetHeight;
        toolbar.style.left = Math.max(8, Math.min(root.innerWidth - width - 8, anchor.left)) + 'px';
        const above = anchor.top - height - 8;
        toolbar.style.top = Math.max(bounds.top + 4, Math.min(root.innerHeight - height - 8, above >= bounds.top ? above : anchor.bottom + 8)) + 'px';
    }
    toolbar.addEventListener('mousedown', event => { if (event.button === 0) event.preventDefault(); });
    toolbar.addEventListener('click', event => {
      const button = event.target instanceof Element && event.target.closest('button'); if (!button || !target) return;
      if (button.disabled || button.hidden) return;
      if (button.hasAttribute('data-quick-more')) { more.hidden = !more.hidden; button.setAttribute('aria-expanded', String(!more.hidden)); position(); return; }
      const saved = target;
      try {
        selection.check(saved); selection.restoreTarget(saved); hide();
        if (button.dataset.quickFormat) A.editorTools.format(button.dataset.quickFormat);
        else if (button.dataset.quickConvert) A.authorBlocks.convert(button.dataset.quickConvert);
        else if (button.dataset.quickInsert) A.editorTools.insert(button.dataset.quickInsert);
        else {
          const action = button.dataset.quickAction;
          if (action === 'clear') A.editorTools.clearFormat();
          else if (action === 'reuse') A.noteReuse.show();
          else if (action === 'edit-link' && saved.link) A.resources.edit(saved.link);
          else if (action === 'unlink' && saved.link) { A.authorCommands.context(A.authorCommands.capture(saved.link), 'unlink'); A.setStatus('已取消链接，保留文字、格式与型号条件；可撤销'); }
          else if (saved.cellCommand && (action === 'row-after' || action === 'col-after' || action === 'header')) { A.authorCommands.context(saved.cellCommand, action); A.setStatus('表格已更新，可撤销；保存后写入工作区'); }
        }
      } catch (error) { hide(); A.setStatus(messageOf(error), true); }
    });
    toolbar.addEventListener('keydown', event => {
      if (event.key === 'Escape' || shortcut(event)) { event.preventDefault(); event.stopPropagation(); if (event.repeat) return; const saved = target; hide(); try { if (saved) selection.restoreTarget(saved); } catch { /* stale selection */ } }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); const buttons = [...toolbar.querySelectorAll('button')].filter(button => !button.disabled && button.getClientRects().length), index = buttons.findIndex(button => button === document.activeElement);
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      }
    });
    A.dom.visualEditor.addEventListener('keydown', event => {
      if (shortcut(event)) { event.preventDefault(); if (!event.repeat) show(); }
      else hide();
    });
    A.dom.visualEditor.addEventListener('compositionstart', () => { composing = true; hide(); });
    A.dom.visualEditor.addEventListener('compositionend', () => { composing = false; });
    A.dom.visualEditor.addEventListener('input', hide);
    document.addEventListener('pointerdown', event => { if (event.target instanceof Node && !toolbar.contains(event.target)) hide(); });
    document.addEventListener('focusin', event => { if (event.target instanceof Node && !toolbar.contains(event.target) && !A.dom.visualEditor.contains(event.target)) hide(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && event.target instanceof Node && !toolbar.contains(event.target)) hide(); });
    root.addEventListener('resize', hide); document.addEventListener('scroll', hide, true);
    for (const name of ['workspace:willChange', 'file:opening', 'file:closed', 'document:changed', 'author:rendered']) A.events.on(name, hide);
    return { hide };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAuthorContext = api;
})(typeof window === 'undefined' ? globalThis : window);
