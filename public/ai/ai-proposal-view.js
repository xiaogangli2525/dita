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
    label.append(input, change.reviewFlags.length ? '已核实 · ' + change.reviewFlags.join('、') : '采纳此处');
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
  const api = { turn, changeRow };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiProposalView = api;
})(typeof window === 'undefined' ? globalThis : window);
