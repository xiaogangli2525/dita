// @ts-check
'use strict';
(function (root) {
  const retrieval = typeof module !== 'undefined' ? require('./knowledge-retrieval') : root.DitaKnowledgeRetrieval;
  const baud = typeof module !== 'undefined' ? require('./knowledge-baud') : root.DitaKnowledgeBaud;
  const evidence = typeof module !== 'undefined' ? require('./knowledge-evidence') : root.DitaKnowledgeEvidence;
  const defaultProfile = typeof module !== 'undefined' ? require('./knowledge-search-profile') : root.DitaKnowledgeSearchProfile;
  function blocks() { return typeof module !== 'undefined' ? require('./knowledge-structure') : root.DitaKnowledgeStructure; }
  /** @param {ReturnType<typeof retrieval.createSdkSearch>} [sdk] */
  function createSearchEngine(sdk = retrieval.createSdkSearch(), profile = defaultProfile, validate = (/** @type {import('./knowledge-contracts').SearchRecord} */ record) => blocks().validate(record),
    baudFactory = baud.createBaudRules, evidenceFactory = evidence.createEvidenceRules) {
    const options = profile;
    const aliasRules = profile.aliasRules.map(rule => ({ ...rule, expression: new RegExp(rule.pattern, rule.flags || '') }));
    /** @type {WeakMap<object, {records: readonly import('./knowledge-contracts').SearchRecord[], api: import('./knowledge-retrieval').SdkEngine}>} */
    const cached = new WeakMap();
    /** @param {string} text @param {boolean} [_question] */
    function tokens(text, _question = false) {
      return [...new Set(sdk.normalize(text).match(/at\+[a-z0-9_]+|[a-z0-9_]+|[\u3400-\u9fff]{1,2}/g) || [])];
    }
    /** Literal source terms, in priority order, for revealing a selected result. @param {string} query */
    function highlightTerms(query) {
      const raw = sdk.normalize(query);
      if (!raw) return [];
      const terms = new Set([raw]);
      const subject = question(query)?.subject || countRequest(query).subjects[0];
      if (subject) terms.add(subject);
      if (subject === 'iic') terms.add('i2c');
      for (const [alias, term] of Object.entries(profile.technicalAliases)) {
        if (raw.includes(alias) || raw === term) { terms.add(term); terms.add(alias); }
      }
      for (const [alias, replacement] of Object.entries(profile.synonyms)) {
        if (raw.includes(sdk.normalize(alias))) for (const term of sdk.normalize(replacement).split(/\s+/)) terms.add(term);
      }
      for (const word of tokens(raw)) if (word.length > 1) terms.add(word);
      return [...terms];
    }
    /** @param {import('./knowledge-contracts').SearchRecord} record */
    function metadata(record) {
      const symbols = [...new Set([...(record.symbols || []), ...(record.title + ' ' + record.text).match(/AT\+[A-Z0-9_]+|\b[A-Za-z_][A-Za-z0-9_]*_[A-Za-z0-9_]*/gi) || []])];
      const definedSymbols = record.definedSymbols || symbols.filter(symbol => {
        const title = sdk.normalize(record.title), name = sdk.normalize(symbol);
        return (title === name || title.startsWith(name + ' ')) && !/示例|调用|example/i.test(title);
      });
      return { symbols, definedSymbols };
    }
    /** @param {import('./knowledge-contracts').SearchRecord} record */
    function aliasesFor(record) {
      const aliases = [...(record.aliases || [])], content = record.title + ' ' + record.text;
      for (const rule of aliasRules) {
        rule.expression.lastIndex = 0;
        if (rule.expression.test(rule.field === 'title' ? record.title : content)) aliases.push(...rule.aliases);
      }
      return aliases;
    }
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records */
    function rows(records) {
      return records.map((record, index) => {
        const aliases = aliasesFor(record);
        return { id: String(index), manualId: record.manualId, url: record.sharedKey || record.manualId + '#' + (record.anchor || index), title: record.title, text: record.text,
        docTitle: record.manualTitle || '', module: record.module || record.manualTitle || '', mode: record.mode || 'other',
        aliases, kind: record.kind || 'guide', ...metadata(record) }; });
    }
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records @returns {import('./knowledge-contracts').SearchIndex} */
    function build(records) { return { schema: 2, compiled: sdk.compile(rows(records), options) }; }
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records @param {import('./knowledge-contracts').SearchIndex} index */
    function engine(records, index) {
      let value = cached.get(index);
      if (!value || value.records !== records) { value = { records, api: sdk.create(rows(records), { ...options, compiled: index.compiled }) }; cached.set(index, value); }
      return value.api;
    }
    /** Separate a named module from the question before either search path.
     * @param {string} query @param {string} model */
    function scopeQuery(query, model) {
      const current = sdk.normalize(model || '');
      if (!current) return { query, warning: '' };
      const pattern = /\b(?:m[lrn]\d{3,4}[a-z0-9]*|m5\d{3}[a-z0-9]*)(?:-[a-z0-9]+)*\b/gi;
      const value = query.normalize('NFKC');
      const models = value.match(pattern) || [];
      const other = models.find(name => sdk.normalize(name) !== current);
      if (other) return { query: '', warning: '当前知识库适用于 ' + model + '，无法核实 ' + other + ' 的资料。请切换型号。' };
      if (!models.length) return { query, warning: '' };
      const rest = value.replace(pattern, ' ').trim().replace(/^(?:的|[:：,，])\s*/, '');
      return { query: rest, warning: rest ? '' : '请补充要查询的功能或接口。' };
    }
    /** @param {string} value */
    function peripheral(value) {
      return sdk.normalizeTechnicalTerms(value, profile.technicalAliases).replace(/\bi2c(?=\d|\b)/g, 'iic').trim();
    }
    /** @param {string} value */
    function deviceNames(value) {
      const names = peripheral(value).match(/\b(?:(?:uart|spi|gpio|iic|pwm)(?:[ \t]*\d+)?|mqtts?)\b/g) || [];
      return [...new Set(names.map(name => name.replace(/[ \t]/g, '')))];
    }
    /** @param {string} query */
    function countSubject(query) {
      const text = peripheral(query).replace(/\s+/g, '').replace(/[?。]+$/, '');
      const subjects = text.match(/uart|gpio|spi|iic|pwm/g);
      if (subjects?.length !== 1) return '';
      const request = text.replace(/^(?:请问)?(?:(?:这个|该)?(?:模组|模块))?/, '').replace(subjects[0], '@')
        .replace(/一共(?:有)?|总共(?:有)?|提供/, '有');
      const before = /^(?:最多|最大)?(?:支持|有|一共有|能用)?(?:最多)?(?:多少[个路组]?|几[个路组])@(?:接口)?$/;
      const after = /^@(?:接口)?(?:的)?(?:最多|最大)?(?:支持|有|是|一共有|总共有|能用)?(?:多少[个路组]?(?:通道)?|几[个路组](?:通道)?|(?:数量|组数|路数|个数)(?:是多少)?)$/;
      return before.test(request) || after.test(request) ? subjects[0] : '';
    }
    /** @param {string} query */
    function countSubjects(query) {
      const one = countSubject(query);
      if (one) return [one];
      const text = peripheral(query).replace(/\s+/g, '');
      const list = /^(?:请问)?((?:uart|gpio|spi|iic|pwm)(?:(?:和|与|、|,)(?:uart|gpio|spi|iic|pwm))+)(?:分别|各)(.+)$/.exec(text);
      if (!list || !countSubject('uart' + list[2])) return [];
      return [...new Set(list[1].split(/和|与|、|,/))];
    }
    /** @param {string} query */
    function countRequest(query) {
      const text = peripheral(query).replace(/\s+/g, '');
      const usage = /(?:可(?:以)?|能)?(?:供|给)(?:业务|用户|应用)(?:使用|用)|(?:业务|用户|应用)(?:可用|能用)|实际可用|能用/;
      const available = usage.test(text);
      // Keep other qualifiers intact so a simultaneous-use or flow-control question
      // cannot become a plain count request after stripping a usage phrase.
      const subjects = countSubjects(available ? text.replace(usage, '') : text);
      return { subjects, available };
    }
    /** @param {import('./knowledge-contracts').SearchRecord} record @param {string} subject */
    function countRow(record, subject) {
      const matches = record.structure?.units.filter(unit => {
        if (unit.kind !== 'table-row') return false;
        const fields = unit.text.split('\n');
        const name = /^(?:类型|外设|接口|名称|资源|接口类型|外设类型)[:：]\s*(.+)$/.exec(fields[0]);
        return name && peripheral(name[1]) === subject &&
          fields.some(field => /^(?:最大)?(?:组数|数量|路数|个数)[:：]\s*\d+\s*[组个路]?$/.test(field));
      });
      // Never attribute a number from a sibling row or pick between ambiguous variants.
      if (matches?.length !== 1) return null;
      validate(record);
      return matches[0];
    }
    const { question, passage, location } = evidenceFactory(sdk, peripheral, deviceNames, validate, baudFactory());
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records @param {import('./knowledge-contracts').SearchIndex} index
     * @param {string} query @param {string} [manualId] @param {number} [limit] @param {{mode?:string,module?:string}} [filters] */
    function search(records, index, query, manualId = '', limit = 40, filters = {}) {
      const api = engine(records, index), scope = { ...filters, manualId, limit };
      const hits = api.search(query, scope).map(hit => ({
        position: Number(hit.record.id), score: hit.score, complete: true, reason: hit.reason, matchedTerms: hit.matchedTerms
      }));
      const request = question(query);
      if (request && limit > 0) {
        const references = new Map(hits.map(hit => [hit.position, hit]));
        const candidates = [];
        for (const position of api.scopedPositions(scope)) {
          const record = records[position];
          const found = passage(record, request);
          const fallback = references.get(position);
          if (!found && (!fallback || request.subject.startsWith('cm_'))) continue;
          const referenceOnly = !found || found.referenceOnly;
          candidates.push({ position, complete: !referenceOnly, matchedTerms: found ? [request.subject] : fallback?.matchedTerms || [],
            ...found, score: (found?.score || 0) * 1000 + Math.min(999, fallback?.score || 0),
            referenceOnly, reason: found && !referenceOnly ? found.reason : '未找到明确说明 · 仅供参考' });
        }
        const keys = new Set();
        return candidates.sort((a, b) => b.score - a.score).filter(hit => {
          const key = records[hit.position].sharedKey || hit.position;
          if (keys.has(key)) return false;
          keys.add(key); return true;
        }).slice(0, limit);
      }
      const { subjects, available } = countRequest(query);
      if (!subjects.length || limit <= 0) return hits;
      const evidence = [];
      const seen = new Set();
      for (const position of api.scopedPositions(scope)) {
        const record = records[position], key = record.sharedKey || position;
        if (seen.has(key)) continue;
        for (const subject of subjects) {
          const unit = countRow(record, subject);
          if (!unit) continue;
          seen.add(key);
          evidence.push({ position, score: 6000, complete: !available, referenceOnly: available,
            reason: available ? '仅供参考 · 此行给出规格总数，实际可用数量需另行核实' : '外设数量表格行匹配',
            matchedTerms: [subject], focus: unit.text.split('\n')[0].split(/[:：]/).pop()?.trim(),
            excerpt: [unit.text, ...unit.notes.map(note => '注脚：' + note.text)].join('\n'),
            chunk: location(record, unit) });
        }
        if (evidence.length >= limit) break;
      }
      const related = hits.filter(hit => !seen.has(records[hit.position].sharedKey || hit.position))
        .map(hit => ({ ...hit, complete: false, referenceOnly: true, reason: '未找到对应的数量表格行 · 仅供参考' }));
      return [...evidence, ...related].slice(0, limit);
    }
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records @param {import('./knowledge-contracts').SearchIndex} index @param {string} query @param {{manualId?:string,mode?:string,module?:string}} [filters] */
    function suggest(records, index, query, filters = {}) { return engine(records, index).suggest(query, 6, filters); }
    /** @param {string} text @param {string} query @param {number} [length] */
    function excerpt(text, query, length = 190) {
      const value = String(text || '').replace(/\s+/g, ' ').trim(), normalized = sdk.normalize(value);
      const positions = tokens(query).map(word => normalized.indexOf(word)).filter(position => position >= 0);
      const start = Math.max(0, (positions.length ? Math.min(...positions) : 0) - 45);
      return (start ? '…' : '') + value.slice(start, start + length) + (value.length > start + length ? '…' : '');
    }
    /** @param {readonly import('./knowledge-contracts').SearchRecord[]} records @param {import('./knowledge-contracts').SearchIndex} index */
    function prepare(records, index) { engine(records, index); }
    return { engineVersion: sdk.version, question, countRequest, scopeQuery, tokens, highlightTerms, metadata, aliasesFor, build, search, suggest, excerpt, prepare };
  }
  function runtimeSource() {
    const { SCHEMA, fingerprint, prose, validate } = blocks();
    const validator = `(() => { const SCHEMA = ${SCHEMA}, fingerprint = ${fingerprint}, prose = ${prose}; return ${validate}; })()`;
    return '(' + createSearchEngine.toString() + ')((' + retrieval.createSdkSearch.toString() + ')(),' + JSON.stringify(defaultProfile) + ',' + validator + ',' +
      baud.createBaudRules.toString() + ',' + evidence.createEvidenceRules.toString() + ')';
  }
  // Bump for user-visible changes to query interpretation, ranking or evidence.
  const api = { createSearchEngine, runtimeSource, rulesVersion: '1.0.11' };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeSearch = api;
})(typeof window === 'undefined' ? globalThis : window);

