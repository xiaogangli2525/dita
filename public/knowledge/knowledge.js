'use strict';
(function (root) {
  function createController(A) {
    const get = id => document.getElementById(id), parts = new Map(), recipes = new Map(), preferences = new Map(), sourceStates = new Map(), capture = root.DitaKnowledgeCapture.createCapture(A);
    const operations = root.DitaKnowledgeOperations.createOperations(() => A.api.token);
    let loading = false, filtersReady = false, filterFailed = false, compiled = null, chosenModel = '', preferenceKey = '';
    const publisher = root.DitaKnowledgePublisher.createPublisher();
    let lastManifest = null;
    const batchCapture = root.DitaKnowledgeBatch.createBatchCapture(A);
    const workspaceKey = () => JSON.stringify([A.state.root, A.state.currentBranch || '']);
    const sourceKey = (root, path) => JSON.stringify([root, path]);
    const error = text => { get('knowledgeError').textContent = text; }, status = text => { get('knowledgeStatus').textContent = text; };
    const chunkPreview = root.DitaKnowledgeChunkPreview.createController({ A, parts: readyParts, error });
    const validModel = model => /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u.test(model);
    const sameQuickSettings = (left, right) => ['filterPath', 'prefixes', 'version', 'mode', 'module'].every(field => left[field] === right[field]);
    function invalidate() { publisher.dispose(); compiled = null; lastManifest = null; get('knowledgeVectorStatus').textContent = ''; get('knowledgeCapacity').textContent = ''; }
    function remember() {
      if (!preferenceKey || loading || !filtersReady || filterFailed) return;
      preferences.set(preferenceKey, { version: get('knowledgeVersion').value, filterPath: get('knowledgeFilter').value,
        prefixes: get('knowledgePrefixes').checked, mode: get('knowledgeMode').value, module: get('knowledgeModule').value,
        paths: [...get('knowledgeSources').querySelectorAll('input:checked')].map(input => input.value) });
    }
    function read() { return { semantic: get('knowledgeSemantic').checked, compact: get('knowledgeCompact').checked, mergeFrontMatter: get('knowledgeMergeFront').checked, title: get('knowledgeTitle').value, model: chosenModel || get('knowledgeModel').value.trim(), sdkVersion: get('knowledgeSdk').value, sources: [...recipes.values()] }; }
    function restore(plan) {
      if (operations.busy) throw Error('请等待当前加入操作完成');
      if (plan.sources.length && !validModel(plan.model)) throw Error('包含手册来源的方案须填写有效的交付型号，例如 ML307G。');
      error('');
      get('knowledgeQuickIssues').replaceChildren();
      resetCollectionFilter();
      parts.clear(); recipes.clear(); preferences.clear(); sourceStates.clear(); for (const recipe of plan.sources) recipes.set(sourceKey(recipe.repositoryRoot, recipe.path), recipe);
      get('knowledgeMergeFront').checked = plan.mergeFrontMatter !== false;
      get('knowledgeSemantic').checked = plan.semantic === true;
      get('knowledgeCompact').checked = plan.compact === true;
      get('knowledgeRebuild').checked = false;
      chosenModel = plan.sources.length ? plan.model : ''; get('knowledgeModel').value = plan.model; get('knowledgeTitle').value = plan.title; get('knowledgeSdk').value = plan.sdkVersion;
      invalidate(); renderCollection(); if (get('knowledgeDialog').open) void refreshSources();
    }
    const plans = root.DitaKnowledgePlansUI.createPlansUI({ get, read, restore, download: A.downloadText, error, status });
    const metadata = root.DitaKnowledgeMetadataUI.createMetadataUI({ get, error, save(key, overrides) {
      const recipe = recipes.get(key); recipe.overrides = overrides; invalidate(); renderCollection();
    } });
    function addSources(input, old, skipExisting = false) {
      if (operations.busy) throw Error('请等待当前核对完成');
      const model = chosenModel || get('knowledgeModel').value.trim();
      if (!validModel(model)) throw Error('请先在发布窗口填写具体交付型号');
      const keyFor = recipe => sourceKey(recipe.repositoryRoot, recipe.path);
      const previous = old && keyFor(old);
      const additions = skipExisting ? input.filter(recipe => !recipes.has(keyFor(recipe))) : input;
      if (!additions.length) return 0;
      if (recipes.size + additions.length - (previous ? 1 : 0) > 30) throw Error('最多组合 30 份手册，请减少所选来源');
      const clean = root.DitaKnowledgePlan.normalizePlan({ ...read(), id: 'draft', schema: 1, model, sources: additions }).sources;
      for (const recipe of clean) {
        if (keyFor(recipe) !== previous && recipes.has(keyFor(recipe))) throw Error('方案中已有此仓库的相同入口，请通过已有卡片“编辑来源”。');
      }
      if (previous && previous !== keyFor(clean[0])) { recipes.delete(previous); parts.delete(previous); sourceStates.delete(previous); }
      for (const recipe of clean) {
        const key = keyFor(recipe);
        recipes.set(key, recipe); parts.delete(key); sourceStates.delete(key);
      }
      chosenModel = model; invalidate(); renderCollection();
      return clean.length;
    }
    const sources = root.DitaKnowledgeSources.createSourcesUI({ A, get, error, status, add: (recipe, old) => addSources([recipe], old) });
    const bulk = root.DitaKnowledgeBulkSources.createController({ A, get, status, add: rows => addSources(rows, null, true) });
    function readyParts() { return [...recipes].map(([key, recipe]) => parts.has(key) ? root.DitaKnowledgeMetadata.applyMetadata(parts.get(key), recipe) : null); }
    function summarize() {
      const model = chosenModel || get('knowledgeModel').value.trim();
      const semantic = get('knowledgeSemantic').checked;
      get('knowledgeExportSummary').textContent = (model || '未指定型号') + ' · ' + recipes.size + ' 份手册 · ' +
        (get('knowledgeMergeFront').checked ? '合并公共前置章节' : '保留各手册前置章节') + ' · ' +
        (semantic ? (get('knowledgeCompact').checked ? 'Int8 语义索引' : 'Float32 语义索引') : '关键词检索');
      get('knowledgeUsage').textContent = '双击 docs/index.html 阅读与关键词检索。' +
        (semantic ? ' 网页语义检索：安装环境后启动 blink-reader.cmd；CLI 同样支持。' : '') + ' 使用方法见包内 README.txt。';
    }
    function controls() {
      summarize();
      const { busy, phase } = operations;
      get('knowledgeMergeFront').disabled = busy;
      get('knowledgeSemantic').disabled = busy;
      get('knowledgeRebuild').disabled = busy || !get('knowledgeSemantic').checked;
      get('knowledgeCompact').disabled = busy || !get('knowledgeSemantic').checked;
      for (const id of ['knowledgeTitle', 'knowledgeSdk', 'knowledgeVersion', 'knowledgeFilter', 'knowledgePrefixes', 'knowledgeMode', 'knowledgeModule', 'knowledgePlan', 'knowledgePlanSave', 'knowledgePlanLoad', 'knowledgePlanNew', 'knowledgePlanExport', 'knowledgePlanImport', 'knowledgeSourcesAdd', 'knowledgeBulkOpen', 'knowledgeBatchCheck', 'knowledgeBatchRetry']) get(id).disabled = busy;
      get('knowledgeAdd').disabled = busy || loading || filterFailed; get('knowledgeFilter').disabled = busy || loading;
      get('knowledgeBatchCheck').disabled = busy || loading || !recipes.size; get('knowledgeBatchRetry').disabled = busy || loading || ![...recipes.keys()].some(key => !parts.has(key)); get('knowledgeBatchCancel').hidden = !busy;
      get('knowledgeBatchCancel').textContent = phase === 'vectors' ? '取消向量生成' : phase === 'publishing' ? '取消发布' : '取消核对';
      get('knowledgeModel').disabled = busy || recipes.size > 0;
      const ready = !busy && !loading && recipes.size > 0 && readyParts().every(part => part && !part.staleMetadata.length);
      get('knowledgePreview').disabled = busy || !ready; get('knowledgeChunkPreview').disabled = busy || !ready; get('knowledgeDownload').disabled = busy || !ready; get('knowledgeClear').disabled = busy || !recipes.size;
      for (const input of get('knowledgeSources').querySelectorAll('input')) input.disabled = busy || loading;
      for (const id of ['knowledgeCollection', 'knowledgeQuickIssues']) {
        for (const button of get(id).querySelectorAll('button')) button.disabled = busy;
      }
    }
    async function openNoteIssue(recipe, issue, recheck) {
      if (operations.busy || A.workspace.busy) return;
      const dialog = get('knowledgeDialog'), model = chosenModel || get('knowledgeModel').value.trim();
      if (recipe.repositoryRoot !== A.state.root) {
        if ([...A.state.filesMap.values()].some(file => file.dirty)) {
          error('当前文档有未保存修改。请先保存，再打开其他文档库的注脚规则。');
          return;
        }
        remember(); dialog.close();
        await A.workspace.selectRepository(recipe.repositoryRoot);
        if (recipe.repositoryRoot !== A.state.root) {
          await show(); error('未能切换到注脚所在的文档库，请检查工作区状态。'); return;
        }
      }
      if (recipe.branch !== (A.state.currentBranch || '')) {
        if (!dialog.open) await show();
        error('文档库当前分支与发布方案不同。请切换到 ' + recipe.branch + ' 后重新核对来源。'); return;
      }
      const related = [...parts.keys()].filter(key => {
        const source = recipes.get(key);
        return !source.revision && source.repositoryRoot === recipe.repositoryRoot && source.branch === recipe.branch;
      });
      await A.noteRules.show(issue, {
        scope: recipe.path, model, closeLabel: '返回知识库核对',
        captureOptions: { model, filterPath: recipe.filterPath, includeTopic: root.DitaKnowledgePlan.includesTopic },
        async onClose(updated) {
          if (!dialog.open) await show();
          if (updated) recheck(related);
        }
      });
    }
    function renderNoteIssues(parent, issues, recipe, recheck) {
      if (!issues?.length) return;
      const details = document.createElement('details'), summary = document.createElement('summary'), list = document.createElement('ul');
      details.className = 'knowledge-note-issues';
      summary.textContent = issues.length + ' 条注脚需核对';
      const labels = { prefix: '可按型号前缀筛选', 'model-scope': '需逐段确认型号', 'stale-rule': '独立规则已过期' };
      for (const issue of issues) {
        const row = document.createElement('li'), location = document.createElement('strong');
        const excerpt = document.createElement('p'), reason = document.createElement('small');
        location.textContent = issue.path + (issue.line ? ' · 第 ' + issue.line + ' 行' : issue.xmlPath ? ' · 注脚位置 ' + issue.xmlPath : '');
        excerpt.textContent = issue.excerpt || '原注脚无法定位，请检查对应的独立规则。';
        reason.textContent = labels[issue.kind] + ' · ' + issue.message;
        row.append(location, excerpt, reason);
        if (recipe.revision) {
          const hint = document.createElement('small');
          hint.textContent = '此来源锁定了 Git 版本。请在工作区确认并提交规则，再选择包含规则的新版本。';
          row.append(hint);
        } else if (issue.fingerprint && A.noteRules) {
          const button = document.createElement('button'); button.type = 'button';
          button.textContent = recipe.repositoryRoot === A.state.root ? '核对这条注脚' : '切换到此库并核对注脚';
          button.addEventListener('click', () => { void openNoteIssue(recipe, issue, recheck); });
          row.append(button);
        }
        list.append(row);
      }
      details.append(summary, list); parent.append(details);
    }
    const query = get('knowledgeCollectionQuery'), attention = get('knowledgeNeedsAttention');
    function resetCollectionFilter() {
      query.value = '';
      attention.setAttribute('aria-pressed', 'false');
    }
    // Filters affect visibility only. Validation, retry and delivery always use the complete plan.
    function filterCollection() {
      const list = get('knowledgeCollection'), summary = get('knowledgeFilterSummary');
      const text = query.value.trim().toLowerCase(), pending = attention.getAttribute('aria-pressed') === 'true';
      let visible = 0;
      for (const card of list.querySelectorAll('.knowledge-part')) {
        card.hidden = (pending && card.dataset.needsAttention !== 'true') || !card.dataset.filterText.includes(text);
        if (!card.hidden) visible++;
      }
      list.scrollTop = 0;
      summary.hidden = !pending && !text;
      summary.textContent = visible ? '显示 ' + visible + '/' + recipes.size + ' 份 · 筛选不影响核对与导出范围' : '没有匹配的手册，请调整筛选条件。';
    }
    query.addEventListener('input', filterCollection);
    attention.addEventListener('click', () => {
      attention.setAttribute('aria-pressed', String(attention.getAttribute('aria-pressed') !== 'true'));
      filterCollection();
    });
    function renderCollection() {
      let pending = 0;
      const cards = new Map();
      const list = get('knowledgeCollection'); list.replaceChildren();
      get('knowledgeCount').textContent = parts.size + '/' + recipes.size + ' 份已核对';
      if (!recipes.size) { const p = document.createElement('p'); p.className = 'knowledge-empty'; p.textContent = '从左侧选择功能手册，加入本次发布。\n切换文档库后，可以继续加入其它仓库的手册。'; list.append(p); }
      for (const [key, recipe] of recipes) {
        const raw = parts.get(key), part = raw && root.DitaKnowledgeMetadata.applyMetadata(raw, recipe);
        const card = document.createElement('article'), title = document.createElement('strong'), source = document.createElement('small'), details = document.createElement('p'), actions = document.createElement('div');
        card.className = 'knowledge-part'; card.dataset.sourceState = sourceStates.get(key)?.state || (part ? 'success' : 'pending'); title.textContent = recipe.title;
        card.dataset.filterText = [recipe.title, recipe.repository, recipe.branch, recipe.path, recipe.module].join(' ').toLowerCase();
        const needsAttention = !part || part.staleMetadata.length > 0;
        card.dataset.needsAttention = String(needsAttention);
        if (needsAttention) pending++;
        source.textContent = recipe.repository + (recipe.branch ? ' @ ' + recipe.branch : '') + ' · ' + recipe.path;
        details.textContent = (part ? '已核对 · ' + part.entries.length + ' 章节 · ' + part.report.included + ' 注脚' : '待重新核对来源') + ' · ' + (recipe.version || '未填文档版本') + ' · ' + (recipe.mode === 'other' ? '通用' : recipe.mode) + ' / ' + (recipe.module || recipe.title);
        const policy = document.createElement('small'); policy.textContent = (recipe.revision ? '' : '来源：已保存文件；') + '正文：' + (recipe.filterPath || '不过滤') + '；注脚：' + (recipe.prefixes ? '明确型号前缀筛选' : '独立规则') + (part ? '；核对于 ' + new Date(part.capturedAt).toLocaleString('zh-CN', { hour12: false }) : '');
        if (part?.staleMetadata.length) details.textContent += ' · 检索属性已过期，需核对';
        if (part?.report.unmarked) details.textContent += ' · ' + part.report.unmarked + ' 条未标适用范围（按交付策略保留）';
        if (part?.report.oxygenRevisions) details.textContent += ' · 含 ' + part.report.oxygenRevisions + ' 处 Oxygen 修订，请核对发布内容';
        function action(label, handler) { const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.addEventListener('click', handler); actions.append(button); }
        action(part ? '重新核对' : '核对来源', () => batch([key]));
        action('编辑来源', () => sources.show(recipe));
        if (recipe.repositoryRoot !== A.state.root || (!recipe.revision && recipe.branch !== (A.state.currentBranch || ''))) action('关联当前库', () => {
          const next = sourceKey(A.state.root, recipe.path);
          if (next !== key && recipes.has(next)) { error('当前库已有相同入口，请先移除重复项再关联。'); return; }
          recipes.delete(key); parts.delete(key); sourceStates.delete(key);
          recipes.set(next, { ...recipe, repositoryRoot: A.state.root, repository: A.state.root.split(/[\\/]/).filter(Boolean).pop(), branch: A.state.currentBranch || '' });
          preferences.delete(workspaceKey()); invalidate(); renderCollection(); void refreshSources(); status('来源已关联当前文档库，请核对路径和过滤条件后重新加入。');
        });
        if (part) action('检索属性', () => metadata.show(key, raw, recipe));
        action('移除', () => { parts.delete(key); recipes.delete(key); sourceStates.delete(key); if (!recipes.size) chosenModel = ''; invalidate(); renderCollection(); });
        const progress = document.createElement('p'); progress.className = 'knowledge-source-state'; progress.textContent = sourceStates.get(key)?.message || '';
        const disclosure = document.createElement('details'), summary = document.createElement('summary');
        disclosure.className = 'knowledge-source-policy';
        summary.textContent = recipe.revision ? '已锁定 Git 版本：' + recipe.revision + ' · 查看过滤条件' : '查看来源与过滤条件';
        disclosure.append(summary, policy);
        card.append(title, source, details, progress, disclosure);
        cards.set(key, { card, progress });
        renderNoteIssues(card, sourceStates.get(key)?.noteIssues, recipe, related => batch([key, ...related]));
        actions.className = 'knowledge-part-actions'; card.append(actions); list.append(card);
      }
      get('knowledgeCollectionTools').hidden = recipes.size < 2;
      if (recipes.size < 2) resetCollectionFilter();
      attention.textContent = '只看待处理 ' + pending;
      attention.disabled = pending === 0;
      if (!pending) attention.setAttribute('aria-pressed', 'false');
      filterCollection();
      controls();
      return cards;
    }
    function quickFields(pref) {
      get('knowledgeVersion').value = pref.version || ''; get('knowledgePrefixes').checked = !!pref.prefixes;
      get('knowledgeMode').value = pref.mode || 'other'; get('knowledgeModule').value = pref.module || '';
    }
    function quickFilter(path = '') {
      const select = get('knowledgeFilter');
      for (const option of [...select.options]) if (option.disabled) option.remove();
      filterFailed = ![...select.options].some(option => option.value === path);
      if (filterFailed) {
        const missing = new Option('原条件文件不存在 · ' + path, path); missing.disabled = true; select.add(missing);
        error('原方案条件文件不存在：' + path + '。请明确选择新条件后再加入。');
      }
      select.value = path;
    }
    function onQuickSelection() {
      const checked = get('knowledgeSources').querySelectorAll('input:checked');
      const recipe = checked.length === 1 && recipes.get(sourceKey(A.state.root, checked[0].value));
      if (recipe && !recipe.revision && recipe.branch === (A.state.currentBranch || '') && get('knowledgeFilter').options.length && !loading) {
        error(''); quickFields(recipe); quickFilter(recipe.filterPath); controls();
      }
      remember();
    }
    function sourceChoices(pref) {
      const list = get('knowledgeSources'); list.replaceChildren();
      get('knowledgeRepository').textContent = A.state.root.split(/[\\/]/).filter(Boolean).pop() || '当前文档库';
      const paths = [...A.state.maps].map(map => ({ path: map.path, title: map.title || map.name || map.path }));
      if (A.state.activePath && !paths.some(item => item.path === A.state.activePath) && !/\.ditamap$/i.test(A.state.activePath)) paths.unshift({ path: A.state.activePath, title: '当前主题' });
      for (const recipe of recipes.values()) if (recipe.repositoryRoot === A.state.root && recipe.branch === (A.state.currentBranch || '') && !paths.some(item => item.path === recipe.path)) paths.push({ path: recipe.path, title: recipe.title });
      for (const entry of paths) {
        const label = document.createElement('label'), input = document.createElement('input'), text = document.createElement('span'), small = document.createElement('small');
        input.type = 'checkbox'; input.value = entry.path; input.checked = pref.paths ? pref.paths.includes(entry.path) : entry.path === A.manual.scopePath();
        input.addEventListener('change', onQuickSelection); text.textContent = entry.title; small.textContent = entry.path; text.append(small); label.append(input, text); list.append(label);
      }
      if (!paths.length) list.textContent = '请先加载文档库或打开一个主题。';
    }
    async function refreshSources() {
      const task = operations.begin('sources'); preferenceKey = workspaceKey();
      const local = [...recipes.values()].filter(item => !item.revision && item.repositoryRoot === A.state.root && item.branch === (A.state.currentBranch || ''));
      const recipe = local[0];
      const pref = preferences.get(preferenceKey) || (recipe ? { ...recipe, paths: local.filter(item => sameQuickSettings(item, recipe)).map(item => item.path) } : {});
      sourceChoices(pref); quickFields(pref);
      get('knowledgeFilter').replaceChildren(new Option('正在加载条件文件…', '')); loading = true; filtersReady = false; filterFailed = false; controls();
      const current = () => task.current() && get('knowledgeDialog').open;
      try {
        const filters = await A.manual.listFilters(); if (!current()) return;
        get('knowledgeFilter').replaceChildren(new Option('不过滤正文', ''));
        for (const path of filters.files) get('knowledgeFilter').add(new Option((filters.descriptions?.[path] || '条件文件') + ' · ' + path, path));
        quickFilter(pref.filterPath); loading = false; filtersReady = true; controls();
      } catch (cause) { if (current()) { get('knowledgeFilter').replaceChildren(); error('条件文件读取失败，暂不能加入手册：' + cause.message); loading = false; filterFailed = true; controls(); } }
      finally { task.finish(); }
    }
    async function show() {
      if (operations.busy) return;
      error(''); plans.show(); if (!get('knowledgeTitle').value) get('knowledgeTitle').value = '模组开发者知识库';
      const models = new Set([...(A.project.value?.models || []), chosenModel].filter(Boolean));
      get('knowledgeModels').replaceChildren(...[...models].map(value => new Option(value, value)));
      get('knowledgeDialog').showModal(); renderCollection(); await refreshSources();
    }
    function cancel() {
      remember(); operations.cancel(); publisher.dispose(); compiled = null;
      for (const [key, value] of sourceStates) {
        if (!parts.has(key) && value.state !== 'error') sourceStates.set(key, { state: 'pending', message: '已取消，需重新核对' });
      }
      loading = false; get('knowledgePublishProgress').hidden = true; controls();
    }
    async function add() {
      if (operations.busy || loading || filterFailed) return;
      get('knowledgeQuickIssues').replaceChildren();
      const model = get('knowledgeModel').value.trim(), version = get('knowledgeVersion').value.trim();
      const paths = [...get('knowledgeSources').querySelectorAll('input:checked')].map(input => input.value);
      if (!validModel(model)) { error('请填写具体型号，例如 ML307G。'); return; }
      if (!paths.length) { error('请至少选择一份手册。'); return; }
      const existing = paths.map(path => recipes.get(sourceKey(A.state.root, path))).filter(Boolean);
      if (existing.some(recipe => recipe.revision)) { error('此入口已指定 Git 版本，请通过卡片“编辑来源”更改读取方式，或直接重新核对指定版本。'); return; }
      if (existing.some(recipe => recipe.branch !== (A.state.currentBranch || ''))) { error('此入口已绑定其它分支，请通过卡片“编辑来源”确认分支后再加入。'); return; }
      if (existing.some(recipe => !sameQuickSettings(recipe, existing[0]))) { error('所选手册的发布设置不同，请点“核对全部来源”保留各自的条件和版本，或逐份修改。'); return; }
      if (version.length > 80) { error('文档版本请限制在 80 字以内。'); return; }
      if (chosenModel && model !== chosenModel) { error('本发布集合已固定为 ' + chosenModel + '，请清空后更换型号。'); return; }
      remember(); const settings = { ...preferences.get(workspaceKey()), model, version }, repositoryRoot = A.state.root, branch = A.state.currentBranch || '';
      const task = operations.begin('checking');
      controls(); error('');
      let checkingPath;
      try {
        const staged = [];
        for (const [index, path] of paths.entries()) {
          checkingPath = path;
          status('正在检查并加入 ' + (index + 1) + '/' + paths.length + ' · ' + path);
          staged.push({ ...(await capture.collect(path, { ...settings, previous: recipes.get(sourceKey(repositoryRoot, path))?.previous }, task.signal)), path });
          if (!task.current()) return;
        }
        if (staged.some(item => !item.current())) throw Error('源内容已变化，请重新加入本批手册。');
        if (new Set([...recipes.keys(), ...paths.map(path => sourceKey(repositoryRoot, path))]).size > 30) throw Error('本版最多组合 30 份手册。');
        for (const { part, path } of staged) {
          const key = sourceKey(repositoryRoot, path), old = recipes.get(key);
          recipes.set(key, { repositoryRoot, branch, repository: part.source.repository, path, title: part.title, version, filterPath: settings.filterPath, prefixes: settings.prefixes,
            mode: settings.mode, module: settings.module, overrides: old?.overrides || {}, previous: { path, manualId: part.id, htmlSha256: part.htmlSha256, capturedAt: part.capturedAt } });
          parts.set(key, part); sourceStates.delete(key);
        }
        chosenModel = model; invalidate(); renderCollection(); status('已加入 ' + staged.length + ' 份手册快照，可预览或继续添加。');
      } catch (cause) {
        if (!task.current()) return;
        const issues = await root.DitaManualDomain.describeNoteIssues(cause.issues, root.DitaBrowserFiles.sha256);
        if (!task.current()) return;
        error(cause.message); status('加入未完成，已添加的其它手册仍保留。');
        renderNoteIssues(get('knowledgeQuickIssues'), issues, { repositoryRoot, branch, path: checkingPath, filterPath: settings.filterPath }, () => add());
      }
      finally { if (task.finish()) controls(); }
    }
    async function batch(keys = [...recipes.keys()]) {
      if (operations.busy || !keys.length) return;
      if (loading) { status('来源列表正在读取，请稍后核对。'); return; }
      const task = operations.begin('checking'), staged = new Map();
      error(''); invalidate();
      for (const key of keys) { parts.delete(key); sourceStates.set(key, { state: 'pending', message: '等待核对' }); }
      const cards = renderCollection();
      function progress(key, state, message, noteIssues) {
        sourceStates.set(key, { state, message, noteIssues });
        const item = cards.get(key);
        item.card.dataset.sourceState = state;
        item.progress.textContent = message;
      }
      const { forEachSource } = root.DitaKnowledgeOperations;
      try {
        await forEachSource(keys, task.current, async (key, index) => {
          const recipe = recipes.get(key);
          progress(key, 'running', '正在读取与检查来源…');
          status('正在核对 ' + (index + 1) + '/' + keys.length + ' · ' + recipe.repository + ' / ' + recipe.title);
          try {
            const result = await batchCapture.collect(recipe, chosenModel, task.signal);
            if (!task.current()) return;
            staged.set(key, result);
            progress(key, 'success', '内容检查通过，等待整批来源复核');
          } catch (cause) {
            if (task.current()) progress(key, 'error', cause.message, cause.noteIssues);
          }
        });
        if (!task.current()) return;
        const captured = keys.filter(key => staged.has(key));
        if (captured.length) status('正在复核 ' + captured.length + ' 份手册的来源版本…');
        await forEachSource(captured, task.current, async key => {
          try { await staged.get(key).verify(); }
          catch (cause) {
            if (!task.current()) return;
            progress(key, 'error', cause.message);
            staged.delete(key);
          }
        });
        if (!task.current()) return;
        // Commit in plan order even when captures and verifications finish out of order.
        for (const key of captured) {
          const result = staged.get(key);
          if (!result) continue;
          if (!result.current()) {
            sourceStates.set(key, { state: 'error', message: '编辑内容已变化，请保存后重新核对' });
            staged.delete(key); continue;
          }
          const { part } = result;
          parts.set(key, part); const recipe = recipes.get(key); recipes.set(key, { ...recipe, title: part.title, previous: { path: recipe.path, manualId: part.id, htmlSha256: part.htmlSha256, capturedAt: part.capturedAt } });
          sourceStates.set(key, { state: 'success', message: '已核对 · ' + (part.source.commit?.slice(0, 8) || '无提交信息') + (part.source.dirty ? ' · 含已保存但未提交内容' : '') });
        }
        const failures = keys.length - staged.size;
        status('核对完成：' + staged.size + '/' + keys.length + ' 份通过' + (failures ? '，' + failures + ' 份需处理，可编辑来源后重试未完成项。' : '。所有来源就绪后，可预览并统一导出。'));
      } finally { if (task.finish()) { invalidate(); renderCollection(); } }
    }
    function showProgress(value) {
      const labels = { validate: '检查发布内容', index: '建立检索索引', render: '生成阅读页面', capacity: '核对交付大小',
        estimate: '核算语义片段', vectors: '生成离线语义索引', verify: '校验发布内容', archive: '打包离线文件' };
      get('knowledgePublishProgress').hidden = false;
      get('knowledgePublishPhase').textContent = labels[value.stage] || '正在准备发布';
      const bar = get('knowledgePublishBar');
      if (value.total && Number.isFinite(value.done)) { bar.max = value.total; bar.value = value.done; }
      else bar.removeAttribute('value');
      const detail = value.manual ? value.manual + ' · ' + value.position + '/' + value.totalManuals + ' 份手册' : value.total ? value.done + '/' + value.total : '';
      get('knowledgePublishDetail').textContent = detail;
      if (Number.isFinite(value.bytes)) get('knowledgeCapacity').textContent = '压缩前核算 ' + (value.bytes / 1048576).toFixed(2) + ' MiB / 上限 64 MiB';
      const vectors = value.stage === 'vectors';
      if (operations.setVectorStage(vectors)) controls();
      if (vectors && Number.isFinite(value.reusedManuals)) get('knowledgeVectorStatus').textContent = '向量：复用 ' + value.reusedManuals + ' 份，重新生成 ' + value.rebuiltManuals + ' 份';
      status((labels[value.stage] || '正在准备发布') + (detail ? ' · ' + detail : '') + '…');
    }
    async function build(options) {
      if (!compiled) {
        const manuals = readyParts(); if (!manuals.length || manuals.some(part => !part)) throw Error('请先重新核对所有手册来源');
        const prepared = await publisher.prepare({ mergeFrontMatter: get('knowledgeMergeFront').checked, title: get('knowledgeTitle').value, model: chosenModel, sdkVersion: get('knowledgeSdk').value, manuals }, options);
        if (!options.signal.aborted) compiled = prepared;
      }
      return compiled;
    }
    async function publish(previewOnly) {
      if (operations.busy) return;
      const task = operations.begin('publishing'), semantic = !previewOnly && get('knowledgeSemantic').checked;
      controls();
      const current = task.current;
      const options = { signal: task.signal, onProgress: value => { if (current()) showProgress(value); } };
      showProgress({ stage: 'validate' });
      try {
        error(''); await build(options); if (!current()) return;
        if (previewOnly) {
          const output = await publisher.preview(options); if (!current()) return;
          // Navigate the frame after its dialog is visible. Replacing srcdoc
          // while the reopened dialog is hidden can leave Chromium unpainted.
          get('knowledgePreviewDialog').showModal(); get('knowledgePreviewFrame').srcdoc = output.html;
          status('阅读页面已准备好，预览和导出使用同一份发布内容。');
        } else {
          const output = await publisher.download({ semantic, compact: semantic && get('knowledgeCompact').checked, force: get('knowledgeRebuild').checked, token: task.workspace }, options);
          if (!current()) return;
          lastManifest = output.manifest;
          if (semantic) {
            get('knowledgeVectorStatus').textContent = '向量：复用 ' + output.stats.reusedManuals + ' 份，重新生成 ' + output.stats.rebuiltManuals + ' 份 · ' + output.stats.totalChunks + ' 个片段' + (output.manifest.semantic?.vectorEncoding === 'int8' ? ' · Int8' : '') + (output.warnings.length ? '。' + output.warnings.join(' ') : '');
            get('knowledgeRebuild').checked = false;
          }
          get('knowledgeCapacity').textContent = '离线包 ' + (output.zip.size / 1048576).toFixed(2) + ' MiB / 上限 64 MiB';
          A.downloadText(output.zip, output.filename, 'application/zip');
          status('已发起下载：' + output.filename + (semantic ? '；已附带离线语义索引。双击 HTML 可关键词检索，启动 blink-reader.cmd 后可网页语义检索。详见 README.txt。' : '；解压后打开 docs/index.html。'));
          A.setStatus('离线知识库已生成：' + output.filename);
        }
      } catch (cause) {
        if (current()) { publisher.dispose(); compiled = null; if (cause.name !== 'AbortError') error(cause.message); }
      } finally {
        if (task.finish()) { get('knowledgePublishProgress').hidden = true; controls(); }
      }
    }
    const preview = () => publish(true), download = () => publish(false);
    get('knowledgeMergeFront').addEventListener('change', () => { invalidate(); summarize(); });
    get('knowledgeModel').addEventListener('input', summarize);
    get('knowledgeCompact').addEventListener('change', summarize);
    get('knowledgeSemantic').addEventListener('change', controls);
    get('knowledgeBulkOpen').addEventListener('click', () => {
      const model = chosenModel || get('knowledgeModel').value.trim();
      if (!validModel(model)) { error('请先填写具体交付型号'); get('knowledgeModel').focus(); return; }
      error(''); bulk.show(model);
    });
    get('knowledgeSourcesAdd').addEventListener('click', () => sources.show());
    get('knowledgeBatchCheck').addEventListener('click', () => batch());
    get('knowledgeBatchRetry').addEventListener('click', () => batch([...recipes.keys()].filter(key => !parts.has(key))));
    get('knowledgeBatchCancel').addEventListener('click', () => { const vectors = operations.phase === 'vectors', wasPublishing = operations.phase === 'publishing'; cancel(); renderCollection(); if (vectors) get('knowledgeVectorStatus').textContent = '向量生成已取消，可重新导出。'; status(vectors ? '已取消向量生成，手册来源仍可用于重新导出。' : wasPublishing ? '已取消发布，手册来源仍可用于重新导出。' : '已取消核对，未完成来源需重新核对后发布。'); });
    get('knowledgeAdd').addEventListener('click', add);
    get('knowledgeClose').addEventListener('click', () => { cancel(); get('knowledgeDialog').close(); }); get('knowledgeDialog').addEventListener('cancel', cancel);
    get('knowledgeChunkPreview').addEventListener('click', () => chunkPreview.show());
    get('knowledgePreview').addEventListener('click', preview); get('knowledgeDownload').addEventListener('click', download);
    get('knowledgePreviewClose').addEventListener('click', () => get('knowledgePreviewDialog').close());
    get('knowledgePreviewDialog').addEventListener('close', () => { if (!get('knowledgePreviewDialog').open) get('knowledgePreviewFrame').srcdoc = ''; });
    get('knowledgeClear').addEventListener('click', () => { parts.clear(); recipes.clear(); sourceStates.clear(); chosenModel = ''; invalidate(); renderCollection(); status('发布集合已清空。'); });
    for (const id of ['knowledgeTitle', 'knowledgeSdk']) get(id).addEventListener('input', invalidate);
    for (const id of ['knowledgeVersion', 'knowledgePrefixes', 'knowledgeMode', 'knowledgeModule']) get(id).addEventListener('change', remember);
    get('knowledgeFilter').addEventListener('change', () => { if (operations.busy || loading || !get('knowledgeFilter').options.length || get('knowledgeFilter').selectedOptions[0]?.disabled) return; filterFailed = false; remember(); controls(); error(''); });
    A.events.on('note-rules:changed', () => {
      let changed = false;
      for (const [key, recipe] of recipes) {
        if (recipe.revision || recipe.repositoryRoot !== A.state.root || recipe.branch !== (A.state.currentBranch || '') || !parts.delete(key)) continue;
        sourceStates.set(key, { state: 'pending', message: '注脚规则已更新，需重新核对' });
        changed = true;
      }
      if (changed) { invalidate(); renderCollection(); }
    });
    A.events.on('workspace:willChange', () => { get('knowledgeQuickIssues').replaceChildren(); cancel(); chunkPreview.close(); get('knowledgeMetadataDialog').close(); get('knowledgePreviewDialog').close(); get('knowledgeDialog').close(); });
    return { show, get lastManifest() { return lastManifest; } };
  }
  root.DitaKnowledge = { createController };
})(window);
