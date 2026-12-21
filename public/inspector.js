// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaAuthorCommands.createController>} Commands */
  /** @typedef {ReturnType<Commands['capture']>} Target */
  const tableContext = typeof module !== 'undefined' ? require('./editor/table-context') : root.DitaTableContext;

  /**
   * @param {{
   *   state: Pick<import('./data-contracts').WorkspaceState,'root'|'mode'> & {selectedVisualElement:Element|null},
   *   dom:{visualEditor:HTMLElement,attributesPanel:HTMLElement,contextToolbar:HTMLElement,inspectorElement:HTMLElement},
   *   events:{on(name:string,callback:()=>void):unknown}, commands: Commands, editResource(element:Element):void, openNotes():void, status(message:string, error?:boolean):void
   * }} options
   */
  function createController({ state, dom, events, commands, editResource, openNotes, status }) {
    /** @type {Record<string,string>} */
    const names = { p: '段落', title: '标题', table: '表格', entry: '单元格', image: '图片', xref: '链接', note: '说明', li: '列表项', ul: '无序列表', ol: '有序列表', codeblock: '代码块', section: '章节', b: '粗体文字', i: '斜体文字', codeph: '行内代码', ph: '短语' };
    /** @type {Target|null} */
    let target = null;
    /** @type {string|null} */
    let selectedKey = null;
    /** @type {HTMLTableCellElement[]} */
    const activeHeadings = [];
    /** @type {WeakMap<HTMLTableSectionElement,{row:HTMLTableRowElement,offset:number}>} */
    const references = new WeakMap();
    /** @template {keyof HTMLElementTagNameMap} T @param {T} tag @param {string} [text] @param {string} [cls] */
    const el = (tag, text, cls) => { const node = document.createElement(tag); if (text) node.textContent = text; if (cls) node.className = cls; return node; };
    /** @param {() => void} action */
    function attempt(action) { try { action(); } catch (error) { status(error instanceof Error ? error.message : String(error), true); } }
    /** @param {string} action @param {string} label */
    function actionButton(action, label, reason = '') {
      const button = el('button', label); button.type = 'button'; button.dataset.contextAction = action;
      button.disabled = Boolean(reason); if (reason) button.title = reason; dom.contextToolbar.append(button);
    }
    /** @param {string} text */
    function hint(text) { dom.attributesPanel.append(el('p', text, 'inspector-hint')); }
    /** @param {string} label @param {string|null} value */
    function summary(label, value) {
      const row = el('div', '', 'content-setting-summary'); row.append(el('span', label), el('p', value || '未填写')); dom.attributesPanel.append(row);
    }
    /** @param {Target} previous @param {boolean} advancedOpen */
    function restoreTarget(previous, advancedOpen) {
      const element = Array.from(previous.surface.querySelectorAll('*')).find(node => node.ditaSourcePath === previous.xmlPath);
      render(element || null, { advancedOpen });
    }
    /** @param {string} name @param {string} value */
    function writeAttribute(name, value) {
      const previous = target, advancedOpen = dom.attributesPanel.querySelector('details')?.open || false;
      if (!previous) return;
      const active = document.activeElement;
      const focused = active instanceof HTMLElement && dom.attributesPanel.contains(active);
      const selector = !focused ? null : active.dataset.attribute ? '[data-attribute="' + CSS.escape(name) + '"]'
        : ['contentNoteType', 'contentNoteTitle'].includes(active.id) ? '#' + active.id : null;
      attempt(() => {
        commands.attribute(previous, name, value);
        restoreTarget(previous, advancedOpen);
        const restored = selector && dom.attributesPanel.querySelector(selector);
        if (restored instanceof HTMLElement) restored.focus();
        status('设置已更新，可撤销；保存后写入工作区');
      });
    }
    function render(element = state.selectedVisualElement, { advancedOpen = false } = {}) {
      const previousKey = selectedKey, wasOpen = dom.attributesPanel.querySelector('details')?.open || false;
      for (const heading of activeHeadings.splice(0)) heading.classList.remove('active-column');
      state.selectedVisualElement?.classList.remove('author-selected'); target = null; selectedKey = null;
      state.selectedVisualElement = element && dom.visualEditor.contains(element) ? element : null;
      dom.contextToolbar.classList.remove('table-restricted');
      dom.attributesPanel.replaceChildren(); dom.contextToolbar.replaceChildren(); dom.contextToolbar.hidden = true;
      if (!element || !state.selectedVisualElement || state.mode !== 'visual') {
        dom.inspectorElement.textContent = '未选择内容'; hint('在正文中选择段落、表格、图片或链接，查看对应设置。'); return;
      }
      const marker = element.closest('.fn-ref,[data-dita-source="fn"]');
      if (marker) {
        dom.inspectorElement.textContent = '型号注脚'; dom.contextToolbar.hidden = false;
        actionButton('open-notes', '打开型号注脚'); hint('注脚内容和适用型号统一在型号注脚面板中修改，也可以双击正文中的注脚标记。'); return;
      }
      // Clicking rich text inside a link/note selects its business settings.
      // A nested table keeps its own cell controls, and footnotes stay separate.
      const owner = element.closest('[data-dita-source="image"],[data-dita-source="xref"]') || (!element.closest('[data-dita-source="table"]') && element.closest('[data-dita-source="note"]'));
      if (owner) { element = owner; state.selectedVisualElement = owner; }
      try { target = commands.capture(element); }
      catch (error) { dom.inspectorElement.textContent = '引用或修订内容'; hint(error instanceof Error ? error.message : String(error)); return; }
      element.classList.add('author-selected'); const node = target.node, resource = ['image', 'xref'].includes(node.localName);
      const table = resource ? null : node.closest('table'), cell = table ? node.closest('entry') : null;
      selectedKey = [state.root, target.file.path, target.xmlPath].join('\0');
      dom.inspectorElement.textContent = table ? cell ? '单元格' : '表格' : names[node.localName] || '当前内容';
      dom.contextToolbar.hidden = false;
      if (table) {
        let blocked = '', grid;
        try { grid = root.DitaTableCore.inspect(table); } catch (error) { blocked = error instanceof Error ? error.message : String(error); }
        const reason = blocked || (!cell ? '请先选择一个单元格' : '');
        const location = el('span', '表格操作', 'context-label');
        dom.contextToolbar.append(location);
        for (const [action, label] of [['row-before', '上方插行'], ['row-after', '下方插行'], ['row-delete', '删除行'], ['col-before', '左侧插列'], ['col-after', '右侧插列'], ['col-delete', '删除列'], ['header', cell?.parentElement?.parentElement?.localName === 'thead' ? '改为正文行' : '设为表头']]) actionButton(action, label, reason);
        actionButton('delete', '删除表格');
        if (blocked) {
          const row = cell?.parentElement;
          const entries = row ? root.DitaTableCore.children(row,'entry') : [];
          const edge = entries.at(-1) === cell ? entries.at(-2) : cell;
          let message = blocked;
          if (edge && table.querySelector('[namest]')) {
            try {
              root.DitaTableCore.columnPair(table,edge);
              message = '整行标题会保持跨列。可拖动普通行中的列分隔线调整宽度，插入和删除行列仍受限。';
            } catch { /* Keep the structural restriction if there is no usable pair. */ }
          }
          hint(message);
        }
        const visual = cell && element.closest('td,th');
        const section = visual?.parentElement?.parentElement;
        if (visual instanceof HTMLTableCellElement && section instanceof HTMLTableSectionElement) {
          const expand = el('button', '展开宽表格', 'table-expand');
          expand.type = 'button';
          expand.title = '收起两侧面板，使用整个编辑区对照表格。按 Esc 还原';
          dom.attributesPanel.append(expand);
          const info = tableContext.describe(visual, section, Boolean(grid));
          activeHeadings.push(...info.headings);
          location.textContent = info.label;
          /** @param {HTMLTableCellElement} destination */
          const jump = destination => {
            if (state.mode !== 'visual' || !dom.visualEditor.contains(destination) || !destination.isContentEditable) return;
            const host = destination.closest('.map-topic-surface') || dom.visualEditor;
            if (!(host instanceof HTMLElement)) return;
            host.focus({ preventScroll: true });
            root.getSelection()?.collapse(destination, 0);
            render(destination);
            destination.scrollIntoView({ block: 'start', inline: 'nearest' });
          };
          const links = tableContext.sectionLinks(visual, section, jump);
          if (links) {
            dom.attributesPanel.prepend(links);
            if (blocked) {
              dom.contextToolbar.classList.add('table-restricted');
              const limit = el('span', '行列调整受限', 'table-limit');
              limit.title = blocked;
              dom.contextToolbar.insertBefore(limit, dom.contextToolbar.lastElementChild);
            }
          }
          const tools = tableContext.rowTools(visual, section, jump, references);
          if (tools) dom.attributesPanel.prepend(tools);
          for (const heading of activeHeadings) heading.classList.add('active-column');
          const labels = activeHeadings.map(heading => heading.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean);
          if (labels.length) location.append(el('span', ' · ' + labels.join(' / '), 'context-heading'));
          location.title = location.textContent;
        }
        if (cell?.parentElement && grid) {
          const index = Array.from(cell.parentElement.children).filter(child => child.localName === 'entry').indexOf(cell);
          const label = el('label', '当前列宽', 'content-setting-field'), input = el('input');
          input.value = grid.specs[index]?.getAttribute('colwidth') || '1*'; input.setAttribute('aria-label', '当前列宽'); input.placeholder = '例如 1*、2*、30mm';
          input.addEventListener('change', () => context('width', input.value.trim())); label.append(input); dom.attributesPanel.append(label);
          hint('可拖动正文中的列分隔线，按 Esc 取消。也可输入 1*、2* 等比例或 30mm 等固定宽度。');
        }
      } else if (resource) {
        const image = node.localName === 'image';
        actionButton('edit-resource', image ? '编辑图片' : '编辑链接'); actionButton('remove', image ? '删除图片' : '删除链接及文字');
        summary(image ? '图片说明' : '链接文字', image ? root.DitaAssetCore.imagePresentation(node).alt : node.textContent);
        if (image) summary('尺寸', [node.getAttribute('width'), node.getAttribute('height')].filter(Boolean).join(' × ') || '自适应');
        hint(image ? '通过“编辑图片”更换文件、修改说明或调整尺寸；双击图片也可打开同一窗口。' : '通过“编辑链接”修改目标和文字；双击链接也可打开同一窗口。');
      } else {
        if (node.localName !== 'title') actionButton('remove', '删除' + (names[node.localName] || '当前内容'));
        if (node.localName === 'note') {
          const label = el('label', '说明类型', 'content-setting-field'), select = el('select'); select.id = 'contentNoteType';
          const types = /** @type {Record<string,string>} */ ({ ...root.DitaDocumentPresentation.noteTypes }), current = node.getAttribute('type') || 'note';
          if (!Object.hasOwn(types, current)) types[current] = '当前类型：' + current;
          for (const [value, text] of Object.entries(types)) { const option = el('option', text); option.value = value; select.append(option); }
          select.value = current; select.addEventListener('change', () => writeAttribute('type', select.value)); label.append(select); dom.attributesPanel.append(label);
          if (current === 'other') {
            const label = el('label', '自定义说明标题', 'content-setting-field'), input = el('input'); input.id = 'contentNoteTitle'; input.value = node.getAttribute('othertype') || ''; input.placeholder = '例如：固件兼容性';
            input.addEventListener('change', () => writeAttribute('othertype', input.value.trim())); label.append(input); dom.attributesPanel.append(label);
          }
        }
        hint(node.localName === 'codeblock' ? '在正文中编辑代码；Enter 换行，Tab / Shift+Tab 调整缩进。' : '文字直接在正文中修改；新增内容使用顶部“插入…”，调整正文类型使用“转换…”。');
      }
      const conditions = [];
      for (let ancestor = /** @type {Element|null} */ (node); ancestor; ancestor = ancestor.parentElement) { const product = ancestor.getAttribute('product')?.trim(); if (product) conditions.unshift(product); }
      if (conditions.length) {
        const callout = el('div', '', 'content-condition'); callout.append(el('strong', '型号条件：' + conditions.join(' ∩ ')), el('p', '此条件会约束其中的注脚；当前按型号交付不据此隐藏整段正文。注脚自身的型号请在型号注脚面板修改。')); dom.attributesPanel.append(callout);
      }
      const advanced = el('details', '', 'advanced-attributes'); advanced.id = 'advancedAttributes'; advanced.open = advancedOpen || selectedKey === previousKey && wasOpen;
      advanced.append(el('summary', '高级属性'), el('p', '源元素：<' + node.localName + '>。下方用于高级 DITA 设置，日常编写可保持收起。', 'inspector-hint'));
      if (!node.attributes.length) advanced.append(el('p', '当前没有自定义属性。', 'inspector-hint'));
      for (const attribute of node.attributes) {
        const row = el('label', attribute.name, 'attribute-row'), input = el('input'); input.value = attribute.value; input.dataset.attribute = attribute.name;
        input.addEventListener('change', () => writeAttribute(attribute.name, input.value)); row.append(input); advanced.append(row);
      }
      const form = el('form', '', 'attribute-add-form'), name = el('input'), value = el('input'), add = el('button', '添加属性');
      name.placeholder = '属性名，如 outputclass'; name.setAttribute('aria-label', '新属性名'); name.required = true;
      value.placeholder = '属性值'; value.setAttribute('aria-label', '新属性值'); add.type = 'submit'; form.append(name, value, add);
      form.addEventListener('submit', event => { event.preventDefault(); writeAttribute(name.value.trim(), value.value); }); advanced.append(form); dom.attributesPanel.append(advanced);
      if (!dom.contextToolbar.querySelector('button')) dom.contextToolbar.hidden = true;
    }
    /** @param {Parameters<Commands['context']>[1]|'open-notes'|'edit-resource'} action @param {string} [value] */
    function context(action, value) {
      if (action === 'open-notes') return openNotes();
      if (!target) return;
      if (action === 'edit-resource') return editResource(target.element);
      const previous = target, advancedOpen = dom.attributesPanel.querySelector('details')?.open || false;
      attempt(() => {
        commands.context(previous, action, value);
        if (!['delete', 'remove'].includes(action)) restoreTarget(previous, advancedOpen);
        status('修改已应用，可撤销；保存后写入工作区');
      });
    }
    root.DitaColumnResize.bind({ editor:dom.visualEditor, state, events, commands, render, status });
    return { render, context };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaInspector = api;
})(typeof window === 'undefined' ? globalThis : window);
