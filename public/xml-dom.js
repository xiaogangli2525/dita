// @ts-check
'use strict';
(function (root) {
  const xmlSource = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;

  /** @param {string} text */
  function stripDocType(text) {
    return text.replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?[^>]*>/i, '');
  }

  // Return both representations from one validation pass. Source edits use the
  // validated ranges while rendering uses the DOM; neither re-lexes the XML.
  /** @param {string} text */
  function parseSource(text, Parser = globalThis.DOMParser) {
    const tree = xmlSource.inspectSource(text);
    const document = new Parser().parseFromString(stripDocType(text), 'application/xml');
    const parserError = document.querySelector('parsererror');
    if (parserError) throw new Error((parserError.textContent || 'XML 解析失败').replace(/\s+/g, ' ').trim());
    return { document, tree };
  }
  /** @param {string} text @param {typeof DOMParser} [Parser] */
  function parseXml(text, Parser) { return parseSource(text, Parser).document; }

  /** @param {string} source @param {string} path */
  function sourceElementAt(source, path) {
    let node = xmlSource.inspectSource(source);
    for (const index of path ? path.split('/') : []) {
      node = node.children.filter(child => child.kind === 'element')[Number(index)];
      if (!node) return;
    }
    return node;
  }

  /** @param {Node} node @param {(node:Node)=>boolean} [omit] @returns {string} */
  function serializeXmlNode(node, omit) {
    if (omit?.(node)) return '';
    if (node.nodeType === 3) return /** @type {Text} */ (node).data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (node.nodeType === 4) return '<![CDATA[' + /** @type {CDATASection} */ (node).data + ']]>';
    if (node.nodeType === 8) return '<!--' + /** @type {Comment} */ (node).data + '-->';
    if (node.nodeType === 7) {
      const pi = /** @type {ProcessingInstruction} */ (node);
      return '<?' + pi.target + ' ' + pi.data + '?>';
    }
    if (!isElement(node)) throw Error('无法序列化此 XML 节点');
    const attributes = Array.from(node.attributes || []).map(attribute => ` ${attribute.name}="${String(attribute.value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`).join('');
    if (!node.childNodes.length) return `<${node.localName}${attributes}/>`;
    return `<${node.localName}${attributes}>${Array.from(node.childNodes, child => serializeXmlNode(child, omit)).join('')}</${node.localName}>`;
  }

  /** @overload @param {Element} node @param {Document} documentRef @returns {Element} */
  /** @overload @param {Node} node @param {Document} documentRef @returns {Element | Text | null} */
  /** @param {Node} node @param {Document} documentRef @returns {Element | Text | null} */
  function cloneDitaNode(node, documentRef) {
    if (node.nodeType === 3) return documentRef.createTextNode(/** @type {Text} */ (node).data);
    if (!isElement(node)) return null;
    const clone = documentRef.createElement(node.localName);
    for (const attribute of Array.from(node.attributes || [])) clone.setAttribute(attribute.name, attribute.value);
    for (const child of node.childNodes) {
      const childClone = cloneDitaNode(child, documentRef);
      if (childClone) clone.appendChild(childClone);
    }
    return clone;
  }

  /** @param {Node} node @returns {node is Element} */
  function isElement(node) { return node.nodeType === 1; }

  /** @param {Node | null | undefined} node */
  function elementChildren(node) {
    return Array.from(node?.childNodes || []).filter(isElement);
  }

  /** @param {Element | null | undefined} node */
  function xmlNodePath(node) {
    const indexes = [];
    while (node?.parentNode && isElement(node.parentNode)) {
      indexes.unshift(elementChildren(node.parentNode).indexOf(node));
      node = node.parentNode;
    }
    return indexes.join('/');
  }

  /** @param {Element} node @param {(node: Element, path: string) => void} visit */
  function visitElementPaths(node, visit, path = '') {
    visit(node, path);
    elementChildren(node).forEach((child, index) => visitElementPaths(child, visit, path ? path + '/' + index : String(index)));
  }

  const api = { stripDocType, parseXml, parseSource, sourceElementAt, serializeXmlNode, cloneDitaNode, isElement, elementChildren, xmlNodePath, visitElementPaths };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaXmlDom = api;
})(typeof window === 'undefined' ? globalThis : window);
