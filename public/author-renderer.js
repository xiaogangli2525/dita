// @ts-check
'use strict';
(function (root) {
  const { parseXml, serializeXmlNode, xmlNodePath, visitElementPaths, isElement, elementChildren } = typeof module !== 'undefined' ? require('./xml-dom') : root.DitaXmlDom;
  const assetCore = typeof module !== 'undefined' ? require('./asset-core') : root.DitaAssetCore;
  const presentation = typeof module !== 'undefined' ? require('./document-presentation') : root.DitaDocumentPresentation;
  const { normalizeOxyPIs } = typeof module !== 'undefined' ? require('./oxygen-core') : root.DitaOxygenCore;
  const BODY_TAGS = presentation.bodies, resolveAssetPath = assetCore.resolveAssetPath;
  /** @type {WeakMap<Element, Record<string, string>>} */
  const inertAttributes = new WeakMap();
  /** @typedef {{topicPath:string,fnCounter:number,sourcePaths?:WeakMap<Element,string>}} Context */
  /** @param {Node} node @returns {node is Text} */
  const isText = node => node.nodeType === 3 || node.nodeType === 4;
  /** @returns {Context} */
  const createAuthorContext = (topicPath = '') => ({ topicPath, fnCounter: 0 });
  /** @param {Element|null} node @param {Context} ctx */
  const sourcePath = (node, ctx) => ctx.sourcePaths ? (node ? ctx.sourcePaths.get(node) : undefined) : xmlNodePath(node);

  // Suppress indentation only at block boundaries. The source patcher retains
  // the original XML gaps, including line endings and indentation.
  const blocks = new Set(['p', 'section', 'title', 'table', 'fig', 'note', 'pre', 'codeblock', 'ul', 'ol', 'dl', 'example']);
  /** @param {Node} node */
  function indentation(node) {
    if (node.nodeType !== 3 || !/^[ \t]*[\r\n][ \t\r\n]*$/.test(/** @type {Text} */ (node).data)) return false;
    const parent = node.parentNode;
    if (!parent || !isElement(parent) || !['body', 'conbody', 'refbody', 'taskbody', 'section', 'entry'].includes(parent.localName)) return false;
    const before = node.previousSibling, after = node.nextSibling;
    if (!before && !after) return false;
    for (const side of [before, after]) if (side && (!isElement(side) || !blocks.has(side.localName))) return false;
    for (let element = /** @type {Element|null} */ (parent); element; element = element.parentElement) {
      if (element.getAttribute('xml:space') === 'preserve') return false;
    }
    return true;
  }

  // Review decorations map displayed characters back to source text tokens.
  // Keep this identity off attributes so it can never enter serialized DITA.
  /** @param {Text} node @param {Document} documentRef @param {Context} ctx */
  function authorText(node, documentRef, ctx, exact = false) {
    const value = exact ? node.data : node.data.replace(/\s+/g, ' ');
    const text = documentRef.createTextNode(value);
    const siblings = Array.from(node.parentNode?.childNodes || []).filter(child => child.nodeType === 3 || child.nodeType === 4);
    text.ditaSourceTextPath = sourcePath(node.parentNode && isElement(node.parentNode) ? node.parentNode : null, ctx) + ':' + siblings.indexOf(node);
    return text;
  }

  // Source-only attributes remain in inert metadata, never active HTML. Keeping
  // them separately also preserves exact XML when adjacent prose is edited.
  /** @param {Element} element @param {string} name @param {string} value */
  function setAuthorAttribute(element, name, value) {
    const local = name.toLowerCase();
    const unsafeHref = local === 'href' && !assetCore.safeLinkHref(value);
    if (/^(?:on|data-|src|form|xmlns)/.test(local) || ['style', 'class', 'contenteditable', 'autofocus', 'is', 'tabindex'].includes(local) || unsafeHref) {
      let saved = inertAttributes.get(element);
      if (!saved) { saved = /** @type {Record<string,string>} */ (Object.create(null)); inertAttributes.set(element, saved); }
      saved[name] = value;
      element.setAttribute('data-dita-inert-attrs', JSON.stringify(saved));
    } else element.setAttribute(name, value);
  }

  /** @param {Element} node @param {Document} documentRef @param {string} tag @param {Context} ctx */
  function authorHeading(node, documentRef, tag = 'h3', ctx) {
    const heading = documentRef.createElement(tag);
    heading.ditaSourcePath = sourcePath(node, ctx);
    for (const attr of Array.from(node.attributes || [])) setAuthorAttribute(heading, attr.name, attr.value);
    for (const child of node.childNodes) { const rendered = renderDitaNode(child, documentRef, ctx); if (rendered) heading.appendChild(rendered); }
    return heading;
  }
  /** @param {string} source @param {Document} documentRef
   * @param {boolean} [normalizeOxy] @param {string} [topicPath] @param {Document | null} [parsed] */
  function createAuthorTopic(source, documentRef, normalizeOxy = false, topicPath = '', parsed = null) {
    const ctx = createAuthorContext(topicPath);
    const doc = parsed || parseXml(source);
    const root = doc.documentElement;
    // Index before rendering or inserting Oxygen wrappers, which can move source nodes.
    /** @type {WeakMap<Element,string>} */
    const paths = new WeakMap();
    ctx.sourcePaths = paths;
    visitElementPaths(root, (node, path) => paths.set(node, path));
    if (normalizeOxy && /<\?oxy_/.test(source)) normalizeOxyPIs(doc, true);
    const container = documentRef.createElement('article');
    container.ditaSourceContent = source;
    const sourceTitle = elementChildren(root).find(node => node.localName === 'title');
    const title = sourceTitle ? authorHeading(sourceTitle, documentRef, 'h2', ctx) : documentRef.createElement('h2');
    // The command prefix is a presentation-only span. Do not split source text
    // during review, whose character offsets map to the original XML token.
    if (!normalizeOxy && title.childNodes.length === 1 && title.firstChild && isText(title.firstChild)) {
      const text = title.firstChild;
      const prefix = /^AT[+^][A-Z0-9_]+(?:[=?])?\s+(?=\S)/i.exec(text.data);
      if (prefix) {
        const label = documentRef.createElement('span');
        label.setAttribute('data-dita-title-command', 'true');
        label.appendChild(documentRef.createTextNode(prefix[0]));
        text.data = text.data.slice(prefix[0].length);
        title.insertBefore(label, text);
      }
    }
    container.appendChild(title);
    const summary = elementChildren(root).find(node => node.localName === 'shortdesc');
    if (summary) {
      const description = renderDitaNode(summary, documentRef, ctx);
      if (description) container.appendChild(description);
    }
    const body = elementChildren(root).find(node => BODY_TAGS.has(node.localName));
    const bodyContainer = documentRef.createElement('div');
    bodyContainer.setAttribute('data-dita-body', 'true');
    if (body) {
      bodyContainer.ditaSourcePath = sourcePath(body, ctx);
      for (const node of body.childNodes) {
        const rendered = renderDitaNode(node, documentRef, ctx);
        if (rendered) bodyContainer.appendChild(rendered);
      }
    }
    if (!bodyContainer.childNodes.length) {
      const placeholder = documentRef.createElement('p');
      placeholder.setAttribute('data-dita-source', 'p'); placeholder.setAttribute('data-dita-placeholder', 'true');
      bodyContainer.appendChild(placeholder);
    }
    container.appendChild(bodyContainer);
    return container;
  }

  /** @param {Element} node @param {Document} documentRef @param {boolean} inline @param {Context} ctx */
  function renderFootnoteMarker(node, documentRef, inline, ctx) {
    const marker = documentRef.createElement('sup'); marker.className = 'fn-ref';
    marker.setAttribute('data-dita-source', node.localName);
    marker.setAttribute('data-dita-original', serializeXmlNode(node));
    if (node.localName === 'xref') marker.setAttribute('type', 'fn');
    else if (!inline) marker.setAttribute('data-fn-definition', 'true');
    marker.setAttribute('contenteditable', 'false'); marker.setAttribute('role', 'button'); marker.setAttribute('tabindex', '0');
    const label = inline ? String(++ctx.fnCounter) : node.localName === 'fn' ? '定义' : '?';
    marker.setAttribute('aria-label', '注脚 ' + label + '，双击或按 Enter 编辑'); marker.textContent = '[' + label + ']';
    marker.title = node.textContent.trim() + ' · 双击编辑'; marker.setAttribute('data-fn-text', node.textContent.trim());
    return marker;
  }

  /** @type {Readonly<Record<string,number>>} */
  const pixels = { px: 1, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, pt: 96 / 72, pc: 16 };

  /** @param {Element} table */
  function columnSpecs(table) {
    const group = elementChildren(table).find(child => child.localName === 'tgroup') || table;
    /** @type {(Element|null)[]} */
    const specs = [];
    // Sparse CALS colnums leave implicit columns. Bound gaps just as in delivery.
    /** @param {number} count */
    function fillTo(count) {
      if (!Number.isInteger(count) || count > 1024) return;
      while (specs.length < count) specs.push(null);
    }
    for (const spec of elementChildren(group)) {
      if (spec.localName !== 'colspec') continue;
      const number = Number(spec.getAttribute('colnum'));
      if (number <= 1024) fillTo(number - 1);
      specs.push(spec);
    }
    if (specs.length) fillTo(Number(group.getAttribute('cols')));
    return specs;
  }

  // Only the editing projection is fitted. XML and the width inspector keep
  // the original CALS values, including omitted widths (one relative unit).
  /** @param {(Element|null)[]} specs */
  function columnWidths(specs) {
    const columns = specs.map(spec => {
      const width = spec?.getAttribute('colwidth')?.trim() || '';
      const match = /^(\d+(?:\.\d+)?)(mm|cm|in|pt|pc|px|\*)$/.exec(width);
      const size = match && Number(match[1]);
      if (!match || !size || !Number.isFinite(size)) return { fixed: 0, weight: 1 };
      return match[2] === '*' ? { fixed: 0, weight: size } : { fixed: size * pixels[match[2]], weight: 0 };
    });
    const total = columns.reduce((sum, item) => sum + item.fixed, 0);
    const weights = columns.reduce((sum, item) => sum + item.weight, 0);
    const flexible = columns.filter(item => item.weight).length;
    const fraction = (columns.length - flexible) / columns.length;
    return columns.map(({ fixed, weight }) => {
      if (weight) return weight / weights * 100 + '%';
      const share = fixed / total;
      if (!flexible) return share * 100 + '%';
      // Keep fixed lengths until the flexible columns have less than 6rem
      // each on average. On phones reserve their share of the available space.
      return 'min(' + fixed + 'px, max(' + fraction * share * 100 + 'cqi, ' + share * 100 + 'cqi - ' + flexible * share * 6 + 'rem))';
    });
  }

  /** @param {Node} node @param {Document} documentRef @param {Context} [ctx] @returns {HTMLElement|Text|null} */
  function renderDitaNode(node, documentRef, ctx = createAuthorContext()) {
    const rendered = renderAuthorNode(node, documentRef, ctx);
    if (rendered && isElement(node)) rendered.ditaSourcePath = sourcePath(node, ctx);
    return rendered;
  }

  /** @param {Node} node @param {Document} documentRef @param {Context} ctx @returns {HTMLElement|Text|null} */
  function renderAuthorNode(node, documentRef, ctx) {
    if (isText(node)) {
      if (indentation(node)) return null;
      return authorText(node, documentRef, ctx);
    }
    if (!isElement(node)) return null;
    const tag = node.localName;
    if (tag === 'title') return null;
    if (tag === 'shortdesc') {
      const element = documentRef.createElement('p');
      element.setAttribute('data-dita-source', 'shortdesc');
      for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(element, attribute.name, attribute.value);
      for (const child of node.childNodes) {
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) element.appendChild(rendered);
      }
      return element;
    }
    if (tag === 'note') {
      const element = documentRef.createElement('div');
      element.className = `note ${node.getAttribute('type') || ''}`.trim();
      element.setAttribute('data-dita-source', 'note');
      const detail = presentation.note(node.getAttribute('type') || 'note', node.getAttribute('othertype') || '');
      element.setAttribute('data-dita-note-label', detail.label); element.setAttribute('data-dita-note-tone', detail.tone);
      for (const attribute of Array.from(node.attributes || [])) {
        if (attribute.name !== 'type') setAuthorAttribute(element, attribute.name, attribute.value);
      }
      for (const child of node.childNodes) {
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) element.appendChild(rendered);
      }
      return element;
    }
    if (presentation.preformatted.has(tag)) {
      const element = documentRef.createElement('pre');
      element.setAttribute('data-dita-source', tag);
      for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(element, attribute.name, attribute.value);
      /** @param {Node} child @returns {HTMLElement|Text|null} */
      function exactChild(child) {
        if (isText(child)) return authorText(child, documentRef, ctx, true);
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered && isElement(rendered) && isElement(child) && child.localName !== 'image' && child.localName !== 'fn' && !(child.localName === 'xref' && child.getAttribute('type') === 'fn')) {
          rendered.replaceChildren(...Array.from(child.childNodes).map(exactChild).filter(node => node !== null));
        }
        return rendered;
      }
      for (const child of node.childNodes) { const rendered = exactChild(child); if (rendered) element.appendChild(rendered); }
      return element;
    }
    if (tag === 'image') {
      const element = documentRef.createElement('img');
      const href = node.getAttribute('href') || '';
      element.src = '/api/asset?path=' + encodeURIComponent(resolveAssetPath(href, ctx));
      const presentation = assetCore.imagePresentation(node);
      element.alt = presentation.alt;
      const dimensions = /** @type {const} */ (['width', 'height']).filter(name => presentation[name]).map(name => name + ':' + presentation[name] + ';').join('');
      if (dimensions) element.setAttribute('style', dimensions);
      element.setAttribute('data-dita-source', 'image');
      element.setAttribute('data-dita-original', serializeXmlNode(node));
      element.setAttribute('data-dita-href', href);
      for (const attribute of Array.from(node.attributes || [])) {
        if (!['href', 'alt'].includes(attribute.name)) setAuthorAttribute(element, attribute.name, attribute.value);
      }
      return element;
    }
    if (tag === 'table') {
      const wrapper = documentRef.createElement('div');
      wrapper.setAttribute('data-dita-source', 'table');
      // The serializer reconstructs direct rows from the editable cells. Keep
      // the surrounding CALS metadata without duplicating every cell's XML.
      const group = elementChildren(node).find(child => child.localName === 'tgroup');
      const sections = new Set(group ? elementChildren(group).filter(child => ['thead', 'tbody'].includes(child.localName)) : []);
      wrapper.setAttribute('data-dita-original', serializeXmlNode(node, child =>
        isElement(child) && child.localName === 'row' && !!child.parentNode && sections.has(/** @type {Element} */ (child.parentNode))));
      for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(wrapper, attribute.name, attribute.value);
      const sourceTitle = elementChildren(node).find(child => child.localName === 'title');
      if (sourceTitle) wrapper.appendChild(authorHeading(sourceTitle, documentRef, 'h3', ctx));
      /** @type {{node:Element,section:string}[]} */
      const rows = [];
      /** @param {Element} current */
      const collectRows = (current, section = 'tbody') => {
        for (const child of Array.from(current.childNodes || [])) {
          if (!isElement(child) || child.localName === 'table') continue;
          const nextSection = child.localName === 'thead' || child.localName === 'tbody' ? child.localName : section;
          if (child.localName === 'row') rows.push({ node: child, section: nextSection });
          else collectRows(child, nextSection);
        }
      };
      collectRows(node);
      const htmlTable = documentRef.createElement('table');
      const specs = columnSpecs(node), names = specs.map(spec => spec?.getAttribute('colname'));
      if (specs.length) {
        const colgroup = documentRef.createElement('colgroup');
        for (const width of columnWidths(specs)) {
          const col = documentRef.createElement('col');
          if (col.style) col.style.width = width;
          colgroup.appendChild(col);
        }
        htmlTable.appendChild(colgroup);
      }
      /** @type {Map<string,HTMLTableSectionElement>} */
      const htmlSections = new Map();
      for (const item of rows) {
        const row = item.node;
        const tr = documentRef.createElement('tr');
        tr.ditaSourcePath = sourcePath(row, ctx);
        if (row.attributes.length) tr.setAttribute('data-dita-row-attrs', JSON.stringify(Object.fromEntries(Array.from(row.attributes || []).map(attribute => [attribute.name, attribute.value]))));
        tr.setAttribute('data-dita-section', item.section);
        const outputClass = row.getAttribute('outputclass');
        if (outputClass) tr.setAttribute('data-dita-outputclass', outputClass);
        for (const entry of row.children) {
          const cell = documentRef.createElement(item.section === 'thead' ? 'th' : 'td');
          cell.ditaSourcePath = sourcePath(entry, ctx);
          cell.setAttribute('data-dita-source', 'entry');
          const first = names.indexOf(entry.getAttribute('namest') || ''), last = names.indexOf(entry.getAttribute('nameend') || '');
          if (first >= 0 && last > first) cell.setAttribute('colspan', String(last - first + 1));
          if (/^\d+$/.test(entry.getAttribute('morerows') || '')) cell.setAttribute('rowspan', String(Number(entry.getAttribute('morerows')) + 1));
          if (entry.attributes.length) cell.setAttribute('data-dita-entry-attrs', JSON.stringify(Object.fromEntries(Array.from(entry.attributes || []).map(attribute => [attribute.name, attribute.value]))));
          for (const child of entry.childNodes || []) {
            if (indentation(child)) continue;
            const rendered = isText(child) && child.nodeType === 3
              ? authorText(child, documentRef, ctx, true)
              : renderDitaNode(child, documentRef, ctx);
            if (rendered) cell.appendChild(rendered);
          }
          tr.appendChild(cell);
        }
        let section = htmlSections.get(item.section);
        if (!section) {
          section = documentRef.createElement(item.section === 'thead' ? 'thead' : 'tbody');
          section.ditaSourcePath = sourcePath(row.parentNode && isElement(row.parentNode) ? row.parentNode : null, ctx);
          htmlSections.set(item.section, section);
          htmlTable.appendChild(section);
        }
        section.appendChild(tr);
      }
      wrapper.appendChild(htmlTable);
      return wrapper;
    }
    if (['ul', 'ol', 'sl'].includes(tag)) {
      const element = documentRef.createElement(tag === 'sl' ? 'ul' : tag);
      element.setAttribute('data-dita-source', tag);
      for (const attr of Array.from(node.attributes || [])) setAuthorAttribute(element, attr.name, attr.value);
      for (const child of node.childNodes) {
        if (!isElement(child)) continue;
        if (['li', 'sli'].includes(child.localName)) {
          const item = documentRef.createElement('li');
          item.ditaSourcePath = sourcePath(child, ctx);
          item.setAttribute('data-dita-source', child.localName === 'sli' ? 'sli' : 'li');
          for (const attr of Array.from(child.attributes || [])) setAuthorAttribute(item, attr.name, attr.value);
          for (const nested of child.childNodes) {
            const rendered = renderDitaNode(nested, documentRef, ctx);
            if (rendered) item.appendChild(rendered);
          }
          element.appendChild(item);
        } else {
          const rendered = renderDitaNode(child, documentRef, ctx);
          if (rendered) element.appendChild(rendered);
        }
      }
      return element;
    }
    if (['p', 'example', 'fig', 'section'].includes(tag)) {
      const element = documentRef.createElement(tag === 'p' ? 'p' : 'div');
      for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(element, attribute.name, attribute.value);
      element.setAttribute('data-dita-source', tag);
      for (const child of node.childNodes) {
        if (isElement(child) && child.localName === 'title') {
          // Author presents container titles as real headings. Keeping the
          // heading in the visual tree also lets the source serializer map it
          // back to the original DITA <title> without forcing source editing.
          if (tag !== 'p') {
            element.appendChild(authorHeading(child, documentRef, 'h3', ctx));
          }
          continue;
        }
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) element.appendChild(rendered);
      }
      return element;
    }
    if (tag === 'xref' && node.getAttribute('type') === 'fn') return renderFootnoteMarker(node, documentRef, false, ctx);
    if (tag === 'xref' || ['ph', 'b', 'i', 'u', 'codeph', 'keyword', 'term', 'cite'].includes(tag)) {
      const element = documentRef.createElement(tag === 'xref' ? 'a' : 'span');
      element.setAttribute('data-dita-source', tag);
      for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(element, attribute.name, attribute.value);
      for (const child of node.childNodes) {
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) element.appendChild(rendered);
      }
      return element;
    }
    // Preserve DITA elements that do not have a dedicated Author renderer yet.
    // They remain editable as a neutral block/inline surface and carry their
    // original element name in data-dita-source, so visual round-tripping does
    // not silently delete task steps, definition lists, foreign content, etc.
    if (tag === 'dl') {
      const el = documentRef.createElement('dl');
      el.setAttribute('data-dita-source', 'dl');
      for (const child of node.childNodes) {
        if (!isElement(child)) continue;
        if (child.localName === 'dlentry') {
          for (const entry of child.childNodes) {
            if (!isElement(entry)) continue;
            if (entry.localName === 'dt') {
              const dt = documentRef.createElement('dt');
              dt.ditaSourcePath = sourcePath(entry, ctx);
              for (const attr of Array.from(entry.attributes || [])) setAuthorAttribute(dt, attr.name, attr.value);
              dt.setAttribute('data-dita-source', 'dt');
              for (const child of entry.childNodes) { const rendered = renderDitaNode(child, documentRef, ctx); if (rendered) dt.appendChild(rendered); }
              el.appendChild(dt);
            } else if (entry.localName === 'dd') {
              const dd = documentRef.createElement('dd');
              dd.ditaSourcePath = sourcePath(entry, ctx);
              for (const attr of Array.from(entry.attributes || [])) setAuthorAttribute(dd, attr.name, attr.value);
              dd.setAttribute('data-dita-source', 'dd');
              for (const dc of entry.childNodes) {
                const r = renderDitaNode(dc, documentRef, ctx);
                if (r) dd.appendChild(r);
              }
              el.appendChild(dd);
            }
          }
        }
      }
      return el;
    }
    if (tag === 'fn') {
      return renderFootnoteMarker(node, documentRef, !node.hasAttribute('id'), ctx);
    }
    if (tag === 'filepath') {
      const el = documentRef.createElement('code');
      el.setAttribute('data-dita-source', tag);
      for (const attr of Array.from(node.attributes || [])) setAuthorAttribute(el, attr.name, attr.value);
      el.className = 'filepath';
      el.textContent = node.textContent;
      return el;
    }
    if (tag === 'ins') {
      const el = documentRef.createElement('span');
      el.className = 'oxy-insert';
      if (node.hasAttribute('data-oxy-index')) el.setAttribute('data-oxy-index', node.getAttribute('data-oxy-index') || '');
      if (node.hasAttribute('data-author')) el.title = '插入 — ' + node.getAttribute('data-author');
      for (const child of node.childNodes) {
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) el.appendChild(rendered);
      }
      return el;
    }
    if (tag === 'del') {
      const el = documentRef.createElement('span');
      el.className = 'oxy-delete';
      el.textContent = node.textContent;
      if (node.hasAttribute('data-oxy-index')) el.setAttribute('data-oxy-index', node.getAttribute('data-oxy-index') || '');
      if (node.hasAttribute('data-author')) el.title = '删除 — ' + node.getAttribute('data-author');
      return el;
    }
    if (tag === 'span' && (node.getAttribute('class') || '').includes('oxy-comment')) {
      const el = documentRef.createElement('span');
      el.className = 'oxy-comment';
      const comment = node.getAttribute('data-comment');
      const author = node.getAttribute('data-author');
      if (node.hasAttribute('data-oxy-index')) el.setAttribute('data-oxy-index', node.getAttribute('data-oxy-index') || '');
      if (comment) el.title = (author ? author + '：' : '') + comment;
      for (const child of node.childNodes) {
        const rendered = renderDitaNode(child, documentRef, ctx);
        if (rendered) el.appendChild(rendered);
      }
      return el;
    }
    const inline = new Set(['cmd', 'info', 'term', 'dt', 'dd', 'keyword', 'q', 'sub', 'sup', 'u', 'varname', 'parmname', 'tm', 'menucascade', 'uicontrol', 'state', 'boolean', 'cmdname', 'userinput', 'systemoutput', 'msgph', 'option', 'apiname']);
    /** @type {Record<string,string>} */
    const semantic = { parml: 'dl', pt: 'dt', pd: 'dd', sub: 'sub', sup: 'sup', q: 'q', tt: 'code' };
    const element = documentRef.createElement(semantic[tag] || (inline.has(tag) ? 'span' : 'div'));
    element.setAttribute('data-dita-source', tag);
    for (const attribute of Array.from(node.attributes || [])) setAuthorAttribute(element, attribute.name, attribute.value);
    for (const child of node.childNodes) {
      if (isElement(child) && child.localName === 'title') {
        element.appendChild(authorHeading(child, documentRef, 'h3', ctx));
        continue;
      }
      const rendered = renderDitaNode(child, documentRef, ctx);
      if (rendered) element.appendChild(rendered);
    }
    return element;
  }



  /** @param {Element} node */
  const originalInertAttributes = node => inertAttributes.get(node);
  const api = { createAuthorTopic, renderDitaNode, originalInertAttributes };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAuthorRenderer = api;
})(typeof window === 'undefined' ? globalThis : window);
