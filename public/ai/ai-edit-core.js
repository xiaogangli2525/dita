// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('../xml-source') : root.DitaXmlSource;
  const { decode } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  const BLOCKS = new Set('title shortdesc p cmd codeblock pre note fn entry stentry li dd dt'.split(' '));
  const LIMITS = Object.freeze({ source: 400000, text: 16000, instruction: 6000, edits: 80 });
  /** @typedef {import('../data-contracts').XmlSourceElement} ElementToken
   * @typedef {ElementToken|import('../data-contracts').XmlSourceToken} Token
   * @typedef {import('./ai-contracts').AiTarget} Target
   * @typedef {import('./ai-contracts').AiTextPart} Part
   * @typedef {import('./ai-contracts').AiResult} Result
   * @typedef {{start:number,end:number,xmlPath:string,kind:string,conditions:string[],node:ElementToken}} Block */
  /** @type {(message:string)=>never} */
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
  /** @param {Token} node */
  const endOf = node => node.kind === 'element' ? node.close?.end ?? node.end : node.end;
  /** @param {string} text */
  const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Source ranges, never a serialize/replace of the whole XML tree. Attribute,
  // reference, ID, PI and other-model markup cannot be returned as edit targets.
  /** @param {string} source */
  function inspect(source) {
    if (typeof source !== 'string' || source.length > LIMITS.source) fail('文档过大，请先拆分到单个 Topic 后使用 AI');
    const tree = xml.inspectSource(source);
    /** @type {Block[]} */
    const blocks = [];
    if (!['topic', 'concept', 'task', 'reference'].includes(tree.name)) fail('AI 修订当前仅支持 Topic 正文，请在手册中选择章节');
    /** @param {ElementToken} node @param {string} xmlPath @param {string[]} [conditions] */
    function visit(node, xmlPath, conditions = [], protectedContent = false) {
      if (node.kind !== 'element') return;
      protectedContent ||= ['foreign', 'unknown', 'prolog'].includes(node.name) || Boolean(node.attrs.conref || node.attrs.conkeyref || node.attrs.keyref);
      conditions = [...conditions, ...['product', 'platform', 'audience', 'otherprops', 'props'].filter(key => node.attrs[key]).map(key => key + '=' + decode(node.attrs[key]))];
      if (!protectedContent && BLOCKS.has(node.name)) {
        const hasOwnText = node.children.some(child => child.kind === 'text' && source.slice(child.start, child.end).trim() || child.kind === 'cdata' || child.kind === 'element' && !BLOCKS.has(child.name));
        if (hasOwnText) blocks.push({ start: node.start, end: endOf(node), xmlPath, kind: node.name, conditions, node });
      }
      node.children.filter(child => child.kind === 'element').forEach((child, index) => visit(child, xmlPath ? xmlPath + '/' + index : String(index), conditions, protectedContent));
    }
    visit(tree, '');
    return blocks;
  }
  /** @param {string} source @param {number} start @param {number} end @param {Block[]} [blocks] @returns {Target} */
  function target(source, start, end, blocks = inspect(source)) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > source.length) fail('请选择有效的正文范围');
    const block = blocks.filter(item => item.start <= start && item.end >= end).sort((a, b) => a.end - a.start - (b.end - b.start))[0];
    if (!block) fail('此选区不支持 AI 修订，请选择同一段落、注脚或表格单元格');
    /** @type {Part[]} */
    const parts = [];
    /** @param {Token} node */
    function visit(node, conditions = block.conditions) {
      if (node.start >= end || endOf(node) <= start) return;
      if (node.kind === 'pi' && /<\?oxy_/.test(source.slice(node.start, node.end))) fail('选区含未处理的 Oxygen 修订，请先审核后再使用 AI');
      if (node.kind === 'element') {
        if (node.attrs.conref || node.attrs.conkeyref || node.attrs.keyref || ['foreign', 'unknown'].includes(node.name)) fail('选区含复用引用或扩展内容，请先定位到定义来源');
        conditions = [...new Set([...conditions, ...['product', 'platform', 'audience', 'otherprops', 'props'].filter(key => node.attrs[key]).map(key => key + '=' + decode(node.attrs[key]))])];
        node.children.forEach(child => visit(child, conditions));
      } else if (node.kind === 'text' || node.kind === 'cdata') {
        const begin = node.start + (node.kind === 'cdata' ? 9 : 0), finish = node.end - (node.kind === 'cdata' ? 3 : 0);
        const a = Math.max(begin, start), b = Math.min(finish, end);
        if (b <= a) return;
        if (node.kind === 'text') {
          for (const match of source.slice(begin, finish).matchAll(/&[^;\s]+;/g)) {
            const x = begin + match.index, y = x + match[0].length;
            if (a > x && a < y || b > x && b < y) fail('选区截断了 XML 实体，请重新选择完整文字');
          }
        }
        const text = node.kind === 'cdata' ? source.slice(a, b) : decode(source.slice(a, b));
        if (text.trim()) parts.push(Object.freeze({ id: 't' + parts.length, start: a, end: b, text, kind: node.kind, conditions: Object.freeze([...conditions]) }));
      }
    }
    visit(block.node);
    const text = parts.map(part => part.text).join('');
    if (!parts.length || text.length > LIMITS.text || parts.length > LIMITS.edits) fail('选区为空或过大，请缩小到一段说明或一个参数');
    return Object.freeze({ source, start, end, xmlPath: block.xmlPath, kind: block.kind, conditions: Object.freeze(block.conditions), text, parts: Object.freeze(parts) });
  }
  /** @param {string} source */
  function candidates(source, query = '') {
    const words = [...new Set((query.toLowerCase().match(/[a-z0-9_+.-]{2,}|[\u3400-\u9fff]{2,}/g) || []).flatMap(word => /^[\u3400-\u9fff]+$/.test(word) && word.length > 2 ? [word, ...Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))] : [word]))];
    const result = [];
    const blocks = inspect(source);
    const heading = blocks.find(block => block.kind === 'title' && !block.xmlPath.includes('/'));
    const title = heading ? decode(source.slice(heading.start, heading.end).replace(/<[^>]*>/g, '')).trim() : '';
    /** @param {string} text */
    const symbols = text => text.toLowerCase().match(/\bat\+[a-z]\w*|\bcm_\w+|\b[a-z]\w*_\w+|<\w+>/g) || [];
    const requested = new Set(symbols(query)), titleSymbols = symbols(title);
    const wantsExample = /示例|例程|用法|应用指导|example/i.test(query);
    const example = /示例|例程|应用指导|example/i.test(title);
    const reference = /(?:API|接口|函数)\s*(?:说明|定义|参考)/i.test(title);
    const definition = titleSymbols.some(name => requested.has(name)) && !example;
    const aliases = [/串口|\buart\b/i, /实例|连接|会话/, /超时|timeout/i, /断点续传|接着下|续传/, /加密|\btls\b|\bssl\b/i]
      .filter(pattern => pattern.test(query));
    const quantity = /几个|多少|数量|组数|上限/.test(query);
    /** @param {string} text */
    const lexical = text => words.reduce((sum, word) => sum + (text.includes(word) ?
      (/^(http|https|说明|修改|检查|润色|一下)$/.test(word) ? 0.5 : word.length) : 0), 0);
    const titleScore = Math.min(6, lexical(title.toLowerCase()));
    for (const block of blocks) {
      try {
        const scope = target(source, block.start, block.end, blocks), lower = scope.text.toLowerCase();
        const concepts = aliases.filter(pattern => pattern.test(lower)).length;
        const exact = requested.size && symbols(lower).some(name => requested.has(name));
        let score = lexical(lower) + concepts * 2 + (exact ? 16 : 0);
        if (quantity && concepts && lower.split(/[。；！？\n]/).some(sentence => aliases.some(pattern => pattern.test(sentence)) && /最多|最大|上限|组数|[0-9一二三四五六七八九十]+\s*[个组路]/.test(sentence))) score += 12;
        if (query.trim() && !score) continue;
        if (score) {
          score += titleScore;
          if (wantsExample && exact && (example || block.kind === 'codeblock')) score += 32;
          else if (!wantsExample && definition) score += 32;
          else if (!wantsExample && exact && !example && (reference || block.kind === 'title' || /<apiname\b/.test(source.slice(block.start, block.end)))) score += 16;
        }
        const conditions = [...new Set(scope.parts.flatMap(part => part.conditions || []))];
        result.push({ start: block.start, end: block.end, xmlPath: block.xmlPath, text: scope.text, kind: block.kind, score, title, conditions });
      } catch { /* Ineligible blocks (references/revisions/oversize) remain untouched. */ }
    }
    return result.sort((a, b) => b.score - a.score || a.start - b.start);
  }
  /** @param {string} source @returns {Target} */
  function documentTarget(source, query = '') {
    const blocks = inspect(source), seen = new Set();
    /** @type {Target[]} */
    const scopes = [];
    for (const block of blocks) {
      try { scopes.push(target(source, block.start, block.end, blocks)); }
      catch { /* Referenced/revised blocks are kept out of editable context. */ }
    }
    /** @type {Map<number, Part>} */
    const all = new Map();
    for (const scope of scopes) for (const part of scope.parts) all.set(part.start, { ...part, conditions: part.conditions || scope.conditions, blockKind: scope.kind });
    const total = [...all.values()].reduce((sum, part) => sum + part.text.length, 0);
    let selected = [...all.values()], truncated = scopes.length < blocks.length;
    if (total > LIMITS.text || selected.length > LIMITS.edits) {
      truncated = true; selected = []; let length = 0;
      const ranked = candidates(source, String(query).slice(0, 200));
      const order = [...ranked.map(hit => scopes.find(scope => scope.start === hit.start)), ...scopes];
      for (const scope of order) {
        if (!scope) continue;
        for (const part of scope.parts) {
          if (seen.has(part.start) || selected.length >= LIMITS.edits || length + part.text.length > LIMITS.text) continue;
          const rankedPart = all.get(part.start);
          if (!rankedPart) continue;
          seen.add(part.start); selected.push(rankedPart); length += part.text.length;
        }
      }
    }
    selected.sort((a, b) => a.start - b.start);
    const parts = Object.freeze(selected.map((part, i) => Object.freeze({ ...part, id: 't' + i })));
    if (!parts.length) fail('此章节没有可编辑的正文，请打开具体 Topic 或选择其他章节');
    return Object.freeze({ source, start: 0, end: source.length, xmlPath: '', kind: 'document', conditions: Object.freeze([]), text: parts.map(part => part.text).join('\n'), parts, query: String(query).slice(0, 200), truncated });
  }
  // Keep order, case and repetitions. A word boundary would miss units in 100ms.
  /** @type {[string, RegExp][]} */
  const technicalPatterns = [
    ['AT 命令变化', /\bAT[+^%][A-Za-z0-9_]+/gi],
    ['型号名称变化', /\b(?:ML|MN|MR|M)\d{2,5}[A-Za-z0-9-]*/g],
    ['数值或范围变化', /[+−-]?(?:0x[\da-f]+|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)/gi],
    ['单位变化', /毫秒|微秒|纳秒|秒|分钟|小时|字节|比特|毫伏|伏特|毫安|摄氏度|[%％℃‰]|(?<![a-zA-Z_])(?:°C|[munµμ]?s|min|[kKMGT]?i?[Bb](?:ps|\/s)?|bytes?|bits?|[kKMG]?Hz|[mµμ]?[AVW]|dBm|dB|baud)(?![a-zA-Z_])/g],
    ['能力或约束措辞变化', /不支持|支持|不允许|允许|禁止|必须|默认|最大|最小|仅|不可|不能|无需|不得|未|不|无|除外|适用|可选|全部|所有|\b(?:not|never|must)\b/gi],
    ['接口或标识符变化', /\b(?:[a-zA-Z_]\w*_\w+|[a-zA-Z_]\w*(?=\())\b/g],
    ['返回结果变化', /成功|失败|错误|有效|无效|\b(?:OK|ERROR|NULL|true|false|success|failure)\b/gi],
    ['比较条件变化', /!=|[<>≤≥≠=]+|大于|小于|等于|超过|至少|至多/g],
  ];
  /** @param {string} before @param {string} after */
  function technicalChanges(before, after) {
    return technicalPatterns.filter(([, pattern]) =>
      JSON.stringify(before.match(pattern) || []) !== JSON.stringify(after.match(pattern) || [])
    ).map(([label]) => label);
  }

  /** @param {Target} scope @param {Result} result @returns {import('./ai-contracts').AiAppliedResult} */
  function applyResult(scope, result) {
    if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.summary !== 'string' || result.summary.length > 4000 || !Array.isArray(result.questions) || result.questions.length > 12 || result.questions.some(q => typeof q !== 'string' || q.length > 1500) || !Array.isArray(result.edits) || result.edits.length > LIMITS.edits) fail('模型返回格式不符合修订约定，请重试');
    if (result.blockedReason !== undefined && (typeof result.blockedReason !== 'string' || result.blockedReason.length > 2000)) fail('模型返回的范围说明无效，请重试');
    const seen = new Set(), changes = [];
    for (const edit of result.edits) {
      const part = scope.parts.find(item => item.id === edit?.id);
      if (!part || seen.has(edit.id) || edit.before !== part.text || typeof edit.after !== 'string' || edit.after.length > LIMITS.text) fail('模型返回了越界、重复或原文不匹配的修改，已拒绝');
      seen.add(edit.id);
      if (part.kind === 'cdata' && edit.after.includes(']]>')) fail('模型修改包含非法 CDATA 结束标记');
      if (edit.after !== edit.before) {
        const reviewFlags = technicalChanges(edit.before, edit.after);
        changes.push({ ...part, conditions: part.conditions || scope.conditions, after: edit.after, reviewFlags });
      }
    }
    let content = scope.source;
    for (const change of [...changes].sort((a, b) => b.start - a.start)) {
      content = content.slice(0, change.start) + (change.kind === 'cdata' ? change.after : escape(change.after)) + content.slice(change.end);
    }
    if (content.length > LIMITS.source) fail('模型修改超出文档大小限制');
    xml.validateXml(content);
    return { content, summary: result.summary, questions: [...result.questions], blockedReason: result.blockedReason || '', changes };
  }
  // Rebind deferred edits by exact source offsets after XML escaping, never by
  // matching text alone (identical wording can appear in multiple model notes).
  /** @param {Target} scope @param {Result} raw @param {ReadonlySet<string>} ids */
  function partition(scope, raw, ids) {
    const full = applyResult(scope, raw);
    const accepted = applyResult(scope, { ...raw, edits: raw.edits.filter(edit => ids.has(edit.id)) });
    if (!accepted.changes.length) fail('请先勾选要应用的修改');
    const deferred = full.changes.filter(change => !ids.has(change.id));
    if (!deferred.length) return { accepted };
    const next = scope.kind === 'document' ? documentTarget(accepted.content, scope.query)
      : target(accepted.content, scope.start, scope.end + accepted.content.length - scope.source.length);
    const edits = deferred.map(change => {
      const shift = accepted.changes.filter(item => item.end <= change.start).reduce((sum, item) =>
        sum + (item.kind === 'cdata' ? item.after : escape(item.after)).length - (item.end - item.start), 0);
      const part = next.parts.find(item => item.start === change.start + shift && item.end === change.end + shift && item.text === change.text);
      if (!part) fail('剩余修改无法安全定位，请缩小修改范围后重试');
      return { id: part.id, before: part.text, after: change.after };
    });
    const remaining = { ...raw, edits };
    const result = applyResult(next, remaining);
    if (result.content !== full.content) fail('剩余提案与原文不一致，请重新生成');
    return { accepted, next, remaining, result };
  }
  const api = { partition, LIMITS, inspect, target, documentTarget, candidates, applyResult };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiEditCore = api;
})(typeof window === 'undefined' ? globalThis : window);
