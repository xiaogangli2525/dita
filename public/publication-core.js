// @ts-check
'use strict';
(function (root) {
  /** @typedef {import('./data-contracts').XmlSourceElement} Xml */
  /** @typedef {import('./data-contracts').MapEntry} MapNode */
  /** @typedef {import('./data-contracts').ManualSnapshot['files']} Files */
  /** @typedef {ReturnType<typeof DitaProfiling.compile>|null} Profile */
  /** @typedef {import('./data-contracts').FileContent} FileContent */
  /** @typedef {import('./data-contracts').DeliveryReport} Report */
  /** @typedef {{path:string,start:number}} Origin */
  /** @typedef {Origin & {name:string}} Site */
  /** @typedef {{node:Xml,conditions:string[],allowed:boolean,key:string}} Reference */
  /** @typedef {Reference & {path:string,common:boolean,unmarked:boolean,origin:Origin}} Note */
  /** @typedef {{site:Site,definition?:boolean} & ({note:Note,ref?:never}|{ref:Reference,note?:never})} Occurrence */
  /** @typedef {{file:FileContent,source:string,notes:Note[],refs:Reference[],sequence:Occurrence[],removals:[number,number][],excludedRoot:boolean}} Chapter */
  /** @typedef {Omit<Note,'node'|'allowed'> & {xml:string}} PublishedNote */
  /** @typedef {PublishedNote & {number:number,label:string}} Numbered */
  /** @typedef {ReadonlyMap<string,ReadonlySet<number>>} Decisions */
  /** @typedef {{map:Pick<MapNode,'source'|'children'>,files:Files,model?:string,profile?:Profile,ruleConfirmed?:Decisions,ruleExclusions?:Decisions,
   *   plan?:ReturnType<typeof DitaPublicationResolver.planMap>,guardReuse?:Parameters<typeof DitaPublicationResolver.resolveConrefsDetailed>[2]}} Request */
  const xml = typeof module !== 'undefined' ? require('./xml-source') : root.DitaXmlSource;
  const manual = typeof module !== 'undefined' ? require('./manual-core') : root.DitaManualCore;
  const resolver = typeof module !== 'undefined' ? require('./publication-resolver') : root.DitaPublicationResolver;
  const discovery = typeof module !== 'undefined' ? require('./model-discovery') : root.DitaModelDiscovery;
  const { decode, walk, localTarget } = resolver;
  const topicTags = new Set(['topic', 'concept', 'task', 'reference']);
  /** @param {string} href @param {string} path */
  function referenceKey(href, path) {
    const target = localTarget(href, path);
    if (!/^[^/]+\/[^/]+$/.test(target.fragment)) throw new Error('注脚引用须使用 #TopicID/注脚ID：' + href);
    return target.path + '#' + target.fragment;
  }
  /** @param {Request} request @param {(nodes:readonly MapNode[])=>readonly MapNode[]} [collectPaths] */
  function preparePublication({ map, files, model = '', profile, ruleConfirmed, ruleExclusions, plan, guardReuse }, collectPaths = manual.collectPreviewPaths) {
    if (!plan) {
      plan = resolver.planMap(map, model, profile);
      files = resolver.scopeFiles(files, plan, profile);
    }
    const resolved = resolver.resolveConrefsDetailed(files, profile, guardReuse), expanded = resolved.files;
    const entries = collectPaths(plan.children).filter(entry => {
      const file = expanded.get(entry.path);
      return !profile || !file || profile.keep(xml.inspectSource(file.current));
    });
    const published = new Set(entries.map(entry => entry.path));
    if (plan.filteredBranches && !published.size) throw new Error('所选型号没有可交付的章节：' + model);
    if (profile && !published.size) throw new Error('DITAVAL 排除了所有正文，请检查过滤规则和手册范围');
    const records = /** @type {Map<string,Chapter>} */ (new Map());
    const definitions = /** @type {Map<string,Note>} */ (new Map());
    const used = new Set(), referenced = new Set();
    /** @type {Report} */
    const report = { model, excluded: 0, unmarked: 0, included: 0, unused: 0 };
    if (plan.filteredBranches) report.filteredMapBranches = plan.filteredBranches;
    if (profile) report.filteredElements = 0;
    for (const path of published) if (!expanded.has(path)) throw new Error('无法读取：' + path);
    for (const [path, file] of expanded) {
      const notes = /** @type {Note[]} */ ([]), refs = /** @type {Reference[]} */ ([]);
      const sequence = /** @type {Occurrence[]} */ ([]), removals = /** @type {[number,number][]} */ ([]), source = file.current;
      const origins = resolved.origins.get(path), sites = resolved.sites.get(path);
      if (!origins || !sites) throw new Error(path + '：缺少注脚来源映射');
      const tree = xml.inspectSource(source);
      const excludedRoot = Boolean(profile && !profile.keep(tree));
      try {
        walk(tree, (node, ancestors) => {
          const topic = [...ancestors, node].reverse().find(parent => topicTags.has(parent.name));
          const insideNote = ancestors.some(parent => parent.name === 'fn');
          const profileAllowed = !profile || [...ancestors, node].every(parent => profile.keep(parent));
          if (profile && !profile.keep(node) && ancestors.every(parent => profile.keep(parent))) {
            report.filteredElements = (report.filteredElements || 0) + 1;
            if (!excludedRoot) removals.push([node.start, node.close?.end ?? node.end]);
          }
          if (node.name === 'fn') {
            if (insideNote) throw new Error('注脚不能包含嵌套注脚');
            // An excluded ancestor cannot be overridden by a matching child.
            // Model selection scopes notes; the explicit DITAVAL scopes all elements.
            const conditions = manual.conditions(node, ancestors);
            if (manual.common(node.attrs) && conditions.length) throw new Error('通用注脚与型号条件冲突，请检查注脚或祖先条件');
            const origin = origins[notes.length];
            const confirmedByRule = ruleConfirmed?.get(origin.path)?.has(origin.start), excludedByRule = ruleExclusions?.get(origin.path)?.has(origin.start);
            const note = { node, path, key: node.attrs.id ? path + '#' + decode(topic?.attrs.id) + '/' + decode(node.attrs.id) : '',
              conditions, common: manual.common(node.attrs), origin,
              allowed: !excludedByRule && profileAllowed && manual.matches(conditions, model, profile), unmarked: !confirmedByRule && !conditions.length && !manual.common(node.attrs) };
            notes.push(note);
            sequence.push({ note, site: sites[sequence.length], definition: Boolean(note.key) });
            if (note.key) { if (definitions.has(note.key)) throw new Error('重复的注脚 ID：' + note.key); definitions.set(note.key, note); }
          }
          if (node.name === 'xref' && decode(node.attrs.type) === 'fn') {
            if (insideNote) throw new Error('暂不支持注脚内再次引用注脚');
            const conditions = manual.conditions(node, ancestors);
            const allowed = profileAllowed && manual.matches(conditions, model, profile);
            const ref = { node, conditions, allowed, key: allowed ? referenceKey(decode(node.attrs.href), path) : '' };
            refs.push(ref); sequence.push({ ref, site: sites[sequence.length] });
          }
        });
        records.set(path, { file, source, notes, refs, sequence, removals, excludedRoot });
      } catch (e) { throw new Error(path + '：' + (e instanceof Error ? e.message : String(e)), { cause: e }); }
    }
    /** @param {Chapter} record @param {Xml} node */
    const remove = (record, node) => record.removals.push([node.start, node.close?.end ?? node.end]);
    for (const path of published) {
      const record = records.get(path);
      if (!record) throw new Error('无法读取：' + path);
      for (const ref of record.refs) {
        if (!ref.allowed) { remove(record, ref.node); continue; }
        const target = definitions.get(ref.key);
        if (!target) throw new Error(path + '：找不到注脚引用：' + ref.key);
        referenced.add(ref.key);
        if (!target.allowed || !ref.allowed) remove(record, ref.node); else used.add(ref.key);
      }
    }
    const noteDefinitions = /** @type {Map<string,{path:string,xml:string}>} */ (new Map());
    const prepared = /** @type {Map<string,FileContent & {excluded?:boolean}>} */ (new Map());
    const publicationNotes = /** @type {Map<Note,PublishedNote>} */ (new Map());
    for (const [path, record] of records) {
      const visible = published.has(path);
      for (const note of record.notes) {
        if (!note.allowed) { remove(record, note.node); if (visible || referenced.has(note.key)) report.excluded++; }
        else if (note.key && !used.has(note.key)) { remove(record, note.node); if (visible) report.unused++; }
        else if (visible || used.has(note.key)) {
          report.included++; if (note.unmarked) report.unmarked++;
          const noteXml = profile ? profile.filterSource(record.source, note.node) : record.source.slice(note.node.start, note.node.close?.end ?? note.node.end);
          if (noteXml == null) throw new Error(path + '：注脚过滤结果与当前条件不一致');
          publicationNotes.set(note, { path, origin: note.origin, conditions: note.conditions, common: note.common, unmarked: note.unmarked, key: note.key, xml: noteXml });
          if (note.key) noteDefinitions.set(note.key, { path, xml: noteXml });
        }
      }
      let content = record.source;
      const ranges = /** @type {[number,number][]} */ ([]);
      for (const range of record.removals.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
        const last = ranges.at(-1);
        if (last && range[0] <= last[1]) last[1] = Math.max(range[1], last[1]);
        else ranges.push([...range]);
      }
      if (!record.excludedRoot) for (const [start, end] of ranges.reverse()) content = content.slice(0, start) + content.slice(end);
      xml.validateXml(content); prepared.set(path, { ...record.file, current: content, ...(record.excludedRoot ? { excluded: true } : {}) });
    }
    // First use owns the automatic number, as in HTML/Markdown delivery. A named
    // definition is numbered at its first xref, and all of its calls share it.
    const ordered = /** @type {Numbered[]} */ ([]), numbered = /** @type {Map<Note,Numbered>} */ (new Map());
    const occurrences = /** @type {(Occurrence & {target:Note})[]} */ ([]);
    for (const path of published) for (const call of records.get(path)?.sequence || []) {
      if (call.ref && !call.ref.allowed) continue;
      const note = call.note || definitions.get(call.ref.key);
      if (!note) throw new Error(path + '：找不到注脚定义');
      const publishedNote = publicationNotes.get(note);
      if (!publishedNote) continue;
      if (!call.definition && !numbered.has(note)) {
        const number = ordered.length + 1;
        const item = { ...publishedNote, number, label: decode(note.node.attrs.callout) || String(number) };
        ordered.push(item); numbered.set(note, item);
      }
      occurrences.push({ ...call, target: note });
    }
    /** @type {{site:Site,number:number,definition:boolean,conditions?:string[],origin?:boolean}[]} */
    const calls = [];
    for (const call of occurrences) {
      const item = numbered.get(call.target);
      if (item) calls.push({ site: call.site, number: item.number, definition: Boolean(call.definition),
        conditions: [...call.target.conditions, ...(call.ref?.conditions || [])] });
    }
    // Source editors can open a resource-only definition while retaining Map scope.
    for (const item of ordered) calls.push({ site: { ...item.origin, name: 'fn' }, number: item.number, definition: Boolean(item.key), origin: true });
    return { entries, mapChildren: plan.children, files: prepared, report, noteDefinitions, notes: ordered, calls };
  }
  /** @param {string} source @param {string} path */
  function prepareTopic(source, path, model = '') {
    const map = { children: [{ path }] }, files = new Map([[path, { path, current: source }]]);
    const data = preparePublication({ map, files, model }, nodes => nodes);
    const topic = data.files.get(path);
    if (!topic) throw new Error('无法读取：' + path);
    return { content: topic.current, report: data.report };
  }
  /** @param {Files} files @param {Profile} [profile] */
  function listModels(files, profile) {
    return discovery.discover(resolver.resolveConrefsDetailed(files, profile).files, profile).models;
  }

  const api = { prepareTopic, preparePublication, referenceKey, listModels };
  if (typeof module !== 'undefined') module.exports = api; else root.DitaPublication = api;
})(typeof window === 'undefined' ? globalThis : window);
