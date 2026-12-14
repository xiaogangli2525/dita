// @ts-check
'use strict';
const { inspectSource } = require('../public/xml-source');
const sax = require('../public/vendor/sax');

/** @typedef {{type:'element', name:string, attrs:Record<string,string>, children:TreeNode[]}} TreeElement */
/** @typedef {TreeElement | {type:'text', value:string, cdata?:boolean} | {type:'pi',value:string} | {type:'comment',value:string}} TreeNode */

/** @param {unknown} value */
function decodeEntities(value) {
  return String(value).replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|lt|gt|quot|apos|amp);/g, (m, dec, hex) => {
    try {
      if (dec) return String.fromCodePoint(Number(dec));
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
    } catch (e) {
      return m;
    }
    if (m === '&lt;') return '<';
    if (m === '&gt;') return '>';
    if (m === '&quot;') return String.fromCharCode(34);
    if (m === '&apos;') return String.fromCharCode(39);
    if (m === '&amp;') return '&';
    return m;
  });
}

// Syntax is validated by the same boundary as the browser. SAX supplies the
// domain tree, without a second permissive handwritten XML parser.
/** @param {string} text @returns {{root:TreeElement, declaration:string|null, doctype:string|null, prefix:string, suffix:string}} */
function parseXml(text) {
  const range = inspectSource(text);
  /** @type {TreeElement[]} */
  const stack = [];
  /** @type {TreeElement|null} */
  let root = null;
  /** @type {string|null} */
  let declaration = null;
  /** @type {string|null} */
  let doctype = null;
  const parser = sax.parser(true, { xmlns: true });
  /** @param {TreeNode} node */
  const append = node => { stack.at(-1)?.children.push(node); };
  parser.onopentag = tag => {
    /** @type {TreeElement} */
    const node = { type: 'element', name: tag.name,
      attrs: Object.fromEntries(Object.values(tag.attributes).map(attr => [attr.name, attr.value])), children: [] };
    if (!root) root = node;
    append(node); stack.push(node);
  };
  parser.onclosetag = () => stack.pop();
  parser.ontext = value => append({ type: 'text', value });
  parser.oncdata = value => append({ type: 'text', value, cdata: true });
  parser.oncomment = value => append({ type: 'comment', value });
  parser.onprocessinginstruction = pi => {
    if (pi.name === 'xml') declaration = text.match(/^\uFEFF?(<\?xml[\s\S]*?\?>)/)?.[1]
      || text.match(/^(<\?xml[\s\S]*?\?>)/)?.[1] || null;
    else append({ type: 'pi', value: pi.name + (pi.body ? ' ' + pi.body : '') });
  };
  parser.ondoctype = value => { doctype = '<!DOCTYPE' + value + '>'; };
  parser.write(text).close();
  if (!root) throw new Error('XML 缺少根元素');
  return { declaration, doctype, root, prefix: text.slice(0, range.start),
    suffix: text.slice(range.close ? range.close.end : range.end) };
}

/** @param {string} value */
function encodeXmlText(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** @param {string} value */
function encodeXmlAttribute(value) {
  return encodeXmlText(value).replace(/"/g, "&quot;");
}

/** @param {TreeNode} node @returns {string} */
function serializeXmlNode(node) {
  const type = node.type;
  if (node.type === "text") return node.cdata ? `<![CDATA[${node.value}]]>` : encodeXmlText(node.value);
  if (node.type === "comment") return `<!--${node.value}-->`;
  if (node.type === "pi") return `<?${node.value}?>`;
  if (node.type !== 'element') throw new Error('Cannot serialize XML node type: ' + type);

  const attributes = Object.entries(node.attrs || {}).map(([name, value]) => ` ${name}="${encodeXmlAttribute(value)}"`).join("");
  if (!node.children.length) return `<${node.name}${attributes}/>`;
  return `<${node.name}${attributes}>${node.children.map(child => serializeXmlNode(child)).join('')}</${node.name}>`;
}

/** @param {{root:TreeElement, declaration?:string|null, doctype?:string|null, prefix?:string, suffix?:string}} parsed */
function serializeXmlDocument(parsed) {
  if (typeof parsed.prefix === 'string') return parsed.prefix + serializeXmlNode(parsed.root) + (parsed.suffix ?? '');
  const declaration = parsed.declaration || `<?xml version="1.0" encoding="UTF-8"?>`;
  return `${declaration}\n${parsed.doctype ? `${parsed.doctype}\n` : ""}${serializeXmlNode(parsed.root)}\n`;
}


/** @param {TreeElement} node @param {readonly string[]} names */
function elementChildren(node, names) {
  return node.children.filter(/** @returns {child is TreeElement} */ child => child.type === 'element' && names.includes(child.name));
}

/** @param {TreeElement|null} node @param {string} name @returns {TreeElement|null} */
function childElement(node, name) {
  return node?.children.find(/** @returns {child is TreeElement} */ child => child.type === 'element' && child.name === name) || null;
}

/** @param {TreeNode|null} node @returns {string} */
function textOf(node) {
  if (!node || node.type !== 'element') return '';
  return node.children.map(child => child.type === 'text' ? child.value : child.type === 'element' ? textOf(child) : '').join('');
}


module.exports = { decodeEntities, parseXml, serializeXmlNode, serializeXmlDocument, elementChildren, childElement, textOf };
