// @ts-check
'use strict';
(function (root) {
  const store = typeof module !== 'undefined' ? require('./ai-task-store') : root.DitaAiTaskStore;
  /** @typedef {import('../data-contracts').ManualSnapshot} ManualSnapshot */
  /** @param {(path:string) => Promise<ManualSnapshot>} capture @param {(value:string) => Promise<string>} digest */
  function createRecovery(capture, digest) {
    /** @param {ManualSnapshot} snapshot */
    async function rememberManual(snapshot) {
      try { return { path: snapshot.path, stamp: await store.fingerprint(snapshot, digest) }; }
      catch { return { path: snapshot.path, stamp: null }; }
    }
    /** @param {{selected?: {path:string, source:string} | null, manual?: {path:string, stamp:string|null} | null, fromScan:boolean}} saved
     * @param {() => boolean} current */
    async function checkSources(saved, current) {
      let captured = null;
      let blocked = saved.fromScan ? '扫描来源需要重新核对，请从扫描报告重新选择，或基于当前原文开始新任务。' : '';
      try {
        if (saved.selected) {
          const topic = await capture(saved.selected.path);
          if (topic.content !== saved.selected.source) blocked = '原文已变化，旧提案只供查看。可先恢复文档草稿再重新打开 AI，或基于当前原文开始新任务。';
        }
        if (saved.manual && current()) {
          captured = await capture(saved.manual.path);
          if (!current()) return null;
          const latest = await rememberManual(captured);
          if (!saved.manual.stamp || latest.stamp !== saved.manual.stamp) blocked = '关联手册或型号设置已变化，旧提案只供查看，请基于当前原文开始新任务。';
        }
      } catch { blocked = '当前无法核对原文或关联来源，旧提案只供查看，请重新定位或开始新任务。'; }
      return current() ? { captured, blocked } : null;
    }
    return { rememberManual, checkSources };
  }
  const api = { createRecovery };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiTaskRecovery = api;
})(typeof window === 'undefined' ? globalThis : window);
