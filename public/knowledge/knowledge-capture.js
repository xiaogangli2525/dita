// @ts-check
'use strict';
(function (root) {
  const plan = typeof module !== 'undefined' ? require('./knowledge-plan') : root.DitaKnowledgePlan;
  /** @param {import('./knowledge-contracts').CapturePorts} A */
  function createCapture(A) {
    /** @param {string} path
     * @param {{model:string} & Partial<Pick<import('./knowledge-contracts').KnowledgeRecipe,'version'|'filterPath'|'prefixes'|'previous'>>} options
     * @param {AbortSignal} [signal] */
    async function collect(path, { model, version = '', filterPath = '', prefixes = false, previous }, signal) {
      const workspace = A.api.token;
      const snapshot = await A.manual.capture(path, { filterPath, model, includeTopic: plan.includesTopic });
      function check() {
        if (signal?.aborted) throw new Error('已取消加入手册');
        if (workspace !== A.api.token || !A.manual.current(snapshot)) throw new Error('文档或工作区已变化，请重新加入手册');
      }
      check();
      const unsaved = A.manual.saveCandidates(snapshot);
      if (unsaved.length) throw new Error('请先保存手册中的修改：' + unsaved.map(file => file.path).join('、'));
      const prepared = A.manual.prepare(snapshot, model, true, { prefixes, requireNoteReview: true });
      // The selected model scopes Map branches and notes. Reject incompatible
      // conditions in the remaining body before it can enter the search index.
      /** @param {string} path @param {string} content */
      function checkProducts(path, content) {
        const doc = A.ditaCore.parseXml(content);
        for (const node of doc.querySelectorAll('[product]')) {
          const value = node.getAttribute('product') || '';
          if (root.DitaManualCore.productValues(value).some(root.DitaModelDiscovery.isModel) && !root.DitaManualCore.matches([value], model)) throw new Error(path + '：仍有明确属于其它型号的正文，请选择能排除这些内容的 DITAVAL 后重新加入。');
        }
        return doc.documentElement.getAttribute('id') || '';
      }
      const visible = prepared.entries;
      const topicKeys = visible.map(entry => {
        const source = prepared.files.get(entry.path);
        if (!source) throw Error('发布章节缺少来源文件：' + entry.path);
        return [entry.path, checkProducts(entry.path, source.current)];
      });
      for (const note of prepared.noteDefinitions.values()) checkProducts(note.path, note.xml);
      await A.manual.verifyRules(snapshot); check();
      /** @param {string} imagePath @returns {Promise<string>} */
      async function loadImageBytes(imagePath) {
        check();
        const response = await A.api.request('/api/asset?path=' + encodeURIComponent(imagePath), { signal });
        if (!response.ok) throw new Error('图片加载失败：' + imagePath);
        const blob = await response.blob();
        if (blob.size > 20 * 1024 * 1024) throw new Error('图片超过 20 MB：' + imagePath);
        /** @type {string} */
        const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(Error('图片读取失败：' + imagePath)); reader.onerror = () => reject(Error('图片读取失败：' + imagePath)); reader.readAsDataURL(blob); });
        const image = new Image(); image.src = data;
        /** @type {ReturnType<typeof setTimeout>|undefined} */
        let timer;
        try { await Promise.race([image.decode(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('图片解码超时：' + imagePath)), 10000); })]); }
        finally { clearTimeout(timer); }
        check(); return data;
      }
      const topicTitle = !/\.ditamap$/i.test(snapshot.path) && [...A.ditaCore.parseXml(snapshot.content).documentElement.children].find(node => node.localName === 'title')?.textContent?.trim();
      const title = topicTitle || snapshot.map.title || snapshot.path;
      const html = await A.ditaCore.exportMapToHtml({ map: snapshot.map, files: snapshot.files, title, model, version, publicationData: prepared, loadImageBytes });
      await A.manual.verifyRules(snapshot); check();
      // Catch disk changes to closed Topics too, before sealing the capture.
      const sources = new Map([[snapshot.path, snapshot.content]]);
      for (const [name, file] of snapshot.files) sources.set(name, file.current);
      if (snapshot.filter) sources.set(snapshot.filter.path, snapshot.filter.current);
      for (const [name, content] of sources) {
        const response = await A.api.request('/api/file?path=' + encodeURIComponent(name), { signal });
        if (!response.ok || await root.DitaBrowserFiles.readXmlResponse(response) !== content) throw new Error('源文件已变化或无法读取，请刷新后重新加入：' + name);
        check();
      }
      await A.manual.verifyProject?.(snapshot, signal); check();
      const hash = root.DitaBrowserFiles.sha256;
      /** @type {{repositoryId?:string|null, commit:string|null, branch:string, dirty:boolean|null}} */
      let provenance = { commit: null, branch: snapshot.branch, dirty: null };
      try {
        const response = await A.api.request('/api/provenance?knowledge=1', { signal });
        if (!response.ok) throw Error(await A.api.error(response));
        provenance = await response.json();
      } catch (error) {
        check();
        if (!previous) throw Error('无法读取手册来源标识，请重试：' + (error instanceof Error ? error.message : String(error)), { cause: error });
        console.warn('知识库来源信息不可用：', error instanceof Error ? error.name : 'UnknownError');
      }
      // Older saved plans can reproduce the exact path-based IDs in shipped packages.
      // Once captured, the plan carries the ID across a deliberate source remap.
      const scope = previous ? (previous.referenceRoot || snapshot.root) :
        (provenance.repositoryId ? 'git:' + provenance.repositoryId : snapshot.root);
      const id = previous?.manualId || 'm-' + (await hash(scope + '\n' + snapshot.path)).slice(0, 16);
      // Publication already collapses repeated references to the same source Topic.
      const chapterIds = await Promise.all(topicKeys.map(async key => 'topic-' + (await hash(JSON.stringify(key))).slice(0, 32)));
      const extracted = root.DitaKnowledgeDocument.extractManual(html, id, undefined, chapterIds);
      if (visible.length !== extracted.entries.length) throw new Error('发布章节与来源映射不一致');
      const engine = root.DitaKnowledgeSearch.createSearchEngine();
      for (const [index, entry] of extracted.entries.entries()) {
        Object.assign(entry, { sourcePath: visible[index].path, fingerprint: await hash(entry.title + '\n' + entry.text),
          kind: /示例|example/i.test(entry.title) ? 'example' : /AT\+|参数|命令|接口/i.test(entry.title) ? 'reference' : 'guide' });
        Object.assign(entry, engine.metadata({ ...entry, manualId: id }));
      }
      const documents = await Promise.all([...sources].map(async ([name, content]) => ({ path: name, sha256: await hash(content) })));
      check();
      /** @type {import('./knowledge-contracts').KnowledgeSource} */
      const source = { repository: snapshot.root.split(/[\\/]/).filter(Boolean).pop() || snapshot.root, branch: snapshot.branch, commit: provenance.commit || null, dirty: provenance.dirty,
        manualPath: snapshot.path, documents, filterPath, filterSha256: snapshot.filter ? await hash(snapshot.filter.current) : null,
        projectSha256: snapshot.projectContent ? await hash(snapshot.projectContent) : null,
        noteRulesSha256: snapshot.noteRules?.expectedContent ? await hash(snapshot.noteRules.expectedContent) : null,
        modelNotePolicy: prefixes ? 'explicit-prefix-v1' : 'sidecar-only' };
      /** @type {import('./knowledge-contracts').KnowledgeManual} */
      const part = { id, model, version, title, html, ...extracted, source, report: { ...prepared.report, oxygenRevisions: prepared.oxygenRevisions },
        htmlSha256: await hash(html), capturedAt: new Date().toISOString() };
      check();
      return { part, current: () => workspace === A.api.token && A.manual.current(snapshot) };
    }
    return { collect };
  }
  const api = { createCapture };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaKnowledgeCapture = api;
})(typeof window === 'undefined' ? globalThis : window);
