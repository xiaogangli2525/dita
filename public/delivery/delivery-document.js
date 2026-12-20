// @ts-check
'use strict';
(function (root) {

  /** @param {string} text */
  function escapeHtmlAttr(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** @typedef {{type?: string, path?: string, title?: string, lockedTitle?: string, processingRole?: string, children?: readonly ChapterNode[]}} ChapterNode */
  /** @typedef {{path?: string, title: string, body: string}} Section */
  /** @param {readonly Section[]} sections @param {readonly ChapterNode[]} nodes */
  function chapterItems(sections, nodes) {
    const remaining = new Map(sections.map((section, index) => [section.path, index]));
    /** @param {number} index @param {string} [title] */
    const link = (index, title = sections[index].title) => '<a href="#sec-' + index + '">' + escapeHtmlAttr(title) + '</a>';
    /** @param {readonly ChapterNode[]} branch @returns {string} */
    function items(branch) {
      let html = '';
      for (const node of branch) {
        let label = '';
        const index = node.type === 'file' && node.processingRole !== 'resource-only' ? remaining.get(node.path) : undefined;
        if (index !== undefined) {
          label = link(index, node.lockedTitle || sections[index].title);
          remaining.delete(node.path);
        }
        const children = items(node.children || []);
        if (children && node.type === 'container' && node.processingRole !== 'resource-only' && node.title) {
          const title = node.title === 'frontmatter' ? '前置章节' : node.title === 'backmatter' ? '后置章节' : node.title;
          if (!['topicgroup', 'topichead', 'booklists', 'part'].includes(title)) label = '<span>' + escapeHtmlAttr(title) + '</span>';
        }
        html += label ? '<li>' + label + (children ? '<ol>' + children + '</ol>' : '') + '</li>' : children;
      }
      return html;
    }
    const tree = items(nodes);
    return tree + Array.from(remaining.values(), index => '<li>' + link(index) + '</li>').join('');
  }

  /** @param {{title: string, model?: string, version?: string,
   * sections: readonly Section[], chapterSidebar?: boolean, mapChildren?: readonly ChapterNode[], footnotes?: readonly string[]}} documentData */
  function renderHtmlDocument({ title, model = '', version = '', sections, chapterSidebar = false, mapChildren, footnotes = [] }) {
    const sidebar = chapterSidebar && sections.length > 0;
    const css = [
      'body { font-family: Segoe UI, Microsoft YaHei, sans-serif; max-width: 860px; margin: 40px auto; padding: 0 20px; color: #202124; line-height: 1.7; }',
      'h1 { font-size: 28px; border-bottom: 2px solid #1a73e8; padding-bottom: 8px; }',
      'h2 { font-size: 22px; color: #1a73e8; margin-top: 32px; border-bottom: 1px solid #e4e7ea; padding-bottom: 6px; }',
      'h3 { font-size: 18px; color: #385667; margin-top: 24px; }',
      'hr { border: none; border-top: 1px solid #e4e7ea; margin: 32px 0; }',
      'pre { background: #f5f7f9; color: #263b48; border: 1px solid #e4e9ed; padding: 12px 14px; border-radius: 4px; font: 13px/1.7 Consolas, "Noto Sans Mono CJK SC", monospace; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4; }',
      'code { font-family: Consolas, Courier New, monospace; font-size: 0.9em; }',
      'code.filepath { color: #c5221f; background: #f1f3f4; padding: 1px 4px; border-radius: 3px; }',
      'sup.fn-ref { font-size: 0.8em; color: #1a73e8; cursor: pointer; }',
      'ins.oxy-insert { background: #e6f4ea; border-bottom: 2px solid #34a853; text-decoration: none; }',
      'del.oxy-delete { background: #fce8e6; text-decoration: line-through; color: #d93025; }',
      'span.oxy-comment { border-bottom: 2px dotted #4285f4; cursor: help; background: rgba(66,133,244,0.08); }',
      'table { border-collapse: collapse; table-layout: fixed; width: 100%; margin: 14px 0; font-size: 14px; }',
      'th, td { border: 1px solid #cbd5dd; padding: 7px 9px; vertical-align: top; }',
      'th, thead td { background: #f0f6f9; font-weight: 600; } td, th { overflow-wrap: anywhere; } tr[data-dita-outputclass~="has_bgc"] > td { background: #f5f8fa; font-weight: 600; }',
      'dl { margin: 10px 0; padding-left: 16px; }',
      'dt { font-weight: 600; color: #385667; }',
      'dd { margin: 2px 0 6px 16px; }',
      '.toc { background: #f8f9fa; padding: 16px 20px; border-radius: 8px; margin-bottom: 28px; }',
      '.toc h2 { font-size: 18px; margin-top: 0; border: none; }',
      '.toc ol { padding-left: 20px; margin: 8px 0; }',
      '.toc a { color: #1a73e8; text-decoration: none; }',
      '.toc a:hover { text-decoration: underline; }',
      '.error { color: #d93025; font-size: 13px; }',
      '.dita-note { display: block; padding: 12px 16px; margin: 18px 0; border-radius: 0 5px 5px 0; border-left: 3px solid #4d7b97; background: #f2f7fa; } .note-label { display: block; margin-bottom: 4px; }',
      '.dita-note > .note-body > :first-child { margin-top:0; } .dita-note > .note-body > :last-child { margin-bottom:0; }',
      '.dita-note .note-body ul, .dita-note .note-body ol { margin: 4px 0; padding-left: 20px; }',
      '.dita-note.dita-note-tip { border-color: #34a853; background: #e6f4ea; }',
      '.dita-note.dita-note-caution, .dita-note.dita-note-warning { border-color: #d93025; background: #fce8e6; }',
      '.dita-note.dita-note-important { border-color: #f9ab00; background: #fef7e0; }',
      '.code-block { background: #f5f7f9; color: #263b48; padding: 12px 14px; border-radius: 4px; overflow-wrap: anywhere; font-family: Consolas, "Noto Sans Mono CJK SC", monospace; font-size: 13px; line-height: 1.7; tab-size: 4; }',
      '.code-block code { color: inherit; font-size: inherit; background: none; padding: 0; }',
      '.dita-note .code-block { background: #f5f7f9; margin: 8px 0; } .dita-note[data-note-tone="tip"] { border-color:#308477;background:#f1f8f5; } .dita-note[data-note-tone="attention"] { border-color:#a47a26;background:#fcf8ee; } .dita-note[data-note-tone="danger"] { border-color:#af4d53;background:#fcf3f3; }',
      'figure { margin: 16px 0; text-align: center; }',
      'figure figcaption, .figtitle { font-size: 13px; color: #5f6368; margin-top: 8px; font-style: italic; }',
      'section { margin: 20px 0; }',
      '.export-footnotes { margin-top:40px; padding-top:12px; border-top:1px solid #dce5eb; font-size:14px; }',
      '.export-footnotes > ol { margin:16px 0; padding-left:30px; } .export-footnotes > ol > li { padding:12px 14px; margin:0 0 12px; border:1px solid #e2e9ee; border-radius:6px; background:#fafcfd; overflow-wrap:anywhere; line-height:1.8; }',
      '.export-footnotes li::marker { color:#597080; font-weight:600; } .footnote-content > :first-child { margin-top:0; } .footnote-content > :last-child { margin-bottom:0; } .footnote-content p, .footnote-content div { margin:4px 0; }',
      'a.footnote-backlink { display:inline-block; margin-top:8px; font-size:12px; color:#426b80; text-decoration:none; } a.footnote-backlink:hover { text-decoration:underline; }',
      '@media print { .export-footnotes > ol > li { background:none; border:0; border-bottom:1px solid #ddd; border-radius:0; } a.footnote-backlink { display:none; } }'

    ].join('\n') + (sidebar ? `
.manual-layout { overflow-wrap: anywhere; }
.manual-layout main { min-width: 0; }
.manual-layout img { max-width: 100%; }
.chapter-toggle { display: none; }
@media screen {
  .manual-layout .toc { border: 1px solid #dbe3e8; background: #f6f9fa; }
  .manual-layout .toc ol { list-style-position: outside; padding-inline-start: 1.85rem; font-size: .925rem; }
  .manual-layout .toc ol ol { margin: .1rem 0 .4rem; padding-inline-start: 1.35rem; border-inline-start: 1px solid #dbe3e8; }
  .manual-layout .toc li > span { display: block; padding: .25rem .4rem; font-weight: 600; }
  .manual-layout .toc li::marker { color: #667783; font-variant-numeric: tabular-nums; }
  .manual-layout .toc a { display: block; padding: .28rem .4rem; color: #244c63; line-height: 1.5; border-radius: 3px; }
  .manual-layout .toc a:hover, .manual-layout .toc a:focus-visible { background: #e1edf2; color: #123c53; }
  .manual-layout main h2:target { border-bottom-color: #28738d; }
}
@media screen and (min-width: 860px) {
  body:has(.manual-layout) { max-width: 1240px; padding: 0 clamp(20px, 3vw, 48px); margin: 32px auto; }
  .manual-layout { display: grid; grid-template-columns: clamp(205px, 23vw, 290px) minmax(0, 860px); column-gap: clamp(28px, 4vw, 64px); grid-template-areas: "toc title" "toc content"; align-items: start; }
  .manual-layout header { grid-area: title; }
  .manual-layout h1 { margin-top: 0; }
  .manual-layout main { grid-area: content; }
  .manual-layout .toc { grid-area: toc; position: sticky; top: 20px; max-height: calc(100vh - 40px); overflow-y: auto; box-sizing: border-box; margin: 0; padding: 16px; }
}
@media screen and (max-width: 859px) {
  .manual-layout .toc { position: relative; padding: 0 14px; }
  .manual-layout .toc h2 { display: none; }
  .chapter-toggle { display: block; }
  input.chapter-toggle { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
  label.chapter-toggle { cursor: pointer; padding: .65rem 0; font-weight: 600; color: #244c63; }
  label.chapter-toggle::before { content: '▸'; display: inline-block; width: 1.25em; }
  input.chapter-toggle:checked + label::before { content: '▾'; }
  input.chapter-toggle:focus-visible + label { outline: 2px solid #1a73e8; outline-offset: 2px; }
  input.chapter-toggle:not(:checked) ~ ol { display: none; }
}
` : '');
    let toc = '<nav class="toc"><h2>\u76ee\u5f55</h2><ol>';
    if (sidebar) toc = '<nav class="toc" aria-label="章节目录"><h2>章节目录</h2>'
      + '<input class="chapter-toggle" type="checkbox" id="manual-toc-toggle" aria-controls="manual-chapters">'
      + '<label class="chapter-toggle" for="manual-toc-toggle">章节目录</label><ol id="manual-chapters">';
    if (sidebar && mapChildren) toc += chapterItems(sections, mapChildren);
    else sections.forEach((sec, i) => { toc += '<li><a href="#sec-' + i + '">' + escapeHtmlAttr(sec.title) + '</a></li>'; });
    toc += '</ol></nav>';
    let body = '';
    sections.forEach((sec, i) => {
      body += '<h2 id="sec-' + i + '" style="scroll-margin-top: 20px;">' + escapeHtmlAttr(sec.title) + '</h2>\n' + sec.body + '\n';
      if (i < sections.length - 1) body += '<hr>\n';
    });
    body += renderFootnotes(footnotes);
    const html = [
      '<!DOCTYPE html>',
      '<html lang="zh-CN"><head><meta charset="utf-8"/>',
      '<meta name="viewport" content="width=device-width,initial-scale=1"/>',
      '<title>' + escapeHtmlAttr(title) + '</title>',
      '<style>' + css + '</style></head><body>',
      (sidebar ? '<div class="manual-layout"><header>' : '') + '<h1>' + escapeHtmlAttr(title) + '</h1>',
      model ? '<p class="publication-scope">适用型号：' + escapeHtmlAttr(model) + '。</p>' : '',
      version ? '<p class="publication-version">文档版本：' + escapeHtmlAttr(version) + '</p>' : '',
      (sidebar ? '</header>' : '') + toc,
      sidebar ? '<main>' + body + '</main></div>' : body,
      '</body></html>'
    ].join('\n');
    return html;
  }

  /** @param {readonly string[]} footnotes */
  function renderFootnotes(footnotes) {
    if (!footnotes.length) return '';
    return '<section class="export-footnotes"><h2>注脚</h2><ol>' + footnotes.map((text, i) => '<li id="fn-' + (i + 1) + '"><div class="footnote-content">' + text + '</div><a class="footnote-backlink" href="#fnref-' + (i + 1) + '-1" aria-label="返回正文">↩ 返回正文</a></li>').join('') + '</ol></section>';
  }

  const api = { renderHtmlDocument, renderFootnotes };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDeliveryDocument = api;
})(typeof window === 'undefined' ? globalThis : window);
