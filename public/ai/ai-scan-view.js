// @ts-check
'use strict';
(function (root) {
  // Emphasize literal values only. The author decides whether two values differ.
  /** @param {HTMLElement} node @param {string} text */
  function parameters(node, text) {
    const document = node.ownerDocument;
    const number = /[-+]?\d+(?:\.\d+)?(?:\s*[~～–]\s*\d+(?:\.\d+)?)?/;
    const unit = /毫秒|微秒|秒|分钟|小时|(?:ms|us|s|kHz|MHz|Hz|Mbps|kbps|bps|KB|MB|GB|mV|mA)\b/;
    const pattern = new RegExp('(?<!\\w)' + number.source + '(?:\\s*(?:' + unit.source + ')|\\b)|(?<![A-Za-z])(?:' + unit.source + ')', 'g');
    let start = 0;
    for (const match of text.matchAll(pattern)) {
      const value = match[0];
      const mark = document.createElement('mark'); mark.textContent = value;
      node.append(text.slice(start, match.index), mark); start = match.index + value.length;
    }
    node.append(text.slice(start));
  }

  const labels = { pending: '待核对', verified: '已核对', ignored: '已忽略', stale: '需重扫', applied: '已处理' };

  // Each render owns its checkboxes. A filter or report change cannot leave
  // hidden selections behind or affect suggestions on another page.
  /** @param {HTMLElement} summary
   * @param {(keys:string[], decision:'verified'|'ignored'|'pending')=>void} commit */
  function createBatch(summary, commit) {
    const doc = summary.ownerDocument;
    const bar = doc.createElement('div'), count = doc.createElement('span');
    bar.className = 'ai-scan-batch'; bar.hidden = true;
    count.setAttribute('role', 'status');
    bar.append(count);
    /** @type {Map<string,HTMLInputElement>} */
    const boxes = new Map();
    const selected = () => [...boxes].filter(([, box]) => box.checked).map(([key]) => key);
    function update() {
      const size = selected().length;
      count.textContent = '已选 ' + size + ' 条';
      bar.hidden = !size;
      all.textContent = size === boxes.size ? '取消全选' : '全选已显示';
    }
    /** @param {string} label @param {()=>void} action */
    function button(label, action) {
      const node = doc.createElement('button'); node.type = 'button'; node.textContent = label;
      node.addEventListener('click', action);
      return node;
    }
    const all = button('全选已显示', () => {
      const select = selected().length !== boxes.size;
      for (const box of boxes.values()) box.checked = select;
      update();
    });
    all.title = '仅选择已显示且可标记的建议，不含已处理和需重扫项';
    summary.append(all);
    bar.append(button('标为已核对', () => commit(selected(), 'verified')),
      button('忽略', () => commit(selected(), 'ignored')),
      button('恢复待核对', () => commit(selected(), 'pending')),
      button('取消', () => { for (const box of boxes.values()) box.checked = false; update(); all.focus(); }));
    return {
      bar,
      /** @param {HTMLElement} node @param {string} key @param {string} title */
      add(node, key, title) {
        const box = doc.createElement('input'); box.type = 'checkbox';
        box.setAttribute('aria-label', '选择建议 ' + title);
        box.addEventListener('change', update);
        boxes.set(key, box);
        node.querySelector('.ai-scan-labels')?.prepend(box);
      }
    };
  }

  /** @param {Document} document @param {{key:string, label:string, command?:string, summary:string, suggestion:string, state:keyof typeof labels}} info */
  function card(document, { key, label, command, summary, suggestion, state }) {
    const node = document.createElement('article'); node.className = 'ai-scan-card'; node.dataset.finding = key;
    const header = document.createElement('div'), category = document.createElement('span');
    header.className = 'ai-scan-labels'; category.className = 'ai-eyebrow'; category.textContent = label;
    header.append(category);
    if (command) {
      const symbol = document.createElement('code'); symbol.textContent = command;
      header.append(symbol);
    }
    const title = document.createElement('h4'), advice = document.createElement('p');
    title.textContent = summary; advice.textContent = suggestion;
    if (state !== 'pending') {
      const badge = document.createElement('span'); badge.className = 'ai-scan-badge';
      badge.classList.toggle('is-applied', state === 'applied' || state === 'verified');
      badge.textContent = state === 'stale' ? '证据已变化 · 需重扫' : labels[state];
      title.append(badge);
    }
    const comparison = document.createElement('div'); comparison.className = 'ai-scan-comparison';
    node.append(header, title, advice, comparison);
    return { node, comparison };
  }

  /** @param {Document} document @param {{path:string, kind:string, conditions:readonly string[]}} input
   * @param {number} line @param {string} text @param {boolean} technical */
  function evidence(document, input, line, text, technical) {
    const row = document.createElement('div'), location = document.createElement('strong');
    const quote = document.createElement('pre'), actions = document.createElement('div');
    row.className = 'ai-scan-evidence'; actions.className = 'ai-scan-actions';
    location.textContent = input.path + ' · 第 ' + line + ' 行' + (input.kind === 'fn' ? ' · 注脚' : '');
    if (technical) parameters(quote, text);
    else quote.textContent = text;
    row.append(location, quote);
    if (input.conditions.length) {
      const conditions = document.createElement('small');
      conditions.textContent = input.conditions.join('；');
      row.append(conditions);
    }
    row.append(actions);
    return { row, actions };
  }
  // Keep the last source jump visible across filter changes and redraws.
  // A report owns its evidence objects, so a fresh scan starts unmarked.
  function createLocator() {
    /** @type {WeakMap<object,HTMLElement>} */
    let rows = new WeakMap();
    /** @type {object | undefined} */
    let last;
    let request = 0;
    /** @param {object} ref @param {HTMLElement} row */
    function register(ref, row) {
      rows.set(ref, row);
      if (last === ref) row.setAttribute('aria-current', 'location');
    }
    /** @param {object} ref */
    function begin(ref) {
      const ticket = ++request;
      return () => {
        if (ticket !== request) return;
        if (last) rows.get(last)?.removeAttribute('aria-current');
        last = ref;
        rows.get(ref)?.setAttribute('aria-current', 'location');
      };
    }
    function redraw() { rows = new WeakMap(); }
    function clear() { request++; last = undefined; redraw(); }
    return { register, begin, clear, redraw };
  }
  const api = { card, evidence, createLocator, createBatch, labels };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaAiScanView = api;
})(typeof window === 'undefined' ? globalThis : window);
