// @ts-check
'use strict';
(function (root) {
  const markdown = typeof module !== 'undefined' ? require('./markdown-structures') : root.DitaMarkdownStructures;
  const resources = typeof module !== 'undefined' ? require('./publication-resources') : root.DitaPublicationResources;
  const { mdText, mdEscape, backtickFence, mdCode, mdTableCode } = typeof module !== 'undefined' ? require('./markdown-literals') : root.DitaMarkdownLiterals;
  const publication = typeof module !== 'undefined' ? require('../publication-core') : root.DitaPublication;
  const assets = typeof module !== 'undefined' ? require('../asset-core') : root.DitaAssetCore;
  const structure = typeof module !== 'undefined' ? require('./document-structure') : root.DitaDocumentStructure;
  const presentation = typeof module !== 'undefined' ? require('../document-presentation') : root.DitaDocumentPresentation;
  const { renderHtmlDocument, renderFootnotes } = typeof module !== 'undefined' ? require('./delivery-document') : root.DitaDeliveryDocument;
  const { highlightMarkdown, renderMarkdownToHtml } = typeof module !== 'undefined' ? require('./markdown-preview') : root.DitaMarkdownPreview;
  const { collectPreviewPaths } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  /** @typedef {import('../data-contracts').ExportInput} Input
   * @typedef {ReturnType<typeof structure.table>['groups'][number]} Group
   * @typedef {{node:Element,path:string,number:number,refs:number}} Note
   * @typedef {Partial<Awaited<ReturnType<typeof resources.prepare>>> & {
   * topicPath:string,model?:string,imageDataCache:Map<string,string>,noteNumbers?:Map<Element,Note>,
   * linkedAnchors?:Map<string,string>,htmlFootnotes?:string[],mdFootnotes:string[]}} Context
   * @param {Pick<Parameters<typeof resources.prepare>[1],'parseXml'|'resolveAssetPath'> & {normalizeOxyPIs(doc:Document):void}} ports */
  function createDeliveryCore({ parseXml, normalizeOxyPIs, resolveAssetPath }) {
    const { mdTable, mdDl } = markdown.createRenderers({ publicationAnchor, escapeHtmlAttr, mdInline, mdBlocks,
      ditaToMarkdown, htmlTable, mdHtmlBlock, blockStart });
    /** @returns {Context} */
    const createContext = () => ({ topicPath: '', imageDataCache: new Map(), mdFootnotes: [] });
    /** @param {Node} node */
    function characterData(node) {
      if ('data' in node && typeof node.data === 'string') return node.data;
      return node.nodeValue ?? node.textContent ?? '';
    }
    /** @param {Node} node @returns {node is Element} */
    const isElement = node => node.nodeType === 1;
/** @param {string} text @returns {string} */
function escapeHtmlAttr(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** @type {Record<string,string>} */
const DITA_HTML_MAP = {
  'topic': 'div', 'concept': 'div', 'reference': 'div', 'task': 'div',
  'body': 'div', 'conbody': 'div', 'refbody': 'div', 'taskbody': 'div',
  'section': 'section', 'example': 'section', 'fig': 'figure',
  'p': 'p', 'title': 'h2', 'shortdesc': 'p',
  'note': 'div', 'codeblock': 'pre', 'codeph': 'code', 'filepath': 'code',
  'varname': 'code', 'parmname': 'code', 'msgph': 'code',
  'sl': 'ul', 'sli': 'li', 'ul': 'ul', 'ol': 'ol', 'li': 'li',
  'dl': 'dl', 'dlentry': 'div', 'dt': 'dt', 'dd': 'dd',
  'parml': 'dl', 'plentry': 'div', 'pt': 'dt', 'pd': 'dd',
  'simpletable': 'table', 'sthead': 'tr', 'strow': 'tr', 'stentry': 'td',
  'table': 'table', 'tgroup': 'div', 'thead': 'thead', 'tbody': 'tbody',
  'row': 'tr', 'entry': 'td',
  'xref': 'a', 'cite': 'cite', 'keyword': 'span', 'term': 'span',
  'ph': 'span', 'b': 'strong', 'i': 'em', 'u': 'u', 'sup': 'sup', 'sub': 'sub',
  'q': 'q', 'boolean': 'span', 'state': 'span',
  'tt': 'code', 'option': 'code', 'apiname': 'code', 'tm': 'span',
  'image': 'img', 'object': 'div', 'pre': 'pre', 'lines': 'pre', 'msgblock': 'pre', 'screen': 'pre', 'cmdname': 'code', 'userinput': 'code', 'systemoutput': 'code',
  'menucascade': 'span', 'uicontrol': 'span', 'wintitle': 'span',
  'fn': 'sup', 'abbreviated-form': 'span'
};

// An empty cell or row carries column and rowspan information even without text.
const TABLE_STRUCTURE = new Set(['row', 'entry', 'sthead', 'strow', 'stentry']);

const DITA_INLINE_TAGS = new Set([
  'codeph', 'filepath', 'varname', 'parmname', 'msgph', 'keyword', 'term',
  'xref', 'cite', 'ph', 'b', 'i', 'u', 'sup', 'sub', 'q', 'boolean', 'state',
  'menucascade', 'uicontrol', 'wintitle', 'fn', 'abbreviated-form', 'cmdname', 'userinput', 'systemoutput', 'tt', 'option', 'apiname', 'tm'
]);

/** @param {Node} node @param {Context} ctx @returns {string} */
function publicationAnchor(node, ctx) {
  if (!isElement(node) || !node.getAttribute('id')) return '';
  const fragment = structure.fragment(node);
  return ctx.anchors?.get(ctx.topicPath + '#' + fragment) || '';
}
/** @param {Element} node @param {Context} ctx @returns {string} */
function publicationLink(node, ctx) {
  const href = node.getAttribute('href') || '';
  if (/^(https?:|mailto:|tel:|ftp:)/i.test(href)) return href;
  if (!href) return '';
  const resolver = typeof module !== 'undefined' ? require('../publication-resolver') : window.DitaPublicationResolver;
  const target = resolver.localTarget(href, ctx.topicPath);
  if (!/\.(dita|xml)$/i.test(target.path)) throw new Error('链接资源无法打包进单文件手册：' + href);
  const anchor = ctx.anchors?.get(target.path + '#' + target.fragment);
  if (!anchor) throw new Error('链接目标未包含在当前手册或不存在：' + href);
  ctx.linkedAnchors = ctx.linkedAnchors || new Map();
  ctx.linkedAnchors.set(anchor, ctx.topicPath + '：' + href);
  return '#' + anchor;
}
/** @param {string} output @param {Context} ctx @returns {void} */
function validatePublicationLinks(output, ctx) {
  for (const [anchor, source] of ctx.linkedAnchors || []) if (!output.includes('id="' + escapeHtmlAttr(anchor) + '"')) throw new Error('链接目标无法在所选格式中定位（可尝试 HTML）：' + source);
}
/** @param {Element} node @param {Context} ctx @returns {Note|null} */
function footnoteReference(node, ctx) {
  let target = node, origin = ctx.topicPath;
  if (node.localName === 'fn' && node.getAttribute('id')) return null;
  if (node.localName === 'xref') {
    const key = publication.referenceKey(node.getAttribute('href') || '', ctx.topicPath);
    const definition = ctx.noteDefinitions?.get(key);
    if (!definition) throw new Error('找不到注脚引用：' + key);
    target = definition.node; origin = definition.path;
  }
  ctx.noteNumbers = ctx.noteNumbers || new Map();
  let entry = ctx.noteNumbers.get(target);
  if (!entry) { entry = { node: target, path: origin, number: ctx.noteNumbers.size + 1, refs: 0 }; ctx.noteNumbers.set(target, entry); }
  entry.refs++;
  return entry;
}

/** @param {Element|null|undefined} node @param {Context} ctx @returns {string} */
function htmlAttributes(node, ctx) {
  if (!node) return '';
  const id = publicationAnchor(node, ctx), name = node.getAttribute('outputclass');
  return (id ? ' id="' + escapeHtmlAttr(id) + '"' : '') + (name ? ' data-dita-outputclass="' + escapeHtmlAttr(name) + '"' : '');
}
/** @param {Element} node @param {Context} ctx @returns {string} */
function htmlChildren(node, ctx) {
  return Array.from(node.childNodes).map(child => ditaToHtml(child, ctx)).join('');
}
/**
 * @param {Group['specs']} specs
 * @param {number} columns
 */
function htmlColumns(specs, columns) {
  if (!specs.length) return { markup: '', mixed: false };
  const full = Array.from({ length: columns }, (_, index) => specs[index] || null);
  const widths = presentation.columnWidths(full);
  const mixed = widths.some(column => column.fixed);
  const markup = '<colgroup>' + widths.map(({ width, fixed }) => {
    // Word resolves physical lengths against the selected paper, without CSS containers.
    const length = fixed ? ' data-dita-colwidth="' + fixed + 'px"' : '';
    return '<col style="width:' + width + '"' + length + '/>';
  }).join('') + '</colgroup>';
  return { markup, mixed };
}
/** @param {Element} node @param {Context} ctx @returns {string} */
function htmlTable(node, ctx, { title, groups } = structure.table(node)) {
  const caption = title ? '<caption' + htmlAttributes(title, ctx) + '>' + htmlChildren(title, ctx) + '</caption>' : '';
  const description = structure.children(node, 'desc').map(child => ditaToHtml(child, ctx)).join('');
  /** @param {Group['rows']} items @param {string} tag @returns {string} */
  function rows(items, tag) {
    return items.map(row => {
      const cells = row.cells.map(cell => {
        const size = (cell.height > 1 ? ' rowspan="' + cell.height + '"' : '') + (cell.width > 1 ? ' colspan="' + cell.width + '"' : '');
        return '<' + tag + htmlAttributes(cell.node, ctx) + size + '>' + (cell.node ? htmlChildren(cell.node, ctx) : '') + '</' + tag + '>';
      });
      return '<tr' + htmlAttributes(row.node, ctx) + '>' + cells.join('') + '</tr>';
    }).join('');
  }
  return description + groups.map(({ group, specs, columns, head, headers, body, rows: data }, index) => {
    const header = headers.length ? '<thead' + htmlAttributes(head, ctx) + '>' + rows(headers, 'th') + '</thead>' : '';
    const content = '<tbody' + htmlAttributes(body, ctx) + '>' + rows(data, 'td') + '</tbody>';
    const { markup, mixed } = htmlColumns(specs, columns);
    const table = '<table' + (index ? '' : htmlAttributes(node, ctx)) + '>' + (index ? '' : caption) + markup + header + content + '</table>';
    const attrs = group !== node && publicationAnchor(group, ctx) ? htmlAttributes(group, ctx) : '';
    const container = mixed ? ' style="container-type:inline-size"' : '';
    return attrs || container ? '<div' + attrs + container + '>' + table + '</div>' : table;
  }).join('');
}

/** @param {Node} node @param {Context} ctx @returns {string} */
function ditaToHtml(node, ctx) {
  if (node.nodeType === 3 || node.nodeType === 4) return characterData(node).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (node.nodeType === 7) return '';
  if (node.nodeType === 8) return '<!--' + characterData(node) + '-->';
  if (!isElement(node)) return '';
  const tag = node.localName;
  if (tag === 'oxy_options') return '';
  if (tag === 'ins' && (node.getAttribute('class') || '').includes('oxy-insert')) {
    return '<ins class="oxy-insert">' + Array.from(node.childNodes).map(function(n) { return ditaToHtml(n, ctx); }).join('') + '</ins>';
  }
  if (tag === 'del' && (node.getAttribute('class') || '').includes('oxy-delete')) {
    return '<del class="oxy-delete">' + escapeHtmlAttr(node.textContent) + '</del>';
  }
  if (tag === 'span' && (node.getAttribute('class') || '').includes('oxy-comment')) {
    const comment = node.getAttribute('data-comment') || '';
    const author = node.getAttribute('data-author') || '';
    const title = author ? author + ': ' + comment : comment;
    return '<span class="oxy-comment" title="' + escapeHtmlAttr(title) + '">' + Array.from(node.childNodes).map(function(n) { return ditaToHtml(n, ctx); }).join('') + '</span>';
  }
  if (tag === 'fn' || tag === 'xref' && node.getAttribute('type') === 'fn') {
    const entry = footnoteReference(node, ctx);
    if (!entry) return '';
    const { node: target, number: n, refs } = entry;
    ctx.htmlFootnotes = ctx.htmlFootnotes || [];
    if (refs === 1) {
      const models = target.getAttribute('product');
      const label = models ? '<small>适用型号：' + escapeHtmlAttr(ctx.model || models) + '</small> ' : '';
      ctx.htmlFootnotes.push('');
      const origin = ctx.topicPath; ctx.topicPath = entry.path;
      try { ctx.htmlFootnotes[n - 1] = label + Array.from(target.childNodes).map(child => ditaToHtml(child, ctx)).join(''); }
      finally { ctx.topicPath = origin; }
    }
    const callout = target.getAttribute('callout') || String(n);
    return '<sup class="fn-ref" id="fnref-' + n + '-' + refs + '"><a href="#fn-' + n + '">[' + escapeHtmlAttr(callout) + ']</a></sup>';
  }
  if (tag === 'image') {
    const href = node.getAttribute('href') || '';
    const presentation = assets.imagePresentation(node), alt = presentation.alt;
    const resolved = resolveAssetPath(href, ctx);
    const src = ctx.imageDataCache.get(resolved) ?? (/^(https?:|data:)/i.test(resolved) ? resolved : '/api/asset?path=' + encodeURIComponent(resolved));
    const anchor = publicationAnchor(node, ctx);
    const dimensions = (/** @type {const} */ (['width', 'height'])).filter(name => presentation[name]).map(name => name + ':' + presentation[name] + ';').join('');
    return '<img' + (anchor ? ' id="' + escapeHtmlAttr(anchor) + '"' : '') + ' src="' + escapeHtmlAttr(src) + '" alt="' + escapeHtmlAttr(alt) + '" style="max-width:100%;' + dimensions + '"/>';
  }
  if (tag === 'xref') {
    const href = publicationLink(node, ctx);
    const anchor = publicationAnchor(node, ctx);
    return '<a' + (anchor ? ' id="' + escapeHtmlAttr(anchor) + '"' : '') + ' href="' + escapeHtmlAttr(href) + '">' + Array.from(node.childNodes).map(function(n) { return ditaToHtml(n, ctx); }).join('') + '</a>';
  }
  if (tag === 'note') {
    const type = node.getAttribute('type') || 'note', detail = presentation.note(type, node.getAttribute('othertype') || '');
    const anchor = publicationAnchor(node, ctx);
    return '<div class="dita-note" data-note-tone="' + detail.tone + '"' + (anchor ? ' id="' + escapeHtmlAttr(anchor) + '"' : '') + '><div class="note-body"><strong class="note-label">' + escapeHtmlAttr(detail.label) + '：</strong>' + Array.from(node.childNodes).map(child => ditaToHtml(child, ctx)).join('') + '</div></div>';
  }
  if (tag === 'table' || tag === 'simpletable') return htmlTable(node, ctx);
  if (tag === 'dl' || tag === 'parml') {
    const entries = new Map(structure.definitions(node).map(item => [item.entry, item.parts]));
    const body = Array.from(node.childNodes).map(child => {
      if (!isElement(child)) return ditaToHtml(child, ctx);
      const parts = entries.get(child);
      if (!parts) return ditaToHtml(child, ctx);
      const fields = parts.map(part => {
        const tag = part.term ? 'dt' : 'dd';
        return '<' + tag + htmlAttributes(part.node, ctx) + '>' + htmlChildren(part.node, ctx) + '</' + tag + '>';
      });
      return '<div' + htmlAttributes(child, ctx) + '>' + fields.join('') + '</div>';
    });
    return '<dl' + htmlAttributes(node, ctx) + '>' + body.join('') + '</dl>';
  }
  const htmlTag = DITA_HTML_MAP[tag] || 'div';
  const attrs = [];
  const anchor = publicationAnchor(node, ctx);
  if (anchor) attrs.push('id="' + escapeHtmlAttr(anchor) + '"');
  if (tag === 'codeblock') {
    const lang = (node.getAttribute('outputclass') || '').replace('language-', '');
    if (lang) attrs.push('data-lang="' + escapeHtmlAttr(lang) + '"');
  }
  const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
  const children = Array.from(node.childNodes).map(function(n) { return ditaToHtml(n, ctx); }).join('');
  if (!TABLE_STRUCTURE.has(tag) && !DITA_INLINE_TAGS.has(tag) && !children.trim()) return '';
  return '<' + htmlTag + attrStr + '>' + children + '</' + htmlTag + '>';
}

/** @param {Input} options @param {(node:Node,ctx:Context)=>string} render */
async function renderSections({ map, files, model = '', publicationData, loadImageBytes }, render) {
  const prepared = publicationData || publication.preparePublication({ map, files, model }, collectPreviewPaths);
  /** @type {Context} */
  const ctx = { ...createContext(), model, ...await resources.prepare(prepared, { parseXml, resolveAssetPath, loadImageBytes }) };
  const sections = [];
  for (const entry of prepared.entries) {
    try {
      const cached = prepared.files.get(entry.path);
      if (!cached) throw new Error('not loaded');
      ctx.topicPath = entry.path;
      const doc = parseXml(cached.current);
      normalizeOxyPIs(doc);
      const topic = doc.documentElement;
      const topicTitle = structure.children(topic,'title')[0];
      let body = '';
      for (const child of topic?.childNodes || []) {
        if (child === topicTitle) continue;
        body += render(child, ctx);
      }
      sections.push({ path: entry.path, title: topicTitle?.textContent?.trim() || entry.title || entry.path, body });
    } catch (error) {
      throw new Error(entry.path + '：' + (error instanceof Error ? error.message : String(error)), { cause: error });
    }
  }
  return { ctx, sections, prepared };
}

/** @param {import('../data-contracts').ExportInput} options @returns {Promise<string>} */
async function exportMapToHtml(options) {
  const { map, title, model = '', version = '', chapterSidebar = false } = options;
  const { ctx, sections, prepared } = await renderSections(options, ditaToHtml);
  const html = renderHtmlDocument({ title: title || map.title || map.path, model, version, sections, chapterSidebar, mapChildren: prepared.mapChildren, footnotes: ctx.htmlFootnotes });
  validatePublicationLinks(html, ctx);
  return html;
}

// A blank physical line terminates a CommonMark HTML block, including
// inside <pre>. Keep those line breaks as text in the rendered HTML.
/** @param {string} html @returns {string} */
function mdHtmlBlock(html) {
  return '\n\n' + html.replace(/\r\n?|\n/g, '&#10;') + '\n\n';
}

/** @param {Element} node @param {Context} ctx @returns {string} */
function markdownFootnote(node, ctx) {
  if (ctx.hasTableSpans) return ditaToHtml(node, ctx);
  const entry = footnoteReference(node, ctx);
  if (!entry) return '';
  const { node: target, number: index, refs } = entry;
  ctx.mdFootnotes = ctx.mdFootnotes || [];
  if (refs === 1) {
    const models = target.getAttribute('product');
    const origin = ctx.topicPath; ctx.topicPath = entry.path;
    let content;
    try { content = (models ? '**适用型号：' + mdEscape(ctx.model || models) + '。** ' : '') + Array.from(target.childNodes).map(child => mdInline(child, ctx)).join(''); }
    finally { ctx.topicPath = origin; }
    ctx.mdFootnotes.push('[^' + index + ']: ' + content.trim().replace(/\n/g, '\n    '));
  }
  return '[^' + index + ']';
}

const cellBlocks = new Set(['p', 'div', 'li', 'sli', ...presentation.preformatted]);

/** @param {Node} node @param {Context} ctx @param {boolean} [inCell] @returns {string} */
function mdInline(node, ctx, inCell = false) {
  const anchor = publicationAnchor(node, ctx);
  const content = (anchor ? '<a id="' + escapeHtmlAttr(anchor) + '"></a>' : '') + renderMdInline(node, ctx, inCell);
  return inCell && isElement(node) && cellBlocks.has(node.localName) ? '\n' + content + '\n' : content;
}
/** @param {Node} node @param {Context} ctx @param {boolean} inCell @returns {string} */
function renderMdInline(node, ctx, inCell) {
  if (node.nodeType === 3 || node.nodeType === 4) return mdText(characterData(node), inCell);
  if (!isElement(node)) return '';
  const tag = node.localName;
  const inner = () => Array.from(node.childNodes).map(child => mdInline(child, ctx, inCell)).join('');
  if (inCell && presentation.preformatted.has(tag)) return mdTableCode(node.textContent);
  if (tag === 'b') return '**' + inner() + '**';
  if (tag === 'i') return '*' + inner() + '*';
  if (tag === 'u') return inner();
  if (tag === 'sup') return '<sup>' + inner() + '</sup>';
  if (tag === 'sub') return '<sub>' + inner() + '</sub>';
  if (['codeph', 'filepath', 'varname', 'parmname', 'msgph'].includes(tag)) {
    return mdCode(node.textContent, inCell);
  }
  if (tag === 'xref' && node.getAttribute('type') === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'xref') { const h = publicationLink(node, ctx); return '[' + inner() + '](' + h + ')'; }
  if (tag === 'image') { const resolved = resolveAssetPath(node.getAttribute('href') || '', ctx); const a = assets.imagePresentation(node).alt; const src = ctx.imageDataCache.get(resolved) ?? resolved; return '![' + mdText(a, inCell) + '](' + src + ')'; }
  if (tag === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'ins' && (node.getAttribute('class') || '').includes('oxy-insert')) return '**' + inner() + '**';
  if (tag === 'del' && (node.getAttribute('class') || '').includes('oxy-delete')) return '~~' + mdText(node.textContent, inCell) + '~~';
  if (tag === 'span' && (node.getAttribute('class') || '').includes('oxy-comment')) { const c = node.getAttribute('data-comment') || ''; return '<!-- ' + c + ' -->'; }
  if (tag === 'oxy_options') return '';
  return inner();
}



/** @param {Node} node @param {Context} [ctx] @returns {string} */
function ditaToMarkdown(node, ctx = createContext()) {
  if (isElement(node) && (node.localName === 'table' || node.localName === 'simpletable')) return mdTable(node, ctx);
  const anchor = publicationAnchor(node, ctx);
  return (anchor ? '<a id="' + escapeHtmlAttr(anchor) + '"></a>\n' : '') + renderDitaMarkdown(node, ctx);
}
/** @param {Node} node @param {Context} ctx @returns {string} */
function renderDitaMarkdown(node, ctx) {
  if (node.nodeType === 3 || node.nodeType === 4) return mdText(characterData(node).replace(/\s+/g, ' '));
  if (node.nodeType === 7 || node.nodeType === 8) return '';
  if (!isElement(node)) return '';
  const tag = node.localName;
  if (tag === 'oxy_options') return '';
  const children = () => Array.from(node.childNodes).map(function(n) { return ditaToMarkdown(n, ctx); }).join('');

  if (tag === 'title') return '\n## ' + mdText(node.textContent.trim()) + '\n\n';
  if (tag === 'p') { const t = mdBlocks(node, ctx).join('\n\n'); return t ? t + '\n\n' : ''; }
  if (tag === 'shortdesc') { const t = Array.from(node.childNodes).map(function(n) { return mdInline(n, ctx); }).join('').trim(); return t ? '> ' + t + '\n\n' : ''; }

  if (tag === 'ul' || tag === 'sl') return mdList(node, false, ctx);
  if (tag === 'ol') return mdList(node, true, ctx);

  if (['codeblock', 'pre', 'lines', 'msgblock', 'screen'].includes(tag)) {
    const lang = tag === 'codeblock' ? (node.getAttribute('outputclass') || '').replace('language-', '').replace(/[\r\n`]/g, ' ') : '';
    const value = node.textContent;
    const fence = backtickFence(value, 3);
    return '\n' + fence + lang + '\n' + value.replace(/\n$/, '') + '\n' + fence + '\n\n';
  }

  if (tag === 'note') {
    const type = node.getAttribute('type') || 'note';
    const label = (type === 'other' && node.getAttribute('othertype')) || type.charAt(0).toUpperCase() + type.slice(1);
    const blocks = mdBlocks(node, ctx);
    const heading = '**' + mdText(label) + ':**';
    if (blocks.length && !blockStart(blocks[0])) blocks[0] = heading + ' ' + blocks[0];
    else blocks.unshift(heading);
    // Every line, including blank lines and code indentation, belongs to
    // the blockquote. Never flatten a code block into inline note prose.
    return blocks.join('\n\n').split('\n').map(line => line ? '> ' + line : '>').join('\n') + '\n\n';
  }

  if (tag === 'image') {
    const href = node.getAttribute('href') || '';
    const a = assets.imagePresentation(node).alt;
    const resolved = resolveAssetPath(href, ctx);
    const src = ctx.imageDataCache.get(resolved) ?? resolved;
    return '![' + mdText(a) + '](' + src + ')\n\n';
  }

  if (tag === 'xref' && node.getAttribute('type') === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'xref') { const h = publicationLink(node, ctx); return '[' + Array.from(node.childNodes).map(function(n) { return mdInline(n, ctx); }).join('') + '](' + h + ')'; }

  if (tag === 'fig') {
    let r = '\n';
    for (const c of node.childNodes) {
      if (!isElement(c)) continue;
      if (c.localName === 'title' || c.localName === 'figtitle') r += '*' + mdInline(c, ctx).trim() + '*\n\n';
      else r += ditaToMarkdown(c, ctx);
    }
    return r;
  }

  if (tag === 'dl' || tag === 'parml') return mdDl(node, ctx);

  if (tag === 'fn') return markdownFootnote(node, ctx);

  if (tag === 'section' || tag === 'example') {
    const tEl = structure.children(node, 'title')[0];
    return (tEl ? '\n### ' + mdInline(tEl, ctx).trim() + '\n\n' : '\n') + Array.from(node.childNodes).filter(child => child !== tEl).map(child => ditaToMarkdown(child, ctx)).join('');
  }

  if (['body', 'conbody', 'refbody', 'taskbody', 'topic', 'concept', 'reference', 'task'].includes(tag)) return children();
  if (['figgroup', 'ph', 'keyword', 'term', 'cite', 'q', 'boolean', 'state', 'menucascade', 'uicontrol', 'wintitle', 'abbreviated-form'].includes(tag)) return Array.from(node.childNodes).map(function(n) { return mdInline(n, ctx); }).join('');
  return children();
}



// DITA containers (list items, notes, and definition descriptions) mix
// inline prose and block children. Render each in its own Markdown context.
const markdownBlockTags = new Set(['p', 'div', 'ul', 'ol', 'sl', 'note', 'table', 'simpletable',
  'dl', 'parml', 'fig', 'section', 'example', ...presentation.preformatted]);

/** @param {Element} node @param {Context} ctx @returns {string[]} */
function mdBlocks(node, ctx) {
  /** @type {string[]} */
  const blocks = [];
  let inline = '';
  const flush = () => { if (inline.trim()) blocks.push(inline.trim()); inline = ''; };
  for (const child of node.childNodes) {
    if (isElement(child) && markdownBlockTags.has(child.localName)) {
      flush();
      const block = ditaToMarkdown(child, ctx).replace(/^\n+|\n+$/g, '');
      if (block) blocks.push(block);
    } else inline += mdInline(child, ctx);
  }
  flush();
  return blocks;
}

/** @param {string} text @returns {boolean} */
function blockStart(text) {
  return /^(?:`{3,}|#{1,6} |[-*] |\d+\. |>|\||<a id=|<(?:table|div)\b)/.test(text);
}

/** @param {Element} node @param {boolean} ordered @param {Context} ctx @returns {string} */
function mdList(node, ordered, ctx) {
  const items = structure.children(node, 'li','sli');
  if (!items.length) return '';
  return items.map((li, i) => {
    const prefix = ordered ? (i + 1) + '. ' : '- ';
    const indent = ' '.repeat(prefix.length);
    const blocks = mdBlocks(li, ctx);
    const anchor = publicationAnchor(li, ctx);
    if (anchor) blocks.unshift('<a id="' + escapeHtmlAttr(anchor) + '"></a>');
    const [first = '', ...rest] = blocks.join('\n\n').split('\n');
    return prefix + first + '\n' + rest.map(line => line ? indent + line + '\n' : '\n').join('');
  }).join('') + '\n';
}

/** @param {import('../data-contracts').ExportInput} options @returns {Promise<string>} */
async function exportMapToMarkdown(options) {
  const { map, title, model = '', version = '' } = options;
  const { ctx, sections } = await renderSections(options, ditaToMarkdown);
  let md = '# ' + mdText(title || map.title || map.path || '') + '\n\n';
  if (model) md += '> 适用型号：' + mdEscape(model) + '。\n\n';
  if (version) md += '> 文档版本：' + mdEscape(version) + '\n\n';
  md += '**目录**\n\n';
  sections.forEach((sec, i) => { md += (i + 1) + '. [' + mdText(sec.title) + '](#sec-' + i + ')\n'; });
  md += '\n---\n\n';
  sections.forEach((sec, i) => { md += '<a id="sec-' + i + '"></a>\n\n## ' + mdText(sec.title) + '\n\n' + sec.body + '\n'; });
  if (ctx.htmlFootnotes?.length) md += mdHtmlBlock(renderFootnotes(ctx.htmlFootnotes));
  if (ctx.mdFootnotes.length) {
    md += '\n---\n\n**脚注**\n\n';
    ctx.mdFootnotes.forEach(f => { md += f + '\n'; });
  }
  validatePublicationLinks(md, ctx);
  return md;
}
    return { collectPreviewPaths, exportMapToHtml, exportMapToMarkdown, ditaToMarkdown, renderMarkdownToHtml, highlightMarkdown };
  }
  const api = { createDeliveryCore };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaDeliveryCore = api;
})(typeof window === 'undefined' ? globalThis : window);
