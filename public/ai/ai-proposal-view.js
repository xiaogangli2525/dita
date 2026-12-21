// @ts-check
'use strict';
(function (root) {
  const diff = typeof module !== 'undefined' ? require('../diff-core') : root.DitaDiffCore;
  /** @param {HTMLElement} log @param {string} instruction
   * @param {Pick<import('./ai-contracts').AiResult, 'summary' | 'questions' | 'blockedReason'>} result */
  function turn(log, instruction, result) {
    const document = log.ownerDocument;
    log.hidden = false;
    log.querySelector('#aiQuestions')?.removeAttribute('id');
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

  /** @param {Document} document @param {import('./ai-contracts').AiAppliedResult['changes'][number]} change
   * @param {string} source @param {boolean} multiple */
  function changeRow(document, change, source, multiple) {
    const row = document.createElement('div'); row.className = 'ai-change';
    const location = document.createElement('p'); location.className = 'ai-change-location';
    const line = source.slice(0, change.start).split(/\r\n?|\n/).length;
    location.textContent = '第 ' + line + ' 行' + (change.conditions?.length ? ' · ' + change.conditions.join('；') : '');
    row.append(location);
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'checkbox';
    label.append(input, change.reviewFlags.length ? '核实并采纳 · ' + change.reviewFlags.join('、') : '采纳此处');
    const jump = document.createElement('button'); jump.type = 'button'; jump.textContent = '定位原文';
    location.append(label, jump);
    const one = multiple ? document.createElement('button') : null;
    if (one) {
      one.type = 'button'; one.dataset.applyOne = change.id; one.textContent = '只应用此处';
      one.title = '仅应用已勾选的这一处，其余修改保留在提案中';
      location.append(one);
    }

    // Share one alignment between the two projections. Unchanged words between
    // independent edits remain ordinary text on both sides.
    const parts = diff.inlineDiff(change.text, change.after);
    for (const [title, name, side] of [['原文', 'before', 'old'], ['修改后', 'after', 'new']]) {
      const cell = document.createElement('div'), heading = document.createElement('strong'), text = document.createElement('pre');
      cell.className = 'ai-' + name; heading.textContent = title;
      for (const part of parts) {
        if (part.type === 'same') text.append(part.text);
        else if (part.type === side) {
          const mark = document.createElement('mark'); mark.textContent = part.text; text.append(mark);
        }
      }
      if (change.reviewContext) {
        text.prepend(change.reviewContext.left);
        text.append(change.reviewContext.right);
      }
      if (!text.hasChildNodes()) text.textContent = side === 'old' ? '（新增文字）' : '（删除文字）';
      cell.append(heading, text); row.append(cell);
    }
    return { row, input, jump, one };
  }
  /** @typedef {import('./ai-contracts').AiAppliedResult} Result
   * @param {HTMLDialogElement} dialog
   * @param {{changed():void, clearHighlight():void, docked():boolean, report(error:unknown):void,
   * apply(id:string):void}} actions */
  function createReview(dialog, actions) {
    const { required: get, control } = root.DitaAppDom;
    const aiApply = control('aiApply', HTMLButtonElement);
    const aiDiff = control('aiDiff', HTMLDetailsElement);
    const changes = get('aiChanges');
    /** @type {Set<string>} */
    const checked = new Set();
    const batch = get('aiBatchReview'), count = get('aiReviewCount');
    const ordinary = control('aiSelectOrdinary', HTMLButtonElement);
    const clearSelection = control('aiClearSelection', HTMLButtonElement);
    const nextTechnical = control('aiNextTechnical', HTMLButtonElement);
    /** @type {{id:string, input:HTMLInputElement, technical:boolean}[]} */
    const items = [];
    let cursor = -1;
    /** @param {boolean} selectOrdinary */
    function selectBatch(selectOrdinary) {
      if (batch.hidden || (selectOrdinary ? ordinary : clearSelection).disabled) return;
      for (const { input, id, technical } of items) {
        if (selectOrdinary && technical) continue;
        input.checked = selectOrdinary;
        if (selectOrdinary) checked.add(id); else checked.delete(id);
      }
      if (!selectOrdinary) cursor = -1;
      actions.changed();
    }
    ordinary.addEventListener('click', () => selectBatch(true));
    clearSelection.addEventListener('click', () => selectBatch(false));
    function jumpTechnical(direction = 1) {
      if (batch.hidden || nextTechnical.disabled) return;
      for (let step = 1; step <= items.length; step++) {
        const index = (cursor + step * direction + items.length) % items.length;
        const { technical, id, input } = items[index];
        if (!technical || checked.has(id)) continue;
        cursor = index;
        input.focus({ preventScroll: true });
        input.scrollIntoView({ block: 'center', inline: 'nearest' });
        return;
      }
    }
    nextTechnical.addEventListener('click', () => jumpTechnical());
    changes.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || nextTechnical.disabled || batch.hidden) return;
      const index = items.findIndex(item => item.input === event.target);
      if (index < 0) return;
      event.preventDefault();
      cursor = index;
      jumpTechnical(event.key === 'ArrowDown' ? 1 : -1);
    });
    let generation = 0;
    const back = dialog.ownerDocument.createElement('button');
    back.type = 'button'; back.className = 'ai-return'; back.textContent = '返回 AI 提案';
    dialog.append(back);
    /** @type {{jump:HTMLElement,scroll:number}|null} */
    let preview = null;

    function restoreReview() {
      if (!preview) return;
      actions.clearHighlight();
      dialog.classList.remove('ai-peek');
      dialog.scrollTop = preview.scroll;
      preview.jump.focus({ preventScroll: true });
      preview = null;
    }
    back.addEventListener('click', restoreReview);

    function clear() {
      generation++;
      restoreReview();
      items.length = 0;
      cursor = -1;
      batch.hidden = true;
      checked.clear();
      get('aiReview').hidden = true;
      changes.replaceChildren();
    }
    /** @param {boolean} locked @param {boolean} pending */
    function update(locked, pending) {
      changes.querySelectorAll('input,button').forEach(node => {
        if (!(node instanceof HTMLInputElement || node instanceof HTMLButtonElement)) return;
        node.disabled = locked || (node.dataset.applyOne !== undefined && !checked.has(node.dataset.applyOne));
      });
      if (!batch.hidden) {
        const remaining = items.filter(item => item.technical && !checked.has(item.id)).length;
        const summary = '已选 ' + checked.size + '/' + items.length + (nextTechnical.hidden ? '' : ' · 待核对 ' + remaining);
        if (count.textContent !== summary) count.textContent = summary;
        ordinary.disabled = locked || !pending || !items.some(item => !item.technical && !checked.has(item.id));
        clearSelection.disabled = locked || !pending || !checked.size;
        nextTechnical.disabled = locked || !pending || !remaining;
      }
      aiApply.textContent = '应用已选 ' + checked.size + ' 处';
      aiApply.disabled = locked || !checked.size || !pending;
    }
    /** @param {Result} result @param {string} source @param {readonly string[]|undefined} restored
     * @param {(change:Result['changes'][number], current:()=>boolean)=>Promise<void>} locate */
    function render(result, source, restored, locate) {
      clear();
      const ticket = generation;
      const current = () => ticket === generation;
      aiDiff.open = result.changes.length > 1 || result.changes.some(change => change.reviewFlags.length);
      get('aiReview').hidden = !result.changes.length;
      get('aiReviewTitle').textContent = '修改提案 · ' + result.changes.length + ' 处';
      const flags = [...new Set(result.changes.flatMap(change => change.reviewFlags))];
      get('aiTechnicalReview').hidden = !flags.length; get('aiTechnicalReview').textContent = '请核对技术信息：' + flags.join('、') + '。请逐项核实后勾选。未选修改会保留。';
      batch.hidden = result.changes.length < 2;
      nextTechnical.hidden = !flags.length;
      ordinary.hidden = result.changes.every(change => change.reviewFlags.length);
      for (const change of result.changes) {
        const { row, input, jump, one } = changeRow(dialog.ownerDocument, change, source, result.changes.length > 1);
        items.push({ id: change.id, input, technical: change.reviewFlags.length > 0 });
        input.checked = !change.reviewFlags.length && (!restored || restored.includes(change.id));
        if (input.checked) checked.add(change.id);
        input.addEventListener('change', () => {
          if (!current() || input.disabled) return;
          if (input.checked) checked.add(change.id); else checked.delete(change.id);
          actions.changed();
        });
        jump.addEventListener('click', async () => {
          if (!current() || jump.disabled) return;
          try {
            if (!actions.docked()) {
              preview = { jump, scroll: dialog.scrollTop };
              dialog.classList.add('ai-peek');
              back.focus();
            }
            await locate(change, current);
          } catch (error) {
            if (!current()) return;
            restoreReview();
            actions.report(error);
          }
        });
        one?.addEventListener('click', () => {
          if (current() && !one.disabled && checked.has(change.id)) actions.apply(change.id);
        });
        changes.append(row);
      }
      get('aiAcceptArea').hidden = !result.changes.length;
    }
    function previous() {
      get('aiReviewTitle').textContent = '上一轮提案 · ' + changes.childElementCount + ' 处';
    }
    return { render, update, clear, previous, restoreReview, previewing: () => Boolean(preview),
      checked: /** @type {ReadonlySet<string>} */ (checked) };
  }
  const api = { turn, changeRow, createReview };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiProposalView = api;
})(typeof window === 'undefined' ? globalThis : window);
