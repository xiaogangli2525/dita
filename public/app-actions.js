// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {import('./data-contracts').DocumentState} FileState
   * @typedef {import('./data-contracts').EditorMode} Mode
   * @typedef {ReturnType<typeof DitaInspector.createController>} Inspector
   * @typedef {{show():void}} Panel
   * @typedef {{editor:HTMLTextAreaElement,visualEditor:HTMLElement,viewTabs:HTMLElement[],menuPopup:HTMLElement,
   * workspaceSearchInput:HTMLInputElement,search:HTMLInputElement,contextToolbar:HTMLElement,
   * repositorySelect:HTMLSelectElement,branchSelect:HTMLSelectElement,reviewScope:HTMLSelectElement,
   * htmlPreviewFrame:HTMLIFrameElement,htmlPreviewPane:HTMLElement,mdPreviewContent:HTMLElement,mdPreviewPane:HTMLElement}
   * & Record<'acceptAllButton'|'addTopicheadButton'|'addTopicrefButton'|'authorRedoButton'|'authorUndoButton'|
   * 'closeHtmlPreviewButton'|'closeMdPreviewButton'|'closeReviewButton'|'demoteMapButton'|
   * 'exportMenuButton'|'formatButton'|'insertElementButton'|
   * 'moveMapDownButton'|'moveMapUpButton'|'newDocumentButton'|'previewButton'|
   * 'promoteMapButton'|'redoButton'|'rejectAllButton'|'removeMapButton'|
   * 'reviewButton'|'saveButton'|'sourceButton'|'undoButton'|
   * 'validateButton'|'visualButton',HTMLButtonElement>
   * & Pick<ReturnType<typeof DitaAppDom.createDom>,'saveAsButton'|'downloadButton'|'exportHtmlButton'|'previewHtmlButton'|'exportMdButton'|'previewMdButton'>} Controls
   * @param {{state:Pick<import('./data-contracts').WorkspaceState,'activePath'|'filesMap'|'mode'|'selectedMap'> & {selectedVisualElement:Element|null},
   * dom:Controls, setStatus(text:string,error?:boolean):void,setFileContent(file:FileState,content:string):boolean,
   * setMode(mode:Mode):void,openFile(path:string):Promise<unknown>,closeFile(path:string):void,undoFile():void,redoFile():void,markDirty(event:Event):void,
   * syncVisualToModel(event:Event):void,renderDiff(file:FileState|undefined):void,renderMapReview(file:FileState):void,
   * reviewAll(accept:boolean):void,validateXml(content:string):{message:string},save:{saveCurrent():Promise<unknown>},
   * documents:ReturnType<typeof DitaDocuments.createDocumentController>,editorTools:{openFind():void},
   * maps:ReturnType<typeof DitaMapController.createMapController>,workspace:{busy:boolean,selectBranch():void,selectRepository():void},
   * inspector:Inspector, footnotes:{syncMode():void}, drafts:Panel,knowledgeBase:Panel,appearance:Panel,project:Panel,
   * aiAuthoring:Panel & {configure():void},shell:{showShortcuts():void,followSelection():void,sidebar(open:boolean):void},
   * previewMapHtml():void,exportMapToHtmlFile():void,previewMapMd():void,exportMapToMarkdownFile():void,openModelExport():void}} A
   * @param {Pick<ReturnType<typeof DitaWorkspaceView.createView>,'setActiveView'|'renderWorkspaceSearch'>} view */
  function createController(A, view) {
    const { state, dom, setStatus, setFileContent, setMode, undoFile, redoFile, markDirty, syncVisualToModel, renderDiff, renderMapReview, reviewAll } = A;
    const { setActiveView, renderWorkspaceSearch } = view;
    const saveFile = () => A.save.saveCurrent(), saveAsFile = () => A.documents.saveAsFile(), downloadFile = () => A.documents.downloadFile();
    const createNewDocument = () => A.documents.createNewDocument(), openFindReplace = () => A.editorTools.openFind();
    const { applyOperation: applyMapOperation, promptTarget: promptMapTarget, updateTree } = A.maps;
    const selectBranch = () => A.workspace.selectBranch(), selectRepository = () => A.workspace.selectRepository();
    const validateXml = A.validateXml, formatContent = root.DitaXmlSource.formatXml;
    /** @param {EventTarget|null|undefined} target */
    function selectedAuthorElement(target) {
      if (!(target instanceof Element) || !dom.visualEditor?.contains(target)) return null;
      const element = target.closest('[data-dita-source], .note, pre, img, table, li, ul, ol, h2, p');
      if (!element || element === dom.visualEditor || element.getAttribute('data-dita-body') === 'true') return null;
      return element;
    }

    function renderInspector(element = state.selectedVisualElement) {
      A.inspector.render(element);
      if (element) A.shell.followSelection();
    }
    /** @type {Parameters<Inspector['context']>[0][]} */
    const actions = ['row-before', 'row-after', 'row-delete', 'col-before', 'col-after', 'col-delete',
      'header', 'delete', 'remove', 'open-notes', 'edit-resource'];

    /** @type {Parameters<typeof DitaMenuController.createController>[0]['definitions']} */
    const menuDefinitions = {
      file: [['恢复草稿', () => A.drafts.show()], ['交付记录', () => root.DitaAppDom.required('releasesButton').click()], ['发布知识库', () => A.knowledgeBase.show()], ['新建文档', () => createNewDocument()], ['保存', () => saveFile(), 'Ctrl+S'], ['另存为', () => saveAsFile()], ['下载', () => downloadFile()], ['关闭当前文档', () => A.closeFile(state.activePath)]],
      edit: [['撤销', () => undoFile(), 'Ctrl+Z'], ['重做', () => redoFile(), 'Ctrl+Y'], ['查找和替换', () => openFindReplace(), 'Ctrl+F'], ['AI 辅助写作', () => A.aiAuthoring.show()], ['AI 模型连接', () => A.aiAuthoring.configure()], ['格式化 XML', () => dom.formatButton?.click()]],
      view: [['源码编辑', () => setMode('editor')], ['编写', () => setMode('visual')], ['阅读（只读）', () => setMode('preview')], ['文档导航', () => { A.shell.sidebar(true); setActiveView('map'); }], ['文档大纲', () => { A.shell.sidebar(true); setActiveView('outline'); }],
        ['切换专注模式', () => root.DitaAppDom.required('focusButton').click(), 'Alt+Shift+F', () => Boolean(state.activePath)],
        ['命令面板', () => root.DitaAppDom.required('commandButton').click(), 'Ctrl+Shift+P'], ['界面外观', () => A.appearance.show()]],
      dita: [['项目型号清单', () => A.project.show()], ['插入元素', () => dom.insertElementButton?.click()], ['XML 语法校验', () => dom.validateButton?.click()], ['审阅变更', () => setMode('review')]],
      help: [['快捷键', () => A.shell.showShortcuts()]]
    };

    for(const group of Object.values(menuDefinitions))for(const item of group){
      if(['保存','另存为','下载','关闭当前文档','查找和替换','源码编辑','编写','阅读（只读）','XML 语法校验'].includes(item[0]))item[3]=()=>Boolean(state.activePath);
      if(item[0]==='撤销')item[3]=()=>!dom.undoButton.disabled;
      if(item[0]==='重做')item[3]=()=>!dom.redoButton.disabled;
      if(item[0]==='格式化 XML')item[3]=()=>Boolean(state.activePath)&&!dom.formatButton.disabled;
      if(item[0]==='插入元素')item[3]=()=>Boolean(state.activePath)&&!dom.insertElementButton.disabled;
    }
    const palette = root.DitaCommandPalette.bind(menuDefinitions, () => A.workspace.busy, setStatus);
    const menus = root.DitaMenuController.createController({ popup:dom.menuPopup, buttons:[...document.querySelectorAll('.main-menu [data-menu]')].filter(node => node instanceof HTMLButtonElement), definitions:menuDefinitions, setStatus });
    document.addEventListener('click', event => {
      const tools = document.querySelector('.editing-tools');
      if (tools instanceof HTMLDetailsElement && event.target instanceof Node && !tools.contains(event.target)) tools.open = false;
    });
    root.DitaAppDom.required('welcomeOpen').addEventListener('click', () => {
      if (state.selectedMap) A.openFile(state.selectedMap).catch(error => setStatus(messageOf(error), true));
    });
    root.DitaAppDom.required('welcomeDrafts').addEventListener('click', () => A.drafts.show());
    root.DitaAppDom.required('welcomeFind').addEventListener('click', () => {
      setActiveView('search');
      A.shell.sidebar(true);
      dom.workspaceSearchInput.focus();
      dom.workspaceSearchInput.select();
    });
    document.getElementById('welcomeNewButton')?.addEventListener('click', createNewDocument);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      menus.close();
    });

    dom.editor.addEventListener('input', markDirty);
    dom.visualEditor.addEventListener('input', syncVisualToModel);
    dom.visualEditor.addEventListener('click', event => {
      const element = selectedAuthorElement(event.target);
      if (!element || state.mode !== 'visual') return;
      event.stopPropagation();
      renderInspector(element);
      A.footnotes?.syncMode();
    });
    dom.visualEditor.addEventListener('keyup', event => {
      if (state.mode !== 'visual' || event.isComposing) return;
      // Keyboard events target the editing host. Structural actions must follow the caret.
      if (['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
        const node = root.getSelection()?.focusNode;
        const element = selectedAuthorElement(node instanceof Element ? node : node?.parentElement);
        if (element !== state.selectedVisualElement) { renderInspector(element); A.footnotes?.syncMode(); }
        return;
      }
      const element = selectedAuthorElement(event.target);
      if (element) { renderInspector(element); A.footnotes?.syncMode(); }
    });
    dom.visualEditor.addEventListener('focusout', () => {
      if (state.mode !== 'visual') renderInspector(null);
    });
    dom.search.addEventListener('input', () => updateTree(dom.search.value));
    for (const button of dom.viewTabs || []) button.addEventListener('click', () => setActiveView(button.dataset.view || 'map'));
      for (const tl of dom.viewTabs || []) tl.addEventListener('keydown', (e) => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
        e.preventDefault();
        const tabs = dom.viewTabs || [];
        const idx = tabs.indexOf(tl);
        const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:e.key === 'ArrowLeft' ? (idx - 1 + tabs.length) % tabs.length : (idx + 1) % tabs.length;
        tabs[next].focus();
        setActiveView(tabs[next].dataset.view || 'map');
      });
    dom.workspaceSearchInput?.addEventListener('input', () => renderWorkspaceSearch(dom.workspaceSearchInput.value));
    dom.contextToolbar?.addEventListener('click', event => {
      const button = event.target instanceof Element && event.target.closest('button[data-context-action]');
      if (!button || !dom.contextToolbar.contains(button)) return;
      const action = actions.find(name => name === button.getAttribute('data-context-action'));
      if (action) A.inspector.context(action);
    });
    dom.sourceButton.addEventListener('click', () => setMode('editor'));
    dom.visualButton.addEventListener('click', () => setMode('visual'));
    dom.previewButton.addEventListener('click', () => setMode('preview'));
    dom.newDocumentButton?.addEventListener('click', createNewDocument);
    dom.validateButton.addEventListener('click', () => {
      const file = state.filesMap.get(state.activePath);
      if (!file) return;
      try {
        setStatus(validateXml(file.current).message);
      } catch (error) {
        setStatus(`\u6821\u9A8C\u5931\u8D25\uFF1A${messageOf(error)}`, true);
      }
    });
    dom.saveButton.addEventListener('click', saveFile);
    dom.saveAsButton?.addEventListener('click', saveAsFile);
    dom.downloadButton?.addEventListener('click', downloadFile);
    dom.previewHtmlButton?.addEventListener('click', () => A.previewMapHtml());
    dom.exportHtmlButton?.addEventListener('click', () => A.exportMapToHtmlFile());
    dom.closeHtmlPreviewButton?.addEventListener('click', () => { dom.htmlPreviewPane.classList.remove('active'); dom.htmlPreviewFrame.src = ''; setMode(state.mode); });
    dom.previewMdButton?.addEventListener('click', () => A.previewMapMd());
    dom.exportMdButton?.addEventListener('click', () => A.exportMapToMarkdownFile());
    dom.exportMenuButton?.addEventListener('click', (e) => { e.stopPropagation(); A.openModelExport(); });
    dom.closeMdPreviewButton?.addEventListener('click', () => { dom.mdPreviewPane.classList.remove('active'); dom.mdPreviewContent.innerHTML = ''; setMode(state.mode); });
    dom.branchSelect.addEventListener('change', selectBranch);
    dom.undoButton?.addEventListener('click', undoFile);
    dom.redoButton?.addEventListener('click', redoFile);
    dom.authorUndoButton?.addEventListener('click', undoFile);
    dom.authorRedoButton?.addEventListener('click', redoFile);
    dom.formatButton.addEventListener('click', () => {
      const file = state.filesMap.get(state.activePath);
      if (!file) return;
      try {
        setFileContent(file, formatContent(file.current));
        setStatus('\u5DF2\u683C\u5F0F\u5316');
      } catch (error) {
        setStatus(`\u683C\u5F0F\u5316\u5931\u8D25\uFF1A${messageOf(error)}`, true);
      }
    });
    dom.moveMapUpButton.addEventListener('click', () => applyMapOperation('moveUp'));
    dom.moveMapDownButton.addEventListener('click', () => applyMapOperation('moveDown'));
    dom.promoteMapButton.addEventListener('click', () => applyMapOperation('promote'));
    dom.demoteMapButton.addEventListener('click', () => applyMapOperation('demote'));
    dom.removeMapButton.addEventListener('click', () => {
      if (confirm('确定删除选中的 Map 节点吗？')) applyMapOperation('remove');
    });
    dom.addTopicrefButton.addEventListener('click', () => {
      const href = promptMapTarget();
      if (href) applyMapOperation('addTopicref', { href });
    });
    dom.addTopicheadButton.addEventListener('click', () => {
      const title = prompt('请输入分组标题：');
      if (title?.trim()) applyMapOperation('addTopichead', { title: title.trim(), sourcePath: '' });
    });
    dom.reviewButton.addEventListener('click', () => setMode('review'));
    dom.closeReviewButton.addEventListener('click', () => setMode('visual'));
    dom.acceptAllButton.addEventListener('click', () => reviewAll(true));
    dom.rejectAllButton.addEventListener('click', () => reviewAll(false));
    dom.reviewScope.addEventListener('change', () => {
      const file = state.filesMap.get(state.activePath);
      if (file && /\.ditamap$/i.test(file.path)) renderMapReview(file); else renderDiff(file);
    });
    dom.repositorySelect.addEventListener('change', selectRepository);

    document.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229 || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      if (event.shiftKey && event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyF') {
        event.preventDefault();
        if (!event.repeat && !A.workspace.busy) root.DitaAppDom.required('focusButton').click();
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault(); menus.close(); palette(); return;
      }
      if(A.workspace.busy){event.preventDefault();return;}
      // Leave native undo/redo available for the workspace search and other
      // controls; the shared history applies to the source and visual editors.
      const targetTag = event.target instanceof Element && event.target.tagName;
      if (targetTag && ['INPUT', 'SELECT', 'TEXTAREA'].includes(targetTag) && event.target !== dom.editor) return;
      const key = event.key.toLowerCase();
      if (key === 'f' || key === 'h') {
        event.preventDefault();
        openFindReplace();
        return;
      }
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) redoFile();
        else undoFile();
        return;
      }
      if (key === 'y' && !event.shiftKey) {
        event.preventDefault();
        redoFile();
        return;
      }
      if (key === 's' && !event.shiftKey) {
        event.preventDefault();
        saveFile();
      }
    });

    window.addEventListener('beforeunload', event => {
      if (!Array.from(state.filesMap.values()).some(file => file.dirty)) return;
      event.preventDefault();
      event.returnValue = '';
    });

    return { menus };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAppActions = api;
})(typeof window === 'undefined' ? globalThis : window);
