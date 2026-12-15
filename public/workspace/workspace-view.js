// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').MapEntry} Entry
   * @typedef {import('../data-contracts').DocumentState} FileState
   * @typedef {{status:HTMLElement,visualEditor:HTMLElement,tabs:HTMLElement,viewTabs:Iterable<HTMLElement>,branchSelect:HTMLSelectElement,
   * repositorySelect:HTMLSelectElement,outline:HTMLElement,workspaceSearchInput:HTMLInputElement,workspaceSearchResults:HTMLElement,
   * mapView:HTMLElement,outlineView:HTMLElement,searchView:HTMLElement} & Record<'saveButton'|'saveAsButton'|'downloadButton'|'validateButton'|
   * 'sourceButton'|'visualButton'|'previewButton'|'reviewButton'|'exportMenuButton',HTMLButtonElement>} ViewElements
   * @param {{state:import('../data-contracts').WorkspaceState & {activeView:string},dom:ViewElements,ditaCore:typeof DitaVisualCore,
   * documentLabel(file:FileState):string,saving:boolean,authorNotes?:{syncMode():void},footnotes?:{scheduleRefresh():void}}} A
   * @param {{openFile(path:string):Promise<FileState|null>,closeFile(path:string):void,setMode(mode:'visual'|'preview'):void}} actions */
  function createView(A, { openFile, closeFile, setMode }) {
    const { state, dom, ditaCore } = A;
    /** @param {string} value */
    const fileNameFromPath = value => String(value || '').split('/').pop() || 'document.dita';
    /** @param {boolean} busy */
    function setSwitching(busy) {
      for (const node of document.querySelectorAll('.app-header,.layout')) if (node instanceof HTMLElement) node.inert = busy;
      document.querySelector('.layout')?.setAttribute('aria-busy', String(busy));
    }
    function updateDocumentChrome() {
      const file = state.filesMap.get(state.activePath);
      const title = document.getElementById('documentTitle');
      const location = document.getElementById('documentLocation');
      const badge = document.getElementById('documentSaveState');
      const empty = document.getElementById('welcomePanel');
      if (title) title.textContent = file ? A.documentLabel(file) : '你的文档工作台';
      if (location) location.textContent = file ? file.path : '选择一个文档，开始专注写作';
      if (badge) {
        const scope = new Set([state.activePath, ...(/\.ditamap$/i.test(state.activePath) ? state.mapAuthorPaths || [] : [])]);
        const dirty = [...scope].filter(path => state.filesMap.get(path)?.dirty).length;
        badge.textContent = A.saving ? '正在保存…' : dirty ? `${dirty} 个文档待保存` : file ? (state.capabilities.persistence === 'browser' ? '已保存到浏览器' : '已保存到磁盘') : '本地工作区';
        badge.dataset.state = A.saving ? 'saving' : dirty ? 'dirty' : 'saved';
      }
      const dirty = [...state.filesMap.values()].filter(item => item.dirty).length;
      const workspaceDirty = document.getElementById('workspaceDirty');
      if (workspaceDirty) workspaceDirty.textContent = dirty ? dirty + ' 个待保存' : '已保存';
      if (workspaceDirty) workspaceDirty.dataset.state = dirty ? 'dirty' : 'saved';
      if (empty) empty.hidden = Boolean(file);
      if (empty && !file) {
        const map = state.maps.find(item => item.path === state.selectedMap);
        const context = document.getElementById('welcomeContext'), heading = document.getElementById('welcomeTitle');
        const path = document.getElementById('welcomePath'), open = document.getElementById('welcomeOpen');
        if (context) context.textContent = map ? '当前手册' : '当前文档库';
        if (heading) heading.textContent = map?.title?.trim() || map?.name || map?.path || dom.repositorySelect?.selectedOptions[0]?.textContent || '文档工作台';
        if (path) path.textContent = map?.path || '查找已有文件，或从模板新建一篇文档。';
        if (open) open.hidden = !map;
      }
      for(const control of [dom.saveButton,dom.saveAsButton,dom.downloadButton,dom.validateButton,dom.sourceButton,dom.visualButton,dom.previewButton,dom.reviewButton,dom.exportMenuButton])if(control)control.disabled=!file;
      A.authorNotes?.syncMode();
      document.title = file ? `${fileNameFromPath(file.path)} · DITA Lite` : 'DITA Lite · 文档工作台';
    }

    /** @param {string} message */
    function setStatus(message, isError = false) {
      dom.status.textContent = message;
      dom.status.classList.toggle('status-error', isError);
      if (isError) console.error(message);
    }

    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let toastTimer;
    /** @param {string} message @param {string} [level] */
    function toast(message, level) {
      const el = document.getElementById('toast');
      if (!el) return;
      el.textContent = message;
      el.className = 'toast show toast-' + (level || 'info');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.className = 'toast'; }, 3000);
    }
    /** @param {string} view */
    function setActiveView(view) {
      state.activeView = view;
      const panels = { map: dom.mapView, outline: dom.outlineView, search: dom.searchView };
      for (const [name, panel] of Object.entries(panels)) {
        if (!panel) continue;
        panel.hidden = name !== view;
        panel.classList.toggle('active', name === view);
      }
      for (const button of dom.viewTabs || []) { const active=button.dataset.view===view;button.classList.toggle('active',active);button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;button.id='navigationTab-'+button.dataset.view;button.setAttribute('aria-controls',button.dataset.view+'View'); }
      for(const [name,panel]of Object.entries(panels)){panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','navigationTab-'+name);}
      if (view === 'outline') renderOutline();
      if (view === 'search') renderWorkspaceSearch(dom.workspaceSearchInput?.value || '');
    }

    function renderOutline() {
      if (!dom.outline) return;
      dom.outline.replaceChildren();
      const file = state.filesMap.get(state.activePath);
      if (!file || /\.ditamap$/i.test(file.path)) {
        const empty = document.createElement('div');
        empty.className = 'outline-empty';
        empty.textContent = file ? 'Map 文档没有 Author 大纲。' : '打开文档后显示标题和节结构。';
        dom.outline.append(empty);
        return;
      }
      try {
        const root = ditaCore.parseXml(file.current).documentElement;
        const titles = Array.from(root.querySelectorAll('title'));
        if (!titles.length) throw new Error('empty');
        const projected=ditaCore.createAuthorTopic(file.current,document,false,file.path);
        const headings=Array.from(projected.querySelectorAll('h2,h3,h4,h5,h6'));
        /** @param {Element} node */
        const nodePath=node=>{const parts=[];while(node.parentElement){parts.unshift(Array.from(node.parentElement.children).indexOf(node));node=node.parentElement;}return parts.join('/');};
        titles.forEach(title => {
          const path=nodePath(title),heading=headings.find(node=>node.ditaSourcePath===path);if(!heading)return;
          const item = document.createElement('button');
          item.type = 'button';
          item.className = `outline-item level-${Math.min(3, heading?.localName === 'h2' ? 1 : heading?.localName === 'h3' ? 2 : 3)}`;
          item.textContent = (title.textContent || '').trim() || '(无标题)';
          item.title = (title.textContent || '').trim();
          item.addEventListener('click', () => {
            if (/\.ditamap$/i.test(file.path)) return;
            setMode(state.mode === 'preview' ? 'preview' : 'visual');
            const target=Array.from(dom.visualEditor.querySelectorAll('h2,h3,h4,h5,h6')).find(node=>node.ditaSourcePath===path);
            target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
            target?.classList.add('author-focus');
            setTimeout(() => target?.classList.remove('author-focus'), 900);
          });
          dom.outline.append(item);
        });
      } catch {
        const empty = document.createElement('div');
        empty.className = 'outline-empty';
        empty.textContent = '当前文档无法生成大纲。';
        dom.outline.append(empty);
      }
    }

    function renderWorkspaceSearch(term = '') {
      if (!dom.workspaceSearchResults) return;
      const query = term.trim().toLowerCase();
      dom.workspaceSearchResults.replaceChildren();
      const matches = flattenFiles(state.files).filter(path => !query || path.toLowerCase().includes(query));
      if (!matches.length) {
        const empty = document.createElement('div');
        empty.className = 'outline-empty';
        empty.textContent = query ? '没有匹配文件路径。' : '输入文件名搜索。';
        dom.workspaceSearchResults.append(empty);
        return;
      }
      for (const path of matches.slice(0, 100)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'workspace-result';
        button.textContent = fileNameFromPath(path);
        const detail = document.createElement('small');
        detail.textContent = path;
        button.append(detail);
        button.addEventListener('click', () => { Promise.resolve(openFile(path)).catch(error=>setStatus(error.message,true)); });
        dom.workspaceSearchResults.append(button);
      }
    }

    /** @param {readonly Entry[]} nodes @param {string[]} [result] @returns {string[]} */
    function flattenFiles(nodes, result = []) {
      for (const node of nodes) {
        if (node.type === 'directory') flattenFiles(node.children || [], result);
        else result.push(node.path);
      }
      return result;
    }

    /** @template T
     * @param {HTMLSelectElement} select @param {readonly T[]} items @param {string} selectedValue
     * @param {(option:HTMLOptionElement,item:T)=>void} renderOption */
    function fillSelect(select, items, selectedValue, renderOption) {
      select.replaceChildren();
      for (const item of items) {
        const option = document.createElement('option');
        renderOption(option, item);
        select.append(option);
      }
      select.value = selectedValue;
      select.title = select.selectedOptions[0]?.textContent || '';
    }

    function renderWorkspaceSwitches() {
      fillSelect(dom.repositorySelect, state.repositories, state.root, (option, repository) => {
        option.value = repository.path;
        option.textContent = repository.name;
      });
      fillSelect(dom.branchSelect, state.branches, state.currentBranch, (option, branch) => {
        option.value = branch.name;
        option.textContent = branch.commit ? `${branch.name} (${branch.commit})` : branch.name;
      });
    }

    const tabs = root.DitaDocumentTabs.create({
      state, tabs: dom.tabs, label: A.documentLabel, openFile, closeFile,
      report: message => setStatus(message, true)
    });
    function renderTabs() {
      updateDocumentChrome();
      A.footnotes?.scheduleRefresh();
      tabs.render();
      if(state.activeView==='outline')renderOutline();
    }


    function showLoading(){const el=document.getElementById('loadingOverlay');el?.classList.add('active');el?.setAttribute('aria-hidden','false');}
    function hideLoading(){const el=document.getElementById('loadingOverlay');el?.classList.remove('active');el?.setAttribute('aria-hidden','true');}
    return { updateDocumentChrome, setStatus, toast, renderTabs, renderOutline, renderWorkspaceSearch, setActiveView, renderWorkspaceSwitches, setSwitching, showLoading, hideLoading };
  }
  const api = { createView };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaWorkspaceView = api;
})(typeof window === 'undefined' ? globalThis : window);
