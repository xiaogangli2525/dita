// @ts-check
'use strict';
(function (root) {
  /** @typedef {ReturnType<typeof projection>['texts'][number]} ProjectedText
   * @typedef {ReturnType<typeof projection>['elements'][number]} ProjectedElement
   * @typedef {ReturnType<typeof changesInRange>[number]} VisibleChange
   * @typedef {VisibleChange['range']} TextRange */
  const { projection, changesInRange } = typeof module !== 'undefined' ? require('../editor/text-projection') : root.DitaTextProjection;
  const blockSelector = 'p,li,pre,tr,dt,dd,h2,h3,h4,h5,h6,[data-dita-source="note"],[data-dita-source="table"],[data-dita-source="section"],[data-dita-source="example"],[data-dita-source="fig"],ul,ol,dl';

  /** @param {HTMLElement} surface */
  function clear(surface) {
    for (const ghost of surface.querySelectorAll('[data-review-ghost]')) ghost.remove();
    const wrappers = /** @type {NodeListOf<HTMLElement>} */ (surface.querySelectorAll('[data-review-decoration]'));
    for (const wrapper of wrappers) {
      if (wrapper.ditaReviewOriginal) wrapper.replaceWith(wrapper.ditaReviewOriginal);
    }
  }

  /** @param {{source: string, baseline: string, surface: HTMLElement,
   * createAuthorTopic(source: string, document: Document, normalizeOxygen: boolean): HTMLElement}} options */
  function create({ source, baseline, surface, createAuthorTopic }) {
    const documentRef = surface.ownerDocument;
    const current = projection(source, surface);
    // The baseline is never attached to a browsing context: rendering it must
    // not fetch its images just to calculate a text-only review projection.
    const previous = projection(baseline, createAuthorTopic(baseline, documentRef.implementation.createHTMLDocument(''), true));
    /** @type {Map<ProjectedText, {insertions: TextRange[], deletions: {at: number, value: string}[]}>} */
    const operations = new Map();
    /** @param {ProjectedText} token */
    function operation(token) {
      let edits = operations.get(token);
      if (!edits) {
        edits = { insertions: [], deletions: [] };
        operations.set(token, edits);
      }
      return edits;
    }
    /** @param {'old' | 'new'} type @param {string} value */
    function marker(type, value) {
      const node = documentRef.createElement(type === 'old' ? 'del' : 'ins');
      node.dataset.reviewText = type;
      node.textContent = value;
      node.title = type === 'old' ? '待审阅：删除的内容' : '待审阅：新增的内容';
      return node;
    }

    /** @param {ProjectedElement & {node: HTMLElement}} element @param {number} offset @param {HTMLElement | null | undefined} anchor */
    function deletedBlock(element, offset, anchor) {
      const ghost = /** @type {HTMLElement} */ (element.node.cloneNode(true));
      ghost.dataset.reviewGhost = 'true';
      ghost.classList.add('review-deleted-block');
      ghost.title = '待审阅：删除的内容';
      for (const node of [ghost, ...ghost.querySelectorAll('*')]) {
        for (const attribute of Array.from(node.attributes)) {
          if (/^(?:id|tabindex|role|href|data-fn.*|data-oxy-index|data-dita-original)$/.test(attribute.name)) node.removeAttribute(attribute.name);
        }
        node.classList.remove('fn-ref');
        if (node.hasAttribute('contenteditable')) node.setAttribute('contenteditable', 'false');
      }
      // A deleted row belongs in its original table section; a paragraph
      // belongs beside its siblings, rather than inside the following cell.
      /** @type {Element | null | undefined} */
      let parent = current.elements.filter(item => item.node && item.name === element.parent?.name && item.start <= offset && item.end >= offset).at(-1)?.node;
      if (!parent && ghost.matches('tr')) {
        const table = current.elements.filter(item => item.node?.matches('[data-dita-source="table"]') && item.start <= offset && item.end >= offset).at(-1)?.node?.querySelector('table');
        const sectionName = element.node.parentElement?.tagName.toLowerCase();
        if (table && sectionName) {
          parent = table.querySelector(sectionName);
          if (!parent) { parent = documentRef.createElement(sectionName); table.append(parent); }
        }
      }
      if (parent) {
        const next = current.elements.find(item => item.node?.parentNode === parent && item.start >= offset)?.node;
        parent.insertBefore(ghost, next || null);
      } else {
        const next = current.texts.find(item => item.end > offset)?.node.parentElement;
        const previous = current.texts.findLast(item => item.start <= offset)?.node.parentElement;
        const sibling = (next || previous || anchor)?.closest(element.node.tagName.toLowerCase());
        if (sibling && sibling !== surface && surface.contains(sibling)) {
          if (next) sibling.before(ghost); else sibling.after(ghost);
        } else if (anchor && surface.contains(anchor)) anchor.prepend(ghost);
        else surface.append(ghost);
      }
      return ghost;
    }

    /** @param {{start: number, end: number, oldStart: number, oldEnd: number, anchor?: HTMLElement | null}} change */
    function mark({ start, end, oldStart, oldEnd, anchor }) {
      const additions = changesInRange(current.texts, start, end);
      const removals = changesInRange(previous.texts, oldStart, oldEnd);
      /** @param {VisibleChange[]} items */
      const valueOf = items => items.map(({ token, range }) => token.node.data.slice(range.from, range.to)).join('');
      if (valueOf(additions) === valueOf(removals)) return [];
      for (const { token, range } of additions) operation(token).insertions.push(range);

      const fullBlocks = previous.elements.filter(
        /** @returns {item is ProjectedElement & {node: HTMLElement}} */
        item => Boolean(item.node?.matches(blockSelector)) && item.start >= oldStart && item.end <= oldEnd
      );
      const deleted = fullBlocks.filter(item => !fullBlocks.some(parent => parent !== item && parent.start <= item.start && parent.end >= item.end));
      const ghosts = deleted.map(item => deletedBlock(item, start, anchor));
      const remaining = removals.filter(({ token }) => !deleted.some(item => token.start >= item.start && token.end <= item.end));
      const removed = valueOf(remaining);
      if (!removed) return ghosts;

      // Prefer the text at the deletion boundary, including the preceding
      // token's end. This keeps deletions at the end of a bold/code span in it.
      /** @type {ProjectedText | undefined} */
      let token = current.texts.find(item => item.start <= start && item.end >= start) || additions[0]?.token || current.texts.find(item => item.start >= start);
      if (token && anchor && !additions.length && !anchor.contains(token.node)) {
        token = current.texts.findLast(item => anchor.contains(item.node) && item.end <= start);
      }
      if (token) {
        const at = token.units.findIndex(unit => unit.end > start);
        operation(token).deletions.push({ at: at < 0 ? token.node.data.length : at, value: removed });
      } else if (anchor) {
        const deletion = marker('old', removed);
        deletion.dataset.reviewGhost = 'true';
        anchor.append(deletion);
        ghosts.push(deletion);
      }
      return ghosts;
    }

    function finish() {
      for (const [token, edits] of operations) {
        const text = token.node, wrapper = documentRef.createElement('span');
        wrapper.dataset.reviewDecoration = 'true';
        wrapper.ditaReviewOriginal = text;
        const points = new Set([0, text.data.length]);
        for (const range of edits.insertions) { points.add(range.from); points.add(range.to); }
        for (const deletion of edits.deletions) points.add(deletion.at);
        const offsets = Array.from(points).sort((a, b) => a - b);
        for (let i = 0; i < offsets.length; i++) {
          const at = offsets[i], next = offsets[i + 1];
          for (const deletion of edits.deletions.filter(item => item.at === at)) wrapper.append(marker('old', deletion.value));
          if (next === undefined || next === at) continue;
          const value = text.data.slice(at, next);
          wrapper.append(edits.insertions.some(range => range.from <= at && range.to >= next) ? marker('new', value) : documentRef.createTextNode(value));
        }
        text.replaceWith(wrapper);
      }
    }
    return { mark, finish };
  }

  const api = { create, clear };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaReviewMarkup = api;
})(typeof window === 'undefined' ? globalThis : window);
