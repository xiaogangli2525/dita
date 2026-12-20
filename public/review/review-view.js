// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').ReviewDecision | null | undefined} Decision */
  /** @typedef {import('./review-contracts').DiffGroup} DiffGroup */
  /** @typedef {import('./review-contracts').DiffRow} DiffRow */
  /** @typedef {typeof import('../diff-core').inlineDiff} InlineDiff */
  /** @typedef {{type: 'insert' | 'delete' | 'comment', author?: string, content?: string, context?: string}} OxygenChange */
  /** @param {Event} event */
  const fromButton = event => Boolean(/** @type {Element | null} */ (event.target)?.closest?.('button'));

  // Both Git and Oxygen cards share the same order in Topic and Map views.
  // Keep the cursor local to this rendering, never reuse a source offset as a DOM identity.
  /** @param {HTMLElement} diff */
  function createNavigation(diff) {
    const doc = diff?.ownerDocument, bar = doc?.getElementById('reviewNavigation');
    const previous = doc?.getElementById('reviewPrevious'), next = doc?.getElementById('reviewNext');
    const position = doc?.getElementById('reviewPosition');
    if (!bar || !previous || !next || !position) return null;
    const more = doc.getElementById('reviewMore');
    more?.addEventListener('click', () => more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true')));
    const selector = '.diff-block, .oxy-change';
    /** @type {HTMLElement[]} */
    let cards = [];
    /** @type {HTMLElement[]} */
    let pending = [];
    /** @type {HTMLElement | null} */
    let current = null;
    const find = doc.getElementById('reviewFind'), row = doc.getElementById('reviewFindRow');
    const input = doc.getElementById('reviewQuery');
    const query = input instanceof HTMLInputElement ? input : null;
    const close = doc.getElementById('reviewFindClose');
    /** @type {WeakMap<HTMLElement,string>} */
    const text = new WeakMap();
    /** @type {Set<HTMLElement>} */
    let matches = new Set();
    let searching = false;
    /** @type {import('../data-contracts').DocumentState|undefined} */
    let documentFile;
    /** @param {string} value */
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    // Index only review content. Button labels and unchanged context are not changes.
    /** @param {HTMLElement} card */
    function searchable(card) {
      let value = text.get(card);
      if (value === undefined) {
        const file = card.closest('.map-review-topic')?.querySelector('.map-review-topic-header')?.textContent;
        const fields = card.querySelectorAll('.diff-line .text, .diff-conditions, .oxy-content, .oxy-author, .oxy-context');
        value = normalize([file || documentFile?.path, ...Array.from(fields, node => node.textContent)].join(' '));
        text.set(card, value);
      }
      return value;
    }
    // A decision can replace the list synchronously. Keep the boundary where
    // the reviewer left off even if the corresponding Oxygen card disappears.
    let gap = -1;
    /** @param {HTMLElement | null} card */
    const mark = card => {
      current?.removeAttribute('aria-current');
      current = card; gap = -1;
      current?.setAttribute('aria-current', 'true');
      const index = card ? pending.indexOf(card) : -1;
      const label = searching ? '匹配 ' : '待审 ';
      position.textContent = index < 0 ? label + pending.length + ' 处' : label + (index + 1) + ' / ' + pending.length;
    };
    /** @param {number} step @param {boolean} [keyboard] */
    function move(step, keyboard = false) {
      if (!pending.length) return;
      // Following an Oxygen decision the old card has gone. Start at
      // the gap instead of marking an unrelated card as selected.
      const from = current ? cards.indexOf(current) : gap;
      const index = from < 0 ? (step > 0 ? 0 : cards.length - 1) : from + (step > 0 && !current ? 0 : step);
      let i = (index + cards.length) % cards.length;
      for (let skipped = 0; !matches.has(cards[i]); skipped++) {
        if (skipped >= cards.length) return;
        i = (i + step + cards.length) % cards.length;
      }
      const card = cards[i];
      card.click();
      if (keyboard) card.focus({ preventScroll: true });
      const box = diff.getBoundingClientRect(), rect = card.getBoundingClientRect();
      diff.scrollTop += rect.top - box.top - Math.max(6, (diff.clientHeight - rect.height) / 2);
    }
    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    diff.addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const card = event.target.closest(selector);
      if (!(card instanceof HTMLElement)) return;
      if (!fromButton(event)) mark(card);
    });
    diff.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !(event.target instanceof HTMLElement) || !event.target.matches(selector)) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      if (!pending.length) return;
      current?.removeAttribute('aria-current');
      current = event.target;
      move(event.key === 'ArrowDown' ? 1 : -1, true);
    });
    function updateMatches() {
      const needle = normalize(query?.value || '');
      searching = Boolean(needle);
      pending = cards.filter(card => !card.matches('.decision-accept, .decision-reject') &&
        (!needle || searchable(card).includes(needle)));
      matches = new Set(pending);
      previous?.toggleAttribute('disabled', !pending.length);
      next?.toggleAttribute('disabled', !pending.length);
      mark(current);
    }
    /** @param {boolean} open */
    function toggleFind(open) {
      if (!find || !row || !query) return;
      row.hidden = !open;
      find.setAttribute('aria-expanded', String(open));
      if (open) query.focus();
      else { query.value = ''; updateMatches(); find.focus(); }
    }
    find?.addEventListener('click', () => toggleFind(Boolean(row?.hidden)));
    close?.addEventListener('click', () => toggleFind(false));
    query?.addEventListener('input', updateMatches);
    query?.addEventListener('keydown', event => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== 'Escape' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') toggleFind(false);
      else move(event.shiftKey ? -1 : 1);
    });
    /** @param {import('../data-contracts').DocumentState} [file] */
    const refresh = file => {
      cards = Array.from(diff.querySelectorAll(selector));
      bar.hidden = !cards.some(card => !card.matches('.decision-accept, .decision-reject'));
      if (query && row && (bar.hidden || documentFile !== file)) {
        row.hidden = true;
        query.value = '';
        find?.setAttribute('aria-expanded', 'false');
      }
      documentFile = file;
      current?.removeAttribute('aria-current');
      current = null;
      updateMatches();
    };
    /** @param {HTMLElement} card @param {()=>void} action */
    function decideAt(card, action) {
      const index = cards.indexOf(card);
      action();
      if (index < 0 || diff.contains(card)) return;
      if (card.matches('.oxy-change')) gap = index;
      else mark(cards[index] || null);
    }
    return { refresh, decideAt };
  }

  /** @param {{document: Document, diff: HTMLElement, inlineDiff?: InlineDiff}} options */
  function createReviewView({ document: documentRef, inlineDiff, diff }) {
    const navigation = createNavigation(diff);
    /** @param {HTMLElement} card @param {()=>void} action */
    function decideAt(card, action) {
      if (navigation) navigation.decideAt(card, action);
      else action();
    }
    /** @param {string} value */
    function reviewRowLabel(value) {
      const raw = String(value || '').trim();
      if (!raw) return '(空行)';
      const withoutTags = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (withoutTags) return withoutTags;
      const element = raw.match(/^<\/?([\w:.-]+)\b([^>]*)>/);
      if (!element) return raw;
      const attrs = element[2].replace(/\s+/g, ' ').trim().replace(/\/$/, '').trim();
      return `${element[1]}${attrs ? ` · ${attrs}` : ' 元素'}`;
    }

    /** @param {string} value */
    function reviewDiffLabel(value) {
      const raw = String(value || '').trim();
      const label = reviewRowLabel(raw);
      const element = raw.match(/^<([\w:.-]+)\b([^>]*)>/);
      if (!element) return label;
      const attrs = element[2].replace(/\s+/g, ' ').trim().replace(/\/$/, '').trim();
      return attrs && !label.includes(attrs) ? `${label} · ${attrs}` : label;
    }

    // Render a review row from the readable text projection.  Oxygen's Author
    // review surface keeps the surrounding sentence intact and marks only the
    // changed words; doing the same here avoids turning a one-word edit into a
    // large full-line diff in the right dock.
    /** @param {DiffRow} row @param {Decision} decision @param {ReturnType<InlineDiff> | null} [segments] */
    function createReviewLine(row, decision, segments = null) {
      const line = documentRef.createElement('div');
      line.className = `diff-line ${row.type}${segments ? ' inline' : ''}`;
      if (decision && ((decision === 'accept' && row.type === 'old') || (decision === 'reject' && row.type === 'new'))) {
        line.classList.add('inactive');
      }
      const num = documentRef.createElement('div');
      num.className = 'num';
      num.textContent = row.type === 'new' ? `+${row.newIndex}` : `-${row.oldIndex}`;
      const text = documentRef.createElement('div');
      text.className = 'text';
      const label = reviewDiffLabel(row.text);
      text.title = row.text;
      if (!segments) {
        text.textContent = label;
      } else {
        for (const segment of segments) {
          if (!segment.text) continue;
          const part = documentRef.createElement('span');
          part.className = `diff-inline-${segment.type}`;
          part.textContent = segment.text;
          text.append(part);
        }
      }
      line.append(num, text);
      return line;
    }

    /** @param {HTMLElement} container @param {readonly DiffRow[]} rows @param {Decision} decision */
    function appendReviewRows(container, rows, decision) {
      const oldRows = rows.filter(row => row.type === 'old');
      const newRows = rows.filter(row => row.type === 'new');
      // A replacement of equal line count can be paired for character-level
      // highlighting. Insertions/deletions and structural changes keep their
      // complete readable line so the reviewer still sees the affected element.
      if (oldRows.length && newRows.length && oldRows.length === newRows.length && typeof inlineDiff === 'function') {
        for (let index = 0; index < oldRows.length; index += 1) {
          const oldLabel = reviewDiffLabel(oldRows[index].text);
          const newLabel = reviewDiffLabel(newRows[index].text);
          const segments = inlineDiff(oldLabel, newLabel);
          const oldSegments = segments.filter(segment => segment.type === 'same' || segment.type === 'old');
          const newSegments = segments.filter(segment => segment.type === 'same' || segment.type === 'new');
          container.append(
            createReviewLine(oldRows[index], decision, oldSegments),
            createReviewLine(newRows[index], decision, newSegments)
          );
        }
        return;
      }
      for (const row of rows) container.append(createReviewLine(row, decision));
    }

    /** @param {readonly DiffRow[]} rows */
    function context(rows) {
      const element = documentRef.createElement('details');
      element.className = 'diff-context';
      const summary = documentRef.createElement('summary'), content = documentRef.createElement('pre');
      summary.textContent = '展开 ' + rows.length + ' 行未修改上下文';
      content.textContent = rows.map(row => row.text).join('\n');
      element.append(summary, content);
      return element;
    }

    /** @param {{group: DiffGroup, decision: Decision, number: number, label: string, conditions?: string[], focus(): void,
     * decide(value: import('../data-contracts').ReviewDecision | null): void}} options */
    function block({ group, decision, number, label, conditions = [], focus, decide }) {
      const element = documentRef.createElement('div');
      element.className = `diff-block${decision ? ` decision-${decision}` : ''}`;
      element.tabIndex = 0;
      element.setAttribute('aria-label', label);
      element.addEventListener('click', event => {
        if (!fromButton(event)) focus();
      });
      element.addEventListener('keydown', event => {
        if ((event.key === 'Enter' || event.key === ' ') && !fromButton(event)) {
          event.preventDefault(); element.click();
        }
      });
      const header = documentRef.createElement('div');
      header.className = 'diff-block-header';
      header.title = '点击定位到 Author 正文';
      const title = documentRef.createElement('span');
      title.textContent = '变更块 ' + number;
      const status = documentRef.createElement('span');
      status.className = 'diff-block-state';
      status.textContent = decision === 'accept' ? '已接受' : decision === 'reject' ? '已拒绝' : '待审阅';
      header.append(title, status);
      element.append(header);
      if (conditions.length) {
        const note = documentRef.createElement('p');
        note.className = 'diff-conditions'; note.textContent = conditions.join(' · ');
        element.append(note);
      }
      appendReviewRows(element, group.rows, decision);
      const actions = documentRef.createElement('div');
      actions.className = 'diff-actions';
      const decisions = /** @type {const} */ ([['accept', '接受此块'], ['reject', '拒绝此块']]);
      for (const [value, text] of decisions) {
        const button = documentRef.createElement('button');
        button.type = 'button'; button.className = 'review-' + value; button.textContent = text; button.disabled = Boolean(decision);
        button.addEventListener('click', () => decideAt(element, () => decide(value)));
        actions.append(button);
      }
      if (decision) {
        const reset = documentRef.createElement('button');
        reset.type = 'button'; reset.className = 'reset-review'; reset.textContent = '撤销决定';
        reset.addEventListener('click', () => decideAt(element, () => decide(null)));
        actions.append(reset);
      }
      element.append(actions);
      return element;
    }
    /** @param {OxygenChange} change @param {number} oxyIndex
     * @param {{focus(): void, decide(accept: boolean): void}} actions */
    function oxygen(change, oxyIndex, { focus, decide }) {
      const block = documentRef.createElement('div');
      block.className = 'oxy-change oxy-' + change.type + '-type';
      block.dataset.oxyIndex = String(oxyIndex);
      block.addEventListener('click', event => {
        if (fromButton(event)) return;
        focus();
      });
      block.tabIndex = 0;
      block.addEventListener('keydown', event => {
        if (event.target === block && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault(); block.click();
        }
      });
      const typeLabel = documentRef.createElement('span');
      typeLabel.className = 'oxy-type ' + change.type;
      typeLabel.textContent = change.type === 'insert' ? '插入' : change.type === 'delete' ? '删除' : '批注';
      const author = documentRef.createElement('span');
      author.className = 'oxy-author';
      author.textContent = change.author || '';
      block.append(typeLabel, author);
      if (change.content) {
        const content = documentRef.createElement('div');
        content.className = 'oxy-content';
        content.textContent = change.content;
        block.append(content);
      }
      if (change.context) {
        const ctx = documentRef.createElement('div');
        ctx.className = 'oxy-context';
        ctx.textContent = '上下文：' + change.context;
        block.append(ctx);
      }
      const actions = documentRef.createElement('div');
      actions.className = 'diff-actions';
      const accept = documentRef.createElement('button');
      accept.type = 'button'; accept.className = 'review-accept';
      accept.textContent = '接受';
      accept.addEventListener('click', () => decideAt(block, () => decide(true)));
      const reject = documentRef.createElement('button');
      reject.type = 'button'; reject.className = 'review-reject';
      reject.textContent = '拒绝';
      reject.addEventListener('click', () => decideAt(block, () => decide(false)));
      actions.append(accept, reject);
      block.append(actions);
      return block;
    }
    /** @param {import('../data-contracts').DocumentState} [file] */
    const refreshNavigation = file => navigation?.refresh(file);
    return { context, block, oxygen, refreshNavigation };
  }
  const api = { createReviewView };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaReviewView = api;
})(typeof window === 'undefined' ? globalThis : window);
