// @ts-check
'use strict';
importScripts('../vendor/fflate.js', 'knowledge-retrieval.js', 'knowledge-search-profile.js', 'knowledge-baud.js', 'knowledge-evidence.js', 'knowledge-search.js',
  'knowledge-structure.js', 'knowledge-semantic.js', 'knowledge-highlights.js', 'knowledge-reader-search.js', 'knowledge-reader.js', 'knowledge-limits.js',
  'knowledge-zip.js', 'knowledge-package.js', '../workspace/workspace-client.js', 'knowledge-index.js');
/** @type {ReturnType<typeof self.DitaKnowledgePackage.preparePackage> | null} */
let prepared = null;
/** @type {number | null} */
let activeId = null;
/** @type {AbortController | null} */
let controller = null;
/** @type {import('./knowledge-contracts').PublishMetric[]} */
let phases = [];
let phaseStart = 0, stage = '';
/** @param {import('./knowledge-contracts').PublishProgress} value */
function progress(value) {
  const now = performance.now();
  if (stage !== value.stage) {
    if (stage) phases.push({ stage, milliseconds: now - phaseStart });
    stage = value.stage; phaseStart = now;
  }
  self.postMessage({ id: activeId, type: 'progress', value });
}
function metrics() {
  return [...phases, ...(stage ? [{ stage, milliseconds: performance.now() - phaseStart }] : [])];
}
self.onmessage = async event => {
  /** @type {import('./knowledge-contracts').PublishMessage} */
  const data = event.data;
  if (data.type === 'cancel') {
    controller?.abort(); prepared = null; self.postMessage({ type: 'cancelled' }); return;
  }
  if (activeId !== null) { self.postMessage({ id: data.id, type: 'error', message: '发布任务正在运行' }); return; }
  activeId = data.id; controller = new AbortController(); phases = []; stage = '';
  try {
    /** @type {import('./knowledge-contracts').PublishJobs[keyof import('./knowledge-contracts').PublishJobs]['result']} */
    let value;
    if (data.action === 'prepare') {
      prepared = null;
      prepared = self.DitaKnowledgePackage.preparePackage(data.payload, progress, { takeOwnership: true });
      value = { ...prepared.measure(), title: prepared.book.title, model: prepared.book.model, sdkVersion: prepared.book.sdkVersion,
        manuals: prepared.manuals.length, chapters: prepared.manuals.reduce((sum, manual) => sum + manual.entries.length, 0) };
    } else {
      const publication = prepared;
      if (!publication) throw Error('发布内容已失效，请重新预览或导出');
      if (data.action === 'preview') value = { html: publication.html, ...publication.measure() };
      else if (data.action === 'download') {
        publication.measure();
        let generated;
        const compact = Boolean(data.payload.semantic && data.payload.compact);
        if (data.payload.semantic) {
          self.DitaWorkspaceClient.adopt(data.payload.token);
          const options = { api: self.DitaWorkspaceClient, manuals: publication.manuals, model: publication.book.model, compact, archiveOverhead: publication.archiveOverhead(compact),
            force: !!data.payload.force, signal: controller.signal };
          progress({ stage: 'estimate' });
          generated = await self.DitaKnowledgeIndex.publish({ ...options, onEstimate: estimate => publication.measure(estimate), onProgress: progress });
        }
        if (controller.signal.aborted) throw Object.assign(Error('已取消发布'), { name: 'AbortError' });
        const output = publication.build(generated?.index, { compact });
        value = { zip: output.zip, filename: output.filename, manifest: output.manifest,
          ...(generated ? { stats: generated.stats, warnings: generated.warnings } : {}) };
      } else throw Error('不支持的发布操作');
    }
    if (!controller.signal.aborted) self.postMessage({ id: data.id, type: 'result', value, metrics: metrics() });
  } catch (cause) {
    // Only the cancel command has already settled the UI request. A fetch or
    // body reader can also raise AbortError while the user is still waiting.
    if (!controller.signal.aborted) {
      const message = cause instanceof Error ? cause.message : String(cause);
      self.postMessage({ id: data.id, type: 'error', message });
    }
  } finally { activeId = null; controller = null; }
};
