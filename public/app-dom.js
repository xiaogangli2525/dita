// @ts-check
'use strict';
(function (root) {
  /** @param {Document} document */
  function createDom(document) {
    const dom = {
      rootPath: document.querySelector('#rootPath'),
      repositorySelect: document.querySelector('#repositorySelect'),
      branchSelect: document.querySelector('#branchSelect'),
      search: document.querySelector('#search'),
      sourceButton: document.querySelector('#sourceButton'),
      visualButton: document.querySelector('#visualButton'),
      previewButton: document.querySelector('#previewButton'),
      newDocumentButton: document.querySelector('#newDocumentButton'),
      formatButton: document.querySelector('#formatButton'),
      findReplaceButton: document.querySelector('#findReplaceButton'),
      insertElementSelect: document.querySelector('#insertElementSelect'),
      insertElementButton: document.querySelector('#insertElementButton'),
      undoButton: document.querySelector('#undoButton'),
      redoButton: document.querySelector('#redoButton'),
      authorUndoButton: document.querySelector('#authorUndoButton'),
      authorRedoButton: document.querySelector('#authorRedoButton'),
      validateButton: document.querySelector('#validateButton'),
      saveButton: document.querySelector('#saveButton'),
      saveAsButton: document.querySelector('#saveAsButton'),
      downloadButton: document.querySelector('#downloadButton'),
      htmlPreviewPane: document.querySelector('#htmlPreviewPane'),
      htmlPreviewFrame: document.querySelector('#htmlPreviewFrame'),
      closeHtmlPreviewButton: document.querySelector('#closeHtmlPreviewButton'),
      exportHtmlButton: document.querySelector('#exportHtmlButton'),
      previewHtmlButton: document.querySelector('#previewHtmlButton'),
      mdPreviewPane: document.querySelector('#mdPreviewPane'),
      mdPreviewContent: document.querySelector('#mdPreviewContent'),
      closeMdPreviewButton: document.querySelector('#closeMdPreviewButton'),
      exportMdButton: document.querySelector('#exportMdButton'),
      previewMdButton: document.querySelector('#previewMdButton'),
      reviewButton: document.querySelector('#reviewButton'),
      acceptAllButton: document.querySelector('#acceptAllButton'),
      rejectAllButton: document.querySelector('#rejectAllButton'),
      closeReviewButton: document.querySelector('#closeReviewButton'),
      status: document.querySelector('#status'),
      mapPicker: document.querySelector('#mapPicker'),
      mapToolbar: document.querySelector('#mapToolbar'),
      moveMapUpButton: document.querySelector('#moveMapUpButton'),
      moveMapDownButton: document.querySelector('#moveMapDownButton'),
      promoteMapButton: document.querySelector('#promoteMapButton'),
      demoteMapButton: document.querySelector('#demoteMapButton'),
      removeMapButton: document.querySelector('#removeMapButton'),
      addTopicrefButton: document.querySelector('#addTopicrefButton'),
      addTopicheadButton: document.querySelector('#addTopicheadButton'),
      tree: document.querySelector('#tree'),
      tabs: document.querySelector('#tabs'),
      editSearchPanel: document.querySelector('#editSearchPanel'),
      editFindInput: document.querySelector('#editFindInput'),
      editReplaceInput: document.querySelector('#editReplaceInput'),
      editFindCase: document.querySelector('#editFindCase'),
      editFindNextButton: document.querySelector('#editFindNextButton'),
      editReplaceButton: document.querySelector('#editReplaceButton'),
      editReplaceAllButton: document.querySelector('#editReplaceAllButton'),
      editFindCloseButton: document.querySelector('#editFindCloseButton'),
      editFindMeta: document.querySelector('#editFindMeta'),
      editor: document.querySelector('#editor'),
      editorPane: document.querySelector('#editorPane'),
      visualPane: document.querySelector('#visualPane'),
      visualEditor: document.querySelector('#visualEditor'),
      reviewPane: document.querySelector('#reviewPane'),
      reviewMeta: document.querySelector('#reviewMeta'),
      reviewScope: document.querySelector('#reviewScope'),
      reviewSwitchScope: document.querySelector('#reviewSwitchScope'),
      diff: document.querySelector('#diff'),
      inspector: document.querySelector('#inspector'),
      inspectorTitle: document.querySelector('#inspectorTitle'),
      menuPopup: document.querySelector('#menuPopup'),
      exportMenuButton: document.querySelector('#exportMenuButton'),
      inspectorToggleButton: document.querySelector('#inspectorToggleButton'),
      exportMenu: document.querySelector('#exportMenu'),
      viewTabs: Array.from(document.querySelectorAll('.view-tab')),
      mapView: document.querySelector('#mapView'),
      outlineView: document.querySelector('#outlineView'),
      searchView: document.querySelector('#searchView'),
      outline: document.querySelector('#outline'),
      outlineFilter: document.querySelector('#outlineFilter'),
      outlineCount: document.querySelector('#outlineCount'),
      outlineNoMatches: document.querySelector('#outlineNoMatches'),
      workspaceSearchInput: document.querySelector('#workspaceSearchInput'),
      workspaceSearchResults: document.querySelector('#workspaceSearchResults'),
      inspectorElement: document.querySelector('#inspectorElement'),
      attributesPanel: document.querySelector('#attributesPanel'),
      contextToolbar: document.querySelector('#contextToolbar')
    };

        return dom;
  }
  /** @param {string} id */
  function required(id) {
    const node = document.getElementById(id);
    if (!node) throw new Error('缺少界面元素 ' + id);
    return node;
  }

  /** @template {HTMLElement} T @param {string} id @param {new() => T} type @returns {T} */
  function control(id, type) {
    const node = required(id);
    if (!(node instanceof type)) throw new Error('控件类型不匹配 ' + id);
    return node;
  }
  const api = { createDom, required, control };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAppDom = api;
})(typeof window === 'undefined' ? globalThis : window);
