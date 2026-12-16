// @ts-check
'use strict';
(function (root) {
  /**
   * @param {import('./knowledge-contracts').KnowledgeRecipe} recipe
   * @param {ReturnType<typeof DitaKnowledgeMetadata.applyMetadata> | undefined} part
   * @param {{state:string, message:string} | undefined} sourceState
   */
  function createCard(recipe, part, sourceState) {
    const card = document.createElement('article'), title = document.createElement('strong'), source = document.createElement('small'), details = document.createElement('p'), actions = document.createElement('div');
    card.className = 'knowledge-part'; card.dataset.sourceState = sourceState?.state || (part ? 'success' : 'pending'); title.textContent = recipe.title;
    card.dataset.filterText = [recipe.title, recipe.repository, recipe.branch, recipe.path, recipe.module, recipe.version, recipe.revision, recipe.mode === 'OC' ? 'OC OpenCPU' : recipe.mode].join(' ').normalize('NFKC').toLowerCase();
    const needsAttention = !part || part.staleMetadata.length > 0;
    card.dataset.needsAttention = String(needsAttention);
    source.textContent = recipe.repository + (recipe.branch ? ' @ ' + recipe.branch : '') + ' · ' + recipe.path;
    details.textContent = (part ? '已核对 · ' + part.entries.length + ' 章节 · ' + part.report.included + ' 注脚' : '待重新核对来源') + ' · ' + (recipe.version || '未填文档版本') + ' · ' + (recipe.mode === 'other' ? '通用' : recipe.mode) + ' / ' + (recipe.module || recipe.title);
    const policy = document.createElement('small'); policy.textContent = (recipe.revision ? '' : '来源：已保存文件；') + '正文：' + (recipe.filterPath || '不过滤') + '；注脚：' + (recipe.prefixes ? '明确型号前缀筛选' : '独立规则') + (part ? '；核对于 ' + new Date(part.capturedAt).toLocaleString('zh-CN', { hour12: false }) : '');
    if (part?.staleMetadata.length) details.textContent += ' · 检索属性已过期，需核对';
    if (part?.report.unmarked) details.textContent += ' · ' + part.report.unmarked + ' 条未标适用范围（按交付策略保留）';
    if (part?.report.oxygenRevisions) details.textContent += ' · 含 ' + part.report.oxygenRevisions + ' 处 Oxygen 修订，请核对发布内容';
    /** @param {string} label @param {() => void} handler */
    function action(label, handler) { const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.addEventListener('click', handler); actions.append(button); }
    const progress = document.createElement('p'); progress.className = 'knowledge-source-state'; progress.textContent = sourceState?.message || '';
    const disclosure = document.createElement('details'), summary = document.createElement('summary');
    disclosure.className = 'knowledge-source-policy';
    summary.textContent = recipe.revision ? '已锁定 Git 版本：' + recipe.revision + ' · 查看过滤条件' : '查看来源与过滤条件';
    disclosure.append(summary, policy);
    card.append(title, source, details, progress, disclosure);
    actions.className = 'knowledge-part-actions';
    return { card, progress, actions, action, needsAttention };
  }

  /**
   * Only change visibility. Validation, retry and publication always use the complete plan.
   * @param {{query:HTMLInputElement,attention:HTMLButtonElement,clear:HTMLButtonElement,
   *  summary:HTMLElement,tools:HTMLElement,list:HTMLElement}} ui
   */
  function bind({ query, attention, clear, summary, tools, list }) {
    let text = '', composing = false;
    function reset() {
      query.value = text = '';
      attention.setAttribute('aria-pressed', 'false');
    }
    function filter(scrollTop = 0) {
      const pending = attention.getAttribute('aria-pressed') === 'true';
      let visible = 0;
      const cards = list.querySelectorAll('.knowledge-part');
      for (const card of cards) {
        if (!(card instanceof HTMLElement)) continue;
        card.hidden = (pending && card.dataset.needsAttention !== 'true') || !card.dataset.filterText?.includes(text);
        if (!card.hidden) visible++;
      }
      list.scrollTop = scrollTop;
      summary.hidden = clear.hidden = !pending && !text;
      summary.textContent = visible ? '显示 ' + visible + '/' + cards.length + ' 份 · 筛选不影响核对与导出范围' : '没有匹配的手册，请调整筛选条件。';
    }
    function commit() {
      const next = query.value.normalize('NFKC').trim().toLowerCase();
      if (text === next) return;
      text = next;
      filter();
    }
    query.addEventListener('compositionstart', () => { composing = true; });
    query.addEventListener('compositionend', () => { composing = false; commit(); });
    query.addEventListener('input', event => {
      if (!composing && !(event instanceof InputEvent && event.isComposing)) commit();
    });
    attention.addEventListener('click', () => {
      attention.setAttribute('aria-pressed', String(attention.getAttribute('aria-pressed') !== 'true'));
      filter();
    });
    clear.addEventListener('click', () => { reset(); filter(); query.focus({ preventScroll: true }); });
    /** @param {number} count @param {number} pending @param {number} scrollTop */
    function refresh(count, pending, scrollTop) {
      tools.hidden = count < 2;
      if (tools.hidden) reset();
      attention.textContent = '只看待处理 ' + pending;
      attention.disabled = pending === 0;
      if (!pending) attention.setAttribute('aria-pressed', 'false');
      filter(scrollTop);
    }
    return { refresh, reset() { reset(); list.scrollTop = 0; } };
  }
  const api = { createCard, bind };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeCollection = api;
})(typeof window === 'undefined' ? globalThis : window);
