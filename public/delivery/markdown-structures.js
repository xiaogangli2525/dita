// @ts-check
'use strict';
(function (root) {
  const structure = typeof module !== 'undefined' ? require('./document-structure') : root.DitaDocumentStructure;
  /** @typedef {ReturnType<typeof structure.table>} Layout */
  /** @template C
   * @param {{publicationAnchor(node:Element,ctx:C):string,escapeHtmlAttr(text:string):string,
   * mdInline(node:Node,ctx:C,inCell?:boolean):string,mdBlocks(node:Element,ctx:C):string[],
   * ditaToMarkdown(node:Node,ctx:C):string,htmlTable(node:Element,ctx:C,layout:Layout):string,
   * mdHtmlBlock(text:string):string,blockStart(text:string):boolean}} render */
  function createRenderers(render) {
    const { publicationAnchor, escapeHtmlAttr, mdInline, mdBlocks, ditaToMarkdown, htmlTable, mdHtmlBlock, blockStart } = render;
    /** @param {Element} node @param {C} ctx */
    function mdAnchor(node, ctx) {
      const id = publicationAnchor(node, ctx);
      return id ? '<a id="' + escapeHtmlAttr(id) + '"></a>' : '';
    }

    /** @param {Element} node @param {C} ctx */
    function mdTable(node, ctx) {
      const layout = structure.table(node);
      const { title, groups } = layout;
      /** @param {Layout['groups'][number]['rows'][number]} row */
      const spans = row => row.cells.some(cell => cell.width > 1 || cell.height > 1);
      if (groups.some(group => group.headers.some(spans) || group.rows.some(spans))) {
        // Use the same validated grid, anchors, filtered notes and embedded images
        // as HTML delivery. Never expand spans into repeated or ambiguous values.
        return mdHtmlBlock(htmlTable(node, ctx, layout));
      }
      const caption = title ? mdInline(title, ctx).trim() + '\n\n' : '';
      const description = structure.children(node, 'desc').map(child => ditaToMarkdown(child, ctx)).join('');
      /** @param {Element} cell */
      function cellText(cell) {
        const text = Array.from(cell.childNodes).map(child => mdInline(child, ctx, true)).join('');
        // Each GFM row must occupy one physical line, even for several DITA blocks.
        return mdAnchor(cell, ctx) + text.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean).join('<br>').replace(/(\\*)\|/g, (_, slashes) => '&#92;'.repeat(slashes.length) + '\\|');
      }
      const anchor = mdAnchor(node, ctx);
      return (anchor ? anchor + '\n\n' : '\n') + caption + description + groups.map(({ group, columns, head, headers, body, rows }) => {
        const allRows = [...headers, ...rows], cols = Math.max(1, columns);
        let output = group === node ? '' : mdAnchor(group, ctx);
        if (output) output += '\n\n';
        allRows.forEach((row, i) => {
          const cells = Array(cols).fill('');
          for (const cell of row.cells) if (cell.node) cells[cell.column] = cellText(cell.node);
          const section = i === 0 && head ? head : i === headers.length ? body : null;
          cells[0] = (section ? mdAnchor(section, ctx) : '') + mdAnchor(row.node, ctx) + cells[0];
          output += '| ' + cells.join(' | ') + ' |\n';
          if (i === 0) output += '| ' + Array(cols).fill('---').join(' | ') + ' |\n';
        });
        return output + '\n';
      }).join('');
    }

    /** @param {Element} node @param {C} ctx */
    function mdDl(node, ctx) {
      const entries = structure.definitions(node);
      if (!entries.length) return '';
      let r = '\n';
      for (const { entry, parts } of entries) {
        // A definition entry may contain several terms and descriptions.
        // Walk its authored child order rather than taking only the first match.
        const entryAnchor = publicationAnchor(entry, ctx);
        if (entryAnchor) r += '<a id="' + escapeHtmlAttr(entryAnchor) + '"></a>\n\n';
        for (const { node: child, term: isTerm } of parts) {
          const anchor = publicationAnchor(child, ctx);
          if (anchor) r += '\n<a id="' + escapeHtmlAttr(anchor) + '"></a>\n\n';
          if (isTerm) {
            // Terms are rich inline DITA too: preserve references and code spans.
            const term = Array.from(child.childNodes).map(node => mdInline(node, ctx)).join('').trim();
            r += '**' + term + '**\n';
          } else {
            const blocks = mdBlocks(child, ctx);
            if (blocks.length && !blockStart(blocks[0])) blocks[0] = ': ' + blocks[0];
            else if (blocks.length) r += '\n';
            // CommonMark/GFM has no native definition-list continuation syntax.
            // Keep each description and emit separate block syntax.
            r += blocks.join('\n\n') + '\n\n';
          }
        }
      }
      return r;
    }
    return { mdTable, mdDl };
  }
  const api = { createRenderers };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaMarkdownStructures = api;
})(typeof window === 'undefined' ? globalThis : window);
