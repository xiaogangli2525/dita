'use strict';
(function (root) {
  /** @param {import('../contracts').ExportPorts} A */
  function createExportController(A, { loadImageBytes, createView = () => root.DitaDeliveryView.createView() } = {}) {
    let exporting = false, previewUrl = '', lastDeliveryRecord = null, lastExportReport = null;
    function releaseExportPreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
    root.addEventListener('beforeunload', releaseExportPreview);
    async function readImage(path, signal) {
      const response = await A.api.request('/api/asset?path=' + encodeURIComponent(path), { signal });
      if (!response.ok) throw new Error(`图片加载失败：${path}`);
      return response.blob();
    }
    async function sameImage(expected, actual) {
      if (expected.size !== actual.size || expected.type !== actual.type) return false;
      const [before, after] = await Promise.all([expected.arrayBuffer(), actual.arrayBuffer()]);
      const bytes = new Uint8Array(after);
      return new Uint8Array(before).every((byte, index) => byte === bytes[index]);
    }
    async function browserLoadImageBytes(path, signal, images) {
      const blob = await readImage(path, signal);
      images.set(path, blob);
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(`图片读取失败：${path}`));
        reader.readAsDataURL(blob);
      });
      const image = new Image(); image.src = data;
      let timer;
      try { await Promise.race([image.decode(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('图片解码超时：' + path)), 10000); })]); }
      finally { clearTimeout(timer); }
      if (signal?.aborted) throw new Error('已取消');
      return data;
    }

    const get = id => document.getElementById(id);
    let deliveryView;
    const view = () => deliveryView || (deliveryView = createView());
    let configuration = null, configuring = false, compiled = null, operation = 0, abortController = null;
    let filterGeneration = 0;
    const selectedFilters = new Map();
    const prefixChoices = new Map();
    const modelChoices = new Map();
    let configuringScope = '', configuringWorkspace = '';
    const choiceKey = () => configuringWorkspace + '\n' + configuringScope;
    const service = () => A.manual;
    const nativePdf = () => A.state.capabilities?.pdf === true;
    const templates = root.DitaDeliveryTemplates?.createController({ api: A.api, changed: () => { compiled = null; view().invalidate(); } });
    function formatHint() {
      const format = get('exportFormat').value;
      templates?.format(format);
      get('exportFormatHint').textContent = format === 'docx' ? '导出可编辑的 Word 文档，目录包含章节链接和页码字段；首次打开请在 Word/WPS 中更新整个目录。注脚统一附在文末；预览仅供内容核对，最终分页由 Word 决定。' : format === 'pdf' ? nativePdf() ? '生成可搜索文字的 PDF，注脚附在文末。' : '此在线演示将打开打印内容预览。点击预览上方“打印 / 另存 PDF”，在打印窗口选择“另存为 PDF”。打印不写入交付记录。' : format === 'md' ? '适合文字和简单表格。含合并单元格的手册无法无损转为 Markdown，请选择 HTML、Word 或 PDF；发布前检查会明确列出不支持的位置。' : '';
      const option = get('exportFormat').querySelector('option[value="pdf"]'); if (option) option.textContent = nativePdf() ? 'PDF' : 'PDF（打印另存）';
      const button = get('modelExportForm').querySelector('[value="download"]'); if (button) button.textContent = format === 'pdf' && !nativePdf() ? '打开打印预览' : '导出文件';
    }
    function issue(error, snapshot) {
      if (error.issues) return error.issues.map(item => ({ ...item, severity: 'error' }));
      const path = snapshot ? [...snapshot.files.keys(), snapshot.path].find(path => error.message.startsWith(path + '：')) : '';
      return [{ path: path || '', severity: 'error', message: error.message }];
    }
    function openRules(note) {
      const snapshot = configuration?.snapshot;
      if (!snapshot || !service().current(snapshot)) {
        get('modelExportError').textContent = '内容已变化，请重新打开交付设置。'; return;
      }
      const model = get('exportModel').value;
      modelChoices.set(choiceKey(), model);
      get('modelExportDialog').close();
      void A.noteRules.show(note, {
        scope: snapshot.path, model,
        onClose: () => { if (snapshot.workspace === A.api.token) void openModelExport({ scope: snapshot.path, recheck: true }); }
      });
    }
    function showIssues(issues) {
      const list = get('deliveryChecks'); if (!list) return;
      const workspace = A.api.token;
      list.replaceChildren();
      const notes = issues.filter(item => item.note);
      const count = get('deliveryNoteIssueCount');
      count.hidden = !notes.length;
      count.textContent = notes.length ? (get('exportModel').value || '当前交付') + ' · ' + notes.length + ' 条注脚需核对' : '';
      get('deliveryEnablePrefix').hidden = !issues.some(item => item.kind === 'prefix');
      for (const item of issues) {
        const row = document.createElement('li'); row.className = 'check-' + item.severity;
        if (item.note) {
          const note = item.note, title = document.createElement('strong'), excerpt = document.createElement('p'), location = document.createElement('small');
          const text = note.text.replace(/\s+/g, ' ').trim();
          title.textContent = ({ prefix: '可按型号前缀筛选', 'model-scope': '需逐段确认型号', 'stale-rule': '独立规则已过期' })[item.kind];
          excerpt.textContent = text.length > 150 ? text.slice(0, 150) + '…' : text || '（空注脚）';
          location.textContent = note.path + ' · 第 ' + note.source.slice(0, note.start).split('\n').length + ' 行';
          const reason = document.createElement('p'); reason.textContent = item.message;
          const actions = document.createElement('div'); actions.className = 'delivery-note-actions';
          const locate = document.createElement('button'); locate.type = 'button'; locate.textContent = '定位原文';
          locate.addEventListener('click', async () => {
            get('modelExportDialog').close();
            try { await A.bodyNavigation.node(note.path, note.xmlPath, note.source); }
            catch {
              try {
                if (A.state.filesMap.get(note.path)?.current !== note.source) throw Error('注脚原文已变化，请重新检查交付。');
                await A.navigateToSource(note.path, note.start, note.end, note.before);
              } catch (error) { A.setStatus(error.message, true); }
            }
          });
          actions.append(locate);
          if (A.noteRules && configuration?.snapshot.noteRules?.supported !== false) {
            const rules = document.createElement('button'); rules.type = 'button'; rules.textContent = '核对这条注脚';
            rules.addEventListener('click', () => openRules(note)); actions.append(rules);
          }
          row.classList.add('delivery-note-issue'); row.append(title, excerpt, location, reason, actions);
        } else {
          row.append(document.createTextNode((item.severity === 'error' ? '需处理：' : '提醒：') + item.message));
        }
        if (!item.note && item.path && /\.(dita|xml|ditamap)$/i.test(item.path)) {
          const location = item.location;
          const button = document.createElement('button'); button.type = 'button';
          if (location) {
            const line = location.source.slice(0, location.start).split(/\r\n?|\n/).length;
            button.textContent = '定位原文 · ' + item.path + ' · 第 ' + line + ' 行';
          } else button.textContent = item.path;
          button.addEventListener('click', async () => {
            get('modelExportDialog').close();
            try {
              if (workspace !== A.api.token) throw Error('工作区已切换，请重新检查交付');
              await A.navigateToSource(item.path, location?.start, location?.end, undefined, location?.source);
            } catch (error) { A.setStatus(error.message, true); }
          });
          row.append(button);
        }
        list.append(row);
      }
    }
    function summary() {
      if (!configuration) return;
      compiled = null; view().invalidate();
      try {
        get('exportPrefixNotes').disabled=!get('exportModel').value;
        const data = service().prepare(configuration.snapshot, get('exportModel').value, true, {prefixes:get('exportPrefixNotes').checked});
        get('modelExportSummary').textContent = `包含 ${data.report.included} 条注脚；排除 ${data.report.excluded} 条；保留 ${data.report.unmarked} 条待确认注脚。` + (data.report.unused ? ` ${data.report.unused} 条未引用定义不输出。` : '') + (configuration.snapshot.filter ? ` 正文条件排除 ${data.report.filteredElements} 处内容。` : '') + (get('exportModel').value && data.report.unmarked ? ' 其余未设置范围的说明继续保留，请核对是否通用。' : '');
        if (data.report.filteredMapBranches) get('modelExportSummary').textContent += ` 已按型号排除 ${data.report.filteredMapBranches} 处 Map 分支。`;
        const blocking = (data.noteReview || []).map(item => ({ ...item, severity: 'error' }));
        const warnings = blocking.length ? [] : data.notes.filter(note => note.unmarked).map(note => ({ path: note.origin.path, severity: 'warning', message: '注脚尚未确认适用范围，将保留在交付中' }));
        if (data.report.ruleApplied) get('modelExportSummary').textContent += ` 已应用 ${data.report.ruleApplied} 条独立规则，筛除 ${data.report.ruleFilteredParts} 个片段（原始 DITA 不变）。`;
        if(data.report.prefixApplied)get('modelExportSummary').textContent+=` 已按明确型号前缀处理 ${data.report.prefixApplied} 条注脚，筛除 ${data.report.prefixExcluded} 个片段。请预览核对。`;
        const prefixCount = blocking.filter(item => item.kind === 'prefix').length;
        const manualCount = blocking.filter(item => item.kind === 'model-scope').length;
        if (prefixCount) get('modelExportSummary').textContent += ` ${prefixCount} 条注脚可按明确型号前缀筛选。`;
        if (manualCount) get('modelExportSummary').textContent += ` ${manualCount} 条注脚需逐段确认型号。`;
        if (configuration.snapshot.noteRules?.supported === false) warnings.unshift({path:'',severity:'warning',message:'当前服务不支持独立注脚规则，未应用片段筛选。'});
        if (configuration.source.warning) warnings.unshift({ path: '', severity: 'warning', message: configuration.source.warning });
        for (const [path, file] of configuration.snapshot.files) if (/oxy_(insert|delete|comment)/.test(file.current)) warnings.push({ path, severity: 'warning', message: '含 Oxygen 修订或批注，请检查是否适合交付' });
        showIssues([...blocking, ...warnings]); get('modelExportError').textContent = '';
      } catch (error) { view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = error.message; showIssues(issue(error, configuration.snapshot)); }
    }
    async function provenance(signal) {
      try {
        const response = await A.api.request('/api/provenance', { signal });
        if (!response.ok) throw new Error('来源服务不可用');
        return await response.json();
      } catch (error) {
        console.warn('交付来源信息读取失败：', error.name);
        return { commit: null, branch: null, dirty: null, warning: '来源信息读取失败，本次交付无法核对 Git 版本' };
      }
    }
    function useSnapshot(snapshot, source, selectedModel) {
      const models = [...new Set(([...(snapshot.project.models || []), ...service().listModels(snapshot)]).filter(root.DitaModelDiscovery.isModel))].sort();
      get('exportModel').replaceChildren(new Option('全部型号', ''));
      models.forEach(model => get('exportModel').add(new Option(model, model)));
      if (models.includes(selectedModel)) get('exportModel').value = selectedModel;
      configuration = { snapshot, source }; formatHint();
      get('exportFilterHint').textContent = snapshot.filter ? (root.DitaProfiling.compile(snapshot.filter.current).summary || snapshot.filter.path) + '。与所选型号同时生效。' : '选择型号会筛选标有适用型号的目录分支和注脚。DITAVAL 可进一步筛选 Topic 内的正文、图片和注脚。';
      get('exportModel').disabled = false; get('exportFilter').disabled = false;get('exportReviewRules').disabled=false;
      get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = false; });
      get('modelExportScope').textContent = snapshot.map.title + ' · ' + snapshot.path;
      get('deliverySource').textContent = `${snapshot.files.size} 个正文／依赖文件 · ${service().saveCandidates(snapshot).length} 个未保存` + (source.commit ? ` · Git ${source.commit.slice(0, 8)}${source.dirty ? '（含未提交修改）' : ''}` : ' · 未取得 Git 版本');
      summary();
    }
    async function openModelExport({ scope, recheck = false } = {}) {
      if (configuring || exporting) return;
      configuring = true; configuration = null; compiled = null; view().invalidate();
      get('exportModel').replaceChildren(new Option('正在读取…', ''));
      get('exportModel').disabled = true;
      get('exportScope').disabled = true;
      get('exportPrefixNotes').disabled=true;get('exportReviewRules').disabled=true;
      get('exportFilter').replaceChildren(new Option('正在读取…', '')); get('exportFilter').disabled = true;
      get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = true; });
      get('modelExportError').textContent = ''; get('modelExportSummary').textContent = '正在读取手册及依赖…';
      get('modelExportScope').textContent = ''; showIssues([]); if (!get('modelExportDialog').open) get('modelExportDialog').showModal();
      const generation = ++operation;
      let selectedModel = '', filtersLoaded = false;
      try {
        scope ||= service().scopePath();
        const paths = [...new Set([scope, A.state.activePath, A.state.selectedMap].filter(Boolean))];
        get('exportScope').replaceChildren(...paths.map(path => new Option((/\.ditamap$/i.test(path) ? '整本功能手册' : '单篇主题') + ' · ' + path, path)));
        get('exportScope').value = scope;
        const workspace = A.api.token;
        configuringScope = scope; configuringWorkspace = workspace;
        get('exportPrefixNotes').checked=prefixChoices.get(workspace+'\n'+scope)||false;
        const filters = await service().listFilters();
        if (generation !== operation || workspace !== A.api.token || !get('modelExportDialog').open) return;
        get('exportFilter').replaceChildren(new Option('不使用条件文件（DITAVAL）', ''));
        filters.files.forEach(path => get('exportFilter').add(new Option((filters.descriptions?.[path]||'条件文件')+' · '+path, path)));
        const selectedFilter = selectedFilters.get(workspace + '\n' + scope) || '';
        get('exportFilter').value = filters.files.includes(selectedFilter) ? selectedFilter : '';
        filtersLoaded = true;
        get('exportFilterHint').textContent = filters.truncated ? '文件列表过长，仅显示部分 DITAVAL。请缩小文档库范围后重试。' : filters.files.length ? '按所选 DITAVAL 过滤正文、图片和注脚；源文档保持不变。' : '文档库中未找到 DITAVAL；当前保留全部正文。';
        const snapshot = await service().capture(scope, { filterPath: get('exportFilter').value, deferMissingTopics: true }), source = await provenance();
        if (generation !== operation || !get('modelExportDialog').open) return;
        await templates?.load({ root: snapshot.root, branch: snapshot.branch, path: snapshot.path, title: snapshot.map.title });
        if (generation !== operation || !get('modelExportDialog').open) return;
        if (!service().current(snapshot)) throw new Error('内容已变化，请重新打开交付设置');
        selectedModel = modelChoices.get(choiceKey()) ?? get('footnoteModel')?.value ?? '';
        useSnapshot(snapshot, source, selectedModel);
      } catch (error) { if (generation === operation) { view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = error.message; showIssues(issue(error)); } }
      finally { if (generation === operation) { configuring = false; get('exportScope').disabled = false; get('exportFilter').disabled = !filtersLoaded; } }
      if (recheck && configuration && generation === operation && get('modelExportDialog').open) {
        if (get('exportModel').value !== selectedModel) {
          get('modelExportError').textContent = '原选型号已不在当前交付范围，请重新选择型号后检查。';
          return;
        }
        await publish('check');
      }
    }
    async function changeFilter() {
      if (!get('modelExportDialog').open || exporting) return;
      const scope = configuringScope, workspace = A.api.token;
      if (workspace !== configuringWorkspace) { configuration = null; get('modelExportError').textContent = '工作区已切换，请重新打开交付设置'; get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = true; }); return; }
      const filterPath = get('exportFilter').value, generation = ++filterGeneration, operationId = ++operation;
      const selectedModel = get('exportModel').value;
      configuration = null; compiled = null; configuring = true; view().invalidate();
      get('exportModel').disabled=true;get('exportPrefixNotes').disabled=true;get('exportReviewRules').disabled=true;
      get('exportScope').disabled = true;
      get('modelExportSummary').textContent = '正在应用条件过滤…'; get('modelExportError').textContent = ''; showIssues([]);
      get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = true; });
      try {
        const snapshot = await service().capture(scope, { filterPath, deferMissingTopics: true }), source = await provenance();
        if (generation !== filterGeneration || operationId !== operation || workspace !== A.api.token || !get('modelExportDialog').open) return;
        if (!service().current(snapshot)) throw new Error('内容已变化，请重新打开交付设置');
        useSnapshot(snapshot, source, selectedModel); selectedFilters.set(workspace + '\n' + scope, filterPath);
      } catch (error) {
        if (generation !== filterGeneration || operationId !== operation) return;
        view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = error.message; showIssues(issue(error));
      } finally {
        if (generation === filterGeneration && operationId === operation) {
          configuring = false;
          get('exportScope').disabled = false;
          get('exportModel').disabled=!configuration;get('exportPrefixNotes').disabled=!configuration||!get('exportModel').value;get('exportReviewRules').disabled=!configuration;
          get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = !configuration; });
        }
      }
    }
    async function convert(snapshot, model, format, version, prefixes=false, publication = null) {
      const images = new Map();
      const publicationData = service().prepare(snapshot, model, true, {prefixes});
      if(model&&publicationData.report.prefixCandidates&&!prefixes) {
        const issues = publicationData.noteReview;
        const message = issues.some(item => item.kind === 'prefix') ?
          '请对可识别的注脚启用“型号：说明”筛选，或核对独立规则后再检查。' :
          '请逐段核对下列注脚的型号范围，并确认独立规则后再检查。';
        throw Object.assign(new Error(message), { issues });
      }
      let output = await (format === 'md' ? A.ditaCore.exportMapToMarkdown : A.ditaCore.exportMapToHtml)({ map: snapshot.map, files: snapshot.files, model, version, title: snapshot.map.title, publicationData, chapterSidebar: format === 'html',
        loadImageBytes: path => (loadImageBytes || browserLoadImageBytes)(path, abortController?.signal, images) });
      let previewHtml;
      if (format === 'pdf' || format === 'docx') {
        if (publication) await root.DitaFeatureLoader.load('pdf');
        previewHtml = root.DitaOfficeExport.printable(output);
        if (abortController?.signal.aborted) throw new Error('已取消');
        if (format === 'docx') {
          if (publication) previewHtml = root.DitaTemplatePdf.render(previewHtml, publication);
          output = await root.DitaOfficeExport.word(output, abortController?.signal, publication);
        }
        else if (nativePdf()) {
          const response = await A.api.request('/api/export/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: previewHtml, publication }), signal: abortController?.signal });
          if (!response.ok) throw new Error(await A.api.error(response));
          output = await response.blob();
        } else { if (publication) previewHtml = root.DitaTemplatePdf.render(previewHtml, publication); output = previewHtml; }
      }
      const template = publication ? { id: publication.package.id, name: publication.package.name, version: publication.package.version, renderer: publication.package.renderer,
        sha256: await root.DitaBrowserFiles.sha256(JSON.stringify(publication.package)), fields: publication.fields } : null;
      return { output, previewHtml, report: publicationData.report, template, images };
    }
    function filename(snapshot, model, format, version = '') {
      const safe = value => value.replace(/[^\p{L}\p{N}_-]/gu, '-');
      return snapshot.path.split('/').pop().replace(/\.(ditamap|dita|xml)$/i, '') + (model ? '-' + safe(model) : '') + (version ? '-' + safe(version) : '') + '.' + format;
    }
    async function record(snapshot, source, data, model, format, version, name) {
      const record = await root.DitaDeliveryData.createRecord({ snapshot, source, data, model, format, version, filename: name,
        prefixes: Boolean(get('exportPrefixNotes')?.checked), unsavedPaths: service().saveCandidates(snapshot).map(file => file.path)
      }, root.DitaBrowserFiles.sha256);
      root.DitaReleaseStore.createReleaseStore(root.localStorage).append(snapshot.root, record); lastDeliveryRecord = record;
    }
    async function publish(preview, legacy) {
      if (configuring || exporting || !configuration) return;
      const { snapshot, source } = configuration;
      const selectionMatches = () => legacy || (get('exportScope').value === snapshot.path &&
        get('exportFilter').value === (snapshot.filter?.path || ''));
      const snapshotError = () => !selectionMatches() ? '交付范围已变化，请重新打开交付设置以更新快照' :
        !service().current(snapshot) ? '内容已变化，请重新打开交付设置以更新快照' : '';
      const invalid = snapshotError();
      if (invalid) {
        compiled = null;
        if (!legacy) { view().failed(); get('modelExportError').textContent = invalid; }
        return;
      }
      const model = legacy ? '' : get('exportModel').value, format = legacy?.format || get('exportFormat').value, version = legacy ? '' : get('exportVersion').value.trim();
      if (version.length > 80) { get('modelExportError').textContent = '文档版本请限制在 80 字以内'; return; }
      const generation = ++operation;
      abortController = new AbortController();
      exporting = true; A.showLoading?.();
      templates?.lock(true);
      if (!legacy) get('modelExportError').textContent = '';
      if (!legacy) { view().pending(); for (const id of ['exportScope', 'exportModel', 'exportPrefixNotes', 'exportFilter', 'exportFormat', 'exportVersion','exportReviewRules']) get(id).disabled = true; get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = true; }); }
      try {
        await service().verifyRules?.(snapshot);
        if (generation !== operation) return;
        const prefixes=!legacy&&get('exportPrefixNotes').checked;
        const publication = legacy ? null : templates?.capture(format, { model, version }) || null;
        const key = JSON.stringify([model, format, version,prefixes,publication]);
        const data = compiled?.key === key ? compiled.data : await convert(snapshot, model, format, version,prefixes,publication);
        await service().verifyRules?.(snapshot);
        if (generation !== operation) return;
        const signal = abortController?.signal;
        await service().verifyDeliverySources?.(snapshot, signal);
        for (const [path, expected] of data.images) {
          const blob = await readImage(path, signal);
          if (!await sameImage(expected, blob)) throw new Error(path + '：磁盘图片已变化，请重新打开交付设置');
        }
        if (source.commit) {
          const latest = await provenance(signal);
          if (latest.commit !== source.commit || latest.branch !== source.branch ||
              (source.branch || '(detached)') !== snapshot.branch) {
            throw new Error('Git 来源已变化或无法核对，请重新打开交付设置后检查');
          }
        }
        if (generation !== operation) return;
        const invalid = snapshotError();
        if (invalid) throw new Error(invalid);
        compiled = { key, data }; lastExportReport = data.report;
        if (preview === 'check') { view().complete(data.template); get('deliveryCheckStatus').textContent = '发布检查通过，图片和链接已核对。预览与下载将使用这份快照。'; return; }
        const printing = format === 'pdf' && !nativePdf();
        if (preview || printing) {
          A.dom.editorPane.classList.remove('active'); A.dom.visualPane.classList.remove('active');
          A.dom.htmlPreviewPane.classList.toggle('active', format !== 'md'); A.dom.mdPreviewPane.classList.toggle('active', format === 'md');
          if (format !== 'md') {
            releaseExportPreview();
            const pdf = format === 'pdf' && nativePdf();
            const title = format === 'docx' ? 'Word 内容预览（最终分页以 Word 为准）' : format === 'pdf' ? pdf ? 'PDF 预览' : 'PDF 打印内容预览' : 'HTML 预览';
            if (get('deliveryPreviewTitle')) get('deliveryPreviewTitle').textContent = title;
            const printButton = get('printDeliveryButton');
            if (printButton) { printButton.hidden = !printing; printButton.disabled = true; }
            A.dom.htmlPreviewFrame.title = title;
            // Chromium's PDF viewer is blocked inside a sandboxed frame. Only
            // our generated PDF bytes use the viewer; HTML stays sandboxed.
            if (pdf) A.dom.htmlPreviewFrame.removeAttribute?.('sandbox');
            else A.dom.htmlPreviewFrame.setAttribute?.('sandbox', printing ? 'allow-same-origin allow-modals' : 'allow-same-origin');
            previewUrl = URL.createObjectURL(pdf ? data.output : new Blob([data.previewHtml || data.output], { type: 'text/html;charset=utf-8' }));
            const expectedUrl = previewUrl;
            A.dom.htmlPreviewFrame.onload = printing ? async () => {
              const doc = A.dom.htmlPreviewFrame.contentDocument;
              try { await doc.fonts.ready; await Promise.all(Array.from(doc.images, image => image.decode())); if (expectedUrl === previewUrl && printButton) printButton.disabled = false; }
              catch { A.setStatus('打印图片加载失败，请重新打开交付设置', true); }
            } : null;
            A.dom.htmlPreviewFrame.src = previewUrl;
          }
          else A.dom.mdPreviewContent.innerHTML = A.ditaCore.highlightMarkdown(data.output);
          A.setStatus(printing ? '打印内容已准备，请点击预览上方“打印 / 另存 PDF”。' : '交付预览已更新 · 包含当前未保存修改' + (model ? ' · ' + model : ''));
        } else {
          const name = filename(snapshot, model, format, version);
          const mime = { html: 'text/html;charset=utf-8', md: 'text/markdown;charset=utf-8', pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
          (A.downloadText || root.DitaBrowserFiles.downloadText)(data.output, name, mime[format]);
          let recorded = true;
          if (!legacy) try { await record(snapshot, source, data, model, format, version, name); } catch { recorded = false; }
          A.setStatus('已发起下载，请查看浏览器下载记录 · ' + name + (recorded ? '' : ' · 本地交付记录未能保存'));
          A.toast?.('请在浏览器下载记录中查看文件', 'info');
        }
        if (!legacy) get('modelExportDialog').close();
      } catch (error) {
        if (generation !== operation) return;
        compiled = null;
        if (!legacy) { view().failed(); get('modelExportError').textContent = error.message; showIssues(issue(error, snapshot)); }
        A.setStatus(error.message, true); A.toast?.(error.message, 'error');
      } finally { exporting = false; abortController = null; templates?.lock(false); A.hideLoading?.(); if (!legacy && configuration) { view().settled(); for (const id of ['exportScope', 'exportModel', 'exportPrefixNotes','exportFilter', 'exportFormat', 'exportVersion','exportReviewRules']) get(id).disabled = false; get('exportPrefixNotes').disabled=!get('exportModel').value;get('modelExportForm').querySelectorAll('button[type=submit]').forEach(button => { button.disabled = false; }); } }
    }
    async function legacyExport(format, preview) {
      if (!/\.ditamap$/i.test(A.state.activePath)) { A.setStatus('请先打开一个 Map 文档，再预览或导出', true); return; }
      try { configuration = { snapshot: await service().capture(A.state.activePath), source: {} }; compiled = null; await publish(preview, { format }); }
      catch (error) { A.setStatus(error.message, true); A.hideLoading?.(); }
    }

    get('exportModel')?.addEventListener('change', () => { modelChoices.set(choiceKey(), get('exportModel').value); summary(); });
    get('exportFormat')?.addEventListener('change', () => { compiled = null; formatHint(); view().invalidate(); });
    get('exportPrefixNotes')?.addEventListener('change',()=>{prefixChoices.set(A.api.token+'\n'+configuringScope,get('exportPrefixNotes').checked);summary();});
    get('exportReviewRules')?.addEventListener('click', () => { if (A.noteRules) openRules(); });
    get('deliveryEnablePrefix')?.addEventListener('click', () => {
      if (exporting || !configuration) return;
      get('exportPrefixNotes').checked = true;
      prefixChoices.set(choiceKey(), true);
      summary(); void publish('check');
    });
    get('exportFilter')?.addEventListener('change', changeFilter);
    get('exportVersion')?.addEventListener('input', () => { compiled = null; view().invalidate(); });
    get('printDeliveryButton')?.addEventListener('click', () => {
      A.dom.htmlPreviewFrame.contentWindow.focus(); A.dom.htmlPreviewFrame.contentWindow.print();
      A.setStatus('已请求浏览器打印，请在打印窗口选择“另存为 PDF”。');
    });
    function cancelDelivery() { operation++; filterGeneration++; configuring = false; abortController?.abort(); }
    get('modelExportCancel')?.addEventListener('click', () => { cancelDelivery(); get('modelExportDialog').close(); });
    get('modelExportDialog')?.addEventListener('cancel', cancelDelivery);
    get('modelExportDialog')?.addEventListener('close', () => { if (!get('modelExportDialog').open) cancelDelivery(); });
    get('modelExportForm')?.addEventListener('submit', event => { event.preventDefault(); publish(event.submitter?.value === 'preview' ? true : event.submitter?.value === 'check' ? 'check' : false); });
    function history() {
      const list = get('releaseList'); list.replaceChildren();
      let records;
      try { records = root.DitaReleaseStore.createReleaseStore(root.localStorage).list(A.state.root); }
      catch (error) { list.textContent = '交付记录读取失败；原始浏览器数据仍保留，请勿清空。'; A.setStatus('交付记录读取失败', true); get('releaseDialog').showModal(); return; }
      if (!records.length) list.textContent = '当前浏览器没有此仓库的交付记录。预览不计入记录。';
      for (const item of records) {
        const row = document.createElement('article'), title = document.createElement('strong'), detail = document.createElement('p'), button = document.createElement('button');
        const source = item.source || {}, name = typeof item.filename === 'string' ? item.filename : item.manualPath;
        const complete = typeof item.filename === 'string' && Array.isArray(item.unsavedPaths) && item.source && typeof item.source === 'object';
        title.textContent = name;
        detail.textContent = complete ? `${item.createdAt} · ${source.branch || '未知分支'} · ${typeof source.commit === 'string' ? source.commit.slice(0, 8) : '无 Git 版本'} · ${item.unsavedPaths.length} 个未保存文件 · 下载已发起` : '记录字段不完整；原始数据仍保留，可下载 JSON 检查。';
        button.type = 'button'; button.textContent = '下载记录 JSON'; button.addEventListener('click', () => A.downloadText(JSON.stringify(item, null, 2), name + '.record.json', 'application/json;charset=utf-8'));
        row.append(title, detail, button); list.append(row);
      }
      get('releaseDialog').showModal();
    }
    get('exportScope')?.addEventListener('change', () => openModelExport({ scope: get('exportScope').value }));
    get('releasesButton')?.addEventListener('click', history); get('releaseClose')?.addEventListener('click', () => get('releaseDialog').close());
    return { openModelExport, releaseExportPreview,
      previewMapHtml: () => legacyExport('html', true), exportMapToHtmlFile: () => legacyExport('html', false),
      previewMapMd: () => legacyExport('md', true), exportMapToMarkdownFile: () => legacyExport('md', false),
      get lastDeliveryRecord() { return lastDeliveryRecord; }, get lastExportReport() { return lastExportReport; } };
  }
  root.DitaExport = { createExportController };
})(window);
