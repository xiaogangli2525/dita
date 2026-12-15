// @ts-check
'use strict';
(function (root) {
  /** @typedef {{current:string,file:{current:string},surface:HTMLElement}} Target
   * @param {{theme:typeof DitaTheme, authorSelection:{capture():Target,connected(target:Target):boolean,restoreTarget(target:Target):void}}} A */
  function createController(A) {
    const { theme } = A;
    const document = root.document;
    /** @param {string} id */
    const required = id => {
      const node = document.getElementById(id);
      if (!node) throw Error('缺少外观设置控件 ' + id);
      return node;
    };
    const dialog = /** @type {HTMLDialogElement} */ (required('appearanceDialog'));
    const choices = required('appearanceChoices'), hint = required('appearanceHint');
    const button = required('appearanceButton');
    /** @type {HTMLElement|null} */
    let opener = null;
    /** @type {Target|null} */
    let writing = null;
    /** @type {{element:HTMLTextAreaElement,value:string,start:number,end:number,direction:"forward"|"backward"|"none",top:number,left:number}|null} */
    let source = null;
    for (const preset of theme.themes) {
      const label = document.createElement('label'); label.className = 'theme-choice'; label.dataset.option = preset.id;
      const radio = document.createElement('input'); radio.type = 'radio'; radio.name = 'appearance'; radio.value = preset.id;
      radio.setAttribute('aria-label', preset.label); radio.setAttribute('aria-describedby', 'themeDescription-' + preset.id);
      const preview = document.createElement('span'); preview.className = 'theme-preview'; preview.dataset.preview = preset.id; preview.setAttribute('aria-hidden', 'true');
      for (const name of ['navigation', 'paper', 'tools']) { const part = document.createElement('span'); part.className = 'theme-preview-' + name; preview.append(part); }
      const heading = document.createElement('span'); heading.className = 'theme-name'; heading.textContent = preset.label;
      const check = document.createElement('span'); check.className = 'theme-selected'; check.textContent = '✓'; check.setAttribute('aria-hidden', 'true'); heading.append(check);
      const description = document.createElement('small'); description.id = 'themeDescription-' + preset.id; description.textContent = preset.description;
      label.append(radio, preview, heading, description); choices.append(label);
      radio.addEventListener('change', () => { if (radio.checked) theme.set(preset.id); });
    }
    function sync() {
      for (const radio of choices.querySelectorAll('input')) radio.checked = radio.value === theme.value;
      const selected = theme.themes.find(preset => preset.id === theme.value);
      const resolved = theme.themes.find(preset => preset.id === theme.resolved);
      if (!selected || !resolved) return;
      button.title = '界面外观 · ' + selected.label + (theme.value === 'system' ? '（当前：' + resolved.label + '）' : '');
      required('appearanceCurrent').textContent = theme.value === 'system' ? '系统 · ' + resolved.label : '当前 · ' + resolved.label;
      hint.textContent = theme.stored ? '选择立即生效，自动记住此浏览器的偏好。' : '选择已生效；此浏览器未允许保存设置，仅本次打开有效。';
    }
    theme.subscribe(sync); sync();
    function show() {
      if (document.querySelector('dialog[open]:not(.ai-docked)')) return;
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      source = opener instanceof HTMLTextAreaElement && opener.id === 'editor' ? { element: opener, value: opener.value,
        start: opener.selectionStart, end: opener.selectionEnd, direction: opener.selectionDirection,
        top: opener.scrollTop, left: opener.scrollLeft } : null;
      try { writing = A.authorSelection.capture(); }
      catch { writing = null; /* Appearance also opens without an Author caret. */ }
      sync(); dialog.showModal();
      (/** @type {HTMLInputElement|null} */ (choices.querySelector('input:checked')))?.focus({ preventScroll: true });
    }
    // Keep a writer as the dialog's focus return target when using the rail.
    button.addEventListener('mousedown', event => {
      if (document.activeElement?.matches('#editor,[contenteditable="true"],[contenteditable="plaintext-only"]')) event.preventDefault();
    });
    button.addEventListener('click', show);
    function restoreWriting() {
      const previous = opener; opener = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      const input = source; source = null;
      if (input?.element.isConnected && !input.element.disabled && input.element.value === input.value) {
        input.element.setSelectionRange(input.start, input.end, input.direction);
        input.element.scrollTop = input.top; input.element.scrollLeft = input.left;
      }
      const target = writing; writing = null;
      if (target && A.authorSelection.connected(target) && target.current === target.file.current && target.surface.ditaSourceContent === target.current) A.authorSelection.restoreTarget(target);
    }
    function close() { dialog.close(); restoreWriting(); }
    required('appearanceClose').addEventListener('click', close);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    // Native close events are queued: an older event must not consume a newly
    // opened dialog's writing bookmark or focus target.
    dialog.addEventListener('close', () => { if (!dialog.open) restoreWriting(); });
    return { show };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAppearance = api;
})(typeof window === 'undefined' ? globalThis : window);
