// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {import('../data-contracts').ManualSnapshot} Snapshot
   * @typedef {import('../data-contracts').DeliveryFormat} Format
   * @typedef {import('../data-contracts').DeliverySource} Source
   * @typedef {import('../data-contracts').CompiledDelivery & {images:Map<string,Blob>}} Compiled
   * @typedef {ReturnType<typeof DitaDeliveryView.createView>} View
   * @typedef {ReturnType<typeof DitaFootnotesCore.listFootnotes>[number]} Note
   * @typedef {{path:string, message:string, severity:string, kind?:string,note?:Note,location?:{source:string,start:number,end:number}}} Issue
   * @param {import('../contracts').ExportPorts} A
   * @param {{loadImageBytes?:ReturnType<typeof DitaDeliveryImages.createImages>['load'],createView?:()=>View}} [options] */
  function createExportController(A, { loadImageBytes, createView = () => root.DitaDeliveryView.createView() } = {}) {
    let exporting = false, previewUrl = '';
    /** @type {import('../data-contracts').DeliveryRecord|null} */
    let lastDeliveryRecord = null;
    /** @type {Compiled['report']|null} */
    let lastExportReport = null;
    function releaseExportPreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = '';
    }
    root.addEventListener('beforeunload', releaseExportPreview);
    const imageSource = root.DitaDeliveryImages.createImages(A.api);
    // Legacy headless exports do not instantiate the delivery dialog.
    /** @param {string} id */
    const get = id => root.DitaAppDom.required(id);
    const exportFilter = () => root.DitaAppDom.control('exportFilter', HTMLSelectElement);
    const exportFormat = () => root.DitaAppDom.control('exportFormat', HTMLSelectElement);
    const exportModel = () => root.DitaAppDom.control('exportModel', HTMLSelectElement);
    const exportPrefixNotes = () => root.DitaAppDom.control('exportPrefixNotes', HTMLInputElement);
    const exportReviewRules = () => root.DitaAppDom.control('exportReviewRules', HTMLButtonElement);
    const exportScope = () => root.DitaAppDom.control('exportScope', HTMLSelectElement);
    const footnoteModel = () => root.DitaAppDom.control('footnoteModel', HTMLSelectElement);
    const modelExportDialog = () => root.DitaAppDom.control('modelExportDialog', HTMLDialogElement);
    const modelExportForm = () => root.DitaAppDom.control('modelExportForm', HTMLFormElement);
    const releaseDialog = () => root.DitaAppDom.control('releaseDialog', HTMLDialogElement);
    /** @type {View|undefined} */
    let deliveryView;
    const view = () => deliveryView || (deliveryView = createView());
    /** @type {{snapshot:Snapshot,source:Source}|null} */
    let configuration = null;
    /** @type {{key:string,data:Compiled}|null} */
    let compiled = null;
    /** @type {AbortController|null} */
    let abortController = null;
    let configuring = false, operation = 0;
    let filterGeneration = 0, scopeReady = false;
    /** @type {Map<string,string>} */
    const selectedFilters = new Map();
    /** @type {Map<string,boolean>} */
    const prefixChoices = new Map();
    /** @type {Map<string,string>} */
    const modelChoices = new Map();
    let configuringScope = '', configuringWorkspace = '';
    const choiceKey = () => configuringWorkspace + '\n' + configuringScope;
    const service = () => A.manual;
    const nativePdf = () => A.state.capabilities?.pdf === true;
    const templates = root.DitaDeliveryTemplates?.createController({ api: A.api, changed: () => { compiled = null; view().invalidate(); } });
    /** @param {boolean} locked */
    function lockSubmit(locked) {
      for (const button of modelExportForm().querySelectorAll('button[type=submit]')) button.toggleAttribute('disabled', locked);
    }
    function formatHint() {
      const format = exportFormat().value;
      templates?.format(format);
      get('exportFormatHint').textContent = format === 'docx' ? '已请求打开时刷新目录。若页码空白或排版有变化，请在 Word/WPS 中右键目录，选择“更新域”并更新整个目录。注脚附在文末，最终分页以打开后的文档为准。' : format === 'pdf' ? nativePdf() ? '生成可搜索文字的 PDF，注脚附在文末。' : '此在线演示将打开打印内容预览。点击预览上方“打印 / 另存 PDF”，在打印窗口选择“另存为 PDF”。打印不写入交付记录。' : format === 'md' ? '普通表格使用 Markdown。合并单元格和相关注脚会保留为内嵌 HTML，请使用支持 HTML 的阅读器。' : '';
      const option = exportFormat().querySelector('option[value="pdf"]'); if (option) option.textContent = nativePdf() ? 'PDF' : 'PDF（打印另存）';
      const button = modelExportForm().querySelector('[value="download"]'); if (button) button.textContent = format === 'pdf' && !nativePdf() ? '打开打印预览' : '导出文件';
    }
    /** @param {unknown} error @param {Snapshot} [snapshot] @returns {Issue[]} */
    function issue(error, snapshot) {
      if (error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)) {
        return error.issues.map(item => ({ ...item, severity: 'error' }));
      }
      const message = messageOf(error);
      const path = snapshot && [...snapshot.files.keys(), snapshot.path].find(path => message.startsWith(path + '：'));
      return [{ path: path || '', severity: 'error', message }];
    }
    /** @param {Note} [note] */
    function openRules(note) {
      const snapshot = configuration?.snapshot;
      if (!snapshot || !service().current(snapshot)) {
        get('modelExportError').textContent = '内容已变化，请重新打开交付设置。'; return;
      }
      const model = exportModel().value;
      modelChoices.set(choiceKey(), model);
      modelExportDialog().close();
      void A.noteRules.show(note, {
        scope: snapshot.path, model,
        onClose: () => { if (snapshot.workspace === A.api.token) void openModelExport({ scope: snapshot.path, recheck: true }); }
      });
    }
    /** @param {Issue[]} issues */
    function showIssues(issues) {
      const list = get('deliveryChecks'); if (!list) return;
      const workspace = A.api.token;
      list.replaceChildren();
      const notes = issues.filter(item => item.note);
      const count = get('deliveryNoteIssueCount');
      count.hidden = !notes.length;
      count.textContent = notes.length ? (exportModel().value || '当前交付') + ' · ' + notes.length + ' 条注脚需核对' : '';
      root.DitaAppDom.control('deliveryEnablePrefix', HTMLButtonElement).hidden = !issues.some(item => item.kind === 'prefix');
      for (const item of issues) {
        const row = document.createElement('li'); row.className = 'check-' + item.severity;
        if (item.note) {
          const note = item.note, title = document.createElement('strong'), excerpt = document.createElement('p'), location = document.createElement('small');
          const text = note.text.replace(/\s+/g, ' ').trim();
          /** @type {Record<string,string>} */
          const labels = { prefix: '可按型号前缀筛选', 'model-scope': '需逐段确认型号', 'stale-rule': '独立规则已过期' };
          title.textContent = labels[item.kind || ''] || '请核对注脚';
          excerpt.textContent = text.length > 150 ? text.slice(0, 150) + '…' : text || '（空注脚）';
          location.textContent = note.path + ' · 第 ' + note.source.slice(0, note.start).split('\n').length + ' 行';
          const reason = document.createElement('p'); reason.textContent = item.message;
          const actions = document.createElement('div'); actions.className = 'delivery-note-actions';
          const locate = document.createElement('button'); locate.type = 'button'; locate.textContent = '定位原文';
          locate.addEventListener('click', async () => {
            modelExportDialog().close();
            try { await A.bodyNavigation.node(note.path, note.xmlPath, note.source); }
            catch {
              try {
                if (A.state.filesMap.get(note.path)?.current !== note.source) throw Error('注脚原文已变化，请重新检查交付。');
                await A.navigateToSource(note.path, note.start, note.end, note.before);
              } catch (error) { A.setStatus(messageOf(error), true); }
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
            modelExportDialog().close();
            try {
              if (workspace !== A.api.token) throw Error('工作区已切换，请重新检查交付');
              await A.navigateToSource(item.path, location?.start, location?.end, undefined, location?.source);
            } catch (error) { A.setStatus(messageOf(error), true); }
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
        exportPrefixNotes().disabled=!exportModel().value;
        const data = service().prepare(configuration.snapshot, exportModel().value, true, {prefixes:exportPrefixNotes().checked});
        get('modelExportSummary').textContent = `包含 ${data.report.included} 条注脚；排除 ${data.report.excluded} 条；保留 ${data.report.unmarked} 条待确认注脚。` + (data.report.unused ? ` ${data.report.unused} 条未引用定义不输出。` : '') + (configuration.snapshot.filter ? ` 正文条件排除 ${data.report.filteredElements} 处内容。` : '') + (exportModel().value && data.report.unmarked ? ' 其余未设置范围的说明继续保留，请核对是否通用。' : '');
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
      } catch (error) { view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = messageOf(error); showIssues(issue(error, configuration.snapshot)); }
    }
    /** @param {AbortSignal} [signal] @returns {Promise<Source>} */
    async function provenance(signal) {
      try {
        const response = await A.api.request('/api/provenance', { signal });
        if (!response.ok) throw new Error('来源服务不可用');
        return await response.json();
      } catch (error) {
        console.warn('交付来源信息读取失败：', error instanceof Error ? error.name : 'Error');
        return { commit: null, branch: null, dirty: null, warning: '来源信息读取失败，本次交付无法核对 Git 版本' };
      }
    }
    /** @param {Snapshot} snapshot @param {Source} source @param {string} selectedModel */
    function useSnapshot(snapshot, source, selectedModel) {
      const models = [...new Set(([...(snapshot.project.models || []), ...service().listModels(snapshot)]).filter(root.DitaModelDiscovery.isModel))].sort();
      exportModel().replaceChildren(new Option('全部型号', ''));
      models.forEach(model => exportModel().add(new Option(model, model)));
      if (models.includes(selectedModel)) exportModel().value = selectedModel;
      scopeReady = true; configuration = { snapshot, source }; formatHint();
      get('exportFilterHint').textContent = snapshot.filter ? (root.DitaProfiling.compile(snapshot.filter.current).summary || snapshot.filter.path) + '。与所选型号同时生效。' : '选择型号会筛选标有适用型号的目录分支和注脚。DITAVAL 可进一步筛选 Topic 内的正文、图片和注脚。';
      exportModel().disabled = false; exportFilter().disabled = false;exportReviewRules().disabled=false;
      lockSubmit(false);
      get('modelExportScope').textContent = snapshot.map.title + ' · ' + snapshot.path;
      get('deliverySource').textContent = `${snapshot.files.size} 个正文／依赖文件 · ${service().saveCandidates(snapshot).length} 个未保存` + (source.commit ? ` · Git ${source.commit.slice(0, 8)}${source.dirty ? '（含未提交修改）' : ''}` : ' · 未取得 Git 版本');
      summary();
    }
    /** @param {{scope?:string,recheck?:boolean}} [options] */
    async function openModelExport({ scope, recheck = false } = {}) {
      if (configuring || exporting) return;
      scopeReady = false; configuring = true; configuration = null; compiled = null; view().invalidate();
      exportModel().replaceChildren(new Option('正在读取…', ''));
      exportModel().disabled = true;
      exportScope().disabled = true;
      exportPrefixNotes().disabled=true;exportReviewRules().disabled=true;
      exportFilter().replaceChildren(new Option('正在读取…', '')); exportFilter().disabled = true;
      lockSubmit(true);
      get('modelExportError').textContent = ''; get('modelExportSummary').textContent = '正在读取手册及依赖…';
      get('modelExportScope').textContent = ''; showIssues([]); if (!modelExportDialog().open) modelExportDialog().showModal();
      const generation = ++operation;
      let selectedModel = '', filtersLoaded = false;
      try {
        scope ||= service().scopePath();
        const paths = [...new Set([scope, A.state.activePath, A.state.selectedMap].filter(Boolean))];
        exportScope().replaceChildren(...paths.map(path => new Option((/\.ditamap$/i.test(path) ? '整本功能手册' : '单篇主题') + ' · ' + path, path)));
        exportScope().value = scope;
        const workspace = A.api.token;
        configuringScope = scope; configuringWorkspace = workspace;
        exportPrefixNotes().checked=prefixChoices.get(workspace+'\n'+scope)||false;
        const filters = await service().listFilters();
        if (generation !== operation || workspace !== A.api.token || !modelExportDialog().open) return;
        exportFilter().replaceChildren(new Option('不使用条件文件（DITAVAL）', ''));
        filters.files.forEach(path => exportFilter().add(new Option((filters.descriptions?.[path]||'条件文件')+' · '+path, path)));
        const selectedFilter = selectedFilters.get(choiceKey()) || '';
        filtersLoaded = true;
        if (selectedFilter && !filters.files.includes(selectedFilter)) {
          const missing = new Option('原条件未找到 · ' + selectedFilter, selectedFilter);
          exportModel().replaceChildren(new Option('请先选择正文条件', ''));
          missing.disabled = true;
          exportFilter().add(missing);
          exportFilter().value = selectedFilter;
          get('exportFilterHint').textContent = '请重新选择条件文件，或明确选择不使用条件文件。';
          throw Error('条件列表中未找到 ' + selectedFilter + '，已暂停交付。');
        }
        exportFilter().value = selectedFilter;
        get('exportFilterHint').textContent = filters.truncated ? '文件列表过长，仅显示部分 DITAVAL。请缩小文档库范围后重试。' : filters.files.length ? '按所选 DITAVAL 过滤正文、图片和注脚；源文档保持不变。' : '文档库中未找到 DITAVAL；当前保留全部正文。';
        const snapshot = await service().capture(scope, { filterPath: exportFilter().value, deferMissingTopics: true }), source = await provenance();
        if (generation !== operation || !modelExportDialog().open) return;
        await templates?.load({ root: snapshot.root, branch: snapshot.branch, path: snapshot.path, title: snapshot.map.title || snapshot.path });
        if (generation !== operation || !modelExportDialog().open) return;
        if (!service().current(snapshot)) throw new Error('内容已变化，请重新打开交付设置');
        selectedModel = modelChoices.get(choiceKey()) ?? footnoteModel().value;
        useSnapshot(snapshot, source, selectedModel);
      } catch (error) { if (generation === operation) { view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = messageOf(error); showIssues(issue(error)); } }
      finally { if (generation === operation) { configuring = false; exportScope().disabled = false; exportFilter().disabled = !filtersLoaded; } }
      if (generation === operation && modelExportDialog().open && exportFilter().selectedOptions[0]?.disabled) {
        exportFilter().focus();
      }
      if (recheck && configuration && generation === operation && modelExportDialog().open) {
        if (exportModel().value !== selectedModel) {
          get('modelExportError').textContent = '原选型号已不在当前交付范围，请重新选择型号后检查。';
          return;
        }
        await publish('check');
      }
    }
    async function changeFilter() {
      if (!modelExportDialog().open || exporting) return;
      const scope = configuringScope, workspace = A.api.token;
      if (workspace !== configuringWorkspace) { configuration = null; get('modelExportError').textContent = '工作区已切换，请重新打开交付设置'; lockSubmit(true); return; }
      const filterPath = exportFilter().value, generation = ++filterGeneration, operationId = ++operation;
      const selectedModel = scopeReady ? exportModel().value : modelChoices.get(choiceKey()) ?? footnoteModel().value;
      configuration = null; compiled = null; configuring = true; view().invalidate();
      exportModel().disabled=true;exportPrefixNotes().disabled=true;exportReviewRules().disabled=true;
      exportScope().disabled = true;
      get('modelExportSummary').textContent = '正在应用条件过滤…'; get('modelExportError').textContent = ''; showIssues([]);
      lockSubmit(true);
      try {
        const snapshot = await service().capture(scope, { filterPath, deferMissingTopics: true }), source = await provenance();
        if (generation !== filterGeneration || operationId !== operation || workspace !== A.api.token || !modelExportDialog().open) return;
        if (!service().current(snapshot)) throw new Error('内容已变化，请重新打开交付设置');
        if (!scopeReady) {
          await templates?.load({ root: snapshot.root, branch: snapshot.branch, path: snapshot.path, title: snapshot.map.title || snapshot.path });
          if (generation !== filterGeneration || operationId !== operation || workspace !== A.api.token || !modelExportDialog().open) return;
          if (!service().current(snapshot)) throw new Error('内容已变化，请重新打开交付设置');
        }
        for (const option of [...exportFilter().options]) if (option.disabled) option.remove();
        useSnapshot(snapshot, source, selectedModel); selectedFilters.set(workspace + '\n' + scope, filterPath);
      } catch (error) {
        if (generation !== filterGeneration || operationId !== operation) return;
        view().invalidate(); get('modelExportSummary').textContent = ''; get('modelExportError').textContent = messageOf(error); showIssues(issue(error));
      } finally {
        if (generation === filterGeneration && operationId === operation) {
          configuring = false;
          exportScope().disabled = false;
          exportModel().disabled=!configuration;exportPrefixNotes().disabled=!configuration||!exportModel().value;exportReviewRules().disabled=!configuration;
          lockSubmit(!configuration);
        }
      }
    }
    /** @param {Snapshot} snapshot @param {string} model @param {Format} format @param {string} version @param {boolean} prefixes @param {ReturnType<typeof DitaTemplateCore.capture>|null} publication @param {AbortSignal} signal @returns {Promise<Compiled>} */
    async function convert(snapshot, model, format, version, prefixes, publication, signal) {
      /** @type {Map<string,Blob>} */
      const images = new Map();
      const publicationData = service().prepare(snapshot, model, true, {prefixes});
      if(model&&publicationData.report.prefixCandidates&&!prefixes) {
        const issues = publicationData.noteReview;
        const message = issues.some(item => item.kind === 'prefix') ?
          '请对可识别的注脚启用“型号：说明”筛选，或核对独立规则后再检查。' :
          '请逐段核对下列注脚的型号范围，并确认独立规则后再检查。';
        throw Object.assign(new Error(message), { issues });
      }
      /** @type {string|Blob} */
      let output = await (format === 'md' ? A.ditaCore.exportMapToMarkdown : A.ditaCore.exportMapToHtml)({ map: snapshot.map, files: snapshot.files, model, version, title: snapshot.map.title || snapshot.path, publicationData, chapterSidebar: format === 'html',
        loadImageBytes: path => (loadImageBytes || imageSource.load)(path, signal, images) });
      let previewHtml = '';
      if (format === 'pdf' || format === 'docx') {
        if (publication) await root.DitaFeatureLoader.load('pdf');
        previewHtml = root.DitaOfficeExport.printable(output);
        if (signal.aborted) throw new Error('已取消');
        if (format === 'docx') {
          if (publication) previewHtml = root.DitaTemplatePdf.render(previewHtml, publication);
          output = await root.DitaOfficeExport.word(output, signal, publication);
        }
        else if (nativePdf()) {
          const response = await A.api.request('/api/export/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: previewHtml, publication }), signal: signal });
          if (!response.ok) throw new Error(await A.api.error(response));
          output = await response.blob();
        } else { if (publication) previewHtml = root.DitaTemplatePdf.render(previewHtml, publication); output = previewHtml; }
      }
      const template = publication ? { id: publication.package.id, name: publication.package.name, version: publication.package.version, renderer: publication.package.renderer,
        sha256: await root.DitaBrowserFiles.sha256(JSON.stringify(publication.package)), fields: publication.fields } : null;
      return { output, previewHtml, report: publicationData.report, template, images };
    }
    /** @param {Snapshot} snapshot @param {string} model @param {Format} format */
    function filename(snapshot, model, format, version = '') {
      /** @param {string} value */
      const safe = value => value.replace(/[^\p{L}\p{N}_-]/gu, '-');
      return (snapshot.path.split('/').pop() || 'manual').replace(/\.(ditamap|dita|xml)$/i, '') + (model ? '-' + safe(model) : '') + (version ? '-' + safe(version) : '') + '.' + format;
    }
    /** @param {Snapshot} snapshot @param {Source} source @param {Compiled} data @param {string} model @param {Format} format @param {string} version @param {string} name */
    async function record(snapshot, source, data, model, format, version, name) {
      const record = await root.DitaDeliveryData.createRecord({ snapshot, source, data, model, format, version, filename: name,
        prefixes: Boolean(exportPrefixNotes()?.checked), unsavedPaths: service().saveCandidates(snapshot).map(file => file.path)
      }, root.DitaBrowserFiles.sha256);
      root.DitaReleaseStore.createReleaseStore(root.localStorage).append(snapshot.root, record); lastDeliveryRecord = record;
    }
    /** @param {boolean|'check'} preview @param {{format:'html'|'md'}} [legacy] */
    async function publish(preview, legacy) {
      if (configuring || exporting || !configuration) return;
      const { snapshot, source } = configuration;
      const selectionMatches = () => legacy || (exportScope().value === snapshot.path &&
        exportFilter().value === (snapshot.filter?.path || ''));
      const snapshotError = () => !selectionMatches() ? '交付范围已变化，请重新打开交付设置以更新快照' :
        !service().current(snapshot) ? '内容已变化，请重新打开交付设置以更新快照' : '';
      const invalid = snapshotError();
      if (invalid) {
        compiled = null;
        if (!legacy) { view().failed(); get('modelExportError').textContent = invalid; }
        return;
      }
      const model = legacy ? '' : exportModel().value, format = legacy?.format || exportFormat().value, version = legacy ? '' : root.DitaAppDom.control('exportVersion', HTMLInputElement).value.trim();
      if (format !== 'html' && format !== 'md' && format !== 'docx' && format !== 'pdf') {
        get('modelExportError').textContent = '请选择有效的导出格式'; return;
      }
      if (version.length > 80) { get('modelExportError').textContent = '文档版本请限制在 80 字以内'; return; }
      const generation = ++operation;
      abortController = new AbortController();
      const { signal } = abortController;
      exporting = true; A.showLoading?.();
      templates?.lock(true);
      if (!legacy) get('modelExportError').textContent = '';
      if (!legacy) { view().pending(); for (const id of ['exportScope', 'exportModel', 'exportPrefixNotes', 'exportFilter', 'exportFormat', 'exportVersion','exportReviewRules']) get(id).toggleAttribute('disabled', true); lockSubmit(true); }
      try {
        await service().verifyRules?.(snapshot);
        if (generation !== operation) return;
        const prefixes=!legacy&&exportPrefixNotes().checked;
        const publication = legacy ? null : templates?.capture(format, { model, version }) || null;
        const key = JSON.stringify([model, format, version,prefixes,publication]);
        const data = compiled?.key === key ? compiled.data : await convert(snapshot, model, format, version, prefixes, publication, signal);
        if (generation !== operation) return;
        await service().verifyRules?.(snapshot);
        if (generation !== operation) return;
        await service().verifyDeliverySources?.(snapshot, signal);
        await imageSource.verify(data.images, signal);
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
        if (preview === 'check') { view().complete(data.template ?? null); get('deliveryCheckStatus').textContent = '发布检查通过，图片和链接已核对。预览与下载将使用这份快照。'; return; }
        const printing = format === 'pdf' && !nativePdf();
        if (preview || printing) {
          A.dom.editorPane.classList.remove('active'); A.dom.visualPane.classList.remove('active');
          A.dom.htmlPreviewPane.classList.toggle('active', format !== 'md'); A.dom.mdPreviewPane.classList.toggle('active', format === 'md');
          if (format !== 'md') {
            releaseExportPreview();
            const pdf = format === 'pdf' && nativePdf();
            const title = format === 'docx' ? 'Word 内容预览（最终分页以 Word 为准）' : format === 'pdf' ? pdf ? 'PDF 预览' : 'PDF 打印内容预览' : 'HTML 预览';
            const previewTitle = document.getElementById('deliveryPreviewTitle');
            if (previewTitle) previewTitle.textContent = title;
            const printControl = document.getElementById('printDeliveryButton');
            const printButton = printControl && printControl instanceof HTMLButtonElement ? printControl : null;
            if (printButton) { printButton.hidden = !printing; printButton.disabled = true; }
            A.dom.htmlPreviewFrame.title = title;
            // Chromium's PDF viewer is blocked inside a sandboxed frame. Only
            // our generated PDF bytes use the viewer; HTML stays sandboxed.
            if (pdf) A.dom.htmlPreviewFrame.removeAttribute?.('sandbox');
            else A.dom.htmlPreviewFrame.setAttribute?.('sandbox', printing ? 'allow-same-origin allow-modals' : 'allow-same-origin');
            previewUrl = URL.createObjectURL(pdf && data.output instanceof Blob ? data.output : new Blob([data.previewHtml || data.output], { type: 'text/html;charset=utf-8' }));
            const expectedUrl = previewUrl;
            A.dom.htmlPreviewFrame.onload = printing ? async () => {
              const doc = A.dom.htmlPreviewFrame.contentDocument;
              try { if (!doc) throw Error('打印预览未就绪'); await doc.fonts.ready; await Promise.all(Array.from(doc.images, image => image.decode())); if (expectedUrl === previewUrl && printButton) printButton.disabled = false; }
              catch { A.setStatus('打印图片加载失败，请重新打开交付设置', true); }
            } : null;
            A.dom.htmlPreviewFrame.src = previewUrl;
          }
          else {
            if (typeof data.output !== 'string') throw Error('Markdown 预览需要文本内容');
            A.dom.mdPreviewContent.innerHTML = A.ditaCore.highlightMarkdown(data.output);
          }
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
        if (!legacy) modelExportDialog().close();
      } catch (error) {
        if (generation !== operation) return;
        compiled = null;
        if (!legacy) { view().failed(); get('modelExportError').textContent = messageOf(error); showIssues(issue(error, snapshot)); }
        A.setStatus(messageOf(error), true); A.toast?.(messageOf(error), 'error');
      } finally { exporting = false; abortController = null; templates?.lock(false); A.hideLoading?.(); if (!legacy && configuration) { view().settled(); for (const id of ['exportScope', 'exportModel', 'exportPrefixNotes','exportFilter', 'exportFormat', 'exportVersion','exportReviewRules']) get(id).toggleAttribute('disabled', false); exportPrefixNotes().disabled=!exportModel().value;lockSubmit(false); } }
    }
    /** @param {'html'|'md'} format @param {boolean} preview */
    async function legacyExport(format, preview) {
      if (!/\.ditamap$/i.test(A.state.activePath)) { A.setStatus('请先打开一个 Map 文档，再预览或导出', true); return; }
      if (exporting || configuring || document.getElementById('modelExportDialog')?.hasAttribute('open')) return;
      const ticket = ++operation, path = A.state.activePath, workspace = A.api.token;
      const current = () => ticket === operation && path === A.state.activePath && workspace === A.api.token;
      try {
        const snapshot = await service().capture(path);
        if (!current()) return;
        configuration = { snapshot, source: {} };
        compiled = null;
        await publish(preview, { format });
      } catch (error) { if (current()) A.setStatus(messageOf(error), true); }
    }

    document.getElementById('exportModel')?.addEventListener('change', () => { modelChoices.set(choiceKey(), exportModel().value); summary(); });
    document.getElementById('exportFormat')?.addEventListener('change', () => { compiled = null; formatHint(); view().invalidate(); });
    document.getElementById('exportPrefixNotes')?.addEventListener('change',()=>{prefixChoices.set(A.api.token+'\n'+configuringScope,exportPrefixNotes().checked);summary();});
    document.getElementById('exportReviewRules')?.addEventListener('click', () => { if (A.noteRules) openRules(); });
    document.getElementById('deliveryEnablePrefix')?.addEventListener('click', () => {
      if (exporting || !configuration) return;
      exportPrefixNotes().checked = true;
      prefixChoices.set(choiceKey(), true);
      summary(); void publish('check');
    });
    document.getElementById('exportFilter')?.addEventListener('change', changeFilter);
    document.getElementById('exportVersion')?.addEventListener('input', () => { compiled = null; view().invalidate(); });
    document.getElementById('printDeliveryButton')?.addEventListener('click', () => {
      const frame = A.dom.htmlPreviewFrame.contentWindow;
      if (!frame) { A.setStatus('打印预览未就绪', true); return; }
      frame.focus(); frame.print();
      A.setStatus('已请求浏览器打印，请在打印窗口选择“另存为 PDF”。');
    });
    function cancelDelivery() { operation++; filterGeneration++; configuring = false; abortController?.abort(); }
    document.getElementById('modelExportCancel')?.addEventListener('click', () => { cancelDelivery(); modelExportDialog().close(); });
    document.getElementById('modelExportDialog')?.addEventListener('cancel', cancelDelivery);
    document.getElementById('modelExportDialog')?.addEventListener('close', () => { if (!modelExportDialog().open) cancelDelivery(); });
    document.getElementById('modelExportForm')?.addEventListener('submit', event => { event.preventDefault();
      const value = event instanceof SubmitEvent && event.submitter?.getAttribute('value');
      publish(value === 'preview' ? true : value === 'check' ? 'check' : false); });
    function history() {
      const list = get('releaseList'); list.replaceChildren();
      let records;
      try { records = root.DitaReleaseStore.createReleaseStore(root.localStorage).list(A.state.root); }
      catch (error) { list.textContent = '交付记录读取失败；原始浏览器数据仍保留，请勿清空。'; A.setStatus('交付记录读取失败', true); releaseDialog().showModal(); return; }
      if (!records.length) list.textContent = '当前浏览器没有此仓库的交付记录。预览不计入记录。';
      for (const item of records) {
        const row = document.createElement('article'), title = document.createElement('strong'), detail = document.createElement('p'), button = document.createElement('button');
        const source = item.source && typeof item.source === 'object' ? item.source : {}, name = typeof item.filename === 'string' ? item.filename : item.manualPath;
        const branch = 'branch' in source && typeof source.branch === 'string' && source.branch;
        const commit = 'commit' in source && typeof source.commit === 'string' && source.commit;
        const count = Array.isArray(item.unsavedPaths) ? item.unsavedPaths.length : null;
        const complete = typeof item.filename === 'string' && count !== null && item.source && typeof item.source === 'object';
        title.textContent = name;
        detail.textContent = complete ? `${item.createdAt} · ${branch || '未知分支'} · ${commit ? commit.slice(0, 8) : '无 Git 版本'} · ${count} 个未保存文件 · 下载已发起` : '记录字段不完整；原始数据仍保留，可下载 JSON 检查。';
        button.type = 'button'; button.textContent = '下载记录 JSON'; button.addEventListener('click', () => A.downloadText(JSON.stringify(item, null, 2), name + '.record.json', 'application/json;charset=utf-8'));
        row.append(title, detail, button); list.append(row);
      }
      releaseDialog().showModal();
    }
    document.getElementById('exportScope')?.addEventListener('change', () => openModelExport({ scope: exportScope().value }));
    document.getElementById('releasesButton')?.addEventListener('click', history); document.getElementById('releaseClose')?.addEventListener('click', () => releaseDialog().close());
    return { openModelExport, releaseExportPreview,
      previewMapHtml: () => legacyExport('html', true), exportMapToHtmlFile: () => legacyExport('html', false),
      previewMapMd: () => legacyExport('md', true), exportMapToMarkdownFile: () => legacyExport('md', false),
      get lastDeliveryRecord() { return lastDeliveryRecord; }, get lastExportReport() { return lastExportReport; } };
  }
  const api = { createExportController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaExport = api;
})(window);
