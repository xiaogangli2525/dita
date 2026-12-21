// @ts-check
'use strict';
(function (root) {
  /** @param {unknown} error */
  const messageOf = error => error instanceof Error ? error.message : String(error);
  /** @typedef {Parameters<typeof DitaAiScanStore.findingKey>[0] & {command?:string}} Finding
   * @typedef {Finding['evidence'][number]} Evidence
   * @typedef {ReturnType<typeof DitaAiScanCore.collect>['records'][number]} Fragment
   * @typedef {ReturnType<typeof DitaAiScanCore.indexRevision> & {source:string}} Revision
   * @typedef {Parameters<ReturnType<typeof DitaAiScanStore.createScanStore>['save']>[0] & {
   * decisions:ReturnType<ReturnType<typeof DitaAiScanStore.createScanStore>['load']>['decisions'],
   * discarded:number, records:Map<string, Fragment>, byPath:Map<string, Fragment[]>, warnings:string[],errors:string[],
   * outcomes:ReturnType<ReturnType<typeof DitaAiScanStore.createScanStore>['load']>['outcomes'],
   * findings:Map<string,Finding>, applied:Map<string,{ref:Evidence,path:string,xmlPath:string,block:string[]}>,
   * live:Map<string,Revision>, disk:Map<string,string>}} Report
   * @typedef {import('../data-contracts').DocumentState} DocumentFile
   * @param {{state:Pick<import('../data-contracts').WorkspaceState,'filesMap'>,
   * api:{token:string, request(path:string,options:RequestInit):Promise<Response>,error(response:Response):Promise<string>},
   * manual:Pick<ReturnType<typeof DitaManualService.createManualService>,'capture'|'contextCurrent'|'scopePath'>,
   * bodyNavigation:Pick<ReturnType<typeof DitaBodyNavigation.createController>,'node'>,shell:{openPanel(name:string):void},
   * navigateToSource(path:string,start:number,end:number,quote:string,source:string):Promise<unknown>,
   * openFile(path:string,options:{preserveFootnotesScope:boolean}):Promise<unknown>,
   * events:{on(name:'document:changed'|'file:opened',listener:(file:DocumentFile)=>void):void,on(name:string,listener:()=>void):void}}} A
   * @param {{path():string,available():boolean,configuration():object,activity():void,
   * prepare(hit:{path:string,source:string,start:number,end:number},finding:Finding,task:{check():void,partial():void,applied():void}):void}} options */
  function createController(A, { path, available, configuration, prepare, activity }) {
    const core = root.DitaAiScanCore, {required:get,control} = root.DitaAppDom;
    const panel = get('aiScanPanel'), scope = control('aiScanScope', HTMLSelectElement), start = control('aiScanStart', HTMLButtonElement);
    const status = get('aiScanStatus'), results = get('aiScanResults');
    /** @type {AbortController|null} */
    let controller = null;
    /** @type {Report|null} */
    let report = null;
    /** @type {Record<string,string>|null} */
    let targets = null;
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let documentTimer;
    let shown = 30, loading = false, opening = 0;
    const progress = root.DitaAiScanStore;
    const filters = get('aiScanFilters'), view = root.DitaAiScanView;
    const locator = view.createLocator();
    const filter = root.DitaAiScanFilters.bind(control('aiScanQuery', HTMLInputElement), control('aiScanCategory', HTMLSelectElement), control('aiScanState', HTMLSelectElement), () => {
      shown = 30;
      results.scrollTop = 0;
      render();
    });
    function resetFilters() { locator.clear(); filter.reset(); filters.hidden = true; }
    let storage;
    try { storage = root.localStorage; } catch (error) { console.warn('无法读取扫描进度存储', error); }
    const scanStore = progress.createScanStore(storage);
    const profile = () => JSON.stringify(configuration());
    /** @param {Report} run @param {string} path */
    const sourceFor = (run, path) => A.state.filesMap.get(path)?.current ?? run.disk.get(path) ?? run.snapshot.files.get(path)?.current ?? run.snapshot.content;
    /** @param {Report} run */
    const contextCurrent = run => A.manual.contextCurrent(run.snapshot) &&
      (!/\.ditamap$/i.test(run.snapshot.path) || sourceFor(run, run.snapshot.path) === run.snapshot.content);
    /** @param {Report} run */
    const outdated = run => !contextCurrent(run) || run.profile !== profile() ||
      [...run.snapshot.files].some(([path, file]) => sourceFor(run, path) !== file.current);
    /** @template T @param {ReadonlyMap<string,T>} map @param {string} id */
    function required(map, id) {
      const value = map.get(id);
      if (value === undefined) throw Error('扫描快照不完整，请重新扫描。');
      return value;
    }
    /** @param {Report} run @param {string} path */
    function revision(run, path) {
      const source = sourceFor(run, path);
      let indexed = run.live.get(path);
      if (!indexed || indexed.source !== source) {
        const file = required(run.snapshot.files, path);
        indexed = { source, ...core.indexRevision(file, source, required(run.byPath, path), run.snapshot.map, run.snapshot.noteRules?.config) };
        run.live.set(path, indexed);
      }
      return indexed;
    }
    /** @param {Report} run @param {Evidence} ref */
    function resolve(run, ref) {
      const record = required(run.records, ref.id), path = record.input.path;
      const source = sourceFor(run, path);
      if (source === required(run.snapshot.files, path).current) return { ...record, source };
      const match = revision(run, path).matches.get(ref.id);
      return match ? { ...match, source } : null;
    }
    /** @param {Report} run @param {string} key @param {Finding} finding @returns {keyof typeof view.labels} */
    function findingState(run, key, finding) {
      if (!contextCurrent(run)) return 'stale';
      const receipt = run.applied.get(key);
      // Losing the original quote is not proof that the accepted edit survived.
      // Undo restores the normal pending check. Other cited passages must still match.
      if (receipt && !resolve(run, receipt.ref)) {
        const live = revision(run, receipt.path).blocks.get(receipt.xmlPath);
        if (!live || live.length !== receipt.block.length || live.some((value, i) => value !== receipt.block[i])) return 'stale';
        return finding.evidence.every(ref => ref.id === receipt.ref.id || resolve(run, ref)) ? 'applied' : 'stale';
      }
      if (!finding.evidence.every(ref => resolve(run, ref))) return 'stale';
      return run.decisions.get(progress.decisionKey(finding)) || 'pending';
    }
    function controls() {
      const busy = Boolean(controller) || loading;
      const download = results.querySelector('button.ai-scan-download');
      if (download instanceof HTMLButtonElement) download.disabled = busy;
      scope.disabled = busy; start.disabled = busy || !available() || !targets?.[scope.value];
      start.textContent = report ? '重新扫描' : '开始扫描';
      start.title = report ? '重新扫描会清空此范围的核对标记和扫描进度' : '';
      const sameScope = report?.snapshot.path === targets?.[scope.value];
      control('aiScanUpdate', HTMLButtonElement).hidden = !report || !sameScope || !outdated(report);
      control('aiScanUpdate', HTMLButtonElement).disabled = busy || !available();
      control('aiScanResume', HTMLButtonElement).hidden = !report || !sameScope || report.outcomes.size === report.batches.length;
      control('aiScanRetry', HTMLButtonElement).hidden = !report || !sameScope || ![...report.outcomes.values()].some(item => item.status === 'failed');
      control('aiScanResume', HTMLButtonElement).disabled = busy || !available(); control('aiScanRetry', HTMLButtonElement).disabled = busy || !available();
      control('aiScanCancel', HTMLButtonElement).hidden = !controller;
      results.setAttribute('aria-busy', String(busy));
    }
    /** @param {string} [after] */
    function render(after) {
      clearTimeout(documentTimer);
      const scroll = results.scrollTop;
      locator.redraw();
      results.replaceChildren();
      controls();
      if (!report) { filters.hidden = true; return; }
      const run = report;
      /** @type {Map<string, ReturnType<typeof DitaAiEditCore.inspect>>} */
      const editableBlocks = new Map();
      const findings = [...run.findings.entries()].sort(([, a], [, b]) => Number(a.category === 'wording') - Number(b.category === 'wording'))
        .map(([key, finding], index) => ({ key, finding, number: index + 1, state: findingState(run, key, finding) }));
      /** @param {string} state */
      const count = state => findings.filter(entry => entry.state === state).length;
      filters.hidden = !findings.length;
      const query = filter.query;
      const matching = findings.filter(({ finding }) => filter.category === 'all' || filter.category === finding.category);
      const queue = root.DitaAiScanQueue.select(matching, {
        query, state: filter.state, shown, after,
        text: ({ finding }) => [core.categories[finding.category], finding.command, finding.summary, finding.suggestion,
          ...finding.evidence.flatMap(ref => {
            const { input, commands } = required(run.records, ref.id);
            return [ref.quote, input.path, ...input.conditions, ...commands];
          })].join(' ')
      });
      shown = queue.limit;
      const heading = document.createElement('h3');
      heading.textContent = run.snapshot.path + ' · ' + findings.length + ' 条建议';
      results.append(heading);
      if (outdated(run)) {
        const note = document.createElement('p'); note.className = 'ai-status ai-scan-freshness'; note.setAttribute('role', 'status');
        note.textContent = '正文或扫描配置已变化，完成数对应原快照。点击“更新扫描结果”检查最新内容，并保留可复用的已完成批次。';
        results.append(note);
      }
      let batch;
      if (findings.length) {
        const summary = document.createElement('div'), counts = document.createElement('span');
        summary.className = 'ai-muted ai-scan-summary';
        counts.setAttribute('role', 'status');
        summary.append(counts);
        counts.textContent = count('pending') + ' 条待核对 · ' + count('applied') + ' 条已处理 · ' + count('stale') + ' 条需重扫';
        for (const decision of /** @type {const} */ (['verified', 'ignored'])) {
          if (count(decision)) counts.textContent += ' · ' + count(decision) + ' 条' + view.labels[decision];
        }
        if (queue.total !== findings.length) counts.textContent += ' · 匹配 ' + queue.total + ' 条';
        if (!controller && !loading && queue.items.some(row => row.state !== 'applied' && row.state !== 'stale')) {
          batch = view.createBatch(summary, (keys, decision) => {
            if (controller || loading || report !== run || !keys.length) return;
            const chosen = new Set(keys);
            const rows = queue.items.filter(row => chosen.has(row.key));
            if (query !== filter.query || profile() !== run.profile || rows.length !== chosen.size ||
              rows.some(row => row.state === 'applied' || row.state === 'stale' || findingState(run, row.key, row.finding) !== row.state)) {
              render();
              status.textContent = '证据或筛选范围已变化，请重新选择。';
              return;
            }
            for (const { finding } of rows) {
              const key = progress.decisionKey(finding);
              if (decision === 'pending') run.decisions.delete(key);
              else run.decisions.set(key, decision);
            }
            checkpoint(run);
            render();
            status.textContent = rows.length + ' 条建议已标为“' + view.labels[decision] + '”，正文未修改。';
            filter.focusState();
          });
        }
        if (queue.total) {
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'ai-scan-download';
          button.disabled = Boolean(controller) || loading;
          button.textContent = `导出 ${queue.total} 条 CSV`;
          button.title = '导出全部匹配的建议，每条证据占一行，原文和行号取自扫描时的文档';
          button.addEventListener('click', () => {
            if (controller || loading || report !== run) return;
            // Do not export an earlier filter during debounce, or stale review states.
            if (query !== filter.query || matching.some(row => row.state !== findingState(run, row.key, row.finding))) {
              render();
              status.textContent = '结果已更新，请核对筛选范围后重新导出。';
              return;
            }
            try {
              const labels = view.labels;
              const rows = queue.filtered.flatMap(({ number, finding, state }) => finding.evidence.map(ref => {
                const record = required(run.records, ref.id);
                const { path, conditions } = record.input;
                const source = required(run.snapshot.files, path).current;
                const line = core.line(source, core.quoteRange(record, ref.quote).start);
                return [number, labels[state], core.categories[finding.category], finding.command || record.commands.join('、'),
                  finding.summary, finding.suggestion, path, line, conditions.join('、'), ref.quote, ''];
              }));
              const name = run.snapshot.path.split('/').pop() + '-扫描核对表.csv';
              root.DitaBrowserFiles.downloadText(root.DitaAiScanQueue.reviewCsv(rows), name, 'text/csv;charset=utf-8');
            } catch (error) { status.textContent = '核对表导出失败：' + messageOf(error); }
          });
          summary.append(button);
        }
        results.append(summary);
        if (batch) results.append(batch.bar);
      }
      const warnings = [...report.warnings, ...report.errors];
      const omitted = [...run.outcomes.values()].reduce((total, item) => total + (item.result?.omitted || 0), 0);
      if (omitted) warnings.push(omitted + ' 条模型建议的证据未通过校验或适用型号不重叠。');
      if (warnings.length) {
        const details = document.createElement('details'), summary = document.createElement('summary'), list = document.createElement('ul');
        details.open = report.errors.length > 0 || report.discarded > 0;
        summary.textContent = warnings.length + ' 项覆盖说明';
        for (const warning of warnings) {
          const item = document.createElement('li'); item.textContent = warning; list.append(item);
        }
        details.append(summary, list); results.append(details);
      }
      if (findings.length && !queue.total) {
        const empty = document.createElement('p'); empty.className = 'ai-muted'; empty.setAttribute('role', 'status');
        empty.textContent = '没有匹配的建议，请调整筛选条件。';
        const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = '显示全部建议';
        reset.addEventListener('click', filter.showAll);
        results.append(empty, reset);
      }
      for (const { key, finding, state } of queue.items) {
        const { node: card, comparison } = view.card(results.ownerDocument, { key, state, label: core.categories[finding.category],
          command: finding.command, summary: finding.summary, suggestion: finding.suggestion });
        if (state !== 'applied' && state !== 'stale') batch?.add(card, key, finding.summary);
        /** @param {Evidence} ref */
        const current = ref => {
          const item = resolve(run, ref);
          if (!item) throw Error('这条建议的证据已变化，请重新扫描。');
          return item;
        };
        const check = () => {
          if (report !== run || findingState(run, key, finding) !== state) throw Error('这条建议的证据已变化，请重新扫描。');
        };
        for (const ref of finding.evidence) {
          const original = required(run.records, ref.id), path = original.input.path;
          const live = resolve(run, ref), record = live || original;
          const source = live?.source ?? required(run.snapshot.files, path).current;
          const line = core.line(source, core.quoteRange(record, ref.quote).start);
          const { row, actions } = view.evidence(results.ownerDocument, record.input, line, ref.quote, finding.category === 'technical');
          const locate = document.createElement('button'); locate.type = 'button'; locate.textContent = '定位原文';
          locate.disabled = state === 'stale' || state === 'applied';
          if (!locate.disabled) locator.register(ref, row);
          locate.addEventListener('click', async () => {
            try {
              check();
              const item = current(ref);
              const located = locator.begin(ref);
              try {
                if (item.split || /[\r\n]/.test(item.input.text)) {
                  const { start, end } = core.quoteRange(item, ref.quote);
                  await A.navigateToSource(path, start, end, item.source.slice(start, end), item.source);
                  located();
                  return;
                }
                await A.bodyNavigation.node(path, item.xmlPath, item.source, ref.quote);
              } catch {
                check();
                const latest = current(ref);
                const { start, end } = core.quoteRange(latest, ref.quote);
                await A.navigateToSource(path, start, end, latest.source.slice(start, end), latest.source);
              }
              located();
            } catch (error) {
              status.textContent = messageOf(error); render();
            }
          });
          actions.append(locate);
          let editable = false;
          if (state === 'pending') {
            const editing = root.DitaAiEditCore;
            try {
              if (!editableBlocks.has(path)) editableBlocks.set(path, editing.inspect(source));
              editing.target(source, record.start, record.end, editableBlocks.get(path));
              editable = true;
            } catch { /* Some evidence is only available for review. */ }
          }
          if (editable) {
            const edit = document.createElement('button'); edit.type = 'button';
            edit.textContent = finding.category === 'wording' ? '为此处生成提案' : '核对后修改此处';
            edit.disabled = state !== 'pending';
            edit.addEventListener('click', async () => {
              try {
                check();
                if (!A.state.filesMap.has(path)) await A.openFile(path, { preserveFootnotesScope: true });
                check();
                const item = current(ref);
                prepare({ path, source: item.source, start: item.start, end: item.end }, finding, {
                  check,
                  partial() {
                    this.check = () => {
                      if (report !== run || !contextCurrent(run) || !finding.evidence.every(other => other.id === ref.id || resolve(run, other)))
                        throw Error('关联证据已变化，请重新扫描。');
                    };
                  },
                  applied() {
                    const block = revision(run, path).blocks.get(item.xmlPath);
                    if (block) run.applied.set(key, { ref, path, xmlPath: item.xmlPath, block });
                    else run.applied.delete(key);
                    render(key);
                  }
                });
              } catch (error) { status.textContent = messageOf(error); }
            });
            actions.append(edit);
          }
          comparison.append(row);
        }
        results.append(card);
      }
      if (queue.total > shown) {
        const more = document.createElement('button'); more.type = 'button'; more.textContent = '显示更多建议';
        more.addEventListener('click', () => { shown += 30; render(); });
        results.append(more);
      }
      results.scrollTop = scroll;
      if (after !== undefined) {
        const target = results.querySelectorAll('.ai-scan-card')[queue.next];
        if (target) {
          const button = target.querySelector('button:not(:disabled)');
          if (button instanceof HTMLButtonElement) button.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'nearest' });
        } else filter.focusState();
      }
    }
    /** @param {Report} run */
    function updateReport(run) {
      run.errors = []; run.findings = new Map();
      for (const [index, outcome] of run.outcomes) {
        if (outcome.status === 'failed') run.errors.push('第 ' + (index + 1) + ' 批' +
          (outcome.result ? '部分完成 · ' : ' · ') + (outcome.error || outcome.result?.failures.join('。')));
        for (const finding of outcome.result?.findings || []) run.findings.set(progress.findingKey(finding), { ...finding, command: run.batches[index].command });
      }
    }
    /** @param {Report} run */
    function summary(run) {
      const covered = new Set(); let completed = 0, failed = 0;
      for (const [index, outcome] of run.outcomes) {
        if (outcome.status === 'done') completed++; else failed++;
        if (run.batches[index].phase === 'section') for (const id of outcome.result?.covered || []) covered.add(id);
      }
      return '已完成 ' + completed + '/' + run.batches.length + ' 批，覆盖 ' + covered.size + '/' + run.records.size +
        ' 个正文片段。' + (failed ? ' ' + failed + ' 批可重试。' : '') +
        (run.outcomes.size < run.batches.length ? ' 还有 ' + (run.batches.length - run.outcomes.size) + ' 批可继续。' : '') +
        (outdated(run) ? ' 正文或配置已变化，当前进度对应原快照。' : '');
    }
    /** @param {Report} run */
    function checkpoint(run) {
      scanStore.save(run);
      get('aiScanStorageWarning').textContent = scanStore.warning;
      get('aiScanStorageWarning').hidden = !scanStore.warning;
    }
    function stop() {
      opening++; controller?.abort(); controller = null; loading = false;
      if (report) checkpoint(report);
      controls(); activity();
    }
    /** @param {string} topic @param {string} [previous] */
    function updateTargets(topic, previous) {
      const map = A.manual.scopePath();
      targets = { topic: topic && !/\.ditamap$/i.test(topic) ? topic : '', manual: /\.ditamap$/i.test(map) ? map : '' };
      for (const option of scope.options) {
        const path = targets[option.value];
        option.disabled = !path;
        const label = option.value === 'topic' ? '当前章节' : '当前功能手册';
        option.textContent = path ? label + ' · ' + path.split('/').at(-1) : label;
      }
      scope.value = previous && targets[previous] ? previous : targets.manual && (!targets.topic || report?.snapshot.path === targets.manual) ? 'manual' : 'topic';
    }
    async function open() {
      if (!controller && !loading) updateTargets(path());
      if (!report && !controller) status.textContent = available() ? '开始后，所选范围的正文将分批发送给已配置的模型。' : '请先在 AI 写作中配置模型连接。';
      A.shell.openPanel('ai-scan');
      if (!controller && !loading && available() && (!report || report.snapshot.path !== targets?.[scope.value] || report.profile !== profile())) {
        await prepareReport(false);
      }
      controls(); render(); (controller ? control('aiScanCancel', HTMLButtonElement) : scope).focus({ preventScroll: true });
    }
    /** @param {boolean} reset */
    async function prepareReport(reset) {
      const target = targets?.[scope.value];
      if (!target) return null;
      const ticket = ++opening, workspace = A.api.token;
      loading = true; controls(); activity(); status.textContent = '正在读取手册快照…';
      if (reset || report?.snapshot.path !== target) { resetFilters(); results.replaceChildren(); }
      try {
        const snapshot = await A.manual.capture(target);
        if (ticket !== opening || workspace !== A.api.token) return null;
        const { records, warnings } = core.collect(snapshot.files.values(), snapshot.map, snapshot.noteRules?.config);
        const { batches, warnings: planWarnings } = core.plan(records, scope.value === 'manual', { all: true });
        warnings.push(...planWarnings);
        const model = profile();
        const cached = reset ? { outcomes: new Map(), decisions: new Map(), restored: false, discarded: 0 } : scanStore.load(snapshot, batches, model);
        /** @type {Report['byPath']} */
        const byPath = new Map();
        for (const record of records) {
          const group = byPath.get(record.input.path) || [];
          group.push(record);
          byPath.set(record.input.path, group);
        }
        if (cached.discarded) warnings.push(cached.discarded + ' 个旧批次的原文或配置已变化，已重新列为待扫描。');
        shown = 30;
        report = { snapshot, profile: model, batches, outcomes: cached.outcomes, decisions: cached.decisions, discarded: cached.discarded || 0,
          records: new Map(records.map(item => [item.input.id, item])), byPath, warnings, errors: [], findings: new Map(),
          applied: new Map(), live: new Map(), disk: new Map(Array.from(snapshot.buffers, ([path, file]) => [path, file.disk])) };
        updateReport(report);
        status.textContent = cached.restored ? '已恢复扫描进度。' + summary(report) : '共 ' + batches.length + ' 批，点击开始扫描。';
        if (reset) checkpoint(report);
        get('aiScanStorageWarning').textContent = scanStore.warning;
        get('aiScanStorageWarning').hidden = !scanStore.warning;
        render(); return report;
      } catch (error) { if (ticket === opening) { report = null; status.textContent = messageOf(error); } return null; }
      finally { if (ticket === opening) { loading = false; controls(); activity(); render(); } }
    }
    /** @param {'new'|'resume'|'retry'} mode */
    async function scan(mode) {
      if (controller || loading || !targets?.[scope.value] || !available()) return;
      if (mode !== 'new' && report && outdated(report)) { control('aiScanUpdate', HTMLButtonElement).click(); return; }
      const request = new AbortController(); controller = request; controls(); activity();
      const active = () => controller === request;
      try {
        const run = await prepareReport(mode === 'new');
        if (!run || !active()) return;
        if (!run.batches.length) { status.textContent = '当前范围没有可扫描的正文。'; return; }
        const budget = { section: 0, cross: 0 };
        const queue = run.batches.map((batch, index) => ({ batch, index })).filter(({ batch, index }) => {
          const outcome = run.outcomes.get(index);
          if (mode === 'retry' ? outcome?.status !== 'failed' : Boolean(outcome)) return false;
          return batch.phase === 'cross' ? ++budget.cross <= core.limits.comparisons : ++budget.section <= core.limits.sections;
        });
        let consecutiveFailures = 0;
        for (const { batch, index } of queue) {
          if (!active()) return;
          if (!contextCurrent(run)) throw Error('手册目录或型号配置已变化，请重新扫描。');
          status.textContent = '正在扫描 ' + (index + 1) + ' / ' + run.batches.length + ' 批 · ' +
            (batch.phase === 'section' ? '章节正文' : (batch.phase === 'cross' ? '跨章节核对 ' : '参数与示例核对 ') + batch.command);
          const previous = run.outcomes.get(index)?.result;
          const remaining = batch.phase === 'section' && previous ? batch.evidence.filter(ref => !previous.covered.includes(ref.id)) : batch.evidence;
          const requestBatch = remaining.length ? { ...batch, evidence: remaining } : batch;
          try {
            const response = await A.api.request('/api/ai/scan', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: request.signal, body: JSON.stringify(requestBatch) });
            if (!response.ok) throw Error(await A.api.error(response));
            const result = await response.json();
            if (!active()) return;
            if (!contextCurrent(run)) throw Error('手册目录或型号配置已变化，请重新扫描。');
            const checked = progress.mergeResult(requestBatch, result);
            const merged = progress.mergeResult(batch, checked, previous);
            run.outcomes.set(index, { result: merged, status: merged.failures.length ? 'failed' : 'done', error: '' });
            consecutiveFailures = 0;
          } catch (error) {
            if (!active()) return;
            if (!contextCurrent(run)) throw error;
            run.outcomes.set(index, { result: previous || null, status: 'failed', error: messageOf(error) });
            consecutiveFailures++;
          }
          updateReport(run); checkpoint(run); render(); controls();
          if (consecutiveFailures >= 2) break;
        }
        status.textContent = summary(run) + (run.findings.size ? ' 请逐条核对。' : ' 已扫描范围没有可展示的建议。');
      } catch (error) { if (active()) status.textContent = messageOf(error); }
      finally { if (active()) { controller = null; controls(); activity(); render(); } }
    }
    start.addEventListener('click', () => scan('new'));
    control('aiScanUpdate', HTMLButtonElement).addEventListener('click', async () => {
      if (controller || loading) return;
      const run = await prepareReport(false);
      if (!run || report !== run) return;
      const done = [...run.outcomes.values()].filter(item => item.status === 'done').length;
      const todo = run.batches.length - run.outcomes.size;
      status.textContent = '已复用 ' + done + ' 批，待扫描 ' + todo + ' 批，失败待重试 ' +
        (run.outcomes.size - done) + ' 批。' + (todo ? '点击“继续剩余批次”开始请求模型。' : '');
    });
    control('aiScanResume', HTMLButtonElement).addEventListener('click', () => scan('resume'));
    control('aiScanRetry', HTMLButtonElement).addEventListener('click', () => scan('retry'));
    scope.addEventListener('change', () => prepareReport(false));
    control('aiScanCancel', HTMLButtonElement).addEventListener('click', () => { stop(); status.textContent = '扫描已取消，保留已完成批次的结果。' + (report ? summary(report) : ''); render(); });
    A.events.on('document:changed', file => {
      if (!report || (!report.byPath.has(file.path) && file.path !== report.snapshot.path)) return;
      report.disk.set(file.path, file.disk);
      if (!panel.hidden && !controller) {
        clearTimeout(documentTimer);
        documentTimer = setTimeout(render, 160);
      }
    });
    A.events.on('file:opened', file => {
      if (panel.hidden || controller) return;
      updateTargets(file.path, scope.value); controls();
      if (!report || (!report.byPath.has(file.path) && file.path !== report.snapshot.path)) return;
      const previous = report.disk.get(file.path) ?? report.snapshot.files.get(file.path)?.current ?? report.snapshot.content;
      report.disk.set(file.path, file.disk);
      if (previous !== file.current) render();
    });
    for (const event of ['file:closed', 'project:changed', 'note-rules:changed']) {
      A.events.on(event, () => { if (report && !panel.hidden && !controller) render(); });
    }
    A.events.on('workspace:willChange', () => { stop(); clearTimeout(documentTimer); resetFilters(); report = null; status.textContent = ''; results.replaceChildren(); });
    return { open, running: () => Boolean(controller) || loading };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScan = api;
})(typeof window === 'undefined' ? globalThis : window);
