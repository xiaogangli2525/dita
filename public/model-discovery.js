// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;
  const refs = typeof module !== 'undefined' ? require('./publication-resolver') : root.DitaPublicationResolver;
  /** @type {typeof import('./manual-core')} */
  const manual = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  // A workflow marker is not a model. This does not change publication rules.
  const isPlaceholder = manual.isModelMarker;
  /** @param {unknown} value */
  // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
  const isModel = value => typeof value === 'string' && Boolean(value) && value.length <= 80 && !isPlaceholder(value) && !/[\s()<>"'&/\\\x00-\x1f]/.test(value);
  /** @typedef {import('./data-contracts').XmlSourceElement} SourceElement
   * @param {ReadonlyMap<string,{current:string}>} files
   * @param {{keep:(node:SourceElement)=>boolean}|null} [profile] */
  function discover(files, profile) {
    /** @returns {Set<string>} */
    const names = () => new Set();
    const models = names(), tableModels = names(), pending = names(), ignored = names();
    /** @type {{model:string, path:string, kind:'product'|'table'}[]} */
    const evidence = [];
    /** @param {Pick<SourceElement,'children'>} node @param {string} name @returns {SourceElement[]} */
    const children = (node, name) => node.children.filter(/** @returns {child is SourceElement} */ child => child.kind === 'element' && (!name || child.name === name));
    /** @param {SourceElement} node */
    function tokens(node) {
      if (!node.attrs.product) return [];
      try { return manual.productValues(refs.decode(node.attrs.product)); }
      catch { return []; } // The publication check reports malformed syntax with a source path.
    }
    /** @param {SourceElement[]} nodes */
    const marked = nodes => nodes.some(node => { const values = tokens(node); return values.length > 0 && values.every(isPlaceholder); });
    /** @param {SourceElement[]} nodes */
    const excluded = nodes => Boolean(profile && nodes.some(node => !profile.keep(node)));
    /** @param {string} model @param {string} path @param {'product'|'table'} kind */
    function add(model, path, kind) {
      if (!isModel(model)) return;
      models.add(model); if (kind === 'table') tableModels.add(model);
      if (!evidence.some(item => item.model === model && item.path === path && item.kind === kind)) evidence.push({ model, path, kind });
    }
    for (const [path, file] of files) {
      const source = file.current;
      /** @param {SourceElement|import('./data-contracts').XmlSourceToken} node @returns {string} */
      function text(node) {
        if (node.kind === 'text') return refs.decode(source.slice(node.start, node.end));
        if (node.kind === 'cdata') return source.slice(node.start + 9, node.end - 3);
        if (node.kind !== 'element' || marked([node]) || excluded([node])) return '';
        return node.children.map(text).join('');
      }
      refs.walk(xml.inspectSource(source), /** @param {SourceElement} node @param {SourceElement[]} ancestors */ (node, ancestors) => {
        const lineage = [...ancestors, node];
        tokens(node).filter(isPlaceholder).forEach(value => ignored.add(value));
        if (excluded(lineage)) return;
        if (!marked(lineage)) tokens(node).forEach(model => add(model, path, 'product'));
        if (node.name !== 'tgroup') return;
        const header = children(children(node, 'thead')[0] || {children:[]}, 'row')[0];
        if (!header) return;
        const labels = children(header, 'entry').map(entry => text(entry).trim());
        // Only explicit applicability columns; never mine model names from prose.
        if (labels[0] !== '模组系列' || labels[1] !== '模组子型号') return;
        for (const body of children(node, 'tbody')) for (const row of children(body, 'row')) {
          const first = children(row, 'entry')[0]; if (!first) continue;
          const model = text(first).trim(); if (!isModel(model)) continue;
          if (marked([...lineage, body, row, first])) { pending.add(model); continue; }
          if (excluded([...lineage, body, row, first])) continue;
          add(model, path, 'table');
        }
      });
    }
    return { models: [...models].sort(), tableModels: [...tableModels].sort(), pending: [...pending].sort(), ignored: [...ignored].sort(), evidence };
  }
  const api = { discover, isModel, isPlaceholder };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaModelDiscovery = api;
})(typeof window === 'undefined' ? globalThis : window);
