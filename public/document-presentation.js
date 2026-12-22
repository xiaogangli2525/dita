// @ts-check
'use strict';
(function (root) {
  // Presentation vocabulary shared by Author, content settings and delivery.
  // Labels are generated UI metadata, never authored XML children.
  /** @type {Readonly<Record<string, string>>} */
  const noteTypes = Object.freeze({ note: '说明', tip: '提示', important: '重要', attention: '关注', caution: '注意', warning: '警告', danger: '危险', notice: '须知', restriction: '限制', remember: '提醒', fastpath: '快捷方法', trouble: '故障排查', other: '其他' });
  /** @param {string} [type] @param {string} [other] */
  function note(type = 'note', other = '') {
    const tone = ['danger', 'warning'].includes(type) ? 'danger' : ['caution', 'attention', 'restriction', 'important'].includes(type) ? 'attention' : ['tip', 'fastpath'].includes(type) ? 'tip' : 'info';
    return { label: type === 'other' && other.trim() ? other.trim() : noteTypes[type] || '说明', tone };
  }
  const bodies = new Set(['body', 'conbody', 'refbody', 'taskbody']);
  const preformatted = new Set(['codeblock', 'msgblock', 'screen', 'pre', 'lines']);
  /** @type {Readonly<Record<string,number>>} */
  const pixels = { px: 1, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, pt: 96 / 72, pc: 16 };

  // CALS defaults omitted columns, missing widths and a bare * to one share.
  /** @param {string|null} [value] */
  function columnWidth(value) {
    const width = value?.trim() || '';
    const match = /^(\d+(?:\.\d+)?)(mm|cm|in|pt|pc|px|\*)$/.exec(width);
    const size = match ? Number(match[1]) : 0;
    if (!match || !size || !Number.isFinite(size)) return { fixed: 0, weight: 1 };
    return match[2] === '*' ? { fixed: 0, weight: size } : { fixed: size * pixels[match[2]], weight: 0 };
  }
  // Fit both editing and publication to the available container. Source
  // lengths remain unchanged in XML and in the column inspector.
  /** @param {(Element|null)[]} specs */
  function columnWidths(specs) {
    const columns = specs.map(spec => columnWidth(spec?.getAttribute('colwidth')));
    const total = columns.reduce((sum, item) => sum + item.fixed, 0);
    const weights = columns.reduce((sum, item) => sum + item.weight, 0);
    const flexible = columns.filter(item => item.weight).length;
    const fraction = (columns.length - flexible) / columns.length;
    return columns.map(({ fixed, weight }) => {
      if (weight) return { width: weight / weights * 100 + '%', fixed: 0 };
      const share = fixed / total;
      if (!flexible) return { width: share * 100 + '%', fixed: 0 };
      // Keep fixed lengths until the flexible columns have less than 6rem
      // each on average. On phones reserve their share of the available space.
      const width = 'min(' + fixed + 'px, max(' + fraction * share * 100 + 'cqi, ' + share * 100 + 'cqi - ' + flexible * share * 6 + 'rem))';
      return { width, fixed };
    });
  }

  const api = { columnWidths, columnWidth, noteTypes, note, preformatted, bodies };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentPresentation = api;
})(typeof window === 'undefined' ? globalThis : window);
