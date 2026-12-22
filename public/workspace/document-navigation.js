// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').DocumentState} DocumentState */
  /** @typedef {import('../data-contracts').WorkspaceState} WorkspaceState */
  /** @typedef {import('../data-contracts').MapEntry} MapEntry */
  /**
   * @param {{state: Pick<WorkspaceState, 'activePath' | 'filesMap' | 'mapAuthorPaths' | 'maps' | 'mode' | 'selectedMap'>,
   * session: {activateDocument(path: string): void, closeDocument(path: string): void},
   * dom: {editor: HTMLTextAreaElement}, api: {readonly token: string},
   * events: {on(name: string, callback: () => void): unknown, emit(name: string, payload?: DocumentState | string): void},
   * ditaCore: {collectPreviewPaths(entries: readonly MapEntry[]): readonly MapEntry[]},
   * setMode(mode: WorkspaceState['mode']): void, ensureMapAuthorFile(path: string): Promise<DocumentState>,
   * setStatus(message: string, error?: boolean): void, shell?: {sidebar(open: boolean): void}, footnotes?: {setScope(path: string): void}}} A
   * @param {{renderTabs(): void, updateActivePanes(): void, updateHistoryButtons(): void, updateTree(): void}} views
   */
  function createController(A, { renderTabs, updateActivePanes, updateHistoryButtons, updateTree }) {
    const { state, session, dom, ditaCore, setMode, ensureMapAuthorFile, setStatus } = A;
    let openRevision = 0;
    A.events.on('workspace:willChange', () => { openRevision++; });
    A.events.on('file:opened', () => { openRevision++; });
    A.events.on('file:closed', () => { openRevision++; });
    /** @param {string} path */
    async function openFile(path, { preserveFootnotesScope = false } = {}) {
      const revision = ++openRevision, workspace = A.api.token;
      A.events.emit('file:opening', path);
      let file;
      try { file = await ensureMapAuthorFile(path); }
      catch (error) {
        if (revision !== openRevision || workspace !== A.api.token) return null;
        setStatus('打开失败：' + path + ' · ' + (error instanceof Error ? error.message : String(error)), true); throw error;
      }
      if (revision !== openRevision || workspace !== A.api.token || state.filesMap.get(path) !== file) return null;
      A.shell?.sidebar(false);
      session.activateDocument(path);
      if (!preserveFootnotesScope) {
        const manual = state.maps.find(map => map.path === state.selectedMap);
        const inManual = manual && ditaCore.collectPreviewPaths(manual.children || []).some(entry => entry.path === path);
        A.footnotes?.setScope(inManual ? manual.path : path);
      }
      const reviewableModes = ['visual', 'preview', 'review'];
      setMode(reviewableModes.includes(state.mode) ? state.mode : 'visual');
      renderTabs();
      updateActivePanes();
      updateHistoryButtons();
      updateTree();
      A.events.emit('file:opened', state.filesMap.get(path));
      const git = state.filesMap.get(path)?.gitStatus || 'unknown';
      setStatus(git === 'clean' ? 'Git\uFF1A\u65E0\u672A\u63D0\u4EA4\u4FEE\u6539' : `Git\uFF1A${git}`);
      return file;
    }

    /** @param {string} path @param {number} [start] @param {number} [end]
     * @param {string} [expected] @param {string} [expectedSource] */
    async function navigateToSource(path,start=0,end=start,expected,expectedSource) {
      const token=A.api.token,file=await openFile(path,{preserveFootnotesScope:true});
      if(token!==A.api.token||!file||state.activePath!==path)throw Error('打开位置已变化，请重新选择来源');
      if(expectedSource!==undefined&&file.current!==expectedSource)throw Error('原文已变化，请重新检查交付');
      if(expected!==undefined&&file.current.slice(start,end)!==expected)throw Error('内容已变化');
      // XML offsets include CRLF, whereas the textarea exposes LF only.
      const before = file.current.slice(0, start).replace(/\r\n?/g, '\n');
      const selectedEnd = end === start ? before.length : file.current.slice(0, end).replace(/\r\n?/g, '\n').length;
      setMode('editor');dom.editor.focus();dom.editor.setSelectionRange(before.length,selectedEnd);dom.editor.scrollTop=Math.max(0,before.split('\n').length-5)*22;
    }
    /** @param {string} path */
    function closeFile(path) {
      const file = state.filesMap.get(path);
      const wasActive = state.activePath === path;
      const pending = wasActive && /\.ditamap$/i.test(path)
        ? [...state.mapAuthorPaths].filter(name => name !== path && state.filesMap.get(name)?.dirty) : [];
      const warning = [
        file?.dirty ? `${path} 尚未保存，关闭将放弃该文件的修改。` : '',
        pending.length ? `有 ${pending.length} 个章节尚未保存。关闭手册后，这些章节将保留在独立标签中。取消可返回手册统一保存。` : ''
      ].filter(Boolean).join('\n');
      if (warning && !confirm(warning + '\n确定关闭？')) return;
      if (file?.dirty) A.events.emit('file:discarded', file);
      session.closeDocument(path); A.events.emit('file:closed', path);
      if (wasActive) {
        const nextMode = state.activePath ? state.mode : 'visual';
        setMode(nextMode);
        if (nextMode === 'editor') updateActivePanes();
      }
      renderTabs();
      updateTree();
    }

    return { openFile, closeFile, navigateToSource };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentNavigation = api;
})(typeof window === 'undefined' ? globalThis : window);
