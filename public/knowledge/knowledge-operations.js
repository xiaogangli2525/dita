// @ts-check
'use strict';
(function (root) {
  /** @param {() => string} workspaceToken */
  function createOperations(workspaceToken) {
    /** @type {AbortController | null} */
    let active = null;
    /** @type {'idle' | 'sources' | 'checking' | 'publishing' | 'vectors'} */
    let phase = 'idle';
    function cancel() {
      const previous = active;
      active = null;
      phase = 'idle';
      previous?.abort();
    }
    /** @param {'sources' | 'checking' | 'publishing'} next */
    function begin(next) {
      cancel();
      const owner = workspaceToken(), controller = new AbortController();
      active = controller;
      phase = next;
      const current = () => active === controller && owner === workspaceToken();
      return {
        workspace: owner, signal: controller.signal, current,
        finish() {
          if (active !== controller) return false;
          active = null;
          phase = 'idle';
          return true;
        }
      };
    }
    return {
      begin, cancel,
      get phase() { return phase; },
      get busy() { return phase !== 'idle' && phase !== 'sources'; },
      /** @param {boolean} vectors */
      setVectorStage(vectors) {
        if (phase !== 'publishing' && phase !== 'vectors') return false;
        const next = vectors ? 'vectors' : 'publishing';
        if (phase === next) return false;
        phase = next;
        return true;
      }
    };
  }
  /** The server admits two knowledge requests. Drain both lanes before
   * verifying any receipt, returning on cancellation, or reporting a failure.
   * @template T
   * @param {readonly T[]} items
   * @param {() => boolean} current
   * @param {(item: T, index: number) => Promise<void>} visit
   */
  async function forEachSource(items, current, visit) {
    let next = 0, stopped = false;
    async function worker() {
      while (!stopped && next < items.length && current()) {
        const index = next++;
        try { await visit(items[index], index); }
        catch (error) { stopped = true; throw error; }
      }
    }
    const results = await Promise.allSettled([worker(), worker()]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  const api = { createOperations, forEachSource };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeOperations = api;
})(typeof window === 'undefined' ? globalThis : window);
