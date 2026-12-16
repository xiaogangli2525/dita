// @ts-check
'use strict';
(function (root) {
  /**
   * @param {HTMLInputElement} query
   * @param {HTMLSelectElement} category
   * @param {HTMLSelectElement} state
   * @param {() => void} refresh
   */
  function bind(query, category, state, refresh) {
    let committed = query.value, composing = false;
    /** @type {number | undefined} */
    let timer;
    function immediate() {
      window.clearTimeout(timer);
      refresh();
    }
    function schedule() {
      committed = query.value;
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 120);
    }
    function reset() {
      window.clearTimeout(timer);
      composing = false;
      query.value = committed = '';
      category.value = state.value = 'all';
    }
    category.addEventListener('change', immediate);
    state.addEventListener('change', immediate);
    // A scan batch may also trigger a render while the IME is showing candidates.
    query.addEventListener('compositionstart', () => {
      composing = true;
      window.clearTimeout(timer);
    });
    query.addEventListener('input', event => {
      if (!composing && !(event instanceof InputEvent && event.isComposing)) schedule();
    });
    query.addEventListener('compositionend', () => { composing = false; schedule(); });
    return {
      reset,
      get query() { return committed; },
      get category() { return category.value; },
      get state() { return state.value; },
      focusState() { state.focus({ preventScroll: true }); },
      showAll() { reset(); refresh(); query.focus(); }
    };
  }
  const api = { bind };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScanFilters = api;
})(typeof window === 'undefined' ? globalThis : window);
