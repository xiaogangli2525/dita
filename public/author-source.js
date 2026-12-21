// @ts-check
'use strict';
(function (root) {
  const { parseXml, parseSource, sourceElementAt, serializeXmlNode, isElement, elementChildren, visitElementPaths } = typeof module !== 'undefined' ? require('./xml-dom') : root.DitaXmlDom;
  const { createAuthorTopic, originalInertAttributes } = typeof module !== 'undefined' ? require('./author-renderer') : root.DitaAuthorRenderer;
  const presentation = typeof module !== 'undefined' ? require('./document-presentation') : root.DitaDocumentPresentation;
  const { decode } = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  const BODY_TAGS = presentation.bodies;
  /** @typedef {import('./data-contracts').XmlSourceElement} XmlSourceElement */
  /** @typedef {import('./data-contracts').XmlSourceToken} XmlSourceToken */
  /** @typedef {{start:number, openEnd:number, closeStart:number, end:number, gaps:XmlSourceToken[][], children:SourceRange[]}} SourceRange */
  /** @param {Node} node @returns {node is Text} */
  const isText = node => node.nodeType === 3;
  /** @param {Node} node @returns {node is Text | CDATASection} */
  const isTextOrCdata = node => isText(node) || node.nodeType === 4;
  const bodyNames = new Map([['topic', 'body'], ['concept', 'conbody'], ['reference', 'refbody'], ['task', 'taskbody']]);

  const VISUAL_TO_DITA = new Map(Object.entries({
    h1: 'title', h2: 'title', h3: 'title', h4: 'title', h5: 'title', h6: 'title',
    p: 'p', ol: 'ol', ul: 'ul', li: 'li', pre: 'pre', table: 'table', image: 'image',
    span: 'ph', div: 'p', a: 'xref', strong: 'b', em: 'i'
  }));

  /** @param {Node} node @param {Document} documentRef @returns {Element | Text | null} */
  function visualElementToDita(node, documentRef, preserveAttributes = false) {
    const converted = convertVisualElement(node, documentRef, preserveAttributes);
    if (converted) {
      if (preserveAttributes && isElement(converted) && isElement(node)) {
        // Browser editing may clone an element and retain its serialized metadata.
        // On original nodes, prefer the attributes captured from the source.
        try {
          /** @type {unknown} */
          const inert = originalInertAttributes(node) ?? JSON.parse(node.getAttribute('data-dita-inert-attrs') || '{}');
          if (inert && typeof inert === 'object' && !Array.isArray(inert)) {
            for (const [name, value] of Object.entries(inert)) if (typeof value === 'string') converted.setAttribute(name, value);
          }
        } catch { /* Ignore damaged metadata on visual elements and keep editing. */ }
      }
      converted.ditaSourcePath = node.ditaSourcePath;
      converted.ditaVisualNode = node;
    }
    return converted;
  }

  /** @param {Node} node @param {Document} documentRef @returns {Element | Text | null} */
  function convertVisualElement(node, documentRef, preserveAttributes = false) {
    if (!isElement(node)) return null;
    const sourceTag = node.localName.toLowerCase();
    const ditaTag = VISUAL_TO_DITA.get(sourceTag) || sourceTag;
    const sourceTagAttribute = node.getAttribute?.('data-dita-source');
    if (!sourceTagAttribute && sourceTag === 'br') return documentRef.createTextNode('\n');
    const original = node.getAttribute('data-dita-original');
    if ((sourceTagAttribute === 'fn' || sourceTagAttribute === 'xref' && node.getAttribute('type') === 'fn') && original) {
      return parseXml(original).documentElement;
    }
    if (sourceTagAttribute === 'image' && original) {
      const image = parseXml(original).documentElement;
      const alt = Array.from(image.children).find(child => child.localName === 'alt');
      for (const attr of Array.from(node.attributes)) {
        if (attr.name === 'data-dita-href') image.setAttribute('href', attr.value);
        else if (attr.name === 'alt') { if (alt) { if (alt.textContent !== attr.value) alt.textContent = attr.value; } else if (image.hasAttribute('alt') || attr.value) image.setAttribute('alt', attr.value); }
        else if (!['src', 'class', 'style', 'contenteditable'].includes(attr.name) && !attr.name.startsWith('data-')) image.setAttribute(attr.name, attr.value);
      }
      return image;
    }
    if (sourceTagAttribute === 'table' && sourceTag === 'div') {
      let table = null;
      if (original) {
        try { table = parseXml(original).documentElement; } catch { table = null; }
      }
      if (!table) table = documentRef.createElement('table');
      for (const attribute of Array.from(node.attributes || [])) {
        if (!['class', 'style', 'contenteditable'].includes(attribute.name) && !attribute.name.startsWith('data-')) table.setAttribute(attribute.name, attribute.value);
      }
      const htmlTable = Array.from(node.children || []).find(child => child.localName === 'table');
      if (htmlTable) {
        // Each nested table serializes its own rows recursively.
        const rows = elementChildren(htmlTable).flatMap(group =>
          group.localName === 'tr' ? [group] : elementChildren(group).filter(child => child.localName === 'tr'));
        let tgroup = elementChildren(table).find(child => child.localName === 'tgroup');
        if (!tgroup) {
          tgroup = documentRef.createElement('tgroup');
          tgroup.setAttribute('cols', String(rows.reduce((max, row) => Math.max(max, row.children.length), 0) || 1));
          table.appendChild(tgroup);
        }
        /** @type {Map<string, Element>} */
        const sections = new Map();
        for (const child of elementChildren(tgroup)) {
          if (child.localName === 'thead' || child.localName === 'tbody') {
            sections.set(child.localName, child);
            for (const row of elementChildren(child)) {
              if (row.localName === 'row') child.removeChild(row);
            }
          }
        }
        for (const htmlRow of rows) {
          const sectionName = htmlRow.getAttribute('data-dita-section') === 'thead' || Array.from(htmlRow.children).some(cell => cell.localName === 'th') ? 'thead' : 'tbody';
          let section = sections.get(sectionName);
          if (!section) {
            section = documentRef.createElement(sectionName);
            tgroup.appendChild(section);
            sections.set(sectionName, section);
          }
          const row = documentRef.createElement('row');
          row.ditaSourcePath = htmlRow.ditaSourcePath;
          row.ditaVisualNode = htmlRow;
          try {
            const attrs = JSON.parse(htmlRow.getAttribute('data-dita-row-attrs') || '{}');
            for (const [name, value] of Object.entries(attrs)) row.setAttribute(name, value);
          } catch { /* Keep editing if visual metadata is malformed. */ }
          for (const htmlCell of Array.from(htmlRow.children)) {
            const entry = documentRef.createElement('entry');
            entry.ditaSourcePath = htmlCell.ditaSourcePath;
            entry.ditaVisualNode = htmlCell;
            try {
              const attrs = JSON.parse(htmlCell.getAttribute('data-dita-entry-attrs') || '{}');
              for (const [name, value] of Object.entries(attrs)) entry.setAttribute(name, value);
            } catch { /* Ignore malformed visual metadata and keep cell text. */ }
            for (const child of htmlCell.childNodes || []) {
              if (isText(child)) entry.appendChild(documentRef.createTextNode(child.data));
              else {
                const converted = visualElementToDita(child, documentRef, true);
                if (converted) entry.appendChild(converted);
              }
            }
            row.appendChild(entry);
          }
          section.appendChild(row);
        }
      }
      const visualTitle = Array.from(node.children || []).find(child => child.localName === 'h3');
      if (visualTitle) {
        const title = elementChildren(table).find(child => child.localName === 'title');
        const converted = visualElementToDita(visualTitle, documentRef, true);
        if (converted) {
          if (title) title.replaceWith(converted); else table.insertBefore(converted, table.firstChild);
        }
      }
      return table;
    }
    const element = documentRef.createElement(sourceTagAttribute || ditaTag);
    if (preserveAttributes) {
      for (const attribute of Array.from(node.attributes || [])) {
        const name = attribute.name.toLowerCase();
        if (name === 'data-dita-href' && sourceTagAttribute === 'image') {
          element.setAttribute('href', attribute.value);
          continue;
        }
        if (name === 'src' && sourceTagAttribute === 'image') continue;
        if (!['class', 'style', 'contenteditable'].includes(name) && !name.startsWith('data-dita-')) element.setAttribute(attribute.name, attribute.value);
      }

    }
    // Strip only the presentation wrapper created for AT command headings.
    // Keep its text and any inline formatting the writer applies inside it.
    let splitTitle = false;
    /** @param {Node} child */
    function appendChild(child) {
      if (isText(child)) {
        element.appendChild(documentRef.createTextNode(child.data));
        return;
      }
      if (sourceTag === 'h2' && isElement(child) && child.hasAttribute('data-dita-title-command')) {
        splitTitle = true;
        for (const part of child.childNodes) appendChild(part);
        return;
      }
      const converted = visualElementToDita(child, documentRef, true);
      if (converted) element.appendChild(converted);
    }
    for (const child of node.childNodes) appendChild(child);
    if (splitTitle) element.normalize();
    return element;
  }

  /** @param {Element} root @param {Element} visualContainer @param {Document} document */
  function updateDitaBody(root, visualContainer, document) {
    const sourceBody = BODY_TAGS.has(root.localName)
      ? root
      : elementChildren(root).find(node => BODY_TAGS.has(node.localName));
    const bodyName = bodyNames.get(root.localName);
    // Every child is rebuilt from the visual surface below. Copy only the
    // container and its attributes, even for a many-thousand-cell body.
    const bodyClone = sourceBody ? /** @type {Element} */ (sourceBody.cloneNode(false)) : bodyName && document.createElement(bodyName);
    if (!bodyClone) throw new Error(`No DITA body found in <${root.localName}>`);
    const sourceTitle = elementChildren(root).find(node => node.localName === 'title');
    const visualTitle = elementChildren(visualContainer).find(node => node.localName === 'h2');
    const bodyContent = elementChildren(visualContainer).find(node => node.localName === 'div' && node.hasAttribute('data-dita-body'));
    const sourceSummary = elementChildren(root).find(node => node.localName === 'shortdesc');
    const summaries = elementChildren(visualContainer).filter(node => node.getAttribute?.('data-dita-source') === 'shortdesc');
    if (summaries.length > 1) throw new Error('摘要不能拆成多个摘要，请在正文中添加段落');
    if (!visualTitle || !bodyContent) throw new Error('Visual editor is missing its editable title or body');
    if (elementChildren(visualContainer).filter(node => node.localName === 'h2').length !== 1) throw new Error('标题不能拆成多行，请撤销此操作后继续编辑');

    const titleElement = visualElementToDita(visualTitle, document, true);
    if (!titleElement) throw new Error('Visual editor has an invalid title');
    if (sourceTitle) sourceTitle.replaceWith(titleElement);
    else root.insertBefore(titleElement, root.firstChild);
    if (summaries.length) {
      const summary = visualElementToDita(summaries[0], document, true);
      if (!summary) throw new Error('Visual editor has an invalid summary');
      if (sourceSummary) sourceSummary.replaceWith(summary);
      else root.insertBefore(summary, titleElement.nextSibling);
    } else sourceSummary?.remove();

    const newContent = [];
    for (const node of bodyContent.childNodes) {
      if (isElement(node) && node.hasAttribute('data-dita-placeholder') && !node.textContent?.trim() && !node.querySelector('img,.fn-ref') && bodyContent.children.length === 1) continue;
      if (isText(node) && node.data.trim()) {
        const paragraph = document.createElement('p');
        paragraph.appendChild(document.createTextNode(node.data));
        paragraph.ditaSourcePath = node.ditaSourcePath;
        paragraph.ditaVisualNode = node;
        newContent.push(paragraph);
        continue;
      }
      const converted = visualElementToDita(node, document, true);
      if (converted) newContent.push(converted);
    }
    bodyClone.replaceChildren(...newContent);
    if (!sourceBody) {
      if (newContent.length) root.insertBefore(bodyClone, elementChildren(root).find(node => node.localName === 'related-links' || ['topic', 'concept', 'task', 'reference'].includes(node.localName)) || null);
    } else if (sourceBody !== root) sourceBody.replaceWith(bodyClone);
    else root.replaceChildren(...Array.from(root.childNodes).filter(node => node !== sourceBody), bodyClone);
    return root;
  }

  // Adapt the canonical XML source tree to the patcher's element ranges.
  /** @param {XmlSourceElement} node @returns {SourceRange} */
  function sourceRanges(node) {
    /** @type {XmlSourceToken[][]} */
    const gaps = [[]];
    for (const child of node.children) {
      if (child.kind === 'element') gaps.push([]);
      else gaps[gaps.length - 1].push(child);
    }
    return { start: node.start, openEnd: node.end, closeStart: node.close?.start ?? node.end,
      end: node.close?.end ?? node.end, gaps,
      children: node.children.filter(child => child.kind === 'element').map(sourceRanges) };
  }

  /** @param {Node} node */
  function authorSignature(node) {
    /** @param {Node} current @returns {unknown} */
    function parts(current, preserveSpace = false) {
      if (isTextOrCdata(current)) return preserveSpace || current.data.trim() ? current.data.replace(/\r\n?/g, '\n') : null;
      if (!isElement(current)) return null;
      const attrs = Array.from(current.attributes || []).map(attr => [attr.name, attr.value]).sort();
      const exact = preserveSpace || presentation.preformatted.has(current.localName) || current.getAttribute('xml:space') === 'preserve';
      return [current.localName, attrs, Array.from(current.childNodes).map(child => parts(child, exact)).filter(child => child !== null)];
    }
    return JSON.stringify(parts(node));
  }

  /** @param {Element} node */
  function textGaps(node) {
    const gaps = [''];
    for (const child of node.childNodes) {
      if (child.nodeType === 1) gaps.push('');
      else if (isTextOrCdata(child)) gaps[gaps.length - 1] += child.data;
    }
    return gaps;
  }

  // A full serialization verifies just one interval. A freshly mounted surface
  // also has stable source paths until its first structural or mixed edit.
  /** @typedef {{text:Text, start:number, end:number}} Leaf */
  /** @type {WeakMap<Element, (source:string | undefined) => string | undefined>} */
  const continuations = new WeakMap();
  /** @param {Text} text */
  const plain = text => text.data.trim() !== '' && !/[^\S ]| {2}/u.test(text.data) && !/[\uD800-\uDFFF]/u.test(text.data);

  // Match the rendered identity and the verbatim pre-edit text. Never infer
  // a location by searching for the value (tables often repeat the same text).
  /** @param {string} source @param {Text} text @param {string|null} before @returns {Leaf|undefined} */
  function initialLeaf(source, text, before) {
    const block = text.parentElement, path = block?.ditaSourcePath;
    if (!block || !path || text.ditaSourceTextPath !== path + ':0' || block.childNodes.length !== 1 ||
        !block.closest('[data-dita-body]') || !block.matches('p[data-dita-source="p"],td[data-dita-source="entry"],th[data-dita-source="entry"]')) return;
    const node = sourceElementAt(source, path);
    if (!node) return;
    const token = node.children[0];
    if (node.name !== block.dataset.ditaSource || node.children.length !== 1 || token?.kind !== 'text' ||
        source.slice(token.start, token.end) !== before) return;
    return { text, start: token.start, end: token.end };
  }

  /** @param {MutationRecord} record */
  function presentationOnly(record) {
    const node = record.target;
    // CSS classes such as author-selected never enter serialized DITA.
    if (record.type === 'attributes' && record.attributeName === 'class') return true;
    if (!isElement(node) || !node.matches('.fn-ref[data-dita-original]')) return false;
    if (record.type === 'attributes') return ['aria-label', 'data-fn-number', 'title'].includes(record.attributeName || '');
    return record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(isText);
  }

  // A fresh render has no known edit yet. Observe it from mount time so the
  // first input is eligible only if no other source-affecting change occurred.
  /** @param {Element} surface @param {string} source @param {Leaf} [leaf] */
  function watchLeaf(surface, source, leaf) {
    continuations.get(surface)?.(undefined);
    if (typeof MutationObserver === 'undefined' || (leaf && (!surface.isConnected || !surface.contains(leaf.text)))) return;
    const mounted = !leaf;
    /** @type {Text|undefined} */
    let pending;
    /** @type {string|null} */
    let before = null;
    function discard() {
      observer.disconnect();
      continuations.delete(surface);
    }
    /** @param {MutationRecord[]} records */
    function observe(records) {
      for (const record of records) {
        if ((record.target === surface && record.type === 'attributes') || presentationOnly(record)) continue;
        if (record.type !== 'characterData' || !isText(record.target)) return discard();
        if ((pending && record.target !== pending) || (!mounted && record.target !== leaf?.text)) return discard();
        if (!pending) { pending = record.target; before = record.oldValue; }
      }
    }
    const observer = new MutationObserver(observe);
    observer.observe(surface, { attributes: true, characterData: true, characterDataOldValue: mounted, childList: true, subtree: true });
    continuations.set(surface, current => {
      observe(observer.takeRecords());
      const text = pending || leaf?.text;
      if (!continuations.has(surface) || current !== source || !text || !surface.contains(text) || !plain(text)) { discard(); return; }
      // Earlier replacements can shift every later offset. Resolve a new cell
      // against the latest XML and require the exact pre-edit value at its path.
      if (leaf?.text !== text) leaf = initialLeaf(source, text, before);
      if (!leaf) { discard(); return; }
      const escaped = serializeXmlNode(text);
      source = current.slice(0, leaf.start) + escaped + current.slice(leaf.end);
      leaf.end = leaf.start + escaped.length;
      pending = undefined;
      before = null;
      return source;
    });
  }

  /** @param {Element} root @param {Element} original @param {Element} projected @param {SourceRange} range
   * @param {string} source @param {boolean} tracking @param {Element} surface */
  function serializeAuthorEdits(root, original, projected, range, source, tracking, surface) {
    /** @type {Leaf[]} */
    const leaves = [];
    /** @type {Map<string, Element>} */
    const originalByPath = new Map();
    /** @type {WeakMap<Element, string>} */
    const originalPaths = new WeakMap();
    /** @type {Map<string, Element>} */
    const projectedByPath = new Map();
    visitElementPaths(original, (node, path) => {
      originalByPath.set(path, node);
      originalPaths.set(node, path);
    });
    visitElementPaths(projected, (node, path) => projectedByPath.set(node.ditaSourcePath ?? path, node));
    /** @param {Element} node */
    function projectionOf(node) {
      const path = originalPaths.get(node);
      return path === undefined ? node : projectedByPath.get(path) || node;
    }
    /** @param {string} text */
    const normalizeText = text => text.replace(/\r\n?/g, '\n');
    /** @param {string} text */
    const escapeText = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const newline = source.includes('\r\n') ? '\r\n' : '\n';

    /** @param {string} gap @param {string} next @param {string} previous @param {readonly XmlSourceToken[]} tokens @param {number} start */
    function patchGap(gap, next, previous, tokens, start) {
      /** @param {string} text */
      const escaped = text => escapeText(text).replace(/\r?\n/g, newline);
      const trivia = tokens.filter(token => token.kind === 'pi' || token.kind === 'comment');
      if (!trivia.length) return escaped(next);
      // Keep annotations outside the minimal changed range at their source offsets.
      if (tokens.some(token => token.kind === 'cdata')) throw new Error('文字同时包含 CDATA 和批注标记，请使用源码修改');
      let chars = [];
      for (const token of tokens.filter(token => token.kind === 'text')) {
        for (let offset = token.start; offset < token.end;) {
          const begin = offset;
          let text;
          if (source[offset] === '&') {
            const semicolon = source.indexOf(';', offset + 1);
            if (semicolon === -1 || semicolon >= token.end) throw new Error('批注附近的 XML 实体不完整，请在源码中修正');
            offset = semicolon + 1;
            text = decode(source.slice(begin, offset));
          } else {
            text = String.fromCodePoint(/** @type {number} */ (source.codePointAt(offset))); offset += text.length;
            if (text === '\r') { if (source[offset] === '\n') offset++; text = '\n'; }
          }
          chars.push({ text, start: begin, end: offset });
        }
      }
      if (chars.map(char => char.text).join('') !== normalizeText(previous)) {
        // Prose rendering collapses whitespace in each source text node. A
        // browser also inserts NBSP while typing a trailing space. Keep the
        // original source ranges when mapping that visible space back to XML.
        // Exact code whitespace takes the matching fast path above.
        const projected = [];
        for (const char of chars) {
          if (/^\s$/.test(char.text)) {
            const last = projected.at(-1);
            if (last?.text === ' ' && last.end === char.start) last.end = char.end;
            else projected.push({ ...char, text: ' ' });
          } else projected.push({ ...char });
        }
        if (projected.map(char => char.text).join('') !== normalizeText(previous)) throw new Error('批注文本的空白结构较复杂，请使用源码修改');
        chars = projected;
      }
      const changed = Array.from(normalizeText(next));
      let first = 0, tail = 0;
      while (first < chars.length && first < changed.length && chars[first].text === changed[first]) first++;
      while (tail < chars.length - first && tail < changed.length - first && chars[chars.length - 1 - tail].text === changed[changed.length - 1 - tail]) tail++;
      const insertion = first === chars.length ? start + gap.length : first === 0 ? start : chars[first].start;
      const begin = first === chars.length - tail ? insertion : chars[first].start;
      const end = first === chars.length - tail ? begin : chars[chars.length - tail - 1].end;
      const covered = trivia.filter(token => token.start < end && token.end > begin);
      /** @param {XmlSourceToken} token */
      const raw = token => source.slice(token.start, token.end);
      if (covered.some(token => token.kind !== 'comment' && !/^<\?oxy_comment_(?:start|end)(?:\s|\?)/.test(raw(token)) &&
          !(tracking && /^<\?oxy_(?:insert_(?:start|end)|delete)(?:\s|\?)/.test(raw(token))))) {
        throw new Error('修改跨过批注或修订标记，请分段修改或使用源码');
      }
      // Preserve crossed markers in source order. For tracked edits the
      // tracking engine still verifies and rebuilds eligible revision records.
      return source.slice(start, begin) + escaped(changed.slice(first, changed.length - tail).join('')) +
        covered.map(raw).join('') + source.slice(end, start + gap.length);
    }

    /** @param {Element} node @param {Element | undefined} oldNode @param {SourceRange | undefined} span @returns {string} */
    function serialize(node, oldNode, span) {
      if (!oldNode || !span) return serializeXmlNode(node).replace(/\r?\n/g, newline);
      const oldProjection = projectionOf(oldNode);
      if (authorSignature(node) === authorSignature(oldProjection)) return source.slice(span.start, span.end);
      const visual = node.ditaVisualNode;
      if (!tracking && visual?.parentElement?.closest('[data-dita-body]') && (node.localName === 'p' || node.localName === 'entry') &&
          oldNode.localName === node.localName &&
          visual?.childNodes.length === 1 && visual.firstChild && isText(visual.firstChild) &&
          plain(visual.firstChild) && span.gaps.length === 1 && span.gaps[0].length === 1 &&
          span.gaps[0][0].kind === 'text' && oldNode.textContent !== visual.firstChild.data) {
        leaves.push({ text: visual.firstChild, start: span.openEnd, end: span.closeStart });
      }
      const newChildren = elementChildren(node);
      const oldChildren = elementChildren(oldNode);
      const oldIndexes = new Map(oldChildren.map((child, index) => [child, index]));
      const oldGaps = [];
      let cursor = span.openEnd;
      for (const childSpan of span.children) {
        oldGaps.push(source.slice(cursor, childSpan.start));
        cursor = childSpan.end;
      }
      oldGaps.push(source.slice(cursor, span.closeStart));
      const newGaps = textGaps(node);
      const projectionGaps = textGaps(oldProjection);
      /** @type {Set<Element>} */
      const used = new Set();
      const matches = newChildren.map(() => -1);
      // Reserve identities before matching new elements. Otherwise an inserted
      // paragraph could consume the source span belonging to the next paragraph.
      /** @param {(child:Element) => Element | undefined} find */
      const matchPass = find => newChildren.forEach((child, index) => {
        if (matches[index] >= 0) return;
        const match = find(child);
        if (!match) return;
        const oldIndex = oldIndexes.get(match);
        if (oldIndex !== undefined && !used.has(match)) {
          used.add(match);
          matches[index] = oldIndex;
        }
      });
      matchPass(child => child.ditaSourcePath === undefined ? undefined : originalByPath.get(child.ditaSourcePath));
      matchPass(child => {
        const id = child.getAttribute('id');
        if (id) return oldChildren.find(item => !used.has(item) && item.localName === child.localName && item.getAttribute('id') === id);
      });
      matchPass(child => oldChildren.find(item => !used.has(item) && item.localName === child.localName && authorSignature(child) === authorSignature(projectionOf(item))));
      matchPass(child => oldChildren.find(item => !used.has(item) && item.localName === child.localName));
      // Comments and processing instructions outside deleted elements remain
      // part of the source, even though Author does not expose them as blocks.
      const triviaPattern = /<!--[^]*?-->|<\?[^]*?\?>/g;
      const matchedIndexes = new Set(matches);
      const retainedTrivia = oldGaps.map((gap, index) => {
        if (matchedIndexes.has(index) || index >= oldChildren.length) return '';
        const trivia = gap.match(triviaPattern) || [];
        if (!trivia.length) return '';
        return gap.replace(triviaPattern, '').trim() ? trivia.join('') : gap.replace(/\r?\n[ \t]*$/, '');
      });
      let triviaIndex = 0;
      /** @param {number} limit */
      function takeTriviaBefore(limit) {
        let trivia = '';
        const end = Math.min(limit, retainedTrivia.length);
        while (triviaIndex < end) trivia += retainedTrivia[triviaIndex++];
        return trivia;
      }
      const blockContent = (oldChildren.length > 0 || newChildren.length > 0) && newGaps.every(text => !text.trim()) && projectionGaps.every(text => !text.trim());
      const defaultGap = oldGaps.find(gap => !gap.trim() && /\n/.test(gap)) || '';
      let inner = '';
      for (let index = 0; index < newChildren.length; index++) {
        const oldIndex = matches[index];
        if (oldIndex >= 0) inner += takeTriviaBefore(oldIndex);
        const gap = oldIndex >= 0 ? oldGaps[oldIndex] : defaultGap;
        const oldText = oldIndex >= 0 ? projectionGaps[oldIndex] || '' : '';
        if (blockContent || normalizeText(newGaps[index]) === normalizeText(oldText)) inner += gap;
        else inner += patchGap(gap, newGaps[index], oldText, oldIndex >= 0 ? span.gaps[oldIndex] : [], oldIndex > 0 ? span.children[oldIndex - 1].end : span.openEnd);
        inner += serialize(newChildren[index], oldChildren[oldIndex], span.children[oldIndex]);
      }
      inner += takeTriviaBefore(Infinity);
      const tail = oldGaps[oldGaps.length - 1];
      if (blockContent || normalizeText(newGaps[newGaps.length - 1]) === normalizeText(projectionGaps[projectionGaps.length - 1] || '')) inner += tail;
      else inner += patchGap(tail, newGaps[newGaps.length - 1], projectionGaps[projectionGaps.length - 1] || '', span.gaps[span.gaps.length - 1], span.children.at(-1)?.end ?? span.openEnd);
      /** @param {Element} element */
      const attrs = element => JSON.stringify(Array.from(element.attributes || []).map(attr => [attr.name, attr.value]).sort());
      let open = node.localName === oldNode.localName && attrs(node) === attrs(oldProjection) ? source.slice(span.start, span.openEnd) : serializeXmlNode(node.cloneNode(false));
      if (/\/\s*>$/.test(open)) {
        if (!inner) return open;
        open = open.replace(/\/\s*>$/, '>');
      }
      return open + inner + (node.localName === oldNode.localName && source.slice(span.closeStart, span.end) || `</${node.localName}>`);
    }
    const result = source.slice(0, range.start) + serialize(root, original, range) + source.slice(range.end);
    // The live visual DOM survives typing. Rebase its node identities after
    // deletions/insertions so the next keystroke still patches the right node.
    visitElementPaths(root, (node, path) => {
      if (node.ditaVisualNode) node.ditaVisualNode.ditaSourcePath = path;
    });
    if (leaves.length === 1) {
      const leaf = leaves[0], escaped = serializeXmlNode(leaf.text);
      if (result === source.slice(0, leaf.start) + escaped + source.slice(leaf.end)) {
        watchLeaf(surface, result, { ...leaf, end: leaf.start + escaped.length });
      }
    }
    return result;
  }

  /** @param {string} source @param {Element} visualEditor @param {boolean} [tracking]
   * @param {(next:string) => void} [onProse] */
  function updateSource(source, visualEditor, tracking = false, onProse) {
    const resume = continuations.get(visualEditor);
    if (resume) {
      const next = resume(tracking ? undefined : source);
      if (next !== undefined) { onProse?.(next); return next; }
    }
    const { document: doc, tree } = parseSource(source);
    const root = /** @type {Element} */ (doc.documentElement.cloneNode(true));
    const projected = /** @type {Element} */ (doc.documentElement.cloneNode(true));
    updateDitaBody(projected, createAuthorTopic(source, doc, false, '', doc), doc);
    updateDitaBody(root, visualEditor, doc);
    return serializeAuthorEdits(root, doc.documentElement, projected, sourceRanges(tree), source, tracking, visualEditor);
  }


  const api = { watchLeaf, VISUAL_TO_DITA, visualElementToDita, updateDitaBody, updateSource };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAuthorSource = api;
})(typeof window === 'undefined' ? globalThis : window);
