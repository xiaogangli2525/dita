// @ts-check
'use strict';
(function (root) {
  // Classic scripts keep the workbench buildless. Preload in parallel on
  // demand, then evaluate in dependency order, stopping at the first error.
  const manifest = Object.freeze({
    ai: Object.freeze([
      '/ai/ai-technical-review.js',
      '/ai/ai-edit-core.js',
      '/ai/ai-scan-evidence.js',
      '/ai/ai-scan-plan.js',
      '/ai/ai-scan-core.js',
      '/ai/ai-conversation.js',
      '/ai/ai-task-store.js',
      '/ai/ai-task-recovery.js',
      '/ai/ai-context.js',
      '/ai/ai-candidates.js',
      '/ai/ai-connection.js',
      '/ai/ai-scan-store.js',
      '/ai/ai-scan-queue.js',
      '/ai/ai-composer.js',
      '/ai/ai-scan-filters.js',
      '/ai/ai-scan-view.js',
      '/ai/ai-scan.js',
      '/ai/ai-proposal-view.js',
      '/ai/ai-authoring.js'
    ]),
    knowledge: Object.freeze([
      '/knowledge/knowledge-retrieval.js',
      '/knowledge/knowledge-search-profile.js',
      '/knowledge/knowledge-baud.js',
      '/knowledge/knowledge-evidence.js',
      '/knowledge/knowledge-search.js',
      '/knowledge/knowledge-structure.js',
      '/knowledge/knowledge-semantic.js',
      '/knowledge/knowledge-plan.js',
      '/knowledge/knowledge-metadata.js',
      '/knowledge/knowledge-document.js',
      '/knowledge/knowledge-highlights.js',
      '/knowledge/knowledge-reader-search.js',
      '/knowledge/knowledge-reader.js',
      '/knowledge/knowledge-limits.js',
      '/vendor/fflate.js',
      '/knowledge/knowledge-zip.js',
      '/knowledge/knowledge-package.js',
      '/knowledge/knowledge-capture.js',
      '/knowledge/knowledge-plans-ui.js',
      '/knowledge/knowledge-metadata-ui.js',
      '/knowledge/knowledge-source-data.js',
      '/knowledge/knowledge-operations.js',
      '/knowledge/knowledge-collection.js',
      '/knowledge/knowledge-batch.js',
      '/knowledge/knowledge-bulk-sources.js',
      '/knowledge/knowledge-sources.js',
      '/knowledge/knowledge-chunk-preview.js',
      '/knowledge/knowledge-index.js',
      '/knowledge/knowledge-publisher.js',
      '/knowledge/knowledge.js'
    ]),
    pdf: Object.freeze([
      '/delivery/template-pdf-v1.js',
      '/delivery/template-pdf.js'
    ]),
    word: Object.freeze([
      '/delivery/template-word.js'
    ])
  });
  /** @param {string} path @returns {Promise<void>} */
  function script(path) {
    return new Promise((resolve, reject) => {
      const element = document.createElement('script');
      element.src = path;
      element.onload = () => resolve();
      element.onerror = () => {
        element.remove();
        reject(Error('无法加载 ' + path + '，请重试'));
      };
      document.head.append(element);
    });
  }
  /** @param {readonly string[]} paths */
  function preload(paths) {
    const links = paths.map(path => {
      const link = document.createElement('link');
      link.rel = 'preload'; link.as = 'script'; link.href = path;
      document.head.append(link);
      return link;
    });
    return () => links.forEach(link => link.remove());
  }
  /** @param {typeof script} [append] @param {typeof preload} [hint] */
  function createLoader(append = script, hint = preload) {
    /** @type {Map<keyof typeof manifest, Promise<void>>} */
    const loading = new Map();
    /** @type {Set<string>} */
    const ready = new Set();
    /** @param {keyof typeof manifest} group */
    async function install(group) {
      const remaining = manifest[group].filter(path => !ready.has(path));
      const release = hint(remaining);
      try {
        for (const path of remaining) { await append(path); ready.add(path); }
      } finally { release(); }
    }
    /** @param {keyof typeof manifest} group */
    return function load(group) {
      const current = loading.get(group);
      if (current) return current;
      const operation = install(group).catch(error => { loading.delete(group); throw error; });
      loading.set(group, operation);
      return operation;
    };
  }
  const api = { load: createLoader(), createLoader, manifest };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaFeatureLoader = api;
})(typeof window === 'undefined' ? globalThis : window);
