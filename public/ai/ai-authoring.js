'use strict';
(function (root) {
  function createController(A) {
    const core = root.DitaAiEditCore, store = root.DitaDocumentStore, conversationCore = root.DitaAiConversation;
    const context = root.DitaAiContext.createContext(A), get = id => document.getElementById(id), dialog = get('aiDialog');
    let selected = null, proposal = null, selection = null, filePath = '', token = '', manual = null, thread = null, scanTask = null;
    let controller = null, generation = 0, opening = 0, configuration = null, opener = null, busy = false, applying = false;
    let transcript = [], taskOwner = null, saveTimer, manualRecovery = null, scanRecovery = false, recoveryBlocked = '';
    const checked = new Set();
    const home = dialog.parentNode, anchor = dialog.nextSibling;
    let docked = false;
    function undock() {
      if (!docked) return;
      docked = false; dialog.classList.remove('ai-docked');
      home.insertBefore(dialog, anchor);
      get('aiPin').textContent = '固定侧栏';
      get('aiUseCurrent').hidden = true;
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
        get('aiPin').textContent = '独立窗口'; dialog.show();
      } else {
        undock(); A.shell.closePanel({restoreFocus:false}); dialog.showModal();
      }
      dialog.scrollTop = scroll; get('aiReply').focus({preventScroll:true}); controls();
    }
    let storage;
    try { storage = root.localStorage; } catch { /* The task store exposes a visible fallback. */ }
    const taskStore = root.DitaAiTaskStore.createTaskStore(storage);
    const identity = path => ({ root: A.state.root, branch: A.state.currentBranch, path });
    function storageMessage() { get('aiTaskStorageWarning').textContent = taskStore.warning; get('aiTaskStorageWarning').hidden = !taskStore.warning; }
    function saveTask() {
      clearTimeout(saveTimer);
      if (!taskOwner || taskOwner.root !== A.state.root || taskOwner.branch !== A.state.currentBranch || !filePath) return;
      taskStore.save(taskOwner, { filePath, scope: get('aiScope').value, reply: get('aiReply').value, search: get('aiSearch').value, model: get('aiModel').value,
        target: selected && { path: selected.path, source: selected.source, start: selected.start, end: selected.end, kind: selected.kind === 'document' ? 'document' : 'range', query: selected.query || '' },
        history: selected && thread ? thread.context() : null, transcript, checked: [...checked], proposal: Boolean(proposal), manual: manualRecovery, fromScan: Boolean(scanTask) || scanRecovery });
      storageMessage();
    }
    function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveTask, 250); }
    async function rememberManual(snapshot) {
      if (!snapshot) return null;
      try { return { path: snapshot.path, stamp: await root.DitaAiTaskStore.fingerprint(snapshot, root.DitaBrowserFiles.sha256) }; }
      catch { return { path: snapshot.path, stamp: null }; }
    }
    function recoveryMessage(message, stale = false) { get('aiRecoveryStatus').textContent = message; get('aiRecoveryStatus').hidden = !message; get('aiRecoveryStatus').classList.toggle('is-stale', stale); }
    async function restoreTask(ticket) {
      const saved = taskStore.load(taskOwner); storageMessage();
      if (!saved) return false;
      const workspace = A.api.token;
      let captured = null, blocked = saved.fromScan ? '扫描来源需要重新核对，请从扫描报告重新选择，或基于当前原文开始新任务。' : '';
      try {
        if (saved.selected) {
          const current = await A.manual.capture(saved.selected.path);
          if (current.content !== saved.selected.source) blocked = '原文已变化，旧提案只供查看。可先恢复文档草稿再重新打开 AI，或基于当前原文开始新任务。';
        }
        if (saved.manual) {
          captured = await A.manual.capture(saved.manual.path);
          const latest = await rememberManual(captured);
          if (!saved.manual.stamp || latest.stamp !== saved.manual.stamp) blocked = '关联手册或型号设置已变化，旧提案只供查看，请基于当前原文开始新任务。';
        }
      } catch { blocked = '当前无法核对原文或关联来源，旧提案只供查看，请重新定位或开始新任务。'; }
      if (ticket !== opening || workspace !== A.api.token || !dialog.open) return false;
      selected = saved.selected; manual = captured; manualRecovery = saved.manual; scanRecovery = saved.fromScan; scanTask = null;
      filePath = saved.filePath; token = workspace; selection = selected && { path: selected.path, source: selected.source, start: selected.start, end: selected.end };
      thread = selected ? conversationCore.create(selected, saved.history) : null;
      get('aiReply').value = saved.reply; get('aiSearch').value = saved.search; get('aiModel').value = saved.model; get('aiScope').value = saved.scope;
      transcript = saved.transcript; get('aiConversation').replaceChildren(); get('aiConversation').hidden = !transcript.length; clearResult();
      for (const item of transcript) {
        if (item.kind === 'turn') appendTurn(item.instruction, item, false);
        else appendActivity(item.text, false);
      }
      if (selected && saved.proposal) {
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
      path: () => filePath, available: () => configuration?.available && !connection.saving,
      configuration: () => ({ model: configuration?.model, baseUrl: configuration?.baseUrl, rulesVersion: configuration?.rulesVersion }),
      prepare: prepareScanEdit, activity: controls
    });
    const say = (text, failure = false) => { for (const id of ['aiStatus', 'aiReplyStatus']) { get(id).textContent = text; get(id).classList.toggle('is-error', failure); } };
    function renderConfiguration() {
      get('aiProvider').textContent = configuration?.available ? configuration.model + ' · ' + (configuration.persisted ? '连接已保存' : '使用启动配置') : '尚未配置模型，点击右上角“模型设置”配置一次即可。';
      get('aiProvider').title = configuration?.destination || configuration?.message || '';
      connection.sync(configuration || {});
    }
    const targetChanged = () => docked && Boolean(A.state.activePath && A.state.activePath !== (selected?.path || filePath));
    function controls() {
      const locked = busy || connection.saving, continued = Boolean(get('aiConversation').children.length);
      get('aiNewTask').hidden = !continued && !recoveryBlocked && !taskStore.warning; get('aiNewTask').disabled = locked;
      get('aiNewTask').textContent = recoveryBlocked ? '以当前原文开始新任务' : '新任务';
      get('aiPin').disabled = locked;
      get('aiUseCurrent').hidden = !targetChanged();
      get('aiUseCurrent').disabled = locked;
      get('aiLocate').disabled = locked; get('aiCancel').hidden = !busy;
      get('aiChanges').querySelectorAll('input,button').forEach(node => { node.disabled = locked || Boolean(recoveryBlocked); });
      get('aiApply').textContent = '应用已选 ' + checked.size + ' 处';
      get('aiApply').disabled = locked || !checked.size || !proposal || Boolean(recoveryBlocked); get('aiInputs').disabled = locked; get('aiSettingsButton').disabled = locked || scanner.running();
      get('aiScanButton').disabled = locked || !filePath || !configuration;
      get('aiComposer').hidden = false; get('aiReply').disabled = connection.saving;
      get('aiStatus').hidden = true; get('aiWelcome').hidden = continued || busy;
      get('aiSend').disabled = locked || (targetChanged() && !selected) || Boolean(recoveryBlocked) || !configuration?.available || !filePath || !get('aiReply').value.trim();
      dialog.setAttribute('aria-busy', String(busy));
    }
    function clearResult() { checked.clear(); proposal = null; get('aiReview').hidden = true; get('aiChanges').replaceChildren(); controls(); }
    function resetThread() {
      scanTask = null; transcript = []; recoveryBlocked = ''; recoveryMessage('');
      thread = selected ? conversationCore.create(selected) : null;
      get('aiConversation').replaceChildren(); get('aiConversation').hidden = true;
      get('aiTask').open = false; clearResult();
    }
    function stop() { generation++; controller?.abort(); controller = null; busy = false; controls(); }
    function fresh() {
      if (recoveryBlocked) throw Error(recoveryBlocked);
      if (token !== A.api.token) throw Error('工作区已切换，请重新打开 AI 修订');
      scanTask?.check();
      if (manual && !A.manual.current(manual)) throw Error('手册内容或型号配置已变化，请重新定位');
      const file = selected && A.state.filesMap.get(selected.path);
      if (file && file.current !== selected.source) throw Error('原文已变化，请重新选择并生成修改');
    }
    function drawSource() {
      get('aiContextLabel').textContent = selected ? (selected.kind === 'document' ? '当前章节 · ' : '当前选区 · ') + selected.path + (selected.truncated ? ' · 本轮聚焦相关片段' : '') : '当前文档 · ' + (filePath || '请先打开文档');
      get('aiSource').hidden = !selected;
      if (!selected) return;
      get('aiOriginal').textContent = selected.text;
      get('aiLocation').textContent = selected.path + ' · 第 ' + selected.source.slice(0, selected.start).split('\n').length + ' 行';
      const conditions = [...new Set(selected.parts.flatMap(part => part.conditions || selected.conditions))];
      get('aiConditions').textContent = selected.kind === 'document' ? '保留各片段原有适用条件，具体变化见修改对照。' : conditions.length ? '选区包含适用条件：' + conditions.join('；') + '（按片段保留）' : '共享原文：修改时保留文字中的型号差异。';
    }
    function choose(hit) {
      selected = { path: hit.path, ...core.target(hit.source, hit.start, hit.end) };
      resetThread(); drawSource(); say('已选定原文。说明要求后即可修改，后续可以直接接着对话。'); controls();
      get('aiSource').open = false;
    }
    function prepareScanEdit(hit, finding, task) {
      if (document.querySelector('dialog[open]')) throw Error('请先关闭当前窗口。');
      task.check();
      saveTask(); stop(); opener = document.activeElement;
      taskOwner = identity(A.state.activePath || hit.path); manualRecovery = null; scanRecovery = true;
      token = A.api.token; filePath = hit.path; selection = hit; manual = null;
      choose(hit); scanTask = task; fresh();
      get('aiScope').value = 'selection';
      get('aiCandidates').replaceChildren(); get('aiModel').value = '';
      const input = get('aiReply');
      dialog.showModal();
      if (finding.category === 'wording') {
        input.value = '请只修订当前选中的原文，保留所有技术事实和型号范围。扫描问题：' + finding.summary + '。建议：' + finding.suggestion;
        controls(); void generate();
      } else {
        input.value = '';
        get('aiSource').open = true;
        say('已选定修订位置。请核对「' + finding.summary + '」，然后在下方写明以哪处为准或填写核实结果。');
        controls(); queueMicrotask(() => input.focus({ preventScroll: true }));
      }
    }
    function chooseDocument(file, query) {
      selected = { path: file.path, ...core.documentTarget(file.source ?? file.current, query) };
      resetThread(); drawSource(); get('aiSource').open = false; get('aiCandidates').replaceChildren();
    }
    const scopeCache = new WeakMap();
    function candidateLabel(hit) {
      const conditions = new Set(hit.conditions);
      if (manual) {
        const scan = root.DitaAiScanCore;
        if (!scopeCache.has(manual)) scopeCache.set(manual, { map: scan.mapScopes(manual.map), notes: new Map() });
        const cache = scopeCache.get(manual), variants = [...(cache.map.get(hit.path) || [])];
        if (variants.some(Boolean)) conditions.add('目录引用 · ' + variants.map(v => v || '无条件').join(' 或 '));
        if (!cache.notes.has(hit.path)) cache.notes.set(hit.path, scan.noteScopes({ path: hit.path, current: hit.source }, manual.noteRules?.config));
        for (const [path, label] of cache.notes.get(hit.path)) {
          if (hit.xmlPath === path || hit.xmlPath?.startsWith(path + '/') || path.startsWith(hit.xmlPath + '/')) conditions.add(label);
        }
      }
      return [hit.title, hit.path, [...conditions].join(' / ') || '片段未声明条件'].filter(Boolean).join(' · ');
    }
    async function automaticTarget(instruction, id) {
      if (get('aiScope').value === 'selection') {
        if (!selection) throw Error('没有可用选区，请选择当前章节，或重新选择文字后打开 AI');
        choose(selection); return true;
      }
      const file = A.state.filesMap.get(filePath);
      if (file && !/\.ditamap$/i.test(filePath) && get('aiScope').value !== 'manual') { chooseDocument(file, instruction); return true; }
      const result = await context.locate('manual', instruction, filePath);
      if (id !== generation || token !== A.api.token) return false;
      const remembered = await rememberManual(result.snapshot);
      if (id !== generation || token !== A.api.token) return false;
      manual = result.snapshot || null;
      manualRecovery = remembered;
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
        button.addEventListener('click', () => { try { chooseDocument(hit, instruction); fresh(); generate(true); } catch (error) { say(error.message, true); } });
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
        if (get('aiScope').value === 'selection') {
          if (!selection) throw Error('没有可用选区，请关闭后选择文字，或切换到章节/手册搜索');
          choose(selection); fresh(); return;
        }
        const query = get('aiSearch').value.trim() || get('aiReply').value.trim();
        if (!query) throw Error('请输入问题描述，或填写命令、参数等定位关键词');
        const result = await context.locate(get('aiScope').value, query, filePath);
        if (id !== generation || token !== A.api.token) return;
        const remembered = await rememberManual(result.snapshot);
        if (id !== generation || token !== A.api.token) return;
        manual = result.snapshot || null;
        manualRecovery = remembered;
        for (const hit of result.hits) {
          const button = document.createElement('button'); button.type = 'button'; button.className = 'ai-candidate';
          const title = document.createElement('strong'), excerpt = document.createElement('span');
          title.textContent = candidateLabel(hit); excerpt.textContent = hit.text.slice(0, 240); button.append(title, excerpt);
          button.addEventListener('click', () => { try { choose(hit); fresh(); if (get('aiReply').value.trim()) generate(true); } catch (error) { selected = null; controls(); say(error.message, true); } });
          button.setAttribute('aria-pressed', 'false'); get('aiCandidates').append(button);
        }
        say((result.hits.length ? '找到 ' + result.hits.length + ' 处候选，请选择需要修改的原文。' : '未找到匹配原文，请改用命令、参数或原文关键词。') + (result.truncated ? ' 已显示前 30 处，请缩小关键词范围。' : '') + (result.warnings.length ? ' ' + result.warnings.join('；') : ''));
      } catch (error) { if (id === generation) say(error.message, true); }
      finally { if (id === generation) { busy = false; controls(); } }
    }
    function appendTurn(instruction, result, record = true) {
      if (record) transcript.push({ kind: 'turn', instruction, summary: result.summary, questions: [...result.questions], blockedReason: result.blockedReason || '' });
      const log = get('aiConversation'); log.hidden = false;
      get('aiQuestions')?.removeAttribute('id');
      for (const [who, text] of [['user', instruction], ['assistant', result.summary]]) {
        const item = document.createElement('article'), heading = document.createElement('strong'), message = document.createElement('p');
        item.className = 'ai-turn ai-turn-' + who; heading.textContent = who === 'user' ? '你' : 'AI'; message.textContent = text;
        item.append(heading, message);
        if (who === 'assistant') {
          const questions = document.createElement('ul'); questions.id = 'aiQuestions';
          for (const question of result.questions) { const li = document.createElement('li'); li.textContent = question; questions.append(li); }
          item.append(questions);
          if (result.blockedReason) { const note = document.createElement('p'); note.textContent = result.blockedReason; item.append(note); }
        }
        log.append(item);
      }
    }
    function appendActivity(text, record = true) {
      if (record) transcript.push({ kind: 'applied', text });
      const note = document.createElement('p'); note.className = 'ai-applied'; note.textContent = text; get('aiConversation').append(note);
    }
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'ai-return'; back.textContent = '返回 AI 提案';
    dialog.append(back);
    let preview = null;
    function restoreReview() {
      if (!preview) return;
      dialog.classList.remove('ai-peek');
      dialog.scrollTop = preview.scroll;
      preview.jump.focus({ preventScroll: true });
      preview = null;
    }
    back.addEventListener('click', restoreReview);
    function highlight(node, value, other) {
      const a = Array.from(value), b = Array.from(other);
      let first = 0, last = 0;
      while (first < Math.min(a.length, b.length) && a[first] === b[first]) first++;
      while (last < Math.min(a.length, b.length) - first && a.at(-1-last) === b.at(-1-last)) last++;
      const mark = document.createElement('mark');
      mark.textContent = a.slice(first, a.length-last).join('') || (value ? '' : '（删除文字）');
      node.append(a.slice(0, first).join(''), mark, a.slice(a.length-last).join(''));
    }
    function renderResult(result, restored) {
      const blocks = result.changes.length ? core.inspect(selected.source) : [];
      get('aiDiff').open = result.changes.length > 1 || result.changes.some(change => change.reviewFlags.length);
      get('aiReview').hidden = !result.changes.length;
      get('aiReviewTitle').textContent = '修改提案 · ' + result.changes.length + ' 处';
      const flags = [...new Set(result.changes.flatMap(change => change.reviewFlags))];
      get('aiTechnicalReview').hidden = !flags.length; get('aiTechnicalReview').textContent = '请核对技术信息：' + flags.join('、') + '。请逐项核实后勾选。未选修改会保留。';
      for (const change of result.changes) {
        const row = document.createElement('div'); row.className = 'ai-change';
        const location = document.createElement('p'); location.className = 'ai-change-location'; location.textContent = '第 ' + selected.source.slice(0, change.start).split('\n').length + ' 行' + (change.conditions?.length ? ' · ' + change.conditions.join('；') : ''); row.append(location);
        const label = document.createElement('label'), input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !change.reviewFlags.length && (!restored || restored.includes(change.id));
        if (input.checked) checked.add(change.id);
        label.append(input, change.reviewFlags.length ? '已核实 · ' + change.reviewFlags.join('、') : '采纳此处');
        location.append(label);
        input.addEventListener('change', () => {
          if (input.checked) checked.add(change.id); else checked.delete(change.id);
          controls(); saveTask();
        });
        const jump = document.createElement('button'); jump.type = 'button'; jump.textContent = '定位原文';
        jump.addEventListener('click', async () => {
          const captured = selected;
          try {
            fresh();
            if (!docked) {
              preview = { jump, scroll: dialog.scrollTop };
              dialog.classList.add('ai-peek'); back.focus();
            }
            const block = core.target(captured.source, change.start, change.end, blocks);
            try { await A.bodyNavigation.node(captured.path, block.xmlPath, captured.source); }
            catch {
              if (captured !== selected) return;
              fresh();
              await A.navigateToSource(captured.path, change.start, change.end, captured.source.slice(change.start, change.end));
            }
          } catch (error) { restoreReview(); say(error.message, true); }
        });
        location.append(jump);
        for (const [label, value, name] of [['原文', change.text, 'before'], ['修改后', change.after, 'after']]) {
          const cell = document.createElement('div'), heading = document.createElement('strong'), text = document.createElement('pre');
          cell.className = 'ai-' + name; heading.textContent = label; highlight(text, value, name === 'before' ? change.after : change.text); cell.append(heading, text); row.append(cell);
        }
        get('aiChanges').append(row);
      }
      get('aiAcceptArea').hidden = !result.changes.length;
    }
    async function generate(followup = true, applyCommand = '') {
      if (busy || connection.saving || (targetChanged() && !selected)) return;
      const input = get('aiReply'), instruction = input.value.trim();
      const id = ++generation, targetModel = get('aiModel').value.trim();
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
        appendTurn(instruction, raw); renderResult(result); get('aiTask').open = false; get('aiSource').open = false;
        if (followup && input.value.trim() === instruction) input.value = '';
        say(result.changes.length ? '方案和修改提案已生成。可继续纠正，确认后应用。' : result.questions.length ? '直接补充这些信息，我会接着处理。' : result.blockedReason ? '当前范围的限制已说明，可继续调整要求。' : '可以继续纠正方案，或说“按这个改”执行方案。');
        if (applyCommand && proposal && !result.changes.some(change => change.reviewFlags.length)) { controller = null; busy = false; controls(); await apply(applyCommand); }
        else if (applyCommand && proposal) { get('aiDiff').open = true; say('方案已生成具体修改，涉及技术信息变化，请先核对对照，再应用。'); }
      } catch (error) { if (id === generation) say(error.name === 'AbortError' ? '已取消本轮，保留已有对话和提案。' : error.message, error.name !== 'AbortError'); }
      finally {
        if (id === generation) { controller = null; busy = false; controls(); scheduleSave(); if (get('aiConversation').children.length) { get('aiReply').focus({ preventScroll: true }); dialog.scrollTop = dialog.scrollHeight; } }
      }
    }
    async function apply(command = '') {
      if (!proposal || busy || connection.saving) return;
      if (!checked.size) { get('aiDiff').open = true; say('请先核对原文并勾选需要应用的修改。'); return; }
      const captured = selected, history = thread.context(), id = ++generation;
      try {
        fresh(); busy = true; controls();
        const split = core.partition(captured, history.previousResult, checked);
        const bind = (before, content) => store.createProposal({ file: store.createDocument({ path: captured.path, content: before }), workspaceToken: token, content }, A.validateXml);
        const pending = bind(captured.source, split.accepted.content);
        const remaining = split.remaining && bind(pending.after, split.result.content);
        const continuation = remaining && conversationCore.create(split.next, { instructions: history.instructions, previousResult: split.remaining });
        let revisedManual, recovery;
        if (manual && remaining) {
          const files = new Map(manual.files);
          files.set(pending.path, { ...files.get(pending.path), current: pending.after });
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
        if (remaining) {
          clearResult(); selected = { path: pending.path, ...split.next }; thread = continuation;
          manual = revisedManual || null; manualRecovery = recovery || null;
          scanTask?.partial();
          proposal = remaining; renderResult(split.result, []); get('aiDiff').open = true; drawSource();
          if (command && get('aiReply').value.trim() === command) get('aiReply').value = '';
          const message = '已应用 ' + split.accepted.changes.length + ' 处，剩余 ' + split.result.changes.length + ' 处待核对。可撤销，保存后写入文件。';
          appendActivity(message); say(message); return;
        }
        clearResult(); manual = null; manualRecovery = null; scanRecovery = false;
        try {
          selected = { path: pending.path, ...(captured.kind === 'document' ? core.documentTarget(pending.after, captured.query) : core.target(pending.after, captured.start, captured.end + pending.after.length - pending.before.length)) };
          thread = conversationCore.create(selected, { instructions: history.instructions, previousResult: { ...history.previousResult, edits: [] } });
        } catch { selected = null; thread = null; /* A deliberately emptied range has no editable text left. */ }
        drawSource();
        if (command && get('aiReply').value.trim() === command) get('aiReply').value = '';
        appendActivity((command ? '已按“' + command + '”应用修改' : '以上修改已应用到编辑区') + ' · 可撤销');
        say(selected ? '已应用，可继续对话修改同一位置；正常保存才写入文件。' : '已应用，此处已无可编辑文字，请重新定位。');
        A.setStatus('AI 修改已应用 · 可撤销 · 请核对后保存');
        if (scanTask) {
          const completed = scanTask; scanTask = null;
          close(); completed.applied();
        }
      } catch (error) { if (id === generation) say(error.message, true); }
      finally { if (id === generation) { busy = false; controls(); saveTask(); if (selected) get('aiReply').focus({ preventScroll: true }); } }
    }
    async function show() {
      if (dialog.open && docked) { get('aiReply').focus(); return; }
      if (document.querySelector('dialog[open]')) return;
      saveTask();
      let capturedSelection = null, warning = ''; const nextPath = context.currentPath() || A.state.selectedMap || '';
      try { capturedSelection = context.captureSelection(); } catch (error) { warning = error.message; }
      let resume = Boolean(selected && token === A.api.token && (filePath === nextPath || selected.path === nextPath));
      if (resume && capturedSelection && (selected.path !== capturedSelection.path || selected.start !== capturedSelection.start || selected.end !== capturedSelection.end)) resume = false;
      if (resume) try { fresh(); } catch { resume = false; }
      stop(); opener = document.activeElement;
      taskOwner = identity(A.state.activePath || nextPath);
      if (!resume) {
        if (token && (token !== A.api.token || filePath !== nextPath)) get('aiReply').value = '';
        selected = null; manual = null; manualRecovery = null; scanRecovery = false; token = A.api.token; filePath = nextPath; selection = capturedSelection; resetThread();
        get('aiCandidates').replaceChildren(); get('aiScope').value = selection ? 'selection' : /\.ditamap$/i.test(filePath) ? 'manual' : 'topic';
        if (selection) choose(selection); else { drawSource(); say(warning || '', Boolean(warning)); }
      }
      drawSource(); dialog.showModal(); get('aiReply').focus();
      const id = ++opening;
      try {
        busy = !resume; controls();
        if (!resume && !capturedSelection) await restoreTask(id);
        if (id !== opening || !dialog.open) return;
        const response = await A.api.request('/api/ai/config'); if (!response.ok) throw Error(await A.api.error(response));
        const value = await response.json(); if (id !== opening || !dialog.open) return;
        configuration = value; renderConfiguration();
      } catch (error) { if (id === opening) get('aiProvider').textContent = error.message; }
      finally { if (id === opening) { busy = false; storageMessage(); controls(); } }
    }
    function close(closePanel = true) {
      restoreReview(); saveTask();
      const wasDocked = docked;
      opening++; stop(); dialog.close(); undock();
      if (wasDocked && closePanel) A.shell.closePanel({restoreFocus:false});
      const previous = opener; opener = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    }
    function send() {
      if (busy || connection.saving) return;
      const instruction = get('aiReply').value.trim();
      // An explicit user command can apply the already visible proposal through
      // exactly the same guarded operation as the Apply button. Never inspect
      // model text for this command, or infer consent from an ambiguous "好".
      if (/^(?:应用这版|应用修改|按这个改|就按这个改)[。！!]?$/u.test(instruction)) {
        if (proposal) return apply(instruction);
        if (thread?.context().previousResult && !thread.context().previousResult.questions.length) return generate(true, instruction);
        say('当前没有可应用的修改，请先补充缺少的信息或说明具体修改要求。', true); return;
      }
      return generate(true);
    }
    get('aiButton').addEventListener('mousedown', event => event.preventDefault());
    get('aiButton').addEventListener('click', show); get('aiClose').addEventListener('click', () => close());
    get('aiPin').addEventListener('click', toggleDock);
    get('aiUseCurrent').addEventListener('click', async () => {
      if (!docked || busy || connection.saving) return;
      saveTask(); stop(); taskOwner = identity(A.state.activePath); filePath = A.state.activePath;
      selected = selection = manual = null; manualRecovery = null; scanRecovery = false;
      resetThread(); get('aiReply').value = ''; get('aiSearch').value = ''; get('aiModel').value = '';
      get('aiCandidates').replaceChildren(); get('aiScope').value = /\.ditamap$/i.test(filePath) ? 'manual' : 'topic';
      const ticket = ++opening; busy = true; controls();
      try { if (!await restoreTask(ticket) && ticket === opening) { drawSource(); say('已切换任务，可直接输入要求。'); } }
      finally { if (ticket === opening) { busy = false; controls(); get('aiReply').focus(); } }
    });
    A.events.on('file:opened', () => { if (docked) controls(); });
    A.events.on('file:closed', () => { if (docked) controls(); });
    function configure() {
      if (scanner.running()) { A.setStatus('全文扫描正在使用当前模型，完成或停止后可调整连接。'); return; }
      connection.open();
    }
    get('aiSettingsButton').addEventListener('click', configure);
    get('aiScanButton').addEventListener('click', () => { close(); scanner.open(); });
    get('aiLocate').addEventListener('click', locate);
    get('aiSend').addEventListener('click', send); get('aiApply').addEventListener('click', () => apply());
    get('aiCancel').addEventListener('click', () => { stop(); saveTask(); say('已取消本轮，保留已有对话和提案。'); });
    get('aiReject').addEventListener('click', () => {
      if (selected && thread) thread = conversationCore.create(selected, { instructions: thread.context().instructions, previousResult: { summary: '用户已放弃上一版提案，请根据接下来的要求重新修改。', questions: [], edits: [] } });
      clearResult(); saveTask(); say('已放弃当前提案，保留对话；可在下方继续说明。');
    });
    get('aiNewTask').addEventListener('click', () => {
      const draft = recoveryBlocked ? get('aiReply').value : '';
      if (taskOwner) taskStore.remove(taskOwner);
      if (selected?.kind === 'document' || recoveryBlocked) { filePath = selected?.path || filePath; selected = selection = manual = null; get('aiScope').value = /\.ditamap$/i.test(filePath) ? 'manual' : 'topic'; }
      manualRecovery = null; scanRecovery = false; resetThread(); get('aiReply').value = draft; storageMessage(); drawSource(); controls(); scheduleSave(); get('aiReply').focus(); say('可以直接输入新的修改要求。');
    });
    get('aiReply').addEventListener('input', () => { controls(); scheduleSave(); });
    get('aiSearch').addEventListener('input', scheduleSave);
    get('aiReply').addEventListener('keydown', event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing && !get('aiSend').disabled) { event.preventDefault(); send(); } });
    get('aiModel').addEventListener('input', () => { if (get('aiConversation').children.length) resetThread(); controls(); scheduleSave(); });
    document.querySelectorAll('[data-ai-start]').forEach(button => button.addEventListener('click', () => { get('aiReply').value = button.dataset.aiStart; controls(); send(); }));
    get('aiScope').addEventListener('change', () => { const expanded = get('aiTask').open; selected = null; manual = null; manualRecovery = null; scanRecovery = false; resetThread(); get('aiTask').open = expanded; drawSource(); get('aiCandidates').replaceChildren(); scheduleSave(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (preview) restoreReview(); else close(); });
    dialog.addEventListener('close', () => { if (!dialog.open && opener) close(); });
    A.events.on('workspace:willChange', () => { saveTask(); clearTimeout(saveTimer); taskOwner = null; stop(); selected = selection = manual = null; manualRecovery = null; scanRecovery = false; resetThread(); get('aiReply').value = ''; get('aiModel').value = ''; close(); });
    A.events.on('document:changed', () => {
      if (!dialog.open || !selected || applying) return;
      try { fresh(); } catch (error) { stop(); recoveryBlocked = error.message; recoveryMessage(error.message + '；旧提案只供查看，请以当前原文开始新任务。', true); controls(); saveTask(); say(error.message, true); }
    });
    root.addEventListener('pagehide', saveTask); root.addEventListener('beforeunload', saveTask);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveTask(); });
    return { show, configure };
  }
  root.DitaAiAuthoring = { createController };
})(window);
