// @ts-check
'use strict';
(function (root) {
  // This function is also embedded verbatim in standalone HTML. Keep it self-contained.
  /** @typedef {import('./knowledge-contracts').SearchHit} Hit
   * @typedef {{kbSearch:HTMLInputElement,kbSubmit:HTMLButtonElement,kbSuggestions:HTMLElement,kbScope:HTMLSelectElement,
   * kbModule:HTMLSelectElement,kbMode:HTMLSelectElement,kbLocalSemantic:HTMLInputElement|null,kbResults:HTMLElement,
   * kbSearchTitle:HTMLElement,kbSearchMeta:HTMLElement,kbResultList:HTMLElement,kbBack:HTMLButtonElement,kbSymbols:HTMLElement}} Controls
   * @param {{get:<K extends keyof Controls>(id:K)=>Controls[K],book:Pick<import('./knowledge-contracts').KnowledgeBook,'model'|'index'>,
   * records:readonly import('./knowledge-contracts').SearchRecord[],engine:ReturnType<typeof import('./knowledge-search').createSearchEngine>,
   * prepare:ReturnType<typeof import('./knowledge-highlights').createHighlights>['prepare'],
   * showResults:()=>void,renderRoute:()=>void,catalog:()=>void,route:(manual:string,anchor?:string,query?:string)=>void}} ports */
  function bindSearch({ get, book, records, engine, prepare, showResults, renderRoute, catalog, route }) {
    /** @template {keyof HTMLElementTagNameMap} K @param {K} tag @param {string} [text] @param {string} [className] */
    function make(tag, text, className) {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    }
    const input = get('kbSearch'), submit = get('kbSubmit'), listbox = get('kbSuggestions');
    let activeSuggestion = -1, composing = false;
    /** @type {number|undefined} */
    let timer;
    /** @type {number|undefined} */
    let suggestionTimer;
    /** @type {AbortController|undefined} */
    let searchJob;
    /** @type {{criteria:string,hits:Hit[],label:string}|undefined} */
    let lastSearch;
    /** @type {{button:HTMLButtonElement,query:string}|undefined} */
    let visited;
    const semantic = get('kbLocalSemantic');
    function cancelSearch() { searchJob?.abort(); searchJob = undefined; }
    const filters = () => ({ mode: get('kbMode').value, module: get('kbModule').value });
    function hideSuggestions() { clearTimeout(suggestionTimer); get('kbSuggestions').hidden = true; activeSuggestion = -1; get('kbSearch').setAttribute('aria-expanded', 'false'); get('kbSearch').removeAttribute('aria-activedescendant'); }
    function suggestions() {
      const list = get('kbSuggestions'), fragment = document.createDocumentFragment(); activeSuggestion = -1;
      const values = engine.suggest(records, book.index, get('kbSearch').value, { ...filters(), manualId: get('kbScope').value });
      for (const [index, value] of values.entries()) {
        const button = make('button', value); button.type = 'button'; button.id = 'kbSuggestion-' + index; button.setAttribute('role', 'option'); button.setAttribute('aria-selected', 'false'); button.tabIndex = -1;
        button.addEventListener('click', () => { input.value = value; input.focus(); run(); }); fragment.append(button);
      }
      list.replaceChildren(fragment); list.hidden = !values.length; get('kbSearch').setAttribute('aria-expanded', String(!!values.length));
    }
    function results(useSemantic = false) {
      cancelSearch(); clearTimeout(timer); visited = undefined; const query = get('kbSearch').value.trim().slice(0, 200);
      if (!query) { renderRoute(); return; }
      const start = performance.now(), manualId = get('kbScope').value, scope = filters();
      const scoped = engine.scopeQuery(query, book.model);
      const matches = scoped.warning ? [] : engine.search(records, book.index, scoped.query, manualId, 40, scope);
      if (get('kbResults').hidden) window.scrollTo(0, 0);
      showResults();
      get('kbSearchTitle').textContent = '搜索“' + query + '”';
      const highlight = prepare(query);
      /** @param {readonly Hit[]} hits @param {string} mode */
      function render(hits, mode) {
        get('kbSearchMeta').textContent = (hits.length === 40 ? '前 40 个结果' : hits.length + ' 个结果') + ' · ' + book.model +
          ' · ' + mode + ' · ' + Math.round(performance.now() - start) + ' ms';
        const list = get('kbResultList'), fragment = document.createDocumentFragment(); list.replaceChildren();
        if (!hits.length) { list.append(make('p', scoped.warning || '未找到明确说明或匹配内容。可尝试完整 AT 命令、参数名，或更短的关键词。', 'empty')); return; }
        for (const match of hits) {
          const record = records[match.position], button = make('button', undefined, 'search-result'); button.type = 'button';
          const heading = make('strong'), excerpt = make('p'); highlight(heading, record.title); highlight(excerpt, match.excerpt || engine.excerpt(record.text, query));
          button.append(make('small', (record.sharedKey ? '公共说明' : record.manualTitle) + '  /  ' + match.reason), heading, excerpt, make('span', '查看原文 →', 'result-link'));
          button.addEventListener('click', () => {
            if (input.value.trim() !== query) { run(); return; }
            if (searchJob) get('kbSearchMeta').textContent = get('kbSearchMeta').textContent?.replace(' · 正在本机检索…', '') || '';
            cancelSearch();
            visited?.button.removeAttribute('data-visited');
            visited = { button, query };
            button.setAttribute('data-visited', '');
            route(record.manualId, match.chunk?.sourceAnchor || record.anchor, match.focus || scoped.query);
          });
          fragment.append(button);
        }
        list.replaceChildren(fragment);
      }
      render(matches, semantic?.checked && useSemantic !== true ? '关键词 · 点击搜索或按回车进行语义检索' : '关键词');
      if (scoped.warning || useSemantic !== true || !semantic?.checked) return;
      const criteria = JSON.stringify({ query: scoped.query, manualId, ...scope });
      if (lastSearch?.criteria === criteria) { render(lastSearch.hits, lastSearch.label); return; }
      const job = new AbortController(); searchJob = job;
      get('kbSearchMeta').append(' · 正在本机检索…');
      fetch('/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: criteria, signal: job.signal })
        .then(async response => {
          const value = await response.json();
          if (value.superseded) { if (searchJob === job) get('kbSearchMeta').append(' · 已由更新的查询替代'); return; }
          if (!response.ok || !Array.isArray(value.hits) || value.hits.some(/** @param {Hit} hit */ hit => !Number.isInteger(hit?.position) || !records[hit.position])) throw Error(value.error || '搜索响应异常');
          if (searchJob === job) {
            const label = value.searchMode === 'lexical' ? '关键词精确检索' : '本机混合搜索';
            lastSearch = { criteria, hits: value.hits, label };
            render(value.hits, label);
          }
        }).catch(error => {
          if (searchJob === job) get('kbSearchMeta').append(' · 已显示关键词结果。' + error.message);
        }).finally(() => { if (searchJob === job) searchJob = undefined; });
    }
    function reset() {
      cancelSearch(); clearTimeout(timer); hideSuggestions();
    }
    function run() {
      if (composing) return;
      hideSuggestions(); results(true);
    }
    function scheduleSearch() {
      reset();
      suggestionTimer = window.setTimeout(suggestions, 100);
      timer = window.setTimeout(results, 180);
    }
    input.addEventListener('compositionstart', () => { composing = true; reset(); });
    input.addEventListener('compositionend', () => { composing = false; scheduleSearch(); });
    input.addEventListener('input', event => { if (!composing && !(event instanceof InputEvent && event.isComposing)) scheduleSearch(); });
    input.addEventListener('keydown', event => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      const choices = [...listbox.children];
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && choices.length && !listbox.hidden) {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        activeSuggestion = activeSuggestion < 0 ? (step === 1 ? 0 : choices.length - 1) : (activeSuggestion + step + choices.length) % choices.length;
        choices.forEach((choice, index) => choice.setAttribute('aria-selected', String(index === activeSuggestion)));
        input.setAttribute('aria-activedescendant', choices[activeSuggestion].id);
        choices[activeSuggestion].scrollIntoView({ block: 'nearest' });
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (activeSuggestion >= 0) input.value = choices[activeSuggestion].textContent || '';
        run();
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!listbox.hidden) hideSuggestions();
        else { input.value = ''; renderRoute(); }
      }
      if (event.key === 'Tab') hideSuggestions();
    });
    input.addEventListener('focus', () => {
      if (!composing) { clearTimeout(suggestionTimer); suggestionTimer = window.setTimeout(suggestions, 100); }
    });
    submit.addEventListener('click', run);
    document.addEventListener('click', event => { if (event.target instanceof Element && !event.target.closest('.search-area')) hideSuggestions(); });
    for (const field of [get('kbScope'), get('kbMode'), get('kbModule')]) field.addEventListener('change', () => {
      hideSuggestions(); results(); if (!get('kbSymbols').hidden) catalog();
    });
    semantic?.addEventListener('change', () => { hideSuggestions(); results(semantic.checked); });
    get('kbBack').addEventListener('click', () => {
      if (!visited?.button.isConnected || input.value.trim() !== visited.query) { results(false); return; }
      reset(); showResults();
      visited.button.focus({ preventScroll: true });
      visited.button.scrollIntoView({ block: 'center' });
    });
    return { reset };
  }
  const api = { bindSearch };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeReaderSearch = api;
})(typeof window === 'undefined' ? globalThis : window);
