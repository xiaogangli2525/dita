// @ts-check
'use strict';
(function (root) {
  /** @type {WeakMap<import('../contracts').DocumentState, { source: string, label: string }>} */
  const labels = new WeakMap();
  /** @param {import('../contracts').DocumentState} file @param {Document} [parsed] */
  function documentLabel(file, parsed) {
    if (!file) return '';
    const cached = labels.get(file);
    if (cached?.source === file.current) return cached.label;
    const xml = parsed ?? new DOMParser().parseFromString(file.current, 'application/xml');
    const title = xml.querySelector('parsererror') ? null : xml.querySelector('booktitle > mainbooktitle, :root > title');
    const label = title?.textContent?.trim() || file.path.split('/').pop() || file.path;
    labels.set(file, { source: file.current, label });
    return label;
  }
  // Only a verified body-only text patch can carry a cached title forward.
  /** @param {import('../contracts').DocumentState} file @param {string} previous @param {string} next */
  function preserveTitle(file, previous, next) {
    const cached = labels.get(file);
    if (cached?.source === previous && file.current === previous) cached.source = next;
  }
  root.DitaDocumentLabel = { documentLabel, preserveTitle };
})(window);
