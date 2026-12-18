// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof DitaAuthorCommands.createController>} Commands */
  /** @typedef {ReturnType<Commands['capture']>} Target */
  // DOM cellIndex counts elements, not displayed columns. Account for
  // cells spanning down from earlier rows, within this row group only.
  /** @param {HTMLTableSectionElement} section */
  function* positions(section) {
    /** @type {number[]} */
    const occupied = [];
    for (const row of section.rows) {
      const index = row.sectionRowIndex;
      let column = 0;
      for (const cell of row.cells) {
        while (occupied[column] > index) column++;
        const end = column + cell.colSpan;
        const limit = cell.rowSpan ? Math.min(index + cell.rowSpan, section.rows.length) : section.rows.length;
        if (limit > index + 1) for (let i = column; i < end; i++) occupied[i] = limit;
        yield { cell, column, end, index, limit };
        column = end;
      }
    }
  }
  /** @param {number} start @param {number} end */
  const spanLabel = (start, end) => String(start + 1) + (end > start + 1 ? '–' + end : '');

  /**
   * @param {{
   *   state: Pick<import('./data-contracts').WorkspaceState,'root'|'mode'> & {selectedVisualElement:Element|null},
   *   dom:{visualEditor:HTMLElement,attributesPanel:HTMLElement,contextToolbar:HTMLElement,inspectorElement:HTMLElement},
   *   commands: Commands, editResource(element:Element):void, openNotes():void, status(message:string, error?:boolean):void
   * }} options
   */
  function createController({ state, dom, commands, editResource, openNotes, status }) {
    /** @type {Record<string,string>} */
    const names = { p: '段落', title: '标题', table: '表格', entry: '单元格', image: '图片', xref: '链接', note: '说明', li: '列表项', ul: '无序列表', ol: '有序列表', codeblock: '代码块', section: '章节', b: '粗体文字', i: '斜体文字', codeph: '行内代码', ph: '短语' };
    /** @type {Target|null} */
    let target = null;
    /** @type {string|null} */
    let selectedKey = null;
    /** @type {HTMLTableCellElement[]} */
    const activeHeadings = [];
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
        if (blocked) hint(blocked);
        const visual = cell && element.closest('td,th');
        const section = visual?.parentElement?.parentElement;
        if (visual instanceof HTMLTableCellElement && section instanceof HTMLTableSectionElement) {
          const head = visual.closest('table')?.tHead;
          const row = visual.parentElement;
          if (row instanceof HTMLTableRowElement && grid) {
            const heading = head?.rows[head.rows.length - 1]?.cells[visual.cellIndex];
            if (heading) activeHeadings.push(heading);
            const part = section === head ? '表头' : '正文';
            location.textContent = part + '第 ' + (row.sectionRowIndex + 1) + ' 行 · 第 ' + (visual.cellIndex + 1) + ' 列';
          } else {
            for (const pos of positions(section)) {
              if (pos.cell !== visual) continue;
              const part = section === head ? '表头' : '正文';
              location.textContent = part + '第 ' + spanLabel(pos.index, pos.limit) + ' 行 · 第 ' + spanLabel(pos.column, pos.end) + ' 列';
              if (head) for (const header of positions(head)) {
                if (header.column < pos.end && header.end > pos.column) activeHeadings.push(header.cell);
              }
              break;
            }
          }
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
          hint('1* 表示等分列宽，2* 表示两倍比例，30mm 表示固定宽度。');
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
    return { render, context };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaInspector = api;
})(typeof window === 'undefined' ? globalThis : window);
