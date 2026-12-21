// @ts-check
'use strict';
(function (root) {
  /** @typedef {Parameters<typeof DitaMenuController.createController>[0]['definitions']} Commands
   * @param {Commands} definitions @param {()=>boolean} busy @param {(message:string,error?:boolean)=>void} status */
  function bind(definitions, busy, status) {
    const { control, required } = root.DitaAppDom;
    const dialog = control('commandPalette', HTMLDialogElement);
    const input = control('commandSearch', HTMLInputElement);
    const list = required('commandOptions'), counter = required('commandCount');
    const entries = Object.entries(definitions).flatMap(([section, items]) => {
      const group = document.querySelector('[data-menu="' + section + '"]')?.textContent || '';
      return items.filter(([label]) => label !== '命令面板').map(([label, action, shortcut, enabled]) =>
        ({ group, label, action, shortcut, enabled, text: [label, group, shortcut].join(' ').toLowerCase() }));
    });
    let matches = entries, active = -1;
    /** @param {number} index */
    function select(index) {
      list.children[active]?.setAttribute('aria-selected', 'false');
      active = index;
      const item = list.children[index];
      if (!item) { input.removeAttribute('aria-activedescendant'); return; }
      item.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', item.id);
      item.scrollIntoView({ block: 'nearest' });
    }
    /** @param {number} index */
    function run(index) {
      const entry = matches[index];
      if (!entry || busy() || entry.enabled?.() === false) return;
      dialog.close();
      Promise.resolve().then(entry.action).catch(error => status(error instanceof Error ? error.message : String(error), true));
    }
    function render() {
      const query = input.value.trim().toLowerCase(), words = query.split(/\s+/);
      matches = entries.filter(entry => entry.enabled?.() !== false && words.every(word => entry.text.includes(word)));
      if (query) matches.sort((a, b) => Number(b.label.toLowerCase().startsWith(query)) - Number(a.label.toLowerCase().startsWith(query)));
      counter.textContent = matches.length ? matches.length + ' 个可用命令' : '没有匹配的命令，请换个关键词';
      list.replaceChildren();
      matches.forEach(({ group, label, shortcut }, index) => {
        const item = document.createElement('div'), section = document.createElement('span');
        item.id = 'command-' + index; item.setAttribute('role', 'option'); item.setAttribute('aria-selected', 'false');
        section.textContent = group;
        item.append(section, label);
        if (shortcut) { const key = document.createElement('kbd'); key.textContent = shortcut; item.append(key); }
        item.addEventListener('mousedown', event => event.preventDefault());
        item.addEventListener('click', () => run(index));
        list.append(item);
      });
      list.scrollTop = 0;
      select(matches.length ? 0 : -1);
    }
    function open() {
      if (busy() || document.querySelector('dialog[open]:not(.ai-docked)')) return;
      input.value = ''; dialog.showModal(); render(); input.focus();
    }
    required('commandButton').addEventListener('click', open);
    required('commandClose').addEventListener('click', () => dialog.close());
    input.addEventListener('input', render);
    input.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) || !matches.length) return;
      event.preventDefault();
      if (event.key === 'Enter') { if (!event.repeat) run(active); return; }
      select((active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
    });
    return open;
  }
  const api = { bind };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaCommandPalette = api;
})(typeof window === 'undefined' ? globalThis : window);
