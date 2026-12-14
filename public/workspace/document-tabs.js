// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').DocumentState} DocumentState */
  /**
   * @param {{state: Pick<import('../data-contracts').WorkspaceState, 'filesMap'|'activePath'|'mapAuthorPaths'>,
   *   tabs: HTMLElement, label(file: DocumentState): string, openFile(path: string): Promise<DocumentState | null>,
   *   closeFile(path: string): void, report(message: string): void}} ports
   */
  function create({ state, tabs, label, openFile, closeFile, report }) {
    const strip = tabs.parentElement;
    const trigger = document.getElementById('switchDocument'), count = document.getElementById('tabCount');
    const dialog = document.getElementById('switchDialog'), query = document.getElementById('switchQuery');
    const results = document.getElementById('switchResults');
    if (!strip || !trigger || !count || !(dialog instanceof HTMLDialogElement) || !(query instanceof HTMLInputElement) || !results) {
      throw Error('文档切换控件未加载');
    }
    const active = () => tabs.querySelector('.active');
    // Scroll just this strip. scrollIntoView could move the author surface or workspace.
    function reveal() {
      const tab = active();
      if (!tab) return;
      const box = tabs.getBoundingClientRect(), item = tab.getBoundingClientRect();
      if (item.left < box.left) tabs.scrollLeft += item.left - box.left - 4;
      else if (item.right > box.right) tabs.scrollLeft += item.right - box.right + 4;
    }
    new ResizeObserver(reveal).observe(tabs);

    function focusActive() {
      const tab = active();
      if (tab instanceof HTMLElement) tab.focus({ preventScroll: true });
    }
    /** @param {string} path */
    async function select(path, focus = false) {
      try {
        const file = await openFile(path);
        if (focus && file && state.activePath === path) focusActive();
      } catch (error) { report(error instanceof Error ? error.message : String(error)); }
    }
    /** @param {{path: string, name: string, modified: boolean}} info */
    function makeTab({ path, name, modified }) {
      const tab = document.createElement('div'), selected = path === state.activePath;
      tab.className = selected ? 'tab active' : 'tab';
      tab.dataset.path = path;
      tab.title = path;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const title = document.createElement('span'), dirty = document.createElement('span');
      title.textContent = name;
      dirty.className = 'dirty';
      dirty.hidden = !modified;
      dirty.textContent = '●';
      tab.setAttribute('aria-label', title.textContent + (dirty.hidden ? '' : '，未保存'));
      const close = document.createElement('button');
      close.className = 'close';
      close.textContent = '×';
      close.setAttribute('aria-label', '关闭 ' + title.textContent);
      close.addEventListener('click', event => { event.stopPropagation(); closeFile(path); });
      tab.append(title, dirty, close);
      tab.addEventListener('click', () => select(path));
      tab.addEventListener('keydown', event => {
        if (event.target !== tab) return;
        const items = Array.from(tabs.children), index = items.indexOf(tab);
        if (event.key === 'Delete') {
          event.preventDefault();
          closeFile(path);
          focusActive();
          return;
        }
        const position = new Map([['Home', 0], ['End', items.length - 1], ['ArrowLeft', (index + items.length - 1) % items.length],
          ['ArrowRight', (index + 1) % items.length], ['Enter', index], [' ', index]]).get(event.key);
        if (position === undefined) return;
        event.preventDefault();
        const destination = items[position].getAttribute('data-path');
        if (destination) void select(destination, true);
      });
      return tab;
    }

    const filter = () => {
      const term = query.value.trim().toLowerCase();
      results.replaceChildren();
      for (const tab of tabs.children) {
        const path = tab.getAttribute('data-path'), title = tab.firstElementChild?.textContent || '';
        if (!path || !(title + '\n' + path).toLowerCase().includes(term)) continue;
        const button = document.createElement('button'), name = document.createElement('strong'), location = document.createElement('small');
        button.type = 'button';
        if (path === state.activePath) button.setAttribute('aria-current', 'page');
        name.textContent = title + (tab.querySelector('.dirty:not([hidden])') ? ' · 未保存' : '');
        location.textContent = path;
        button.append(name, location);
        button.addEventListener('click', () => { dialog.close(); void select(path, true); });
        results.append(button);
      }
      if (!results.childElementCount) {
        const empty = document.createElement('p');
        empty.setAttribute('role', 'status');
        empty.textContent = '已打开的文档中没有匹配项';
        results.append(empty);
      }
      results.scrollTop = 0;
    };
    trigger.addEventListener('click', () => { query.value = ''; filter(); dialog.showModal(); query.focus(); });
    document.getElementById('switchClose')?.addEventListener('click', () => dialog.close());
    query.addEventListener('input', filter);
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229) return;
      const items = Array.from(results.querySelectorAll('button'));
      if (event.target === query && event.key === 'Enter') {
        event.preventDefault();
        items[0]?.click();
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        const controls = [query, ...items], delta = event.key === 'ArrowUp' ? -1 : 1;
        const index = controls.findIndex(item => item === document.activeElement);
        controls[(index + delta + controls.length) % controls.length].focus();
      }
    });
    // Leave focus and manual scrolling intact when a keystroke changes no tab.
    let previous = '';
    const render = () => {
      const activeMap = /\.ditamap$/i.test(state.activePath);
      const childDirty = Array.from(state.mapAuthorPaths).some(path => state.filesMap.get(path)?.dirty);
      const entries = [];
      for (const file of state.filesMap.values()) {
        if (activeMap && state.mapAuthorPaths.has(file.path)) continue;
        const modified = file.dirty || (childDirty && /\.ditamap$/i.test(file.path));
        entries.push({ path: file.path, name: label(file), modified });
      }
      const signature = JSON.stringify([state.activePath, entries]);
      if (signature === previous) return;
      previous = signature;
      const fragment = document.createDocumentFragment();
      for (const entry of entries) fragment.append(makeTab(entry));
      const total = fragment.childElementCount;
      const scroll = tabs.scrollLeft;
      tabs.replaceChildren(fragment);
      strip.hidden = total < 2;
      count.textContent = String(total);
      trigger.setAttribute('aria-label', '切换文档，已打开 ' + total + ' 份');
      if (dialog.open) {
        if (strip.hidden) dialog.close();
        else filter();
      }
      if (!strip.hidden) { tabs.scrollLeft = scroll; reveal(); }
    };
    return { render };
  }
  const api = { create };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentTabs = api;
})(typeof window === 'undefined' ? globalThis : window);
