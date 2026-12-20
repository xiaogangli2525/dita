// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {Parameters<typeof DitaAiScan.createController>} Scanner
   * @typedef {Parameters<Scanner[1]['prepare']>} ScanEdit
   * @typedef {ScanEdit[0]} Hit
   * @typedef {import('../data-contracts').ManualSnapshot} Snapshot
   * @typedef {ReturnType<typeof DitaAiComposer.bind>} Composer
   * @typedef {ReturnType<Composer['capture']>} Draft
   * @typedef {NonNullable<ReturnType<ReturnType<typeof DitaAiTaskStore.createTaskStore>['load']>>} Task
   * @typedef {Parameters<typeof DitaAiProposalView.turn>[2]} Turn
   * @typedef {{path:string,source:string,title?:string,conditions?:readonly string[],xmlPath?:string,score:number,text:string}} Candidate
   * @param {Scanner[0] & Parameters<typeof DitaAiContext.createContext>[0] & {
   * state:Pick<import('../data-contracts').WorkspaceState,'root'|'currentBranch'|'selectedMap'>,
   * api:import('../contracts').WorkspaceApi,manual:Pick<ReturnType<typeof DitaManualService.createManualService>,'current'>,
   * bodyNavigation:{clearHighlight():void},shell:{onLeaveAI(handler:()=>void):void,closePanel(options:{restoreFocus:boolean}):void},
   * openFile(path:string):Promise<unknown>,validateXml:(xml:string)=>unknown,setFileContent:Parameters<typeof DitaDocumentStore.applyProposal>[3],
   * setStatus(message:string,error?:boolean):void}} A */
  function createController(A) {
    const view = root.DitaAiProposalView;
    const core = root.DitaAiEditCore, store = root.DitaDocumentStore, conversationCore = root.DitaAiConversation;
    const context = root.DitaAiContext.createContext(A), {required:get,control} = root.DitaAppDom, dialog = control('aiDialog', HTMLDialogElement);
    const aiApply = control('aiApply', HTMLButtonElement);
    const aiCancel = control('aiCancel', HTMLButtonElement);
    const aiDiff = control('aiDiff', HTMLDetailsElement);
    const aiLocate = control('aiLocate', HTMLButtonElement);
    const aiModel = control('aiModel', HTMLInputElement);
    const aiNewTask = control('aiNewTask', HTMLButtonElement);
    const aiPin = control('aiPin', HTMLButtonElement);
    const aiReply = control('aiReply', HTMLTextAreaElement);
    const aiRetryTurn = control('aiRetryTurn', HTMLButtonElement);
    const aiScanButton = control('aiScanButton', HTMLButtonElement);
    const aiScope = control('aiScope', HTMLSelectElement);
    const aiSearch = control('aiSearch', HTMLInputElement);
    const aiSend = control('aiSend', HTMLButtonElement);
    const aiSettingsButton = control('aiSettingsButton', HTMLButtonElement);
    const aiSource = control('aiSource', HTMLDetailsElement);
    const aiTask = control('aiTask', HTMLDetailsElement);
    const aiUseCurrent = control('aiUseCurrent', HTMLButtonElement);
    /** @type {import('./ai-contracts').AiTarget & {path:string}|null} */
    let selected = null;
    /** @type {import('../data-contracts').PendingProposal|null} */
    let proposal = null;
    /** @type {Hit|null} */
    let selection = null;
    /** @type {Snapshot|null} */
    let manual = null;
    /** @type {ReturnType<typeof DitaAiConversation.create>|null} */
    let thread = null;
    /** @type {ScanEdit[2]|null} */
    let scanTask = null;
    /** @type {AbortController|null} */
    let controller = null;
    /** @type {Parameters<Parameters<typeof DitaAiConnection.createController>[0]['changed']>[0]|null} */
    let configuration = null;
    /** @type {Element|null} */
    let opener = null;
    /** @type {ReturnType<typeof identity>|null} */
    let taskOwner = null;
    /** @type {Task['manual']|null} */
    let manualRecovery = null;
    /** @type {Task['transcript']} */
    let transcript = [];
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let saveTimer;
    let filePath = '', token = '', generation = 0, opening = 0, busy = false, applying = false, scanRecovery = false, recoveryBlocked = '';
    // Keep only the failed turn for this live task. Its composer revision
    // protects any new text entered while the previous request was pending.
    /** @type {Draft|null} */
    let failedDraft = null;

    /** @param {Draft|null} draft */
    function failedTurn(draft) {
      failedDraft = draft;
      const row = get('aiFailedTurn');
      row.hidden = !draft;
      row.querySelector('details')?.removeAttribute('open');
      get('aiFailedInstruction').textContent = draft?.instruction || '';
      if (draft && proposal) get('aiReviewTitle').textContent = '上一轮提案 · ' + get('aiChanges').childElementCount + ' 处';
    }
    /** @type {Set<string>} */
    const checked = new Set();
    const composer = root.DitaAiComposer.bind(aiReply, aiSend, () => { controls(); scheduleSave(); }, send);
    const home = dialog.parentNode, anchor = dialog.nextSibling;
    let docked = false;
    function undock() {
      if (!docked) return;
      docked = false; dialog.classList.remove('ai-docked');
      home?.insertBefore(dialog, anchor);
      aiPin.textContent = '固定侧栏';
      aiUseCurrent.hidden = true;
    }
    function leaveDock() { if (docked) close(false); }
    function toggleDock() {
      if (!dialog.open || busy || connection.saving) return;
      const scroll = dialog.scrollTop;
      restoreReview(); dialog.close();
      if (!docked) {
        A.shell.onLeaveAI(leaveDock);
        A.shell.openPanel('ai-write');
        get('aiDock').append(dialog); docked = true; dialog.classList.add('ai-docked');
        aiPin.textContent = '独立窗口'; dialog.show();
      } else {
        undock(); A.shell.closePanel({restoreFocus:false}); dialog.showModal();
      }
      dialog.scrollTop = scroll; aiReply.focus({preventScroll:true}); controls();
    }
    let storage;
    try { storage = root.localStorage; } catch { /* The task store exposes a visible fallback. */ }
    const taskStore = root.DitaAiTaskStore.createTaskStore(storage);
    /** @param {string} path */
    const identity = path => ({ root: A.state.root, branch: A.state.currentBranch, path });
    function storageMessage() { get('aiTaskStorageWarning').textContent = taskStore.warning; get('aiTaskStorageWarning').hidden = !taskStore.warning; }
    function saveTask() {
      clearTimeout(saveTimer);
      if (!taskOwner || taskOwner.root !== A.state.root || taskOwner.branch !== A.state.currentBranch || !filePath) return;
      taskStore.save(taskOwner, { filePath, scope: aiScope.value, reply: aiReply.value, search: aiSearch.value, model: aiModel.value,
        target: selected && { path: selected.path, source: selected.source, start: selected.start, end: selected.end, kind: selected.kind === 'document' ? 'document' : 'range', query: selected.query || '' },
        history: selected && thread ? thread.context() : null, transcript, checked: [...checked], proposal: Boolean(proposal), manual: manualRecovery, fromScan: Boolean(scanTask) || scanRecovery });
      storageMessage();
    }
    function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveTask, 250); }
    const taskRecovery = root.DitaAiTaskRecovery.createRecovery(path => A.manual.capture(path), root.DitaBrowserFiles.sha256);
    /** @param {Snapshot|null|undefined} snapshot */
    const rememberManual = snapshot => snapshot ? taskRecovery.rememberManual(snapshot) : null;
    /** @param {string} message */
    function recoveryMessage(message, stale = false) { get('aiRecoveryStatus').textContent = message; get('aiRecoveryStatus').hidden = !message; get('aiRecoveryStatus').classList.toggle('is-stale', stale); }
    /** @param {number} ticket */
    async function restoreTask(ticket) {
      if (!taskOwner) return false;
      const saved = taskStore.load(taskOwner); storageMessage();
      if (!saved) return false;
      const workspace = A.api.token;
      const current = () => ticket === opening && workspace === A.api.token && dialog.open;
      const checkedSources = await taskRecovery.checkSources(saved, current);
      if (!checkedSources || !current()) return false;
      const { captured, blocked } = checkedSources;
      selected = saved.selected; manual = captured; manualRecovery = saved.manual; scanRecovery = saved.fromScan; scanTask = null;
      filePath = saved.filePath; token = workspace; selection = selected && { path: selected.path, source: selected.source, start: selected.start, end: selected.end };
      thread = selected && saved.history ? conversationCore.create(selected, saved.history) : null;
      aiReply.value = saved.reply; aiSearch.value = saved.search; aiModel.value = saved.model; aiScope.value = saved.scope;
      transcript = saved.transcript; get('aiConversation').replaceChildren(); get('aiConversation').hidden = !transcript.length; clearResult();
      for (const item of transcript) {
        if (item.kind === 'turn') appendTurn(item.instruction, item, false);
        else appendActivity(item.text, false);
      }
      if (selected && saved.proposal && saved.history?.previousResult) {
        const result = core.applyResult(selected, saved.history.previousResult);
        proposal = store.createProposal({ file: store.createDocument({ path: selected.path, content: selected.source }), workspaceToken: token, content: result.content }, A.validateXml);
        renderResult(result, saved.checked);
      }
      recoveryBlocked = blocked; drawSource();
      recoveryMessage(blocked || '已恢复本浏览器保存的对话、输入和提案；未自动发送、应用或保存正文。', Boolean(blocked));
      say(blocked || '任务已恢复，可继续对话或核对后应用提案。', Boolean(blocked));
      return true;
    }
    const connection = root.DitaAiConnection.createController({ api: A.api, events: A.events,
      changed: value => { configuration = value; renderConfiguration(); controls(); }, pending: () => controls() });
    const scanner = root.DitaAiScan.createController(A, {
      path: () => filePath, available: () => Boolean(configuration?.available) && !connection.saving,
      configuration: () => ({ model: configuration?.model, baseUrl: configuration?.baseUrl, rulesVersion: configuration?.rulesVersion }),
      prepare: prepareScanEdit, activity: controls
    });
    /** @param {string} text */
    const say = (text, failure = false) => { for (const id of ['aiStatus', 'aiReplyStatus']) { get(id).textContent = text; get(id).classList.toggle('is-error', failure); } };
    function renderConfiguration() {
      get('aiProvider').textContent = configuration?.available ? configuration.model + ' · ' + (configuration.persisted ? '连接已保存' : '使用启动配置') : '尚未配置模型，点击右上角“模型设置”配置一次即可。';
      get('aiProvider').title = configuration?.destination || configuration?.message || '';
      connection.sync(configuration || {});
    }
    const targetChanged = () => docked && Boolean(A.state.activePath && A.state.activePath !== (selected?.path || filePath));
    function controls() {
      const locked = busy || connection.saving, continued = Boolean(get('aiConversation').children.length);
      aiRetryTurn.disabled = !failedDraft || locked || Boolean(recoveryBlocked) || !configuration?.available || targetChanged();
      aiNewTask.hidden = !failedDraft && !continued && !recoveryBlocked && !taskStore.warning; aiNewTask.disabled = locked;
      aiNewTask.textContent = recoveryBlocked ? '以当前原文开始新任务' : '新任务';
      aiPin.disabled = locked;
      aiUseCurrent.hidden = !targetChanged();
      aiUseCurrent.disabled = locked;
      aiLocate.disabled = locked; aiCancel.hidden = !busy;
      get('aiChanges').querySelectorAll('input,button').forEach(node => {
        if (!(node instanceof HTMLInputElement || node instanceof HTMLButtonElement)) return;
        node.disabled = locked || Boolean(recoveryBlocked) || (node.dataset.applyOne !== undefined && !checked.has(node.dataset.applyOne));
      });
      aiApply.textContent = '应用已选 ' + checked.size + ' 处';
      aiApply.disabled = locked || !checked.size || !proposal || Boolean(recoveryBlocked); control('aiInputs', HTMLFieldSetElement).disabled = locked; aiSettingsButton.disabled = locked || scanner.running();
      aiScanButton.disabled = locked || !filePath || !configuration;
      get('aiComposer').hidden = false; aiReply.disabled = connection.saving;
      get('aiStatus').hidden = true; get('aiWelcome').hidden = continued || busy;
      aiSend.disabled = locked || (targetChanged() && !selected) || Boolean(recoveryBlocked) || !configuration?.available || !filePath || !aiReply.value.trim();
      dialog.setAttribute('aria-busy', String(busy));
    }
    function clearResult() { failedTurn(null); checked.clear(); proposal = null; get('aiReview').hidden = true; get('aiChanges').replaceChildren(); controls(); }
    function resetThread() {
      scanTask = null; transcript = []; recoveryBlocked = ''; recoveryMessage('');
      thread = selected ? conversationCore.create(selected) : null;
      get('aiConversation').replaceChildren(); get('aiConversation').hidden = true;
      aiTask.open = false; clearResult();
    }
    function stop() { generation++; controller?.abort(); controller = null; busy = false; controls(); }
    function fresh() {
      if (recoveryBlocked) throw Error(recoveryBlocked);
      if (token !== A.api.token) throw Error('工作区已切换，请重新打开 AI 修订');
      scanTask?.check();
      if (manual && !A.manual.current(manual)) throw Error('手册内容或型号配置已变化，请重新定位');
      const file = selected && A.state.filesMap.get(selected.path);
      if (selected && file && file.current !== selected.source) throw Error('原文已变化，请重新选择并生成修改');
    }
    function drawSource() {
      get('aiContextLabel').textContent = selected ? (selected.kind === 'document' ? '当前章节 · ' : '当前选区 · ') + selected.path + (selected.truncated ? ' · 本轮聚焦相关片段' : '') : '当前文档 · ' + (filePath || '请先打开文档');
      aiSource.hidden = !selected;
      if (!selected) return;
      get('aiOriginal').textContent = selected.text;
      get('aiLocation').textContent = selected.path + ' · 第 ' + selected.source.slice(0, selected.start).split('\n').length + ' 行';
      const { parts, conditions: fallback } = selected;
      const conditions = [...new Set(parts.flatMap(part => part.conditions || fallback))];
      get('aiConditions').textContent = selected.kind === 'document' ? '保留各片段原有适用条件，具体变化见修改对照。' : conditions.length ? '选区包含适用条件：' + conditions.join('；') + '（按片段保留）' : '共享原文：修改时保留文字中的型号差异。';
    }
    /** @param {Hit} hit */
    function choose(hit) {
      selected = { path: hit.path, ...core.target(hit.source, hit.start, hit.end) };
      resetThread(); drawSource(); say('已选定原文。说明要求后即可修改，后续可以直接接着对话。'); controls();
      aiSource.open = false;
    }
    /** @param {Hit} hit @param {ScanEdit[1]} finding @param {ScanEdit[2]} task */
    function prepareScanEdit(hit, finding, task) {
      if (document.querySelector('dialog[open]')) throw Error('请先关闭当前窗口。');
      task.check();
      saveTask(); stop(); opener = document.activeElement;
      taskOwner = identity(A.state.activePath || hit.path); manualRecovery = null; scanRecovery = true;
      token = A.api.token; filePath = hit.path; selection = hit; manual = null;
      choose(hit); scanTask = task; fresh();
      aiScope.value = 'selection';
      get('aiCandidates').replaceChildren(); aiModel.value = '';
      const input = aiReply;
      dialog.showModal();
      if (finding.category === 'wording') {
        input.value = '请只修订当前选中的原文，保留所有技术事实和型号范围。扫描问题：' + finding.summary + '。建议：' + finding.suggestion;
        controls(); void generate();
      } else {
        input.value = '';
        aiSource.open = true;
        say('已选定修订位置。请核对「' + finding.summary + '」，然后在下方写明以哪处为准或填写核实结果。');
        controls(); queueMicrotask(() => input.focus({ preventScroll: true }));
      }
    }
    /** @param {{path:string,source:string}|{path:string,current:string}} file @param {string} query */
    function chooseDocument(file, query) {
      selected = { path: file.path, ...core.documentTarget('source' in file ? file.source : file.current, query) };
      resetThread(); drawSource(); aiSource.open = false; get('aiCandidates').replaceChildren();
    }
    /** @type {WeakMap<Snapshot,{map:ReturnType<typeof DitaAiScanCore.mapScopes>,notes:Map<string,ReturnType<typeof DitaAiScanCore.noteScopes>>}>} */
    const scopeCache = new WeakMap();
    /** @param {Candidate} hit */
    function candidateLabel(hit) {
      const conditions = new Set(hit.conditions);
      if (manual) {
        const scan = root.DitaAiScanCore;
        let cache = scopeCache.get(manual);
        if (!cache) {
          cache = { map: scan.mapScopes(manual.map), notes: new Map() };
          scopeCache.set(manual, cache);
        }
        const variants = [...(cache.map.get(hit.path) || [])];
        if (variants.some(Boolean)) conditions.add('目录引用 · ' + variants.map(v => v || '无条件').join(' 或 '));
        if (!cache.notes.has(hit.path)) cache.notes.set(hit.path, scan.noteScopes({ path: hit.path, current: hit.source }, manual.noteRules?.config));
        for (const [path, label] of cache.notes.get(hit.path) || []) {
          if (hit.xmlPath === path || hit.xmlPath?.startsWith(path + '/') || path.startsWith(hit.xmlPath + '/')) conditions.add(label);
        }
      }
      return [hit.title, hit.path, [...conditions].join(' / ') || '片段未声明条件'].filter(Boolean).join(' · ');
    }
    /** @param {string} instruction @param {number} id */
    async function automaticTarget(instruction, id) {
      if (aiScope.value === 'selection') {
        if (!selection) throw Error('没有可用选区，请选择当前章节，或重新选择文字后打开 AI');
        choose(selection); return true;
      }
      const file = A.state.filesMap.get(filePath);
      if (file && !/\.ditamap$/i.test(filePath) && aiScope.value !== 'manual') { chooseDocument(file, instruction); return true; }
      const result = await context.locate('manual', instruction, filePath);
      if (id !== generation || token !== A.api.token) return false;
      const remembered = await rememberManual(result.snapshot);
      if (id !== generation || token !== A.api.token) return false;
      manual = result.snapshot || null;
      manualRecovery = remembered;
      /** @type {Map<string,Candidate>} */
      const files = new Map();
      for (const hit of result.chapters) if (!files.has(hit.path)) files.set(hit.path, hit);
      if (!files.size && manual) for (const file of manual.files.values()) {
        try { core.inspect(file.current); files.set(file.path, { path: file.path, source: file.current, score: 0, text: file.path }); } catch { /* Non-topic dependencies are not edit targets. */ }
      }
      const hits = [...files.values()].sort((a, b) => b.score - a.score);
      if (hits.length === 1 || hits.length > 1 && hits[0].score > hits[1].score * 1.3 + 2) { chooseDocument(hits[0], instruction); return true; }
      get('aiCandidates').replaceChildren();
      for (const hit of hits.slice(0, 8)) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'ai-candidate'; button.textContent = candidateLabel(hit) + ' · ' + hit.text.slice(0, 160);
        button.addEventListener('click', () => { try { chooseDocument(hit, instruction); fresh(); generate(); } catch (error) { say(messageOf(error), true); } });
        get('aiCandidates').append(button);
      }
      say(hits.length ? '当前打开的是整份手册，有多个相关章节。先选一个章节，我会接着这条要求给出方案。' : '没有找到可编辑章节，请打开具体 Topic 后直接聊天。');
      return false;
    }
    async function locate() {
      if (targetChanged()) { say('请先切换到当前文档的新任务，或返回原任务文档。', true); return; }
      stop(); selected = null; manual = null; manualRecovery = null; scanRecovery = false; resetThread(); drawSource();
      const id = generation; busy = true; controls(); say('正在当前范围内定位原文…'); get('aiCandidates').replaceChildren();
      try {
        if (aiScope.value === 'selection') {
          if (!selection) throw Error('没有可用选区，请关闭后选择文字，或切换到章节/手册搜索');
          choose(selection); fresh(); return;
        }
        const query = aiSearch.value.trim() || aiReply.value.trim();
        if (!query) throw Error('请输入问题描述，或填写命令、参数等定位关键词');
        const scope = aiScope.value;
        if (scope !== 'topic' && scope !== 'manual') throw Error('请选择有效的查找范围。');
        const result = await context.locate(scope, query, filePath);
        if (id !== generation || token !== A.api.token) return;
        const remembered = await rememberManual(result.snapshot);
        if (id !== generation || token !== A.api.token) return;
        manual = result.snapshot || null;
        manualRecovery = remembered;
        for (const hit of result.hits) {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'ai-candidate';
          const title = document.createElement('strong'), excerpt = document.createElement('span');
          title.textContent = candidateLabel(hit); excerpt.textContent = hit.text.slice(0, 240); button.append(title, excerpt);
          button.addEventListener('click', () => { try { choose(hit); fresh(); if (aiReply.value.trim()) generate(); } catch (error) { selected = null; controls(); say(messageOf(error), true); } });
          button.setAttribute('aria-pressed', 'false'); get('aiCandidates').append(button);
        }
        say((result.hits.length ? '找到 ' + result.hits.length + ' 处候选，请选择需要修改的原文。' : '未找到匹配原文，请改用命令、参数或原文关键词。') + (result.truncated ? ' 已显示前 30 处，请缩小关键词范围。' : '') + (result.warnings.length ? ' ' + result.warnings.join('；') : ''));
      } catch (error) { if (id === generation) say(messageOf(error), true); }
      finally { if (id === generation) { busy = false; controls(); } }
    }
    /** @param {string} instruction @param {Turn} result */
    function appendTurn(instruction, result, record = true) {
      if (record) transcript.push({ kind: 'turn', instruction, summary: result.summary, questions: [...result.questions], blockedReason: result.blockedReason || '' });
      view.turn(get('aiConversation'), instruction, result);
    }
    /** @param {string} text */
    function appendActivity(text, record = true) {
      if (record) transcript.push({ kind: 'applied', text });
      const note = document.createElement('p'); note.className = 'ai-applied'; note.textContent = text; get('aiConversation').append(note);
    }
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'ai-return'; back.textContent = '返回 AI 提案';
    dialog.append(back);
    /** @type {{jump:HTMLElement,scroll:number}|null} */
    let preview = null;

    function restoreReview() {
      if (!preview) return;
      A.bodyNavigation.clearHighlight();
      dialog.classList.remove('ai-peek');
      dialog.scrollTop = preview.scroll;
      preview.jump.focus({ preventScroll: true });
      preview = null;
    }
    back.addEventListener('click', restoreReview);
    /** @param {import('./ai-contracts').AiAppliedResult} result @param {readonly string[]} [restored] */
    function renderResult(result, restored) {
      if (!selected) throw Error('请先定位要修改的原文。');
      const blocks = result.changes.length ? core.inspect(selected.source) : [];
      aiDiff.open = result.changes.length > 1 || result.changes.some(change => change.reviewFlags.length);
      get('aiReview').hidden = !result.changes.length;
      get('aiReviewTitle').textContent = '修改提案 · ' + result.changes.length + ' 处';
      const flags = [...new Set(result.changes.flatMap(change => change.reviewFlags))];
      get('aiTechnicalReview').hidden = !flags.length; get('aiTechnicalReview').textContent = '请核对技术信息：' + flags.join('、') + '。请逐项核实后勾选。未选修改会保留。';
      for (const change of result.changes) {
        const { row, input, jump, one } = view.changeRow(dialog.ownerDocument, change, selected.source, result.changes.length > 1);
        input.checked = !change.reviewFlags.length && (!restored || restored.includes(change.id));
        if (input.checked) checked.add(change.id);
        input.addEventListener('change', () => {
          if (input.checked) checked.add(change.id); else checked.delete(change.id);
          controls(); saveTask();
        });
        jump.addEventListener('click', async () => {
          const captured = selected;
          if (!captured) return;
          try {
            fresh();
            if (!docked) {
              preview = { jump, scroll: dialog.scrollTop };
              dialog.classList.add('ai-peek'); back.focus();
            }
            const block = core.target(captured.source, change.start, change.end, blocks);
            try { await A.bodyNavigation.node(captured.path, block.xmlPath, captured.source, change.text); }
            catch {
              if (captured !== selected) return;
              fresh();
              await A.navigateToSource(captured.path, change.start, change.end, captured.source.slice(change.start, change.end), captured.source);
            }
          } catch (error) { restoreReview(); say(messageOf(error), true); }
        });
        if (one) {
          const original = proposal;
          one.addEventListener('click', () => {
            if (original === proposal && input.checked) void apply('', change.id);
          });
        }
        get('aiChanges').append(row);
      }
      get('aiAcceptArea').hidden = !result.changes.length;
    }
    async function generate(applyCommand = '', draft = composer.capture()) {
      if (busy || connection.saving || (targetChanged() && !selected)) return;
      const { instruction } = draft;
      const id = ++generation, targetModel = aiModel.value.trim();
      try {
        fresh(); busy = true; controls(); say('正在结合当前内容处理这条要求…');
        if (!selected && !await automaticTarget(instruction, id)) return;
        if (id !== generation) return;
        fresh(); if (!selected || !thread) throw Error('请先打开要修改的章节');
        const captured = selected, workspaceToken = token, conversation = thread.context(instruction);
        const fileSnapshot = store.createDocument({ path: captured.path, content: captured.source });
        controller = new AbortController(); busy = true; controls(); say('正在按要求修改…可以先填写下一条要求。');
        const response = await A.api.request('/api/ai/propose', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ source: captured.source, start: captured.start, end: captured.end, instruction, targetModel, conversation, targetKind: captured.kind === 'document' ? 'document' : 'range', ...(captured.query !== undefined ? { query: captured.query } : {}) }) });
        if (!response.ok) throw Error(await A.api.error(response));
        const raw = await response.json(), result = core.applyResult(captured, raw);
        if (id !== generation) return;
        fresh();
        const next = result.changes.length ? store.createProposal({ file: fileSnapshot, workspaceToken, content: result.content, instruction }, A.validateXml) : null;
        thread.record(instruction, raw); clearResult(); proposal = next;
        appendTurn(instruction, raw); renderResult(result); aiTask.open = false; aiSource.open = false;
        draft.consume();
        say(result.changes.length ? '方案和修改提案已生成。可继续纠正，确认后应用。' : result.questions.length ? '直接补充这些信息，我会接着处理。' : result.blockedReason ? '当前范围的限制已说明，可继续调整要求。' : '可以继续纠正方案，或说“按这个改”执行方案。');
        if (applyCommand && proposal && !result.changes.some(change => change.reviewFlags.length)) { controller = null; busy = false; controls(); await apply(applyCommand, undefined, draft); }
        else if (applyCommand && proposal) { aiDiff.open = true; say('方案已生成具体修改，涉及技术信息变化，请先核对对照，再应用。'); }
      } catch (error) {
        if (id !== generation) return;
        const cancelled = error instanceof Error && error.name === 'AbortError';
        if (controller && !cancelled) failedTurn(draft);
        say(cancelled ? '已取消本轮，保留已有对话和提案。' : messageOf(error), !cancelled);
      } finally {
        if (id === generation) { controller = null; busy = false; controls(); scheduleSave(); if (get('aiConversation').children.length) composer.resume(); }
      }
    }
    /** @param {string} [command] @param {string} [only] @param {Draft} [draft] */
    async function apply(command = '', only, draft = composer.capture()) {
      if (!proposal || !selected || !thread || busy || connection.saving) return;
      if (!checked.size) { aiDiff.open = true; say('请先核对原文并勾选需要应用的修改。'); return; }
      const captured = selected, history = thread.context(), id = ++generation;
      try {
        fresh(); busy = true; controls();
        if (only !== undefined && !checked.has(only)) throw Error('请先核实并勾选这处修改。');
        if (!history.previousResult) throw Error('提案已过期，请重新生成。');
        const split = core.partition(captured, history.previousResult, only === undefined ? checked : new Set([only]));
        /** @param {string} before @param {string} content */
        const bind = (before, content) => store.createProposal({ file: store.createDocument({ path: captured.path, content: before }), workspaceToken: token, content }, A.validateXml);
        const pending = bind(captured.source, split.accepted.content);
        const remaining = split.remaining && bind(pending.after, split.result.content);
        const continuation = split.remaining && conversationCore.create(split.next, { instructions: history.instructions, previousResult: split.remaining });
        let revisedManual, recovery;
        if (manual && remaining) {
          const files = new Map(manual.files);
          const original = files.get(pending.path);
          if (!original) throw Error('章节已从手册中移除，请重新定位。');
          files.set(pending.path, { ...original, current: pending.after });
          revisedManual = { ...manual, files, content: manual.path === pending.path ? pending.after : manual.content };
          recovery = await rememberManual(revisedManual);
          if (id !== generation) return;
          fresh();
        }
        let file = A.state.filesMap.get(pending.path);
        if (!file) { await A.openFile(pending.path); file = A.state.filesMap.get(pending.path); }
        if (id !== generation) return;
        fresh(); applying = true;
        try { store.applyProposal(pending, { file, workspaceToken: A.api.token }, A.validateXml, A.setFileContent); }
        finally { applying = false; }
        if (remaining && split.remaining && continuation) {
          clearResult(); selected = { path: pending.path, ...split.next }; thread = continuation;
          manual = revisedManual || null; manualRecovery = recovery || null;
          scanTask?.partial();
          proposal = remaining; renderResult(split.result, []); aiDiff.open = true; drawSource();
          if (command) draft.consume();
          const message = '已应用 ' + split.accepted.changes.length + ' 处，剩余 ' + split.result.changes.length + ' 处待核对。可撤销，保存后写入文件。';
          appendActivity(message); say(message); return;
        }
        clearResult(); manual = null; manualRecovery = null; scanRecovery = false;
        try {
          selected = { path: pending.path, ...(captured.kind === 'document' ? core.documentTarget(pending.after, captured.query) : core.target(pending.after, captured.start, captured.end + pending.after.length - pending.before.length)) };
          thread = conversationCore.create(selected, { instructions: history.instructions, previousResult: { ...history.previousResult, edits: [] } });
        } catch { selected = null; thread = null; /* A deliberately emptied range has no editable text left. */ }
        drawSource();
        if (command) draft.consume();
        appendActivity((command ? '已按“' + command + '”应用修改' : '以上修改已应用到编辑区') + ' · 可撤销');
        say(selected ? '已应用，可继续对话修改同一位置；正常保存才写入文件。' : '已应用，此处已无可编辑文字，请重新定位。');
        A.setStatus('AI 修改已应用 · 可撤销 · 请核对后保存');
        if (scanTask) {
          const completed = scanTask; scanTask = null;
          close(); completed.applied();
        }
      } catch (error) { if (id === generation) say(messageOf(error), true); }
      finally { if (id === generation) { busy = false; controls(); saveTask(); if (selected) composer.resume(); } }
    }
    async function show() {
      if (dialog.open && docked) { aiReply.focus(); return; }
      if (document.querySelector('dialog[open]')) return;
      saveTask();
      let capturedSelection = null, warning = ''; const nextPath = context.currentPath() || A.state.selectedMap || '';
      try { capturedSelection = context.captureSelection(); } catch (error) { warning = messageOf(error); }
      let resume = Boolean(selected && token === A.api.token && (filePath === nextPath || selected.path === nextPath));
      if (resume && selected && capturedSelection && (selected.path !== capturedSelection.path || selected.start !== capturedSelection.start || selected.end !== capturedSelection.end)) resume = false;
      if (resume) try { fresh(); } catch { resume = false; }
      stop(); opener = document.activeElement;
      taskOwner = identity(A.state.activePath || nextPath);
      if (!resume) {
        if (token && (token !== A.api.token || filePath !== nextPath)) aiReply.value = '';
        selected = null; manual = null; manualRecovery = null; scanRecovery = false; token = A.api.token; filePath = nextPath; selection = capturedSelection; resetThread();
        get('aiCandidates').replaceChildren(); aiScope.value = selection ? 'selection' : /\.ditamap$/i.test(filePath) ? 'manual' : 'topic';
        if (selection) choose(selection); else { drawSource(); say(warning || '', Boolean(warning)); }
      }
      drawSource(); dialog.showModal(); aiReply.focus();
      const id = ++opening;
      try {
        busy = !resume; controls();
        if (!resume && !capturedSelection) await restoreTask(id);
        if (id !== opening || !dialog.open) return;
        const response = await A.api.request('/api/ai/config'); if (!response.ok) throw Error(await A.api.error(response));
        const value = await response.json(); if (id !== opening || !dialog.open) return;
        configuration = value; renderConfiguration();
      } catch (error) { if (id === opening) get('aiProvider').textContent = messageOf(error); }
      finally { if (id === opening) { busy = false; storageMessage(); controls(); } }
    }
    function close(closePanel = true) {
      restoreReview(); saveTask();
      const wasDocked = docked;
      opening++; stop(); dialog.close(); undock();
      if (wasDocked && closePanel) A.shell.closePanel({restoreFocus:false});
      const previous = opener; opener = null;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    }
    function send() {
      if (busy || connection.saving) return;
      const instruction = aiReply.value.trim();
      // An explicit user command can apply the already visible proposal through
      // exactly the same guarded operation as the Apply button. Never inspect
      // model text for this command, or infer consent from an ambiguous "好".
      if (/^(?:应用这版|应用修改|按这个改|就按这个改)[。！!]?$/u.test(instruction)) {
        if (failedDraft) {
          say(proposal ? '本轮生成失败。若要应用上一轮提案，请核对后点击提案旁的应用按钮。' : '本轮生成失败，请先重试或重新说明修改要求。', true);
          return;
        }
        if (proposal) return apply(instruction);
        if (thread?.context().previousResult?.questions.length === 0) return generate(instruction);
        say('当前没有可应用的修改，请先补充缺少的信息或说明具体修改要求。', true); return;
      }
      return generate();
    }
    aiRetryTurn.addEventListener('click', () => {
      if (failedDraft && !aiRetryTurn.disabled) void generate('', failedDraft);
    });
    control('aiClose', HTMLButtonElement).addEventListener('click', () => close());
    aiPin.addEventListener('click', toggleDock);
    aiUseCurrent.addEventListener('click', async () => {
      if (!docked || busy || connection.saving) return;
      saveTask(); stop(); taskOwner = identity(A.state.activePath); filePath = A.state.activePath;
      selected = selection = manual = null; manualRecovery = null; scanRecovery = false;
      resetThread(); aiReply.value = ''; aiSearch.value = ''; aiModel.value = '';
      get('aiCandidates').replaceChildren(); aiScope.value = /\.ditamap$/i.test(filePath) ? 'manual' : 'topic';
      const ticket = ++opening; busy = true; controls();
      try { if (!await restoreTask(ticket) && ticket === opening) { drawSource(); say('已切换任务，可直接输入要求。'); } }
      finally { if (ticket === opening) { busy = false; controls(); aiReply.focus(); } }
    });
    A.events.on('file:opened', () => { if (docked) controls(); });
    A.events.on('file:closed', () => { if (docked) controls(); });
    function configure() {
      if (scanner.running()) { A.setStatus('全文扫描正在使用当前模型，完成或停止后可调整连接。'); return; }
      connection.open();
    }
    aiSettingsButton.addEventListener('click', configure);
    aiScanButton.addEventListener('click', () => { close(); scanner.open(); });
    aiLocate.addEventListener('click', locate);
    aiApply.addEventListener('click', () => apply());
    aiCancel.addEventListener('click', () => { stop(); saveTask(); say('已取消本轮，保留已有对话和提案。'); });
    control('aiReject', HTMLButtonElement).addEventListener('click', () => {
      if (selected && thread) thread = conversationCore.create(selected, { instructions: thread.context().instructions, previousResult: { summary: '用户已放弃上一版提案，请根据接下来的要求重新修改。', questions: [], edits: [] } });
      clearResult(); saveTask(); say('已放弃当前提案，保留对话；可在下方继续说明。');
    });
    aiNewTask.addEventListener('click', () => {
      const draft = recoveryBlocked ? aiReply.value : '';
      if (taskOwner) taskStore.remove(taskOwner);
      if (selected?.kind === 'document' || recoveryBlocked) { filePath = selected?.path || filePath; selected = selection = manual = null; aiScope.value = /\.ditamap$/i.test(filePath) ? 'manual' : 'topic'; }
      manualRecovery = null; scanRecovery = false; resetThread(); aiReply.value = draft; storageMessage(); drawSource(); controls(); scheduleSave(); aiReply.focus(); say('可以直接输入新的修改要求。');
    });
    aiSearch.addEventListener('input', scheduleSave);
    aiModel.addEventListener('input', () => { if (get('aiConversation').children.length) resetThread(); else failedTurn(null); controls(); scheduleSave(); });
    document.querySelectorAll('[data-ai-start]').forEach(button => button.addEventListener('click', () => { aiReply.value = button.getAttribute('data-ai-start') || ''; controls(); send(); }));
    aiScope.addEventListener('change', () => { const expanded = aiTask.open; selected = null; manual = null; manualRecovery = null; scanRecovery = false; resetThread(); aiTask.open = expanded; drawSource(); get('aiCandidates').replaceChildren(); scheduleSave(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (preview) restoreReview(); else close(); });
    dialog.addEventListener('close', () => { if (!dialog.open && opener) close(); });
    A.events.on('workspace:willChange', () => { saveTask(); clearTimeout(saveTimer); taskOwner = null; stop(); selected = selection = manual = null; manualRecovery = null; scanRecovery = false; resetThread(); aiReply.value = ''; aiModel.value = ''; close(); });
    A.events.on('document:changed', () => {
      if (!dialog.open || !selected || applying) return;
      try { fresh(); } catch (error) { stop(); recoveryBlocked = messageOf(error); recoveryMessage(messageOf(error) + '；旧提案只供查看，请以当前原文开始新任务。', true); controls(); saveTask(); say(messageOf(error), true); }
    });
    root.addEventListener('pagehide', saveTask); root.addEventListener('beforeunload', saveTask);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveTask(); });
    return { show, configure };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiAuthoring = api;
})(typeof window === 'undefined' ? globalThis : window);
