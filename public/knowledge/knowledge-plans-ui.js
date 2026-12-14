// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./knowledge-contracts').KnowledgePlan} Plan
   * @param {{get:(id:string)=>HTMLElement, read:()=>Omit<Plan,'schema'|'id'>, restore:(plan:Plan)=>void,
   * download:(text:string, name:string, mime:string)=>void, error:(message:string)=>void, status:(message:string)=>void}} ports */
  function createPlansUI({ get, read, restore, download, error, status }) {
    const select = /** @type {HTMLSelectElement} */ (get('knowledgePlan'));
    const input = /** @type {HTMLInputElement} */ (get('knowledgePlanImport'));
    /** @type {Storage|null} */
    let storage = null;
    /** @type {string|null} */
    let serialized = null;
    let currentId = 'plan-' + crypto.randomUUID(), loaded = false;
    try { storage = root.localStorage; } catch (cause) { console.warn('知识库方案存储不可用：', cause instanceof Error ? cause.name : 'UnknownError'); }
    const store = root.DitaKnowledgePlan.createPlanStore(storage);
    function refresh() {
      const selected = currentId, list = store.list();
      select.replaceChildren(new Option('未保存的新方案', ''));
      for (const item of list) select.add(new Option(item.plan.title + ' · ' + (item.plan.sdkVersion || '未填版本'), item.plan.id));
      select.value = list.some(item => item.plan.id === selected) ? selected : '';
      return list;
    }
    /** @param {{plan:Plan, serialized:string}} item */
    function load(item) { restore(item.plan); currentId = item.plan.id; serialized = item.serialized; select.value = currentId; }
    /** @param {()=>void} action */
    function guard(action) { try { action(); } catch (cause) { error(cause instanceof Error ? cause.message : String(cause)); } }
    function plan() { return root.DitaKnowledgePlan.normalizePlan({ ...read(), schema: 1, id: currentId }); }
    get('knowledgePlanSave').addEventListener('click', () => guard(() => {
      const value = plan(); serialized = store.save(value, serialized); refresh();
      storage?.setItem('dita.knowledge.lastPlan', currentId); status('方案已保存；下次打开会恢复配置，重新核对来源后即可发布。');
    }));
    get('knowledgePlanLoad').addEventListener('click', () => guard(() => {
      const selected = select.value, item = store.list().find(entry => entry.plan.id === selected);
      if (!item) throw Error('请先选择已保存的方案');
      load(item); storage?.setItem('dita.knowledge.lastPlan', currentId);
      status('方案已恢复，点击“核对全部来源”即可按每份手册的设置重新核对。');
    }));
    // The selection itself does not discard a work-in-progress collection.
    get('knowledgePlanNew').addEventListener('click', () => guard(() => {
      currentId = 'plan-' + crypto.randomUUID(); serialized = null; select.value = '';
      status('已创建新方案，可保留当前集合另存；需要空白集合时点击“清空”。');
    }));
    get('knowledgePlanExport').addEventListener('click', () => guard(() => download(JSON.stringify(plan(), null, 2), 'knowledge-plan.json', 'application/json')));
    input.addEventListener('change', async () => {
      const file = input.files?.[0]; input.value = ''; if (!file) return;
      try {
        if (file.size > 1024 * 1024) throw Error('方案 JSON 请限制在 1 MB 内');
        const value = root.DitaKnowledgePlan.normalizePlan(JSON.parse(await file.text()));
        const imported = { ...value, id: 'plan-' + crypto.randomUUID() }; restore(imported); currentId = imported.id; serialized = null; select.value = '';
        status('方案已导入，尚未保存。请在本机对应文档库中重新核对手册来源。');
      } catch (cause) { error(cause instanceof Error ? cause.message : String(cause)); }
    });
    function show() {
      guard(() => {
        const items = refresh(); if (loaded) return; loaded = true;
        const last = storage?.getItem('dita.knowledge.lastPlan'), item = items.find(entry => entry.plan.id === last);
        if (item && !read().sources.length) load(item);
      });
    }
    return { show };
  }
  const api = { createPlansUI };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgePlansUI = api;
})(typeof window === 'undefined' ? globalThis : window);
