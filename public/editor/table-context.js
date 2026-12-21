// @ts-check
'use strict';
(function (root) {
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

  /** @param {HTMLTableCellElement} visual @param {HTMLTableSectionElement} section @param {boolean} grid */
  function describe(visual, section, grid) {
    /** @type {HTMLTableCellElement[]} */
    const activeHeadings = [];
    let label = '表格操作';
    const head = visual.closest('table')?.tHead;
    const row = visual.parentElement;
    if (row instanceof HTMLTableRowElement && grid) {
      const heading = head?.rows[head.rows.length - 1]?.cells[visual.cellIndex];
      if (heading) activeHeadings.push(heading);
      const part = section === head ? '表头' : '正文';
      label = part + '第 ' + (row.sectionRowIndex + 1) + ' 行 · 第 ' + (visual.cellIndex + 1) + ' 列';
    } else {
      for (const pos of positions(section)) {
        if (pos.cell !== visual) continue;
        const part = section === head ? '表头' : '正文';
        label = part + '第 ' + spanLabel(pos.index, pos.limit) + ' 行 · 第 ' + spanLabel(pos.column, pos.end) + ' 列';
        if (head) for (const header of positions(head)) {
          if (header.column < pos.end && header.end > pos.column) activeHeadings.push(header.cell);
        }
        break;
      }
    }
    return { label, headings: activeHeadings };
  }

  // These command tables use shaded body rows as section labels. Restrict
  // navigation to siblings so nested tables never supply the outer headings.
  /** @param {HTMLTableCellElement} visual @param {HTMLTableSectionElement} section
   * @param {(destination:HTMLTableCellElement)=>void} jump */
  function sectionLinks(visual, section, jump) {
    const row = visual.parentElement;
    if (section.tagName !== 'TBODY' || !(row instanceof HTMLTableRowElement)) return null;
    const groups = [];
    for (const marker of section.querySelectorAll(':scope > tr[data-dita-outputclass~="has_bgc"]')) {
      if (!(marker instanceof HTMLTableRowElement) || !marker.cells.length) continue;
      const title = Array.from(marker.cells, cell => cell.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean).join(' / ');
      if (title) groups.push({ title, index: marker.sectionRowIndex, destination: marker.cells[0] });
    }
    if (groups.length < 2) return null;
    const nav = document.createElement('nav'), heading = document.createElement('div');
    nav.className = 'table-sections';
    nav.setAttribute('aria-label', '表内定位');
    heading.textContent = '表内定位';
    const count = document.createElement('span');
    count.textContent = '共 ' + section.rows.length + ' 行';
    heading.append(count);
    nav.append(heading);
    const active = groups.findLast(group => group.index <= row.sectionRowIndex);
    for (const group of groups) {
      const button = document.createElement('button'), label = document.createElement('span'), number = document.createElement('span');
      button.type = 'button';
      button.title = group.title;
      label.textContent = group.title;
      number.textContent = '第 ' + (group.index + 1) + ' 行';
      button.append(label, number);
      if (group === active) button.setAttribute('aria-current', 'location');
      button.addEventListener('click', () => jump(group.destination));
      nav.append(button);
    }
    return nav;
  }

  // References live outside the editable projection and expire with the table.
  /** @param {HTMLTableCellElement} visual @param {HTMLTableSectionElement} section
   * @param {(destination:HTMLTableCellElement)=>void} jump
   * @param {WeakMap<HTMLTableSectionElement,{row:HTMLTableRowElement,offset:number}>} references */
  function rowTools(visual, section, jump, references) {
    const row = visual.parentElement;
    if (!(row instanceof HTMLTableRowElement) || section.tagName !== 'TBODY' || section.rows.length < 12) return null;
    const doc = section.ownerDocument, panel = doc.createElement('div'), form = doc.createElement('form');
    panel.className = 'table-row-tools';
    const label = doc.createElement('label'), input = doc.createElement('input');
    input.type = 'number'; input.min = '1'; input.max = String(section.rows.length); input.required = true;
    input.value = String(row.sectionRowIndex + 1);
    input.setAttribute('aria-label', '表格正文行号');
    label.append('第', input, '行 / ' + section.rows.length);
    const go = doc.createElement('button'); go.type = 'submit'; go.textContent = '跳转';
    form.append(label, go);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const target = section.rows[input.valueAsNumber - 1];
      if (!target) return;
      // Prefer the same displayed column even after horizontally merged rows.
      let column = 0;
      for (const pos of positions(section)) if (pos.cell === visual) { column = pos.column; break; }
      for (const pos of positions(section)) {
        if (pos.index === target.sectionRowIndex && pos.column <= column && pos.end > column) {
          jump(pos.cell); return;
        }
      }
      if (target.cells[0]) jump(target.cells[0]);
    });
    const pin = doc.createElement('button'), preview = doc.createElement('div');
    pin.type = 'button'; pin.textContent = '固定此行对照';
    preview.className = 'table-reference';
    function draw() {
      preview.replaceChildren();
      const saved = references.get(section);
      preview.hidden = !saved || saved.row.parentElement !== section;
      pin.hidden = saved?.row === row;
      if (!saved || preview.hidden) return;
      const reference = saved.row;
      const back = doc.createElement('button'), clear = doc.createElement('button'), actions = doc.createElement('div');
      back.type = clear.type = 'button';
      back.textContent = '回到第 ' + (reference.sectionRowIndex + 1) + ' 行';
      back.addEventListener('click', () => { if (reference.cells[0]) jump(reference.cells[0]); });
      clear.textContent = '取消固定';
      clear.addEventListener('click', () => { references.delete(section); draw(); pin.focus(); });
      actions.append(back, clear);
      const cells = doc.createElement('ol');
      cells.setAttribute('aria-label', '对照行内容');
      // Copy text and definition structure only, never links, IDs, editing
      // attributes or event handlers from the document.
      for (const cell of reference.cells) {
        const text = doc.createElement('li');
        if (!cell.querySelector(':scope > dl')) text.textContent = cell.innerText.trim() || '（空）';
        else for (const part of cell.childNodes) {
          if (!(part instanceof HTMLDListElement)) { text.append(part.textContent?.trim() ? part.textContent : ''); continue; }
          const list = doc.createElement('dl');
          const entries = Array.from(part.children).flatMap(child => child.getAttribute('data-dita-source') === 'plentry' ? Array.from(child.children) : [child]);
          for (const item of entries) {
            const line = doc.createElement(item.localName === 'dt' ? 'dt' : 'dd');
            line.textContent = item.textContent.trim();
            list.append(line);
          }
          text.append(list);
        }
        cells.append(text);
      }
      preview.append(actions, cells);
      cells.addEventListener('scroll', () => { if (cells.isConnected) saved.offset = cells.scrollTop; });
      if (saved.offset) queueMicrotask(() => { if (cells.isConnected) cells.scrollTop = saved.offset; });
    }
    pin.addEventListener('click', () => { references.set(section, { row, offset: 0 }); draw(); preview.querySelector('button')?.focus(); });
    panel.append(form, preview, pin);
    draw();
    return panel;
  }

  const api = { describe, sectionLinks, rowTools };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaTableContext = api;
})(typeof window === 'undefined' ? globalThis : window);
