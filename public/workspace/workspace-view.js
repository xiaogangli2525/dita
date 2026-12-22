// @ts-check
'use strict';
(function (root) {
  /** @param {()=>import('../data-contracts').DocumentState|undefined} activeFile
   * @param {(message:string)=>void} toast */
  function bindHeading(activeFile, toast) {
    const { required: get, control } = root.DitaAppDom;
    const title = get('documentTitle'), location = get('documentLocation');
    const folder = get('documentFolder'), filename = get('documentFilename');
    const copyPath = control('copyDocumentPath', HTMLButtonElement);
    const manualPath = control('manualCopyPath', HTMLInputElement);
    function closePathInput() {
      manualPath.hidden = true;
      manualPath.value = '';
      location.hidden = false;
    }
    manualPath.addEventListener('blur', closePathInput);
    manualPath.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        copyPath.focus();
      }
    });
    copyPath.addEventListener('click', async () => {
      const file = activeFile();
      if (!file) return;
      const path = file.path;
      const current = () => activeFile() === file && file.path === path;
      try {
        await navigator.clipboard.writeText(path);
        if (current()) toast('已复制相对路径');
      } catch {
        // A delayed permission decision must never move focus out of a new edit.
        if (!current()) return;
        if (document.activeElement !== copyPath && document.activeElement !== document.body) {
          toast('未能自动复制，请重新选择路径');
          return;
        }
        location.hidden = true;
        manualPath.value = path;
        manualPath.hidden = false;
        manualPath.select();
        toast('路径已选中，请按 Ctrl/Cmd+C 复制');
      }
    });
    /** @type {string|undefined} */
    let displayedPath;
    /** @param {string} label @param {string} path */
    return function renderHeading(label, path) {
      if (title.textContent !== label) title.textContent = label;
      if (title.title !== label) title.title = label;
      if (displayedPath !== path) {
        displayedPath = path;
        closePathInput();
        const split = path.lastIndexOf('/') + 1;
        location.title = path;
        folder.textContent = path.slice(0, split);
        filename.textContent = path ? path.slice(split) : '选择一个文档，开始专注写作';
        copyPath.hidden = !path;
      }
    };
  }

  /** @typedef {import('../data-contracts').MapEntry} Entry
   * @typedef {import('../data-contracts').DocumentState} FileState
   * @typedef {{status:HTMLElement,visualEditor:HTMLElement,tabs:HTMLElement,viewTabs:Iterable<HTMLElement>,branchSelect:HTMLSelectElement,
   * repositorySelect:HTMLSelectElement,outline:HTMLElement,workspaceSearchInput:HTMLInputElement,workspaceSearchResults:HTMLElement,
   * outlineFilter:HTMLInputElement,outlineCount:HTMLElement,outlineNoMatches:HTMLElement,
   * mapView:HTMLElement,outlineView:HTMLElement,searchView:HTMLElement} & Record<'saveButton'|'validateButton'|
   * 'sourceButton'|'visualButton'|'previewButton'|'reviewButton'|'exportMenuButton',HTMLButtonElement>
   * & Pick<ReturnType<typeof DitaAppDom.createDom>,'saveAsButton'|'downloadButton'>} ViewElements
   * @param {{state:import('../data-contracts').WorkspaceState & {activeView:string},dom:ViewElements,ditaCore:typeof DitaVisualCore,
   * isOpen(path:string):boolean,documentLabel(file:FileState):string,saving:boolean,authorNotes?:{syncMode():void},footnotes?:{scheduleRefresh():void}}} A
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
    const renderHeading = bindHeading(() => state.filesMap.get(state.activePath), toast);
    function updateDocumentChrome() {
      const file = state.filesMap.get(state.activePath);
      const badge = document.getElementById('documentSaveState');
      const empty = document.getElementById('welcomePanel');
      renderHeading(file ? A.documentLabel(file) : '你的文档工作台', file?.path || '');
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
      const focus = document.getElementById('focusButton');
      if (focus instanceof HTMLButtonElement) focus.disabled = !file;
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

    const headings = 'h2,h3,h4,h5,h6';
    let outlineKey = '', outlineScope = '';
    /** @type {HTMLButtonElement|null} */
    let firstMatch = null;
    // Filter the existing buttons. Keep the ancestor chain for repeated
    // section titles, but Enter jumps to a match, never just its parent.
    function filterOutline() {
      const query = dom.outlineFilter.value.trim().toLowerCase();
      const items = dom.outline.querySelectorAll('button');
      /** @type {HTMLButtonElement[]} */
      const parents = [];
      let count = 0;
      firstMatch = null;
      for (const item of items) {
        const level = Number(item.dataset.level);
        while (parents.length && Number(parents[parents.length - 1].dataset.level) >= level) parents.pop();
        const match = !query || item.textContent.toLowerCase().includes(query);
        item.hidden = !match;
        if (match) {
          firstMatch ??= item;
          count++;
          for (const parent of parents) parent.hidden = false;
        }
        parents.push(item);
      }
      dom.outlineCount.textContent = query ? count + ' / ' + items.length : items.length + ' 项';
      dom.outlineNoMatches.hidden = !items.length || count > 0;
      dom.outlineFilter.disabled = !items.length;
    }
    dom.outlineFilter.addEventListener('input', event => {
      if (!(event instanceof InputEvent && event.isComposing)) filterOutline();
    });
    dom.outlineFilter.addEventListener('compositionend', filterOutline);
    dom.outlineFilter.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && dom.outlineFilter.value) {
        event.preventDefault(); event.stopPropagation();
        dom.outlineFilter.value = ''; filterOutline();
      } else if (event.key === 'Enter' && firstMatch) {
        event.preventDefault(); firstMatch.click();
      } else if (event.key === 'ArrowDown' && firstMatch) {
        event.preventDefault(); firstMatch.focus();
      }
    });
    /** @typedef {{topic:string, path:string, label:string, level:number}} OutlineEntry */

    /** @param {Element} node */
    function chapter(node) {
      return node.closest('.map-topic-surface')?.getAttribute('data-map-topic-path') || '';
    }

    // Keep only source identities on buttons. Neither a detached source preview
    // nor an earlier chapter surface should survive through a click handler.
    /** @param {OutlineEntry} entry */
    function outlineButton({ topic, path, label, level }) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'outline-item level-' + level;
      item.dataset.level = String(level);
      item.textContent = label || '(无标题)';
      item.title = topic ? label + '\n' + topic : label;
      item.addEventListener('click', () => {
        if (state.mode === 'editor') setMode('visual');
        const target = Array.from(dom.visualEditor.querySelectorAll(headings))
          .find(node => node.ditaSourcePath === path && chapter(node) === topic);
        if (!target) return;
        dom.outline.querySelector('[aria-current]')?.removeAttribute('aria-current');
        item.setAttribute('aria-current', 'location');
        target.scrollIntoView({ block: 'center', behavior: root.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        target.classList.add('author-focus');
        setTimeout(() => target.classList.remove('author-focus'), 900);
      });
      return item;
    }

    function renderOutline() {
      if (!dom.outline || state.activeView !== 'outline') return;
      const file = state.filesMap.get(state.activePath);
      /** @type {OutlineEntry[]} */
      const entries = [];
      let message = '打开文档后显示标题和节结构。';
      if (file) {
        const map = /\.ditamap$/i.test(file.path);
        message = map && state.mode === 'editor' ? '切换到编写或预览后查看手册大纲。' : '当前文档没有可定位的标题。';
        try {
          if (!map || state.mode !== 'editor') {
            const surface = state.mode === 'editor' ? ditaCore.createAuthorTopic(file.current, document, false, file.path) : dom.visualEditor;
            for (const heading of surface.querySelectorAll(headings)) {
              const path = heading.ditaSourcePath;
              if (path === undefined) continue;
              const topic = chapter(heading);
              if (map !== Boolean(topic)) continue;
              const level = heading.localName === 'h2' ? 1 : heading.localName === 'h3' ? 2 : 3;
              entries.push({ topic, path, level, label: (heading.textContent || '').trim() });
            }
          }
        } catch {
          message = '当前文档无法生成大纲。';
        }
      }
      const scope = JSON.stringify([state.root, state.currentBranch, state.activePath]);
      if (scope !== outlineScope) { dom.outlineFilter.value = ''; outlineScope = scope; }
      const key = JSON.stringify([scope, message, entries]);
      if (key === outlineKey) return;
      outlineKey = key;
      if (entries.length) dom.outline.replaceChildren(...entries.map(outlineButton));
      else {
        const empty = document.createElement('div');
        empty.className = 'outline-empty';
        empty.textContent = message;
        dom.outline.replaceChildren(empty);
      }
      filterOutline();
    }

    /** @param {string} [term] */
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
      state, tabs: dom.tabs, isOpen: A.isOpen, label: A.documentLabel, openFile, closeFile,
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
