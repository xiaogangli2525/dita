// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;
  const manual = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  const sax = typeof module !== 'undefined' ? require('./vendor/sax') : root.sax;
  /** @typedef {import('./data-contracts').XmlSourceElement} SourceElement */
  /** @typedef {{path:string, index:number, xmlPath:string, start:number, end:number, openEnd:number, closeStart:number,
   * before:string, inner:string, text:string, products:string[], product:string, conditions:string[],
   * common:boolean, inherited:boolean, rich:boolean, referenced:boolean, context:string, source:string}} Footnote */
  /** @typedef {{content:string, products?:string, rich?:boolean, common?:boolean}} NoteEdit */
  /** @param {string} fragment */
  function textOf(fragment) {
    let text = '';
    const parser = sax.parser(true);
    parser.ontext = parser.oncdata = value => { text += value; };
    parser.write('<wrapper>' + fragment + '</wrapper>').close();
    return text;
  }
  /** @param {string} value */
  const escapeText = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /** @param {string} value */
  const escapeAttr = value => escapeText(value).replace(/"/g, '&quot;');
  /** @param {string} source @param {string} [path] */
  function listFootnotes(source, path = '') {
    const tree = xml.inspectSource(source);
    /** @type {Footnote[]} */
    const notes = [];
    /** @type {WeakMap<SourceElement,string>} */
    const contexts = new WeakMap();
    /** @param {SourceElement|import('./data-contracts').XmlSourceToken} node @returns {string} */
    function withoutNotes(node) {
      if (node.kind !== 'element') return source.slice(node.start, node.end);
      if (node.name === 'fn') return '';
      return node.children.map(withoutNotes).join('');
    }
    /** @param {SourceElement} node @param {number[]} indexes @param {SourceElement[]} ancestors */
    function walk(node, indexes, ancestors) {
      const end = node.close?.end ?? node.end;
      if (node.name === 'fn') {
        const inner = node.close ? source.slice(node.end, node.close.start) : '';
        const product = textOf(node.attrs.product || '').trim();
        const products = product.split(/\s+/).filter(Boolean);
        const parent = [...ancestors].reverse().find(n => ['p', 'row', 'li', 'step', 'section'].includes(n.name)) || ancestors.at(-1);
        let context = '';
        if (parent && ['p', 'row', 'li', 'step', 'section'].includes(parent.name)) {
          context = contexts.get(parent) ?? textOf(withoutNotes(parent)).replace(/\s+/g, ' ').trim();
          contexts.set(parent, context);
        } else if (node.attrs.id) context = '注脚定义 ' + textOf(node.attrs.id);
        notes.push({ path, index: notes.length, xmlPath: indexes.join('/'), start: node.start, end,
          openEnd: node.end, closeStart: node.close?.start ?? node.end,
          before: source.slice(node.start, end), inner, text: textOf(inner), products, product, conditions: manual.conditions(node, ancestors), common: manual.common(node.attrs), inherited: ancestors.some(parent => Boolean(parent.attrs.product)),
          rich: node.children.some(child => child.kind !== 'text'),
          referenced: Boolean(node.attrs.conref || node.attrs.conkeyref),
          context, source });
      }
      const elements = node.children.filter(child => child.kind === 'element');
      elements.forEach((child, index) => walk(child, [...indexes, index], [...ancestors, node]));
    }
    walk(tree, [], []);
    return notes;
  }
  // Consume whole quoted attributes. Text inside another value may look like
  // an attribute, and literal $ sequences must never be replacement patterns.
  /** @param {string} opening @param {string} name @param {string} value */
  function setAttribute(opening, name, value) {
    const replacement = value ? ' ' + name + '="' + escapeAttr(value) + '"' : '';
    for (const match of opening.matchAll(/\s+([^\s=/>]+)\s*=\s*(?:"[^"]*"|'[^']*')/g)) {
      if (match[1] !== name) continue;
      return opening.slice(0, match.index) + replacement + opening.slice(match.index + match[0].length);
    }
    return replacement ? opening.replace(/\/?\s*>$/, end => replacement + end) : opening;
  }
  /** @param {string} source @param {Footnote} note @param {NoteEdit} options */
  function updateFootnote(source, note, { content, products = '', rich = note.rich, common = note.common }) {
    if (source !== note.source || source.slice(note.start, note.end) !== note.before) throw new Error('文档已变化，请重新打开这条注脚后再修改');
    if (note.referenced) throw new Error('此注脚引用其他内容，请在引用源中修改');
    const preserveGroup = /[()]/.test(note.product || '') && products === note.product;
    const modelNames = preserveGroup ? products : [...new Set(products.trim().split(/\s+/).filter(Boolean))].join(' ');
    if (common && (modelNames || note.conditions.slice(0, note.conditions.length - (note.products.length ? 1 : 0)).length)) throw new Error('存在型号条件的注脚不能标为通用，请先检查祖先条件');
    if (common === note.common && (preserveGroup || modelNames === note.products.join(' ')) && content === (note.rich ? note.inner : note.text)) return source;
    let opening = source.slice(note.start, note.openEnd);
    if (!preserveGroup && modelNames !== note.products.join(' ')) opening = setAttribute(opening, 'product', modelNames);
    const oldOther = textOf(xml.inspectSource(note.before).attrs.otherprops || '');
    const other = oldOther.replace(/(?:^|\s)applicability\(common\)(?=\s|$)/g, '').trim() + (common ? ' applicability(common)' : '');
    if (common !== note.common) opening = setAttribute(opening, 'otherprops', other.trim());
    const unchanged = content === (note.rich ? note.inner : note.text);
    let inner = unchanged ? note.inner : rich ? content : escapeText(content);
    if (!unchanged && source.includes('\r\n')) inner = inner.replace(/\r?\n/g, '\r\n');
    opening = opening.replace(/\/\s*>$/, '>');
    const next = source.slice(0, note.start) + opening + inner + '</fn>' + source.slice(note.end);
    xml.validateXml(next);
    return next;
  }
  /** @template {Pick<Footnote,'products'|'text'|'context'|'path'> & {conditions?:readonly string[]}} T @param {readonly T[]} notes */
  function filterNotes(notes, model = '', query = '') {
    const term = query.trim().toLowerCase();
    return notes.filter(note => manual.matches(note.conditions || [note.products.join(' ')].filter(Boolean), model) &&
      (!term || [note.text, note.context, note.path, ...note.products].join(' ').toLowerCase().includes(term)));
  }
  // Author insertion first creates a temporary identified note in a detached
  // projection. Reuse the normal source/applicability checks, then remove its
  // temporary ID so the result is an inline call, not an unused definition.
  /** @param {string} source @param {string} temporaryId @param {NoteEdit} options */
  function completeInsertion(source, temporaryId, options) {
    if (typeof options.content !== 'string' || !options.content.trim()) throw new Error('请填写注脚内容');
    /** @param {string} value */
    const find = value => {
      const matches = listFootnotes(value).filter(note => xml.inspectSource(note.before).attrs.id === temporaryId);
      if (matches.length !== 1) throw new Error('插入位置已失效，请重新选择正文位置');
      return matches[0];
    };
    const next = updateFootnote(source, find(source), { ...options, rich: false, common: Boolean(options.common) });
    const note = find(next), opening = setAttribute(next.slice(note.start, note.openEnd), 'id', '');
    const content = next.slice(0, note.start) + opening + next.slice(note.openEnd);
    xml.validateXml(content);
    const inserted = listFootnotes(content).find(item => item.start === note.start);
    if (!inserted) throw new Error('无法定位新增注脚，请重新选择正文位置');
    return { content, note: inserted };
  }
  const api = { textOf, listFootnotes, updateFootnote, filterNotes, completeInsertion };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaFootnotesCore = api;
})(typeof window === 'undefined' ? globalThis : window);
