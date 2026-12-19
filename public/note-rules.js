// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = (error) => (error instanceof Error ? error.message : String(error));
  /**
   * @typedef {ReturnType<typeof DitaManualService.createManualService>} Manual
   * @typedef {ReturnType<typeof DitaFootnotesCore.listFootnotes>[number]} Note
   * @typedef {Note & {number:number}} Entry
   * @typedef {import('./data-contracts').ManualSnapshot} Snapshot
   * @typedef {import('./data-contracts').NoteRule} Rule
   * @typedef {{scope:HTMLSelectElement,models:HTMLInputElement,modelLabel:HTMLLabelElement,suggestion:string[]}} Part
   * @typedef {{path:string,xmlPath:string,fingerprint?:string} & (Pick<Note,'before'|'context'|'conditions'>|{before?:never})} Locator
   * @typedef {{scope?:string,model?:string,closeLabel?:string,onClose?:((updated:boolean)=>void)|null,captureOptions?:Parameters<Manual['capture']>[1]}} Options
   * @param {{manual:Manual,noteRuleStore:Pick<ReturnType<typeof DitaNoteRuleStore.createController>,'save'>,
   * api:{token:string},events:{on(name:string,callback:()=>void):void},setStatus(message:string):void}} A
   */
  function createController(A) {
    const core = root.DitaNoteRulesCore,
      { required: get, control } = root.DitaAppDom,
      dialog = control('noteRulesDialog', HTMLDialogElement);
    /** @type {Snapshot|null} */
    let snapshot = null;
    /** @type {Entry[]} */
    let entries = [];
    /** @type {Entry|null} */
    let selected = null;
    /** @type {Part[]} */
    let parts = [];
    /** @type {string[]} */
    let knownModels = [];
    /** @type {Options['onClose']} */
    let returnToSource = null;
    let generation = 0,
      busy = false,
      writing = false,
      updated = false,
      verifySources = false;
    /** @type {Map<string,Rule>} */
    const rules = new Map();
    /** @type {Map<string,{values:ReturnType<typeof values>,baseline:string}>} */
    const drafts = new Map();
    const filter = control('noteRuleFilter', HTMLSelectElement),
      previewModel = control('noteRulePreviewModel', HTMLSelectElement);
    const save = control('noteRuleSave', HTMLButtonElement),
      saveNext = control('noteRuleSaveNext', HTMLButtonElement),
      removeRule = control('noteRuleDelete', HTMLButtonElement);
    const suggestionsButton = control('noteRuleSuggestions', HTMLButtonElement),
      commonButton = control('noteRuleCommon', HTMLButtonElement);
    const controls = [suggestionsButton, commonButton, previewModel];
    function indexRules() {
      rules.clear();
      for (const rule of snapshot?.noteRules?.config.rules || []) rules.set(core.key(rule), rule);
    }
    const values = () => parts.map((p) => ({ scope: p.scope.value, models: p.models.value }));
    function remember() {
      const draft = selected && drafts.get(core.key(selected));
      if (draft) draft.values = values();
    }
    function dirty() {
      remember();
      return [...drafts.values()].some((d) => JSON.stringify(d.values) !== d.baseline);
    }
    /** @param {boolean} locked */
    function lockForm(locked) {
      for (const node of dialog.querySelectorAll(
        '#noteRuleList button,#noteRuleParts input,#noteRuleParts select,#noteRuleSuggestions,#noteRuleCommon,#noteRulePreviewModel,#noteRulesClose,#noteRuleFilter,#noteRuleSaveNext'
      ))
        node.toggleAttribute('disabled', locked);
    }
    function close() {
      if (!writing && (!dirty() || root.confirm('有尚未保存的注脚规则选择，确定放弃并关闭？'))) dialog.close();
    }
    /** @template {keyof HTMLElementTagNameMap} T @param {T} name @param {string} [text] */
    const el = (name, text) => {
      const node = document.createElement(name);
      if (text !== undefined) node.textContent = text;
      return node;
    };
    /** @param {string} message */
    const error = (message) => {
      get('noteRulesError').textContent = message;
    };
    function decisions() {
      return parts.map((p) => ({
        scope: p.scope.value,
        models: p.scope.value === 'models' ? [...new Set(p.models.value.trim().split(/\s+/).filter(Boolean))] : []
      }));
    }
    function previewModels() {
      const previous = previewModel.value,
        models = [
          ...new Set([...knownModels, ...parts.flatMap((p) => p.models.value.trim().split(/\s+/).filter(Boolean))])
        ].sort();
      previewModel.replaceChildren(new Option('全部型号（原始内容）', ''));
      for (const m of models) previewModel.add(new Option(m, m));
      if (models.includes(previous)) previewModel.value = previous;
    }
    function preview() {
      if (!selected) return;
      const items = decisions();
      if (items.some((item) => item.scope === 'pending')) {
        get('noteRulePreview').textContent = '还有待确认片段，请先为每段选择“通用”或“适用型号”，再查看筛选结果。';
        return;
      }
      const value = core.partition(selected).render(
        items.map(({ scope, models }) => ({ scope: scope === 'common' ? 'common' : 'models', models })),
        previewModel.value
      );
      get('noteRulePreview').textContent =
        root.DitaFootnotesCore.textOf(value).trim() || '此型号不保留该注脚，导出时会同步移除标记并重排编号。';
    }
    /** @param {Entry} note */
    function select(note) {
      remember();
      const draft = drafts.get(core.key(note));
      for (const field of controls) field.disabled = busy;
      selected = note;
      parts = [];
      get('noteRuleParts').replaceChildren();
      error('');
      get('noteRuleSource').textContent = note.path + ' · 原注脚 ' + (note.number || note.index + 1);
      get('noteRuleOriginal').textContent = note.text;
      for (const button of get('noteRuleList').children)
        button.setAttribute('aria-current', String(button.getAttribute('data-key') === core.key(note)));
      const saved = rules.get(core.key(note)),
        valid = saved && core.matches(saved, note);
      get('noteRuleStatus').textContent =
        saved && !valid
          ? '原文已变化，旧规则已失效。请重新核对全部片段。'
          : valid
            ? '已有已确认规则；修改后需重新保存。'
            : '建议仅供核对，尚未应用到导出。';
      const suggestions = core.suggest(note, knownModels);
      suggestions.forEach((part, i) => {
        const row = el('section');
        row.className = 'note-rule-part';
        row.append(el('strong', '片段 ' + (i + 1)), el('p', part.text));
        const label = el('label', '适用范围'),
          scope = el('select');
        scope.setAttribute('aria-label', '片段 ' + (i + 1) + ' 适用范围');
        for (const [value, text] of [
          ['pending', '待确认'],
          ['common', '所有型号通用'],
          ['models', '指定适用型号']
        ])
          scope.add(new Option(text, value));
        const modelLabel = el('label', '适用型号（空格分隔）'),
          models = el('input');
        models.setAttribute('aria-label', '片段 ' + (i + 1) + ' 适用型号');
        models.setAttribute('list', 'noteRuleModels');
        scope.value = valid ? saved.decisions[i].scope : 'pending';
        models.value = valid ? saved.decisions[i].models.join(' ') : part.models.join(' ');
        label.append(scope);
        modelLabel.append(models);
        row.append(
          label,
          modelLabel,
          el(
            'small',
            part.models.length
              ? '原文提及：' + part.models.join('、') + '。提及不代表已确认适用，请核对支持／不支持的语义。'
              : '未识别出明确的型号提及，请人工确认是否通用。'
          )
        );
        function change() {
          error('');
          modelLabel.hidden = scope.value !== 'models';
          previewModels();
          preview();
        }
        scope.addEventListener('change', change);
        models.addEventListener('input', () => {
          error('');
          previewModels();
          preview();
        });
        parts.push({ scope, models, modelLabel, suggestion: part.models });
        get('noteRuleParts').append(row);
        modelLabel.hidden = scope.value !== 'models';
      });
      const baseline = JSON.stringify(values());
      if (draft) {
        parts.forEach((p, i) => {
          p.scope.value = draft.values[i].scope;
          p.models.value = draft.values[i].models;
          p.modelLabel.hidden = p.scope.value !== 'models';
        });
      }
      drafts.set(core.key(note), { values: values(), baseline: draft?.baseline || baseline });
      if (draft && JSON.stringify(draft.values) !== draft.baseline)
        get('noteRuleStatus').textContent = '已恢复这条注脚的未保存选择，请核对后保存。';
      previewModels();
      save.disabled = !parts.length || busy;
      saveNext.disabled = !parts.length || busy;
      removeRule.disabled = !saved || busy;
      preview();
    }
    /** @param {Entry} note */
    function ruleState(note) {
      const rule = rules.get(core.key(note));
      return rule ? (core.matches(rule, note) ? 'confirmed' : 'expired') : 'pending';
    }
    function visibleEntries() {
      const state = filter.value;
      return entries.filter((note) => state === 'all' || ruleState(note) === state);
    }
    function drawList() {
      const confirmed = entries.filter((note) => ruleState(note) === 'confirmed').length;
      const expired = entries.filter((note) => ruleState(note) === 'expired').length;
      get('noteRulesCount').textContent =
        `已确认 ${confirmed}/${entries.length} 条 · 待确认 ${entries.length - confirmed - expired} 条 · 已过期 ${expired} 条`;
      get('noteRuleList').replaceChildren();
      const labels = { confirmed: '已确认', expired: '已过期', pending: '待确认' };
      for (const note of visibleEntries()) {
        const button = el('button', labels[ruleState(note)] + ' · ' + note.text.slice(0, 52));
        button.type = 'button';
        button.dataset.key = core.key(note);
        button.title = note.path;
        button.setAttribute('aria-current', String(Boolean(selected && core.key(selected) === core.key(note))));
        button.addEventListener('click', () => select(note));
        get('noteRuleList').append(button);
      }
      if (!get('noteRuleList').children.length) get('noteRuleList').append(el('p', '当前筛选范围没有注脚。'));
    }
    function changeFilter() {
      if (busy || !snapshot) return;
      remember();
      drawList();
      const matches = visibleEntries();
      if (matches.some((note) => selected && core.key(note) === core.key(selected))) return;
      if (matches.length) {
        select(matches[0]);
        return;
      }
      clearSelection();
    }
    function clearSelection() {
      selected = null;
      parts = [];
      error('');
      for (const id of ['noteRuleSource', 'noteRuleOriginal', 'noteRulePreview']) get(id).textContent = '';
      get('noteRuleParts').replaceChildren();
      get('noteRuleStatus').textContent = '当前筛选范围没有注脚，可切换显示范围。';
      for (const field of [save, saveNext, removeRule, ...controls]) field.disabled = true;
    }
    /** @param {Locator&{sourceNote?:Note}} [preferred] @param {Options} [options] */
    async function show(
      preferred,
      { scope = A.manual.scopePath(), model = '', onClose = null, closeLabel, captureOptions } = {}
    ) {
      returnToSource = onClose;
      updated = false;
      verifySources = Boolean(captureOptions);
      get('noteRulesClose').textContent = closeLabel || (onClose ? '返回交付检查' : '关闭');
      const ticket = ++generation;
      snapshot = null;
      entries = [];
      rules.clear();
      busy = true;
      writing = false;
      lockForm(false);
      drafts.clear();
      clearSelection();
      for (const id of ['noteRulesCount', 'noteRuleOriginal', 'noteRulePreview', 'noteRuleSource'])
        get(id).textContent = '';
      filter.value = 'all';
      get('noteRuleList').replaceChildren();
      get('noteRuleParts').replaceChildren();
      get('noteRuleStatus').textContent = '正在读取手册与独立规则…';
      error('');
      save.disabled = true;
      saveNext.disabled = true;
      removeRule.disabled = true;
      if (!dialog.open) dialog.showModal();
      try {
        const captured = await A.manual.capture(scope, { resources: true, ...captureOptions });
        if (ticket !== generation || !dialog.open) return;
        snapshot = captured;
        if (!snapshot.noteRules?.supported) throw Error('当前服务尚不支持独立导出规则，请更新服务端。');
        if (snapshot.noteRules.error) throw Error(snapshot.noteRules.error);
        indexRules();
        /** @type {Map<string,Entry>} */
        const unique = new Map();
        for (const note of A.manual.listNotes(snapshot, captureOptions ? model : undefined).notes) {
          const source = note.sourceNote || note;
          unique.set(core.key(source), { ...source, number: note.number });
        }
        entries = [...unique.values()];
        knownModels = [
          ...new Set(
            [
              model,
              ...(snapshot.project.models || []),
              ...A.manual.listModels(snapshot),
              ...A.manual.discoverModels(snapshot).pending
            ].filter(Boolean)
          )
        ].sort();
        previewModel.replaceChildren(new Option('全部型号（原始内容）', ''));
        get('noteRuleModels').replaceChildren();
        for (const model of knownModels) {
          previewModel.add(new Option(model, model));
          const option = el('option');
          option.value = model;
          get('noteRuleModels').append(option);
        }
        previewModel.value = model || knownModels[0] || '';
        get('noteRulesCount').textContent = `当前手册 ${entries.length} 条来源注脚；规则单独保存，原始 DITA 不变。`;
        busy = false;
        drawList();
        const target = preferred?.sourceNote ?? preferred,
          note = target ? entries.find((n) => core.key(n) === core.key(target)) : entries[0];
        const revision = note && root.DitaManualDomain.noteRevision(note);
        const stale =
          target &&
          'fingerprint' in target &&
          target.fingerprint &&
          revision &&
          (await root.DitaBrowserFiles.sha256(revision)) !== target.fingerprint;
        if (ticket !== generation || !dialog.open) return;
        if (
          target &&
          (!note || stale || (target.before !== undefined && root.DitaManualDomain.noteRevision(target) !== revision))
        ) {
          get('noteRuleStatus').textContent = '目标注脚已变化，请返回并重新核对。';
          return;
        }
        if (note) select(note);
        else get('noteRuleStatus').textContent = '当前手册没有可配置的注脚。';
      } catch (e) {
        if (ticket === generation) {
          error(messageOf(e));
          get('noteRuleStatus').textContent = '读取失败，未修改任何原文或规则。';
        }
      } finally {
        if (ticket === generation) busy = false;
      }
    }
    async function persist(remove = false, advance = false) {
      if (busy || !snapshot?.noteRules || !selected) return;
      const key = core.key(selected);
      const ticket = generation,
        workspace = A.api.token;
      busy = true;
      writing = true;
      lockForm(true);
      save.disabled = true;
      removeRule.disabled = true;
      get('noteRuleStatus').textContent = '正在保存独立规则…';
      error('');
      const queue = visibleEntries(),
        position = queue.findIndex((note) => core.key(note) === key);
      try {
        if (!A.manual.current(snapshot)) throw Error('原文或工作区已变化，请重新打开后核对；当前填写结果未写入。');
        const rule = {
            path: selected.path,
            xmlPath: selected.xmlPath,
            expectedNote: selected.before,
            expectedContext: selected.context,
            expectedConditions: selected.conditions,
            confirmed: true,
            decisions: decisions()
          },
          config = core.validate({
            schema: 1,
            rules: [...snapshot.noteRules.config.rules.filter((r) => core.key(r) !== key), ...(remove ? [] : [rule])]
          });
        if (verifySources) await A.manual.verifyDeliverySources(snapshot);
        if (ticket !== generation || workspace !== A.api.token || !dialog.open) return;
        if (!A.manual.current(snapshot)) throw Error('原文或工作区已变化，请重新打开后核对。');
        const result = await A.noteRuleStore.save(config, snapshot.noteRules.expectedContent);
        if (ticket !== generation || workspace !== A.api.token || !dialog.open) return;
        updated = true;
        const note = selected;
        drafts.delete(core.key(note));
        selected = null;
        snapshot = root.DitaSnapshotData.createSnapshot({ ...snapshot, noteRules: result });
        indexRules();
        drawList();
        busy = false;
        const visible = visibleEntries();
        const next =
          advance &&
          [...queue.slice(position + 1), ...queue.slice(0, position)].find(
            (item) => ruleState(item) !== 'confirmed' && visible.includes(item)
          );
        const target = next || (visible.includes(note) ? note : visible[0]);
        if (target) select(target);
        else clearSelection();
        get('noteRuleStatus').textContent = next
          ? '上一条已确认保存，正在核对下一条。'
          : advance
            ? '已确认保存，当前筛选范围已全部确认。'
            : remove
              ? '已移除独立规则，原始 DITA 不变。'
              : '已确认保存独立规则。只在指定型号导出时应用，原始 DITA 不变。';
        A.setStatus('独立注脚导出规则已保存，原始 DITA 未修改');
      } catch (e) {
        if (ticket === generation) {
          get('noteRuleStatus').textContent = '未保存，当前选择已保留。';
          error('规则未保存，当前选择仍保留。' + messageOf(e));
        }
      } finally {
        if (ticket === generation) {
          busy = false;
          writing = false;
          lockForm(false);
          save.disabled = !selected;
          saveNext.disabled = !selected;
          removeRule.disabled = !selected || !rules.has(core.key(selected));
          for (const field of controls) field.disabled = !selected;
        }
      }
    }
    filter.addEventListener('change', changeFilter);
    saveNext.addEventListener('click', () => persist(false, true));
    get('noteRulesButton').addEventListener('click', () => show());
    get('noteRulesClose').addEventListener('click', close);
    save.addEventListener('click', () => persist());
    removeRule.addEventListener('click', () => persist(true));
    previewModel.addEventListener('change', preview);
    dialog.addEventListener('cancel', (event) => {
      if (writing || (dirty() && !root.confirm('有尚未保存的注脚规则选择，确定放弃并关闭？'))) event.preventDefault();
    });
    suggestionsButton.addEventListener('click', () => {
      for (const p of parts)
        if (p.suggestion.length) {
          p.scope.value = 'models';
          p.models.value = p.suggestion.join(' ');
          p.scope.dispatchEvent(new Event('change'));
        }
      preview();
    });
    commonButton.addEventListener('click', () => {
      for (const p of parts) {
        p.scope.value = 'common';
        p.scope.dispatchEvent(new Event('change'));
      }
      preview();
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      generation++;
      busy = false;
      writing = false;
      lockForm(false);
      const back = returnToSource;
      returnToSource = null;
      back?.(updated);
    });
    A.events.on('workspace:willChange', () => {
      returnToSource = null;
      dialog.close();
    });
    return { show };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaNoteRules = api;
})(typeof window === 'undefined' ? globalThis : window);
