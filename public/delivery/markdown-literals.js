// @ts-check
'use strict';
(function (root) {
  // Escape literal XML text before inserting it into Markdown prose.
  /** @param {string} text */
  function mdText(text, inCell = false) {
    const escaped = text.replace(/&(?=(?:[a-z][a-z0-9]*|#\d+|#x[\da-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return inCell ? escaped.replace(/\\/g, '&#92;') : escaped;
  }

  /** @param {string} text */
  function mdEscape(text) {
    return mdText(String(text || '')).replace(/([\\`*{}[\]()#+\-.!])/g, '\\$1');
  }

  // CommonMark code spans require a delimiter longer than every internal run.
  /** @param {string} value */
  function backtickFence(value, min = 1) {
    let longest = 0;
    for (const run of value.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
    return '`'.repeat(Math.max(min, longest + 1));
  }
  /** @param {string} text */
  function mdCode(text, inCell = false) {
    // Fold a soft line break before splitting physical table rows. Otherwise
    // the table renderer inserts a literal <br> into the code span.
    const value = text.replace(/\r\n|[\r\n]/g, ' ');
    // GFM removes one escape before pipes even inside code spans. An HTML
    // code element with entities preserves literal backslashes and pipes.
    if (inCell && /\\+\|/.test(value)) {
      return '<code>' + mdText(value).replace(/[\\|`*_[\]~]/g, ch => '&#' + ch.charCodeAt(0) + ';') + '</code>';
    }
    if (!value) return '';
    const fence = backtickFence(value);
    const padded = /^`|`$/.test(value) || /^ .+ $/.test(value) && /[^ ]/.test(value);
    return fence + (padded ? ' ' : '') + value + (padded ? ' ' : '') + fence;
  }

  // GFM rows must stay on one physical line. Numeric character references
  // carry code whitespace and punctuation through the table parser unchanged.
  /** @param {string} text */
  function mdTableCode(text) {
    const value = text.replace(/[\s\p{P}\p{S}]/gu, ch => '&#' + ch.codePointAt(0) + ';');
    return '<pre><code>' + value + '</code></pre>';
  }

  const api = { mdText, mdEscape, backtickFence, mdCode, mdTableCode };
  if (typeof module !== 'undefined') module.exports = api;
  else root.DitaMarkdownLiterals = api;
})(typeof window === 'undefined' ? globalThis : window);
