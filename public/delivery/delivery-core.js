'use strict';
(function (root) {
  const publication = typeof module !== 'undefined' ? require('../publication-core') : root.DitaPublication;
  const assets = typeof module !== 'undefined' ? require('../asset-core') : root.DitaAssetCore;
  const structure = typeof module !== 'undefined' ? require('./document-structure') : root.DitaDocumentStructure;
  const presentation = typeof module !== 'undefined' ? require('../document-presentation') : root.DitaDocumentPresentation;
  const { renderHtmlDocument } = typeof module !== 'undefined' ? require('./delivery-document') : root.DitaDeliveryDocument;
  const { highlightMarkdown, renderMarkdownToHtml } = typeof module !== 'undefined' ? require('./markdown-preview') : root.DitaMarkdownPreview;
  const { collectPreviewPaths } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  function createDeliveryCore({ parseXml, normalizeOxyPIs, resolveAssetPath }) {
    const createContext = () => ({ topicPath: '', imageDataCache: new Map(), fnCounter: 0, mdFnCounter: 0, mdFootnotes: [] });
function escapeHtmlAttr(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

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

const topicIdOf = structure.topicId;
function publicationAnchors(prepared, entries) {
  const anchors = new Map();
  entries.forEach((entry, index) => {
    const base = 'sec-' + index;
    anchors.set(entry.path + '#', base);
    const doc = parseXml(prepared.files.get(entry.path).current);
    const nodes = [];
    const visit = node => { if (node.localName === 'fn') return; if (node.nodeType === 1 && node.getAttribute('id')) nodes.push(node); Array.from(node.childNodes || []).forEach(visit); };
    visit(doc);
    for (const node of nodes) {
      if (node.localName === 'fn') continue;
      const fragment = structure.fragment(node);
      anchors.set(entry.path + '#' + fragment, node === doc.documentElement || node.localName === 'title' && node.parentNode === doc.documentElement ? base : base + '-node-' + encodeURIComponent(fragment));
    }
  });
  return anchors;
}
function publicationAnchor(node, ctx) {
  if (node.nodeType !== 1 || !node.getAttribute('id')) return '';
  const fragment = structure.fragment(node);
  return ctx.anchors?.get(ctx.topicPath + '#' + fragment) || '';
}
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
function validatePublicationLinks(output, ctx) {
  for (const [anchor, source] of ctx.linkedAnchors || []) if (!output.includes('id="' + escapeHtmlAttr(anchor) + '"')) throw new Error('链接目标无法在所选格式中定位（可尝试 HTML）：' + source);
}
function publicationDefinitions(prepared) {
  return new Map(Array.from(prepared.noteDefinitions, ([key, note]) => [key, { node: parseXml(note.xml).documentElement, path: note.path }]));
}
function footnoteReference(node, ctx) {
  let target = node, origin = ctx.topicPath;
  if (node.localName === 'fn' && node.getAttribute('id')) return null;
  if (node.localName === 'xref') {
    const key = publication.referenceKey(node.getAttribute('href') || '', ctx.topicPath, topicIdOf(node));
    const definition = ctx.noteDefinitions?.get(key);
    target = definition?.node; origin = definition?.path;
    if (!target) throw new Error('找不到注脚引用：' + key);
  }
  ctx.noteNumbers = ctx.noteNumbers || new Map();
  let entry = ctx.noteNumbers.get(target);
  if (!entry) { entry = { node: target, path: origin, number: ctx.noteNumbers.size + 1, refs: 0 }; ctx.noteNumbers.set(target, entry); }
  entry.refs++;
  return entry;
}

function htmlAttributes(node, ctx) {
  if (!node) return '';
  const id = publicationAnchor(node, ctx), name = node.getAttribute('outputclass');
  return (id ? ' id="' + escapeHtmlAttr(id) + '"' : '') + (name ? ' data-dita-outputclass="' + escapeHtmlAttr(name) + '"' : '');
}
function htmlChildren(node, ctx) {
  return Array.from(node.childNodes).map(child => ditaToHtml(child, ctx)).join('');
}
function htmlColumns(specs) {
  const widths = specs.map(spec => spec?.getAttribute('colwidth') || '');
  const relative = /^\d+(?:\.\d+)?\*$/;
  const total = widths.reduce((sum, width) => sum + (relative.test(width) ? parseFloat(width) : 0), 0);
  return specs.length ? '<colgroup>' + widths.map(width => {
    const size = /^\d+(?:\.\d+)?(?:mm|cm|in|pt|pc|px)$/.test(width) ? width : relative.test(width) && total ? (parseFloat(width) / total * 100) + '%' : '';
    return '<col' + (size ? ' style="width:' + size + '"' : '') + '/>';
  }).join('') + '</colgroup>' : '';
}
function htmlTable(node, ctx) {
  const { title, groups } = structure.table(node);
  const caption = title ? '<caption' + htmlAttributes(title, ctx) + '>' + htmlChildren(title, ctx) + '</caption>' : '';
  const description = Array.from(node.childNodes).filter(child => child.localName === 'desc').map(child => ditaToHtml(child, ctx)).join('');
  function rows(items, tag) {
    return items.map(row => {
      const cells = row.cells.map(cell => {
        const size = (cell.height > 1 ? ' rowspan="' + cell.height + '"' : '') + (cell.width > 1 ? ' colspan="' + cell.width + '"' : '');
        return '<' + tag + htmlAttributes(cell.node, ctx) + size + '>' + (cell.node ? htmlChildren(cell.node, ctx) : '') + '</' + tag + '>';
      });
      return '<tr' + htmlAttributes(row.node, ctx) + '>' + cells.join('') + '</tr>';
    }).join('');
  }
  return description + groups.map(({ group, specs, head, headers, body, rows: data }, index) => {
    const header = headers.length ? '<thead' + htmlAttributes(head, ctx) + '>' + rows(headers, 'th') + '</thead>' : '';
    const content = '<tbody' + htmlAttributes(body, ctx) + '>' + rows(data, 'td') + '</tbody>';
    const table = '<table' + (index ? '' : htmlAttributes(node, ctx)) + '>' + (index ? '' : caption) + htmlColumns(specs) + header + content + '</table>';
    return group !== node && publicationAnchor(group, ctx) ? '<div' + htmlAttributes(group, ctx) + '>' + table + '</div>' : table;
  }).join('');
}

function ditaToHtml(node, ctx) {
  if (node.nodeType === 3 || node.nodeType === 4) return node.data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (node.nodeType === 7) return '';
  if (node.nodeType === 8) return '<!--' + node.data + '-->';
  if (node.nodeType !== 1) return '';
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
    const src = ctx.imageDataCache.has(resolved) ? ctx.imageDataCache.get(resolved) : /^(https?:|data:)/i.test(resolved) ? resolved : '/api/asset?path=' + encodeURIComponent(resolved);
    const anchor = publicationAnchor(node, ctx);
    const dimensions = ['width', 'height'].filter(name => presentation[name]).map(name => name + ':' + presentation[name] + ';').join('');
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

function serializeOxyNode(node, ctx) {
  return ditaToHtml(node, ctx);
}

async function loadPublicationImages(entries, prepared, files, ctx, loadImageBytes) {
  if (!loadImageBytes) return;
  const paths = new Set();
  const sources = [...entries.map(entry => ({ path: entry.path, current: files.get(entry.path)?.current })), ...Array.from(prepared.noteDefinitions.values(), note => ({ path: note.path, current: note.xml }))];
  for (const entry of sources) {
    const doc = parseXml(entry.current);
    for (const img of doc.querySelectorAll('image')) {
      const resolved = resolveAssetPath(img.getAttribute('href') || '', { topicPath: entry.path });
      if (resolved && !/^(https?:|data:|\x2f)/i.test(resolved)) paths.add(resolved);
    }
  }
  const issues = (await Promise.all([...paths].map(async path => {
    try {
      const bytes = await loadImageBytes(path);
      if (typeof bytes !== 'string' || !/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(bytes)) throw new Error('未取得有效的内嵌图片数据');
      ctx.imageDataCache.set(path, bytes); return null;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return { path, severity: 'error', message: '图片无法读取：' + path };
    }
  }))).filter(Boolean);
  if (issues.length) throw Object.assign(new Error('图片无法读取，请检查问题清单'), { issues });
}

/** @param {import('../data-contracts').ExportInput} options @returns {Promise<string>} */
async function exportMapToHtml({ map, files, title, loadImageBytes, model = '', version = '', publicationData, chapterSidebar = false }) {
  const prepared = publicationData || publication.preparePublication({ map, files, model }, collectPreviewPaths);
  files = prepared.files;
  const ctx = createContext();
  ctx.model = model;
  ctx.noteDefinitions = publicationDefinitions(prepared);
  const entries = prepared.entries;
  ctx.anchors = publicationAnchors(prepared, entries);
  const sections = [];
  await loadPublicationImages(entries, prepared, files, ctx, loadImageBytes);
  for (const entry of entries) {
    try {
      const cached = files.get(entry.path);
      if (!cached) throw new Error('not loaded');
      ctx.topicPath = entry.path;
      const doc = parseXml(cached.current);
      normalizeOxyPIs(doc);
      const topic = doc.documentElement;
      const topicTitle = Array.from(topic?.childNodes || []).find(n => n.localName === 'title');
      let inner = '';
      for (const child of topic?.childNodes || []) {
        if (child === topicTitle) continue;
        inner += serializeOxyNode(child, ctx);
      }
      sections.push({ path: entry.path, title: topicTitle?.textContent?.trim() || entry.title || entry.path, body: inner });
    } catch (error) {
      throw new Error(entry.path + '：' + error.message, { cause: error });
    }
  }
  const html = renderHtmlDocument({ title: title || map.title || map.path, model, version, sections, chapterSidebar, mapChildren: prepared.mapChildren, footnotes: ctx.htmlFootnotes });
  validatePublicationLinks(html, ctx);
  return html;
}

// Escape literal XML text before inserting it into Markdown prose.
function mdText(text, inCell = false) {
  const escaped = text.replace(/&(?=(?:[a-z][a-z0-9]*|#\d+|#x[\da-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return inCell ? escaped.replace(/\\/g, '&#92;') : escaped;
}

function mdEscape(text) {
  return mdText(String(text || '')).replace(/([\\`*{}[\]()#+\-.!])/g, '\\$1');
}

function markdownFootnote(node, ctx) {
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

// CommonMark code spans require a delimiter longer than every internal run.
function backtickFence(value, min = 1) {
  let longest = 0;
  for (const run of value.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  return '`'.repeat(Math.max(min, longest + 1));
}
function mdCode(value) {
  if (!value) return '';
  const fence = backtickFence(value);
  const padded = /^`|`$/.test(value) || /^ .+ $/.test(value) && /[^ ]/.test(value);
  return fence + (padded ? ' ' : '') + value + (padded ? ' ' : '') + fence;
}

// GFM rows must stay on one physical line. Numeric character references
// carry code whitespace and punctuation through the table parser unchanged.
function mdTableCode(node) {
  const value = node.textContent.replace(/[\s\p{P}\p{S}]/gu, ch => '&#' + ch.codePointAt(0) + ';');
  return '<pre><code>' + value + '</code></pre>';
}

const cellBlocks = new Set(['p', 'div', 'li', 'sli', ...presentation.preformatted]);

function mdInline(node, ctx, inCell = false) {
  const anchor = publicationAnchor(node, ctx);
  const content = (anchor ? '<a id="' + escapeHtmlAttr(anchor) + '"></a>' : '') + renderMdInline(node, ctx, inCell);
  return inCell && cellBlocks.has(node.localName) ? '\n' + content + '\n' : content;
}
function renderMdInline(node, ctx, inCell) {
  if (node.nodeType === 3 || node.nodeType === 4) return mdText(node.data, inCell);
  if (node.nodeType !== 1) return '';
  const tag = node.localName;
  const inner = () => Array.from(node.childNodes).map(child => mdInline(child, ctx, inCell)).join('');
  if (inCell && presentation.preformatted.has(tag)) return mdTableCode(node);
  if (tag === 'b') return '**' + inner() + '**';
  if (tag === 'i') return '*' + inner() + '*';
  if (tag === 'u') return inner();
  if (tag === 'sup') return '<sup>' + inner() + '</sup>';
  if (tag === 'sub') return '<sub>' + inner() + '</sub>';
  if (['codeph', 'filepath', 'varname', 'parmname', 'msgph'].includes(tag)) {
    const value = node.textContent;
    // GFM removes one escape before pipes even inside code spans. An HTML
    // code element with entities preserves literal backslashes and pipes.
    if (inCell && /\\+\|/.test(value)) {
      return '<code>' + mdText(value).replace(/[\\|`*_[\]~]/g, ch => '&#' + ch.charCodeAt(0) + ';') + '</code>';
    }
    return mdCode(value);
  }
  if (tag === 'xref' && node.getAttribute('type') === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'xref') { const h = publicationLink(node, ctx); return '[' + inner() + '](' + h + ')'; }
  if (tag === 'image') { const resolved = resolveAssetPath(node.getAttribute('href') || '', ctx); const a = assets.imagePresentation(node).alt; const src = ctx.imageDataCache.has(resolved) ? ctx.imageDataCache.get(resolved) : resolved; return '![' + mdText(a, inCell) + '](' + src + ')'; }
  if (tag === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'ins' && (node.getAttribute('class') || '').includes('oxy-insert')) return '**' + inner() + '**';
  if (tag === 'del' && (node.getAttribute('class') || '').includes('oxy-delete')) return '~~' + mdText(node.textContent, inCell) + '~~';
  if (tag === 'span' && (node.getAttribute('class') || '').includes('oxy-comment')) { const c = node.getAttribute('data-comment') || ''; return '<!-- ' + c + ' -->'; }
  if (tag === 'oxy_options') return '';
  return inner();
}



function ditaToMarkdown(node, ctx = createContext()) {
  const anchor = publicationAnchor(node, ctx);
  return (anchor ? '<a id="' + escapeHtmlAttr(anchor) + '"></a>\n' : '') + renderDitaMarkdown(node, ctx);
}
function renderDitaMarkdown(node, ctx) {
  if (node.nodeType === 3 || node.nodeType === 4) return mdText(node.data.replace(/\s+/g, ' '));
  if (node.nodeType === 7 || node.nodeType === 8) return '';
  if (node.nodeType !== 1) return '';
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
    const label = type === 'other' && node.getAttribute('othertype') ? node.getAttribute('othertype') : type.charAt(0).toUpperCase() + type.slice(1);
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
    const src = ctx.imageDataCache.has(resolved) ? ctx.imageDataCache.get(resolved) : resolved;
    return '![' + mdText(a) + '](' + src + ')\n\n';
  }

  if (tag === 'xref' && node.getAttribute('type') === 'fn') return markdownFootnote(node, ctx);
  if (tag === 'xref') { const h = publicationLink(node, ctx); return '[' + Array.from(node.childNodes).map(function(n) { return mdInline(n, ctx); }).join('') + '](' + h + ')'; }

  if (tag === 'fig') {
    let r = '\n';
    for (const c of node.childNodes) {
      if (c.nodeType !== 1) continue;
      if (c.localName === 'title' || c.localName === 'figtitle') r += '*' + mdText(c.textContent.trim()) + '*\n\n';
      else r += ditaToMarkdown(c, ctx);
    }
    return r;
  }

  if (tag === 'table' || tag === 'simpletable') return mdTable(node, ctx);
  if (tag === 'dl' || tag === 'parml') return mdDl(node, ctx);

  if (tag === 'fn') return markdownFootnote(node, ctx);

  if (tag === 'section' || tag === 'example') {
    const tEl = Array.from(node.childNodes).find(n => n.localName === 'title');
    return (tEl ? '\n### ' + mdText(tEl.textContent.trim()) + '\n\n' : '\n') + Array.from(node.childNodes).filter(child => child !== tEl).map(child => ditaToMarkdown(child, ctx)).join('');
  }

  if (['body', 'conbody', 'refbody', 'taskbody', 'topic', 'concept', 'reference', 'task'].includes(tag)) return children();
  if (['figgroup', 'ph', 'keyword', 'term', 'cite', 'q', 'boolean', 'state', 'menucascade', 'uicontrol', 'wintitle', 'abbreviated-form'].includes(tag)) return Array.from(node.childNodes).map(function(n) { return mdInline(n, ctx); }).join('');
  return children();
}



// DITA containers (list items, notes, and definition descriptions) mix
// inline prose and block children. Render each in its own Markdown context.
const markdownBlockTags = new Set(['p', 'div', 'ul', 'ol', 'sl', 'note', 'table', 'simpletable',
  'dl', 'parml', 'fig', 'section', 'example', ...presentation.preformatted]);

function mdBlocks(node, ctx) {
  const blocks = [];
  let inline = '';
  const flush = () => { if (inline.trim()) blocks.push(inline.trim()); inline = ''; };
  for (const child of node.childNodes) {
    if (markdownBlockTags.has(child.localName)) {
      flush();
      const block = ditaToMarkdown(child, ctx).replace(/^\n+|\n+$/g, '');
      if (block) blocks.push(block);
    } else inline += mdInline(child, ctx);
  }
  flush();
  return blocks;
}

function blockStart(text) {
  return /^(?:`{3,}|#{1,6} |[-*] |\d+\. |>|\||<a id=)/.test(text);
}

function mdList(node, ordered, ctx) {
  const items = Array.from(node.childNodes).filter(n => n.localName === 'li' || n.localName === 'sli');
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

function mdAnchor(node, ctx) {
  const id = publicationAnchor(node, ctx);
  return id ? '<a id="' + escapeHtmlAttr(id) + '"></a>' : '';
}

function mdTable(node, ctx) {
  const { title, groups } = structure.table(node);
  const caption = title ? mdInline(title, ctx).trim() + '\n\n' : '';
  const description = Array.from(node.childNodes).filter(child => child.localName === 'desc').map(child => ditaToMarkdown(child, ctx)).join('');
  function cellText(cell) {
    const text = Array.from(cell.childNodes).map(child => mdInline(child, ctx, true)).join('');
    // Each GFM row must occupy one physical line, even for several DITA blocks.
    return mdAnchor(cell, ctx) + text.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean).join('<br>').replace(/(\\*)\|/g, (_, slashes) => '&#92;'.repeat(slashes.length) + '\\|');
  }
  return '\n' + caption + description + groups.map(({ group, columns, head, headers, body, rows }) => {
    const allRows = [...headers, ...rows], cols = Math.max(1, columns);
    if (allRows.some(row => row.cells.some(cell => cell.width > 1 || cell.height > 1))) throw new Error('Markdown 表格不支持合并单元格，请选择 HTML 导出');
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

/** @param {import('../data-contracts').ExportInput} options @returns {Promise<string>} */
async function exportMapToMarkdown({ map, files, title, loadImageBytes, model = '', version = '', publicationData }) {
  const prepared = publicationData || publication.preparePublication({ map, files, model }, collectPreviewPaths);
  files = prepared.files;
  const ctx = createContext();
  ctx.model = model;
  ctx.mdFnCounter = 0;
  ctx.mdFootnotes = [];
  ctx.noteDefinitions = publicationDefinitions(prepared);
  const entries = prepared.entries;
  ctx.anchors = publicationAnchors(prepared, entries);
  const sections = [];
  await loadPublicationImages(entries, prepared, files, ctx, loadImageBytes);
  for (const entry of entries) {
    try {
      const cached = files.get(entry.path);
      if (!cached) throw new Error('not loaded');
      ctx.topicPath = entry.path;
      const doc = parseXml(cached.current);
      normalizeOxyPIs(doc);
      const topic = doc.documentElement;
      const topicTitle = Array.from(topic?.childNodes || []).find(n => n.localName === 'title');
      let body = '';
      for (const child of topic?.childNodes || []) {
        if (child === topicTitle) continue;
        body += ditaToMarkdown(child, ctx);
      }
      sections.push({ path: entry.path, title: mdText(topicTitle?.textContent?.trim() || entry.title || entry.path), body });
    } catch (error) {
      throw new Error(entry.path + '：' + error.message, { cause: error });
    }
  }
  let md = '# ' + mdText(title || map.title || map.path || '') + '\n\n';
  if (model) md += '> 适用型号：' + mdEscape(model) + '。\n\n';
  if (version) md += '> 文档版本：' + mdEscape(version) + '\n\n';
  md += '**目录**\n\n';
  sections.forEach((sec, i) => { md += (i + 1) + '. [' + sec.title + '](#sec-' + i + ')\n'; });
  md += '\n---\n\n';
  sections.forEach((sec, i) => { md += '<a id="sec-' + i + '"></a>\n\n## ' + sec.title + '\n\n' + sec.body + '\n'; });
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
