// @ts-check
'use strict';
(function (root) {
  /** @type {typeof import('./xml-dom')} */
  const xml = typeof module !== 'undefined' ? require('./xml-dom') : root.DitaXmlDom;
  /** @type {typeof import('./author-renderer')} */
  const author = typeof module !== 'undefined' ? require('./author-renderer') : root.DitaAuthorRenderer;
  /** @type {typeof import('./author-source')} */
  const source = typeof module !== 'undefined' ? require('./author-source') : root.DitaAuthorSource;
  /** @type {typeof import('./oxygen-core')} */
  const oxygen = typeof module !== 'undefined' ? require('./oxygen-core') : root.DitaOxygenCore;
  /** @type {typeof import('./asset-core')} */
  const assets = typeof module !== 'undefined' ? require('./asset-core') : root.DitaAssetCore;
  /** @type {typeof import('./document-presentation')} */
  const presentation = typeof module !== 'undefined' ? require('./document-presentation') : root.DitaDocumentPresentation;
  /** @type {typeof import('./delivery/delivery-core')} */
  const deliveryFactory = typeof module !== 'undefined' ? require('./delivery/delivery-core') : root.DitaDeliveryCore;
  /** @type {typeof import('./diff-core')} */
  const diff = typeof module !== 'undefined' ? require('./diff-core') : root.DitaDiffCore;
  /** @typedef {import('./data-contracts').ExportInput} ExportInput */
  /** @type {{collectPreviewPaths:typeof import('./manual-core').collectPreviewPaths,
   * exportMapToHtml:(options:ExportInput)=>Promise<string>, exportMapToMarkdown:(options:ExportInput)=>Promise<string>,
   * ditaToMarkdown:(node:Node,context?:Parameters<ReturnType<typeof deliveryFactory.createDeliveryCore>['ditaToMarkdown']>[1])=>string, renderMarkdownToHtml:(md:string)=>string, highlightMarkdown:(md:string)=>string}} */
  const delivery = deliveryFactory.createDeliveryCore({ parseXml: xml.parseXml,
    normalizeOxyPIs: oxygen.normalizeOxyPIs, resolveAssetPath: assets.resolveAssetPath });

  /** @typedef {{visualEditor:HTMLElement}} EditorDom */
  // Compatibility constants for existing integrations.
  const BODY_TAGS = presentation.bodies;
  const INLINE_TAGS = new Set(['p', 'li', 'entry', 'dt', 'dd', 'note', 'title']);
  const SKIP_TAGS = new Set(['topic', 'concept', 'reference', 'task', 'body', 'conbody', 'refbody', 'taskbody', 'shortdesc', 'section', 'example', 'fig', 'dl', 'dli']);
  /** @param {string} content @param {Document} [documentRef] @param {boolean} [normalizeOxy] @param {string} [topicPath] @param {Document|null} [parsed] */
  function createAuthorTopic(content, documentRef = globalThis.document, normalizeOxy = false, topicPath = '', parsed = null) {
    return author.createAuthorTopic(content, documentRef, normalizeOxy, topicPath, parsed);
  }
  /** @param {Node} node @param {Document} [documentRef] @param {{topicPath:string,fnCounter:number}} [context] */
  function renderDitaNode(node, documentRef = globalThis.document, context) {
    return author.renderDitaNode(node, documentRef, context);
  }
  /** @param {unknown} _state @param {EditorDom} dom @param {string} content */
  function updateCurrentFromVisual(_state, dom, content, tracking = false) {
    return source.updateSource(content, dom.visualEditor, tracking);
  }
  /** @param {unknown} _state @param {EditorDom} dom @param {string} content */
  function updateVisualFromXml(_state, dom, content, documentRef = dom.visualEditor.ownerDocument, normalizeOxy = false, topicPath = '') {
    const container = author.createAuthorTopic(content, documentRef, normalizeOxy, topicPath);
    dom.visualEditor.replaceChildren(...container.childNodes);
    dom.visualEditor.ditaSourceContent = content;
    if (!normalizeOxy) source.watchLeaf(dom.visualEditor, content);
  }
  /** @param {Pick<import('./data-contracts').WorkspaceState,'filesMap'|'activePath'>} state @param {EditorDom} dom */
  function createVisualApi(state, dom) {
    return {
      /** @param {string} content @param {boolean} [normalizeOxy] */
      updateVisualFromXml(content, normalizeOxy) {
        updateVisualFromXml(state, dom, content, dom.visualEditor.ownerDocument, normalizeOxy, state.activePath || '');
      },
      /** @param {string} [content] @param {boolean} [tracking] @param {(next:string) => void} [onProse] */
      visualToXml(content, tracking = false, onProse) {
        const current = content ?? state.filesMap.get(state.activePath)?.current;
        if (current == null) throw Error('当前文档已关闭，请重新打开后再编辑');
        return source.updateSource(current, dom.visualEditor, tracking, onProse);
      }
    };
  }
  const api = {
    BODY_TAGS, INLINE_TAGS, SKIP_TAGS, VISUAL_TO_DITA: source.VISUAL_TO_DITA,
    stripDocType: xml.stripDocType, parseXml: xml.parseXml, serializeXmlNode: xml.serializeXmlNode, cloneDitaNode: xml.cloneDitaNode,
    visualElementToDita: source.visualElementToDita, updateDitaBody: source.updateDitaBody, updateCurrentFromVisual,
    watchLeaf: source.watchLeaf, updateVisualFromXml, createAuthorTopic, renderDitaNode, createVisualApi,
    lineDiff: diff.lineDiff, inlineDiff: diff.inlineDiff, groupDiffRows: diff.groupDiffRows, applyDiffGroups: diff.applyDiffGroups,
    normalizeOxyPIs: oxygen.normalizeOxyPIs, collectOxyTrackedChanges: oxygen.collectOxyTrackedChanges,
    collectPreviewPaths: delivery.collectPreviewPaths, exportMapToHtml: delivery.exportMapToHtml,
    exportMapToMarkdown: delivery.exportMapToMarkdown, ditaToMarkdown: delivery.ditaToMarkdown,
    renderMarkdownToHtml: delivery.renderMarkdownToHtml, highlightMarkdown: delivery.highlightMarkdown
  };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') root.DitaVisualCore = api;
})(typeof window === 'undefined' ? globalThis : window);
