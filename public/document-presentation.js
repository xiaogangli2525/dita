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
  const api = { columnWidth, noteTypes, note, preformatted, bodies };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentPresentation = api;
})(typeof window === 'undefined' ? globalThis : window);
