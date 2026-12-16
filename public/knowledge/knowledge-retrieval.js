// @ts-check
'use strict';
// Adapted from the user-provided SDK_Offline_Docs_Starter search 1.1.0.
// Kept as a pure factory so one engine serves build-time and offline queries.
(function (root) {
  /** @typedef {import('./knowledge-retrieval').SdkRecord} Row */
  /** @typedef {import('./knowledge-retrieval').SdkHit & {_index:number}} Ranked */
  /** @typedef {Record<string,string>} Terms */
  /** @typedef {{dictionary?:readonly string[],stopWords?:readonly string[],synonyms?:Terms,technicalAliases?:Terms,minCoverage?:number}} Options */
  /** @typedef {{manualId?:string,mode?:string,module?:string,limit?:number}} Scope */
  /** @typedef {{text:string,words:Set<string>,grams:Set<string>}} Features */
  /** @typedef {{record:Row,index:number,fields:Record<string, {text:string,words:Set<string>}>,words:Set<string>,grams:Set<string>,
   *   symbols:Set<string>,defined:Set<string>,aliases:Set<string>,module:string,mode:string}} Entry */
  /** @typedef {Map<string,Set<number>>} Postings */
  /** @typedef {{entries:Entry[],postings:Postings,symbols:Postings,suggestions:Map<string,string>}} State */
  /** @typedef {{index:number,title:string,fields:Record<string,string[]>,symbols:string[],defined:string[],aliases:string[],module:string,mode:string}} Saved */
  /** @typedef {{format:string,recordCount:number,fingerprint:string,options:Options,entries:Saved[],
   *   postings:[string,number[]][],suggestions:[string,string][]}} Compiled */
  /** @typedef {{manual:string,moduleName:string,category:string,accepts:(entry:Entry)=>boolean,
   *   suggestions:()=>Map<string,string>,positions:()=>number[]}} Selection */
  function createSdkSearch() {
    "use strict";
  
    var DEFAULT_WORDS = (
      "文件系统 文件 目录 创建 打开 读取 写入 关闭 删除 移动 重命名 文件名 " +
      "错误码 错误 返回值 返回 参数 示例 线程 多线程 多任务 并发 访问 保护 " +
      "阻塞 入口 函数 初始化 同步 刷新 掉电 固件 编译 环境 驱动 下载 上传 " +
      "服务器 日志 抓取 串口 配置 中断 定时器 内存 空间 路径 绝对路径 " +
      "网络 连接 超时 失败 恢复 断开 本地 缓冲 任务 句柄 回调 模组 系统 " +
      "用户 源文件 头文件 数据 保存 读写 性能 注意 设计 开发 接口 挂载 " +
      "目录项 操作 同一 同一个 线程安全 互斥 主动 被动 模式 状态 查询 " +
      "发送 接收 通信 端口 资源 应用 电源 唤醒 休眠 定位 解析 蓝牙 音频 " +
      "响应 结果 覆盖 追加 更新 烧录 版本 工具 空闲 分配 释放 锁 缓冲区 " +
      "数据拨号 PDP APN 激活 拨号 自动联网 网络注册 引脚分配 引脚资源 外设资源 内存资源 " +
      "WebUI 前端 后端 WebServer 交互 定制 开发示例 编译SDK 编译环境 固件下载 下载固件 " +
      "LOG抓取 死机现场 用户调试 入口函数 烧录 上网 证书 配置 查询 环境 分配"
    ).split(/\s+/);
    var STOP_WORDS = (
      "如何 怎样 怎么 为什么 请问 一下 是否 可以 能够 需要 进行 使用 " +
      "处理 问题 这个 那个 里面 相关 关于 时候 一个 什么 的 了 和 与 及 " +
      "或 呢 么 吗 在 把 将 有 时 中 到 为 对 从 下 上 是 要 不 都 不能 无法 为什么 怎么 模块 模组 一直 总是 怎么办 查看 有哪些 多少 哪些 已经 适合 意思 是什么 在哪里 加"
    ).split(/\s+/);
    /** @type {Record<string,number>} */
    var FIELD_WEIGHTS = { title: 9, aliases: 7, symbols: 7, docTitle: 2, text: 1 };
    var INDEX_FORMAT = "sdk-search/1.2.2";
    var TASK_TERMS = new Set(("创建 删除 打开 读取 写入 关闭 移动 重命名 上传 下载 " +
      "初始化 同步 刷新 挂载 分配 释放 失败 超时 阻塞").split(/\s+/));
  
    /** @param {string} value */
    function normalize(value) {
      var text = value == null ? "" : String(value);
      return (text.normalize ? text.normalize("NFKC") : text).toLowerCase().trim();
    }
    /** @param {string} value */
    function technicalTokens(value) {
      return normalize(value).match(/(?:at\+)?[a-z_][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*|-?(?:0x[0-9a-f]+|\d+(?:\.\d+)*)/g) || [];
    }
    /** @param {string} value @param {Terms} [aliases] */
    function normalizeTechnicalTerms(value, aliases = {}) {
      var text = normalize(value);
      Object.keys(aliases || {}).forEach(function (alias) {
        text = text.split(alias).join(" " + aliases[alias] + " ");
      });
      return text.trim();
    }
    // Query routing and candidate generation must use exactly the same rules.
    /** @param {string} query */
    function queryConstraints(query) {
      var raw = normalize(query), numericPattern = /^-?(?:0x[0-9a-f]+|\d+(?:\.\d+)*)$/;
      var numeric = numericPattern.test(raw);
      var symbol = /^(?:at\+)[a-z0-9_]+$/.test(raw) || /^[a-z_][a-z0-9_]*_[a-z0-9_]*$/.test(raw);
      var codes = numeric ? [raw] : /错误|状态码|返回值|结果码|返回|\berror\b|\bstatus\b|\breturn\b/.test(raw)
        ? Array.from(new Set(technicalTokens(raw).filter(function (term) { return numericPattern.test(term); }))) : [];
      return { numeric: numeric, symbol: symbol, codes: codes, requiresLexical: numeric || symbol || codes.length > 0 };
    }
    /** @param {string|readonly string[]|undefined} value @returns {readonly string[]} */
    function array(value) { return Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []; }
    /** @param {string} value */
    function mode(value) {
      value = normalize(value);
      return value === "opencpu" || value === "open cpu" ? "oc" : value;
    }
    /** @param {number|undefined} value @param {number} fallback */
    function clampLimit(value, fallback) {
      return Number.isFinite(Number(value)) ? Math.max(0, Math.min(200, Math.floor(Number(value)))) : fallback;
    }
  
    /** @param {Options} options */
    function makeTokenizer(options) {
      /** @type {Terms} */
      var replacements = Object.assign({ "新建": "创建", "文件夹": "目录" }, options.synonyms || {});
      var replaceKeys = Object.keys(replacements).sort(function (a, b) { return b.length - a.length; });
      /** @param {string} value */
      function canonical(value) {
        var result = normalizeTechnicalTerms(value, options.technicalAliases);
        replaceKeys.forEach(function (key) {
          result = result.split(normalize(key)).join(normalize(replacements[key]));
        });
        return result;
      }
      var trie = Object.create(null);
      /** @param {string} word @param {boolean} stop */
      function addWord(word, stop) {
        word = canonical(word);
        if (!word) return;
        var node = trie;
        for (var i = 0; i < word.length; i++) node = node[word[i]] || (node[word[i]] = Object.create(null));
        node.$ = { word: word, stop: stop };
      }
      DEFAULT_WORDS.concat(array(options.dictionary)).forEach(function (word) { addWord(word, false); });
      STOP_WORDS.concat(array(options.stopWords)).forEach(function (word) { addWord(word, true); });
      /** @param {string} run @param {number} start */
      function wordAt(run, start) {
        var node = trie, found = null;
        for (var i = start; i < run.length && node[run[i]]; i++) {
          node = node[run[i]];
          if (node.$) found = { length: i - start + 1, word: node.$.word, stop: node.$.stop };
        }
        return found;
      }
      /** @param {string} value */
      function features(value) {
        var text = canonical(value), words = /** @type {Set<string>} */ (new Set()), grams = /** @type {Set<string>} */ (new Set());
        var latin = technicalTokens(text);
        latin.forEach(function (word) {
          words.add(word);
          if (word.indexOf("_") >= 0) word.split("_").forEach(function (part) {
            if (part.length > 1 && part !== "cm") words.add(part);
          });
        });
        (text.match(/[\u3400-\u9fff]+/g) || []).forEach(function (run) {
          for (var g = 0; g < run.length - 1; g++) grams.add(run.slice(g, g + 2));
          var at = 0;
          while (at < run.length) {
            var match = wordAt(run, at);
            if (match) {
              if (!match.stop) words.add(match.word);
              at += match.length;
              continue;
            }
            var end = at + 1;
            while (end < run.length && !wordAt(run, end)) end++;
            var unknown = run.slice(at, end);
            // Unknown Chinese phrases use adjacent pairs, avoiding one-character noise.
            if (unknown.length > 1) for (var u = 0; u < unknown.length - 1; u++) words.add(unknown.slice(u, u + 2));
            at = end;
          }
        });
        return { text: text, words: words, grams: grams };
      }
      return { canonical: canonical, features: features };
    }
  
    /** @param {Row} record @param {Map<string,string>} suggestions */
    function collectSuggestions(record, suggestions) {
      /** @param {string} value */
      function add(value) {
        var key = normalize(value);
        if (key && !suggestions.has(key)) suggestions.set(key, String(value));
      }
      array(record.definedSymbols).forEach(add);
      array(record.symbols).forEach(add);
      add(record.title);
      array(record.aliases).forEach(add);
    }

    /** @param {readonly Row[]} records @param {Options} options @param {ReturnType<typeof makeTokenizer>} tokenizer @returns {State} */
    function buildIndex(records, options, tokenizer) {
      var entries = /** @type {Entry[]} */ ([]), postings = /** @type {Postings} */ (new Map()), symbols = /** @type {Postings} */ (new Map());
      var suggestions = new Map();
      /** @param {string} key @param {number} id */
      function post(key, id) {
        var ids = postings.get(key);
        if (!ids) { ids = new Set(); postings.set(key, ids); }
        ids.add(id);
      }
      records.forEach(function (record, index) {
        if (!record || typeof record !== "object") return;
        var fields = /** @type {Record<string,Features>} */ ({
          title: tokenizer.features(record.title),
          aliases: tokenizer.features(array(record.aliases).join(" ")),
          symbols: tokenizer.features(array(record.symbols).concat(array(record.definedSymbols)).join(" ")),
          docTitle: tokenizer.features(record.docTitle),
          text: tokenizer.features(record.text)
        });
        /** @type {Entry} */
        var entry = {
          record: record, index: index, fields: fields,
          words: new Set(), grams: new Set(),
          symbols: new Set(array(record.symbols).concat(array(record.definedSymbols)).map(normalize)),
          defined: new Set(array(record.definedSymbols).map(normalize)),
          aliases: new Set(array(record.aliases).map(tokenizer.canonical)),
          module: normalize(record.module), mode: mode(record.mode)
        };
        Object.keys(fields).forEach(function (field) {
          fields[field].words.forEach(function (term) { entry.words.add(term); });
          fields[field].grams.forEach(function (term) { entry.grams.add(term); });
        });
        entries.push(entry);
        var id = entries.length - 1;
        entry.words.forEach(function (term) { post("w:" + term, id); });
        entry.grams.forEach(function (term) { post("g:" + term, id); });
        entry.symbols.forEach(function (symbol) {
          var ids = symbols.get(symbol);
          if (!ids) { ids = new Set(); symbols.set(symbol, ids); }
          ids.add(id);
        });
        collectSuggestions(record, suggestions);
      });
      return { entries: entries, postings: postings, symbols: symbols, suggestions: suggestions };
    }
  
    /** @param {Options} options */
    function indexingOptions(options) {
      return { dictionary: array(options.dictionary), stopWords: array(options.stopWords), synonyms: options.synonyms || {},
        technicalAliases: options.technicalAliases || {} };
    }
    /** @param {readonly Row[]} records @param {Options} options */
    function fingerprint(records, options) {
      // A cache-invalidation fingerprint, not a security or authenticity signature.
      // Including full records catches ID, content, URL, alias, and metadata changes.
      var text = JSON.stringify([records, indexingOptions(options)]);
      var a = 2166136261, b = 2654435769;
      for (var i = 0; i < text.length; i++) {
        a = Math.imul(a ^ text.charCodeAt(i), 16777619);
        b = Math.imul(b ^ text.charCodeAt(i), 2246822519);
      }
      return text.length + ":" + (a >>> 0).toString(16) + ":" + (b >>> 0).toString(16);
    }
    /** @param {readonly Row[]} records @param {Options} [options] @returns {Compiled} */
    function compile(records, options) {
      if (!Array.isArray(records)) throw new TypeError("SDKSearch.compile expects an array of records");
      options = options || {};
      var settings = indexingOptions(options), state = buildIndex(records, settings, makeTokenizer(settings));
      return {
        format: INDEX_FORMAT,
        recordCount: records.length,
        fingerprint: fingerprint(records, settings),
        options: settings,
        entries: state.entries.map(function (entry) {
          var fields = /** @type {Record<string,string[]>} */ ({});
          Object.keys(FIELD_WEIGHTS).forEach(function (field) { fields[field] = Array.from(entry.fields[field].words); });
          return { index: entry.index, title: entry.fields.title.text, fields: fields,
            symbols: Array.from(entry.symbols), defined: Array.from(entry.defined), aliases: Array.from(entry.aliases),
            module: entry.module, mode: entry.mode };
        }),
        postings: Array.from(state.postings, function (pair) { return [pair[0], Array.from(pair[1])]; }),
        suggestions: Array.from(state.suggestions)
      };
    }
    /** @param {readonly Row[]} records @param {Compiled} compiled @returns {State} */
    function restoreIndex(records, compiled) {
      if (!Array.isArray(compiled.entries) || !Array.isArray(compiled.postings) || !Array.isArray(compiled.suggestions)) {
        throw new Error("Incomplete compiled search index");
      }
      if (compiled.entries.length !== records.filter(function (record) { return record && typeof record === "object"; }).length) {
        throw new Error("Compiled record count differs");
      }
      var symbols = /** @type {Postings} */ (new Map()), seen = new Set();
      var entries = compiled.entries.map(function (saved, id) {
        if (!Number.isInteger(saved.index) || !records[saved.index] || seen.has(saved.index)) throw new Error("Invalid record index");
        seen.add(saved.index);
        var fields = /** @type {Entry["fields"]} */ ({}), words = new Set();
        Object.keys(FIELD_WEIGHTS).forEach(function (field) {
          if (!saved.fields || !Array.isArray(saved.fields[field])) throw new Error("Missing field tokens");
          fields[field] = { words: new Set(saved.fields[field]), text: "" };
          fields[field].words.forEach(function (word) { words.add(word); });
        });
        if (typeof saved.title !== "string" || !Array.isArray(saved.symbols) || !Array.isArray(saved.defined) || !Array.isArray(saved.aliases)) {
          throw new Error("Invalid compiled record");
        }
        fields.title.text = saved.title;
        /** @type {Entry} */
        var entry = { record: records[saved.index], index: saved.index, fields: fields, words: words, grams: new Set(),
          symbols: new Set(saved.symbols), defined: new Set(saved.defined), aliases: new Set(saved.aliases),
          module: saved.module, mode: saved.mode };
        entry.symbols.forEach(function (symbol) {
          var ids = symbols.get(symbol);
          if (!ids) { ids = new Set(); symbols.set(symbol, ids); }
          ids.add(id);
        });
        return entry;
      });
      var postings = new Map();
      compiled.postings.forEach(function (pair) {
        if (!Array.isArray(pair) || typeof pair[0] !== "string" || !/^[wg]:/.test(pair[0]) || !Array.isArray(pair[1])) {
          throw new Error("Invalid posting list");
        }
        var ids = new Set(pair[1]);
        ids.forEach(function (id) {
          if (!Number.isInteger(id) || !entries[id]) throw new Error("Invalid posting reference");
          if (pair[0].slice(0, 2) === "g:") entries[id].grams.add(pair[0].slice(2));
        });
        postings.set(pair[0], ids);
      });
      return { entries: entries, postings: postings, symbols: symbols, suggestions: new Map(compiled.suggestions) };
    }
  
    // Keep these helpers inside the factory: the offline reader embeds its source.
    /** @param {string[]} sorted @param {string} prefix */
    function prefixMatches(sorted, prefix) {
      var lo = 0, hi = sorted.length;
      while (lo < hi) {
        var mid = Math.floor((lo + hi) / 2);
        if (sorted[mid] < prefix) lo = mid + 1;
        else hi = mid;
      }
      var end = lo;
      while (end < sorted.length && sorted[end].startsWith(prefix)) end++;
      return sorted.slice(lo, end);
    }

    // A single lazy scope per engine keeps repeated keystrokes cheap without
    // retaining an extra copy of every manual/module/mode combination.
    /** @param {Entry[]} entries @param {Map<string,string>} allSuggestions @returns {(scope?:Scope)=>Selection} */
    function createScopeLookup(entries, allSuggestions) {
      /** @type {Selection|undefined} */
      var previous;
      return function (settings = {}) {
        settings = settings || {};
        var manual = settings.manualId || "", moduleName = normalize(settings.module || ""), category = mode(settings.mode || "");
        if (moduleName === "*" || moduleName === "all") moduleName = "";
        if (category === "*" || category === "all") category = "";
        if (previous && previous.manual === manual && previous.moduleName === moduleName && previous.category === category) return previous;
        /** @type {number[]|undefined} */
        var positions;
        /** @type {Map<string,string>|undefined} */
        var names;
        var unrestricted = !manual && !moduleName && !category;
        /** @param {Entry} entry */
        function accepts(entry) {
          return (!manual || entry.record.manualId === manual) && (!moduleName || entry.module === moduleName) &&
            (!category || entry.mode === category);
        }
        function scopedPositions() {
          if (!positions) positions = entries.filter(accepts).map(function (entry) { return entry.index; });
          return positions;
        }
        function scopedSuggestions() {
          if (unrestricted) return allSuggestions;
          if (names) return names;
          var current = new Map();
          entries.forEach(function (entry) {
            if (accepts(entry)) collectSuggestions(entry.record, current);
          });
          names = current;
          return names;
        }
        previous = { manual: manual, moduleName: moduleName, category: category, accepts: accepts,
          suggestions: scopedSuggestions, positions: scopedPositions };
        return previous;
      };
    }

    /** @param {readonly Row[]} records @param {Options & {compiled?:Compiled}} [options] */
    function create(records, options = {}) {
      options = options || {};
      if (!Array.isArray(records)) throw new TypeError("SDKSearch.create expects an array of records");
      var compiled = options.compiled;
      // Custom tokenization settings travel with a compiled index. Explicit caller
      // settings override them and invalidate the index when they affect tokens.
      options = Object.assign({}, compiled && compiled.options || {}, options);
      var tokenizer = makeTokenizer(options), state = null, restored = false;
      if (compiled && compiled.format === INDEX_FORMAT && compiled.recordCount === records.length &&
          compiled.fingerprint === fingerprint(records, options)) {
        try { state = restoreIndex(records, compiled); restored = true; }
        catch (_error) { state = null; }
      }
      if (!state) state = buildIndex(records, options, tokenizer);
      var entries = state.entries, postings = state.postings, symbols = state.symbols, suggestions = state.suggestions;
      var symbolNames = Array.from(symbols.keys()).sort();
      var wordNames = Array.from(postings.keys()).filter(function (key) { return key.slice(0, 2) === "w:"; }).map(function (key) { return key.slice(2); });
      /** @type {Map<number,string[]>} */
      var wordNamesByLength = new Map();
      wordNames.forEach(function (word) {
        var bucket = wordNamesByLength.get(word.length);
        if (!bucket) { bucket = []; wordNamesByLength.set(word.length, bucket); }
        bucket.push(word);
      });
      /** @type {Record<string,number>} */
      var averageFieldLengths = {};
      Object.keys(FIELD_WEIGHTS).forEach(function (field) {
        averageFieldLengths[field] = entries.length ? entries.reduce(function (sum, entry) { return sum + entry.fields[field].words.size; }, 0) / entries.length : 1;
      });
  
      var scopeFor = createScopeLookup(entries, suggestions);
      /** @param {Ranked[]} results @param {number} limit */
      function finalize(results, limit) {
        results.sort(function (a, b) { return b.score - a.score || a._index - b._index; });
        var seen = new Set(), output = [];
        for (var i = 0; i < results.length && output.length < limit; i++) {
          var item = results[i], record = item.record;
          var key = record.url || record.id || item._index;
          if (seen.has(key)) continue;
          seen.add(key);
          output.push({ record: record, score: Math.round(item.score * 100) / 100, reason: item.reason, matchedTerms: item.matchedTerms });
        }
        return output;
      }
      /** @param {string} query @param {Scope} [settings] */
      function search(query, settings) {
        settings = settings || {};
        var raw = normalize(query), limit = clampLimit(settings.limit, 20);
        if (!raw || !limit) return [];
        var accepts = scopeFor(settings).accepts;
        var features = tokenizer.features(query), candidates = /** @type {Set<number>} */ (new Set()), exact = symbols.get(raw);
        var constraints = queryConstraints(query), codeQuery = constraints.symbol, numericQuery = constraints.numeric;
        // Known symbols bypass text frequency. A definition always precedes its usages.
        if (exact || codeQuery) {
          var names = exact ? [raw] : prefixMatches(symbolNames, raw);
          /** @type {Ranked[]} */
          var direct = [];
          names.forEach(function (name) {
            symbols.get(name)?.forEach(function (id) {
              var entry = entries[id];
              if (!accepts(entry)) return;
              var defined = entry.defined.has(name), api = /^(api|interface)$/.test(normalize(entry.record.kind));
              direct.push({
                record: entry.record, _index: entry.index,
                score: (exact ? 100000 : 10000) + (defined ? 2000 : api ? 1000 : 0),
                reason: exact ? (defined ? "接口定义精确匹配" : "接口名称精确匹配") : "接口名前缀匹配",
                matchedTerms: [name]
              });
            });
          });
          if (direct.length) return finalize(direct, limit);
          // A misspelled code symbol may not have a prefix hit; let it reach fuzzy token matching.
        }
        if (numericQuery) {
          /** @type {Ranked[]} */
          var numeric = [];
          (postings.get("w:" + raw) || []).forEach(function (id) {
            var entry = entries[id];
            if (accepts(entry)) numeric.push({ record: entry.record, _index: entry.index,
              score: /错误|结果码|返回值/.test(entry.record.title || "") ? 200 : 100,
              reason: "数字精确匹配", matchedTerms: [raw] });
          });
          return finalize(numeric, limit);
        }
        // Codes in an error/status question are evidence constraints, including
        // when the query also contains natural-language words.
        var requiredCodes = constraints.codes;
        if (requiredCodes.some(function (term) { return !postings.has("w:" + term); })) return [];
        features.words.forEach(function (term) {
          (postings.get("w:" + term) || []).forEach(function (id) { candidates.add(id); });
        });
        features.grams.forEach(function (term) {
          (postings.get("g:" + term) || []).forEach(function (id) { candidates.add(id); });
        });
        if (!features.words.size) return [];
        // Lightweight typo tolerance: match a missing query token to indexed terms
        // within one edit. Exact terms always win; short single-character noise is ignored.
        /** @type {Map<number,{queryTerm:string,matchedTerm:string}[]>} */
        var fuzzyByEntry = new Map();
        features.words.forEach(function (term) {
          if (postings.has("w:" + term) || term.length < 2 || term.length > 32 || /^-?\d/.test(term) || /[\u3400-\u9fff]/.test(term)) return;
          for (var length = Math.max(2, term.length - 1); length <= term.length + 1; length++) {
            (wordNamesByLength.get(length) || []).forEach(function (candidateTerm) {
              if (candidateTerm === term || !withinOneEdit(term, candidateTerm)) return;
              (postings.get("w:" + candidateTerm) || []).forEach(function (id) {
                candidates.add(id);
                var pairs = fuzzyByEntry.get(id);
                if (!pairs) { pairs = []; fuzzyByEntry.set(id, pairs); }
                pairs.push({ queryTerm: term, matchedTerm: candidateTerm });
              });
            });
          }
        });
        /** @type {Ranked[]} */
        var results = [], minCoverage = typeof options.minCoverage === "number" ? options.minCoverage : 2 / 3;
        var requiredTasks = Array.from(features.words).filter(function (term) { return TASK_TERMS.has(term); });
        // Long queries must retain their distinctive topic. Otherwise common words
        // such as “同一” and “文件” can make a build guide match a threading question.
        /** @type {string[]} */
        var rareAnchors = [];
        if (features.words.size >= 3) {
          var leastCount = Infinity;
          features.words.forEach(function (term) {
            var count = (postings.get("w:" + term) || new Set()).size;
            if (count > 0) leastCount = Math.min(leastCount, count);
          });
          if (leastCount !== Infinity && leastCount <= Math.max(2, entries.length * 0.1)) {
            features.words.forEach(function (term) {
              if ((postings.get("w:" + term) || new Set()).size === leastCount) rareAnchors.push(term);
            });
          }
        }
        candidates.forEach(function (id) {
          var entry = entries[id];
          if (!accepts(entry)) return;
          if (!requiredCodes.every(function (term) { return entry.words.has(term); })) return;
          var matched = Array.from(features.words).filter(function (term) { return entry.words.has(term); });
          var fuzzyMatches = fuzzyByEntry.get(id) || [];
          var fuzzyQueryTerms = new Set(fuzzyMatches.map(function (item) { return item.queryTerm; }));
          var coverage = (matched.length + fuzzyQueryTerms.size) / features.words.size;
          var aliasExact = entry.aliases.has(features.text);
          var titleExact = entry.fields.title.text === features.text;
          var titlePhrase = features.text.length >= 2 && (entry.fields.title.text.indexOf(features.text) >= 0 ||
            Array.from(features.words).every(function (term) {
              return entry.fields.title.words.has(term) || /^[\u3400-\u9fff]{2,}$/.test(term) && entry.fields.title.text.indexOf(term) >= 0;
            }));
          var needed = features.words.size <= 2 ? 1 : minCoverage;
          if (!aliasExact && !titleExact && (coverage + 1e-9 < needed || (!matched.length && !fuzzyMatches.length))) return;
          if (!aliasExact && !titleExact && !requiredTasks.every(function (term) { return entry.words.has(term); })) return;
          if (!aliasExact && !titleExact && rareAnchors.length && !rareAnchors.some(function (term) { return entry.words.has(term); })) return;
          var score = aliasExact ? 5000 : titleExact ? 6000 : titlePhrase ? 1500 : 0;
          Object.keys(FIELD_WEIGHTS).forEach(function (field) {
            var set = entry.fields[field].words, averageLength = averageFieldLengths[field] || 1;
            var documentLength = set.size, lengthNorm = 1.2 * (0.25 + 0.75 * documentLength / averageLength);
            /** @param {string} term @param {number} boost */
            function addBm25(term, boost) {
              if (!set.has(term)) return;
              var documentFrequency = (postings.get("w:" + term) || new Set()).size;
              var idf = Math.log(1 + (entries.length - documentFrequency + 0.5) / (documentFrequency + 0.5));
              score += FIELD_WEIGHTS[field] * idf * (2.2 / (1 + lengthNorm)) * boost;
            }
            matched.forEach(function (term) { addBm25(term, 1); });
            fuzzyMatches.forEach(function (item) { addBm25(item.matchedTerm, 0.55); });
          });
          var gramHits = 0;
          features.grams.forEach(function (term) { if (entry.grams.has(term)) gramHits++; });
          score += 30 * coverage + Math.min(6, gramHits * 0.3);
          var matchedTerms = matched.concat(fuzzyMatches.map(function (item) { return item.queryTerm + "≈" + item.matchedTerm; }));
          results.push({ record: entry.record, score: score, _index: entry.index,
            reason: aliasExact ? "检索别名匹配" : titleExact || titlePhrase ? "章节标题匹配" : fuzzyMatches.length ? "模糊匹配" : "章节关键词匹配",
            matchedTerms: matchedTerms });
        });
        return finalize(results, limit);
      }
  
      /** @param {string} a @param {string} b */
      function withinOneEdit(a, b) {
        if (Math.abs(a.length - b.length) > 1) return false;
        var i = 0, j = 0, differences = 0;
        while (i < a.length && j < b.length) {
          if (a[i] === b[j]) { i++; j++; continue; }
          if (++differences > 1) return false;
          if (a.length > b.length) i++;
          else if (b.length > a.length) j++;
          else { i++; j++; }
        }
        return differences + (i < a.length || j < b.length ? 1 : 0) <= 1;
      }
      /** @param {string} query @param {number} [requestedLimit] @param {Scope} [settings] */
      function suggest(query, requestedLimit, settings) {
        var q = normalize(query), limit = clampLimit(requestedLimit, 6), found = /** @type {{display:string,priority:number,length:number}[]} */ ([]);
        if (!q || !limit || /^-?\d+$/.test(q)) return [];
        scopeFor(settings).suggestions().forEach(function (display, normalized) {
          var priority = normalized === q ? 0 : normalized.indexOf(q) === 0 ? 1 : normalized.indexOf(q) >= 0 ? 2 : -1;
          if (priority < 0 && q.length >= 5 && /^[a-z0-9_+]+$/.test(q) && withinOneEdit(q, normalized)) priority = 3;
          if (priority >= 0) found.push({ display: display, priority: priority, length: normalized.length });
        });
        found.sort(function (a, b) { return a.priority - b.priority || a.length - b.length || a.display.localeCompare(b.display); });
        return found.slice(0, limit).map(function (item) { return item.display; });
      }
  
      /** @param {Scope} settings */
      function scopedPositions(settings) {
        return scopeFor(settings).positions().slice();
      }
      return { search: search, suggest: suggest, scopedPositions: scopedPositions, count: entries.length, indexStatus: restored ? "restored" : "built" };
    }
    return { create: create, compile: compile, normalize: normalize, normalizeTechnicalTerms: normalizeTechnicalTerms,
      queryConstraints: queryConstraints, version: "1.2.2" };
  }
  const api = { createSdkSearch };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeRetrieval = api;
})(typeof window === 'undefined' ? globalThis : window);

