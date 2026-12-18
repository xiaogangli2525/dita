'use strict';
(function (root) {
  function createController(A) {
    const { state, dom } = A;
    const get = id => document.getElementById(id);
    const layout = document.querySelector('.layout');
    const mobileNavigation = root.matchMedia('(max-width:700px)');
    const laptop = root.matchMedia('(min-width:1000px) and (max-width:1280px)');
    const wide = root.matchMedia('(min-width:1000px)');
    let panel = null, opener = null, navHidden = false, placement = 'auto', overlay = false, onLeaveAI = null;
    try { navHidden = root.localStorage.getItem('dita-lite:nav-hidden') === 'true'; placement = root.localStorage.getItem('dita-lite:panel-placement') || 'auto'; } catch { /* Browser preferences are optional. */ }
    const workflow = () => ['review', 'ai-scan', 'ai-write'].includes(panel);
    const right = () => workflow() && wide.matches && placement !== 'bottom';
    const collapsed = () => mobileNavigation.matches || navHidden || (right() && laptop.matches);
    function geometry() {
      if (!collapsed()) overlay = false;
      layout.classList.toggle('nav-collapsed', collapsed());
      layout.classList.toggle('workflow-right', right());
      layout.classList.toggle('workflow-bottom', workflow() && !right());
      document.body.classList.toggle('sidebar-open', overlay);
      get('sidebarBackdrop').hidden = !overlay;
      get('sidebarToggleButton').setAttribute('aria-expanded', String(!collapsed() || overlay));
      get('panelPlacement').hidden = !workflow() || !wide.matches;
      get('panelPlacement').textContent = right() ? '移至下方' : '移至右侧';
      get('sidebarCloseButton').title = '收起文档导航';
    }
    get('panelPlacement').addEventListener('click', () => {
      placement = right() ? 'bottom' : 'right';
      try { root.localStorage.setItem('dita-lite:panel-placement', placement); } catch { /* Optional preference. */ }
      overlay = false; geometry();
    });
    function dismissNavigation() { overlay = false; geometry(); }
    function leaveAI(next) { if (panel === 'ai-write' && next !== 'ai-write') onLeaveAI?.(); }

    const shortcutHelp = get('shortcutHelpDialog');
    function showShortcuts() {
      if (document.querySelector('dialog[open]:not(.ai-docked)')) return;
      shortcutHelp.showModal(); shortcutHelp.scrollTop = 0; get('shortcutHelpClose').focus();
    }
    get('shortcutHelpClose').addEventListener('click', () => shortcutHelp.close());
    shortcutHelp.addEventListener('keydown', event => {
      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); get('shortcutHelpClose').focus(); }
    });
    shortcutHelp.addEventListener('close', () => { if (!shortcutHelp.open) document.querySelector('[data-menu="help"]')?.focus({ preventScroll: true }); });
    A.events.on('workspace:willChange', () => shortcutHelp.close());
    function renderPanel() {
      dom.inspector.hidden = !panel;
      layout.classList.toggle('panel-open', Boolean(panel));
      dom.inspector.classList.toggle('notes-open', panel === 'notes');
      dom.inspector.classList.toggle('reviewing', panel === 'review');
      dom.inspector.classList.toggle('scanning', panel === 'ai-scan');
      dom.inspector.classList.toggle('ai-writing', panel === 'ai-write');
      dom.inspectorTitle.textContent = ({ properties: '内容设置', notes: '型号注脚', review: '审阅变更', 'ai-scan': '全文扫描', 'ai-write': 'AI 写作' })[panel] || '辅助面板';
      get('aiDock').hidden = panel !== 'ai-write';
      get('aiScanPanel').hidden = panel !== 'ai-scan';
      dom.attributesPanel.hidden = panel !== 'properties';
      dom.inspectorElement.hidden = panel !== 'properties';
      if (panel !== 'properties') dom.contextToolbar.hidden = true;
      document.querySelector('.inspector-tabs').hidden = workflow();
      for (const [id, name] of [['propertiesTab', 'properties'], ['footnotesTab', 'notes']]) {
        get(id).classList.toggle('active', panel === name);
        get(id).setAttribute('aria-selected', String(panel === name));
      }
      document.querySelectorAll('[data-panel]').forEach(button => {
        button.classList.toggle('active', button.dataset.panel === panel);
        button.setAttribute('aria-expanded', String(button.dataset.panel === panel));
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
      if (caret) caret.collapse(selection.focusNode === caret.startContainer && selection.focusOffset === caret.startOffset);
      const point = caret?.getBoundingClientRect();
      const anchor = point?.height && point.top >= bounds.top && point.bottom <= bounds.bottom ? caret : element;
      const offset = anchor.getBoundingClientRect().top - bounds.top;
      return () => {
        if (editor.contains(element)) editor.scrollTop += anchor.getBoundingClientRect().top - editor.getBoundingClientRect().top - offset;
      };
    }
    function openPanel(name) {
      const restore = name === 'properties' && !panel ? visibleAnchor() : null;
      leaveAI(name); dismissNavigation(); opener = document.activeElement;
      if (name === 'review') { A.setMode('review'); return; }
      if (state.mode === 'review') A.setMode('visual');
      panel = name;
      if (name === 'properties') A.inspector.render();
      renderPanel();
      restore?.();
    }
    function closePanel({ restoreFocus = true } = {}) {
      const restore = panel === 'properties' ? visibleAnchor() : null;
      leaveAI(null);
      if (state.mode === 'review') A.setMode('visual');
      panel = null;
      renderPanel();
      if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
      restore?.();
    }
    function syncMode() {
      if (state.mode === 'review') {
        if (panel !== 'review') opener = document.activeElement;
        leaveAI('review'); panel = 'review';
      }
      else if (panel === 'review') panel = null;
      renderPanel();
      for (const [id, mode] of [['visualButton', 'visual'], ['previewButton', 'preview'], ['sourceButton', 'editor']]) get(id).setAttribute('aria-pressed', String(state.mode === mode));
    }
    function sidebar(open, { restoreFocus = false } = {}) {
      if (open && collapsed()) {
        if (mobileNavigation.matches && panel && panel !== 'ai-write') closePanel({ restoreFocus: false });
        overlay = true; geometry(); get('sidebarCloseButton').focus(); return;
      }
      dismissNavigation();
      if (restoreFocus) get('sidebarToggleButton').focus();
    }
    get('sidebarToggleButton').addEventListener('click', () => {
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
    document.querySelectorAll('[data-panel]').forEach(button => button.addEventListener('click', () => {
      if (panel === button.dataset.panel) closePanel();
      else openPanel(button.dataset.panel);
    }));
    get('propertiesTab').addEventListener('click', () => openPanel('properties'));
    get('footnotesTab').addEventListener('click', () => openPanel('notes'));
    get('inspectorCloseButton').addEventListener('click', () => closePanel());
    get('sidebarBackdrop').addEventListener('click', () => sidebar(false, { restoreFocus: true }));
    document.addEventListener('keydown', event => {
      // Modal dialogs own Escape; closing a form must not also dismiss its panel.
      if (document.querySelector('dialog[open]:not(.ai-docked)')) return;
      const navigationOpen = overlay;
      if (navigationOpen && event.key === 'Tab' && !event.ctrlKey && !event.metaKey) {
        const controls = Array.from(get('workspaceSidebar').querySelectorAll('button, input, select, summary, [tabindex="0"]')).filter(node => !node.disabled && node.getClientRects().length && (!node.closest('details:not([open])') || node.tagName === 'SUMMARY') && node.tabIndex >= 0);
        const first = controls[0], last = controls[controls.length - 1], focused = document.activeElement;
        if (first && (!get('workspaceSidebar').contains(focused) || focused === (event.shiftKey ? first : last))) {
          event.preventDefault(); (event.shiftKey ? last : first).focus();
        }
      }
      if (event.key !== 'Escape') return;
      if (navigationOpen) { sidebar(false, { restoreFocus: true }); return; }
      if (panel) closePanel();
    });
    A.events.on('file:opened', () => sidebar(false));
    A.events.on('workspace:willChange', () => closePanel({ restoreFocus: false }));

    // Navigation width is a browser preference; it never enters document state.
    const sidebarResize = get('sidebarResize'), widthKey = 'dita-lite:sidebar-width';
    let preferredWidth = 296, navigationDrag = null;
    try { const saved = Number(root.localStorage.getItem(widthKey)); if (Number.isFinite(saved) && saved > 0) preferredWidth = Math.max(260, Math.min(400, saved)); } catch { /* Storage may be unavailable. */ }
    const maximumWidth = () => Math.max(260, Math.min(400, Math.floor(layout.clientWidth * .42)));
    function renderNavigationWidth() {
      const maximum = maximumWidth(), applied = Math.min(preferredWidth, maximum);
      layout.style.setProperty('--sidebar-width', applied + 'px');
      sidebarResize.setAttribute('aria-valuemax', String(maximum));
      sidebarResize.setAttribute('aria-valuenow', String(applied));
      sidebarResize.setAttribute('aria-valuetext', applied + ' 像素');
    }
    function rememberNavigationWidth() { try { root.localStorage.setItem(widthKey, String(preferredWidth)); } catch { /* Resizing remains usable without storage. */ } }
    function setNavigationWidth(value) { preferredWidth = Math.max(260, Math.min(maximumWidth(), Math.round(value))); renderNavigationWidth(); }
    function finishNavigationDrag() { if (!navigationDrag) return; navigationDrag = null; document.body.classList.remove('resizing-navigation'); rememberNavigationWidth(); }
    sidebarResize.addEventListener('pointerdown', event => {
      if (event.button !== 0 || mobileNavigation.matches) return;
      navigationDrag = { x: event.clientX, width: Number(sidebarResize.getAttribute('aria-valuenow')) };
      sidebarResize.setPointerCapture(event.pointerId); document.body.classList.add('resizing-navigation'); event.preventDefault();
    });
    sidebarResize.addEventListener('pointermove', event => { if (navigationDrag) setNavigationWidth(navigationDrag.width + event.clientX - navigationDrag.x); });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) sidebarResize.addEventListener(event, finishNavigationDrag);
    sidebarResize.addEventListener('dblclick', () => { setNavigationWidth(296); rememberNavigationWidth(); });
    sidebarResize.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const current = Number(sidebarResize.getAttribute('aria-valuenow'));
      setNavigationWidth(event.key === 'Home' ? 260 : event.key === 'End' ? maximumWidth() : current + (event.key === 'ArrowRight' ? 16 : -16)); rememberNavigationWidth();
    });
    root.addEventListener('resize', () => { finishNavigationDrag(); renderNavigationWidth(); geometry(); });

    const resize = get('inspectorResize');
    let width = 320, drag = null;
    function setWidth(value) {
      width = Math.max(280, Math.min(480, value));
      layout.style.setProperty('--inspector-width', width + 'px');
      resize.setAttribute('aria-valuenow', String(width));
    }
    resize.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, width };
      resize.setPointerCapture(event.pointerId); event.preventDefault();
    });
    resize.addEventListener('pointermove', event => { if (drag) setWidth(drag.width + drag.x - event.clientX); });
    resize.addEventListener('lostpointercapture', () => { drag = null; });
    resize.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      setWidth(event.key === 'Home' ? 280 : event.key === 'End' ? 480 : width + (event.key === 'ArrowLeft' ? 16 : -16));
    });
    const header = document.querySelector('.app-header'), footer = document.querySelector('.statusbar');
    const measure = () => {
      document.documentElement.style.setProperty('--workspace-header-bottom', Math.ceil(header.getBoundingClientRect().bottom) + 'px');
      document.documentElement.style.setProperty('--workspace-footer-height', Math.ceil(footer.getBoundingClientRect().height) + 'px');
    };
    const observer = new ResizeObserver(measure); observer.observe(header); observer.observe(footer);
    measure(); renderNavigationWidth(); renderPanel();
    return { openPanel, closePanel, syncMode, sidebar, showShortcuts, onLeaveAI(callback) { onLeaveAI = callback; } };
  }
  root.DitaWorkspaceShell = { createController };
})(window);
