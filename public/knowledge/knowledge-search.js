// @ts-check
'use strict';
(function (root) {
  const retrieval = typeof module !== 'undefined' ? require('./knowledge-retrieval') : root.DitaKnowledgeRetrieval;
  const defaultProfile = typeof module !== 'undefined' ? require('./knowledge-search-profile') : root.DitaKnowledgeSearchProfile;
  function blocks() { return typeof module !== 'undefined' ? require('./knowledge-structure') : root.DitaKnowledgeStructure; }
  /** @param {ReturnType<typeof retrieval.createSdkSearch>} [sdk] */
  function createSearchEngine(sdk = retrieval.createSdkSearch(), profile = defaultProfile, validate = (/** @type {import('./knowledge-contracts').SearchRecord} */ record) => blocks().validate(record)) {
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
    /** @param {string} number @param {string} [unit] */
    function rateValue(number, unit = '') {
      const value = Number(number) * (/^k/i.test(unit) ? 1000 : /^m/i.test(unit) ? 1000000 : 1);
      return Number.isFinite(value) && value > 0 ? value : 0;
    }
    /** Resolve a trailing shared unit before converting the list to bps.
     * @param {{number:string,unit?:string}[]} items */
    function normalizedRateSeries(items) {
      const declared = new Set(items.filter(item => item.unit).map(item => (item.unit || '').toLowerCase()));
      let unit = declared.size === 1 ? [...declared][0] : '';
      return items.slice().reverse().map(item => {
        if (item.unit) unit = item.unit;
        // A shared scale may follow or precede a list. With conflicting
        // explicit units, an otherwise unbound value is ambiguous.
        if (!item.unit && !unit && declared.size > 1) return 0;
        return rateValue(item.number, item.unit || unit);
      }).reverse();
    }
    const baudField = /波特率|\bbaud(?:\s+rates?)?\b/i;
    const explicitBaudUnit = /\d+(?:\.\d+)?\s*[km]?baud\b/i;
    const unrelatedRate = /吞吐(?:量|率)?|传输速率|数据速率|\b(?:throughput|transfer rate|data rate)\b/i;
    const negativeRate = /不支持|不允许|不能(?:使用|设置|配置)|无法(?:使用|设置|配置)|\b(?:unsupported|not support(?:ed)?|does not support|cannot use)\b/i;
    const rateAction = /不支持|不允许|支持|允许|可(?:设置|配置)为|可选|\b(?:does not support|not supported|supports?|allows?)\b/gi;
    // Frame format identifies UART configuration, but its bit counts are
    // qualifiers, not requested baud rates.
    const frameNumber = /(?:(\d+(?:\.\d+)?)\s*(?:位\s*(数据(?:位)?|停止(?:位)?|校验(?:位)?)|((?:data|stop|parity)\s*bits?))|((?:数据位|停止位|校验位|(?:data|stop|parity)\s*bits?))\s*[:：=]?\s*(\d+(?:\.\d+)?))/gi;
    /** @typedef {{kind:string,value:number}} FrameSetting */
    /** @param {string} text @returns {FrameSetting[]} */
    function frameSettings(text) {
      return [...text.normalize('NFKC').matchAll(frameNumber)].map(match => {
        const name = match[2] || match[3] || match[4];
        return { kind: /数据|data/i.test(name) ? 'data' : /停止|stop/i.test(name) ? 'stop' : 'parity',
          value: Number(match[1] || match[5]) };
      });
    }
    /** Locate the frame qualifiers for one rate statement, not every
     * framing configuration mentioned in the same sentence.
     * @param {string} text @param {number} offset @param {string} context @param {FrameSetting[]} requested */
    function matchesRateFrames(text, offset, context, requested) {
      if (!requested.length) return true;
      const preceding = [...text.matchAll(frameNumber)].filter(match => match.index + match[0].length <= offset);
      let right = offset;
      /** @type {FrameSetting[]} */
      const local = [];
      // A preceding numeric rate ends that configuration's scope. A new
      // data/stop-bit group starts a fresh statement after the separator.
      for (const match of preceding.reverse()) {
        const gap = text.slice(match.index + match[0].length, right).replace(/\buart(?:[ \t]*\d+)?\b/gi, '');
        if (/\d/.test(gap)) break;
        local.push(...frameSettings(match[0]));
        right = match.index;
      }
      const inherited = frameSettings(context);
      return requested.every(setting => {
        const named = local.filter(value => value.kind === setting.kind);
        const actual = named.length ? named : inherited.filter(value => value.kind === setting.kind);
        return actual.length > 0 && actual.every(value => value.value === setting.value);
      });
    }
    /** @param {string} value */
    const hasFrame = value => /数据位|停止位|校验位|\d+\s*位\s*(?:数据|停止|校验)|\b(?:data|stop|parity)\s*bits?\b/i.test(value);
    /** A generic support verb may inherit the baud role only when its
     * subject is implicit or consists of the UART and framing qualifiers.
     * Reject arbitrary property names, not just known throughput terms.
     * @param {string} prefix */
    function baudContinuation(prefix) {
      const remainder = prefix.replace(frameNumber, '').replace(/\buart(?:[ \t]*\d+)?\b/gi, '')
        .replace(baudField, '').replace(/(?:情况下|条件下|该(?:串口|接口|配置)?|此(?:串口|接口|配置)?|本(?:串口|接口)|目前|默认|可以|仅|只|还|也|均|在|当|的|时|可)/g, '')
        .replace(/\b(?:the|it|at|with|and|when|also|only|currently)\b/gi, '').replace(/[\s、:：()（）]+/g, '');
      return !remainder;
    }
    /** @typedef {{min:number,max:number,integer:boolean}} BaudRange */
    /** @typedef {{positive:Set<number>,negative:Set<number>,ranges:BaudRange[]}} BaudEvidence */
    /** Extract exact values, polarity, and explicitly continuous ranges.
     * A number with bps in a different clause may be throughput, not baud.
     * @param {string} text @param {string} [context] @param {FrameSetting[]} [frames] @returns {BaudEvidence} */
    function baudEvidence(text, context = '', frames = []) {
      const value = text.normalize('NFKC'), positive = new Set(), negative = new Set();
      /** @type {BaudRange[]} */
      const ranges = [];
      const startsFrame = new RegExp('^(?:' + frameNumber.source + ')', 'i');
      /** @type {{start:number,end:number,denied:boolean}[]} */
      const claimed = [];
      const label = /(?:波特率|\bbaud(?:\s+rates?)?\b)\s*(?:(?:范围|选项|可选值|可选|包括|不支持|不允许|支持|允许|设置为|配置为|可设置(?:为)?|可配置(?:为)?|默认|最大|最小|从|分别为|分别是|分别|为|是|有|are\b|is\b|of\b|[:：=])\s*)*/gi;
      const number = /^(\d+(?:\.\d+)?)(?:\s*([km]?(?:bps|baud)|bit\/s|比特\/秒))?(?![\d.])(?=\s*(?:$|[、，,；;。.!！~～至到/–—)-]|波特率|(?:and|or)\b|(?:共|合计)?\s*[一二三四五六七八九十两\d]+\s*(?:档|种|项|组)(?:$|\s|[、，,；;。.!！]))|\s+\d)/i;
      const continuous = /^(\d+(?:\.\d+)?)(?:\s*([km]?(?:bps|baud)|bit\/s|比特\/秒))?\s*(?:至|到|~|～|–|—|-)\s*(\d+(?:\.\d+)?)(?:\s*([km]?(?:bps|baud)|bit\/s|比特\/秒))?\s*(?:[,，]\s*(?=(?:该|此|上述)?(?:范围|区间)(?:内|之间|间)))?(?:该|此|上述)?(?:范围|区间)?(?:内|之间|间)?\s*(?:的)?\s*(?:可以|可)?\s*(?:配置|设置|使用)?\s*[（(]?\s*(?:任意|任何|所有)\s*(整数|整型值|数值|值|波特率)/i;
      /** @param {string} rest @param {boolean} denied */
      function extract(rest, denied) {
        rest = rest.trimStart().replace(/^\d+\s*(?:档|种|个|级|项|组)\s*[,，]\s*(?:分别为|分别是|分别|包括)\s*/, '');
        const start = value.length - rest.length;
        const interval = continuous.exec(rest);
        if (interval && !denied) {
          const [min, max] = normalizedRateSeries([{ number: interval[1], unit: interval[2] }, { number: interval[3], unit: interval[4] }]);
          if (min && max >= min) {
            if (matchesRateFrames(value, start, context, frames)) {
              ranges.push({ min, max, integer: /整数|整型/.test(interval[5]) });
              positive.add(min);
              positive.add(max);
            }
            claimed.push({ start, end: start + interval[0].length, denied });
            return true;
          }
        }
        // Validate a whole numeric series before committing any of its
        // members: in "4096、8192 字节", the trailing unit applies to
        // both numbers, so even the first is not a baud value.
        const parsed = [];
        let end = start;
        while (rest) {
          const match = number.exec(rest);
          if (!match) {
            if (/^\d/.test(rest)) return false;
            break;
          }
          end = value.length - rest.length + match[0].length;
          parsed.push({ number: match[1], unit: match[2] });
          const tail = rest.slice(match[0].length);
          if (/^\s*(?:(?:共|合计)\s*)?[一二三四五六七八九十两\d]+\s*(?:档|种|项|组)(?:$|\s|[、，,；;。.!！])/.test(tail)) break;
          const separator = /^(?:\s*[,，、/~～至到–—-]\s*|\s+(?:and|or)\s+|\s+(?=\d))/i.exec(tail);
          if (!separator) break;
          const continuation = tail.slice(separator[0].length);
          // A following frame configuration is a different statement, even
          // if its first word is numeric (e.g. "8 位数据").
          if (/[,，、]/.test(separator[0]) && startsFrame.test(continuation)) break;
          rest = continuation;
        }
        const resolved = normalizedRateSeries(parsed).filter(Boolean);
        if (matchesRateFrames(value, start, context, frames)) for (const rate of resolved) (denied ? negative : positive).add(rate);
        if (resolved.length) claimed.push({ start, end, denied });
        return resolved.length > 0;
      }
      for (const match of value.matchAll(label)) {
        const before = value.slice(0, match.index).split(/[,，；;]/).pop() || '';
        const denied = negativeRate.test(match[0]) || /(?:不支持|不允许|\bdoes not support)\s*(?:的)?\s*$/i.test(before);
        extract(value.slice(match.index + match[0].length), denied);
      }
      // Bind implicit support verbs to a local parameter context. An
      // intervening unrelated clause clears inherited baud scope.
      let active = baudField.test(context), activeDenial = false;
      for (const clause of value.matchAll(/[^,，；;]+/g)) {
        const local = clause[0], explicit = baudField.test(local);
        const framed = hasFrame(local) && baudContinuation(local);
        let connected = false, denial = explicit && negativeRate.test(local);
        for (const match of local.matchAll(rateAction)) {
          const actionStart = clause.index + match.index;
          // A prior parsed value in this clause can end a frame statement
          // before an ideographic comma or conjunction starts the next.
          const priorEnd = claimed.reduce((end, span) => span.end <= actionStart && span.end > end ? span.end : end, clause.index);
          const prefix = local.slice(priorEnd - clause.index, match.index).replace(/^\s*[,，、]*(?:而|以及|或)?\s*/, '');
          const localTail = local.slice(match.index + match[0].length);
          if (unrelatedRate.test(prefix) || unrelatedRate.test(localTail) || !baudContinuation(prefix)) continue;
          if (!active && !connected && !baudField.test(prefix) && !hasFrame(prefix) && !baudField.test(localTail) && !explicitBaudUnit.test(localTail)) continue;
          const offset = clause.index + match.index + match[0].length;
          denial = negativeRate.test(match[0]);
          connected = extract(value.slice(offset), denial) || connected;
        }
        // A bare range/list under an explicit baud heading or a connected
        // preceding clause may also carry baud values.
        const bare = /^\s*(?:uart(?:[ \t]*\d+)?\b\s*)?(?=\d)/i.exec(local);
        if (active && bare && !startsFrame.test(local.slice(bare[0].length))) {
          const offset = clause.index + bare[0].length;
          const previous = claimed.find(span => span.start <= offset && offset < span.end);
          // The preceding list has already supplied this value and polarity.
          denial = previous?.denied ?? activeDenial;
          connected = Boolean(previous) || extract(value.slice(offset), denial) || connected;
        }
        active = explicit || framed || connected;
        activeDenial = active && denial;
      }
      // Explicit "921600 baud" is meaningful without a field label; retain
      // a denial in the same clause instead of treating it as support.
      for (const match of value.matchAll(/(?<![a-z0-9.])(\d+(?:\.\d+)?)\s*([km]?baud)\b/gi)) {
        if (claimed.some(span => span.start <= match.index && match.index < span.end)) continue;
        const rate = rateValue(match[1], match[2]);
        const before = value.slice(0, match.index).split(/[,，；;]/).pop() || '';
        const after = value.slice(match.index + match[0].length).split(/[,，；;]/)[0];
        if (rate && matchesRateFrames(value, match.index, context, frames)) (negativeRate.test(before) || negativeRate.test(after) ? negative : positive).add(rate);
      }
      return { positive, negative, ranges };
    }
    /** @param {string} text */
    function requestedBaud(text) {
      const detail = text.replace(/\buart(?:[ \t]*\d+)?\b/gi, '');
      const withoutFrame = detail.replace(frameNumber, ' ');
      // Only infer a bare UART rate for a direct support question or a
      // serial-framing question, not an arbitrary numeric capability.
      const explicit = baudField.test(detail);
      const framed = hasFrame(detail) && /支持|允许|\bsupports?\b/i.test(withoutFrame);
      if (!explicit && !framed && !/^\s*(?:的)?\s*(?:是否|能否|能不能|可否)?\s*(?:支持|可以|能用|support(?:s)?)\s*\d+(?:\.\d+)?\s*(?:[km]?(?:bps|baud))?\s*(?:吗|[?？。])?\s*$/i.test(detail)) return null;
      const rates = [...new Set(normalizedRateSeries([...withoutFrame.matchAll(/(?<![a-z0-9.])(\d+(?:\.\d+)?)(?:\s*([km]?(?:bps|baud)|bit\/s|比特\/秒))?/gi)]
        .map(match => ({ number: match[1], unit: match[2] }))).filter(Boolean))];
      return explicit || rates.length ? rates : null;
    }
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
    return '(' + createSearchEngine.toString() + ')((' + retrieval.createSdkSearch.toString() + ')(),' + JSON.stringify(defaultProfile) + ',' + validator + ')';
  }
  // Bump for user-visible changes to query interpretation, ranking or evidence.
  const api = { createSearchEngine, runtimeSource, rulesVersion: '1.0.10' };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeSearch = api;
})(typeof window === 'undefined' ? globalThis : window);

