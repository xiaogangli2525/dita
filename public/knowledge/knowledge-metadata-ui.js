// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./knowledge-contracts').KnowledgeRecipe['overrides']} Overrides */
  /** @typedef {Pick<import('./knowledge-contracts').KnowledgeManual,'title'|'entries'>} Part */
  /** @param {string} text */
  function values(text) {
    return [...new Set(text.split(/[,，\n]/).map(item => item.trim()).filter(Boolean))];
  }

  /** @param {{get:(id:string)=>HTMLElement|null, save:(key:string,overrides:Overrides)=>void, error:(message:string)=>void}} options */
  function createMetadataUI({ get, save, error }) {
    /** @template {HTMLElement} T @param {string} id @param {{new():T}} type @returns {T} */
    function field(id, type) {
      const node = get(id);
      if (!(node instanceof type)) throw Error('缺少检索属性控件 ' + id);
      return node;
    }
    const dialog = field('knowledgeMetadataDialog', HTMLDialogElement);
    const chapter = field('knowledgeEntry', HTMLSelectElement), kind = field('knowledgeEntryKind', HTMLSelectElement);
    const aliases = field('knowledgeAliases', HTMLTextAreaElement), definitions = field('knowledgeDefinitions', HTMLTextAreaElement);
    const submit = field('knowledgeMetadataSave', HTMLButtonElement), clear = field('knowledgeMetadataClear', HTMLButtonElement);
    const status = field('knowledgeMetadataStatus', HTMLElement), symbols = field('knowledgeSymbols', HTMLElement);
    const choices = field('knowledgeSymbolChoices', HTMLElement);
    const more = field('knowledgeSymbolsMore', HTMLButtonElement);
    /** @type {Map<string,{kind:string, aliases:string, definitions:string}>} */
    const drafts = new Map();
    /** @type {{key:string,part:Part,overrides:Overrides}|null} */
    let editing = null;

    function selected() {
      return editing?.part.entries.find(entry => entry.sourcePath === chapter.value);
    }
    function syncChoices() {
      const active = new Set(values(definitions.value));
      for (const button of choices.querySelectorAll('button')) button.setAttribute('aria-pressed', String(active.has(button.value)));
    }
    function showSymbols(expanded = false) {
      const buttons = choices.querySelectorAll('button');
      const count = 8;
      more.hidden = buttons.length <= count;
      if (more.hidden) return;
      more.setAttribute('aria-expanded', String(expanded));
      more.textContent = expanded ? '收起' : '展开其余 ' + (buttons.length - count) + ' 个';
      buttons.forEach((button, index) => { button.hidden = !expanded && index >= count; });
    }
    more.addEventListener('click', () => showSymbols(more.getAttribute('aria-expanded') !== 'true'));
    function fields() {
      if (!editing) return;
      const entry = selected(), override = editing.overrides[chapter.value];
      status.textContent = '';
      clear.disabled = !override;
      for (const field of [kind, aliases, definitions, submit]) field.disabled = !entry?.fingerprint;
      kind.value = override?.kind || entry?.kind || 'guide';
      aliases.value = (override?.aliases || entry?.aliases || []).join('\n');
      definitions.value = (override?.definedSymbols || entry?.definedSymbols || []).join('\n');
      choices.replaceChildren();
      more.hidden = true;
      if (!entry?.fingerprint) {
        symbols.textContent = entry ? '缺少章节校验信息，请重新核对手册。' : '此章节已移除，请清除旧配置后继续发布。';
        return;
      }
      const names = new Set(entry.symbols || []);
      symbols.textContent = names.size ? '点击命令或 API 名可添加或移除。仅选择本章正式定义的符号。' : '原文中没有可选的命令或 API。';
      if (override && override.fingerprint !== entry.fingerprint) status.textContent = '原文已变化，请核对后应用或清除旧配置。';
      const draft = drafts.get(chapter.value);
      if (draft) {
        kind.value = draft.kind;
        aliases.value = draft.aliases;
        definitions.value = draft.definitions;
        status.textContent = '已保留本章未应用的修改，关闭窗口前请先应用。';
      }
      for (const name of names) {
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = name; button.value = name; button.setAttribute('aria-label', name);
        button.addEventListener('click', () => {
          const next = new Set(values(definitions.value));
          if (next.has(name)) next.delete(name);
          else if (next.size >= 80) { status.textContent = '定义符号最多 80 个。'; return; }
          else next.add(name);
          definitions.value = [...next].join('\n');
          definitions.dispatchEvent(new Event('input', { bubbles: true }));
        });
        choices.append(button);
      }
      syncChoices();
      showSymbols();
    }
    function changed() {
      drafts.set(chapter.value, { kind: kind.value, aliases: aliases.value, definitions: definitions.value });
      status.textContent = '尚未应用。切换章节会保留输入，关闭窗口后将丢弃。';
    }
    /** @param {boolean} remove */
    function apply(remove) {
      if (!editing) return;
      try {
        const entry = selected(), path = chapter.value;
        const overrides = { ...editing.overrides };
        if (remove) delete overrides[path];
        else {
          if (!entry?.fingerprint || !path) throw Error('章节已变化，请重新核对手册');
          const terms = values(aliases.value), names = values(definitions.value);
          if (terms.length > 20 || terms.some(item => item.length > 80) || names.length > 80) throw Error('别名最多 20 个，每个 80 字，定义符号最多 80 个');
          if (names.some(symbol => !entry.symbols?.includes(symbol))) throw Error('定义符号必须来自当前章节的原文符号，请核对大小写');
          overrides[path] = { fingerprint: entry.fingerprint, kind: kind.value, aliases: terms, definedSymbols: names };
        }
        save(editing.key, overrides);
        editing.overrides = overrides;
        drafts.delete(path);
        if (remove && !entry) chapter.remove(chapter.selectedIndex);
        fields();
        status.textContent = remove ? '已清除本章配置。请保存发布方案以保留更改。' : '已应用到发布集合。请保存发布方案以保留配置。';
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : '应用检索属性失败';
        status.textContent = message; error(message);
      }
    }
    chapter.addEventListener('change', fields);
    kind.addEventListener('change', changed);
    aliases.addEventListener('input', changed);
    definitions.addEventListener('input', () => { syncChoices(); changed(); });
    clear.addEventListener('click', () => apply(true));
    submit.addEventListener('click', () => apply(false));
    field('knowledgeMetadataClose', HTMLButtonElement).addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { if (!dialog.open) { editing = null; drafts.clear(); } });

    /** @param {string} key @param {Part} part @param {{overrides:Overrides}} recipe */
    function show(key, part, recipe) {
      drafts.clear();
      editing = { key, part, overrides: recipe.overrides };
      field('knowledgeMetadataTitle', HTMLElement).textContent = part.title + ' · 检索属性';
      const paths = new Set(part.entries.map(entry => entry.sourcePath));
      const removed = Object.keys(recipe.overrides).filter(path => root.DitaKnowledgePlan.includesTopic(path) && !paths.has(path));
      chapter.replaceChildren(
        ...part.entries.map(entry => new Option([entry.title, entry.sourcePath].filter(Boolean).join(' · '), entry.sourcePath || '')),
        ...removed.map(path => new Option('已移除 · ' + path, path)));
      fields(); dialog.showModal();
      chapter.focus();
    }
    return { show };
  }
  const api = { createMetadataUI };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeMetadataUI = api;
})(typeof window === 'undefined' ? globalThis : window);
