// @ts-check
'use strict';
(function (root) {
  const structure = typeof module !== 'undefined' ? require('./knowledge-structure') : root.DitaKnowledgeStructure;
  /** @param {ParentNode} content */
  const linkedNotes = (content, omitDeleted = false) => [...new Set([...content.querySelectorAll('sup.fn-ref a[href]')]
    .filter(link => !omitDeleted || !link.closest('del.oxy-delete'))
    .map(link => link.getAttribute('href')?.slice(1) ?? ''))];
  // Only published HTML reaches this adapter; it never parses unfiltered DITA.
  /** Capture exact, moveable HTML ranges after DITA conditions, notes and images have been resolved.
   * @param {HTMLElement} body @param {readonly {title:string,anchor:string}[]} toc */
  function frontCandidates(body, toc) {
    const candidates = [];
    const doc = body.ownerDocument;
    for (const [i, entry] of toc.entries()) {
      if (!/^(文档声明|适用型号|适用范围|关于文档|关于本文档|引言|前言|概述|写作目的|目录|修订记录)$/.test(entry.title)) break;
      const revision = /^(关于文档|关于本文档|修订记录)$/.test(entry.title);
      const title = revision ? '修订记录' : /^适用(型号|范围)$/.test(entry.title) ? '适用型号' : /^(文档声明|引言|前言|概述|写作目的)$/.test(entry.title) ? entry.title : '';
      if (!title) continue;
      const heading = doc.getElementById(entry.anchor);
      const next = toc[i + 1] ? doc.getElementById(toc[i + 1].anchor) : body.querySelector('.export-footnotes');
      if (heading?.parentNode !== body || (toc[i + 1] && !next) || (next && next.parentNode !== body)) continue;
      const range = doc.createRange(); range.setStartBefore(heading);
      if (next) range.setEndBefore(next); else range.setEnd(body, body.childNodes.length);
      const holder = doc.createElement('div'); holder.append(range.cloneContents());
      // A section depending on local footnotes, another anchor or IDREFs stays in its manual.
      if (holder.querySelector('[href^="#"], [aria-labelledby], [aria-describedby], [headers], [for], [name]') || holder.firstElementChild?.children.length) continue;
      // Embedded SVG and inline CSS can reference IDs through url(#...) or xlink:href.
      if ([...holder.querySelectorAll('*')].some(element => [...element.attributes].some(attr =>
        /url\(\s*['"]?#/i.test(attr.value) || (attr.localName === 'href' && attr.value.startsWith('#'))))) continue;
      if (revision) {
        // Move a self-contained history only. An "About" page with other guidance stays intact.
        const rest = /** @type {HTMLElement} */ (holder.cloneNode(true));
        const tables = rest.querySelectorAll('table');
        if (tables.length !== 1) continue;
        const table = tables[0], headers = [...(table.rows[0]?.cells || [])].map(cell => cell.textContent.trim());
        if (table.rows.length < 2 || !headers.some(value => /^(文档)?版本(号)?$/.test(value))) continue;
        const caption = table.caption?.textContent.trim();
        table.remove();
        const outside = rest.textContent.replace(/\s/g, '');
        if (rest.querySelector('img,svg,a') || !/^(关于文档|关于本文档|修订记录)(修订记录)?$/.test(outside)) continue;
        if (!outside.endsWith('修订记录') && caption !== '修订记录' && !headers.some(value => /^(修订|修改|变更)(内容|说明|记录|日期)$/.test(value))) continue;
      }
      const html = holder.innerHTML, ids = [], positions = [];
      const elements = [...holder.querySelectorAll('*')];
      for (const [position, el] of elements.entries()) {
        if (el.id) { ids.push(el.id); positions.push(position); }
        el.id = position ? entry.anchor + '--common-' + position : entry.anchor;
      }
      if (new Set(ids).size !== ids.length) continue;
      const display = holder.innerHTML;
      for (const el of elements) { el.removeAttribute('id'); el.removeAttribute('data-kb-block'); }
      if (!holder.firstElementChild) continue;
      holder.firstElementChild.textContent = title;
      // Column widths may vary between otherwise identical applicability tables.
      if (title === '适用型号') for (const col of holder.querySelectorAll('col')) {
        col.style.removeProperty('width'); if (!col.style.length) col.removeAttribute('style');
      }
      let scopeSummary;
      if (title === '适用型号') {
        const table = holder.querySelector('table'), rows = table && [...table.rows];
        const outside = /** @type {HTMLElement} */ (holder.cloneNode(true));
        outside.querySelectorAll('table, hr').forEach(el => el.remove());
        const simple = /^(适用型号|适用范围)(适用模组)?$/.test(outside.textContent.replace(/\s/g, '')) && !holder.querySelector('img, svg, sup, a');
        if (simple && holder.querySelectorAll('table').length === 1 && rows && rows.length > 1 && rows[0].cells.length === 2 &&
            rows[0].cells[0].textContent.trim() === '模组系列' && rows[0].cells[1].textContent.trim() === '模组子型号' &&
            rows.slice(1).every(row => row.cells.length === 2)) {
          const values = rows.slice(1).map(row => [...row.cells].map(cell => {
            const copy = /** @type {HTMLElement} */ (cell.cloneNode(true)); copy.querySelectorAll('del').forEach(el => el.remove());
            return copy.textContent.trim();
          }).join(' / '));
          // Only short, plain model codes can be summarized without losing qualifiers.
          if (values.every(value => /^[a-z0-9][a-z0-9._-]* \/ [a-z0-9][a-z0-9._-]*$/i.test(value))) scopeSummary = values.join('、');
        }
      }
      candidates.push({ title, anchor: entry.anchor, html, display, ids, positions, signature: holder.innerHTML, scopeSummary });
    }
    return candidates;
  }
  /** @param {string} html @param {string} id @param {typeof DOMParser} [Parser] @param {readonly string[]} [chapterIds] */
  function extractManual(html, id, Parser = root.DOMParser, chapterIds) {
    if (!/^m-[a-f0-9]{12,64}$/.test(id)) throw new Error('知识库手册标识无效');
    const doc = new Parser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,iframe,object,embed,link,meta,base,form,input,button').forEach(node => node.remove());
    const headings = [...doc.body.querySelectorAll(':scope > h2[id]')].filter(node => /^sec-\d+$/.test(node.id));
    if (!headings.length) throw new Error('手册没有可发布的章节');
    const sections = new Map();
    if (chapterIds) {
      if (chapterIds.length !== headings.length || new Set(chapterIds).size !== chapterIds.length ||
          chapterIds.some(anchor => !/^topic-[a-f0-9]{32}$/.test(anchor))) throw Error('发布章节与来源标识不一致');
      headings.forEach((node, index) => sections.set(node.id, chapterIds[index]));
    }
    // Rewrite both ends of cross-topic links, including explicit DITA element IDs.
    const qualify = (/** @type {string} */ anchor) => id + '--' + anchor.replace(/^sec-\d+(?=$|-node-)/, key => sections.get(key) || key);
    for (const element of doc.querySelectorAll('*')) {
      for (const attr of [...element.attributes]) if (/^on/i.test(attr.name)) element.removeAttribute(attr.name);
      if (element.id) element.id = qualify(element.id);
      const href = element.getAttribute('href');
      if (href !== null) {
        if (href.startsWith('#')) element.setAttribute('href', '#' + qualify(href.slice(1)));
        else if (!/^(https?:|mailto:)/i.test(href)) throw new Error('知识库包含不可离线定位的链接：' + href);
      }
      if (element.localName === 'img' && !/^data:image\//i.test(element.getAttribute('src') || '')) throw new Error('知识库图片未打包为离线资源');
    }
    doc.body.querySelectorAll(':scope > h1,:scope > .publication-scope,:scope > .publication-version,:scope > nav.toc').forEach(node => node.remove());
    const footnotes = doc.body.querySelector('.export-footnotes');
    // Keep revision markup in the reader. Index the text with deletions omitted.
    const indexTree = (/** @type {Node} */ node) => structure.tree(node, { omitDeleted: true });
    const noteMap = structure.definitions(indexTree(doc.body));
    const entries = headings.map((heading, index) => {
      const range = doc.createRange(); range.setStartBefore(heading);
      if (headings[index + 1]) range.setEndBefore(headings[index + 1]);
      else if (footnotes) range.setEndBefore(footnotes);
      else range.setEnd(doc.body, doc.body.childNodes.length);
      const content = range.cloneContents();
      const indexed = indexTree(content);
      const notes = linkedNotes(content, true).map(key => {
        const node = doc.getElementById(key)?.querySelector('.footnote-content');
        return node ? structure.rawText(indexTree(node)) : '';
      });
      const text = structure.prose([structure.rawText(indexed), ...notes].join(' '));
      const title = structure.rawText(indexTree(heading)).trim(), blocks = structure.extract(indexed, noteMap, heading.id);
      // An About chapter can contain useful guidance alongside a real revision history.
      // Keep that chapter in place and still link its history from the version table.
      const hasHistory = /^(关于文档|关于本文档)$/.test(title) && [...content.querySelectorAll('h2,h3,h4,h5,h6,caption')]
        .some(node => structure.rawText(indexTree(node)).trim() === '修订记录');
      range.deleteContents(); range.insertNode(content);
      return { anchor: heading.id, title, text, ...(hasHistory ? { revisionHistory: true } : {}), structure: structure.seal(title, text, blocks.units, blocks.warnings) };
    });
    const toc = entries.map(({ anchor, title }) => ({ anchor, title }));
    return { body: doc.body.innerHTML, toc, entries, frontCandidates: frontCandidates(doc.body, toc) };
  }
  /** @param {string} body @param {string} anchor */
  function chapterPage(body, anchor, Parser = root.DOMParser) {
    const doc = new Parser().parseFromString(body, 'text/html'), heading = doc.getElementById(anchor);
    if (!heading) throw Error('章节原文不存在，请重新核对来源');
    const headings = [...doc.querySelectorAll('h2[id]')].filter(node => /^m-[a-f0-9]+--(?:sec-\d+|topic-[a-f0-9]{32})$/.test(node.id));
    const next = headings[headings.indexOf(heading) + 1], footnotes = doc.querySelector('.export-footnotes');
    const range = doc.createRange(); range.setStartBefore(heading);
    if (next) range.setEndBefore(next); else if (footnotes) range.setEndBefore(footnotes); else range.setEnd(doc.body, doc.body.childNodes.length);
    const content = range.cloneContents(), holder = doc.createElement('main'); holder.append(content);
    const ids = linkedNotes(holder);
    const notes = ids.map(id => doc.getElementById(id)?.outerHTML || '').join('');
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:24px;color:#253744;font:14px/1.8 system-ui,sans-serif}h2{font-size:22px}h3{font-size:18px}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #d5e0e6;padding:9px;vertical-align:top}th{background:#f1f5f8}pre{white-space:pre-wrap;background:#f3f6f8;padding:12px;overflow-wrap:anywhere;font:12px/1.7 Consolas,monospace}img{max-width:100%}.dita-note{padding:10px 14px;background:#f0f6fa;border-left:3px solid #527f9b}a{color:#356c94}[data-chunk-active]{outline:3px solid #c18c39;outline-offset:3px;background-color:#fff5df!important}li{margin:8px 0}.footnote-backlink{font-size:12px}</style>' + holder.outerHTML + (notes ? '<section><h3>本章关联注脚</h3><ol>' + notes + '</ol></section>' : '') + '</html>';
  }
  const api = { extractManual, chapterPage, frontCandidates };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeDocument = api;
})(typeof window === 'undefined' ? globalThis : window);
