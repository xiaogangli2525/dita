// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {ReturnType<typeof DitaManualDomain.listNotes>['notes'][number]} Note
   * @typedef {ReturnType<typeof DitaFootnotesCore.listFootnotes>[number]} Source
   * @typedef {Source & Partial<Note> & {displayLabel?:string}} Editable
   * @typedef {import('./contracts').DocumentState} File
   * @typedef {import('./data-contracts').AuthorBookmark} Bookmark
   * @typedef {{surface:HTMLElement,file:File,path:string,current:string,bookmark:Bookmark|null,activePath:string,workspace:string}} Origin
   * @typedef {{note:Source,file:File,returnTarget:Origin|null,workspace:string,activePath:string,surface:HTMLElement,project:string|null,beforeSelection:Bookmark}} Edit
   * @param {Pick<Parameters<typeof DitaAuthorNotes.createController>[0],'state'|'dom'|'project'|'events'|'authorSelection'|'applyAuthorEdit'|'setStatus'> & {
   * api:{token:string},state:Pick<import('./contracts').WorkspaceState,'maps'>,noteRules:ReturnType<typeof DitaNoteRules.createController>,
   * notePresentation:ReturnType<typeof DitaFootnotePresentation.createController>,bodyNavigation:ReturnType<typeof DitaBodyNavigation.createController>,
   * authorNotes:ReturnType<typeof DitaAuthorNotes.createController>,shell:{openPanel(name:string):void},
   * topicSurface(path:string):HTMLElement|null,openFile(path:string,options:{preserveFootnotesScope:boolean}):Promise<File|null>,setMode(mode:string):void,setFileContent(file:File,next:string):void}} A */
  function createPanel(A) {
    const core = root.DitaFootnotesCore;
    const {required:$,control} = root.DitaAppDom;
    const footnoteModel = control('footnoteModel',HTMLSelectElement);
    const search = control('footnoteSearch',HTMLInputElement);
    const footnoteUnassignedOnly = control('footnoteUnassignedOnly',HTMLInputElement);
    const footnoteContent = control('footnoteContent',HTMLTextAreaElement);
    const footnoteEditDialog = control('footnoteEditDialog',HTMLDialogElement);
    const panel = $('footnotesPanel');
    let shown = false, revision = '', generation = 0;
    /** @type {Note[]} */
    let notes = [];
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let timer;
    let query = '', composing = false, available = false;

    const cards = root.DitaFootnoteCards.createList($('footnoteList'), {
      locate: focus, edit: beginEdit, rules: note => A.noteRules.show(note)
    });
    let scopePath = '', peekGeneration = 0;
    /** @type {Edit|null} */
    let editing = null;
    /** @type {Editable|null} */
    let peekNote = null;
    /** @type {HTMLElement|null} */
    let peekMarker = null;
    const peek = $('footnotePeek');
    let hoverTimer = 0, leaveTimer = 0, transient = false;
    /** @type {HTMLElement|null} */
    let hovering = null;
    const picker = root.DitaNoteScope.createPicker(A, 'footnote', 'footnoteEditForm', 'footnoteProducts');
    /** @type {Note|null} */
    let followed = null;
    let followRequest = 0;
    function revealFollowed() {
      const found = cards.highlight(followed);
      $('footnoteFollowHint').textContent = followed && !found && available && !$('footnoteFilterClear').hidden
        ? '当前注脚不在筛选结果中。清空筛选后可查看。' : '';
    }
    /** @param {HTMLElement|null} marker */
    function followMarker(marker) {
      const request = ++followRequest;
      if (!marker && !followed) return;
      followed = null;
      revealFollowed();
      if (!shown || !marker?.ditaSourcePath) return;
      hidePeek();
      const topic = marker.closest('.map-topic-surface');
      const path = topic?.getAttribute('data-map-topic-path') || A.state.activePath;
      const valid = () => request === followRequest && shown && marker.isConnected && A.state.mode === 'visual';
      A.notePresentation.resolve(path,marker.ditaSourcePath).then(note => {
        if (!valid()) return;
        if (!note) { A.setStatus('未找到对应注脚，请检查注脚引用', true); return; }
        followed = note;
        revealFollowed();
      }).catch(reason => { if (valid()) A.setStatus(messageOf(reason), true); });
    }
    function resetFilters() {
      composing = false;
      search.value = query = '';
      footnoteModel.value = '';
      footnoteUnassignedOnly.checked = false;
      $('footnoteFilterClear').hidden = true;
    }
    function clearResults() {
      notes = [];
      available = false;
      $('footnoteCount').textContent = '—';
      $('footnoteUnassigned').textContent = '—';
      $('footnoteResultCount').textContent = '';
      $('footnoteList').replaceChildren();
    }
    /** @param {string} path */
    function showScope(path) {
      $('footnoteScope').title = path || '当前功能文档';
      $('footnoteScope').textContent = path?.split('/').pop() || '当前功能文档';
    }
    /** @param {string} path */
    function setScope(path) {
      hidePeek();
      const changed = scopePath !== path;
      scopePath = path; revision = ''; generation++;
      A.notePresentation.setScope(path);
      if (changed) {
        // Do not leave actionable notes from the previous document on screen
        // while the new manual is being captured by the debounced refresh.
        cards.clear();
        clearResults();
        resetFilters();
        footnoteModel.replaceChildren(new Option('全部型号', ''));
        showScope(path);
        error('正在读取注脚…');
      }
      scheduleRefresh();
    }
    /** @param {string} tag @param {string} [cls] @param {string} [text] */
    const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
    /** @param {boolean} showNotes */
    function show(showNotes) { A.shell.openPanel(showNotes ? 'notes' : 'properties'); }
    /** @param {boolean} value */
    function setVisible(value) {
      const changed = shown !== value;
      shown = value; syncMode();
      if (shown && changed) refresh(true);
      if (!shown && changed) followMarker(null);
    }
    function syncMode() { panel.hidden = !shown || A.state.mode === 'review'; }
    /** @param {string} message */
    function error(message) { $('footnotesMessage').textContent = message; }
    function draw(preserve = false) {
      const model = footnoteModel.value, term = query.trim();
      const filtered = Boolean(model || term || footnoteUnassignedOnly.checked);
      $('footnoteFilterClear').hidden = !filtered;
      if (!available) return;
      const matches = core.filterNotes(notes, model, query).filter(note => !footnoteUnassignedOnly.checked || note.unmarked);
      $('footnoteCount').textContent = String(notes.length);
      $('footnoteUnassigned').textContent = String(notes.filter(note => note.unmarked).length);
      $('footnoteResultCount').textContent = filtered ? '匹配 ' + matches.length + ' / ' + notes.length + ' 条' : notes.filter(note => note.common).length + ' 条已确认通用';
      cards.render(matches, term, notes.length, preserve);
      if (followed) revealFollowed();
      syncMode();
    }
    /** @param {Editable} note */
    function scopeText(note) {
      return note.common ? '已确认通用' : note.conditions?.length ? '需同时满足：' + note.conditions.join(' ∩ ') + (note.unmarked ? ' · 本条待确认' : '') : '待确认适用范围 · 所有型号交付时保留';
    }
    /** @param {Editable} note @param {HTMLElement} container */
    function details(note, container) {
      container.replaceChildren(el('p', 'note-detail-scope', scopeText(note)));
      const source = note.sourceNote || note;
      container.append(el('p', 'note-detail-source', (note.reused ? '公共来源：' : '来源：') + source.path));
      const usages = note.usages || [];
      container.append(el('p', 'note-detail-impact', '当前手册内 ' + usages.length + ' 处使用' + (note.reused ? '；修改内容会更新引用此源的文档，其他手册未统计。' : '；修改此处的内容与型号条件。')));
      if (usages.length) {
        const disclosure = el('details', 'note-usage-list'), list = el('ul');
        disclosure.append(el('summary', '', '查看使用位置与型号条件'));
        for (const [index, use] of usages.entries()) list.append(el('li', '', '第 ' + (index + 1) + ' 处 · [' + use.label + '] ' + use.path + ' · ' + (use.conditions.join(' ∩ ') || '无型号约束')));
        disclosure.append(list); container.append(disclosure);
      }
    }
    function hidePeek({ restoreFocus = false } = {}) {
      clearTimeout(hoverTimer); clearTimeout(leaveTimer);
      hovering = null; transient = false;
      const marker = peekMarker; peek.hidden = true; peekNote = peekMarker = null; peekGeneration++;
      if (restoreFocus && marker?.isConnected) marker.focus({ preventScroll: true });
    }
    function positionPeek() {
      if (peek.hidden || !peekMarker?.isConnected) return;
      const rect = peekMarker.getBoundingClientRect(), height = peek.offsetHeight;
      peek.style.left = Math.max(8, Math.min(innerWidth - peek.offsetWidth - 8, rect.left - 12)) + 'px';
      peek.style.top = Math.max(8, Math.min(innerHeight - height - 8, rect.bottom + height + 10 > innerHeight ? rect.top - height - 8 : rect.bottom + 8)) + 'px';
    }
    peek.addEventListener('toggle', positionPeek, true);
    /** @param {HTMLElement} marker */
    async function previewMarker(marker, hover = false) {
      if (!hover && marker === peekMarker && !peek.hidden) {
        clearTimeout(leaveTimer); transient = false; hovering = null; return;
      }
      hidePeek();
      if (hover) { hovering = marker; transient = true; }
      if (A.state.mode !== 'visual' || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      const ticket = peekGeneration, workspace = A.api.token, active = A.state.activePath;
      if (!marker.ditaSourcePath) return;
      const parent = marker.closest('.map-topic-surface');
      const surface = parent instanceof HTMLElement ? parent : A.dom.visualEditor, path = surface.dataset.mapTopicPath || active;
      try {
        const note = await A.notePresentation.resolve(path, marker.ditaSourcePath);
        if (ticket !== peekGeneration || workspace !== A.api.token || active !== A.state.activePath || !marker.isConnected || A.state.mode !== 'visual' || document.querySelector('dialog[open]:not(.ai-docked)')) return;
        if (!note) throw new Error('注脚暂未解析，请检查手册或引用');
        peekNote = note; peekMarker = marker;
        $('footnotePeekHeading').textContent = '注脚 ' + (note.displayLabel || note.label);
        details(note, $('footnotePeekDetails'));
        $('footnotePeekDetails').prepend(el('p', 'note-peek-text', note.text || '（空注脚）'));
        $('footnotePeekEdit').textContent = note.reused ? '编辑公共源' : '编辑内容与型号';
        peek.hidden = false;
        positionPeek();
      } catch (e) { if (!hover && ticket === peekGeneration) A.setStatus(messageOf(e), true); }
    }
    // Let the pointer cross the gap into the card. Click and keyboard previews stay open.
    A.dom.visualEditor.addEventListener('pointerover', event => {
      if (event.pointerType !== 'mouse' || event.buttons || A.state.mode !== 'visual' || (!peek.hidden && !transient)) return;
      const marker = event.target instanceof Element && event.target.closest('.fn-ref');
      if (!(marker instanceof HTMLElement)) return;
      clearTimeout(leaveTimer);
      if (marker === hovering) return;
      hidePeek();
      hovering = marker;
      hoverTimer = window.setTimeout(() => {
        if (marker.isConnected && marker.matches(':hover')) void previewMarker(marker, true);
      }, 320);
    });
    function leave() {
      clearTimeout(hoverTimer); clearTimeout(leaveTimer);
      if (!transient) { hovering = null; return; }
      leaveTimer = window.setTimeout(() => {
        if (!peek.matches(':hover, :focus-within') && !hovering?.matches(':hover')) hidePeek();
      }, 220);
    }
    A.dom.visualEditor.addEventListener('pointerout', event => {
      if (hovering && event.target instanceof Node && hovering.contains(event.target) &&
          !(event.relatedTarget instanceof Node && hovering.contains(event.relatedTarget))) leave();
    });
    peek.addEventListener('pointerenter', () => clearTimeout(leaveTimer));
    peek.addEventListener('pointerleave', leave);
    peek.addEventListener('focusin', () => { clearTimeout(leaveTimer); transient = false; hovering = null; });
    A.dom.visualEditor.addEventListener('click', event => { const marker = event.target instanceof Element && event.target.closest('.fn-ref'); if (marker instanceof HTMLElement) previewMarker(marker); });
    A.dom.visualEditor.addEventListener('keydown', event => { if (event.key === ' ' && event.target instanceof HTMLElement && event.target.matches('.fn-ref')) { event.preventDefault(); previewMarker(event.target); } });
    $('footnotePeekClose').addEventListener('click', () => hidePeek({ restoreFocus: true }));
    $('footnotePeekEdit').addEventListener('click', () => { const note = peekNote; hidePeek(); if (note) beginEdit(note); });
    document.addEventListener('pointerdown', event => { if (event.target instanceof Element && !peek.contains(event.target) && !event.target.closest('.fn-ref')) hidePeek(); });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || (peek.hidden && !hovering)) return;
      if (!peek.hidden) { event.preventDefault(); event.stopPropagation(); }
      hidePeek({ restoreFocus: peek.contains(document.activeElement) });
    }, true);
    document.addEventListener('focusin', event => { if (event.target instanceof Node && !peek.hidden && !peek.contains(event.target) && !A.dom.visualEditor.contains(event.target)) hidePeek(); });
    root.addEventListener('resize', () => hidePeek());
    document.addEventListener('scroll', event => { if (!(event.target instanceof Node) || !peek.contains(event.target)) hidePeek(); }, true);
    for (const name of ['workspace:willChange', 'file:opening', 'file:closed', 'document:changed', 'project:changed', 'author:rendered', 'mode:changed']) {
      A.events.on(name, () => { if (shown) followMarker(null); });
    }
    let editRequest = 0;
    for (const name of ['workspace:willChange', 'file:opening', 'file:closed']) A.events.on(name, () => { editRequest++; });
    for (const name of ['workspace:willChange', 'file:opening', 'file:closed', 'document:changed', 'project:changed', 'author:rendered']) A.events.on(name, () => hidePeek());
    /** @param {Note} note */
    async function focus(note) {
      const origin = note.sourceNote || note;
      try {
        await A.bodyNavigation.node(origin.path, origin.xmlPath, origin.source);
        A.setStatus('已定位注脚 · ' + origin.path); syncMode();
      } catch (e) { error(messageOf(e)); }
    }
    /** @param {Editable} note */
    async function beginEdit(note) {
      let ticket = ++editRequest;
      const workspace = A.api.token;
      hidePeek();
      const published = note;
      const displayLabel = note.displayLabel || note.label || '编号待确认';
      const reused = note.reused; note = note.sourceNote || note;
      try {
        if (editing && footnoteEditDialog.open && !confirm('放弃当前注脚编辑，打开另一条注脚？')) return;
        let returnTarget = null;
        try { const origin = A.authorSelection.capture(); returnTarget = { surface: origin.surface, file: origin.file, path: origin.path, current: origin.current, bookmark: A.authorSelection.bookmark(origin.surface, origin.range), activePath: A.state.activePath, workspace: A.api.token }; } catch { /* panel edits may have no body selection */ }
        await A.project.ready();
        if (ticket !== editRequest || workspace !== A.api.token) return;
        let surface = A.state.mode === 'visual' ?
          (A.state.activePath === note.path ? A.dom.visualEditor : A.topicSurface(note.path)) : null;
        if (!surface) {
          A.bodyNavigation.remember();
          // openFile emits file:opening synchronously, invalidating older requests.
          const opening = A.openFile(note.path, { preserveFootnotesScope: true });
          ticket = editRequest;
          if (!await opening || ticket !== editRequest || workspace !== A.api.token || A.state.activePath !== note.path) return;
          if (A.state.mode !== 'visual') A.setMode('visual');
          surface = A.dom.visualEditor;
        }
        const file = A.state.filesMap.get(note.path);
        if (!file || file.current !== note.source) throw new Error('文档已变化，请刷新后重新编辑注脚');
        if (surface.ditaSourceContent !== file.current) throw new Error('正文已变化，请重新打开后编辑注脚');
        editing = { note, file, returnTarget, workspace: A.api.token, activePath: A.state.activePath, surface, project: A.project.expectedContent,
          beforeSelection: A.authorSelection.bookmark(surface) || A.authorSelection.afterNode(note.xmlPath) };
        $('footnoteEditHeading').textContent = '编辑注脚 ' + displayLabel;
        $('footnoteContentLabel').textContent = note.rich ? '注脚内容（保留行内 XML 标记）' : '注脚内容';
        footnoteContent.value = note.rich ? note.inner : note.text;
        picker.draw(note); details(published, $('footnoteEditDetails'));
        $('footnoteSourceHint').textContent = reused ? '这里设置的是公共引用源的型号条件；引用位置的上级条件仍会进一步限制适用范围。当前正文中已有的源就地修改；切换到源文件后可用“返回编写位置”回到原文。' : '型号条件同时受 Topic 祖先约束。';
        $('footnoteEditError').textContent = '';
        footnoteEditDialog.showModal(); footnoteContent.focus();
      } catch (e) { if (ticket === editRequest && workspace === A.api.token) error(messageOf(e)); }
    }
    function signature() {
      return JSON.stringify([A.api.token, scopePath || A.state.activePath, A.project?.expectedContent, Array.from(A.state.filesMap.values(), f => [f.path, f.current])]);
    }
    async function refresh(force = false) {
      if (!shown || A.state.mode === 'review') return;
      if (scopePath && !A.state.filesMap.has(scopePath) && !A.state.maps.some(map => map.path === scopePath)) { setScope(A.state.activePath); }
      const key = signature();
      if (!force && key === revision) { syncMode(); return; }
      revision = key;
      const token = ++generation, workspace = A.api.token;
      const activePath = scopePath || A.state.activePath;
      const active = A.state.filesMap.get(activePath) || A.state.maps.find(map => map.path === activePath);
      showScope(activePath);
      error(active ? '正在读取注脚…' : '先从左侧打开一份功能手册。');
      try {
        if (!active) { clearResults(); return; }
        const data = await A.notePresentation.ready();
        if (token !== generation || workspace !== A.api.token || activePath !== (scopePath || A.state.activePath)) return;
        notes = data.notes;
        const previous = footnoteModel.value;
        footnoteModel.replaceChildren(new Option('全部型号', ''));
        const models = new Set(([...(A.project?.value.models || []), ...data.models]).filter(root.DitaModelDiscovery.isModel));
        for (const model of [...models].sort()) footnoteModel.add(new Option(model, model));
        if (Array.from(footnoteModel.options).some(option => option.value === previous)) footnoteModel.value = previous;
        available = true;
        error('');
        draw(previous === footnoteModel.value);
      } catch (e) {
        if (token !== generation || workspace !== A.api.token) return;
        revision = '';
        clearResults();
        error('读取失败：' + messageOf(e));
      }
    }
    function scheduleRefresh() { clearTimeout(timer); if (shown) timer = setTimeout(() => refresh(), 180); }
    footnoteModel.addEventListener('change', () => draw());
    function commitSearch() {
      if (query === search.value) return;
      query = search.value;
      draw();
    }
    search.addEventListener('compositionstart', () => { composing = true; });
    search.addEventListener('compositionend', () => { composing = false; commitSearch(); });
    search.addEventListener('input', event => { if (!composing && !(event instanceof InputEvent && event.isComposing)) commitSearch(); });
    $('footnoteFilterClear').addEventListener('click', () => { resetFilters(); draw(); search.focus(); });
    footnoteUnassignedOnly.addEventListener('change', () => draw());
    $('footnoteRefresh').addEventListener('click', () => refresh(true));
    /** @param {Edit|null} target */
    function restoreOrigin(target, applied = false) {
      const saved = target?.returnTarget;
      if (target && saved?.surface.isConnected && saved.workspace === A.api.token && saved.activePath === A.state.activePath && A.state.filesMap.get(saved.path) === saved.file && saved.surface.ditaSourceContent === saved.file.current && (saved.file.current === saved.current || applied && saved.file === target.file)) return A.authorSelection.restore(saved.surface, saved.bookmark);
      return false;
    }
    function cancelEdit() {
      const target = editing; editing = null; footnoteEditDialog.close();
      if (restoreOrigin(target)) return;
      if (target?.surface?.isConnected && target.workspace === A.api.token && target.activePath === A.state.activePath && target.file.current === target.note.source) A.authorSelection.restore(target.surface, target.beforeSelection);
    }
    $('footnoteCancel').addEventListener('click', cancelEdit);
    footnoteEditDialog.addEventListener('cancel', event => { event.preventDefault(); cancelEdit(); });
    footnoteEditDialog.addEventListener('close', () => { if (!footnoteEditDialog.open) editing = null; });
    $('footnoteEditForm').addEventListener('submit', event => {
      event.preventDefault();
      try {
        if (!editing || editing.workspace !== A.api.token || A.state.filesMap.get(editing.file.path) !== editing.file) throw new Error('工作区已变化，请重新打开注脚');
        const target = editing, { file, note } = target;
        if (editing.project !== A.project.expectedContent) throw new Error('型号清单已变化，请重新打开注脚');
        const next = core.updateFootnote(file.current, note, { content: footnoteContent.value, ...picker.read() });
        const surface = editing.surface;
        if (surface) {
          if (editing.activePath !== A.state.activePath || !editing.surface.isConnected) throw new Error('编写位置已变化，请重新打开注脚');
          A.applyAuthorEdit(file, next, surface, { selectionBefore: editing.beforeSelection, selectionAfter: A.authorSelection.afterNode(note.xmlPath) });
        } else A.setFileContent(file, next);
        editing = null;
        footnoteEditDialog.close();
        if (!restoreOrigin(target, true) && surface) A.authorNotes?.focusAfter(surface, note.xmlPath);
        A.setStatus('注脚已更新，可撤销 · 点击保存后写入工作区');
        refresh(true);
      } catch (e) { $('footnoteEditError').textContent = messageOf(e); }
    });
    A.events.on('project:changed', () => { revision = ''; scheduleRefresh(); });
    A.events.on('footnotes:numbered', () => { revision = ''; scheduleRefresh(); });
    /** @param {string} path @param {string} xmlPath */
    async function editAt(path, xmlPath) {
      const ticket = ++editRequest, workspace = A.api.token;
      try {
        const file = A.state.filesMap.get(path);
        /** @type {Editable|null|undefined} */
        let note = await A.notePresentation.resolve(path, xmlPath).catch(() => null);
        if (ticket !== editRequest || workspace !== A.api.token) return;
        note ||= file && core.listFootnotes(file.current, path).find(note => note.xmlPath === xmlPath);
        if (!note) throw new Error('注脚位置已变化，请重新点击正文标记');
        if (note.referenced) { show(true); error('这条注脚引用公共内容，请在列表中选择“编辑引用源”。'); return; }
        await beginEdit(note);
      } catch (e) { A.setStatus(messageOf(e), true); }
    }
    return { scheduleRefresh, syncMode, show, setVisible, setScope, editAt, hidePeek, followMarker };
  }
  const api = { createPanel };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaFootnotes = api;
})(typeof window === 'undefined' ? globalThis : window);
