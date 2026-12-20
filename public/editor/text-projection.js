// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('../data-contracts').XmlSourceToken} XmlSourceToken */
  /** @typedef {import('../data-contracts').XmlSourceElement} XmlSourceElement */
  /** @typedef {import('../data-contracts').XmlSourceRange} SourceRange */
  /** @typedef {SourceRange & {value: string}} TextUnit */
  /** @typedef {SourceRange & {node: Text, units: TextUnit[]}} ProjectedText */
  /** @typedef {SourceRange & {name: string, node: HTMLElement | undefined, parent: ProjectedElement | null}} ProjectedElement */
  /** @typedef {{from: number, to: number}} TextRange */
  /** @typedef {{token: ProjectedText, range: TextRange}} VisibleChange */
  const xml = typeof module !== 'undefined' ? require('../xml-source') : root.DitaXmlSource;
  /** @type {Readonly<Partial<Record<string, string>>>} */
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

  // Raw XML offsets and visible offsets differ for entities, CDATA, CRLF and
  // collapsed prose whitespace. Each displayed UTF-16 unit keeps its source
  // interval; a partial entity change therefore highlights the whole glyph.
  /** @param {string} source @param {XmlSourceToken} token @param {Text} text */
  function textUnits(source, token, text) {
    const start = token.start + (token.kind === 'cdata' ? 9 : 0);
    const end = token.end - (token.kind === 'cdata' ? 3 : 0);
    const raw = source.slice(start, end);
    /** @type {TextUnit[]} */
    const units = [];
    const expression = token.kind === 'cdata' ? /\r\n|[\s\S]/g : /&(?:#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);|\r\n|[\s\S]/gi;
    for (const match of raw.matchAll(expression)) {
      const value = match[0];
      const entity = value[0] === '&' && value.endsWith(';') ? value.slice(1, -1) : '';
      const decoded = entity ? entities[entity] ?? String.fromCodePoint(entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))) : value.replace(/\r\n?/g, '\n');
      const offset = start + /** @type {number} */ (match.index);
      for (let i = 0; i < decoded.length; i++) units.push({ value: decoded[i], start: offset, end: offset + value.length });
    }
    if (units.map(unit => unit.value).join('') === text.data) return units;
    /** @type {TextUnit[]} */
    const collapsed = [];
    for (const unit of units) {
      if (/\s/.test(unit.value)) {
        const previous = collapsed.at(-1);
        if (previous?.value === ' ') previous.end = unit.end;
        else collapsed.push({ ...unit, value: ' ' });
      } else collapsed.push(unit);
    }
    return collapsed.map(unit => unit.value).join('') === text.data ? collapsed : [];
  }

  /** @param {string} source @param {HTMLElement} surface */
  function projection(source, surface) {
    const tree = xml.inspectSource(source);
    /** @type {ProjectedElement[]} */
    const elements = [];
    /** @type {ProjectedText[]} */
    const texts = [];
    const projected = /** @type {NodeListOf<HTMLElement>} */ (surface.querySelectorAll('*'));
    const nodes = new Map(Array.from(projected, node => [node.ditaSourcePath, node]));
    /** @type {Map<string, Text>} */
    const textNodes = new Map();
    const walker = surface.ownerDocument.createTreeWalker(surface, 4);
    while (walker.nextNode()) {
      const node = /** @type {Text} */ (walker.currentNode);
      if (node.ditaSourceTextPath !== undefined) textNodes.set(node.ditaSourceTextPath, node);
    }
    /** @param {XmlSourceElement} item @param {string} path @param {ProjectedElement | null} parent */
    function visit(item, path, parent) {
      const element = { name: item.name, start: item.start, end: item.close?.end ?? item.end, node: nodes.get(path), parent };
      elements.push(element);
      let childIndex = 0, textIndex = 0;
      for (const child of item.children) {
        if (child.kind === 'element') visit(child, path ? path + '/' + childIndex++ : String(childIndex++), element);
        else if (child.kind === 'text' || child.kind === 'cdata') {
          const node = textNodes.get(path + ':' + textIndex++);
          if (!node) continue;
          const units = textUnits(source, child, node);
          if (units.length) texts.push({ start: child.start, end: child.end, node, units });
        }
      }
    }
    visit(tree, '', null);
    return { elements, texts };
  }

  /** @param {ProjectedText} token @param {number} start @param {number} end */
  function visibleRange(token, start, end) {
    const from = token.units.findIndex(unit => unit.end > start);
    if (from < 0 || token.units[from].start >= end) return null;
    let to = from + 1;
    while (to < token.units.length && token.units[to].start < end) to++;
    return { from, to };
  }

  /** @param {ProjectedText[]} tokens @param {number} start @param {number} end @returns {VisibleChange[]} */
  function changesInRange(tokens, start, end) {
    return tokens.flatMap(token => {
      if (token.start >= end || token.end <= start) return [];
      const range = visibleRange(token, start, end);
      return range ? [{ token, range }] : [];
    });
  }

  // Restrict the DOM walk to the chosen block. Text identity is the path of
  // its XML parent plus its index among sibling text and CDATA tokens.
  /** @param {string} source @param {HTMLElement} block @param {Range} range */
  function sourceRange(source, block, range) {
    if (range.collapsed || !(range.startContainer instanceof Text) || !(range.endContainer instanceof Text)) return null;
    const { texts } = projection(source, block);
    const first = texts.find(item => item.node === range.startContainer);
    const last = texts.find(item => item.node === range.endContainer);
    const start = first?.units[range.startOffset]?.start, end = last?.units[range.endOffset - 1]?.end;
    if (start === undefined || end === undefined || start >= end) return null;
    // A single XML entity can represent both halves of a surrogate pair.
    if ((first?.units[range.startOffset - 1]?.end ?? start) > start || (last?.units[range.endOffset]?.start ?? end) < end) return null;
    return { start, end };
  }

  /** @param {string} source @param {HTMLElement} block @param {SourceRange} span */
  function domRange(source, block, span) {
    const matches = changesInRange(projection(source, block).texts, span.start, span.end);
    if (matches.length !== 1) return null;
    const { token, range: { from, to } } = matches[0];
    if (token.units[from].start !== span.start || token.units[to - 1].end !== span.end) return null;
    const range = block.ownerDocument.createRange();
    range.setStart(token.node, from); range.setEnd(token.node, to);
    return range;
  }

  const api = { projection, changesInRange, sourceRange, domRange };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaTextProjection = api;
})(typeof window === 'undefined' ? globalThis : window);
