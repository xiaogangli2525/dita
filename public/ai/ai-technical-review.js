// @ts-check
'use strict';
(function (root) {
  const xml = typeof module !== 'undefined' ? require('../xml-source') : root.DitaXmlSource;
  const { decode } = typeof module !== 'undefined' ? require('../manual-core') : root.DitaManualCore;
  /** @typedef {import('./ai-contracts').AiAppliedResult['changes'][number]} Change
   * @typedef {import('../data-contracts').XmlSourceElement} ElementToken */
  // Keep order, case and repetitions. A word boundary would miss units in 100ms.
  /** @type {[string, RegExp][]} */
  const technicalPatterns = [
    ['AT 命令变化', /\bAT[+^%][A-Za-z0-9_]+(?:=\?|\?)?/gi],
    ['型号名称变化', /\b(?:ML|MN|MR|M)\d{2,5}[A-Za-z0-9-]*/g],
    ['数值或范围变化', /[+−-]?(?:0x[\da-f]+|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)/gi],
    ['单位变化', /毫秒|微秒|纳秒|秒|分钟|小时|字节|比特|毫伏|伏特|毫安|摄氏度|[%％℃‰]|(?<![a-zA-Z_])(?:°C|[munµμ]?s|min|[kKMGT]?i?[Bb](?:ps|\/s)?|bytes?|bits?|[kKMG]?Hz|[mµμ]?[AVW]|dBm|dB|baud)(?![a-zA-Z_])/g],
    ['能力或约束措辞变化', /不支持|支持|不允许|允许|禁止|必须|默认|最大|最小|仅|不可|不能|无需|不得|未|不|无|除外|适用|可选|全部|所有|\b(?:not|never|must)\b/gi],
    ['接口或标识符变化', /\b(?:[a-zA-Z_]\w*_\w+|[a-zA-Z_]\w*(?=\())\b/g],
    ['协议或接口类型变化', /(?<!AT[+^%])\b(?:HTTPS?|MQTTS?|TCPS?|UDP|TLS|SSL|FTPS?|UART|USART|SPI|I2C|USB|GPIO|IPv[46])\b/gi],
    ['返回结果变化', /成功|失败|错误|有效|无效|\b(?:OK|ERROR|NULL|true|false|success|failure)\b/gi],
    ['比较条件变化', /!=|[<>≤≥≠=]+|大于|小于|等于|超过|至少|至多/g],
  ];
  /** @param {string} before @param {string} after */
  function technicalChanges(before, after) {
    return technicalPatterns.filter(([, pattern]) =>
      JSON.stringify(before.match(pattern) || []) !== JSON.stringify(after.match(pattern) || [])
    ).map(([label]) => label);
  }

  // A selection may contain only the G in ML307G, or a command may span
  // several inline elements. Read the neighbours locally, never enlarge the
  // provider's selection or use these offsets to write the XML.
  const inline = new Set('ph b i u tt sup sub codeph apiname keyword varname parmname userinput systemoutput term'.split(' '));
  /** @param {string} source @param {Change[]} changes */
  function review(source, changes) {
    if (!changes.length) return;
    const sorted = [...changes].sort((a, b) => a.start - b.start);
    let index = 0;
    /** @type {(string|Change)[]} */
    let run = [];
    function finish() {
      if (run.some(piece => typeof piece !== 'string')) checkRun(run);
      run = [];
    }
    /** @param {ElementToken} node */
    function visit(node) {
      const boundary = !inline.has(node.name) ||
        ['product', 'platform', 'audience', 'otherprops', 'props', 'conref', 'conkeyref', 'keyref'].some(key => node.attrs[key]);
      if (boundary) finish();
      for (const child of node.children) {
        if (child.kind === 'element') { visit(child); continue; }
        if (child.kind !== 'text' && child.kind !== 'cdata') { finish(); continue; }
        const literal = child.kind === 'cdata';
        const start = child.start + (literal ? 9 : 0), end = child.end - (literal ? 3 : 0);
        const read = (/** @type {string} */ value) => literal || !value.includes('&') ? value : decode(value);
        const change = sorted[index];
        if (change && change.start >= start && change.end <= end) {
          run.push(read(source.slice(start, change.start)), change, read(source.slice(change.end, end)));
          index++;
        } else run.push(read(source.slice(start, end)));
      }
      if (boundary) finish();
    }
    visit(xml.inspectSource(source));
    if (index !== changes.length) throw Error('无法核对修改位置，请重新选择正文');
  }

  // Compare one change at a time with the other fragments held fixed. Check
  // both contexts so splitting a new symbol over two edits cannot hide it.
  /** @param {(string|Change)[]} run */
  function checkRun(run) {
    const context = 80;
    for (const key of /** @type {const} */ (['text', 'after'])) {
      let left = '';
      for (const [i, piece] of run.entries()) {
        if (typeof piece === 'string') { left = (left + piece.slice(-context)).slice(-context); continue; }
        let right = '';
        for (let j = i + 1; j < run.length && right.length < context; j++) {
          const next = run[j];
          right += (typeof next === 'string' ? next : next[key]).slice(0, context - right.length);
        }
        const flags = technicalChanges(left + piece.text + right, left + piece.after + right);
        if (key === 'text') piece.reviewFlags = technicalChanges(piece.text, piece.after);
        if (flags.some(flag => !piece.reviewFlags.includes(flag))) {
          if (key === 'text') piece.reviewContext = { left, right };
          piece.reviewFlags = [...new Set([...piece.reviewFlags, ...flags])];
        }
        left = (left + piece[key].slice(-context)).slice(-context);
      }
    }
  }
  const api = { review };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaAiTechnicalReview = api;
})(typeof window === 'undefined' ? globalThis : window);
