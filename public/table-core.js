// @ts-check
'use strict';
(function (root) {
  /** @param {Element} node @param {string} name */
  const children = (node, name) => Array.from(node?.children || []).filter(child => child.localName === name);
  /** @param {Element} table */
  function inspect(table, resizing = false) {
    const groups = children(table, 'tgroup'), group = groups[0];
    // A full-width AT heading does not change the column mapping in other rows.
    // Only width edits may pass these rows, never row/column structure commands.
    const spanned = table.querySelector('[namest],[nameend]');
    if (groups.length !== 1 || table.querySelector('table,namest,spanspec,[morerows],[spanname]') || (spanned && !resizing)) {
      throw new Error('合并单元格、嵌套表格或跨列定义暂不支持结构调整，请使用源码');
    }
    const rows = Array.from(group.querySelectorAll('row')), count = Number(group.getAttribute('cols'));
    const specs = children(group, 'colspec');
    const names = specs.map(spec => spec.getAttribute('colname')).filter(Boolean);
    const irregular = specs.length && (specs.length !== count || (!resizing && names.length !== count) ||
      new Set(names).size !== names.length || specs.some((spec,i) => spec.hasAttribute('colnum') && Number(spec.getAttribute('colnum')) !== i + 1));
    if (!Number.isInteger(count) || count < 1 || !rows.length || irregular) throw Error('此表格列定义不规则，请在源码中调整');
    for (const row of rows) {
      const entries = children(row,'entry');
      if (spanned && row.querySelector('[namest],[nameend]')) {
        const heading = entries[0];
        if (count > 1 && names.length === count && entries.length === 1 &&
            heading.getAttribute('namest') === names[0] && heading.getAttribute('nameend') === names[count-1]) continue;
        throw Error('表格包含不规则跨列，请在源码中调整');
      }
      if (entries.length !== count) throw Error('此表格列定义不规则，请在源码中调整');
      if (entries.some((entry,i) => entry.hasAttribute('colname') && entry.getAttribute('colname') !== specs[i]?.getAttribute('colname'))) {
        throw Error('此表格使用非连续列定位，请在源码中调整');
      }
    }
    return { group, rows, count, specs };
  }
  /** @param {Element} table @param {Element} cell @param {'row-before'|'row-after'|'row-delete'|'col-before'|'col-after'|'col-delete'|'header'|'width'} action @param {string} [value] */
  function apply(table, cell, action, value = '') {
    const { group, rows, count, specs } = inspect(table), doc = table.ownerDocument;
    const row = cell?.parentElement, index = row ? children(row, 'entry').indexOf(cell) : -1;
    if (!row?.parentElement || index < 0 || !rows.includes(row)) throw new Error('请先选择表格单元格');
    if (['row-before', 'row-after', 'row-delete'].includes(action)) {
      if (action === 'row-delete') {
        if (children(row.parentElement, 'row').length <= 1 && row.parentElement.localName === 'tbody') throw new Error('表格正文至少保留一行');
        const section = row.parentElement; row.remove(); if (!children(section, 'row').length) section.remove();
      } else {
        const fresh = doc.createElement('row');
        for (let i = 0; i < count; i++) fresh.appendChild(doc.createElement('entry'));
        row.parentElement.insertBefore(fresh, action === 'row-before' ? row : row.nextSibling);
      }
    } else if (action === 'header') {
      const from = row.parentElement, name = from.localName === 'thead' ? 'tbody' : 'thead';
      if (name === 'thead' && children(from, 'row').length <= 1) throw new Error('表格正文至少保留一行');
      let section = children(group, name)[0];
      if (!section) { section = doc.createElement(name); if (name === 'thead') group.insertBefore(section, children(group, 'tbody')[0]); else group.appendChild(section); }
      section.insertBefore(row, name === 'tbody' ? section.firstChild : null); if (!children(from, 'row').length) from.remove();
    } else if (action === 'width') {
      if (!/^(?:\d+(?:\.\d+)?(?:\*|mm|cm|in|pt|pc|px))$/.test(value || '') || parseFloat(value) <= 0) throw new Error('列宽请输入 1*、2* 或 30mm 等正数');
      if (!specs.length) for (let i = 0; i < count; i++) { const spec = doc.createElement('colspec'); spec.setAttribute('colname', 'c' + (i + 1)); spec.setAttribute('colwidth', '1*'); group.insertBefore(spec, children(group, 'thead')[0] || children(group, 'tbody')[0]); specs.push(spec); }
      specs[index].setAttribute('colwidth', value);
    } else if (['col-before', 'col-after', 'col-delete'].includes(action)) {
      const removing = action === 'col-delete', position = index + (action === 'col-after' ? 1 : 0);
      if (removing && count <= 1) throw new Error('表格至少保留一列');
      for (const item of rows) { const entries = children(item, 'entry'); if (removing) entries[index].remove(); else item.insertBefore(doc.createElement('entry'), entries[position] || null); }
      if (specs.length) {
        if (removing) specs[index].remove();
        else { const spec = doc.createElement('colspec'), names = new Set(specs.map(s => s.getAttribute('colname'))); let serial = 1; while (names.has('c' + serial)) serial++; spec.setAttribute('colname', 'c' + serial); spec.setAttribute('colwidth', '1*'); group.insertBefore(spec, specs[position] || children(group, 'thead')[0] || children(group, 'tbody')[0]); }
        children(group, 'colspec').forEach((spec, i) => { if (spec.hasAttribute('colnum')) spec.setAttribute('colnum', String(i + 1)); });
      }
      group.setAttribute('cols', String(count + (removing ? -1 : 1)));
    } else throw new Error('未知表格操作');
  }
  // CALS proportional weights and absolute lengths have different meanings.
  // Preserve their sum in a common unit, retaining each original unit on write.
  /** @param {Element} table @param {Element} cell */
  function columnPair(table, cell) {
    const {group, rows, count, specs} = inspect(table, true);
    const row = cell.parentElement, index = row ? children(row,'entry').indexOf(cell) : -1;
    if (!row || !rows.includes(row) || children(row,'entry').length !== count || index < 0 || index + 1 >= count) throw Error('请选择两列之间的分隔线');
    /** @type {Record<string,number>} */
    const units = {'*':1,mm:96/25.4,cm:96/2.54,in:96,pt:96/72,pc:16,px:1};
    /** @param {number} position */
    function read(position) {
      const raw = specs[position]?.getAttribute('colwidth')?.trim() || '1*';
      const match = /^(\d+(?:\.\d+)?)(\*|mm|cm|in|pt|pc|px)$/.exec(raw === '*' ? '1*' : raw);
      if (!match || !Number(match[1])) throw Error('请先在内容设置中指定有效列宽');
      return {size:Number(match[1]) * units[match[2]], unit:match[2]};
    }
    const left = read(index), right = read(index+1), sum = left.size + right.size;
    if ((left.unit === '*') !== (right.unit === '*')) throw Error('相邻列混用固定宽度和比例宽度，请在内容设置中分别调整');
    /** @param {number} size @param {string} unit */
    function format(size, unit) {
      const rounded = Number((size / units[unit]).toFixed(6));
      if (!Number.isFinite(rounded) || rounded <= 0 || rounded >= 1e21) throw Error('列宽超出可调整范围');
      return rounded + unit;
    }
    /** @param {number} ratio */
    function widths(ratio) {
      if (!(ratio > 0 && ratio < 1)) throw Error('请为两列保留可见宽度');
      return [format(sum * ratio,left.unit),format(sum * (1-ratio),right.unit)];
    }
    return {group, index, specs, count, widths};
  }
  const api = { inspect, apply, children, columnPair };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaTableCore = api;
})(typeof window === 'undefined' ? globalThis : window);
