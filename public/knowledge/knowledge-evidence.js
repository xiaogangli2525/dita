// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./knowledge-contracts').FrameSetting} FrameSetting */
  /** @param {ReturnType<typeof import('./knowledge-retrieval').createSdkSearch>} sdk
   * @param {(value:string)=>string} peripheral
   * @param {(value:string)=>string[]} deviceNames
   * @param {(record: import('./knowledge-contracts').SearchRecord)=>unknown} validate
   * @param {ReturnType<typeof import('./knowledge-baud').createBaudRules>} baud */
  function createEvidenceRules(sdk, peripheral, deviceNames, validate, baud) {
    const { baudField, frameSettings, hasFrame, requestedBaud, baudEvidence } = baud;
    /** @param {string} query */
    function question(query) {
      const text = peripheral(query);
      if (sdk.queryConstraints(query).requiresLexical) return null;
      const symbol = text.match(/\bcm_[a-z0-9_]+\b/g);
      if (symbol?.length === 1) {
        const rest = text.replace(symbol[0], '').replace(/[\s()?。]/g, '').replace(/^(?:请问)?(?:函数|接口)?(?:的)?/, '');
        const kind = /^(?:返回值|返回码|返回什么)(?:是什么|有哪些|说明)?$/.test(rest) ? 'return' :
          /^(?:参数|入参|形参)(?:是什么|有哪些|说明)?$/.test(rest) ? 'param' :
          /^(?:怎么用|如何使用|怎么调用|如何调用|用法|使用示例|示例)$/.test(rest) ? 'example' : '';
        if (kind) return { kind, subject: symbol[0] };
      }
      if (/\bhttps\b/.test(text) && /认证/.test(text) && /型号|哪些模组/.test(text)) {
        // One SDK cannot establish a cross-model compatibility matrix.
        return { subject: 'https', kind: 'compound' };
      }
      const devices = deviceNames(query);
      if (!devices.length || symbol) return null;
      if (devices.length > 1) return /同时|并用|流控|波特率/.test(text) ? { subject: devices[0], kind: 'compound' } : null;
      const subject = devices[0];
      if (/^mqtt/.test(subject)) {
        if (!/重连/.test(text)) return null;
        return { subject, kind: /不|没有|禁用|禁止|关闭|停止|取消/.test(text) ? 'disable' : 'reconnect' };
      }
      if (/同时|并用|并行使用/.test(text) && /流控|流量控制|波特率/.test(text)) return { subject, kind: 'compound' };
      if (/同时|并用|并行使用/.test(text)) return { subject, kind: 'simultaneous' };
      const flow = /硬件流控/.test(text) ? 'hardwareFlow' : /软件流控/.test(text) ? 'softwareFlow' :
        /流控|流量控制|\brts\b|\bcts\b/.test(text) ? 'flow' : '';
      if (baudField.test(text) && /任意|任一|任何|所有|随意|自定义|自由设置|\bany\b/.test(text)) return { subject, kind: 'compound' };
      if (flow) {
        if (/硬件/.test(text) && /软件/.test(text)) return { subject, kind: 'compound' };
        if (baudField.test(text) || hasFrame(text) || /\d\s*[km]?bps\b/.test(text)) {
          const rates = requestedBaud(text);
          // Never infer a joint capability from separate matches, or infer
          // support for every possible rate from a short enumerated list.
          return rates?.length ? { subject, kind: flow, rates, frames: frameSettings(text) } : { subject, kind: 'compound' };
        }
        return { subject, kind: flow };
      }
      if (subject.startsWith('uart')) {
        const rates = requestedBaud(text);
        if (rates) return { subject, kind: 'baud', rates, frames: frameSettings(text) };
      }
      if (/波特率/.test(text)) return { subject, kind: 'baud' };
      return null;
    }
    /** @param {string} text @param {number} offset */
    function around(text, offset) {
      const start = Math.max(0, offset - 45), end = offset + 155;
      return (start ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
    }
    /** @typedef {{score:number,reason:string,excerpt:string,focus:string,referenceOnly:boolean}} Passage */
    /** @param {string} text @param {string} subject @param {string} kind @param {boolean} code @returns {Passage|null} */
    function apiPassage(text, subject, kind, code) {
      const name = new RegExp('\\b' + subject + '\\b', 'i');
      const first = name.exec(text);
      if (!first) return null;
      const reference = { score: 1, reason: '函数名匹配', excerpt: around(text, first.index), focus: first[0], referenceOnly: true };
      if (!code) return reference;
      // A Doxygen comment belongs only to the immediately following typed prototype.
      // Never search for @return across multiple declarations in the same code block.
      const prototype = new RegExp('^\\s*((?:[a-z_]\\w*[\\s*]+)+' + subject + '\\s*\\([^;{}]*\\)\\s*;)', 'i');
      let declaration = null;
      for (const comment of text.matchAll(/\/\*[\s\S]*?\*\//g)) {
        const sig = prototype.exec(text.slice(comment.index + comment[0].length));
        if (!sig) continue;
        const doc = comment[0].slice(2, -2).replace(/^\s*\*\s?/gm, '').trim();
        const tag = kind === 'return' ? /@(?:returns?|retval)\b[^@]+/gi : /@param\b[^@]+/gi;
        const fields = kind === 'example' ? [] : (doc.match(tag) || []).map(field => field.trim());
        declaration = { score: fields.length ? 5 : 2, reason: fields.length ?
          (kind === 'return' ? '函数返回值' : '函数参数') : '函数声明',
          excerpt: [sig[1], ...fields].join('\n'), focus: sig[1].split('\n')[0].trim(), referenceOnly: !fields.length };
        if (fields.length) return declaration;
      }
      if (kind === 'example') {
        const call = new RegExp('(?:^|[=;{}(,]|\\breturn)\\s*(' + subject + '\\s*\\()', 'im');
        const unquoted = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"/g, part => ' '.repeat(part.length));
        const match = call.exec(unquoted);
        if (match) {
          const start = match.index + match[0].length - match[1].length;
          return { score: 5, reason: '函数调用示例', excerpt: around(text, start),
            focus: text.slice(start).split('\n')[0].slice(0, 100), referenceOnly: false };
        }
      }
      return declaration || reference;
    }
    /** @param {string} text @param {string} context @param {string} subject @param {string} kind @param {number[]} [rates] @param {FrameSetting[]} [frames] @returns {Passage|null} */
    function conditionPassage(text, context, subject, kind, rates = [], frames = []) {
      let scope = deviceNames(context);
      const pattern = kind === 'hardwareFlow' ? /硬件流控/ : kind === 'softwareFlow' ? /软件流控/ : kind === 'flow' ? /(?:硬件|软件)?流控|流量控制|\brts\b|\bcts\b/i :
        kind === 'simultaneous' ? /同时|并用|并行使用/ : kind === 'baud' ? /波特率|baud/i : /重连|reconnect/i;
      const pendingTerms = /(?:尚未|还未|未经|仍未|未|等待|有待|待|需要|需)(?:进一步)?(?:核实|验证|实测|测试|确认|确定|明确)|不确定|不明确|尚不清楚|未知|待定|待测|待查|\b(?:tbd|unconfirmed|unverified)\b/i;
      // Missing documentation and referrals do not establish the device's capability.
      const missingDetails = /(?:未(?:曾)?|没有|暂无|无|不)(?:提供|包含|给出|列出|介绍|涉及|涵盖|公布|记录)[^。；;!?？\n]{0,80}(?:说明|描述|资料|信息|数据|参数|文档)|(?:未|没有|并未|没有明确)(?:说明|记载|描述|介绍)|(?:缺少|缺乏|暂无|没有|无|未见)[^。；;!?？\n]{0,80}(?:说明|描述|资料|信息|数据|参数)|(?:说明|描述|资料|信息|数据|参数)(?:尚|暂|仍)?(?:未提供|缺失|不详|暂无)|\b(?:not (?:documented|specified|provided|described)|no (?:details|information|documentation))\b/i;
      const referral = /(?:请(?:查阅|参见|参考|参阅|参照|查看)|详见|另见|以.{1,50}为准|\b(?:refer to|consult|see)\b.{0,80}\b(?:manual|datasheet|documentation|guide)\b)/i;
      const sentences = text.replace(/\.(?=\s|$)/g, '。').match(/[^。\n；;！？!?]+[？?]?/g) || [];
      let nearby = null;
      for (const [i, sentence] of sentences.entries()) {
        const line = sentence.trim();
        const named = deviceNames(line);
        if (named.length) scope = named;
        const match = pattern.exec(line) || (kind === 'baud' && (baudField.test(context) || hasFrame(line))
          ? /不支持|不允许|支持|允许|可(?:设置|配置)为|可选|\bsupports?\b/i.exec(line) ||
            (baudField.test(context) ? /^\s*(?:uart(?:[ \t]*\d+)?\b\s*)?\d/i.exec(line) : null) : null);
        if (!match || scope.length !== 1 || scope[0] !== subject) continue;
        const off = /(?:不|禁用|禁止|关闭|停止|取消)(?:自动)?重连|重连(?:功能)?(?:关闭|禁用)/.test(line);
        const next = sentences[i + 1]?.trim() || '';
        const qualifier = /^(?:(?:该|此)(?:项|功能|能力|结论|规格))?(?:目前|仍然|仍|尚|还)?(?:有待|待|未|需|不确定|未知)/.test(next);
        const lead = line.split(/[，,]/)[0];
        // A baud-rate question requires at least one actual numeric rate;
        // generic directions to configure the UART are only reference material.
        /** @param {string} value */
        const confirmsBaud = value => {
          const actual = baudEvidence(value, context, frames);
          // A denial answers a specific yes/no request, but cannot answer
          // which rates are supported. Interior values require an explicit
          // continuous range (integer ranges do not include fractions).
          if (!rates.length) return actual.positive.size > 0 || actual.ranges.length > 0;
          return rates.every(rate => actual.positive.has(rate) || actual.negative.has(rate) ||
            actual.ranges.some(range => rate >= range.min && rate <= range.max && (!range.integer || Number.isInteger(rate))));
        };
        const confirmedLead = kind === 'baud' ? confirmsBaud(lead) :
          /(?:不支持|支持|具有|具备|不具备|开启|禁用|关闭|允许|禁止|不能|可以|可用).{0,16}(?:流控|流量控制|重连|同时|并用)|(?:流控|流量控制|重连)[^，,]{0,12}(?:不支持|支持|已启用|已关闭)/.test(lead);
        const pending = missingDetails.test(line) || (referral.test(line) && !confirmedLead) || /[？?]$|是否|能否|可否|能不能|支不支持|支持吗/.test(line) || pendingTerms.test(line) ||
          (qualifier && pendingTerms.test(next) && !deviceNames(next).length);
        const uncertain = /不支持|不能|无法|没有|失败|是否/.test(line);
        // Bind the actual flow-control term to its own predicate. A nearby
        // supported baud rate does not turn a section title into a capability.
        const flowAssertion = /(?:不支持|支持|具有|具备|允许|禁止|提供|启用|可开启|可配置|可以使用)\s*(?:使用|开启|启用|配置)?\s*$/.test(line.slice(0, match.index)) ||
          /^\s*(?:功能)?\s*[:：]?\s*(?:不支持|支持|可用|不可用|已启用|已关闭|可开启|可配置)/.test(line.slice(match.index + match[0].length));
        const direct = !pending && (kind === 'disable' ? off && !uncertain :
          kind === 'reconnect' ? !off && !uncertain && /自动重连|开启重连|启用重连/.test(line) :
          kind === 'baud' ? confirmsBaud(line) : kind === 'simultaneous' ? confirmedLead :
          flowAssertion && (!rates.length || confirmsBaud(line)));
        const hit = { score: direct ? (named.length ? 6 : 5) : 2, reason: '条件相关原文', excerpt: around(line, match.index),
          focus: line.trim().length <= 120 ? line.trim() : match[0], referenceOnly: !direct };
        if (direct && named.length) return hit;
        if (!nearby || nearby.score < hit.score) nearby = hit;
      }
      return nearby;
    }
    /** @param {import('./knowledge-contracts').SearchRecord} record @param {import('./knowledge-structure').StructureUnit} unit */
    function location(record, unit) {
      return { kind: unit.kind, unitId: unit.id, sourceAnchor: unit.sourceAnchor, sourcePath: record.sourcePath || '',
        section: unit.section, noteIds: unit.notes.map(note => note.id) };
    }
    /** @param {import('./knowledge-contracts').SearchRecord} record @param {{kind:string,subject:string,rates?:number[],frames?:FrameSetting[]}} request */
    function passage(record, { kind, subject, rates, frames }) {
      if (kind === 'compound') return null;
      const api = subject.startsWith('cm_');
      if (api && !record.text.toLowerCase().includes(subject)) return null;
      let best = null;
      for (const unit of record.structure?.units || [null]) {
        const text = unit?.text || (unit ? '' : record.text);
        const context = [record.title, ...(unit?.section || []), ...(unit?.context || [])].join(' ');
        const hit = api ? apiPassage(text, subject, kind, unit?.kind === 'code') :
          conditionPassage(text, context, subject, kind, rates, frames);
        if (!hit || (best && hit.score <= best.score)) continue;
        best = { ...hit, chunk: unit ? location(record, unit) : undefined,
          excerpt: [hit.excerpt, ...(unit?.notes || []).map(note => '注脚：' + note.text)].join('\n') };
      }
      if (best?.chunk) validate(record);
      return best;
    }
    return { question, passage, location };
  }
  const api = { createEvidenceRules };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeEvidence = api;
})(typeof window === 'undefined' ? globalThis : window);
