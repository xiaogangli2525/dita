'use strict';
(function (root) {
  const search = typeof module !== 'undefined' ? require('./knowledge-search') : root.DitaKnowledgeSearch;
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  function mount(book, engine) {
    const get = id => document.getElementById(id), make = (tag, text, className) => {
      const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node;
    };
    const manuals = new Map(book.manuals.map(manual => [manual.id, manual]));
    const commonLinks = new Map(), sharedViews = new Map();
    for (const chapter of book.commonChapters || []) {
      const owner = chapter.sources[0], canonical = owner.ids;
      const view = { id: 'common/' + canonical[0], title: chapter.title, body: chapter.body, toc: [{ title: chapter.title, anchor: canonical[0] }],
        owners: chapter.sources.map(source => manuals.get(source.manualId).title) };
      sharedViews.set(view.id, view);
      for (const source of chapter.sources) {
        const links = commonLinks.get(source.manualId) || new Map();
        source.ids.forEach((id, i) => {
          const position = source.positions[i];
          links.set(id, { view, anchor: position ? canonical[0] + '--common-' + position : canonical[0] });
        });
        commonLinks.set(source.manualId, links);
      }
    }
    const records = book.manuals.flatMap(manual => manual.entries.map(entry => ({ ...entry, manualId: manual.id, manualTitle: manual.title, mode: manual.mode, module: manual.module })));
    let current = '', timer, suggestionTimer, catalogTimer, activeSuggestion = -1, searchJob, lastSearch;
    let composing = false, renderedManual = '', viewVersion = 0;
    const bodies = new Map(), metadata = new Map();
    const semantic = get('kbLocalSemantic');
    function cancelSearch() { searchJob?.abort(); searchJob = undefined; }
    const filters = () => ({ mode: get('kbMode').value, module: get('kbModule').value });
    function inScope(record) { return (!get('kbScope').value || record.manualId === get('kbScope').value) && (!get('kbMode').value || record.mode === get('kbMode').value) && (!get('kbModule').value || record.module === get('kbModule').value); }
    function hideSuggestions() { clearTimeout(suggestionTimer); get('kbSuggestions').hidden = true; activeSuggestion = -1; get('kbSearch').setAttribute('aria-expanded', 'false'); get('kbSearch').removeAttribute('aria-activedescendant'); }
    function suggestions() {
      const list = get('kbSuggestions'), fragment = document.createDocumentFragment(); activeSuggestion = -1;
      const values = engine.suggest(records, book.index, get('kbSearch').value, { ...filters(), manualId: get('kbScope').value });
      for (const [index, value] of values.entries()) {
        const button = make('button', value); button.type = 'button'; button.id = 'kbSuggestion-' + index; button.setAttribute('role', 'option'); button.setAttribute('aria-selected', 'false'); button.tabIndex = -1;
        button.addEventListener('click', () => { get('kbSearch').value = value; hideSuggestions(); results(true); get('kbSearch').focus(); }); fragment.append(button);
      }
      list.replaceChildren(fragment); list.hidden = !values.length; get('kbSearch').setAttribute('aria-expanded', String(!!values.length));
    }
    function catalog() {
      const list = get('kbSymbolList'), symbolMap = new Map(), fragment = document.createDocumentFragment();
      const needle = get('kbSymbolQuery').value.trim().toLowerCase();
      for (const record of records.filter(inScope)) {
        if (!metadata.has(record)) metadata.set(record, engine.metadata(record));
        const info = metadata.get(record);
        for (const symbol of info.symbols) {
          if (needle && !symbol.toLowerCase().includes(needle)) continue;
          const defined = info.definedSymbols.includes(symbol), key = symbol.toLowerCase();
          if (!symbolMap.has(key) || defined && !symbolMap.get(key).defined) symbolMap.set(key, { symbol, record, defined });
        }
      }
      const values = [...symbolMap.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
      get('kbSymbolCount').textContent = values.length + ' 个符号' + (values.length > 150 ? ' · 仅显示前 150 个，请输入前缀缩小范围' : '');
      for (const item of values.slice(0, 150)) {
        const button = make('button', undefined, 'symbol-item'); button.type = 'button'; button.append(make('code', item.symbol), make('small', item.record.manualTitle + ' · ' + (item.defined ? '定义' : '出现位置')));
        button.addEventListener('click', () => { get('kbSymbols').hidden = true; get('kbCatalogToggle').setAttribute('aria-expanded', 'false'); route(item.record.manualId, item.record.anchor, item.symbol); }); fragment.append(button);
      }
      if (!values.length) fragment.append(make('p', '当前范围没有匹配符号。', 'empty'));
      list.replaceChildren(fragment);
    }
    function setMenu(open) {
      document.body.classList.toggle('nav-open', open);
      get('kbMenu').setAttribute('aria-expanded', String(open));
      get('kbShell').inert = open;
      if (open) get('kbCloseMenu').focus();
      else if (window.matchMedia('(max-width: 760px)').matches) get('kbMenu').focus();
    }
    function route(id = '', anchor = '', find = '') {
      const params = new URLSearchParams(); if (id) params.set('manual', id); if (anchor) params.set('anchor', anchor); if (find) params.set('find', find);
      const next = '#' + params.toString(); if (location.hash === next) renderRoute(); else location.hash = next;
      if (document.body.classList.contains('nav-open')) setMenu(false);
    }
    const escapePattern = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    function highlight(node, text, query) {
      const words = engine.highlightTerms(query).sort((a, b) => b.length - a.length);
      if (!words.length) { node.textContent = text; return; }
      const escaped = words.map(escapePattern);
      const regex = new RegExp(escaped.join('|'), 'gi'); let last = 0;
      for (const match of text.matchAll(regex)) {
        node.append(document.createTextNode(text.slice(last, match.index)), make('mark', match[0])); last = match.index + match[0].length;
      }
      node.append(document.createTextNode(text.slice(last)));
    }
    function home() {
      current = ''; get('kbReading').hidden = true; get('kbResults').hidden = true; get('kbHome').hidden = false;
      get('kbBreadcrumb').textContent = '文档中心'; get('kbBack').hidden = true;
      get('kbSidebar').querySelectorAll('[aria-current]').forEach(node => node.removeAttribute('aria-current'));
      get('kbHomeButton').setAttribute('aria-current', 'page');
      window.scrollTo(0, 0);
    }
    async function copy(text, button) {
      let timer;
      try {
        if (navigator.clipboard?.writeText) await Promise.race([navigator.clipboard.writeText(text), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('clipboard timeout')), 1200); })]);
        else throw Error('clipboard unavailable');
      } catch {
        const field = make('textarea'); field.value = text; field.style.position = 'fixed'; field.style.opacity = '0'; document.body.append(field); field.select();
        const ok = document.execCommand('copy'); field.remove(); button.focus();
        if (!ok) { button.textContent = '请选中代码复制'; return; }
      } finally { clearTimeout(timer); }
      button.textContent = '已复制'; setTimeout(() => { button.textContent = '复制代码'; }, 1600);
    }
    function clearHit(article) {
      for (const mark of article.querySelectorAll('mark.kb-hit')) {
        const parent = mark.parentNode;
        mark.replaceWith(document.createTextNode(mark.textContent)); parent.normalize();
      }
      article.querySelector('.kb-hit-context')?.classList.remove('kb-hit-context');
    }
    // Search only the chosen source block, or the chapter when a result has no finer anchor.
    function revealHit(article, target, toc, query) {
      const patterns = engine.highlightTerms(query).map(term => {
        const literal = escapePattern(term);
        const identifier = /^at\+[a-z0-9_]+$|^[a-z][a-z0-9]*_[a-z0-9_]*$|^-?(?:0x[\da-f]+|\d+)$/i.test(term);
        return new RegExp(identifier ? '(?<![a-z0-9_])' + literal + '(?![a-z0-9_])' : literal, 'iu');
      });
      if (!patterns.length) return null;
      const chapter = toc.findIndex(entry => entry.anchor === target.id);
      const next = chapter >= 0 && toc[chapter + 1] && document.getElementById(toc[chapter + 1].anchor);
      const walker = document.createTreeWalker(chapter >= 0 ? article : target, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      walker.currentNode = target;
      let group, nodes = [], best;
      function consider() {
        if (!nodes.length) return;
        const value = nodes.map(node => node.data).join('');
        for (let priority = 0; priority < (best?.priority ?? patterns.length); priority++) {
          const match = patterns[priority].exec(value);
          if (match) { best = { nodes, priority, start: match.index, end: match.index + match[0].length }; break; }
        }
        nodes = [];
      }
      for (let node = walker.nextNode(); node && node !== next; node = walker.nextNode()) {
        if (node.nodeType !== Node.TEXT_NODE) {
          if (node.matches('br,button,del,[hidden]')) consider();
          continue;
        }
        const parent = node.parentElement;
        if (parent.closest('button,del,[hidden],script,style')) continue;
        const block = parent.closest('h1,h2,h3,h4,h5,h6,p,pre,li,td,th,dt,dd,div,section,article');
        if (block !== group) { consider(); if (best?.priority === 0) break; group = block; }
        nodes.push(node);
      }
      consider();
      if (!best) return null;
      let offset = 0, first;
      for (const node of best.nodes) {
        const end = offset + node.length, from = Math.max(best.start, offset), to = Math.min(best.end, end);
        if (to > from) {
          const range = document.createRange(); range.setStart(node, from - offset); range.setEnd(node, to - offset);
          const mark = make('mark', undefined, 'kb-hit'); range.surroundContents(mark); first ||= mark;
        }
        offset = end;
        if (offset >= best.end) break;
      }
      return first;
    }
    function focusAnchor(article, anchor, query) {
      clearHit(article);
      article.querySelector('.anchor-focus')?.classList.remove('anchor-focus');
      const target = anchor && document.getElementById(anchor);
      get('kbReferenceMissing').hidden = !anchor || Boolean(target && article.contains(target));
      let chapter = '';
      if (target && article.contains(target)) {
        target.classList.add('anchor-focus');
        const hit = query && revealHit(article, target, (manuals.get(current) || sharedViews.get(current)).toc, query);
        if (query) {
          const context = hit ? hit.closest('tr') || hit.closest('p,li,pre,h1,h2,h3,h4,h5,h6') : target;
          context?.classList.add('kb-hit-context');
        }
        (hit || target).scrollIntoView({ block: hit && !target.contains(hit) ? 'center' : 'start' });
        for (const entry of (manuals.get(current) || sharedViews.get(current)).toc) {
          const heading = document.getElementById(entry.anchor);
          if (heading && (heading === target || (heading.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING))) chapter = entry.anchor;
        }
      } else window.scrollTo(0, 0);
      for (const button of document.querySelectorAll('#kbNavigation [data-kb-anchor], #kbArticleToc [data-kb-anchor]')) {
        if (chapter && button.dataset.kbAnchor === chapter && button.dataset.kbOwner === current) button.setAttribute('aria-current', 'location');
        else button.removeAttribute('aria-current');
      }
    }
    async function read(manual, anchor, query, version) {
      current = manual.id; get('kbHome').hidden = true; get('kbResults').hidden = true; get('kbReading').hidden = false;
      get('kbBack').hidden = !get('kbSearch').value.trim(); get('kbBreadcrumb').textContent = '文档中心 / ' + manual.title;
      get('kbManualTitle').textContent = manual.title;
      get('kbManualMeta').textContent = manual.owners ? (manual.title === '修订记录' ? '所属手册：' : '适用于：') + manual.owners.join('、') : [book.model, manual.version ? '文档 ' + manual.version : '', manual.source.repository, manual.source.commit ? 'Git ' + manual.source.commit.slice(0, 8) + (manual.source.dirty ? ' · 含未提交内容' : '') : '未取得 Git 提交'].filter(Boolean).join('  ·  ');
      const references = get('kbCommonLinks'); references.replaceChildren();
      for (const chapter of book.commonChapters || []) {
        const source = chapter.sources.find(item => item.manualId === manual.id);
        if (source) {
          const button = make('button', chapter.title); button.type = 'button';
          button.addEventListener('click', () => route(manual.id, source.ids[0])); references.append(button);
        }
      }
      const article = get('kbArticle');
      get('kbHomeButton').removeAttribute('aria-current');
      for (const button of get('kbNavigation').querySelectorAll('[data-kb-manual]')) {
        if (button.dataset.kbManual === manual.id) {
          if (anchor) button.removeAttribute('aria-current'); else button.setAttribute('aria-current', 'page');
          button.closest('details').open = true;
        } else button.removeAttribute('aria-current');
      }
      if (renderedManual === manual.id) { focusAnchor(article, anchor, query); return; }
      let body = manual.body;
      if (body === undefined) {
        article.replaceChildren(make('p', '正在加载手册…')); get('kbArticleToc').replaceChildren(); renderedManual = '';
        try {
          if (!bodies.has(manual.id)) bodies.set(manual.id, fetch('/content/' + encodeURIComponent(manual.id) + '.html').then(response => {
            if (!response.ok) throw Error('手册加载失败，请重试');
            return response.text();
          }).catch(error => { bodies.delete(manual.id); throw error; }));
          body = await bodies.get(manual.id);
        } catch (error) {
          if (version === viewVersion) { const retry = make('button', '重新加载'); retry.type = 'button'; retry.addEventListener('click', renderRoute); article.replaceChildren(make('p', error.message), retry); }
          return;
        }
        if (version !== viewVersion) return;
      }
      const template = document.createElement('template'); template.innerHTML = body;
      const content = template.content;
      for (const img of content.querySelectorAll('img')) {
        img.loading = 'lazy'; img.decoding = 'async';
        if (img.hasAttribute('width') || img.hasAttribute('height')) continue;
        const src = img.getAttribute('src') || '', png = /^data:image\/png;base64,([a-z0-9+/]{32})/i.exec(src);
        const svg = /^data:image\/svg\+xml;base64,([a-z0-9+/=]+)/i.exec(src);
        let width, height;
        if (png) {
          const header = Uint8Array.from(atob(png[1]), char => char.charCodeAt(0)), view = new DataView(header.buffer);
          width = view.getUint32(16); height = view.getUint32(20);
        } else if (svg && svg[1].length % 4 === 0) {
          // Read only the SVG root attributes, without parsing its DTD or drawing.
          let header;
          try { header = atob(svg[1].slice(0, 4096)); } catch { continue; }
          const opening = header.match(/<svg\b[^>]*>/i)?.[0];
          if (opening) {
            const root = new DOMParser().parseFromString(opening + '</svg>', 'image/svg+xml').documentElement;
            const absoluteLength = /^\d+(?:\.\d+)?(?:px|pt|pc|in|cm|mm)?$/i;
            if (absoluteLength.test(root.getAttribute('width') || '') && absoluteLength.test(root.getAttribute('height') || '')) {
              width = root.width?.baseVal.value; height = root.height?.baseVal.value;
            }
          }
        }
        if (width > 0 && height > 0 && width < 100000 && height < 100000) { img.width = Math.round(width); img.height = Math.round(height); }
      }
      for (const link of content.querySelectorAll('a[href]')) if (!link.getAttribute('href').startsWith('#')) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      for (const pre of content.querySelectorAll('pre')) {
        const wrapper = make('div', undefined, 'code-frame'), button = make('button', '复制代码', 'code-copy'); button.type = 'button';
        const text = pre.textContent; button.addEventListener('click', () => { void copy(text, button); }); pre.before(wrapper); wrapper.append(button, pre);
      }
      for (const table of [...content.querySelectorAll('table')]) { const wrapper = make('div', undefined, 'table-scroll'); table.before(wrapper); wrapper.append(table); }
      article.replaceChildren(content);
      const toc = document.createDocumentFragment(); toc.append(make('span', '本页目录', 'eyebrow'));
      for (const entry of manual.toc) toc.append(chapterButton(manual, entry));
      get('kbArticleToc').replaceChildren(toc); renderedManual = manual.id;
      focusAnchor(article, anchor, query);
    }
    function renderRoute() {
      cancelSearch(); clearTimeout(timer); hideSuggestions(); viewVersion++;
      const params = new URLSearchParams(location.hash.slice(1)), id = params.get('manual'), anchor = params.get('anchor');
      const common = commonLinks.get(id)?.get(anchor);
      const manual = common?.view || manuals.get(id) || sharedViews.get(id);
      get('kbReferenceMissing').hidden = !id || Boolean(manual);
      if (manual) void read(manual, common?.anchor || anchor, (params.get('find') || '').slice(0, 200), viewVersion); else home();
    }
    function results(useSemantic = false) {
      cancelSearch(); clearTimeout(timer); viewVersion++; const query = get('kbSearch').value.trim().slice(0, 200);
      if (!query) { renderRoute(); return; }
      get('kbReferenceMissing').hidden = true;
      const start = performance.now(), manualId = get('kbScope').value, scope = filters();
      const scoped = engine.scopeQuery(query, book.model);
      const matches = scoped.warning ? [] : engine.search(records, book.index, scoped.query, manualId, 40, scope);
      if (get('kbResults').hidden) window.scrollTo(0, 0);
      get('kbHome').hidden = true; get('kbReading').hidden = true; get('kbResults').hidden = false; get('kbBack').hidden = true;
      get('kbSidebar').querySelectorAll('[aria-current]').forEach(node => node.removeAttribute('aria-current'));
      get('kbBreadcrumb').textContent = '文档中心 / 搜索';
      get('kbSearchTitle').textContent = '搜索“' + query + '”';
      function render(hits, mode) {
        get('kbSearchMeta').textContent = (hits.length === 40 ? '前 40 个结果' : hits.length + ' 个结果') + ' · ' + book.model +
          ' · ' + mode + ' · ' + Math.round(performance.now() - start) + ' ms';
        const list = get('kbResultList'), fragment = document.createDocumentFragment(); list.replaceChildren();
        if (!hits.length) { list.append(make('p', scoped.warning || '未找到明确说明或匹配内容。可尝试完整 AT 命令、参数名，或更短的关键词。', 'empty')); return; }
        for (const match of hits) {
          const record = records[match.position], button = make('button', undefined, 'search-result'); button.type = 'button';
          const heading = make('strong'), excerpt = make('p'); highlight(heading, record.title, query); highlight(excerpt, match.excerpt || engine.excerpt(record.text, query), query);
          button.append(make('small', (record.sharedKey ? '公共说明' : record.manualTitle) + '  /  ' + match.reason), heading, excerpt, make('span', '查看原文 →', 'result-link'));
          button.addEventListener('click', () => route(record.manualId, match.chunk?.sourceAnchor || record.anchor, match.focus || scoped.query)); fragment.append(button);
        }
        list.replaceChildren(fragment);
      }
      render(matches, semantic?.checked && useSemantic !== true ? '关键词 · 回车执行语义检索' : '关键词');
      if (scoped.warning || useSemantic !== true || !semantic?.checked) return;
      const criteria = JSON.stringify({ query: scoped.query, manualId, ...scope });
      if (lastSearch?.criteria === criteria) { render(lastSearch.hits, lastSearch.label); return; }
      const job = new AbortController(); searchJob = job;
      get('kbSearchMeta').append(' · 正在本机检索…');
      fetch('/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: criteria, signal: job.signal })
        .then(async response => {
          const value = await response.json();
          if (value.superseded) { if (searchJob === job) get('kbSearchMeta').append(' · 已由更新的查询替代'); return; }
          if (!response.ok || !Array.isArray(value.hits) || value.hits.some(hit => !records[hit?.position])) throw Error(value.error || '搜索响应异常');
          if (searchJob === job) {
            const label = value.searchMode === 'lexical' ? '关键词精确检索' : '本机混合搜索';
            lastSearch = { criteria, hits: value.hits, label };
            render(value.hits, label);
          }
        }).catch(error => {
          if (searchJob === job) get('kbSearchMeta').append(' · 已显示关键词结果。' + error.message);
        }).finally(() => { if (searchJob === job) searchJob = undefined; });
    }
    function chapterButton(manual, entry) {
      const button = make('button', entry.title); button.type = 'button';
      button.dataset.kbAnchor = entry.anchor; button.dataset.kbOwner = manual.id;
      button.addEventListener('click', () => route(manual.id, entry.anchor, entry.title));
      return button;
    }
    if (book.commonChapters) {
      const panel = get('kbCommon'), links = get('kbCommonList'), versions = get('kbVersions');
      const nav = make('details', undefined, 'nav-group'); nav.append(make('summary', '公共说明'));
      for (const chapter of book.commonChapters) {
        if (chapter.title === '修订记录') continue;
        const source = chapter.sources[0], view = commonLinks.get(source.manualId).get(source.ids[0]).view;
        const button = chapterButton(view, view.toc[0]); links.append(button);
        if (chapter.sources.length < book.manuals.length) links.append(make('small', '（' + view.owners.join('、') + '）'));
        nav.append(chapterButton(view, view.toc[0]));
      }
      const scopes = new Set(book.manuals.map(manual => manual.scopeSummary));
      if (scopes.size === 1 && book.manuals[0].scopeSummary) get('kbScopeSummary').textContent = '适用模组：' + book.manuals[0].scopeSummary;
      if (links.children.length) get('kbNavigation').append(nav);
      else links.hidden = true;
      for (const manual of book.manuals) {
        const moved = new Set(book.commonChapters.filter(chapter => chapter.title === '修订记录' && chapter.sources[0].manualId === manual.id)
          .map(chapter => chapter.sources[0].ids[0]));
        const histories = manual.entries.filter(entry => moved.has(entry.anchor) || entry.revisionHistory || entry.title === '修订记录');
        if (!histories.length && !manual.version) continue;
        const row = make('tr'), detail = make('td'), versionsInText = [];
        for (const entry of histories) {
          detail.append(chapterButton(manual, { title: '查看修订记录', anchor: entry.anchor }));
          versionsInText.push(...(entry.text.match(/\bV\d+(?:\.\d+)+\b/gi) || []));
        }
        if (!histories.length) detail.textContent = '—';
        row.append(make('th', manual.title), make('td', manual.version || [...new Set(versionsInText)].join('、') || '—'), detail); versions.append(row);
      }
      get('kbVersionList').hidden = !versions.children.length;
      panel.hidden = !book.commonChapters.length && !versions.children.length && !get('kbScopeSummary').textContent;
    }
    for (const manual of book.manuals) {
      const option = make('option', manual.title); option.value = manual.id; get('kbScope').append(option);
      const group = make('details', undefined, 'nav-group'); group.open = book.manuals.length === 1;
      const summary = make('summary', manual.title), overview = make('button', '手册概览', 'nav-overview'); overview.type = 'button'; overview.dataset.kbManual = manual.id;
      overview.addEventListener('click', () => route(manual.id)); group.append(summary, overview);
      for (const entry of manual.toc) group.append(chapterButton(manual, entry));
      get('kbNavigation').append(group);
      const card = make('button', undefined, 'manual-card'); card.type = 'button';
      const icon = make('span', undefined, 'book-icon'), body = make('span', undefined, 'card-body');
      const arrow = make('span', '→', 'card-arrow');
      icon.setAttribute('aria-hidden', 'true'); arrow.setAttribute('aria-hidden', 'true');
      body.append(make('strong', manual.title));
      const topics = manual.toc.map(entry => entry.title.trim().replace(/\s+/g, ' '));
      const preview = topics.filter(title => !/^(文档声明|关于文档|关于本文档|引言|概述|适用范围|适用型号|写作目的|目录)$/.test(title));
      const sample = [...new Set(preview.length ? preview : topics)].slice(0, 3);
      const intro = book.commonChapters && manual.entries.find(entry => !entry.sharedKey && /^(引言|概述|前言|写作目的)$/.test(entry.title));
      const description = intro && intro.text.replace(intro.title, '').trim();
      if (description || sample.length) body.append(make('span', description || sample.join(' · '), 'card-chapters'));
      body.append(make('span', manual.toc.length + ' 个章节' + (manual.version ? ' · ' + manual.version : ''), 'card-meta'));
      card.append(icon, body, arrow);
      card.addEventListener('click', () => route(manual.id)); get('kbManualCards').append(card);
    }
    function scheduleSearch() { cancelSearch(); clearTimeout(timer); clearTimeout(suggestionTimer); suggestionTimer = setTimeout(suggestions, 100); timer = setTimeout(results, 180); }
    get('kbSearch').addEventListener('compositionstart', () => { composing = true; cancelSearch(); clearTimeout(timer); hideSuggestions(); });
    get('kbSearch').addEventListener('compositionend', () => { composing = false; scheduleSearch(); });
    get('kbSearch').addEventListener('input', event => { if (!composing && !event.isComposing) scheduleSearch(); });
    get('kbSearch').addEventListener('keydown', event => {
      if (composing || event.isComposing || event.keyCode === 229) return;
      const choices = [...get('kbSuggestions').children];
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && choices.length && !get('kbSuggestions').hidden) {
        event.preventDefault(); activeSuggestion = activeSuggestion < 0 ? (event.key === 'ArrowDown' ? 0 : choices.length - 1) : (activeSuggestion + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
        choices.forEach((choice, index) => choice.setAttribute('aria-selected', String(index === activeSuggestion)));
        get('kbSearch').setAttribute('aria-activedescendant', choices[activeSuggestion].id);
      }
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); if (activeSuggestion >= 0) get('kbSearch').value = choices[activeSuggestion].textContent; hideSuggestions(); results(true); }
      if (event.key === 'Escape') { if (!get('kbSuggestions').hidden) hideSuggestions(); else { get('kbSearch').value = ''; renderRoute(); } }
    });
    get('kbSearch').addEventListener('focus', () => { if (!composing) { clearTimeout(suggestionTimer); suggestionTimer = setTimeout(suggestions, 100); } });
    document.addEventListener('click', event => { if (!event.target.closest('.search-area')) hideSuggestions(); });
    for (const id of ['kbScope', 'kbMode', 'kbModule']) get(id).addEventListener('change', () => { hideSuggestions(); results(); if (!get('kbSymbols').hidden) catalog(); });
    semantic?.addEventListener('change', () => results(semantic.checked));
    for (const value of [...new Set(records.map(record => record.module).filter(Boolean))].sort()) { const option = make('option', value); option.value = value; get('kbModule').append(option); }
    get('kbCatalogToggle').addEventListener('click', () => { get('kbSymbols').hidden = !get('kbSymbols').hidden; get('kbCatalogToggle').setAttribute('aria-expanded', String(!get('kbSymbols').hidden)); if (!get('kbSymbols').hidden) { catalog(); get('kbSymbolQuery').focus(); } });
    const scheduleCatalog = () => { clearTimeout(catalogTimer); catalogTimer = setTimeout(catalog, 100); };
    get('kbSymbolQuery').addEventListener('compositionstart', () => clearTimeout(catalogTimer));
    get('kbSymbolQuery').addEventListener('compositionend', scheduleCatalog);
    get('kbSymbolQuery').addEventListener('input', event => { if (!event.isComposing) scheduleCatalog(); }); get('kbBack').addEventListener('click', () => results(!!lastSearch));
    get('kbHomeButton').addEventListener('click', () => { get('kbSearch').value = ''; hideSuggestions(); route(); });
    get('kbMenu').addEventListener('click', () => setMenu(true));
    get('kbCloseMenu').addEventListener('click', () => setMenu(false));
    get('kbScrim').addEventListener('click', () => setMenu(false));
    window.matchMedia('(max-width: 760px)').addEventListener('change', () => {
      if (document.body.classList.contains('nav-open')) setMenu(false);
    });
    document.addEventListener('keydown', event => {
      const menuOpen = document.body.classList.contains('nav-open');
      if (event.key === 'Escape' && menuOpen) setMenu(false);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); if (menuOpen) setMenu(false); get('kbSearch').focus();
      }
    });
    get('kbArticle').addEventListener('click', event => { const link = event.target.closest('a[href^="#"]'); if (link && current) { event.preventDefault(); route(current, link.getAttribute('href').slice(1)); } });
    window.addEventListener('hashchange', renderRoute); renderRoute();
    const warm = () => engine.prepare(records, book.index);
    if (window.requestIdleCallback) window.requestIdleCallback(warm); else setTimeout(warm, 200);
  }
  function renderPage(book, { localSemantic = false } = {}) {
    const semanticOption = localSemantic ? '<label><input id="kbLocalSemantic" type="checkbox" checked> 本机语义检索</label>' : '';
    const css = `
:root {
  color-scheme: light;
  --ink: #182f36; --muted: #526870; --accent: #086b62; --line: #d5e1df;
  --canvas: #f7f9f8; --tint: #e0efea; --sidebar: 238px;
  --sans: "Barlow", "Segoe UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  --mono: "IBM Plex Mono", Consolas, monospace;
}
* { box-sizing: border-box }
[hidden] { display: none !important }
body { margin: 0; color: var(--ink); background: var(--canvas); font: 15px/1.65 var(--sans) }
button, input, select { color: inherit; font: inherit }
button, summary, select { cursor: pointer }
button { border: 0; background: transparent }
a { color: var(--accent) }
:focus-visible { outline: 3px solid #138376; outline-offset: 3px }
.sidebar {
  position: fixed; inset: 0 auto 0 0; z-index: 5; width: var(--sidebar); display: flex;
  flex-direction: column; padding: 0 16px 18px; border-right: 1px solid var(--line); background: #fff;
}
.brand { display: flex; align-items: center; gap: 11px; padding: 24px 4px 30px }
.brand strong { display: block; font-size: 17px; line-height: 1.35 }
.brand .menu-button { margin-left: auto }
.brand small { display: block; color: var(--muted); font: 11px/1.7 var(--mono); overflow-wrap: anywhere }
.brand-mark { position: relative; flex: none; width: 36px; height: 36px; border-radius: 9px; background: #0d5754 }
.brand-mark::before, .brand-mark::after { content: ""; position: absolute; top: 10px; width: 9px; height: 15px; border: 1.5px solid #bef2dc }
.brand-mark::before { left: 7px; transform: skewY(15deg) } .brand-mark::after { right: 7px; transform: skewY(-15deg) }
.nav-home { display: flex; align-items: center; gap: 10px; border-radius: 7px; padding: 10px 12px; text-align: left; font-weight: 650 }
.nav-home[aria-current], .nav-home:hover { background: var(--tint); color: #10594f }
.nav-label, .sidebar-bottom { color: var(--muted); font-size: 12px }
.nav-label { margin: 27px 12px 8px }
.navigation { min-height: 0; flex: 1; overflow: auto }
.nav-group { padding: 3px 0 }
.nav-group summary { position: relative; list-style: none; padding: 9px 24px 9px 12px; font-size: 14px; overflow-wrap: anywhere }
.nav-group summary::-webkit-details-marker { display: none }
.nav-group summary::after { content: ""; position: absolute; right: 10px; top: 17px; width: 6px; height: 6px; border: solid #728783; border-width: 1px 1px 0 0; transform: rotate(45deg) }
.nav-group[open] summary::after { transform: rotate(135deg) }
.nav-group[open] summary { font-weight: 650 }
.nav-group button, .article-toc button { display: block; width: 100%; text-align: left; color: var(--muted); line-height: 1.55; overflow-wrap: anywhere }
.nav-group button { padding: 7px 10px 7px 23px; font-size: 13px; border-radius: 4px }
.nav-group button:hover, .nav-group button[aria-current], .article-toc button[aria-current] { color: var(--accent); background: var(--tint) }
.sidebar-bottom { border-top: 1px solid var(--line); padding: 15px 8px 0 }
.offline-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #308263; margin-right: 8px }
.shell { margin-left: var(--sidebar) }
.topbar { position: sticky; top: 0; z-index: 3; display: flex; align-items: center; gap: 14px; padding: 13px clamp(20px,3vw,50px); min-height: 66px; background: #fff; border-bottom: 1px solid var(--line) }
.search-area { position: relative; flex: 1; min-width: 0; max-width: 680px }
.searchbox { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 7px; background: #f5f8f7; color: var(--muted) }
.searchbox svg { flex-shrink: 0 }
.searchbox input { width: 100%; min-width: 0; border: 0; outline: 0; background: transparent; font-size: 14px }
.searchbox:focus-within { outline: 2px solid var(--accent); outline-offset: 1px }
.searchbox kbd { white-space: nowrap; font: 11px var(--mono); padding: 3px 5px; border: 1px solid var(--line); border-radius: 3px; background: #fff }
.suggestions { position: absolute; top: calc(100% + 5px); left: 0; right: 0; padding: 5px; border: 1px solid var(--line); border-radius: 6px; background: #fff; box-shadow: 0 6px 20px #203c3418 }
.suggestions button { display: block; width: 100%; padding: 9px; text-align: left; font: 13px/1.45 var(--mono); overflow-wrap: anywhere }
.suggestions button:hover, .suggestions button[aria-selected=true] { color: var(--accent); background: var(--tint) }
.scope { min-width: 0; max-width: 160px; padding: 5px 8px; border: 1px solid var(--line); border-radius: 5px; background: white; font-size: 12px }
.topbar > .scope { padding: 8px; max-width: 20% }
.catalog-toggle { margin-left: auto; color: #205c54; font-size: 13px; font-weight: 650; white-space: nowrap }
.catalog-toggle[aria-expanded=true], .catalog-toggle:hover { text-decoration: underline; text-underline-offset: 4px }
.menu-button, .nav-scrim { display: none }
.main { max-width: 1480px; margin: 0 auto; padding: 0 clamp(20px,3vw,50px) 26px }
.context-bar { display: flex; gap: 12px 20px; align-items: center; justify-content: space-between; flex-wrap: wrap; padding: 16px 0 }
.breadcrumb { color: var(--muted); font-size: 12px; overflow-wrap: anywhere }
.filterbar { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center }
.filterbar label { display: inline-flex; gap: 5px; align-items: center; color: var(--muted); font-size: 12px }
.filterbar input { accent-color: var(--accent) }
.symbol-panel { margin: 0 0 18px; padding: 20px; background: #fff; border: 1px solid var(--line); border-radius: 10px }
.symbol-panel h2 { margin: 0; font-size: 20px }
.symbol-panel p, .empty { color: var(--muted) }
.symbol-panel input { width: 100%; border: 1px solid var(--line); border-radius: 5px; padding: 8px 12px }
.symbol-list { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,220px),1fr)); gap: 6px; max-height: 350px; overflow: auto }
.symbol-item { text-align: left; padding: 9px; border: 1px solid var(--line); border-radius: 5px; overflow-wrap: anywhere }
.symbol-item code { color: var(--accent) } .symbol-item small { display: block; color: var(--muted) }
.hero { position: relative; isolation: isolate; overflow: hidden; border-radius: 14px; padding: clamp(24px,3vw,45px); color: #f4faf6; background: linear-gradient(110deg,#102d35 0%,#123e44 62%,#185456 100%) }
.hero::before { content: ""; position: absolute; inset: 0 0 0 36%; z-index: -1; opacity: .45; background-image: linear-gradient(#91d7c521 1px,transparent 1px),linear-gradient(90deg,#91d7c521 1px,transparent 1px); background-size: 25px 25px; mask-image: linear-gradient(90deg,transparent,#000 35%) }
.hero-copy { width: 67%; position: relative }
.hero-model { color: #bce8d7; font: 600 13px/1.6 var(--mono); overflow-wrap: anywhere }
.hero h1 { margin: 8px 0 24px; font-size: clamp(34px,4.1vw,58px); letter-spacing: -.04em; line-height: 1.14; overflow-wrap: anywhere }
.version-row { display: flex; flex-wrap: wrap; gap: 6px 0; align-items: center; color: #d5e8e5; font-size: 13px }
.version-row span { padding: 0 13px; border-left: 1px solid #698a87 }
.version-row span:first-child { padding-left: 0; border: 0 }
.plates { position: absolute; z-index: -1; right: 3%; top: 50%; width: 32%; height: 180px; transform: translateY(-50%); pointer-events: none }
.plates i { position: absolute; display: block; left: 22%; top: 16%; width: 55%; height: 56%; transform: rotate(-30deg) skewX(28deg) scaleY(.85); border: 1px solid #9bd5c4; border-radius: 6px; background: #15494c; box-shadow: 0 5px 0 #183e42,0 6px 0 #689c90 }
.plates i:nth-child(1) { margin-top: 32px; opacity: .58 }
.plates i:nth-child(2) { margin-top: 16px; opacity: .85 }
.plates i:last-child { background: repeating-linear-gradient(0deg,transparent 0 10px,#96d3bf20 10px 11px),repeating-linear-gradient(90deg,transparent 0 10px,#96d3bf20 10px 11px),#28615e }
.plates i:last-child::after { content: ""; position: absolute; inset: 24% 27%; border: 1px solid #b1ddc6; outline: 1px dashed #94c9af; outline-offset: 6px; background: #346c66 }
.section-heading { margin: 25px 0 12px; display: flex; justify-content: space-between; align-items: baseline; gap: 12px }
.section-heading h2 { margin: 0; font-size: 21px; letter-spacing: -.03em }
.manual-grid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px }
.manual-card { --book: #23655f; --cover: #deeee6; display: grid; grid-template-columns: 43px minmax(0,1fr) auto; gap: 13px; align-items: start; padding: 21px 18px; text-align: left; border: 1px solid var(--line); border-radius: 10px; background: white; transition: border-color .15s,box-shadow .15s }
.manual-card:nth-child(4n+2) { --book: #315a83; --cover: #e4ecf6 }
.manual-card:nth-child(4n+3) { --book: #98632b; --cover: #f6ecd9 }
.manual-card:nth-child(4n) { --book: #675688; --cover: #eee9f6 }
.manual-card:hover, .search-result:hover { border-color: #84aba4; box-shadow: 0 3px 12px #153d3210 }
.book-icon { display: grid; place-items: center; width: 43px; height: 47px; border-radius: 7px; background: var(--cover); color: var(--book) }
.book-icon::before { content: ""; width: 18px; height: 23px; border: 1.5px solid currentColor; border-radius: 2px 3px 3px 2px; background: linear-gradient(90deg,transparent 3px,currentColor 3px 4px,transparent 4px),linear-gradient(currentColor,currentColor) 8px 6px/7px 1px no-repeat,linear-gradient(currentColor,currentColor) 8px 10px/5px 1px no-repeat }
.card-body { min-width: 0 } .manual-card strong { display: block; font-size: clamp(16px,1.4vw,20px); line-height: 1.45; overflow-wrap: anywhere }
.card-chapters, .card-meta { display: block; color: var(--muted); font-size: 12px; overflow-wrap: anywhere }
.card-chapters { margin-top: 5px }
.card-meta { margin-top: 13px; font-variant-numeric: tabular-nums }
.card-arrow { color: var(--book); font-size: 19px; line-height: 1.45 }
.search-title, .reading-header h1 { margin: 4px 0 7px; font-size: clamp(25px,3vw,38px); line-height: 1.3; letter-spacing: -.035em; overflow-wrap: anywhere }
.search-meta, .reading-header p { font-size: 13px; color: var(--muted); overflow-wrap: anywhere }
.search-result { display: block; text-align: left; width: 100%; margin: 10px 0; border: 1px solid var(--line); border-radius: 9px; background: white; padding: 17px 22px }
.search-result small { color: var(--muted); font-size: 12px }
.search-result strong { display: block; margin: 4px 0; font-size: 19px }
.search-result p { margin: 0; color: #354e55; line-height: 1.7; white-space: pre-line; overflow-wrap: anywhere }
.result-link, .back-button { color: var(--accent); font-size: 13px }
.result-link { display: block; margin-top: 9px }
.common-panel { margin-top: 24px; padding: 16px 20px; background: #fff; border: 1px solid var(--line); border-radius: 8px }
.common-panel h2 { margin: 0 0 8px; font-size: 18px } .common-panel summary { cursor: pointer }
.common-panel button, .common-links button { color: var(--accent); padding: 4px 12px 4px 0; text-decoration: underline }
.common-panel table { border-collapse: collapse; margin-top: 8px } .common-panel th,.common-panel td { text-align: left; padding: 5px 12px 5px 0 }
.card-chapters { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden }
mark { color: #27392e; background: #fde8a8; border-radius: 2px }
.reading-header { margin-bottom: 20px; padding: 3px 0 15px; border-bottom: 1px solid var(--line) }
.reading-header p { margin: 5px 0 0 }
.back-button { padding: 3px 0 10px }
.reading-grid { display: grid; grid-template-columns: minmax(0,1fr) 178px; gap: clamp(16px,2vw,32px); align-items: start }
.article { min-width: 0; padding: clamp(16px,2.6vw,40px); background: #fff; border: 1px solid var(--line); border-radius: 10px; color: #293e43; font-size: 15px; line-height: 1.88; overflow-wrap: anywhere }
.article h2,.article h3,.article h4 { color: var(--ink); line-height: 1.45; text-wrap: pretty }
.article h2 { border-bottom: 1px solid var(--line); font-size: 23px; padding-bottom: 8px; margin: 30px 0 12px }
.article h2:first-child { margin-top: 0 } .article h3 { font-size: 19px; margin: 24px 0 8px }
.article [id] { scroll-margin-top: 86px !important }
.article img { max-width: 100%; height: auto }
.article pre,.article .code-block { margin: 16px 0; border: 1px solid #d4e2df; border-radius: 6px; background: #f1f6f5; padding: 14px; white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.65 var(--mono) }
.article code { color: #185c53; font: 13px/1.65 var(--mono) }
.code-frame { position: relative } .article .code-frame pre { padding-top: 38px }
.code-copy { position: absolute; right: 8px; top: 7px; border: 1px solid var(--line); border-radius: 4px; background: white; padding: 2px 8px; font-size: 12px }
.table-scroll { overflow-x: auto; margin: 16px 0; max-width: 100% }
.article table { border-collapse: collapse; width: 100%; font-size: 14px; line-height: 1.6 }
.article th,.article td { padding: 8px 11px; border: 1px solid var(--line); vertical-align: top }
.article thead td,.article th { color: #254d46; background: #e7f0ec; font-weight: 650 }
.article tbody tr:nth-child(even) { background: #f8faf9 }
.article .dita-note { padding: 12px 16px; border-left: 3px solid #478c79; background: #edf5f1; margin: 18px 0 }
.article .note-label { display: block; font-weight: 650 }
.article .note-body > :first-child { margin-top: 0 } .article .note-body > :last-child { margin-bottom: 0 }
.article .oxy-insert { color: #176147; text-decoration: underline } .article .oxy-delete { color: #963f36; text-decoration: line-through }
.article hr,.article .export-footnotes { border: 0; border-top: 1px solid var(--line); margin-top: 28px }
.article .export-footnotes { font-size: 13px } .article .fn-ref { font-size: .8em }
.article .export-footnotes li { margin: 8px 0; padding: 6px 4px } .article .footnote-backlink { display: inline-block; margin-top: 5px }
.article-toc { position: sticky; top: 85px; padding-left: 12px; border-left: 1px solid var(--line); max-height: calc(100vh - 105px); overflow: auto }
.article-toc .eyebrow { display: block; font-size: 13px; font-weight: 650; margin-bottom: 8px }
.article-toc button { border-radius: 4px; font-size: 12px; padding: 5px 7px }
.article-toc button:hover { color: var(--accent) }
.article mark.kb-hit { color: #382300; background: #ffca52; border-radius: 2px; box-shadow: 0 2px #945000; scroll-margin-block: 85px }
.article .kb-hit-context { box-shadow: inset 3px 0 #be7610; background-color: #fff6de }
.article tr.kb-hit-context > :is(td,th) { background-color: #fff6de }
.article :is(h1,h2,h3,h4,h5,h6).anchor-focus { color: #075e57; border-inline-start: 3px solid #168779; padding-inline-start: .45em }
.anchor-focus { animation: anchor-flash 1.6s ease-out }
@keyframes anchor-flash { from { background-color: #ffecad } }
.page-footer { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; margin-top: 30px; padding: 15px 0 0; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px }
@media (max-width: 1150px) {
  :root { --sidebar: 210px }
  .reading-grid { grid-template-columns: minmax(0,1fr) }
  .article-toc { display: none }
  .manual-card { gap: 9px; padding: 16px 12px }
}
@media (max-width: 760px) {
  .sidebar { transform: translateX(-100%); visibility: hidden; width: min(300px,84vw) }
  .nav-open .sidebar { transform: none; visibility: visible }
  .nav-open .nav-scrim { display: block; position: fixed; inset: 0; background: #132d3680; z-index: 4 }
  .menu-button { display: inline-grid; place-items: center; min-width: 36px; height: 38px; font-size: 20px }
  .shell { margin: 0 } .topbar { gap: 5px; padding: 9px 12px; min-height: 58px }
  .topbar > .scope { max-width: 25% } .searchbox { gap: 5px; padding: 7px } .searchbox kbd { display: none }
  .catalog-toggle { font-size: 12px } .main { padding: 0 14px 20px }
  .context-bar { padding: 10px 0; gap: 6px 12px } .filterbar { gap: 5px 9px }
  .manual-grid { grid-template-columns: minmax(0,1fr) } .manual-card { padding: 16px; gap: 12px }
  .hero { padding: 24px 20px } .hero-copy { width: 76% } .hero h1 { margin: 6px 0 17px }
  .plates { right: -9%; opacity: .6; height: 100px } .section-heading { margin-top: 20px }
  .article { padding: 15px } .article [id] { scroll-margin-top: 70px !important }
}
@media (max-width: 420px) {
  .topbar { flex-wrap: wrap } .search-area { min-width: 130px } .topbar > .scope { max-width: 87px }
  .catalog-toggle { font-size: 11px; padding-inline: 2px } .breadcrumb { display: none }
  .version-row span { padding-inline: 8px } .hero-copy { width: 82% }
}
@media (prefers-reduced-motion: reduce) { *,*::before,*::after { animation: none !important; transition: none !important } }
`;
    const json = JSON.stringify(book).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const count = book.manuals.reduce((sum, manual) => sum + manual.toc.length, 0) + (book.commonChapters?.length || 0);
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';${localSemantic ? " connect-src 'self';" : ''} base-uri 'none'; form-action 'none'"><title>${escape(book.title)}</title><style>${css}</style></head><body>
<aside id="kbSidebar" class="sidebar"><div class="brand"><span class="brand-mark" aria-hidden="true"></span><div><strong>开发者文档</strong><small>${escape(book.model)}</small></div><button id="kbCloseMenu" class="menu-button" type="button" aria-label="关闭目录">×</button></div>
<button id="kbHomeButton" class="nav-home" type="button"><span aria-hidden="true">⌂</span> 文档中心</button><div class="nav-label">手册目录</div><nav id="kbNavigation" class="navigation" aria-label="功能手册目录"></nav><div class="sidebar-bottom"><span class="offline-dot"></span>离线知识库</div></aside>
<button id="kbScrim" class="nav-scrim" type="button" tabindex="-1" aria-label="关闭目录"></button>
<div class="shell" id="kbShell"><header class="topbar"><button id="kbMenu" class="menu-button" type="button" aria-controls="kbSidebar" aria-expanded="false" aria-label="打开文档目录">☰</button><div class="search-area"><label class="searchbox"><svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.5"/><path d="m12 12 5 5" stroke="currentColor" stroke-width="1.5"/></svg><input id="kbSearch" type="search" maxlength="200" aria-label="搜索知识库" placeholder="搜索命令、参数或使用方法…" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="kbSuggestions" aria-expanded="false"><kbd>Ctrl K</kbd></label><div id="kbSuggestions" class="suggestions" role="listbox" aria-label="搜索建议" hidden></div></div><select id="kbScope" class="scope" aria-label="搜索范围"><option value="">全部手册</option></select><button id="kbCatalogToggle" class="catalog-toggle" type="button" aria-expanded="false" aria-controls="kbSymbols">命令 / API 索引</button></header>
<main class="main"><div class="context-bar"><div id="kbBreadcrumb" class="breadcrumb">文档中心</div><div class="filterbar">${semanticOption}<label>开发方式<select id="kbMode" class="scope"><option value="">全部方式</option><option value="AT">AT 命令</option><option value="OC">OpenCPU</option><option value="other">通用</option></select></label><label>功能模块<select id="kbModule" class="scope"><option value="">全部模块</option></select></label></div></div>
<section id="kbSymbols" class="symbol-panel" hidden><h2>命令与接口索引</h2><p>优先定位到定义，其余符号可查看原文出现位置。</p><input id="kbSymbolQuery" type="search" aria-label="筛选接口或命令" placeholder="输入前缀，如 AT+MHTTP、cm_fs_" maxlength="200"><p id="kbSymbolCount" role="status"></p><div id="kbSymbolList" class="symbol-list"></div></section>
<p id="kbReferenceMissing" role="status" hidden>当前知识库版本找不到此引用，请通过目录或搜索重新定位。</p><section id="kbHome"><div class="hero"><div class="hero-copy"><div class="hero-model">${escape(book.model)} / 开发文档</div><h1>${escape(book.title)}</h1><div class="version-row"><span>SDK ${escape(book.sdkVersion)}</span><span>${book.manuals.length} 本手册</span><span>${count} 个章节</span></div></div><div class="plates" aria-hidden="true"><i></i><i></i><i></i></div></div><div class="section-heading"><h2>功能手册</h2></div><div id="kbManualCards" class="manual-grid"></div><section class="common-panel" id="kbCommon" hidden><h2>公共说明</h2><div id="kbScopeSummary"></div><div id="kbCommonList"></div><details id="kbVersionList"><summary>各手册版本与修订记录</summary><table><thead><tr><th>手册</th><th>版本</th><th>修订记录</th></tr></thead><tbody id="kbVersions"></tbody></table></details></section></section>
<section id="kbResults" hidden><h1 id="kbSearchTitle" class="search-title"></h1><p id="kbSearchMeta" class="search-meta" role="status"></p><div id="kbResultList"></div></section><section id="kbReading" hidden><button id="kbBack" class="back-button" type="button" hidden>← 返回搜索结果</button><div class="reading-header"><h1 id="kbManualTitle"></h1><p id="kbManualMeta"></p><div id="kbCommonLinks" class="common-links"></div></div><div class="reading-grid"><article id="kbArticle" class="article"></article><aside id="kbArticleToc" class="article-toc" aria-label="本手册章节"></aside></div></section><footer class="page-footer"><span>${escape(book.model)} · SDK ${escape(book.sdkVersion)}</span><span>发布于 ${escape(book.generatedAt.slice(0, 10))}</span></footer></main></div>
<script type="application/json" id="kbData">${json}</script><script>(${mount.toString()})(JSON.parse(document.getElementById('kbData').textContent),${search.runtimeSource()});</script></body></html>`;
  }
  const api = { renderPage };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeReader = api;
})(typeof window === 'undefined' ? globalThis : window);
