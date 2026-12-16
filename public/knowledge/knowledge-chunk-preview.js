// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./knowledge-contracts').KnowledgeManual} Manual
   * @typedef {import('./knowledge-semantic').SemanticChunk} Chunk
   * @param {{A:{api:import('../contracts').WorkspaceApi}, parts:()=>readonly (Manual|null)[], error:(message:string)=>void}} options */
  function createController({ A, parts, error }) {
    /** @template {HTMLElement} T @param {string} id @param {new()=>T} type */
    function control(id, type) {
      const node = document.getElementById(id);
      if (!(node instanceof type)) throw Error('找不到片段预览控件 ' + id);
      return node;
    }
    const dialog = control('knowledgeChunksDialog', HTMLDialogElement), frame = control('knowledgeChunksSource', HTMLIFrameElement);
    const select = control('knowledgeChunksEntry', HTMLSelectElement), strategy = control('knowledgeChunksStrategy', HTMLSelectElement);
    const submit = control('knowledgeChunksGenerate', HTMLButtonElement), closeButton = control('knowledgeChunksClose', HTMLButtonElement);
    const list = control('knowledgeChunksList', HTMLElement), summary = control('knowledgeChunksSummary', HTMLElement);
    /** @type {Manual[]} */
    let manuals = [];
    /** @type {AbortController|undefined} */
    let abort;
    let operation = 0;
    /** @type {Record<string,string>} */
    const kinds = { heading: '标题', paragraph: '段落', 'table-row': '参数／表格行', code: '代码示例', step: '操作步骤', definition: '参数定义', note: '注意事项', figure: '图片说明', 'list-item': '列表项', legacy: '文本分片' };
    function cancel() { operation++; abort?.abort(); }
    function close() { cancel(); dialog.close(); frame.srcdoc = ''; }
    function selected() {
      const [manual, entry] = select.value.split('/').map(Number);
      return { manual: manuals[manual], entry: manuals[manual]?.entries[entry] };
    }
    /** @param {string} anchor */
    function locate(anchor) {
      const doc = frame.contentDocument;
      doc?.querySelectorAll('[data-chunk-active]').forEach(node => node.removeAttribute('data-chunk-active'));
      const element = doc?.getElementById(anchor);
      if (element) { element.setAttribute('data-chunk-active', ''); element.scrollIntoView({ block: 'center', behavior: 'auto' }); }
    }
    async function generate() {
      cancel(); const generation = operation, workspace = A.api.token, { manual, entry } = selected();
      if (!entry) return;
      const legacy = strategy.value === 'legacy';
      list.replaceChildren(); summary.classList.remove('knowledge-error'); summary.textContent = '正在计算模型 Token 与片段…';
      submit.disabled = true;
      abort = new AbortController();
      try {
        frame.srcdoc = root.DitaKnowledgeDocument.chapterPage(manual.body, entry.anchor);
        const record = { ...entry, manualId: manual.id, manualTitle: manual.title, mode: manual.mode, module: manual.module };
        const response = await A.api.request('/api/knowledge/chunks', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ record, position: 0, strategy: legacy ? 'legacy' : 'structure' }), signal: abort.signal });
        if (!response.ok) throw Error(await A.api.error(response));
        const value = await response.json();
        if (generation !== operation || workspace !== A.api.token || !dialog.open) return;
        const profile = legacy ? root.DitaKnowledgeSemantic.LEGACY_PROFILE : root.DitaKnowledgeSemantic.PROFILE;
        if (value.profile !== profile.id || !Array.isArray(value.chunks)) throw Error('分片配置已变化，请刷新工作台后重试');
        /** @type {Chunk[]} */
        const chunks = value.chunks;
        summary.textContent = chunks.length + ' 个片段 · ' + (legacy ? '旧版长度分片' : entry.structure ? entry.structure.units.length + ' 个结构块' : '此章节只有纯文本，使用长度分片') +
          ' · 最长 ' + Math.max(0, ...chunks.map(chunk => chunk.tokenCount)) + ' / 512 Token' + (chunks.some(chunk => chunk.split) ? ' · 含超长结构块分段，请结合原文核对' : '');
        for (const [index, chunk] of chunks.entries()) {
          const card = document.createElement('article'), head = document.createElement('div'), label = document.createElement('strong'), metric = document.createElement('span');
          card.className = 'knowledge-chunk'; head.className = 'knowledge-chunk-heading'; label.textContent = '片段 ' + (index + 1) + ' · ' + (kinds[chunk.kind || 'legacy'] || '文本分片');
          metric.textContent = chunk.tokenCount + ' Token'; head.append(label, metric);
          const context = document.createElement('p'); context.className = 'knowledge-hint'; context.textContent = [entry.title, ...(chunk.section || [])].join(' › ');
          const text = document.createElement('pre'); text.textContent = chunk.text;
          const footer = document.createElement('div'); footer.className = 'knowledge-chunk-footer';
          const notes = document.createElement('span'); notes.textContent = (chunk.noteIds?.length || 0) + ' 条关联注脚' + (chunk.split ? ' · 超长块分段' : '');
          const button = document.createElement('button'); button.type = 'button'; button.textContent = '定位原文'; button.addEventListener('click', () => locate(chunk.sourceAnchor || entry.anchor)); footer.append(notes, button);
          const details = document.createElement('details'), title = document.createElement('summary'), source = document.createElement('p'); title.textContent = '来源与片段标识';
          source.textContent = [manual.source.repository, manual.source.commit || '未提交版本', entry.sourcePath || '', chunk.unitId || '旧版片段', chunk.unitFingerprint || entry.fingerprint || ''].filter(Boolean).join(' · ');
          details.append(title, source); card.append(head, context, text, footer, details); list.append(card);
        }
      } catch (cause) {
        if (generation === operation && workspace === A.api.token && dialog.open) { summary.textContent = cause instanceof Error ? cause.message : String(cause); summary.classList.add('knowledge-error'); }
      } finally { if (generation === operation) submit.disabled = false; }
    }
    function show() {
      manuals = structuredClone(parts().filter(manual => manual !== null));
      if (!manuals.length) { error('请先核对手册来源'); return; }
      select.replaceChildren(); let preferred = '', command = '';
      for (const [i, manual] of manuals.entries()) {
        const group = document.createElement('optgroup'); group.label = manual.title;
        for (const [j, entry] of manual.entries.entries()) { const option = new Option(entry.title, i + '/' + j); group.append(option); if (!preferred && entry.kind === 'reference') preferred = option.value; if (!command && /^AT\+/i.test(entry.title)) command = option.value; }
        select.append(group);
      }
      if (command || preferred) select.value = command || preferred;
      strategy.value = 'structure'; dialog.showModal(); void generate();
    }
    select.addEventListener('change', () => void generate());
    strategy.addEventListener('change', () => void generate());
    submit.addEventListener('click', () => void generate());
    closeButton.addEventListener('click', close);
    dialog.addEventListener('cancel', cancel);
    // The browser can dispatch the previous close after showModal has run again.
    dialog.addEventListener('close', () => { if (!dialog.open) { cancel(); frame.srcdoc = ''; } });
    return { show, close };
  }
  const api = { createController };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeChunkPreview = api;
})(typeof window === 'undefined' ? globalThis : window);
