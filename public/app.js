// @ts-check
'use strict';
(() => {
  /** @typedef {Parameters<typeof DitaAppActions.createController>[0]} ActionPorts
   * @typedef {ReturnType<typeof DitaDocumentNavigation.createController>} Navigation
   * @typedef {Pick<ActionPorts,'save'|'documents'|'maps'|'drafts'|'knowledgeBase'|'appearance'|'aiAuthoring'|'inspector'|
   * 'previewMapHtml'|'exportMapToHtmlFile'|'previewMapMd'|'exportMapToMarkdownFile'|'openModelExport'> & {
   * project:ReturnType<typeof DitaProject.createProjectController>,authorNotes:ReturnType<typeof DitaAuthorNotes.createController>,
   * tracking:ReturnType<typeof DitaTracking.createController>,authorContext:ReturnType<typeof DitaAuthorContext.createController>,
   * authorSelection:ReturnType<typeof DitaAuthorSelection.createController>,shell:ReturnType<typeof DitaWorkspaceShell.createController>,
   * footnotes:ReturnType<typeof DitaFootnotes.createPanel>,editorTools:ActionPorts['editorTools'] & {syncMode():void},
   * releaseExportPreview():void}} Features
   * @typedef {Partial<Features> & Record<string,unknown> & {saving:boolean}} Host */
  /** @type {Host} */
  const A = window.DitaApp = Object.assign(window.DitaApp || {}, { saving: false });
  const ditaCore = window.DitaVisualCore, workspaceClient = window.DitaWorkspaceClient;
  const documentStore = window.DitaDocumentStore, events = window.DitaManualCore.createEvents();
  /** @type {Parameters<typeof DitaEditorController.createEditorController>[0]['state'] & {activeView:string}} */
  const state = {
    root: '',
    files: [],
    maps: [],
    selectedMap: '',
    selectedMapSourcePath: '',
    repositories: [],
    branches: [],
    currentBranch: '',
    capabilities: { persistence: 'filesystem', git: true },
    filesMap: new Map(),
    activePath: '',
    // Oxygen Author opens documents in the structured visual editor. Source is
    // an explicit secondary mode for XML-oriented work.
    mode: 'visual',
    suppressVisualInput: false,
    reviewGroups: new Map(),
    reviewDecisions: new Map(),
    reviewPath: '',
    reviewBaseline: '',
    reviewCurrent: '',
    activeView: 'map',
    selectedVisualElement: null,
    mapAuthorPaths: new Set(),
    historyTargetPath: ''
  };

  const session = window.DitaWorkspaceSession.createSession(state);

  const dom = window.DitaAppDom.createDom(document);
  const documentLabel = window.DitaDocumentLabel.documentLabel;
  const view = window.DitaWorkspaceView.createView({
    state, dom, ditaCore, documentLabel, isOpen: session.isOpen,
    get saving() { return A.saving; },
    get authorNotes() { return A.authorNotes; },
    get footnotes() { return A.footnotes; }
  }, {
    openFile: (...args) => openFile(...args),
    closeFile: (...args) => navigation.closeFile(...args),
    setMode: (...args) => setMode(...args)
  });
  const { updateDocumentChrome, setStatus, toast, renderTabs, renderOutline,
    renderWorkspaceSwitches, setActiveView } = view;

  /** @param {string} text */
  function validateXml(text) {
    ditaCore.parseXml(text);
    return { valid: true, message: 'XML 语法有效' };
  }
  /** @param {Element|null} element */
  function renderInspector(element) { A.inspector?.render(element); }
  /** @param {string} [filter] */
  function updateTree(filter) { return A.maps?.updateTree(filter); }
  function renderMapPicker() { return A.maps?.renderPicker(); }
  /** @param {Parameters<Navigation['openFile']>} args */
  function openFile(...args) { return navigation.openFile(...args); }

  // Preserve feature/proposal interfaces while keeping construction here.
  Object.assign(A, {
    state, session, dom, ditaCore, events, setStatus, toast, validateXml, openFile,
    theme: window.DitaTheme,
    api: workspaceClient, saving: false,
    downloadText: window.DitaBrowserFiles.downloadText,
    downloadXML: window.DitaBrowserFiles.downloadXML,
    refreshChrome: updateDocumentChrome,
    refreshFiles: () => { renderTabs(); updateHistoryButtons(); updateDocumentChrome(); },
    navigateToSource: (/** @type {Parameters<Navigation['navigateToSource']>} */ ...args) => navigation.navigateToSource(...args),
    prepareProposal: (/** @type {string} */ content, instruction = '') => documentStore.createProposal({
      file: state.filesMap.get(state.activePath), workspaceToken: workspaceClient.token,
      content, instruction
    }, validateXml),
    applyProposal: (/** @type {import('./data-contracts').PendingProposal} */ proposal) => documentStore.applyProposal(proposal, {
      file: state.filesMap.get(state.activePath), workspaceToken: workspaceClient.token
    }, validateXml, setFileContent),
    showLoading: view.showLoading,
    hideLoading: view.hideLoading
  });
  const editor = window.DitaEditorController.createEditorController(Object.freeze({
    state, session, dom, ditaCore, events, api: workspaceClient, setStatus, validateXml,
    get authorSelection() { return A.authorSelection; },
    get tracking() { return A.tracking; }
  }), {
    documentLabel, renderTabs, renderOutline, renderInspector, updateTree,
    refreshChrome: updateDocumentChrome,
    beforeModeChange: () => A.releaseExportPreview?.(),
    modeChanged: () => {
      events.emit('mode:changed');
      A.tracking?.sync(); A.shell?.syncMode(); A.footnotes?.syncMode(); A.authorNotes?.syncMode();
      A.editorTools?.syncMode(); A.authorContext?.hide(); A.footnotes?.hidePeek();
    }
  });
  const { setFileContent, setMode, updateHistoryButtons, updateActivePanes,
    ensureMapAuthorFile } = editor;
  Object.assign(A, { setFileContent, setMode, topicSurface: editor.topicSurface, applyAuthorEdit: editor.applyAuthorEdit });

  const navigation = window.DitaDocumentNavigation.createController({
    state, session, dom, ditaCore, events, api: workspaceClient,
    setMode, ensureMapAuthorFile, setStatus,
    get shell() { return A.shell; },
    get footnotes() { return A.footnotes; }
  }, { renderTabs, updateActivePanes, updateHistoryButtons, updateTree });
  const workspace = window.DitaWorkspaceController.createController({
    state, session, dom, events, api: workspaceClient, setStatus, toast,
    get project() { if (!A.project) throw Error('项目尚未初始化'); return A.project; },
    get footnotes() { return A.footnotes; },
    get saving() { return A.saving; },
    releaseExportPreview: () => A.releaseExportPreview?.()
  }, {
    renderWorkspaceSwitches, renderMapPicker, renderTabs, updateActivePanes,
    updateTree, setActiveView, setSwitching: view.setSwitching
  });
  A.workspace = workspace;
  window.DitaApplication.start(A, {
    maps: { ensureMapAuthorFile, renderTabs, documentLabel },
    documents: { renderTabs, updateActivePanes, updateTree,
      refreshWorkspaceTree: workspace.refreshWorkspaceTree },
    gitCommit: { closeFile: navigation.closeFile, refreshWorkspaceTree: workspace.refreshWorkspaceTree },
    remoteLibraries: {
      reloadWorkspace: workspace.reloadWorkspace,
      loadRepositories: workspace.loadRepositories,
      openManual: async (/** @type {string} */ path) => {
        session.selectMap(path); renderMapPicker(); updateTree(''); await openFile(path);
      }
    }
  });
  // The dynamic registry is complete only after all feature factories have run.
  /** @param {Host} host @returns {asserts host is Host & Features} */
  function checkFeatures(host) {
    for (const key of ['save', 'documents', 'maps', 'drafts', 'knowledgeBase', 'appearance', 'aiAuthoring',
      'inspector', 'project', 'authorNotes', 'tracking', 'authorContext', 'authorSelection', 'shell', 'footnotes',
      'editorTools', 'previewMapHtml', 'exportMapToHtmlFile', 'previewMapMd', 'exportMapToMarkdownFile',
      'openModelExport', 'releaseExportPreview']) {
      if (!host[key]) throw Error('功能尚未初始化：' + key);
    }
  }
  checkFeatures(A);
  window.DitaAppActions.createController({
    state, dom, setStatus, validateXml, setFileContent, setMode, openFile, closeFile: navigation.closeFile,
    undoFile: editor.undoFile,
    redoFile: editor.redoFile,
    markDirty: editor.markDirty,
    syncVisualToModel: editor.syncVisualToModel,
    renderDiff: editor.renderDiff,
    renderMapReview: editor.renderMapReview,
    reviewAll: editor.reviewAll,
    knowledgeBase: A.knowledgeBase,
    save: A.save, documents: A.documents, maps: A.maps, workspace,
    editorTools: A.editorTools, project: A.project, drafts: A.drafts,
    appearance: A.appearance, aiAuthoring: A.aiAuthoring, shell: A.shell, inspector: A.inspector, footnotes: A.footnotes,
    previewMapHtml: A.previewMapHtml,
    exportMapToHtmlFile: A.exportMapToHtmlFile,
    previewMapMd: A.previewMapMd,
    exportMapToMarkdownFile: A.exportMapToMarkdownFile,
    openModelExport: A.openModelExport
  }, view);
  const position = window.DitaReadingPosition.bind({ state, events, dom, session, openFile, setMode,
    selection: A.authorSelection, renderMapPicker, updateTree, setStatus });
  workspace.initialize().then(position.start);
})();
