// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').DocumentState} DocumentState */
  /** @typedef {{path:string, name:string, modified:boolean}} Entry */
  /** @param {readonly Entry[]} entries @param {string} query @param {boolean} onlyDirty */
  function matchDocuments(entries, query, onlyDirty) {
    const term = query.trim().toLowerCase();
    const words = term.split(/\s+/);
    const matches = [];
    for (const entry of entries) {
      if (onlyDirty && !entry.modified) continue;
      const path = entry.path.toLowerCase(), title = entry.name.toLowerCase();
      if (!words.every(word => title.includes(word) || path.includes(word))) continue;
      const filename = path.slice(path.lastIndexOf('/') + 1);
      // Stable sorting keeps open order within each rank, including an empty query.
      const exact = path === term || title === term || filename === term;
      const prefix = title.startsWith(term) || filename.startsWith(term);
      matches.push({ entry, rank: exact ? 0 : prefix ? 1 : 2 });
    }
    return matches.sort((a, b) => a.rank - b.rank).map(match => match.entry);
  }
  /**
   * @param {{state: Pick<import('../data-contracts').WorkspaceState, 'filesMap'|'activePath'|'mapAuthorPaths'>,
   *   isOpen(path: string): boolean, tabs: HTMLElement, label(file: DocumentState): string, openFile(path: string): Promise<DocumentState | null>,
   *   closeFile(path: string): void, report(message: string): void}} ports
   */
  function create({ state, tabs, isOpen, label, openFile, closeFile, report }) {
    const strip = tabs.parentElement;
    const trigger = document.getElementById('switchDocument'), count = document.getElementById('tabCount');
    const dialog = document.getElementById('switchDialog'), query = document.getElementById('switchQuery');
    const results = document.getElementById('switchResults');
    const all = root.DitaAppDom.required('switchAll'), dirty = root.DitaAppDom.required('switchDirty');
    const status = root.DitaAppDom.required('switchMatches');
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
    /** @param {Entry} info */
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

    /** @type {Entry[]} */
    let visibleTabs = [];
    let onlyDirty = false;
    const filter = () => {
      const modifiedCount = visibleTabs.filter(entry => entry.modified).length;
      all.textContent = '全部 ' + visibleTabs.length;
      dirty.textContent = '未保存 ' + modifiedCount;
      all.setAttribute('aria-pressed', String(!onlyDirty));
      dirty.setAttribute('aria-pressed', String(onlyDirty));
      const matches = matchDocuments(visibleTabs, query.value, onlyDirty);
      status.textContent = query.value.trim() ? matches.length + ' 项匹配' : '';
      const focused = document.activeElement;
      const previousPath = focused instanceof HTMLElement && results.contains(focused) ? focused.dataset.path : null;
      const fragment = document.createDocumentFragment();
      let nextFocus;
      for (const { path, name, modified } of matches) {
        const button = document.createElement('button'), title = document.createElement('strong'), location = document.createElement('small');
        button.type = 'button';
        button.dataset.path = path;
        if (previousPath === path) nextFocus = button;
        const current = path === state.activePath;
        if (current) button.setAttribute('aria-current', 'page');
        title.textContent = name;
        location.textContent = path;
        button.append(title);
        if (current || modified) {
          const badge = document.createElement('span');
          badge.className = modified ? 'switch-unsaved' : 'switch-current';
          badge.textContent = current && modified ? '当前 · 未保存' : modified ? '未保存' : '当前';
          button.append(badge);
        }
        button.append(location);
        button.addEventListener('click', () => { dialog.close(); void select(path, true); });
        fragment.append(button);
      }
      if (!matches.length) {
        const empty = document.createElement('p');
        empty.textContent = onlyDirty && !modifiedCount ? '已打开的文档均已保存' : '没有匹配的文档，试试更短的关键词';
        fragment.append(empty);
      }
      results.replaceChildren(fragment);
      if (previousPath) (nextFocus || query).focus();
      else results.scrollTop = 0;
    };
    const switchFilter = (/** @type {boolean} */ modified) => {
      onlyDirty = modified;
      filter();
      query.focus();
    };
    all.addEventListener('click', () => switchFilter(false));
    dirty.addEventListener('click', () => switchFilter(true));
    trigger.addEventListener('click', () => {
      query.value = '';
      onlyDirty = false;
      filter();
      dialog.showModal();
      query.focus();
    });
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
      const childDirty = activeMap && Array.from(state.mapAuthorPaths).some(path => state.filesMap.get(path)?.dirty);
      const entries = [];
      for (const file of state.filesMap.values()) {
        if (!isOpen(file.path) && !file.dirty) continue;
        if (activeMap && state.mapAuthorPaths.has(file.path)) continue;
        const modified = file.dirty || (childDirty && file.path === state.activePath);
        entries.push({ path: file.path, name: label(file), modified });
      }
      const signature = JSON.stringify([state.activePath, entries]);
      if (signature === previous) return;
      previous = signature;
      visibleTabs = entries;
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
  const api = { create, matchDocuments };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDocumentTabs = api;
})(typeof window === 'undefined' ? globalThis : window);
