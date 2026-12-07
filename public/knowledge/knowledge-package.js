// @ts-check
'use strict';
(function (root) {
  const reader = typeof module !== 'undefined' ? require('./knowledge-reader') : root.DitaKnowledgeReader;
  const search = typeof module !== 'undefined' ? require('./knowledge-search') : root.DitaKnowledgeSearch;
  const zip = typeof module !== 'undefined' ? require('./knowledge-zip') : root.DitaKnowledgeZip;
  const limits = typeof module !== 'undefined' ? require('./knowledge-limits') : root.DitaKnowledgeLimits;
  const semanticData = typeof module !== 'undefined' ? require('./knowledge-semantic') : root.DitaKnowledgeSemantic;
  /** @param {string} model @param {string} sdkVersion @param {boolean} hasSemantic */
  function createReadme(model, sdkVersion, hasSemantic) {
    return [
      'Blink 离线知识库 · 使用指南',
      '',
      '型号：' + model,
      'SDK 版本：' + sdkVersion,
      '语义索引：' + (hasSemantic ? '已包含' : '未包含'),
      '',
      '一、直接阅读（无需安装环境）',
      '完整解压本 ZIP，双击 docs/index.html，即可离线查看手册、目录、图片与关键词检索。',
      '本次导出的文档数据和索引位于 docs 文件夹；CLI 程序和推理环境通过下述配套阅读器提供。',
      '使用语义检索需要带语义索引的知识库。若上方显示未包含，请向发布人员获取勾选“附带离线语义索引”后导出的版本。',
      '',
      '二、新电脑首次安装 · Windows x64',
      '完全离线安装（推荐）：',
      '1. 向发布人员获取配套 Blink-KB-Windows-x64-Setup.zip，解压到可写目录。',
      '2. 将本知识库解压出的整个 docs 文件夹放入安装包中的 blink-kb 文件夹。安装目录应包含：',
      '   blink-kb\\docs\\index.html',
      '   blink-kb\\docs\\knowledge.json',
      '   blink-kb\\setup-reader.cmd',
      '   blink-kb-runtime\\python\\python.exe（与 blink-kb 同级）',
      '3. 双击 blink-kb\\setup-reader.cmd。配套安装包已带 Python、检索依赖和 bge-small-zh-v1.5 模型，等待“安装验证完成”。首次安装验证使用含语义索引的文档。',
      '',
      '已有 Python 的联网电脑也可使用轻量安装：',
      '1. 安装 Windows x64 CPython 3.12，并准备 Blink-KB-Windows-x64-Client-Update.zip。',
      '2. 将客户端更新包的内容解压至 blink-kb，放入本包的 docs。在 blink-kb 同级放置原始 Blink-KB-Models-bge-small-zh-v1.5.zip，已有校验通过的模型可直接复用。',
      '3. 双击 setup-reader.cmd，程序会在专用 .venv 中安装锁定的 Python 依赖并验证本地模型。已准备本地 wheelhouse 时也可离线安装。',
      '',
      '三、已经安装阅读器的电脑',
      '备份旧 docs，再将新版完整 docs 放入原 blink-kb 目录，启动脚本、Python 环境和模型均可复用。',
      '如需保留多份知识库，可以通过 --kb 指定其他解压目录或 ZIP，无需反复安装环境。',
      '',
      '四、打开网页语义检索',
      '使用含语义索引的知识库，双击 blink-kb\\blink-reader.cmd。',
      '浏览器打开窗口显示的 http://127.0.0.1:... 地址，确认勾选“本机语义检索”，输入问题后按 Enter。',
      '结果上方显示“本机混合搜索”即完成语义查询。保持命令窗口运行；退出时按 Ctrl+C。',
      '也可在已安装的 blink-kb 目录打开 PowerShell，启动另一个已解压知识库：',
      '  .\\blink-kb.cmd --kb "D:\\其他知识库\\docs" --serve',
      '',
      '五、使用命令行 CLI（在 blink-kb 目录打开 PowerShell）',
      '查看当前知识库、手册和原文：',
      '  .\\blink-kb.cmd --kb ".\\docs" --info',
      '  .\\blink-kb.cmd --kb ".\\docs" --list',
      '  .\\blink-kb.cmd --kb ".\\docs" "支持多少串口"',
      '  .\\blink-kb.cmd --kb ".\\docs" "支持多少串口" --search lexical',
      '  .\\blink-kb.cmd --kb ".\\docs" "支持多少串口" --search semantic',
      '  .\\blink-kb.cmd --kb ".\\docs" "支持多少串口" --search hybrid --limit 5 --json',
      '默认 auto 有兼容语义索引时使用混合检索，否则使用关键词。可按自己的手册内容替换示例问题。',
      '复制 --list 返回的手册 ID，通过 --manual 限定手册；复制搜索结果的完整章节 ID，通过 --get 读取原文：',
      '  .\\blink-kb.cmd --kb ".\\docs" "搜索问题" --manual "手册ID"',
      '  .\\blink-kb.cmd --kb ".\\docs" --get "手册ID#章节锚点" --json',
      '  .\\blink-kb.cmd --help',
      'CLI 也可通过 --kb 直接指定知识库 ZIP。已集成团队 Blink CLI 的环境使用：',
      '  blink-cli kb --kb ".\\docs" "支持多少串口" --search semantic',
      '',
      '六、常见问题',
      '双击静态 index.html 没有语义选项：请按照第四节启动本机阅读器。',
      '找不到 blink-reader.cmd 或 blink-kb.cmd：请先准备第二节所述配套安装包。',
      '找不到模型：BLINK_MODELS 应指向包含 Xenova 文件夹的父目录。可使用 install-model.cmd 校验并恢复模型。',
      'DLL 加载失败：请 IT 检查 Microsoft Visual C++ v14 x64 运行库及 Python 架构。',
      '路径或版本不一致：使用 --kb 指定正确目录。若安装验证提示 BLINK_KB 指向其他手册，可在 PowerShell 执行 Remove-Item Env:BLINK_KB 后重新运行 setup-reader.cmd。',
      '',
      '发布人员可从 DITA 仓库通过 master 的 Editor regression tests 工作流 Artifacts 获取配套 Windows Setup 和 Client-Update。另行提供模型 ZIP 时需保留原文件名。',
      '本包固定为上述型号和 SDK 版本。来源及发布日期见 docs/manifest.json。请整体移动 docs 文件夹。',
      ''
    ].join('\n');
  }
  /** @param {import('./knowledge-contracts').KnowledgeManual[]} manuals */
  function collectCommon(manuals) {
    /** @type {Map<string, {manual:import('./knowledge-contracts').KnowledgeManual, item:import('./knowledge-contracts').FrontCandidate}[]>} */
    const groups = new Map();
    for (const manual of manuals) for (const item of manual.frontCandidates || []) {
      if (!manual.body.includes(item.html) || !item.ids.length || item.ids[0] !== item.anchor) continue;
      const grouping = item.title === '修订记录' ? manual.id + '/' + item.anchor : item.signature;
      const group = groups.get(grouping) || []; group.push({ manual, item }); groups.set(grouping, group);
    }
    /** @type {import('./knowledge-contracts').CommonChapter[]} */
    const chapters = [];
    for (const group of groups.values()) {
      const first = group[0].item;
      if ((group.length < 2 && first.title !== '修订记录') || new Set(group.map(member => member.manual.id)).size !== group.length) continue;
      const key = 'common/' + first.anchor;
      for (const member of group) {
        const { manual, item } = member;
        const at = manuals.findIndex(row => row.id === manual.id), current = manuals[at];
        manuals[at] = { ...current, body: current.body.replace(item.html, ''),
          toc: current.toc.filter(entry => entry.anchor !== item.anchor),
          entries: current.entries.map(entry => entry.anchor === item.anchor && first.title !== '修订记录' ? { ...entry, sharedKey: key } : entry) };
      }
      chapters.push({ title: first.title, body: first.display, sources: group.map(({ manual, item }) => ({ manualId: manual.id, ids: item.ids, positions: item.positions })) });
    }
    return chapters;
  }
  /** @param {import('./knowledge-contracts').KnowledgeRequest} request
   * @param {(progress:import('./knowledge-contracts').PublishProgress)=>void} [onProgress]
   * @param {{takeOwnership?:boolean}} [options] The Worker already owns a structured clone. */
  function preparePackage({ title, model, sdkVersion, manuals, mergeFrontMatter = true, generatedAt = new Date().toISOString() }, onProgress = () => {}, { takeOwnership = false } = {}) {
    onProgress({ stage: 'validate' });
    title = String(title || '').trim(); model = String(model || '').trim(); sdkVersion = String(sdkVersion || '').trim();
    if (!title || title.length > 160 || !sdkVersion || sdkVersion.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u.test(model)) throw new Error('请填写标题、有效型号和 SDK 版本');
    if (!manuals?.length || manuals.length > 30) throw new Error('请加入 1～30 份手册');
    const ids = new Set(); let size = 0;
    for (const manual of manuals) {
      if (!/^m-[a-f0-9]{12,64}$/.test(manual.id) || ids.has(manual.id) || manual.model !== model || !manual.entries?.length || !manual.body || !manual.html) throw new Error('手册型号、内容或标识不一致，请重新加入');
      if (manual.staleMetadata?.length) throw new Error('检索属性已过期，请在集合中核对：' + manual.title);
      ids.add(manual.id); size += zip.textBytes(manual.html) + zip.textBytes(manual.body) + zip.textBytes(JSON.stringify(manual.entries));
    }
    if (size > limits.SOURCE_BYTES) throw new Error('本版知识库内容超过 40 MB，请减少手册后重试');
    if (!takeOwnership) manuals = structuredClone(manuals);
    const combined = [...manuals];
    const commonChapters = mergeFrontMatter && combined.length > 1 ? collectCommon(combined) : [];
    manuals = combined;
    /** @template T @param {T} value @returns {T} */
    function freeze(value) {
      if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
      return value;
    }
    const engine = search.createSearchEngine();
    const manifest = { schema: 1, title, model, sdkVersion, generatedAt, renderer: 'offline-knowledge-v1', mergeFrontMatter, search: { schema: 2, engine: 'sdk-search-' + engine.engineVersion, rulesVersion: search.rulesVersion },
      manuals: manuals.map(manual => ({ id: manual.id, title: manual.title, version: manual.version, model, capturedAt: manual.capturedAt,
        mode: manual.mode || 'other', module: manual.module || manual.title, searchEntries: manual.entries.map(entry => ({ sourcePath: entry.sourcePath || '', fingerprint: entry.fingerprint || '', kind: entry.kind || 'guide', aliases: entry.aliases || [], definedSymbols: entry.definedSymbols || [] })),
        file: 'manuals/' + manual.id + '.html', chapters: manual.entries.length, source: manual.source, report: manual.report, htmlSha256: manual.htmlSha256 })) };
    /** @type {import('./knowledge-contracts').KnowledgeBook} */
    const book = { schema: 1, searchRulesVersion: search.rulesVersion, title, model, sdkVersion, generatedAt, index: { schema: 2, compiled: {} }, ...(mergeFrontMatter && manuals.length > 1 ? { commonChapters } : {}), manuals: manuals.map(manual => ({ id: manual.id, title: manual.title,
      version: manual.version, ...(mergeFrontMatter && manuals.length > 1 ? { scopeSummary: manual.frontCandidates?.find(item => item.title === '适用型号')?.scopeSummary } : {}), mode: manual.mode || 'other', module: manual.module || manual.title, body: manual.body, toc: manual.toc, entries: manual.entries,
      source: { repository: manual.source.repository, commit: manual.source.commit, dirty: manual.source.dirty } })) };
    const records = book.manuals.flatMap(manual => manual.entries.map(entry => ({ ...entry, manualId: manual.id, manualTitle: manual.title, mode: manual.mode, module: manual.module })));
    onProgress({ stage: 'index' });
    book.index = engine.build(records);
    freeze(book); freeze(manifest); freeze(manuals);
    onProgress({ stage: 'render' });
    const html = reader.renderPage(book);
    /** @param {import('./knowledge-semantic').SemanticIndex['profile']} profile
     * @param {number} chunks
     * @param {import('./knowledge-semantic').SemanticIndex['schema']} schema */
    function manifestIndex(profile, chunks, schema) {
      return { profile, chunks, ...(schema === semanticData.COMPACT_SCHEMA ? { vectorEncoding: semanticData.vectorEncoding(schema) } : {}) };
    }
    /** @param {import('./knowledge-semantic').SemanticIndex} [semantic] */
    function filesFor(semantic) {
      const readme = createReadme(model, sdkVersion, Boolean(semantic));
      const finalManifest = semantic ? freeze({ ...manifest, semantic: manifestIndex(structuredClone(semantic.profile), semantic.chunks.length, semantic.schema) }) : manifest;
      // CLI data contains chapter text and provenance; its index is built at query time.
      const cliBook = { schema: book.schema, searchRulesVersion: book.searchRulesVersion, title: book.title, model: book.model, sdkVersion: book.sdkVersion,
        generatedAt: book.generatedAt, ...(semantic ? { semantic } : {}), manuals: book.manuals.map(manual => ({
          id: manual.id, title: manual.title, version: manual.version, mode: manual.mode, module: manual.module,
          entries: manual.entries, source: manual.source
        })) };
      const files = [{ name: 'docs/index.html', content: html }, { name: 'docs/manifest.json', content: JSON.stringify(finalManifest, null, 2) },
        { name: 'docs/knowledge.json', content: JSON.stringify(cliBook) },
        { name: 'docs/README.txt', content: readme }, { name: 'README.txt', content: readme },
        ...manuals.map(manual => ({ name: 'docs/manuals/' + manual.id + '.html', content: manual.html }))];
      return { files, manifest: finalManifest };
    }
    const baseline = filesFor();
    const baselineBytes = zip.measureFiles(baseline.files);
    // The uncompressed budget excludes semantic JSON and the decimal chunk count.
    // The server adds these from its prepared chunks before starting inference.
    function archiveOverhead(compact = false) {
      const nextManifest = { ...manifest, semantic: manifestIndex(semanticData.PROFILE, 0, compact ? semanticData.COMPACT_SCHEMA : 1) };
      const readmeDelta = 2 * (zip.textBytes(createReadme(model, sdkVersion, true)) - zip.textBytes(createReadme(model, sdkVersion, false)));
      return baselineBytes + readmeDelta + zip.textBytes(JSON.stringify(nextManifest, null, 2)) - zip.textBytes(baseline.files[1].content) + zip.textBytes(',"semantic":') - 1;
    }
    /** @param {import('./knowledge-contracts').SemanticEstimate} [estimate] */
    function measure(estimate) {
      let bytes = baselineBytes;
      if (estimate) {
        if (JSON.stringify(estimate.profile) !== JSON.stringify(semanticData.PROFILE) ||
            (estimate.schema !== undefined && estimate.schema !== 1 && estimate.schema !== semanticData.COMPACT_SCHEMA) ||
            !Number.isSafeInteger(estimate.chunks) || estimate.chunks < 0 || estimate.chunks > 12000 ||
            !Number.isSafeInteger(estimate.bytes) || estimate.bytes < 0) throw Error('语义容量核算结果无效');
        bytes = archiveOverhead(estimate.schema === semanticData.COMPACT_SCHEMA) + String(estimate.chunks).length + estimate.bytes;
      }
      onProgress({ stage: 'capacity', bytes, limit: limits.ARCHIVE_BYTES });
      limits.assertReadable(bytes, '知识库 ZIP');
      return { bytes, limit: limits.ARCHIVE_BYTES, sourceBytes: size };
    }
    /** @param {import('./knowledge-semantic').SemanticIndex} [semantic]
     * @param {{compact?:boolean}} [options] */
    function build(semantic, { compact = false } = {}) {
      onProgress({ stage: 'verify' });
      if (semantic && compact) semantic = semanticData.compactIndex(records, semantic);
      else if (semantic) semanticData.validate(records, semantic);
      const result = semantic ? filesFor(semantic) : baseline;
      const bytes = zip.measureFiles(result.files);
      onProgress({ stage: 'capacity', bytes, limit: limits.ARCHIVE_BYTES });
      limits.assertReadable(bytes, '知识库 ZIP');
      onProgress({ stage: 'archive', done: 0, total: result.files.length });
      const archive = zip.createZip(result.files, (done, total) => onProgress({ stage: 'archive', done, total }));
      const safe = (/** @type {string} */ value) => value.replace(/[^\p{L}\p{N}._-]/gu, '-');
      return { html, manifest: result.manifest, book, zip: archive, filename: safe(model) + '-SDK-' + safe(sdkVersion) + '-knowledge-base.zip' };
    }
    return { html, book, manuals, build, measure, archiveOverhead };
  }

  /** @param {import('./knowledge-contracts').KnowledgeRequest} request */
  function buildPackage(request) { return preparePackage(request).build(request.semantic); }
  const api = { preparePackage, buildPackage, createReadme };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgePackage = api;
})(typeof window === 'undefined' ? globalThis : window);

