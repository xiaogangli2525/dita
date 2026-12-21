// @ts-check
'use strict';
(function (root) {
  const titles = { properties: '内容设置', notes: '型号注脚', review: '审阅变更', 'ai-scan': '全文扫描', 'ai-write': 'AI 写作' };
  /** @typedef {keyof typeof titles} Panel
   * @typedef {{x:number,width:number,pointer:number,restore?:(()=>void)}} Drag
   * @param {{state:Pick<import('../data-contracts').WorkspaceState,'mode'|'activePath'> & {selectedVisualElement:Element|null},
   * dom:Record<'inspector'|'inspectorTitle'|'attributesPanel'|'inspectorElement'|'contextToolbar'|'reviewButton'|'visualEditor',HTMLElement>,
   * events:{on(name:string,fn:()=>void):unknown}, setMode(mode:'visual'|'review'):void,
   * footnotes:{setVisible(visible:boolean):void,followMarker(marker:HTMLElement|null):void},inspector:{render():void}}} A */
  function createController(A) {
    const { state, dom } = A;
    const { required: get, control } = root.DitaAppDom;
    /** @param {string} selector */
    function region(selector) {
      const node = document.querySelector(selector);
      if (!(node instanceof HTMLElement)) throw Error('缺少工作台区域 ' + selector);
      return node;
    }
    const layout = region('.layout'), tabs = region('.inspector-tabs');
    const mobileNavigation = root.matchMedia('(max-width:700px)');
    const laptop = root.matchMedia('(min-width:1000px) and (max-width:1280px)');
    const wide = root.matchMedia('(min-width:1000px)');
    /** @type {Panel|null} */
    let panel = null;
    /** @type {Element|null} */
    let opener = null;
    /** @type {(()=>void)|null} */
    let onLeaveAI = null;
    let navHidden = false, placement = 'auto', overlay = false;
    try { navHidden = root.localStorage.getItem('dita-lite:nav-hidden') === 'true'; placement = root.localStorage.getItem('dita-lite:panel-placement') || 'auto'; } catch { /* Browser preferences are optional. */ }
    for (const id of ['mapCompact', 'mapWrap']) {
      const checkbox = control(id, HTMLInputElement), key = 'dita-lite:' + id;
      try {
        const saved = root.localStorage.getItem(key);
        if (saved !== null) checkbox.checked = saved === 'true';
      } catch { /* Display preferences are optional. */ }
      checkbox.addEventListener('change', () => {
        try { root.localStorage.setItem(key, String(checkbox.checked)); } catch { /* Session only. */ }
      });
    }
    const focusButton = control('focusButton', HTMLButtonElement);
    let focused = false;
    function focusMode(enabled = !focused, table = false) {
      if (enabled === focused || (enabled && focusButton.disabled)) return;
      const restore = visibleAnchor();
      focused = enabled; overlay = false;
      layout.classList.toggle('writing-focus', focused);
      layout.classList.toggle('table-focus', focused && table);
      focusButton.setAttribute('aria-pressed', String(focused));
      const label = focusButton.querySelector('span');
      if (label) label.textContent = focused ? '退出专注' : '专注';
      geometry();
      restore?.();
    }
    focusButton.addEventListener('click', () => focusMode());
    dom.attributesPanel.addEventListener('click', event => {
      if (!(event.target instanceof Element) || !event.target.closest('button.table-expand')) return;
      const cell = state.selectedVisualElement?.closest('td, th');
      if (!cell || !dom.visualEditor.contains(cell) || state.mode !== 'visual') return;
      focusMode(true, true);
      const surface = cell.closest('.map-topic-surface') || dom.visualEditor;
      if (surface instanceof HTMLElement) surface.focus({preventScroll:true});
      if (!cell.contains(root.getSelection()?.focusNode || null)) root.getSelection()?.collapse(cell,0);
      const bounds = dom.visualEditor.getBoundingClientRect(), box = cell.getBoundingClientRect();
      if (box.top < bounds.top || box.bottom > bounds.bottom) cell.scrollIntoView({block:'center',inline:'nearest'});
    });
    const workflow = () => panel !== null && ['review', 'ai-scan', 'ai-write'].includes(panel);
    const right = () => Boolean(panel) && wide.matches && (!workflow() || placement !== 'bottom');
    const collapsed = () => mobileNavigation.matches || navHidden || (right() && laptop.matches);
    function geometry() {
      if (!collapsed()) overlay = false;
      layout.classList.toggle('nav-collapsed', collapsed());
      layout.classList.toggle('workflow-right', right());
      layout.classList.toggle('workflow-bottom', workflow() && !right());
      document.body.classList.toggle('sidebar-open', overlay);
      get('sidebarBackdrop').hidden = !overlay;
      get('sidebarToggleButton').setAttribute('aria-expanded', String(!focused && (!collapsed() || overlay)));
      get('panelPlacement').hidden = !workflow() || !wide.matches;
      get('panelPlacement').textContent = right() ? '移至下方' : '移至右侧';
      renderWidths();
      get('sidebarCloseButton').title = '收起文档导航';
    }
    get('panelPlacement').addEventListener('click', () => {
      placement = right() ? 'bottom' : 'right';
      try { root.localStorage.setItem('dita-lite:panel-placement', placement); } catch { /* Optional preference. */ }
      overlay = false; geometry();
    });
    function dismissNavigation() { overlay = false; geometry(); }
    /** @param {Panel|null} next */
    function leaveAI(next) { if (panel === 'ai-write' && next !== 'ai-write') onLeaveAI?.(); }

    const shortcutHelp = control('shortcutHelpDialog', HTMLDialogElement);
    function showShortcuts() {
      if (document.querySelector('dialog[open]:not(.ai-docked)')) return;
      shortcutHelp.showModal(); shortcutHelp.scrollTop = 0; get('shortcutHelpClose').focus();
    }
    get('shortcutHelpClose').addEventListener('click', () => shortcutHelp.close());
    shortcutHelp.addEventListener('keydown', event => {
      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); get('shortcutHelpClose').focus(); }
    });
    shortcutHelp.addEventListener('close', () => { if (!shortcutHelp.open) region('[data-menu="help"]').focus({ preventScroll: true }); });
    A.events.on('workspace:willChange', () => shortcutHelp.close());
    const followButton = control('inspectorFollow', HTMLButtonElement);
    const followKey = 'dita-lite:inspector-follow';
    let following = false;
    try { following = root.localStorage.getItem(followKey) === 'true'; } catch { /* Session preference only. */ }
    function syncFollowButton() {
      followButton.setAttribute('aria-pressed',String(following));
      followButton.title = following ? '正在跟随正文选择，单击切回手动切换' : '跟随正文选择，在内容设置和型号注脚之间自动切换';
      followButton.hidden = workflow() || state.mode !== 'visual';
    }
    function followSelection(refresh = false) {
      const element = state.selectedVisualElement;
      if (!following || focused || state.mode !== 'visual' || !element || !dom.visualEditor.contains(element) ||
          (panel !== 'properties' && panel !== 'notes') || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      const marker = element.closest('.fn-ref,[data-dita-source="fn"]');
      const next = marker ? 'notes' : 'properties';
      if (panel !== next) {
        const restore = visibleAnchor();
        panel = next;
        if (refresh && panel === 'properties') A.inspector.render();
        renderPanel();
        restore?.();
      }
      if (marker instanceof HTMLElement) A.footnotes.followMarker(marker);
    }
    followButton.addEventListener('click', () => {
      following = !following;
      try { root.localStorage.setItem(followKey,String(following)); } catch { /* Session preference only. */ }
      syncFollowButton();
      if (following) followSelection(true);
      else A.footnotes.followMarker(null);
    });
    function renderPanel() {
      syncFollowButton();
      dom.inspector.hidden = !panel;
      layout.classList.toggle('panel-open', Boolean(panel));
      dom.inspector.classList.toggle('notes-open', panel === 'notes');
      dom.inspector.classList.toggle('reviewing', panel === 'review');
      dom.inspector.classList.toggle('scanning', panel === 'ai-scan');
      dom.inspector.classList.toggle('ai-writing', panel === 'ai-write');
      dom.inspectorTitle.textContent = panel ? titles[panel] : '辅助面板';
      get('aiDock').hidden = panel !== 'ai-write';
      get('aiScanPanel').hidden = panel !== 'ai-scan';
      dom.attributesPanel.hidden = panel !== 'properties';
      dom.inspectorElement.hidden = panel !== 'properties';
      if (panel !== 'properties') dom.contextToolbar.hidden = true;
      tabs.hidden = workflow();
      dom.inspectorTitle.hidden = !tabs.hidden;
      for (const [id, name] of [['propertiesTab', 'properties'], ['footnotesTab', 'notes']]) {
        get(id).classList.toggle('active', panel === name);
        get(id).setAttribute('aria-selected', String(panel === name));
      }
      document.querySelectorAll('[data-panel]').forEach(button => {
        button.classList.toggle('active', button.getAttribute('data-panel') === panel);
        button.setAttribute('aria-expanded', String(button.getAttribute('data-panel') === panel));
      });
      dom.reviewButton.setAttribute('aria-expanded', String(panel === 'review'));
      get('aiButton').classList.toggle('active', panel === 'ai-write');
      A.footnotes.setVisible(panel === 'notes'); geometry();
    }
    // A side panel changes line wrapping above the selection. Keep its
    // visible position without pulling a reader back to an old selection.
    function visibleAnchor() {
      const element = state.selectedVisualElement, editor = dom.visualEditor;
      if (state.mode !== 'visual' || !element || !editor.contains(element)) return;
      const bounds = editor.getBoundingClientRect(), box = element.getBoundingClientRect();
      if (box.bottom <= bounds.top || box.top >= bounds.bottom || !box.height) return;
      const selection = root.getSelection();
      const caret = selection?.rangeCount && element.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
      if (caret && selection) caret.collapse(selection.focusNode === caret.startContainer && selection.focusOffset === caret.startOffset);
      const point = caret?.getBoundingClientRect();
      const anchor = caret && point?.height && point.top >= bounds.top && point.bottom <= bounds.bottom ? caret : element;
      const offset = anchor.getBoundingClientRect().top - bounds.top;
      return () => {
        if (editor.contains(element)) editor.scrollTop += anchor.getBoundingClientRect().top - editor.getBoundingClientRect().top - offset;
      };
    }
    /** @param {Panel} name */
    function openPanel(name) {
      focusMode(false);
      const restore = visibleAnchor();
      leaveAI(name); dismissNavigation(); opener = document.activeElement;
      if (name === 'review') { A.setMode('review'); return; }
      if (state.mode === 'review') A.setMode('visual');
      panel = name;
      if (name === 'properties') A.inspector.render();
      renderPanel();
      restore?.();
    }
    function closePanel({ restoreFocus = true } = {}) {
      const restore = panel !== 'review' ? visibleAnchor() : null;
      leaveAI(null);
      if (state.mode === 'review') A.setMode('visual');
      panel = null;
      renderPanel();
      if (restoreFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
      restore?.();
    }
    function syncMode() {
      if (state.mode === 'review') focusMode(false);
      if (state.mode === 'review') {
        if (panel !== 'review') opener = document.activeElement;
        leaveAI('review'); panel = 'review';
      }
      else if (panel === 'review') panel = null;
      renderPanel();
      for (const [id, mode] of [['visualButton', 'visual'], ['previewButton', 'preview'], ['sourceButton', 'editor']]) get(id).setAttribute('aria-pressed', String(state.mode === mode));
    }
    /** @param {boolean} open */
    function sidebar(open, { restoreFocus = false } = {}) {
      if (open) focusMode(false);
      if (open && collapsed()) {
        if (mobileNavigation.matches && panel && panel !== 'ai-write') closePanel({ restoreFocus: false });
        overlay = true; geometry(); get('sidebarCloseButton').focus(); return;
      }
      dismissNavigation();
      if (restoreFocus) get('sidebarToggleButton').focus();
    }
    get('sidebarToggleButton').addEventListener('click', () => {
      if (focused) { focusMode(false); if (!collapsed()) return; }
      if (overlay) return sidebar(false, { restoreFocus: true });
      if (collapsed()) {
        if (navHidden && !mobileNavigation.matches && !(right() && laptop.matches)) {
          navHidden = false;
        } else return sidebar(true);
      } else navHidden = true;
      try { root.localStorage.setItem('dita-lite:nav-hidden', String(navHidden)); } catch { /* Optional preference. */ }
      geometry();
    });
    get('sidebarCloseButton').addEventListener('click', () => {
      if (overlay) return sidebar(false, { restoreFocus: true });
      navHidden = true;
      try { root.localStorage.setItem('dita-lite:nav-hidden', 'true'); } catch { /* Optional preference. */ }
      geometry(); get('sidebarToggleButton').focus();
    });
    for (const name of /** @type {Panel[]} */ (Object.keys(titles))) {
      for (const button of document.querySelectorAll('[data-panel="' + name + '"]')) {
        button.addEventListener('click', () => panel === name ? closePanel() : openPanel(name));
      }
    }
    get('propertiesTab').addEventListener('click', () => openPanel('properties'));
    get('footnotesTab').addEventListener('click', () => openPanel('notes'));
    get('inspectorCloseButton').addEventListener('click', () => closePanel());
    get('sidebarBackdrop').addEventListener('click', () => sidebar(false, { restoreFocus: true }));
    document.addEventListener('keydown', event => {
      // Modal dialogs own Escape; closing a form must not also dismiss its panel.
      if (document.querySelector('dialog[open]:not(.ai-docked)')) return;
      const navigationOpen = overlay;
      if (navigationOpen && event.key === 'Tab' && !event.ctrlKey && !event.metaKey) {
        const controls = Array.from(get('workspaceSidebar').querySelectorAll('button, input, select, summary, [tabindex="0"]')).filter(/** @returns {node is HTMLElement} */ node => node instanceof HTMLElement && !node.matches(':disabled') && node.getClientRects().length > 0 && (!node.closest('details:not([open])') || node.tagName === 'SUMMARY') && node.tabIndex >= 0);
        const first = controls[0], last = controls[controls.length - 1], focused = document.activeElement;
        if (first && (!get('workspaceSidebar').contains(focused) || focused === (event.shiftKey ? first : last))) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      }
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      if (focused) { focusMode(false); return; }
      if (navigationOpen) { sidebar(false, { restoreFocus: true }); return; }
      if (panel) closePanel();
    });
    A.events.on('file:opened', () => sidebar(false));
    A.events.on('workspace:willChange', () => { focusMode(false); closePanel({ restoreFocus: false }); });
    A.events.on('file:closed', () => { if (!state.activePath) focusMode(false); });

    // A temporary viewport constraint must not overwrite either preference.
    const sidebarResize = get('sidebarResize'), inspectorResize = get('inspectorResize');
    const rail = region('.panel-rail'), desktop = root.matchMedia('(min-width:1281px)');
    /** @param {HTMLElement} handle @param {string} property @param {number} initial
     * @param {number} min @param {number} max @param {1|-1} direction */
    function bindWidth(handle, property, initial, min, max, direction) {
      const base = 'dita-lite:' + property;
      /** @type {Map<string, number>} */
      const preferences = new Map();
      let key = '', defaultWidth = initial;
      const resizing = direction === 1 ? 'resizing-navigation' : 'resizing-inspector';
      let preferred = initial, applied = initial, limit = max;
      /** @type {Drag|null} */
      let drag = null;
      function selectPreference() {
        const tool = direction === -1 ? panel : null;
        const next = tool ? base + ':' + tool : base;
        if (key === next) return;
        key = next;
        defaultWidth = tool === 'notes' ? 352 : tool === 'review' ? 376 :
          tool === 'ai-write' || tool === 'ai-scan' ? 400 : initial;
        preferred = defaultWidth;
        const cached = preferences.get(key);
        if (cached !== undefined) { preferred = cached; return; }
        try {
          // The former shared width is the fallback for existing installations.
          const saved = Number(root.localStorage.getItem(key) ?? root.localStorage.getItem(base));
          if (Number.isFinite(saved) && saved > 0) preferred = Math.max(min, Math.min(max, Math.round(saved)));
        } catch { /* Local preferences are optional. */ }
      }
      function remember() {
        preferences.set(key, preferred);
        try { root.localStorage.setItem(key, String(preferred)); } catch { /* Session-only resize. */ }
      }
      /** @param {number} available */
      function render(available) {
        selectPreference();
        limit = Math.max(min, Math.min(max, Math.floor(available)));
        applied = Math.min(preferred, limit);
        layout.style.setProperty('--' + property, applied + 'px');
        handle.setAttribute('aria-valuemax', String(limit));
        handle.setAttribute('aria-valuenow', String(applied));
        handle.setAttribute('aria-valuetext', applied + ' 像素');
        return applied;
      }
      /** @param {number} value */
      function change(value) {
        preferred = Math.max(min, Math.min(limit, Math.round(value)));
        renderWidths();
      }
      function finish() {
        if (!drag) return;
        const restore = drag.restore;
        drag = null;
        document.body.classList.remove(resizing);
        remember(); restore?.();
      }
      handle.addEventListener('pointerdown', event => {
        if (drag || event.button !== 0 || !event.isPrimary || mobileNavigation.matches) return;
        drag = { x: event.clientX, width: applied, pointer: event.pointerId, restore: visibleAnchor() };
        handle.setPointerCapture(event.pointerId);
        document.body.classList.add(resizing); event.preventDefault();
      });
      handle.addEventListener('pointermove', event => {
        if (drag?.pointer === event.pointerId) change(drag.width + direction * (event.clientX - drag.x));
      });
      for (const event of /** @type {const} */ (['pointerup', 'pointercancel', 'lostpointercapture'])) {
        handle.addEventListener(event, e => { if (drag?.pointer === e.pointerId) finish(); });
      }
      handle.addEventListener('dblclick', () => {
        const restore = visibleAnchor(); change(defaultWidth); remember(); restore?.();
      });
      handle.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const restore = visibleAnchor();
        change(event.key === 'Home' ? min : event.key === 'End' ? limit : applied + direction * (event.key === 'ArrowRight' ? 16 : -16));
        remember(); restore?.();
      });
      return { render, finish };
    }
    const navigation = bindWidth(sidebarResize, 'sidebar-width', 296, 260, 400, 1);
    const inspector = bindWidth(inspectorResize, 'inspector-width', 320, 280, 480, -1);
    function renderWidths() {
      const width = layout.clientWidth, railWidth = rail.offsetWidth;
      const left = navigation.render(width * .42);
      // Reserve room for the document when both columns share the grid.
      const docked = right() || (desktop.matches && !workflow());
      inspector.render(docked ? width - (collapsed() ? 0 : left) - railWidth - 520 : 480);
    }
    root.addEventListener('resize', () => { navigation.finish(); inspector.finish(); geometry(); });
    const header = region('.app-header'), footer = region('.statusbar');
    const measure = () => {
      document.documentElement.style.setProperty('--workspace-header-bottom', Math.ceil(header.getBoundingClientRect().bottom) + 'px');
      document.documentElement.style.setProperty('--workspace-footer-height', Math.ceil(footer.getBoundingClientRect().height) + 'px');
    };
    const observer = new ResizeObserver(measure); observer.observe(header); observer.observe(footer);
    measure(); renderPanel();
    return { openPanel, closePanel, syncMode, sidebar, showShortcuts, followSelection, onLeaveAI(/** @type {()=>void} */ callback) { onLeaveAI = callback; } };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaWorkspaceShell = api;
})(typeof window === 'undefined' ? globalThis : window);
