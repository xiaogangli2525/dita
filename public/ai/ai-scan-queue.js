// @ts-check
'use strict';
(function (root) {
  /**
   * Keep the original evidence order when the applied row leaves the filter.
   * The next actionable result may be on a page that hasn't been rendered yet.
   * @template {{key:string,state:'pending'|'applied'|'stale'}} T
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
    return { items: filtered.slice(0, limit), total: filtered.length, next, limit };
  }
  const api = { select };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiScanQueue = api;
})(typeof window === 'undefined' ? globalThis : window);
