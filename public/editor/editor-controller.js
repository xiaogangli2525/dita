// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  const documentStore = typeof module !== 'undefined' ? require('../document-store') : root.DitaDocumentStore;
  const review = typeof module !== 'undefined' ? require('../review/review') : root.DitaReview;
  const mapAuthor = typeof module !== 'undefined' ? require('./map-author-controller') : root.DitaMapAuthorController;
  const loader = typeof module !== 'undefined' ? require('../workspace/document-loader') : root.DitaDocumentLoader;

  // Coordinates Source/Author/Map surfaces around one document history. View
  // callbacks are injected; state and source rules remain in their own modules.
  /**
   * @typedef {import('../data-contracts').DocumentState} FileState
   * @typedef {import('../data-contracts').EditorSelection} SavedSelection
   * @typedef {import('../data-contracts').WorkspaceState} Workspace
   * @typedef {Parameters<typeof mapAuthor.createController>[0]} MapPorts
   * @typedef {Parameters<typeof loader.createDocumentLoader>[0]} LoaderPorts
   * @typedef {import('../review/review-contracts').ReviewControllerPorts} ReviewPorts
   * @typedef {{record?:boolean,updateEditor?:boolean,render?:boolean,origin?:string,
   * historyMeta?:import('../data-contracts').HistoryMeta,group?:import('../data-contracts').HistoryGroup}} EditOptions
   * @param {{state:Workspace & ReviewPorts['state'] & {suppressVisualInput:boolean,selectedVisualElement:Element|null},
   * session:MapPorts['session'] & LoaderPorts['session'] & {setHistoryTarget(path:string):void,setMode(mode:Workspace['mode']):void},
   * dom:MapPorts['dom'] & ReviewPorts['dom'] & Record<'editorPane'|'visualPane'|'reviewPane'|'htmlPreviewPane'|'mdPreviewPane'|'contextToolbar',HTMLElement>
   * & Record<'undoButton'|'redoButton'|'authorUndoButton'|'authorRedoButton'|'sourceButton'|'visualButton'|'previewButton'|'reviewButton'|'insertElementButton'|'formatButton', HTMLButtonElement>,
   * ditaCore:typeof import('../app-core'), events:MapPorts['events'] & LoaderPorts['events'] & {emit(name:'document:changed',file:FileState):void},
   * setStatus:MapPorts['setStatus'],validateXml:MapPorts['validateXml'],api:MapPorts['api'],
   * tracking?:Pick<ReturnType<typeof import('./tracking').createController>,'prepare'|'active'>,
   * authorSelection?:Pick<ReturnType<typeof import('./author-selection').createController>,'bookmark'|'restore'|'prepareComposition'>}} A
   * @param {{documentLabel?(file:FileState,parsed?:Document):string,renderTabs():void,renderOutline():void,
   * renderInspector(target:null):void,updateTree():void,refreshChrome():void,beforeModeChange?():void,modeChanged?():void}} views
   */
  function createEditorController(A, views) {
    const { state, session, dom, ditaCore, setStatus, validateXml, events, api: workspaceClient } = A;
    const { documentLabel = file => file.path, renderTabs, renderOutline, renderInspector, updateTree,
      refreshChrome: updateDocumentChrome, beforeModeChange, modeChanged } = views;
    /** @type {ReturnType<typeof import('./input-history').createController>|null} */
    let inputHistory = null;
    /** @param {string} path */
    const topicSurface = path => mapController.surface(path);
    const documents = loader.createDocumentLoader({ state, session, api: workspaceClient, events });
    /** @param {FileState} file */
    function surfaceFor(file) {
      if (state.activePath === file.path && /\.ditamap$/i.test(file.path)) {
        const title = dom.visualEditor.querySelector('[data-map-title]');
        return title instanceof HTMLElement ? title : null;
      }
      return state.activePath === file.path ? dom.visualEditor :
        topicSurface(file.path);
    }
    /** @param {FileState} file @returns {SavedSelection|null} */
    function captureSelection(file) {
      if (state.mode === 'editor' && state.activePath === file.path) return { mode: 'editor', path: file.path, start: dom.editor.selectionStart, end: dom.editor.selectionEnd, direction: dom.editor.selectionDirection, scrollTop: dom.editor.scrollTop, scrollLeft: dom.editor.scrollLeft };
      const surface = state.mode === 'visual' && surfaceFor(file), bookmark = surface && A.authorSelection?.bookmark(surface);
      return bookmark ? { mode: 'visual', path: file.path, bookmark } : null;
    }
    /** @param {FileState} file @param {SavedSelection|null|undefined} saved */
    function restoreSelection(file, saved) {
      if (!saved || saved.mode !== state.mode || saved.path !== file.path) return;
      if (saved.mode === 'editor') { dom.editor.focus(); dom.editor.setSelectionRange(saved.start, saved.end, saved.direction); dom.editor.scrollTop = saved.scrollTop; dom.editor.scrollLeft = saved.scrollLeft; }
      else { const surface = surfaceFor(file); if (surface) A.authorSelection?.restore(surface, saved.bookmark); }
    }
    /** @param {FileState} file */
    function ensureHistory(file) {
      return documentStore.historyOf(file);
    }

    function historyTargetFile() {
      const active = state.filesMap.get(state.activePath);
      if (!active) return null;
      const candidate = state.filesMap.get(state.historyTargetPath);
      if (candidate && candidate.path !== active.path && /\.ditamap$/i.test(active.path) && state.mapAuthorPaths?.has(candidate.path)) return candidate;
      return active;
    }

    function updateHistoryButtons() {
      const file = historyTargetFile();
      const history = file ? ensureHistory(file) : null;
      if (dom.undoButton) dom.undoButton.disabled = !history || history.undo.length === 0;
      if (dom.redoButton) dom.redoButton.disabled = !history || history.redo.length === 0;
      if (dom.authorUndoButton) dom.authorUndoButton.disabled = !history || history.undo.length === 0;
      if (dom.authorRedoButton) dom.authorRedoButton.disabled = !history || history.redo.length === 0;
    }

    /** @param {FileState} file @param {{updateEditor?:boolean}} [options] */
    function refreshFileViews(file, { updateEditor = true } = {}) {
      if (file) mapController.scheduleRefresh(file);
      if (!file) return;
      if (state.activePath !== file.path) {
        const active = state.filesMap.get(state.activePath);
        if (active && /\.ditamap$/i.test(active.path) && ['visual', 'preview', 'review'].includes(state.mode) && state.mapAuthorPaths?.has(file.path)) {
          const surface = topicSurface(file.path);
          if (surface) renderAuthorSurface(file, surface);
          else updateVisual(active);
          if (state.mode === 'review') renderMapReview(active);
        }
        return;
      }
      if (updateEditor) dom.editor.value = file.current;
      if (state.mode === 'visual' || state.mode === 'preview' || state.mode === 'review') {
        refreshVisual(file);
      }
      if (state.mode === 'review') {
        if (/\.ditamap$/i.test(file.path)) renderMapReview(file);
        else renderDiff(file, false);
      }
      renderTabs();
      updateHistoryButtons();
    }

    /** @param {FileState} file @param {import('../data-contracts').HistoryEntry} entry */
    function refreshHistoryTargetView(file, entry) {
      if (!file) return;
      if (entry?.mapTracking && mapController.refreshTracking(file, file.current === entry.before ? entry.after : entry.before)) return;
      if (state.mode === 'visual' && entry?.mapTitle && mapController.refreshTitle(file)) return;
      // Keep a long Map and its other Topics in place during Author undo/redo.
      const activeFile = state.filesMap.get(state.activePath);
      if (state.mode === 'visual') {
        const surface = activeFile === file && !/\.ditamap$/i.test(file.path) ? dom.visualEditor :
          topicSurface(file.path);
        if (surface) { renderAuthorSurface(file, surface); return; }
      }
      refreshFileViews(file);
    }

    /** @param {FileState} file @param {string} content @param {EditOptions} [options] @returns {boolean} */
    function setFileContent(file, content, { record = true, updateEditor = true, historyMeta, group, render = true, origin = 'edit' } = {}) {
      if (!file) return false;
      if (origin === 'edit') content = A.tracking?.prepare(file, content) ?? content;
      const previous = file.current;
      if (origin === 'tracking' && /\.ditamap$/i.test(file.path) && content !== previous) {
        historyMeta = { ...historyMeta, mapTracking: true };
      }
      if (!documentStore.editDocument(file, content, { record, historyMeta, group })) return false;
      if (!historyMeta?.reviewSource) rebaseReviewEdit(file, previous);
      if (file.path === state.activePath || (/\.ditamap$/i.test(state.activePath) && state.mapAuthorPaths?.has(file.path))) {
        session.setHistoryTarget(file.path);
      }
      if (render && !(historyMeta?.mapTracking && mapController.refreshTracking(file, previous))) refreshFileViews(file, { updateEditor });
      events.emit('document:changed', file);
      return true;
    }

    function undoFile() {
      const file = historyTargetFile();
      if (!file) return;
      const entry = documentStore.travelHistory(file, 'undo');
      if (!entry) return;
      if (entry.reviewDecisionsBefore) restoreDecisions(entry.reviewDecisionsBefore, file, entry.reviewInManual, entry.reviewSource);
      refreshHistoryTargetView(file, entry); restoreSelection(file, entry.selectionBefore); events.emit('document:changed', file);
      setStatus('已撤销');
    }

    function redoFile() {
      const file = historyTargetFile();
      if (!file) return;
      const entry = documentStore.travelHistory(file, 'redo');
      if (!entry) return;
      if (entry.reviewDecisionsAfter) restoreDecisions(entry.reviewDecisionsAfter, file, entry.reviewInManual, entry.reviewSource);
      refreshHistoryTargetView(file, entry); restoreSelection(file, entry.selectionAfter); events.emit('document:changed', file);
      setStatus('已重做');
    }

    /** @param {FileState|undefined} file */
    function refreshVisual(file) {
      const suppressed = state.suppressVisualInput;
      state.suppressVisualInput = true;
      try { updateVisual(file); }
      finally { state.suppressVisualInput = suppressed; }
    }

    function updateActivePanes() {
      const file = state.filesMap.get(state.activePath);
      dom.editor.value = file?.current || '';
      dom.editor.disabled = !file;
      dom.visualEditor.contentEditable = file && state.mode === 'visual' && !/\.ditamap$/i.test(file.path) ? 'true' : 'false';
      refreshVisual(file);
      if (state.mode === 'review') {
        if (file && /\.ditamap$/i.test(file.path)) renderMapReview(file);
        else renderDiff(file);
      }
      renderOutline();
      renderInspector(null);
      updateHistoryButtons();
      updateDocumentChrome();
    }


    /** @param {Workspace['mode']} mode */
    function setMode(mode) {
      inputHistory?.breakAll();
      beforeModeChange?.();
      mapController.invalidate();
      session.setMode(mode);
      dom.editorPane.classList.toggle('active', mode === 'editor');
      // Review keeps the Author surface in the main column. The review pane is a
      // docked right sidebar, matching Oxygen Author's reading flow.
      dom.visualPane.classList.toggle('active', mode === 'visual' || mode === 'preview' || mode === 'review');
      // Reading reuses the Author rendering with all editing disabled.
      dom.reviewPane.classList.toggle('active', mode === 'review');
      dom.visualEditor?.classList.toggle('preview-editable', mode === 'preview');
      dom.htmlPreviewPane?.classList.remove('active');
      dom.mdPreviewPane?.classList.remove('active');
      for (const [button, buttonMode] of /** @type {const} */ ([[dom.sourceButton, 'editor'], [dom.visualButton, 'visual'], [dom.previewButton, 'preview']])) {
        button?.classList.toggle('active', mode === buttonMode);
      }
      dom.reviewButton?.classList.toggle('active', mode === 'review');
      for (const button of [dom.insertElementButton, dom.formatButton]) button.disabled = mode === 'preview' || mode === 'review';
      dom.contextToolbar.hidden = true;
      const file = state.filesMap.get(state.activePath);
      if (file && mode === 'editor') dom.editor.value = file.current;
      if (dom.visualEditor && (mode === 'review' || mode === 'preview')) {
        dom.visualEditor.contentEditable = 'false';
        for (const surface of dom.visualEditor.querySelectorAll('[contenteditable]')) if (surface instanceof HTMLElement) surface.contentEditable = 'false';
      } else if (dom.visualEditor && mode === 'visual' && file && !/\.ditamap$/i.test(file.path)) {
        dom.visualEditor.contentEditable = 'true';
      }
      if (file && (mode === 'visual' || mode === 'preview' || mode === 'review')) {
        refreshVisual(file);
      }
      if (file && mode === 'review') {
        if (/\.ditamap$/i.test(file.path)) renderMapReview(file);
        else renderDiff(file, false);
      }
      if (!file && mode === 'review') renderDiff(null);
      if (dom.contextToolbar) dom.contextToolbar.hidden = mode !== 'visual' || !state.selectedVisualElement;
      if (mode !== 'visual') renderInspector(null);
      if (mode === 'visual' || mode === 'preview') renderOutline();
      modeChanged?.();
    }


    const visualCore = ditaCore.createVisualApi(state, dom);

    /** @param {string} path */
    async function ensureMapAuthorFile(path) {
      return documents.load(path);
    }

    /** @param {FileState|null|undefined} file */
    function updateVisual(file, reviewMode = state.mode === 'review') {
      mapController.invalidate();
      if (state.selectedVisualElement?.classList) state.selectedVisualElement.classList.remove('author-selected');
      state.selectedVisualElement = null;
      if (!file) {
        dom.visualEditor.classList.remove('map-author-editor');
        dom.visualEditor.replaceChildren(document.createTextNode('\u672A\u6253\u5F00\u6587\u4EF6'));
        renderInspector(null);
        return;
      }
      if (/\.ditamap$/i.test(file.path)) {
        void mapController.render(file);
        return;
      }
      try {
        dom.visualEditor.classList.remove('map-author-editor');
        visualCore.updateVisualFromXml(file.current, reviewMode);
        events.emit('author:rendered');
        renderInspector(null);
      } catch (error) {
        dom.visualEditor.replaceChildren(document.createTextNode(`\u53EF\u89C6\u5316\u7F16\u8F91\u4E0D\u53EF\u7528\uFF1A${messageOf(error)}`));
        renderInspector(null);
      }
    }

    /** @param {Event} [event] */
    function syncVisualToModel(event) {
      if (state.suppressVisualInput || inputHistory?.pendingComposition(event)) return;
      if (state.mode !== 'visual') return;
      const file = state.filesMap.get(state.activePath);
      if (!file) return;
      if (event && 'inputType' in event && event.inputType === 'insertParagraph') {
        const surface = (event.target instanceof Element && event.target.closest('.map-topic-surface')) || dom.visualEditor;
        // Chromium clones XML IDs when Enter splits a paragraph or inline
        // element. Keep original source identities; only strip new duplicates.
        /** @type {Map<string,Element[]>} */
        const groups = new Map();
        for (const node of surface.querySelectorAll('[id]')) {
          const group = groups.get(node.id);
          if (group) group.push(node);
          else groups.set(node.id, [node]);
        }
        for (const nodes of groups.values()) {
          const original = nodes.find(node => node.ditaSourcePath !== undefined) || nodes[0];
          for (const node of nodes) if (node !== original && node.ditaSourcePath === undefined) node.removeAttribute('id');
        }
      }
      if (/\.ditamap$/i.test(file.path)) {
        mapController.sync(event);
        return;
      }
      try {
        const previous = file.current;
        if (dom.visualEditor.ditaSourceContent !== previous) throw new Error('正文已由其他操作更新，请重新打开后继续编写');
        const next = visualCore.visualToXml(previous, A.tracking?.active(file),
          content => root.DitaDocumentLabel?.preserveTitle(file, previous, content));
        if (next !== previous) {
          setFileContent(file, next, { updateEditor: false, render: false, ...inputHistory?.take(file) });
        }
        dom.visualEditor.ditaSourceContent = file.current;
        // Keep the live Author DOM in place while the user is typing. Rebuilding
        // it on every input would move the caret and drop the current selection;
        // Oxygen updates the source model separately from the editor surface.
        dom.editor.value = file.current;
        renderTabs();
        updateHistoryButtons();
        const surfaceLabel = '可视化编辑';
        setStatus(`${surfaceLabel}\u5DF2\u540C\u6B65\uFF1A${file.dirty ? '\u6709\u672A\u4FDD\u5B58\u4FEE\u6539' : '\u65E0\u4FEE\u6539'}`);
      } catch (error) {
        renderAuthorSurface(file, dom.visualEditor);
        setStatus(`\u53EF\u89C6\u5316\u7F16\u8F91\u540C\u6B65\u5931\u8D25\uFF1A${messageOf(error)}`, true);
      }
    }


    const { resetReviewSnapshot, renderDiff, renderMapReview, reviewAll, restoreDecisions, rebaseReviewEdit } = review.createReviewController({
      state, dom, ditaCore, setFileContent, updateVisual, renderTabs, updateHistoryButtons, setStatus, topicSurface
    });

    const mapController = mapAuthor.createController({ state, session, dom, ditaCore, api: workspaceClient, events, validateXml, setStatus }, {
      load: documents.load, documentLabel, setFileContent, trackingActive: file => A.tracking?.active(file),
      takeHistory: file => inputHistory?.take(file),
      renderAuthorSurface, renderTabs, updateTree, renderInspector,
      updateHistoryButtons, renderMapReview
    });

    /** @param {Event} [event] */
    function markDirty(event) {
      if (inputHistory?.pendingComposition(event)) return;
      const file = state.filesMap.get(state.activePath);
      if (!file || file.current === dom.editor.value) return;
      setFileContent(file, dom.editor.value, { updateEditor: false, ...inputHistory?.take(file) });
    }

    /** @param {FileState} file @param {SavedSelection|null} selection @param {CompositionEvent} event */
    function restoreCancelledComposition(file, selection, event) {
      const surface = event.target === dom.editor ? dom.editor : surfaceFor(file);
      if (!(event.target instanceof Node) || !surface?.contains(event.target)) return;
      const focused = surface.contains(document.activeElement);
      if (surface === dom.editor) dom.editor.value = file.current;
      else if (surface.matches('[data-map-title]')) mapController.refreshTitle(file);
      else renderAuthorSurface(file, surface, null, false);
      if (focused) restoreSelection(file, selection);
    }

    /** @param {FileState} file @param {HTMLElement} surface @param {HTMLElement|null} [rendered] */
    function renderAuthorSurface(file, surface, rendered, preserveCaret = true) {
      const scrollTop = dom.visualEditor.scrollTop, scrollLeft = dom.visualEditor.scrollLeft;
      const selection = root.getSelection(), current = selection?.rangeCount ? selection.getRangeAt(0) : null;
      let bookmark;
      if (preserveCaret && current && surface.contains(current.endContainer)) {
        const element = current.endContainer instanceof Element ? current.endContainer : current.endContainer.parentElement;
        const block = element?.closest('p,td,th,li,pre,h2,h3,h4') || surface;
        const prefix = current.cloneRange(); prefix.selectNodeContents(block); prefix.setEnd(current.endContainer, current.endOffset);
        bookmark = { path: block.ditaSourcePath, offset: prefix.toString().length };
      }
      rendered ||= ditaCore.createAuthorTopic(file.current, document, state.mode === 'review', file.path);
      surface.replaceChildren(...rendered.childNodes);
      surface.ditaSourceContent = file.current;
      if (state.mode === 'visual') ditaCore.watchLeaf(surface, file.current);
      events.emit('author:rendered');
      renderInspector(null); renderTabs(); updateHistoryButtons(); renderOutline();
      if (bookmark && selection) {
        const block = bookmark.path === undefined ? surface : Array.from(surface.querySelectorAll('*')).find(node => node.ditaSourcePath === bookmark.path) || surface;
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let node, remaining = bookmark.offset, last;
        while ((node = walker.nextNode())) {
          last = node;
          if (remaining <= (node.nodeValue?.length || 0)) break;
          remaining -= node.nodeValue?.length || 0;
        }
        const range = document.createRange();
        node ||= last;
        const marker = node?.parentElement?.closest('.fn-ref,[data-dita-source="fn"]');
        if (marker) range.setStartAfter(marker);
        else if (node) range.setStart(node, Math.min(remaining, node.nodeValue?.length || 0));
        else { range.selectNodeContents(block); range.collapse(false); }
        range.collapse(true); surface.focus({ preventScroll: true }); selection.removeAllRanges(); selection.addRange(range);
      }
      dom.visualEditor.scrollTop = scrollTop; dom.visualEditor.scrollLeft = scrollLeft;
      if (state.activePath === file.path) dom.editor.value = file.current;
    }

    /** @param {FileState} file @param {string} content @param {HTMLElement} surface @param {import('../data-contracts').AuthorEditSelection} [options] */
    function applyAuthorEdit(file, content, surface, { selectionBefore, selectionAfter } = {}) {
      const active = state.filesMap.get(state.activePath);
      const isTopic = active === file && surface === dom.visualEditor;
      const isMapTopic = /\.ditamap$/i.test(active?.path || '') && state.mapAuthorPaths.has(file?.path) &&
        dom.visualEditor.contains(surface) && surface.dataset.mapTopicPath === file.path;
      if (state.mode !== 'visual' || state.filesMap.get(file?.path) !== file || (!isTopic && !isMapTopic)) throw new Error('编写位置已变化，请重新选择正文位置');
      const parsed = ditaCore.parseXml(content);
      /** @type {SavedSelection|null} */
      const before = selectionBefore ? { mode: 'visual', path: file.path, bookmark: selectionBefore } : captureSelection(file);
      if (content === file.current) { if (selectionAfter) A.authorSelection?.restore(surface, selectionAfter); return; }
      const prepared = A.tracking?.prepare(file, content) ?? content;
      // Tracking may inject Oxygen markup. Only share the DOM for the exact rendered source.
      const renderedXml = prepared === content ? parsed : ditaCore.parseXml(prepared);
      const rendered = ditaCore.createAuthorTopic(prepared, document, false, file.path, renderedXml);
      if (!setFileContent(file, prepared, { origin: 'prepared', render: false, historyMeta: { selectionBefore: before } })) return;
      if (file.current === prepared) documentLabel(file, renderedXml);
      renderAuthorSurface(file, surface, rendered);
      if (selectionAfter) A.authorSelection?.restore(surface, selectionAfter);
      const entry = ensureHistory(file).undo.at(-1);
      if (entry && entry.after === file.current) entry.selectionAfter = captureSelection(file);
    }

    inputHistory = root.DitaInputHistory?.createController({ state, dom, events }, { capture: captureSelection, syncVisual: syncVisualToModel, syncSource: markDirty,
      prepareVisual(file) {
        const surface = surfaceFor(file);
        if (!surface || surface.matches('[data-map-title]')) return null;
        const report = (/** @type {unknown} */ error) => setStatus('未替换所选内容，' + messageOf(error), true);
        try {
          const replace = A.authorSelection?.prepareComposition(file, surface);
          return replace ? text => { try { replace(text); } catch (error) { report(error); } } : null;
        } catch (error) { return () => report(error); }
      },
      restoreCancelled: restoreCancelledComposition, undo: undoFile, redo: redoFile,
      resolve(target) {
        if (target === dom.editor && state.mode === 'editor') return state.filesMap.get(state.activePath);
        if (state.mode !== 'visual' || !(target instanceof Element) || !dom.visualEditor.contains(target)) return null;
        if (target.closest?.('[data-map-title]')) return state.filesMap.get(state.activePath);
        const path = target.closest('.map-topic-surface')?.getAttribute('data-map-topic-path') || state.activePath;
        return /\.ditamap$/i.test(path) ? null : state.filesMap.get(path);
      } });

    function reset() {
      inputHistory?.reset();
      mapController.reset();
    }
    // Input history and Map lifecycle subscribe to workspace changes themselves.
    return { setFileContent, undoFile, redoFile, updateHistoryButtons, updateActivePanes,
      setMode, ensureMapAuthorFile, topicSurface, updateVisual, syncVisualToModel, markDirty,
      resetReviewSnapshot, renderDiff, renderMapReview, reviewAll, applyAuthorEdit, reset };
  }
  const api = { createEditorController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaEditorController = api;
})(typeof window === 'undefined' ? globalThis : window);
