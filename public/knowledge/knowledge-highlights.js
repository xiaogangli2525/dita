// @ts-check
'use strict';
(function (root) {
  // Serialized into the standalone reader, so all runtime dependencies are local.
  /** @param {(query:string) => string[]} terms */
  function createHighlights(terms) {
    /** @param {string} word */
    const escapePattern = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    /** @param {string} term */
    function pattern(term) {
      const literal = escapePattern(term);
      const identifier = /^at\+[a-z0-9_]+$|^[a-z][a-z0-9]*_[a-z0-9_]*$|^-?(?:0x[\da-f]+|\d+)$/i.test(term);
      return identifier ? '(?<![a-z0-9_])' + literal + '(?![a-z0-9_])' : literal;
    }
    // Compile once per search, including when semantic results replace the first list.
    /** @param {string} query */
    function prepare(query) {
      const parts = terms(query).filter(Boolean).sort((a, b) => b.length - a.length).map(pattern);
      const regex = parts.length ? new RegExp(parts.join('|'), 'giu') : null;
      /** @param {HTMLElement} node @param {string} text */
      return function highlight(node, text) {
        const document = node.ownerDocument;
        if (!regex) { node.textContent = text; return; }
        let last = 0;
        for (const match of text.matchAll(regex)) {
          const mark = document.createElement('mark'); mark.textContent = match[0];
          node.append(text.slice(last, match.index), mark); last = match.index + match[0].length;
        }
        node.append(text.slice(last));
      };
    }
    /** @param {HTMLElement} article */
    function clearHit(article) {
      for (const mark of article.querySelectorAll('mark.kb-hit')) {
        const parent = mark.parentNode;
        mark.replaceWith(article.ownerDocument.createTextNode(mark.textContent || '')); parent?.normalize();
      }
      article.querySelector('.kb-hit-context')?.classList.remove('kb-hit-context');
    }
    // Search only the chosen source block, or the chapter when a result has no finer anchor.
    /** @param {HTMLElement} article @param {HTMLElement} target
     * @param {readonly {anchor:string}[]} toc @param {string} query */
    function revealHit(article, target, toc, query) {
      const document = article.ownerDocument;
      const patterns = terms(query).filter(Boolean).map(term => new RegExp(pattern(term), 'iu'));
      if (!patterns.length) return null;
      const chapter = toc.findIndex(entry => entry.anchor === target.id);
      const next = chapter >= 0 && toc[chapter + 1] && document.getElementById(toc[chapter + 1].anchor);
      const walker = document.createTreeWalker(chapter >= 0 ? article : target, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      walker.currentNode = target;
      /** @type {Text[]} */
      let nodes = [];
      /** @type {{nodes:Text[], priority:number, start:number, end:number} | undefined} */
      let best;
      let group;
      function consider() {
        if (!nodes.length) return;
        const value = nodes.map(node => node.data).join('');
        for (let priority = 0; priority < (best?.priority ?? patterns.length); priority++) {
          const match = patterns[priority].exec(value);
          if (match) { best = { nodes, priority, start: match.index, end: match.index + match[0].length }; break; }
        }
        nodes = [];
      }
      for (let node = walker.nextNode(); node && node !== next; node = walker.nextNode()) {
        if (!(node instanceof Text)) {
          if (node instanceof Element && node.matches('br,button,del,[hidden]')) consider();
          continue;
        }
        const parent = node.parentElement;
        if (!parent || parent.closest('button,del,[hidden],script,style')) continue;
        const block = parent.closest('h1,h2,h3,h4,h5,h6,p,pre,li,td,th,dt,dd,div,section,article');
        if (block !== group) { consider(); if (best?.priority === 0) break; group = block; }
        nodes.push(node);
      }
      consider();
      if (!best) return null;
      let offset = 0, first;
      for (const node of best.nodes) {
        const end = offset + node.length, from = Math.max(best.start, offset), to = Math.min(best.end, end);
        if (to > from) {
          const range = document.createRange(); range.setStart(node, from - offset); range.setEnd(node, to - offset);
          const mark = document.createElement('mark'); mark.className = 'kb-hit'; range.surroundContents(mark); first ||= mark;
        }
        offset = end;
        if (offset >= best.end) break;
      }
      return first;
    }
    return { prepare, clearHit, revealHit };
  }
  const api = { createHighlights };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaKnowledgeHighlights = api;
})(typeof window === 'undefined' ? globalThis : window);
