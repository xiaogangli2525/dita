// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./data-contracts').ProjectConfig} Project
   * @typedef {import('./data-contracts').ManualSnapshot} Snapshot
   * @param {{state:Pick<import('./data-contracts').WorkspaceState,'capabilities'>,api:import('./contracts').WorkspaceApi,
   * events:{emit(name:'project:changed'):void,on(name:'workspace:willChange',callback:()=>void):void},
   * setStatus(text:string,failed?:boolean):void,
   * manual:{scopePath():string,capture(path:string):Promise<Snapshot>,discoverModels(snapshot:Snapshot):ReturnType<typeof DitaModelDiscovery.discover>}}} A */
  function createProjectController(A) {
    /** @param {string} id */
    function get(id) {
      const element = document.getElementById(id);
      if (!element) throw Error('找不到型号清单控件 ' + id);
      return element;
    }
    const form = get('projectForm'), modal = get('projectDialog'), input = get('projectModels'), dismiss = get('projectClose');
    if (!(modal instanceof HTMLDialogElement && input instanceof HTMLTextAreaElement && dismiss instanceof HTMLButtonElement)) {
      throw Error('项目型号清单控件不完整');
    }
    const dialog = modal, modelsInput = input, closeButton = dismiss;
    /** @type {Project} */
    let value = { schema: 1, models: [] };
    // The form's write precondition must stay at the version its user saw,
    // even if delivery checks refresh the shared project in the meantime.
    /** @type {string|null} */
    let expectedContent = null;
    /** @type {string|null} */
    let editingBase = null;
    /** @type {Promise<boolean|undefined>|null} */
    let pending = null;
    let error = '', editingWorkspace = '', loadGeneration = 0, viewGeneration = 0;
    let writing = false, loaded = false, discovering = false;
    /** @param {unknown} e */
    const message = e => e instanceof Error ? e.message : String(e);
    /** @param {unknown} result */
    function accept(result) {
      if (!result || typeof result !== 'object' || !('config' in result) || !('expectedContent' in result) ||
          (result.expectedContent !== null && typeof result.expectedContent !== 'string')) throw Error('型号清单缺少磁盘版本信息');
      const config = root.DitaManualCore.validateProject(result.config);
      value = { ...config, models: config.models.filter(root.DitaModelDiscovery.isModel) };
      expectedContent = result.expectedContent;
      error = 'error' in result && typeof result.error === 'string' ? result.error : '';
      draw();
    }
    function draw() {
      get('projectModelOptions').replaceChildren();
      for (const model of value.models.filter(root.DitaModelDiscovery.isModel)) { const option = document.createElement('option'); option.value = model; get('projectModelOptions').append(option); }
      A.events.emit('project:changed');
    }
    /** @param {boolean} locked */
    function lockForm(locked) {
      for (const node of form.querySelectorAll('input,textarea,button[type="submit"],#projectDiscover')) {
        if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLButtonElement) node.disabled = locked;
      }
      closeButton.disabled = writing;
    }
    A.events.on('workspace:willChange', () => {
      loadGeneration++; viewGeneration++; pending = null; loaded = false; writing = false; discovering = false; editingBase = null;
      value = { schema: 1, models: [] }; expectedContent = null; error = ''; editingWorkspace = '';
      dialog.close(); lockForm(false); draw();
    });
    function load() {
      const generation = ++loadGeneration, workspace = A.api.token;
      const task = (async () => {
        try {
          const response = await A.api.request('/api/project');
          if (!response.ok) throw new Error(await A.api.error(response));
          const result = await response.json();
          if (generation !== loadGeneration || workspace !== A.api.token) return;
          accept(result); return true;
        } catch (e) { if (generation === loadGeneration && workspace === A.api.token) { error = message(e); A.setStatus('项目配置读取失败：' + error, true); } return false; }
      })();
      pending = task;
      task.finally(() => { if (pending === task) pending = null; });
      return task;
    }
    async function show() {
      if (writing) return;
      const ticket = ++viewGeneration, workspace = A.api.token;
      editingWorkspace = workspace; loaded = false; discovering = false; editingBase = null; lockForm(true);
      modelsInput.value = value.models.join('\n'); get('projectError').textContent = '';
      get('projectDiscoverySummary').textContent = '正在读取当前仓库的型号清单…';
      if (!dialog.open) dialog.showModal();
      const success = await load();
      if (ticket !== viewGeneration || workspace !== A.api.token || !dialog.open) return;
      loaded = Boolean(success); editingBase = expectedContent; lockForm(!loaded);
      modelsInput.value = value.models.join('\n'); get('projectError').textContent = error;
      get('projectDiscoverySummary').textContent = loaded
        ? '识别 product 中的型号及适用型号表的系列名；tbd 是待发布标记，不作为型号。注脚中的文字差异仍需确认适用范围。'
        : '型号清单读取失败，暂不能保存。请关闭窗口后重新打开重试。';
    }
    get('projectButton').addEventListener('click', show);
    closeButton.addEventListener('click', () => { if (!writing) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (writing) event.preventDefault(); });
    dialog.addEventListener('close', () => { if (!dialog.open) { viewGeneration++; loaded = false; discovering = false; editingBase = null; } });
    get('projectDiscover').addEventListener('click', async () => {
      if (writing || discovering || !loaded) return;
      const ticket = viewGeneration;
      try {
        const entered = root.DitaManualCore.validateProject({ schema: 1, models: modelsInput.value.split(/\s+/).filter(Boolean) });
        if (entered.models.some(root.DitaModelDiscovery.isPlaceholder)) throw Error('tbd 是待发布条件，请从型号清单中移除后再识别。');
        discovering = true; lockForm(true);
        get('projectDiscoverySummary').textContent = '正在读取当前手册并识别型号…';
        const snapshot = await A.manual.capture(A.manual.scopePath());
        if (ticket !== viewGeneration || !dialog.open) return;
        if (editingWorkspace !== A.api.token) throw new Error('工作区已切换，请重新打开项目设置');
        const discovery = A.manual.discoverModels(snapshot);
        const models = new Set([...entered.models, ...discovery.models]);
        modelsInput.value = [...models].sort().join('\n');
        get('projectError').textContent = '';
        get('projectDiscoverySummary').textContent = `识别到 ${discovery.models.length} 个型号名称，其中 ${discovery.tableModels.length} 个来自适用型号表（系列名，未拆分子型号）。` + (discovery.models.length ? `识别名称：${discovery.models.join('、')}。` : '') + (discovery.ignored.length ? `已忽略条件标记：${discovery.ignored.join('、')}。` : '') + (discovery.pending.length ? `待发布行未导入：${discovery.pending.join('、')}。` : '') + '识别结果尚未保存。请核对后保存；此操作不会自动标注注脚适用范围。';
      } catch (e) {
        if (ticket === viewGeneration) {
          get('projectError').textContent = '识别型号失败：' + message(e);
          get('projectDiscoverySummary').textContent = '已保留填写的型号清单。';
        }
      } finally {
        if (ticket === viewGeneration) { discovering = false; lockForm(!loaded); }
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (writing || discovering || !loaded) return;
      const ticket = viewGeneration, workspace = A.api.token;
      try {
        if (editingWorkspace !== A.api.token) throw new Error('工作区已切换，请重新打开项目设置');
        const config = root.DitaManualCore.validateProject({ schema: 1, models: modelsInput.value.split(/\s+/).filter(Boolean) });
        if (config.models.some(root.DitaModelDiscovery.isPlaceholder)) throw new Error('tbd 是待发布条件，不是型号。请从清单中移除后再保存。');
        writing = true; lockForm(true); get('projectError').textContent = '';
        const response = await A.api.request('/api/project', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ config, expectedContent: editingBase }) });
        if (!response.ok) throw new Error(await A.api.error(response));
        const result = await response.json();
        if (ticket !== viewGeneration || workspace !== A.api.token || !dialog.open) return;
        // A GET that started before this acknowledgement can still be in flight.
        loadGeneration++; pending = null;
        accept(result);
        dialog.close(); A.setStatus(A.state.capabilities.persistence === 'browser' ? '型号清单已保存到当前浏览器' : '型号清单已保存到当前仓库，尚未提交 Git');
      } catch (e) { if (ticket === viewGeneration) get('projectError').textContent = '保存清单失败，当前填写内容仍保留。' + message(e); }
      finally { if (ticket === viewGeneration) { writing = false; lockForm(!loaded); } }
    });
    return { load, show, ready: () => pending || Promise.resolve(), get value() { return value; }, get error() { return error; }, get expectedContent() { return expectedContent; },
      /** @param {Iterable<string>} products */
      check(products) { const unknown = root.DitaManualCore.checkModels(products, value); if (unknown.length) throw new Error('型号未登记：' + unknown.join('、') + '。请检查拼写或更新项目型号清单。'); } };
  }
  const api = { createProjectController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaProject = api;
})(typeof window === 'undefined' ? globalThis : window);
