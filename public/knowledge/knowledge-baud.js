// @ts-check
'use strict';
(function (root) {
  // Self-contained for the offline reader, which embeds the factory source.
  function createBaudRules() {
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
    /** @typedef {import('./knowledge-contracts').FrameSetting} FrameSetting */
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
    return { baudField, frameSettings, hasFrame, requestedBaud, baudEvidence };
  }
  const api = { createBaudRules };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeBaud = api;
})(typeof window === 'undefined' ? globalThis : window);
