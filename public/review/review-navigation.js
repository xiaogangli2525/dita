// @ts-check
'use strict';
(function (root) {
  const fieldSelector = '.diff-line .text, .diff-conditions, .oxy-content, .oxy-author, .oxy-context';
  /** @param {string} value */
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  // Only the selected card needs DOM offsets. Map folded text back to the
  // original UTF-16 positions, including whitespace runs and ligatures.
  /** @param {string} text @param {string} needle */
  function matchOffsets(text, needle) {
    const folded = normalize(text);
    const index = folded.indexOf(needle);
    if (index < 0 || !needle) return null;
    const end = index + needle.length;
    if (text.toLowerCase() === folded && text.length === folded.length) return { start: index, end };
    let length = 0, start = -1;
    for (const part of text.matchAll(/\s+|\P{M}\p{M}*|\p{M}+/gu)) {
      const size = /^\s/.test(part[0]) ? Number(length > 0) : normalize(part[0]).length;
      length += size;
      if (length > index && start < 0) start = part.index;
      if (length >= end) {
        const stop = part.index + part[0].length;
        return normalize(text.slice(start, stop)).includes(needle) ? { start, end: stop } : null;
      }
    }
    return null;
  }

  // One Range can cross several inline diff spans. Keep their markup,
  // decision buttons and the author's text selection intact.
  /** @param {Element} field @param {string} needle */
  function firstHit(field, needle) {
    const offsets = matchOffsets(field.textContent || '', needle);
    if (!offsets) return null;
    const doc = field.ownerDocument, range = doc.createRange();
    const walker = doc.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const limit = offset + (node.textContent || '').length;
      if (offset <= offsets.start && offsets.start < limit) range.setStart(node, offsets.start - offset);
      if (offsets.end <= limit) {
        range.setEnd(node, offsets.end - offset);
        return range;
      }
      offset = limit;
    }
    return null;
  }

  /** @param {HTMLElement|null} card @param {string} needle */
  function highlight(card, needle) {
    const registry = root.CSS?.highlights;
    registry?.delete('dita-review-hit');
    if (!needle || !card) return null;
    /** @type {Range[]} */
    const ranges = [];
    for (const field of card.querySelectorAll(fieldSelector)) {
      const range = firstHit(field, needle);
      if (range) ranges.push(range);
      if (ranges.length === 64) break;
    }
    if (ranges.length && registry && root.Highlight) registry.set('dita-review-hit', new root.Highlight(...ranges));
    return ranges[0] || null;
  }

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
    let needle = '';
    /** @type {Range|null} */
    let hit = null;
    /** @type {import('../data-contracts').DocumentState|undefined} */
    let documentFile;
    // Index only review content. Button labels and unchanged context are not changes.
    /** @param {HTMLElement} card */
    function searchable(card) {
      let value = text.get(card);
      if (value === undefined) {
        const file = card.closest('.map-review-topic')?.querySelector('.map-review-topic-header')?.textContent;
        const fields = card.querySelectorAll(fieldSelector);
        // Separate fields so a phrase cannot start in deleted text and end in its replacement.
        value = [file || documentFile?.path || '', ...Array.from(fields, node => node.textContent || '')].map(normalize).join('\n');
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
      hit = highlight(index >= 0 ? card : null, needle);
      const label = needle ? '匹配 ' : '待审 ';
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
      const box = diff.getBoundingClientRect(), bounds = card.getBoundingClientRect();
      const rect = hit && bounds.height > diff.clientHeight ? hit.getBoundingClientRect() : bounds;
      diff.scrollTop += rect.top - box.top - Math.max(6, (diff.clientHeight - rect.height) / 2);
    }
    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    diff.addEventListener('click', event => {
      if (!(event.target instanceof Element)) return;
      const card = event.target.closest(selector);
      if (!(card instanceof HTMLElement)) return;
      if (!event.target.closest('button')) mark(card);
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
      needle = normalize(query?.value || '');
      pending = cards.filter(card => !card.matches('.decision-accept, .decision-reject') &&
        (!needle || searchable(card).includes(needle)));
      matches = new Set(pending);
      previous?.toggleAttribute('disabled', !pending.length);
      next?.toggleAttribute('disabled', !pending.length);
      const boundary = gap;
      mark(current);
      gap = boundary;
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

  const api = { createNavigation, matchOffsets };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaReviewNavigation = api;
})(typeof window === 'undefined' ? globalThis : window);
