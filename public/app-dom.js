// @ts-check
'use strict';
(function (root) {
  /** @param {Document} document */
  function createDom(document) {
    /** @template {HTMLElement} T @param {string} id @param {new() => T} type */
    const element = (id, type) => control(id, type, document);
    /** @param {string} id */
    function optionalButton(id) {
      const node = document.getElementById(id);
      return node instanceof HTMLButtonElement ? node : null;
    }
    return {
      rootPath: element('rootPath', HTMLElement),
      repositorySelect: element('repositorySelect', HTMLSelectElement),
      branchSelect: element('branchSelect', HTMLSelectElement),
      search: element('search', HTMLInputElement),
      sourceButton: element('sourceButton', HTMLButtonElement),
      visualButton: element('visualButton', HTMLButtonElement),
      previewButton: element('previewButton', HTMLButtonElement),
      newDocumentButton: element('newDocumentButton', HTMLButtonElement),
      formatButton: element('formatButton', HTMLButtonElement),
      findReplaceButton: element('findReplaceButton', HTMLButtonElement),
      insertElementSelect: element('insertElementSelect', HTMLSelectElement),
      insertElementButton: element('insertElementButton', HTMLButtonElement),
      undoButton: element('undoButton', HTMLButtonElement),
      redoButton: element('redoButton', HTMLButtonElement),
      authorUndoButton: element('authorUndoButton', HTMLButtonElement),
      authorRedoButton: element('authorRedoButton', HTMLButtonElement),
      validateButton: element('validateButton', HTMLButtonElement),
      saveButton: element('saveButton', HTMLButtonElement),
      saveAsButton: optionalButton('saveAsButton'),
      downloadButton: optionalButton('downloadButton'),
      htmlPreviewPane: element('htmlPreviewPane', HTMLElement),
      htmlPreviewFrame: element('htmlPreviewFrame', HTMLIFrameElement),
      closeHtmlPreviewButton: element('closeHtmlPreviewButton', HTMLButtonElement),
      exportHtmlButton: optionalButton('exportHtmlButton'),
      previewHtmlButton: optionalButton('previewHtmlButton'),
      mdPreviewPane: element('mdPreviewPane', HTMLElement),
      mdPreviewContent: element('mdPreviewContent', HTMLElement),
      closeMdPreviewButton: element('closeMdPreviewButton', HTMLButtonElement),
      exportMdButton: optionalButton('exportMdButton'),
      previewMdButton: optionalButton('previewMdButton'),
      reviewButton: element('reviewButton', HTMLButtonElement),
      acceptAllButton: element('acceptAllButton', HTMLButtonElement),
      rejectAllButton: element('rejectAllButton', HTMLButtonElement),
      closeReviewButton: element('closeReviewButton', HTMLButtonElement),
      status: element('status', HTMLElement),
      mapPicker: element('mapPicker', HTMLElement),
      mapToolbar: element('mapToolbar', HTMLElement),
      moveMapUpButton: element('moveMapUpButton', HTMLButtonElement),
      moveMapDownButton: element('moveMapDownButton', HTMLButtonElement),
      promoteMapButton: element('promoteMapButton', HTMLButtonElement),
      demoteMapButton: element('demoteMapButton', HTMLButtonElement),
      removeMapButton: element('removeMapButton', HTMLButtonElement),
      addTopicrefButton: element('addTopicrefButton', HTMLButtonElement),
      addTopicheadButton: element('addTopicheadButton', HTMLButtonElement),
      tree: element('tree', HTMLElement),
      tabs: element('tabs', HTMLElement),
      editSearchPanel: element('editSearchPanel', HTMLElement),
      editFindInput: element('editFindInput', HTMLInputElement),
      editReplaceInput: element('editReplaceInput', HTMLInputElement),
      editFindCase: element('editFindCase', HTMLInputElement),
      editFindNextButton: element('editFindNextButton', HTMLButtonElement),
      editReplaceButton: element('editReplaceButton', HTMLButtonElement),
      editReplaceAllButton: element('editReplaceAllButton', HTMLButtonElement),
      editFindCloseButton: element('editFindCloseButton', HTMLButtonElement),
      editFindMeta: element('editFindMeta', HTMLElement),
      editor: element('editor', HTMLTextAreaElement),
      editorPane: element('editorPane', HTMLElement),
      visualPane: element('visualPane', HTMLElement),
      visualEditor: element('visualEditor', HTMLElement),
      reviewPane: element('reviewPane', HTMLElement),
      reviewMeta: element('reviewMeta', HTMLElement),
      reviewScope: element('reviewScope', HTMLSelectElement),
      reviewSwitchScope: element('reviewSwitchScope', HTMLButtonElement),
      diff: element('diff', HTMLElement),
      inspector: element('inspector', HTMLElement),
      inspectorTitle: element('inspectorTitle', HTMLElement),
      menuPopup: element('menuPopup', HTMLElement),
      exportMenuButton: element('exportMenuButton', HTMLButtonElement),
      inspectorToggleButton: element('inspectorToggleButton', HTMLButtonElement),
      exportMenu: document.getElementById('exportMenu'),
      viewTabs: Array.from(document.querySelectorAll('.view-tab')).filter(node => node instanceof HTMLElement),
      mapView: element('mapView', HTMLElement),
      outlineView: element('outlineView', HTMLElement),
      searchView: element('searchView', HTMLElement),
      outline: element('outline', HTMLElement),
      outlineFilter: element('outlineFilter', HTMLInputElement),
      outlineCount: element('outlineCount', HTMLElement),
      outlineNoMatches: element('outlineNoMatches', HTMLElement),
      workspaceSearchInput: element('workspaceSearchInput', HTMLInputElement),
      workspaceSearchResults: element('workspaceSearchResults', HTMLElement),
      inspectorElement: element('inspectorElement', HTMLElement),
      attributesPanel: element('attributesPanel', HTMLElement),
      contextToolbar: element('contextToolbar', HTMLElement)
    };
  }
  /** @param {string} id */
  function required(id, owner = document) {
    const node = owner.getElementById(id);
    if (!node) throw new Error('缺少界面元素 ' + id);
    return node;
  }

  /** @template {HTMLElement} T @param {string} id @param {new() => T} type @returns {T} */
  function control(id, type, owner = document) {
    const node = required(id, owner);
    if (!(node instanceof type)) throw new Error('控件类型不匹配 ' + id);
    return node;
  }
  const api = { createDom, required, control };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAppDom = api;
})(typeof window === 'undefined' ? globalThis : window);
