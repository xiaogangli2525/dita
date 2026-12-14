// @ts-check
'use strict';
// Keep real table headings in place. Clones inside Author would duplicate
// source identities, selections and review markers during serialization.
(() => {
  const editor = document.getElementById('visualEditor');
  if (!editor) return;
  /** @type {Map<Element,number>} */
  const heights = new Map();
  let limit = 0;
  /** @param {Element} head @param {number} height */
  function update(head, height) {
    head.classList.toggle('pinned-heading', height > 0 && height <= limit);
  }
  const sizes = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      if (target === editor) {
        // Chromium starts sticky offsets inside the editor's paper padding.
        editor.style.setProperty('--heading-inset', '-' + getComputedStyle(target).paddingTop);
        limit = Math.min(96, contentRect.height / 4);
        heights.forEach((height, head) => update(head, height));
      } else if (heights.has(target)) {
        heights.set(target, contentRect.height);
        update(target, contentRect.height);
      }
    }
  });
  sizes.observe(editor);

  // Only inspect changed subtrees. Typing in a cell never scans the manual.
  /** @param {Node} node */
  function track(node) {
    if (!(node instanceof Element)) return;
    if (node.matches('thead')) register(node);
    node.querySelectorAll('thead').forEach(register);
  }
  /** @param {Element} head */
  function register(head) {
    if (!editor?.contains(head)) {
      heights.delete(head);
      sizes.unobserve(head);
    } else if (!heights.has(head)) {
      heights.set(head, 0);
      sizes.observe(head);
    }
  }
  new MutationObserver(records => {
    for (const record of records) {
      record.removedNodes.forEach(track);
      record.addedNodes.forEach(track);
    }
  }).observe(editor, { childList: true, subtree: true });
  track(editor);
})();
