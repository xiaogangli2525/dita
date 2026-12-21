// @ts-check
'use strict';
(function (root) {
  /**
   * Keep the original evidence order when the applied row leaves the filter.
   * The next actionable result may be on a page that hasn't been rendered yet.
   * @template {{key:string,state:'pending'|'applied'|'stale'|'verified'|'ignored'}} T
   * @param {readonly T[]} rows
   * @param {{state:string, query:string, text:(row:T)=>string, shown:number, after?:string}} options
   */
  function select(rows, { state, query, text, shown, after }) {
    const needle = query.trim().toLowerCase();
    const filtered = rows.filter(row => (state === 'all' || state === row.state) &&
      (!needle || text(row).toLowerCase().includes(needle)));
    let next = -1;
    if (after !== undefined) {
      const index = rows.findIndex(row => row.key === after);
      const candidates = new Set(filtered.filter(row => row.state === 'pending' && row.key !== after));
      for (let offset = 1; offset <= rows.length; offset++) {
        const target = rows[(index + offset) % rows.length];
        if (candidates.has(target)) { next = filtered.indexOf(target); break; }
      }
    }
    const limit = Math.max(shown, next + 1);
    return { filtered, items: filtered.slice(0, limit), total: filtered.length, next, limit };
  }
  /** @param {string|number} value */
  function cell(value) {
    // Both model output and quoted document text are untrusted in spreadsheets.
    const text = String(value).replaceAll('\0', '');
    const guard = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" : '';
    return '"' + guard + text.replaceAll('"', '""') + '"';
  }
  /** @param {(string|number)[][]} rows */
  function reviewCsv(rows) {
    const header = ['建议编号', '状态', '类型', '命令', '问题', '建议', '文件', '扫描时行号', '适用条件', '扫描时原文', '复核意见'];
    return '\uFEFF' + [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  const api = { select, reviewCsv };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiScanQueue = api;
})(typeof window === 'undefined' ? globalThis : window);
