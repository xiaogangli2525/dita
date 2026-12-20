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

  const api = { describe, sectionLinks };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaTableContext = api;
})(typeof window === 'undefined' ? globalThis : window);
