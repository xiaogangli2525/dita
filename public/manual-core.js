// @ts-check
'use strict';
(function (root) {
  const sax = typeof module !== 'undefined' ? require('./vendor/sax') : root.sax;
  const { parseConditionGroups } = typeof module !== 'undefined' ? require('./condition-groups') : root.DitaConditionGroups;
  function decode(value = '') { let out = ''; const parser = sax.parser(true); parser.ontext = text => { out += text; }; parser.write('<v>' + value + '</v>').close(); return out; }
  /** @param {import('./data-contracts').XmlSourceElement} node
   * @param {readonly import('./data-contracts').XmlSourceElement[]} [ancestors] */
  function conditions(node, ancestors = []) { return [...ancestors, node].map(parent => decode(parent.attrs.product).trim()).filter(Boolean); }
  /** @param {string} value */
  function productValues(value) { return [...parseConditionGroups('product', value).values()].flatMap(values => [...values]); }
  /** @param {readonly string[]} conditions @param {string} [model]
   * @param {{ matchesProduct(value: string, model: string): boolean } | null} [profile] */
  function matches(conditions, model = '', profile) {
    return !model || conditions.every(value => profile ? profile.matchesProduct(value, model) :
      [...parseConditionGroups('product', value).values()].every(group => group.has(model)));
  }
  /** @param {Record<string, string>} attrs */
  function common(attrs) { return /(?:^|\s)applicability\(common\)(?:\s|$)/.test(decode(attrs.otherprops)); }
  /** @param {unknown} value @returns {import('./data-contracts').ProjectConfig} */
  function validateProject(value) {
    if (!value || Array.isArray(value) || typeof value !== 'object' || !('schema' in value) || value.schema !== 1 || !('models' in value) || !Array.isArray(value.models) || value.models.length > 200) throw new Error('项目配置格式无效');
    const models = value.models.map(model => {
      // eslint-disable-next-line no-control-regex -- Reject control characters in untrusted input.
      if (typeof model !== 'string' || !model || model.length > 80 || /[\s()<>"'&/\\\x00-\x1f]/.test(model)) throw new Error('型号须为不含空格、括号和路径符号的名称');
      return model;
    });
    if (new Set(models).size !== models.length) throw new Error('型号清单包含重复项');
    return { schema: 1, models };
  }
  /** @param {string} value */
  const isModelMarker = value => /^tbd$/i.test(value);
  // Publication membership belongs to the shared domain, not an HTML renderer.
  /** @param {readonly import('./data-contracts').MapEntry[]} nodes
   * @param {{path:string,title:string}[]} [paths] @param {Set<string>} [seen] */
  function collectPreviewPaths(nodes, paths = [], seen = new Set()) {
    for (const node of nodes || []) {
      if (node.type === 'file' && node.processingRole !== 'resource-only' && /\.(dita|xml)$/i.test(node.path) && !seen.has(node.path)) {
        seen.add(node.path);
        paths.push({ path: node.path, title: node.title || node.path });
      }
      if (node.children) collectPreviewPaths(node.children, paths, seen);
    }
    return paths;
  }
  /** @param {Iterable<string>} values @param {import('./data-contracts').ProjectConfig} [project] */
  function checkModels(values, project) {
    if (!project?.models?.length) return [];
    return [...new Set(values)].filter(value => !isModelMarker(value) && !project.models.includes(value));
  }
  /** @param {string} from @param {string} target @param {string} [fragment] */
  function relativeHref(from, target, fragment = '') {
    const base = from.split('/').slice(0, -1), parts = target.split('/');
    while (base.length && parts.length && base[0] === parts[0]) { base.shift(); parts.shift(); }
    return [...base.map(() => '..'), ...parts].map(encodeURIComponent).join('/') + (fragment ? '#' + fragment.split('/').map(encodeURIComponent).join('/') : '');
  }
  /** @param {(error:unknown)=>void} [onError]
   * @returns {{on(name:string, callback:(value:unknown)=>void):()=>boolean|undefined, emit(name:string, value?:unknown):void}} */
  function createEvents(onError = error => console.error(error)) {
    /** @type {Map<string, Set<(value:unknown)=>void>>} */
    const listeners = new Map();
    return { on(name, callback) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)?.add(callback); return () => listeners.get(name)?.delete(callback); },
      emit(name, value) { for (const callback of listeners.get(name) || []) { try { callback(value); } catch (error) { onError(error); } } } };
  }
  const api = { decode, conditions, matches, productValues, common, validateProject, checkModels, isModelMarker, collectPreviewPaths, relativeHref, createEvents };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaManualCore = api;
})(typeof window === 'undefined' ? globalThis : window);
