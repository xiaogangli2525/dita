// @ts-check
'use strict';
(function (root) {
  const cancelled = () => Object.assign(Error('已取消发布'), { name: 'AbortError' });
  // One worker owns a sealed publication. Large HTML/index/vector objects stay
  // there; the UI receives progress, preview HTML on demand, or a final Blob.
  /** @param {{createWorker?:()=>Worker}} [config] */
  function createPublisher({ createWorker = () => new root.Worker('/knowledge/knowledge-publish-worker.js') } = {}) {
    /**
     * @typedef {import('./knowledge-contracts').PublishJobs} Jobs
     * @typedef {import('./knowledge-contracts').PublishOptions} Options
     */
    /** @type {Worker | null} */
    let worker = null;
    /** @type {{id:number, cleanup:()=>void, reject:(reason:unknown)=>void,
     * resolve:(value:Jobs[keyof Jobs]['result'] & {metrics:import('./knowledge-contracts').PublishMetric[]})=>void,
     * onProgress:NonNullable<Options['onProgress']>} | null} */
    let pending = null;
    let sequence = 0;
    /** @param {unknown} [reason] */
    function dispose(reason = cancelled()) {
      const old = worker, task = pending; worker = null; pending = null;
      task?.cleanup(); task?.reject(reason);
      if (!old) return;
      // Abort fetch first; terminate also interrupts synchronous ZIP/index work.
      const timer = setTimeout(() => old.terminate(), 100);
      old.onmessage = event => { if (event.data.type === 'cancelled') { clearTimeout(timer); old.terminate(); } };
      old.onerror = () => { clearTimeout(timer); old.terminate(); };
      try { old.postMessage({ type: 'cancel' }); } catch { clearTimeout(timer); old.terminate(); }
    }
    function ensureWorker() {
      if (worker) return worker;
      let next;
      try { next = createWorker(); } catch (cause) { throw Error('无法启动后台发布任务，请刷新页面后重试', { cause }); }
      worker = next;
      next.onmessage = ({ data }) => {
        if (worker !== next || !pending || pending.id !== data.id) return;
        if (data.type === 'progress') {
          try { pending.onProgress(data.value); } catch (cause) { dispose(cause); }
          return;
        }
        const task = pending; pending = null; task.cleanup();
        if (data.type === 'result') task.resolve({ ...data.value, metrics: data.metrics });
        else task.reject(Error(data.message || '后台发布响应无效，请重试'));
      };
      next.onerror = event => { event.preventDefault?.(); if (worker === next) dispose(Error('后台发布失败：' + (event.message || '请重新导出'))); };
      next.onmessageerror = () => { if (worker === next) dispose(Error('后台发布数据传输失败，请重新导出')); };
      return next;
    }
    /** @template {keyof Jobs} K
     * @param {K} action @param {Jobs[K]['payload']} payload @param {Options} [options]
     * @returns {Promise<Jobs[K]['result'] & { metrics:import('./knowledge-contracts').PublishMetric[] }>} */
    function run(action, payload, { signal, onProgress = () => {} } = {}) {
      if (signal?.aborted) return Promise.reject(cancelled());
      if (pending) return Promise.reject(Error('发布任务正在运行'));
      return new Promise((resolve, reject) => {
        let target;
        try { target = ensureWorker(); } catch (cause) { reject(cause); return; }
        const id = ++sequence, cancel = () => dispose();
        const cleanup = () => signal?.removeEventListener('abort', cancel);
        pending = { id, resolve: value => resolve(/** @type {Jobs[K]['result'] & {metrics:import('./knowledge-contracts').PublishMetric[]}} */ (value)), reject, onProgress, cleanup };
        signal?.addEventListener('abort', cancel, { once: true });
        try { target.postMessage({ id, action, payload }); }
        catch (cause) { dispose(cause); }
      });
    }
    /** @param {Jobs['prepare']['payload']} request @param {Options} [options] */
    const prepare = (request, options) => run('prepare', request, options);
    /** @param {Options} [options] */
    const preview = options => run('preview', null, options);
    /** @param {Jobs['download']['payload']} request @param {Options} [options] */
    const download = (request, options) => run('download', request, options);
    return { prepare, preview, download, dispose };
  }
  const api = { createPublisher };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgePublisher = api;
})(typeof window === 'undefined' ? globalThis : window);
