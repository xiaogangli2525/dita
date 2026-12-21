// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').WorkspaceState} State
   * @typedef {import('../data-contracts').AuthorBookmark} Bookmark
   * @typedef {{path:string,map:string,mode:State['mode'],top:number,left:number,chapter?:string,delta?:number,
   * stamp?:string,start?:number,end?:number,caret?:Bookmark|null}} Position */

  /** @param {readonly import('../data-contracts').MapEntry[]} entries @param {string} path @returns {boolean} */
  function known(entries, path) {
    return entries.some(item => item.path === path && item.type !== 'folder' || item.children && known(item.children, path));
  }
  // A change detector for stale offsets. Never persist XML or selected text.
  /** @param {string} source */
  function stamp(source) {
    let hash = 0;
    for (let i=0; i<source.length; i++) hash = (Math.imul(hash, 31) + source.charCodeAt(i)) | 0;
    return source.length + '-' + hash;
  }

  /** @param {{state:State,events:{on(name:string,callback:(value:unknown)=>void):unknown},
   * dom:{visualEditor:HTMLElement,editor:HTMLTextAreaElement,tree:HTMLElement},
   * selection:Pick<ReturnType<typeof DitaAuthorSelection.createController>,'bookmark'|'restore'>,
   * session:{selectMap(path:string):void},openFile(path:string):Promise<unknown>,setMode(mode:State['mode']):void,
   * renderMapPicker():void,updateTree(filter:string):void,setStatus(text:string,error?:boolean):void}} A */
  function bind(A) {
    const { state, events, dom:{visualEditor:body, editor, tree} } = A;
    const resume = root.DitaAppDom.control('resumeDocument', HTMLButtonElement);
    const auto = root.DitaAppDom.control('resumeOnLaunch', HTMLInputElement);
    const preference = 'dita-lite:resume-on-launch';
    const key = () => 'dita-lite:position:' + JSON.stringify([state.root, state.currentBranch]);
    try { auto.checked = localStorage.getItem(preference) === 'true'; }
    catch { auto.disabled = true; }
    auto.addEventListener('change', () => {
      try { localStorage.setItem(preference, String(auto.checked)); }
      catch { auto.checked = !auto.checked; A.setStatus('浏览器未允许保存启动偏好', true); }
    });

    /** @type {HTMLElement[]} */
    let chapters = [];
    /** @type {Position|null} */
    let pending = null;
    let timer = 0, frame = 0, revision = 0;
    const isMap = () => state.mode !== 'editor' && /\.ditamap$/i.test(state.activePath);
    // Prefer an explicit editing target until the reader scrolls to a different position.
    /** @type {HTMLElement|null} */
    let picked = null;
    let pickedTop = -1;
    function selectionChanged() {
      const node = root.getSelection()?.focusNode;
      if (node && body.contains(node)) {
        const element = node instanceof Element ? node : node.parentElement;
        const chapter = element?.closest('section.map-topic');
        picked = chapter instanceof HTMLElement ? chapter : null;
        pickedTop = body.scrollTop;
        track();
      }
      schedule();
    }
    function currentChapter() {
      if (!isMap() || !chapters[0]?.isConnected) return;
      const bounds = body.getBoundingClientRect();
      if (picked?.isConnected && body.scrollTop === pickedTop) {
        const box = picked.getBoundingClientRect();
        if (box.top < bounds.bottom && box.bottom > bounds.top) return picked;
      }
      const guide = bounds.top + bounds.height / 3;
      let low = 0, high = chapters.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (chapters[middle].getBoundingClientRect().bottom <= guide) low = middle + 1;
        else high = middle;
      }
      return chapters[Math.min(low,chapters.length-1)];
    }
    /** @type {HTMLButtonElement|null} */
    let reading = null;
    function follow() {
      frame = 0;
      const path = currentChapter()?.dataset.mapTopicPath;
      if (path && reading?.dataset.path === path && reading.isConnected && reading.hasAttribute('aria-current')) return;
      if (reading?.getAttribute('aria-current') === 'location') reading.removeAttribute('aria-current');
      reading = path ? tree.querySelector('button.map-node[data-path="' + CSS.escape(path) + '"]') : null;
      if (!reading) return;
      reading.setAttribute('aria-current','location');
      if (!tree.contains(document.activeElement) && !tree.matches(':hover') && reading.getClientRects().length) {
        reading.scrollIntoView({block:'nearest',inline:'nearest'});
      }
    }
    function track() { if (!frame) frame = requestAnimationFrame(follow); }
    function markChanges(path = '') {
      const selector = path ? 'button.map-node[data-path="' + CSS.escape(path) + '"]' : 'button.map-node';
      for (const item of tree.querySelectorAll(selector)) {
        const dirty = Boolean(state.filesMap.get(item.getAttribute('data-path') || '')?.dirty);
        if (item.classList.contains('has-changes') === dirty) continue;
        if (item.classList.toggle('has-changes', dirty)) item.setAttribute('aria-description','尚未保存');
        else item.removeAttribute('aria-description');
      }
    }
    new MutationObserver(() => { markChanges(); track(); }).observe(tree,{childList:true});
    events.on('document:changed', file => {
      if (file && typeof file === 'object' && 'path' in file && typeof file.path === 'string') markChanges(file.path);
      schedule();
    });
    events.on('mode:changed', () => { pending = null; track(); schedule(); });
    function save() {
      clearTimeout(timer);
      if (!state.activePath || !state.root || pending || !state.filesMap.has(state.activePath)) return;
      const source = state.mode === 'editor', pane = source ? editor : body;
      const chapter = currentChapter();
      if (isMap() && !chapter) return;
      /** @type {Position} */
      const value = {path:state.activePath, map:state.selectedMap, mode:state.mode === 'review' ? 'visual' : state.mode,
        top:pane.scrollTop, left:pane.scrollLeft};
      if (chapter) {
        value.chapter = chapter.dataset.mapTopicPath;
        value.delta = chapter.getBoundingClientRect().top - body.getBoundingClientRect().top;
      }
      const file = state.filesMap.get(value.chapter || value.path);
      if (file && !file.dirty) {
        if (source) { value.start = editor.selectionStart; value.end = editor.selectionEnd; }
        else if (state.mode === 'visual') {
          const surface = chapter ? chapter.querySelector('.map-topic-surface') : body;
          if (surface instanceof HTMLElement) value.caret = A.selection.bookmark(surface);
        }
        if (source || value.caret) value.stamp = stamp(file.current);
      }
      try { localStorage.setItem(key(),JSON.stringify(value)); }
      catch { /* Position persistence is optional. */ }
    }
    function schedule() { clearTimeout(timer); timer = window.setTimeout(save, 300); }
    function read() {
      try {
        /** @type {Position} */
        const item = JSON.parse(localStorage.getItem(key()) || 'null');
        if (item && typeof item.path === 'string' && item.path && (known(state.files,item.path) || state.maps.some(m => m.path === item.path)) &&
          ['visual','preview','editor'].includes(item.mode) && Number.isFinite(item.top) && Number.isFinite(item.left)) return item;
      } catch { /* Missing or invalid browser data leaves the welcome page available. */ }
      return null;
    }
    function apply() {
      if (!pending || pending.path !== state.activePath || pending.mode !== state.mode) return;
      const value = pending;
      pending = null;
      const source = state.mode === 'editor', pane = source ? editor : body;
      const chapter = chapters.find(node => node.dataset.mapTopicPath === value.chapter);
      const file = state.filesMap.get(value.chapter || value.path);
      if (file && !file.dirty && value.stamp && value.stamp === stamp(file.current)) {
        if (source && typeof value.start === 'number' && typeof value.end === 'number') {
          editor.focus({preventScroll:true}); editor.setSelectionRange(value.start,value.end);
        } else if (!source && value.caret && value.caret.start && value.caret.end) {
          const surface = chapter ? chapter.querySelector('.map-topic-surface') : body;
          if (surface instanceof HTMLElement && (!value.chapter || chapter)) {
            try { A.selection.restore(surface,value.caret,{scroll:false}); }
            catch { /* A stale or malformed bookmark must not prevent scrolling. */ }
          }
        }
      }
      pane.scrollTop = chapter && typeof value.delta === 'number' ?
        body.scrollTop + chapter.getBoundingClientRect().top - body.getBoundingClientRect().top - value.delta : value.top;
      pane.scrollLeft = value.left;
      track();
    }
    async function reopen() {
      const value = read();
      if (!value || state.activePath) return;
      if (value.map !== state.selectedMap && state.maps.some(m => m.path === value.map)) {
        A.session.selectMap(value.map); A.renderMapPicker(); A.updateTree('');
      }
      try {
        const opening = A.openFile(value.path), id = revision;
        if (!await opening || id !== revision || state.activePath !== value.path) return;
        if (state.mode !== value.mode) A.setMode(value.mode);
        pending = value;
        if (!isMap() || chapters[0]?.isConnected) apply();
      } catch (error) { A.setStatus('无法继续上次编辑 · ' + (error instanceof Error ? error.message : String(error)), true); }
    }
    resume.addEventListener('click', reopen);
    events.on('workspace:changed', () => {
      const item = read();
      resume.hidden = !item;
      resume.textContent = item ? '继续上次 · ' + item.path.split('/').pop() : '';
      resume.title = item?.path || '';
    });
    events.on('author:rendered', () => {
      chapters = Array.from(body.querySelectorAll('section.map-topic'));
      if (pending && pending.mode !== state.mode) pending = null;
      apply(); track();
    });
    function cancel() { picked = null; revision++; pending = null; clearTimeout(timer); }
    events.on('file:opening', cancel);
    events.on('file:opened', () => { schedule(); track(); });
    events.on('file:closed', () => {
      cancel(); track();
      if (state.activePath) return schedule();
      resume.hidden = true; chapters = [];
      try { localStorage.removeItem(key()); } catch { /* Optional. */ }
    });
    events.on('workspace:willChange', () => { save(); cancel(); chapters = []; });
    body.addEventListener('scroll', track);
    for (const pane of [body, editor]) pane.addEventListener('scroll', schedule);
    document.addEventListener('selectionchange', selectionChanged);
    document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
    root.addEventListener('pagehide', save);
    return { start() { if (revision === 1 && auto.checked && !resume.hidden) return reopen(); } };
  }
  const api = { bind };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaReadingPosition = api;
})(typeof window === 'undefined' ? globalThis : window);
